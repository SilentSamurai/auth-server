import {Inject, Injectable} from "@nestjs/common";
import {JwtSignOptions} from "@nestjs/jwt/dist/interfaces/jwt-module-options.interface";
import {
    SIGNING_KEY_PROVIDER,
    SIGNING_TOKEN_GENERATORS,
    SigningKeyProvider,
    SigningKeyWithKid,
    SigningTokenGenerators,
    TokenSigner,
    TokenSigningOptions,
} from "./token-abstraction";
import {ID_TOKEN_SIGNING_ALGORITHM, isSigningAlgorithm} from "./signing-algorithms";

/**
 * Signs tenant tokens with the algorithm recorded on the signing key.
 *
 * - access and technical tokens use the tenant's primary key (RS256 unless
 *   the tenant opted into ES256, EdDSA or ML-DSA-44/65/87)
 * - ID tokens always use the tenant's current RS256 key
 *   (ID_TOKEN_SIGNING_ALGORITHM, OIDC Core §15.1 / Discovery §3)
 *
 * The key record is the source of truth: the token is signed by that
 * algorithm's generator (SIGNING_TOKEN_GENERATORS) with the algorithm passed
 * explicitly — jsonwebtoken for RS256/ES256, node:crypto for EdDSA and ML-DSA.
 */
@Injectable()
export class TokenSigningService implements TokenSigner {
    constructor(
        @Inject(SIGNING_TOKEN_GENERATORS)
        private readonly generators: SigningTokenGenerators,
        @Inject(SIGNING_KEY_PROVIDER)
        private readonly signingKeyProvider: SigningKeyProvider,
    ) {
    }

    async signForTenant(
        tenantId: string,
        payload: any,
        options: TokenSigningOptions = {},
    ): Promise<string> {
        return this.signWithKey(
            await this.signingKeyProvider.getSigningKeyWithKid(tenantId),
            payload,
            options,
        );
    }

    async signIdTokenForTenant(
        tenantId: string,
        payload: any,
        options: TokenSigningOptions = {},
    ): Promise<string> {
        return this.signWithKey(
            await this.signingKeyProvider.getSigningKeyWithKid(tenantId, ID_TOKEN_SIGNING_ALGORITHM),
            payload,
            options,
        );
    }

    private async signWithKey(
        key: SigningKeyWithKid,
        payload: any,
        options: TokenSigningOptions,
    ): Promise<string> {
        if (!isSigningAlgorithm(key.algorithm)) {
            throw new Error(`Unsupported signing algorithm: ${key.algorithm}`);
        }
        return this.generators[key.algorithm].sign(payload, {
            ...options,
            privateKey: key.privateKey,
            keyid: key.kid,
            // jsonwebtoken's Algorithm type lists neither EdDSA nor ML-DSA; the
            // node:crypto generator rejects any algorithm other than its own.
            algorithm: key.algorithm as JwtSignOptions["algorithm"],
        });
    }
}
