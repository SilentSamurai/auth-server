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
export const EDDSA_TOKEN_GENERATOR = Symbol("EDDSA_TOKEN_GENERATOR");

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

    getSigningKeyWithKid(tenantId: string): Promise<SigningKeyWithKid>;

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
    signForTenant(tenantId: string, payload: any, options?: TokenSigningOptions): Promise<string>;
}

export const TOKEN_SIGNING_SERVICE = Symbol("TOKEN_SIGNING_SERVICE");
