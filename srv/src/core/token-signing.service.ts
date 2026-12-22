import {Inject, Injectable} from "@nestjs/common";
import {JwtSignOptions} from "@nestjs/jwt/dist/interfaces/jwt-module-options.interface";
import {
    ED25519_TOKEN_GENERATOR,
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    ML_DSA_44_TOKEN_GENERATOR,
    ML_DSA_65_TOKEN_GENERATOR,
    ML_DSA_87_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    SigningKeyProvider,
    SigningKeyWithKid,
    TokenService,
    TokenSigner,
    TokenSigningOptions,
} from "./token-abstraction";
import {SigningAlgorithm} from "./signing-algorithms";

/**
 * Signs tenant tokens with the algorithm recorded on the signing key.
 *
 * - access and technical tokens use the tenant's primary key (RS256 unless
 *   the tenant opted into ES256, Ed25519 or ML-DSA-44/65/87)
 * - ID tokens use the tenant's current key of the client's
 *   id_token_signed_response_alg: RS256 by default (OIDC Core §15.1 /
 *   §3.1.3.7), or the tenant's algorithm when the client registered it
 *
 * The key record is the source of truth: RS256 and ES256 are signed through
 * their jsonwebtoken-backed generators with the algorithm passed explicitly,
 * while Ed25519 and ML-DSA (which jsonwebtoken does not support) are routed to
 * their node:crypto generators, each of which signs exactly one algorithm.
 */
@Injectable()
export class TokenSigningService implements TokenSigner {
    constructor(
        @Inject(RS256_TOKEN_GENERATOR)
        private readonly rs256TokenGenerator: TokenService,
        @Inject(ES256_TOKEN_GENERATOR)
        private readonly es256TokenGenerator: TokenService,
        @Inject(ED25519_TOKEN_GENERATOR)
        private readonly ed25519TokenGenerator: TokenService,
        @Inject(EDDSA_TOKEN_GENERATOR)
        private readonly eddsaTokenGenerator: TokenService,
        @Inject(ML_DSA_44_TOKEN_GENERATOR)
        private readonly mlDsa44TokenGenerator: TokenService,
        @Inject(ML_DSA_65_TOKEN_GENERATOR)
        private readonly mlDsa65TokenGenerator: TokenService,
        @Inject(ML_DSA_87_TOKEN_GENERATOR)
        private readonly mlDsa87TokenGenerator: TokenService,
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
        algorithm: SigningAlgorithm,
        payload: any,
        options: TokenSigningOptions = {},
    ): Promise<string> {
        return this.signWithKey(
            await this.signingKeyProvider.getSigningKeyWithKid(tenantId, algorithm),
            payload,
            options,
        );
    }

    private async signWithKey(
        key: SigningKeyWithKid,
        payload: any,
        options: TokenSigningOptions,
    ): Promise<string> {
        return this.signWithAlgorithm(payload, key.algorithm, {
            ...options,
            privateKey: key.privateKey,
            keyid: key.kid,
        });
    }

    private async signWithAlgorithm(
        payload: any,
        algorithm: SigningAlgorithm,
        options: JwtSignOptions,
    ): Promise<string> {
        switch (algorithm) {
            case "RS256":
                return this.rs256TokenGenerator.sign(payload, {
                    ...options,
                    algorithm: "RS256",
                });
            case "ES256":
                return this.es256TokenGenerator.sign(payload, {
                    ...options,
                    algorithm: "ES256",
                });
            // jsonwebtoken has neither Ed25519 nor ML-DSA (and its Algorithm type
            // lacks them); each node:crypto generator below writes its own alg
            // into the JOSE header and refuses any other.
            case "Ed25519":
                return this.ed25519TokenGenerator.sign(payload, options);
            case "EdDSA":
                return this.eddsaTokenGenerator.sign(payload, options);
            case "ML-DSA-44":
                return this.mlDsa44TokenGenerator.sign(payload, options);
            case "ML-DSA-65":
                return this.mlDsa65TokenGenerator.sign(payload, options);
            case "ML-DSA-87":
                return this.mlDsa87TokenGenerator.sign(payload, options);
            default: {
                // Compile-time check that every registered algorithm has a case.
                const unsupported: never = algorithm;
                throw new Error(`Unsupported signing algorithm: ${unsupported}`);
            }
        }
    }
}
