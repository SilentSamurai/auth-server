import {Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {IsNull, Repository} from "typeorm";
import {createHash, createPublicKey} from "crypto";
import {TenantKey} from "../entity/tenant-key.entity";

/**
 * A published JWK. Key type members (n/e for RSA, crv/x/y for EC, pub for AKP,
 * etc.) come directly from Node's `createPublicKey().export({format: "jwk"})`
 * and are spread in; `kid`, `use` and `alg` are added/overridden by us.
 */
export interface JwkObject {
    kty: string;
    alg: string;
    use: "sig";
    kid: string;
    [parameter: string]: unknown;
}

@Injectable()
export class JwksService {

    constructor(
        @InjectRepository(TenantKey)
        private readonly tenantKeyRepository: Repository<TenantKey>,
    ) {
    }

    async getJwks(tenantId: string): Promise<{ body: string; etag: string }> {
        const activeKeys = await this.tenantKeyRepository.find({
            where: {tenantId, deactivatedAt: IsNull()},
            select: ['id', 'publicKey', 'kid', 'algorithm'],
            order: {keyVersion: "ASC"},
        });

        const jwks = activeKeys.map((key) => this.pemToJwk(key.publicKey, key.kid, key.algorithm));
        const body = JSON.stringify({keys: jwks});

        const etag = `"${createHash("sha256").update(body).digest("hex")}"`;

        return {body, etag};
    }

    /**
     * Convert a PEM public key to a JWK for publication.
     *
     * The JWK parameters come from Node's crypto export (so the published key
     * type always matches the actual key material), while `alg` is taken from
     * the algorithm recorded on the key row — the two must agree, and this is
     * enforced on the verification side via TokenVerificationService.
     *
     * ML-DSA keys export as RFC 9964 AKP JWKs (`kty: "AKP"`, `pub`, and the
     * REQUIRED `alg` naming the parameter set). The key is always derived as
     * a public key, so no private member (`d`, `priv`) is ever published.
     */
    pemToJwk(pem: string, kid: string, algorithm: string): JwkObject {
        const keyObject = createPublicKey(pem);
        const exported = keyObject.export({format: "jwk"}) as Record<string, unknown>;
        return {
            ...exported,
            kid,
            use: "sig",
            alg: algorithm,
        } as JwkObject;
    }
}
