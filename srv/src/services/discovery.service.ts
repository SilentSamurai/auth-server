import {Injectable} from "@nestjs/common";
import {Environment} from "../config/environment.service";
import {createHash} from "crypto";
import {isSigningAlgorithm, SigningAlgorithm} from "../core/signing-algorithms";

/**
 * OIDC Discovery Document metadata as defined by OpenID Connect Discovery 1.0 §4.
 * Contains all required metadata fields for OIDC relying party auto-configuration.
 */
export interface DiscoveryDocument {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    userinfo_endpoint: string;
    jwks_uri: string;
    introspection_endpoint: string;
    revocation_endpoint: string;
    end_session_endpoint: string;
    scopes_supported: string[];
    response_types_supported: string[];
    grant_types_supported: string[];
    subject_types_supported: string[];
    id_token_signing_alg_values_supported: string[];
    token_endpoint_auth_methods_supported: string[];
}

/**
 * Service for building OIDC Discovery documents.
 * Pure computation service with no dependencies — constructs the metadata JSON
 * from a base URL and tenant domain, and computes a SHA-256 ETag for caching.
 */
@Injectable()
export class DiscoveryService {
    /**
     * Static OIDC metadata values that don't change per request.
     * These represent the Auth Server's supported capabilities.
     */
    private static readonly SCOPES_SUPPORTED = ["openid", "profile", "email", "offline_access"];
    private static readonly RESPONSE_TYPES_SUPPORTED = ["code"];
    private static readonly GRANT_TYPES_SUPPORTED = ["authorization_code", "client_credentials", "refresh_token"];
    private static readonly SUBJECT_TYPES_SUPPORTED = ["public"];
    private static readonly TOKEN_ENDPOINT_AUTH_METHODS_SUPPORTED = ["client_secret_basic", "client_secret_post"];

    /**
     * Signing algorithms advertised in discovery, from config.
     *
     * `ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED` is a comma-separated list. Values
     * that are not in the signing algorithm registry are ignored so discovery
     * never advertises an algorithm the server cannot actually produce.
     * Defaults to RS256 (the only algorithm wired end-to-end in PR 2).
     */
    private static resolveSigningAlgorithms(): SigningAlgorithm[] {
        const configured = Environment.get("ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED", "RS256");
        return configured
            .split(",")
            .map((value) => value.trim())
            .filter(isSigningAlgorithm);
    }

    /**
     * Builds the OIDC Discovery document for a given base URL and tenant domain.
     *
     * @param baseUrl - The base URL derived from request headers (protocol + host)
     * @param tenantDomain - The tenant domain from the URL path parameter
     * @returns An object containing the JSON body and SHA-256 ETag
     */
    buildDocument(baseUrl: string, tenantDomain: string): { body: string; etag: string } {
        const effectiveBase = Environment.get("ISSUER") || baseUrl;
        const document: DiscoveryDocument = {
            issuer: effectiveBase,
            authorization_endpoint: `${effectiveBase}/api/oauth/authorize`,
            token_endpoint: `${effectiveBase}/api/oauth/token`,
            userinfo_endpoint: `${effectiveBase}/api/oauth/userinfo`,
            jwks_uri: `${effectiveBase}/${tenantDomain}/.well-known/jwks.json`,
            introspection_endpoint: `${effectiveBase}/api/oauth/introspect`,
            revocation_endpoint: `${effectiveBase}/api/oauth/revoke`,
            end_session_endpoint: `${effectiveBase}/api/oauth/logout`,
            scopes_supported: DiscoveryService.SCOPES_SUPPORTED,
            response_types_supported: DiscoveryService.RESPONSE_TYPES_SUPPORTED,
            grant_types_supported: DiscoveryService.GRANT_TYPES_SUPPORTED,
            subject_types_supported: DiscoveryService.SUBJECT_TYPES_SUPPORTED,
            id_token_signing_alg_values_supported: DiscoveryService.resolveSigningAlgorithms(),
            token_endpoint_auth_methods_supported: DiscoveryService.TOKEN_ENDPOINT_AUTH_METHODS_SUPPORTED,
        };

        const body = JSON.stringify(document);
        const etag = `"${createHash("sha256").update(body).digest("hex")}"`;

        return {body, etag};
    }
}
