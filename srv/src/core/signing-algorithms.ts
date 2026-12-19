/**
 * Signing algorithm registry for tenant signing keys.
 *
 * PR 1 scope: only RS256 is enabled end-to-end. The registry is the single
 * source of truth for which algorithms the server may store and use, so that
 * ES256 / EdDSA / ML-DSA can be added in later PRs without touching call sites.
 */
export const SUPPORTED_SIGNING_ALGORITHMS = ["RS256"] as const;

export type SigningAlgorithm = (typeof SUPPORTED_SIGNING_ALGORITHMS)[number];

export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
    return typeof value === "string"
        && (SUPPORTED_SIGNING_ALGORITHMS as readonly string[]).includes(value);
}
