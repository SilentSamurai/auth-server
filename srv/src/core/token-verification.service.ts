import {Inject, Injectable} from "@nestjs/common";
import {
    SIGNING_KEY_PROVIDER,
    SIGNING_TOKEN_GENERATORS,
    SigningKeyProvider,
    SigningTokenGenerators,
    TokenVerificationOptions,
    TokenVerifier,
} from "./token-abstraction";
import {isSigningAlgorithm} from "./signing-algorithms";
import {decodeJwtComplete} from "./jwt-decode";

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
 * - each algorithm is verified by its own generator (SIGNING_TOKEN_GENERATORS),
 *   which also requires the key type that algorithm uses: RS256 and ES256 by
 *   the jsonwebtoken-backed ones, EdDSA and ML-DSA-44/65/87 (not supported by
 *   jsonwebtoken) by node:crypto
 */
@Injectable()
export class TokenVerificationService implements TokenVerifier {
    constructor(
        @Inject(SIGNING_KEY_PROVIDER)
        private readonly signingKeyProvider: SigningKeyProvider,
        @Inject(SIGNING_TOKEN_GENERATORS)
        private readonly generators: SigningTokenGenerators,
    ) {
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

        const metadata = await this.signingKeyProvider.getPublicKeyByKid(header.kid, tenantId);

        // Strict algorithm binding: the algorithm announced by the token must
        // be the one recorded on the key it references.
        if (header.alg !== metadata.algorithm) {
            throw new Error(
                `Token algorithm ${header.alg} does not match key algorithm ${metadata.algorithm}`,
            );
        }

        return this.generators[header.alg].verify(token, {
            publicKey: metadata.publicKey,
            algorithms: [header.alg],
            ignoreExpiration: options?.ignoreExpiration,
            clockTolerance: options?.clockTolerance,
        });
    }
}
