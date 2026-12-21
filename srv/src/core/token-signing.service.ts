import {Inject, Injectable} from "@nestjs/common";
import {JwtSignOptions} from "@nestjs/jwt/dist/interfaces/jwt-module-options.interface";
import {
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    SigningKeyProvider,
    SigningKeyWithKid,
    TokenService,
    TokenSigner,
    TokenSigningOptions,
} from "./token-abstraction";
import {ID_TOKEN_SIGNING_ALGORITHM, SigningAlgorithm} from "./signing-algorithms";

/**
 * Signs tenant tokens with the algorithm recorded on the signing key.
 *
 * - access and technical tokens use the tenant's primary key (RS256 unless
 *   the tenant opted into ES256/EdDSA)
 * - ID tokens always use the tenant's current RS256 key
 *   (ID_TOKEN_SIGNING_ALGORITHM, OIDC Core §15.1 / Discovery §3)
 *
 * The key record is the source of truth: RS256 and ES256 are signed through
 * their jsonwebtoken-backed generators with the algorithm passed explicitly,
 * while EdDSA (which jsonwebtoken does not support) is routed to the
 * node:crypto Ed25519 generator.
 */
@Injectable()
export class TokenSigningService implements TokenSigner {
    constructor(
        @Inject(RS256_TOKEN_GENERATOR)
        private readonly rs256TokenGenerator: TokenService,
        @Inject(ES256_TOKEN_GENERATOR)
        private readonly es256TokenGenerator: TokenService,
        @Inject(EDDSA_TOKEN_GENERATOR)
        private readonly eddsaTokenGenerator: TokenService,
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
            case "EdDSA":
                // jsonwebtoken has no EdDSA support (and its Algorithm type lacks it);
                // the Ed25519 generator hardcodes alg=EdDSA in the JOSE header.
                return this.eddsaTokenGenerator.sign(payload, options);
            default:
                throw new Error(`Unsupported signing algorithm: ${algorithm}`);
        }
    }
}
