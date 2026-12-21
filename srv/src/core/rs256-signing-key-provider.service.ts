import {Injectable, NotFoundException} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {IsNull, Repository} from "typeorm";
import {TenantKey} from "../entity/tenant-key.entity";
import {CryptUtil} from "../util/crypt.util";
import {GeneratedSigningKeyPair, SigningKeyMetadata, SigningKeyProvider, SigningKeyWithKid} from "./token-abstraction";
import {resolveConfiguredSigningAlgorithm, SigningAlgorithm} from "./signing-algorithms";

/**
 * Database-backed signing key provider.
 *
 * A tenant can have more than one current key (an RS256 key for ID tokens
 * plus an opted-in key for access tokens). When no algorithm is requested the
 * newest current key — the tenant's primary key — is returned, so that
 * RS256-only tenants behave exactly as before.
 */
@Injectable()
export class RS256SigningKeyProvider implements SigningKeyProvider {
    constructor(
        @InjectRepository(TenantKey)
        private readonly tenantKeyRepository: Repository<TenantKey>
    ) {
    }

    generateKeyPair(): GeneratedSigningKeyPair {
        return CryptUtil.generateKeyPair(resolveConfiguredSigningAlgorithm());
    }

    async getPrivateKey(tenantId: string): Promise<string> {
        const tenantKey = await this.tenantKeyRepository.findOne({
            where: {tenantId, isCurrent: true},
            select: ['id', 'privateKey'],
            order: {keyVersion: 'DESC'},
        });
        if (!tenantKey) {
            throw new NotFoundException(`No current key found for tenant ${tenantId}`);
        }
        return tenantKey.privateKey;
    }

    async getPublicKey(tenantId: string): Promise<string> {
        const tenantKey = await this.tenantKeyRepository.findOne({
            where: {tenantId, isCurrent: true},
            select: ['id', 'publicKey'],
            order: {keyVersion: 'DESC'},
        });
        if (!tenantKey) {
            throw new NotFoundException(`No current key found for tenant ${tenantId}`);
        }
        return tenantKey.publicKey;
    }

    async getSigningKeyWithKid(tenantId: string, algorithm?: SigningAlgorithm): Promise<SigningKeyWithKid> {
        const tenantKey = await this.tenantKeyRepository.findOne({
            where: algorithm
                ? {tenantId, isCurrent: true, algorithm}
                : {tenantId, isCurrent: true},
            select: ['id', 'privateKey', 'kid', 'algorithm'],
            order: {keyVersion: 'DESC'},
        });
        if (!tenantKey) {
            throw new NotFoundException(
                algorithm
                    ? `No current ${algorithm} key found for tenant ${tenantId}`
                    : `No current key found for tenant ${tenantId}`,
            );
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
            select: ['id', 'publicKey', 'algorithm']
        });
        if (!tenantKey) {
            throw new NotFoundException(`No active key found for kid ${kid}`);
        }
        return {
            publicKey: tenantKey.publicKey,
            algorithm: tenantKey.algorithm as SigningKeyMetadata["algorithm"],
        };
    }
}
