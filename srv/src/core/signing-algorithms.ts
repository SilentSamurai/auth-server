import {Environment} from "../config/environment.service";

/**
 * Signing algorithm registry for tenant signing keys.
 *
 * The registry is the single source of truth for which algorithms the server
 * may store and use. RS256 stays the default; ES256 and EdDSA are opt-in for
 * access tokens (TOKEN_SIGNING_ALGORITHM, or per tenant on key rotation).
 * ML-DSA (post-quantum) is added in a later PR.
 */
export const SUPPORTED_SIGNING_ALGORITHMS = ["RS256", "ES256", "EdDSA"] as const;

export type SigningAlgorithm = (typeof SUPPORTED_SIGNING_ALGORITHMS)[number];

export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

/**
 * Algorithm used for every ID token.
 *
 * OIDC Core 1.0 §15.1: OPs MUST support signing ID Tokens with RS256.
 * OIDC Discovery 1.0 §3: id_token_signing_alg_values_supported MUST include RS256.
 * OIDC Core 1.0 §3.1.3.7: absent a client-registered id_token_signed_response_alg,
 * RPs expect RS256. This server has no per-client ID token algorithm yet, so
 * ID tokens are always RS256 and every tenant always keeps a current RS256 key,
 * even when its access tokens are signed with an opted-in algorithm.
 */
export const ID_TOKEN_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
    return typeof value === "string"
        && (SUPPORTED_SIGNING_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Resolve the default access-token signing algorithm.
 *
 * Used when a tenant is created and when its keys are rotated without an
 * explicit algorithm. Rejects anything outside the registry rather than
 * silently falling back to RS256.
 */
export function resolveConfiguredSigningAlgorithm(): SigningAlgorithm {
    const configured = Environment.get("TOKEN_SIGNING_ALGORITHM", DEFAULT_SIGNING_ALGORITHM);
    if (!isSigningAlgorithm(configured)) {
        throw new Error(
            `Unsupported TOKEN_SIGNING_ALGORITHM "${configured}". ` +
            `Supported algorithms: ${SUPPORTED_SIGNING_ALGORITHMS.join(", ")}`,
        );
    }
    return configured;
}
