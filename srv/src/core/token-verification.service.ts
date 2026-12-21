import {Inject, Injectable} from "@nestjs/common";
import {
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    SigningKeyProvider,
    TokenService,
    TokenVerificationOptions,
    TokenVerifier,
} from "./token-abstraction";
import {isSigningAlgorithm, SigningAlgorithm} from "./signing-algorithms";

/**
 * Verifies signed tokens using the package's established algorithm resolution:
 * the JWT library reads the algorithm from the token header and validates the
 * signature with the referenced key (see TokenService.verify / jsonwebtoken).
 *
 * Security properties (RFC 8725 §3.1), layered on top of that resolution:
 * - `alg` must be present and one of SUPPORTED_SIGNING_ALGORITHMS
 * - the key is resolved by `kid`, and `header.alg` MUST equal the algorithm
 *   recorded on the key — prevents algorithm confusion (e.g. swapping RS256
 *   for HS256 with the public key as the secret)
 * - verification is performed with `algorithms: [header.alg]` so the JWT
 *   library cannot pick a different algorithm than the one announced
 * - each algorithm is verified by its own generator: RS256 and ES256 by the
 *   jsonwebtoken-backed ones, EdDSA (not supported by jsonwebtoken) by the
 *   node:crypto Ed25519 generator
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
        @Inject(EDDSA_TOKEN_GENERATOR)
        private readonly eddsaTokenGenerator: TokenService,
    ) {
    }

    private verifierFor(algorithm: SigningAlgorithm): TokenService {
        switch (algorithm) {
            case "RS256":
                return this.rs256TokenGenerator;
            case "ES256":
                return this.es256TokenGenerator;
            case "EdDSA":
                return this.eddsaTokenGenerator;
            default:
                throw new Error(`Unsupported token algorithm: ${algorithm}`);
        }
    }

    async verify(
        token: string,
        tenantId: string,
        options?: TokenVerificationOptions,
    ): Promise<any> {
        // Decoding is algorithm-agnostic (no signature check).
        const {header} = this.rs256TokenGenerator.decodeComplete(token);
        if (!header || !header.kid || !header.alg) {
            throw new Error("Token header must contain kid and alg");
        }
        if (!isSigningAlgorithm(header.alg)) {
            throw new Error(`Unsupported token algorithm: ${header.alg}`);
        }

        const metadata = await this.signingKeyProvider.getPublicKeyByKid(header.kid, tenantId);

        // Strict algorithm binding: the algorithm announced by the token must
        // be the one recorded on the key it references.
        if (header.alg !== metadata.algorithm) {
            throw new Error(
                `Token algorithm ${header.alg} does not match key algorithm ${metadata.algorithm}`,
            );
        }

        return this.verifierFor(header.alg).verify(token, {
            publicKey: metadata.publicKey,
            algorithms: [header.alg],
            ignoreExpiration: options?.ignoreExpiration,
            clockTolerance: options?.clockTolerance,
        });
    }
}
