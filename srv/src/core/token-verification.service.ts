import {Inject, Injectable} from "@nestjs/common";
import {JwtVerifyOptions} from "@nestjs/jwt/dist/interfaces";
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
    TokenService,
    TokenVerificationOptions,
    TokenVerifier,
} from "./token-abstraction";
import {isSigningAlgorithm, SigningAlgorithm} from "./signing-algorithms";
import {decodeJwtComplete} from "./jwt-decode";

/**
 * Verifies tenant tokens. The key decides the algorithm (RFC 8725 §3.1):
 *
 * - the header must carry `kid` and `alg`, and `alg` must be one of
 *   SUPPORTED_SIGNING_ALGORITHMS (and of `options.algorithms` when the caller
 *   restricts it, e.g. ID tokens to RS256) — checked before any key lookup
 * - the key is resolved by `kid` within the tenant, and `header.alg` MUST
 *   equal the algorithm recorded on that key. This prevents algorithm
 *   confusion (e.g. RS256 swapped for HS256 with the public key as the
 *   secret, or one ML-DSA level announced for another level's key)
 * - the verifier is chosen by the key's algorithm and runs with
 *   `algorithms: [key algorithm]`, so the JWT library cannot use any other.
 *   RS256 and ES256 are verified by the jsonwebtoken-backed generators;
 *   Ed25519, EdDSA and ML-DSA-44/65/87 (not supported by jsonwebtoken) by their
 *   node:crypto generators, which also reject keys of the wrong type
 */
@Injectable()
export class TokenVerificationService implements TokenVerifier {
    constructor(
        @Inject(SIGNING_KEY_PROVIDER)
        private readonly signingKeyProvider: SigningKeyProvider,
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
    ) {
    }

    private verifierFor(algorithm: SigningAlgorithm): TokenService {
        switch (algorithm) {
            case "RS256":
                return this.rs256TokenGenerator;
            case "ES256":
                return this.es256TokenGenerator;
            case "Ed25519":
                return this.ed25519TokenGenerator;
            case "EdDSA":
                return this.eddsaTokenGenerator;
            case "ML-DSA-44":
                return this.mlDsa44TokenGenerator;
            case "ML-DSA-65":
                return this.mlDsa65TokenGenerator;
            case "ML-DSA-87":
                return this.mlDsa87TokenGenerator;
            default: {
                // Compile-time check that every registered algorithm has a case.
                const unsupported: never = algorithm;
                throw new Error(`Unsupported token algorithm: ${unsupported}`);
            }
        }
    }

    async verify(
        token: string,
        tenantId: string,
        options?: TokenVerificationOptions,
    ): Promise<any> {
        // Decoding is algorithm-agnostic (no signature check).
        const {header} = decodeJwtComplete(token);
        if (!header || !header.kid || !header.alg) {
            throw new Error("Token header must contain kid and alg");
        }
        if (!isSigningAlgorithm(header.alg)) {
            throw new Error(`Unsupported token algorithm: ${header.alg}`);
        }
        if (options?.algorithms && !options.algorithms.includes(header.alg)) {
            throw new Error(`Token algorithm ${header.alg} is not accepted for this token`);
        }

        const key = await this.signingKeyProvider.getPublicKeyByKid(header.kid, tenantId);

        // Strict algorithm binding: the algorithm announced by the token must
        // be the one recorded on the key it references.
        if (header.alg !== key.algorithm) {
            throw new Error(
                `Token algorithm ${header.alg} does not match key algorithm ${key.algorithm}`,
            );
        }

        return this.verifierFor(key.algorithm).verify(token, {
            publicKey: key.publicKey,
            // jsonwebtoken's Algorithm type lists neither Ed25519 nor ML-DSA; the
            // node:crypto generators compare these values as strings.
            algorithms: [key.algorithm] as JwtVerifyOptions["algorithms"],
            ignoreExpiration: options?.ignoreExpiration,
            clockTolerance: options?.clockTolerance,
        });
    }
}
