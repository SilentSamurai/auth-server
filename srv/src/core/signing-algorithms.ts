import {Environment} from "../config/environment.service";

/**
 * Signing algorithm registry for tenant signing keys.
 *
 * The registry is the single source of truth for which algorithms the server
 * may store and use. RS256 stays the default; every other algorithm is opt-in
 * for access tokens (TOKEN_SIGNING_ALGORITHM for new tenants, or per tenant on
 * key rotation) and for a client's ID tokens (id_token_signed_response_alg):
 * - ES256 (RFC 7518 §3.4) and Ed25519 (RFC 9864 §2.2) — classical
 * - ML-DSA-44 / ML-DSA-65 / ML-DSA-87 (FIPS 204, RFC 9964) — post-quantum
 * - EdDSA (RFC 8037) — the deprecated name of Ed25519, kept only for tenants
 *   that already use it (DEPRECATED_SIGNING_ALGORITHMS)
 */
export const SUPPORTED_SIGNING_ALGORITHMS = [
    "RS256",
    "ES256",
    "Ed25519",
    "EdDSA",
    "ML-DSA-44",
    "ML-DSA-65",
    "ML-DSA-87",
] as const;

export type SigningAlgorithm = (typeof SUPPORTED_SIGNING_ALGORITHMS)[number];

export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

/**
 * Algorithms a tenant can keep but no longer switch to, with their replacement.
 *
 * RFC 9864 §4.1.2 deprecates the polymorphic "EdDSA" JOSE name in favour of the
 * fully-specified "Ed25519" (same key type and signature, different `alg`). A
 * tenant already on EdDSA stays on it until an admin switches it, so resource
 * servers and clients that expect `alg: EdDSA` do not break on an upgrade.
 */
export const DEPRECATED_SIGNING_ALGORITHMS: Readonly<Partial<Record<SigningAlgorithm, SigningAlgorithm>>> = {
    "EdDSA": "Ed25519",
};

/** Algorithms a tenant can switch to: the registry without the deprecated ones. */
export const SELECTABLE_SIGNING_ALGORITHMS: readonly SigningAlgorithm[] =
    SUPPORTED_SIGNING_ALGORITHMS.filter((algorithm) => !(algorithm in DEPRECATED_SIGNING_ALGORITHMS));

/**
 * Algorithms that jsonwebtoken does not implement. Their compact JWS is
 * produced and checked with node:crypto (`crypto.sign(null, …)` /
 * `crypto.verify(null, …)`), mapped here to the Node key type each one
 * requires:
 * - Ed25519 and its deprecated name EdDSA: Ed25519 (RFC 9864 §2.2, RFC 8037 §3.1)
 * - ML-DSA-*: pure ML-DSA with an empty context string (RFC 9964)
 */
export const NODE_CRYPTO_JWS_KEY_TYPES = {
    "Ed25519": "ed25519",
    "EdDSA": "ed25519",
    "ML-DSA-44": "ml-dsa-44",
    "ML-DSA-65": "ml-dsa-65",
    "ML-DSA-87": "ml-dsa-87",
} as const satisfies Partial<Record<SigningAlgorithm, string>>;

export type NodeCryptoJwsAlgorithm = keyof typeof NODE_CRYPTO_JWS_KEY_TYPES;

/**
 * Default ID token algorithm, and the algorithm every tenant always keeps a
 * current key for.
 *
 * OIDC Core 1.0 §15.1: OPs MUST support signing ID Tokens with RS256.
 * OIDC Discovery 1.0 §3: id_token_signing_alg_values_supported MUST include RS256.
 * OIDC Core 1.0 §3.1.3.7 and OIDC Registration 1.0 §2: absent a registered
 * id_token_signed_response_alg, ID tokens are RS256. A client may register
 * another algorithm, but only one its tenant has a current key for
 * (idTokenSigningAlgorithmsForTenant).
 */
export const DEFAULT_ID_TOKEN_SIGNING_ALGORITHM: SigningAlgorithm = "RS256";

export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
    return typeof value === "string"
        && (SUPPORTED_SIGNING_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Resolve the default access-token signing algorithm for new tenants.
 *
 * Stored as the new tenant's signing algorithm (tenants.signing_algorithm);
 * later rotations default to the tenant's stored algorithm, not to this.
 * A deprecated name resolves to its replacement: a new tenant has no tokens in
 * the old name yet. Rejects anything outside the registry rather than silently
 * falling back to RS256.
 */
export function resolveConfiguredSigningAlgorithm(): SigningAlgorithm {
    const configured = Environment.get("TOKEN_SIGNING_ALGORITHM", DEFAULT_SIGNING_ALGORITHM);
    if (!isSigningAlgorithm(configured)) {
        throw new Error(
            `Unsupported TOKEN_SIGNING_ALGORITHM "${configured}". ` +
            `Supported algorithms: ${SELECTABLE_SIGNING_ALGORITHMS.join(", ")}`,
        );
    }
    return DEPRECATED_SIGNING_ALGORITHMS[configured] ?? configured;
}

/**
 * ID token algorithms a client of a tenant can register as
 * id_token_signed_response_alg (OIDC Registration 1.0 §2), and therefore the
 * tenant's id_token_signing_alg_values_supported (OIDC Discovery 1.0 §3).
 *
 * A tenant's current keys are RS256 plus its access-token algorithm, so these
 * are exactly the algorithms the tenant can sign an ID token with. RS256 is
 * always first and always present.
 */
export function idTokenSigningAlgorithmsForTenant(tenantSigningAlgorithm: SigningAlgorithm): SigningAlgorithm[] {
    return tenantSigningAlgorithm === DEFAULT_ID_TOKEN_SIGNING_ALGORITHM
        ? [DEFAULT_ID_TOKEN_SIGNING_ALGORITHM]
        : [DEFAULT_ID_TOKEN_SIGNING_ALGORITHM, tenantSigningAlgorithm];
}

/**
 * Algorithms a client's ID tokens may carry when they come back as
 * id_token_hint (RFC 8725 §3.12): the client's registered
 * id_token_signed_response_alg, and RS256, the default its earlier ID tokens
 * were signed with before it registered another algorithm.
 */
export function idTokenHintAlgorithmsForClient(idTokenSignedResponseAlg: SigningAlgorithm): SigningAlgorithm[] {
    return idTokenSignedResponseAlg === DEFAULT_ID_TOKEN_SIGNING_ALGORITHM
        ? [DEFAULT_ID_TOKEN_SIGNING_ALGORITHM]
        : [DEFAULT_ID_TOKEN_SIGNING_ALGORITHM, idTokenSignedResponseAlg];
}

/**
 * Hash for the ID token's at_hash claim (OIDC Core 1.0 §3.1.3.6, §3.3.2.11):
 * "the hash algorithm used in the alg Header Parameter of the ID Token's JOSE
 * Header", left-most half, base64url.
 *
 * - RS256, ES256: SHA-256 (RFC 7518 §3.3, §3.4).
 * - Ed25519, EdDSA: SHA-512. RFC 8037, RFC 9864 and OIDC Core (errata set 2, and
 *   the errata set 3 draft) name no hash for them; Ed25519 hashes with SHA-512 internally
 *   (RFC 8032 §5.1), and RP libraries such as oauth4webapi use SHA-512 for
 *   EdDSA / Ed25519 hash claims.
 * - ML-DSA-*: none. No specification defines one (RFC 9964 is silent), so the
 *   claim is left out. at_hash is OPTIONAL for ID tokens returned from the
 *   token endpoint, the only place this server issues them (§3.1.3.6).
 */
export function idTokenAtHashAlgorithm(algorithm: SigningAlgorithm): "sha256" | "sha512" | null {
    switch (algorithm) {
        case "RS256":
        case "ES256":
            return "sha256";
        case "Ed25519":
        case "EdDSA":
            return "sha512";
        case "ML-DSA-44":
        case "ML-DSA-65":
        case "ML-DSA-87":
            return null;
        default: {
            // Compile-time check that every registered algorithm has a case.
            const unsupported: never = algorithm;
            throw new Error(`Unsupported signing algorithm: ${unsupported}`);
        }
    }
}
