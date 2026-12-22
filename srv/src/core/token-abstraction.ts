import {JwtSignOptions} from "@nestjs/jwt/dist/interfaces/jwt-module-options.interface";
import {JwtVerifyOptions} from "@nestjs/jwt/dist/interfaces";
import {SigningAlgorithm} from "./signing-algorithms";

export interface TokenService {
    sign(payload: any, options: JwtSignOptions): Promise<string>;

    verify(token: string, options: JwtVerifyOptions): Promise<any>;

    decode(token: string): any;

    decodeComplete(token: string): { header: any; payload: any };
}

export const RS256_TOKEN_GENERATOR = Symbol("RS256_TOKEN_GENERATOR");
export const HS256_TOKEN_GENERATOR = Symbol("HS256_TOKEN_GENERATOR");
export const ES256_TOKEN_GENERATOR = Symbol("ES256_TOKEN_GENERATOR");
export const PS256_TOKEN_GENERATOR = Symbol("PS256_TOKEN_GENERATOR");
/** node:crypto compact JWS (NodeCryptoJwsTokenGenerator), one instance per algorithm */
export const ED25519_TOKEN_GENERATOR = Symbol("ED25519_TOKEN_GENERATOR");
/** Same signature as Ed25519 under its deprecated JOSE name (RFC 9864 §4.1.2) */
export const EDDSA_TOKEN_GENERATOR = Symbol("EDDSA_TOKEN_GENERATOR");
export const ML_DSA_44_TOKEN_GENERATOR = Symbol("ML_DSA_44_TOKEN_GENERATOR");
export const ML_DSA_65_TOKEN_GENERATOR = Symbol("ML_DSA_65_TOKEN_GENERATOR");
export const ML_DSA_87_TOKEN_GENERATOR = Symbol("ML_DSA_87_TOKEN_GENERATOR");

export interface GeneratedSigningKeyPair {
    privateKey: string;
    publicKey: string;
    algorithm: SigningAlgorithm;
}

export interface SigningKeyWithKid {
    privateKey: string;
    kid: string;
    algorithm: SigningAlgorithm;
}

export interface SigningKeyMetadata {
    publicKey: string;
    algorithm: SigningAlgorithm;
}

export interface SigningKeyProvider {
    generateKeyPair(): GeneratedSigningKeyPair;

    getPrivateKey(tenantId: string): Promise<string>;

    getPublicKey(tenantId: string): Promise<string>;

    /**
     * A tenant may hold more than one current key: an RS256 key (always, for
     * ID tokens) and, when it opted in, a key for another algorithm.
     * - with `algorithm`: the current key for that algorithm
     * - without: the tenant's primary key (newest current key), which signs
     *   access and technical tokens
     */
    getSigningKeyWithKid(tenantId: string, algorithm?: SigningAlgorithm): Promise<SigningKeyWithKid>;

    getPublicKeyByKid(kid: string, tenantId: string): Promise<SigningKeyMetadata>;
}

/**
 * Token verification options.
 */
export interface TokenVerificationOptions {
    /** Accept tokens whose exp is in the past (used for id_token_hint, OIDC Core §3.1.2.1) */
    ignoreExpiration?: boolean;
    /** Clock skew tolerance in seconds for time-based claims */
    clockTolerance?: number;
    /**
     * Accept only keys of these algorithms, for tokens whose kind fixes the
     * algorithm: an id_token_hint must carry an algorithm the client's ID
     * tokens are signed with (idTokenHintAlgorithmsForClient; RFC 8725 §3.12).
     * Omitted: any registered algorithm (access tokens).
     */
    algorithms?: readonly SigningAlgorithm[];
}

export interface TokenVerifier {
    verify(token: string, tenantId: string, options?: TokenVerificationOptions): Promise<any>;
}

export const TOKEN_VERIFICATION_SERVICE = Symbol("TOKEN_VERIFICATION_SERVICE");

export const SIGNING_KEY_PROVIDER = Symbol("SIGNING_KEY_PROVIDER");

/**
 * Options accepted when signing a tenant token; the key material, kid and
 * algorithm always come from the tenant's current signing key.
 */
export type TokenSigningOptions = Omit<JwtSignOptions, "privateKey" | "keyid" | "algorithm">;

export interface TokenSigner {
    /** Access and technical tokens: signed with the tenant's primary key. */
    signForTenant(tenantId: string, payload: any, options?: TokenSigningOptions): Promise<string>;

    /**
     * ID tokens: signed with the tenant's current key of `algorithm`, the
     * client's id_token_signed_response_alg (RS256 by default). Throws
     * NotFoundException when the tenant has no current key of that algorithm.
     */
    signIdTokenForTenant(
        tenantId: string,
        algorithm: SigningAlgorithm,
        payload: any,
        options?: TokenSigningOptions,
    ): Promise<string>;
}

export const TOKEN_SIGNING_SERVICE = Symbol("TOKEN_SIGNING_SERVICE");
