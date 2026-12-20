import {Environment} from "../config/environment.service";

/**
 * Signing algorithm registry for tenant signing keys.
 *
 * The registry is the single source of truth for which algorithms the server
 * may store and use. RS256 stays the default; ES256 and EdDSA are opt-in via
 * TOKEN_SIGNING_ALGORITHM. ML-DSA (post-quantum) is added in a later PR.
 */
export const SUPPORTED_SIGNING_ALGORITHMS = ["RS256", "ES256", "EdDSA"] as const;

export type SigningAlgorithm = (typeof SUPPORTED_SIGNING_ALGORITHMS)[number];

export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
    return typeof value === "string"
        && (SUPPORTED_SIGNING_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Resolve the signing algorithm new tenant keys are generated with.
 *
 * Reads TOKEN_SIGNING_ALGORITHM at call time (so it can be changed by rotation
 * without restarting) and rejects anything outside the registry rather than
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
