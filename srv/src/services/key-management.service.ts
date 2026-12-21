import {Injectable, Logger, NotFoundException} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {IsNull, Repository} from "typeorm";
import {Cron} from "@nestjs/schedule";
import {TenantKey} from "../entity/tenant-key.entity";
import {KidUtil} from "../util/kid.util";
import {CryptUtil} from "../util/crypt.util";
import {Environment} from "../config/environment.service";
import {ID_TOKEN_SIGNING_ALGORITHM, resolveConfiguredSigningAlgorithm, SigningAlgorithm} from "../core/signing-algorithms";
import {GeneratedSigningKeyPair, SigningKeyMetadata, SigningKeyWithKid} from "../core/token-abstraction";

@Injectable()
export class KeyManagementService {
    private readonly logger = new Logger(KeyManagementService.name);

    constructor(
        @InjectRepository(TenantKey)
        private readonly tenantKeyRepository: Repository<TenantKey>,
    ) {
    }

    /**
     * Create the initial key set for a new tenant (see buildKeySet).
     *
     * @param algorithm access-token algorithm for the tenant; defaults to
     *                  TOKEN_SIGNING_ALGORITHM.
     * @returns the tenant's primary key (signs access tokens)
     */
    async createInitialKeys(
        tenantId: string,
        algorithm: SigningAlgorithm = resolveConfiguredSigningAlgorithm(),
    ): Promise<TenantKey> {
        return this.saveKeySet(this.buildKeySet(tenantId, 1, this.generateKeyPairs(algorithm)));
    }

    /**
     * Give a tenant that has no current key its key set (see buildKeySet),
     * versioned after any keys it already has. Repairs tenants that were
     * created without keys; new tenants get theirs from createInitialKeys.
     *
     * A concurrent call for the same tenant cannot add a second set: the
     * unique (tenant_id, key_version) constraint rejects it.
     *
     * @param algorithm access-token algorithm for the tenant; defaults to
     *                  TOKEN_SIGNING_ALGORITHM.
     * @returns the tenant's new primary key, or null when it already has a current key
     */
    async createKeysIfMissing(
        tenantId: string,
        algorithm: SigningAlgorithm = resolveConfiguredSigningAlgorithm(),
    ): Promise<TenantKey | null> {
        if (await this.tenantKeyRepository.exists({where: {tenantId, isCurrent: true}})) {
            return null;
        }
        const keyPairs = this.generateKeyPairs(algorithm);
        const previousKey = await this.tenantKeyRepository.findOne({
            where: {tenantId},
            select: ['id', 'keyVersion'],
            order: {keyVersion: 'DESC'},
        });
        return this.saveKeySet(this.buildKeySet(tenantId, (previousKey?.keyVersion ?? 0) + 1, keyPairs));
    }

    async getCurrentSigningKey(tenantId: string): Promise<SigningKeyWithKid> {
        const tenantKey = await this.tenantKeyRepository.findOne({
            where: {tenantId, isCurrent: true},
            select: ['id', 'privateKey', 'kid', 'algorithm'],
            order: {keyVersion: 'DESC'},
        });
        if (!tenantKey) {
            throw new NotFoundException(`No current key found for tenant ${tenantId}`);
        }
        return {
            privateKey: tenantKey.privateKey,
            kid: tenantKey.kid,
            algorithm: tenantKey.algorithm as SigningKeyWithKid["algorithm"],
        };
    }

    async getPublicKeyByKid(kid: string, tenantId: string): Promise<SigningKeyMetadata> {
        const tenantKey = await this.tenantKeyRepository.findOne({
            where: {kid, tenantId, deactivatedAt: IsNull()},
            select: ['id', 'publicKey', 'algorithm'],
        });
        if (!tenantKey) {
            throw new NotFoundException(`No active key found for kid ${kid}`);
        }
        return {
            publicKey: tenantKey.publicKey,
            algorithm: tenantKey.algorithm as SigningKeyMetadata["algorithm"],
        };
    }

    /**
     * Rotate the signing keys for a tenant.
     *
     * Every current key is superseded and a fresh key set is generated for
     * `algorithm` (see buildKeySet). Superseded keys stay published in the
     * JWKS until the overlap window passes, so tokens signed with them keep
     * verifying — including across an algorithm change.
     *
     * @param algorithm access-token algorithm for the new key set; defaults
     *                  to TOKEN_SIGNING_ALGORITHM.
     * @returns the tenant's new primary key (signs access tokens)
     *
     * Uses atomic UPDATE … WHERE is_current = true as a compare-and-swap
     * instead of an explicit transaction. Each individual write is atomic
     * in both PostgreSQL and SQLite, avoiding the "cannot start a transaction
     * within a transaction" error that SQLite raises under concurrent access.
     */
    async rotateKey(
        tenantId: string,
        algorithm: SigningAlgorithm = resolveConfiguredSigningAlgorithm(),
    ): Promise<TenantKey> {
        const now = new Date();

        // Step 0: Generate the new key material before touching the current
        // keys. Generation can fail (ML-DSA needs Node 24 with OpenSSL 3.5);
        // failing here leaves the tenant's current keys in place instead of
        // superseding them with nothing to replace them.
        const keyPairs = this.generateKeyPairs(algorithm);

        // Step 1: Atomically supersede the current key(s).
        // The WHERE is_current = true clause acts as a compare-and-swap —
        // only one concurrent caller can succeed.
        const superseded = await this.tenantKeyRepository
            .createQueryBuilder()
            .update(TenantKey)
            .set({isCurrent: false, supersededAt: now})
            .where('tenant_id = :tenantId AND is_current = :isCurrent', {
                tenantId,
                isCurrent: true,
            })
            .execute();

        if (!superseded.affected || superseded.affected === 0) {
            throw new NotFoundException(`No current key found for tenant ${tenantId}`);
        }

        // Step 2: Find the highest version for this tenant to compute the next one.
        const previousKey = await this.tenantKeyRepository.findOne({
            where: {tenantId},
            select: ['id', 'keyVersion'],
            order: {keyVersion: 'DESC'},
        });

        const previousVersion = previousKey?.keyVersion ?? 0;

        // Step 3: Insert the new current key set.
        const savedKey = await this.saveKeySet(this.buildKeySet(tenantId, previousVersion + 1, keyPairs));

        // Step 4: Enforce max active keys.
        await this.enforceMaxKeys(tenantId);

        return savedKey;
    }

    @Cron(process.env.JWKS_CLEANUP_CRON ?? '0 * * * * *')
    async deactivateExpiredKeys(): Promise<void> {
        const tokenExpirationSeconds = parseInt(
            Environment.get('TOKEN_EXPIRATION_TIME_IN_SECONDS', '3600'),
            10,
        );

        // Find keys that are superseded and past the overlap window
        const expiredKeys = await this.tenantKeyRepository
            .createQueryBuilder('tk')
            .where('tk.is_current = :isCurrent', {isCurrent: false})
            .andWhere('tk.superseded_at IS NOT NULL')
            .andWhere('tk.deactivated_at IS NULL')
            .getMany();

        const now = new Date();

        for (const key of expiredKeys) {
            const supersededAt = new Date(key.supersededAt);
            const expiryTime = new Date(supersededAt.getTime() + tokenExpirationSeconds * 1000);

            if (expiryTime < now) {
                await this.tenantKeyRepository.update(key.id, {
                    deactivatedAt: now,
                });
            }
        }
    }

    /**
     * Generate the key pairs of a tenant's current key set, in version order:
     *
     * - an RS256 key, always: ID tokens are RS256 (ID_TOKEN_SIGNING_ALGORITHM,
     *   OIDC Core §15.1)
     * - a key for `algorithm` when it is not RS256: the tenant's primary key,
     *   which signs access and technical tokens
     *
     * The primary key comes last, so buildKeySet gives it the highest
     * keyVersion among the current keys (RS256SigningKeyProvider relies on this).
     */
    private generateKeyPairs(algorithm: SigningAlgorithm): GeneratedSigningKeyPair[] {
        const algorithms: SigningAlgorithm[] = algorithm === ID_TOKEN_SIGNING_ALGORITHM
            ? [ID_TOKEN_SIGNING_ALGORITHM]
            : [ID_TOKEN_SIGNING_ALGORITHM, algorithm];
        return algorithms.map((keyAlgorithm) => CryptUtil.generateKeyPair(keyAlgorithm));
    }

    /** Key rows for pairs from generateKeyPairs, versioned in order (primary key last). */
    private buildKeySet(tenantId: string, startVersion: number, keyPairs: GeneratedSigningKeyPair[]): TenantKey[] {
        return keyPairs.map(({publicKey, privateKey, algorithm: keyAlgorithm}, index) => {
            const version = startVersion + index;
            return this.tenantKeyRepository.create({
                tenantId,
                keyVersion: version,
                kid: KidUtil.generate(tenantId, version),
                publicKey,
                privateKey,
                algorithm: keyAlgorithm,
                isCurrent: true,
            });
        });
    }

    /**
     * Save a key set one key at a time (RS256 first) and return the primary
     * key. Individual saves keep each write atomic on its own, matching the
     * rotation's compare-and-swap approach on SQLite.
     */
    private async saveKeySet(keys: TenantKey[]): Promise<TenantKey> {
        let primary: TenantKey;
        for (const key of keys) {
            primary = await this.tenantKeyRepository.save(key);
        }
        return primary;
    }

    /**
     * Cap the number of published keys per tenant and algorithm.
     *
     * The cap applies per algorithm so that a tenant with two current keys
     * (RS256 + opted-in algorithm) keeps the same overlap guarantees as an
     * RS256-only tenant: a single rotation never deactivates a key whose
     * tokens are still inside the overlap window. Current keys are never
     * deactivated here.
     */
    private async enforceMaxKeys(tenantId: string): Promise<void> {
        const maxKeys = parseInt(
            Environment.get('JWKS_MAX_ACTIVE_KEYS_PER_TENANT', '3'),
            10,
        );

        const activeKeys = await this.tenantKeyRepository.find({
            where: {tenantId, deactivatedAt: IsNull()},
            order: {keyVersion: 'ASC'},
        });

        const keysByAlgorithm = new Map<string, TenantKey[]>();
        for (const key of activeKeys) {
            const group = keysByAlgorithm.get(key.algorithm) ?? [];
            group.push(key);
            keysByAlgorithm.set(key.algorithm, group);
        }

        for (const [algorithm, keys] of keysByAlgorithm) {
            if (keys.length <= maxKeys) {
                continue;
            }
            const keysToDeactivate = keys
                .filter((key) => !key.isCurrent)
                .slice(0, keys.length - maxKeys);
            for (const key of keysToDeactivate) {
                await this.tenantKeyRepository.update(key.id, {
                    deactivatedAt: new Date(),
                });
                this.logger.warn(
                    `Deactivated oldest active ${algorithm} key for tenant ${tenantId}, key version ${key.keyVersion} (max active keys exceeded)`,
                );
            }
        }
    }
}
