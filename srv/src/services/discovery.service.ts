import {Injectable} from "@nestjs/common";
import {Environment} from "../config/environment.service";
import {createHash} from "crypto";
import {idTokenSigningAlgorithmsForTenant, SigningAlgorithm} from "../core/signing-algorithms";
import {tenantIssuer} from "../core/tenant-issuer";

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
    code_challenge_methods_supported: string[];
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
    private static readonly CODE_CHALLENGE_METHODS_SUPPORTED = ["S256"];

    /**
     * Builds the OIDC Discovery document for a given base URL and tenant domain.
     *
     * The issuer is the tenant's own (tenantIssuer); the endpoints are shared by all tenants.
     *
     * id_token_signing_alg_values_supported lists the ID token algorithms a
     * client of this tenant can actually get (idTokenSigningAlgorithmsForTenant):
     * RS256, which OIDC Discovery 1.0 §3 requires and every client gets unless
     * it registers otherwise, plus the tenant's signing algorithm, which a client
     * can register as id_token_signed_response_alg. Access tokens may use the
     * tenant's algorithm too; resource servers learn it from the JWT header
     * `alg`/`kid` and the JWKS.
     *
     * @param baseUrl - The base URL derived from request headers (protocol + host)
     * @param tenantDomain - The tenant domain from the URL path parameter
     * @param tenantSigningAlgorithm - The tenant's stored signing algorithm
     * @returns An object containing the JSON body and SHA-256 ETag
     */
    buildDocument(
        baseUrl: string,
        tenantDomain: string,
        tenantSigningAlgorithm: SigningAlgorithm,
    ): { body: string; etag: string } {
        const effectiveBase = Environment.get("ISSUER") || baseUrl;
        const issuer = tenantIssuer(effectiveBase, tenantDomain);
        const document: DiscoveryDocument = {
            issuer,
            authorization_endpoint: `${effectiveBase}/api/oauth/authorize`,
            token_endpoint: `${effectiveBase}/api/oauth/token`,
            userinfo_endpoint: `${effectiveBase}/api/oauth/userinfo`,
            jwks_uri: `${issuer}/.well-known/jwks.json`,
            introspection_endpoint: `${effectiveBase}/api/oauth/introspect`,
            revocation_endpoint: `${effectiveBase}/api/oauth/revoke`,
            end_session_endpoint: `${effectiveBase}/api/oauth/logout`,
            scopes_supported: DiscoveryService.SCOPES_SUPPORTED,
            response_types_supported: DiscoveryService.RESPONSE_TYPES_SUPPORTED,
            grant_types_supported: DiscoveryService.GRANT_TYPES_SUPPORTED,
            subject_types_supported: DiscoveryService.SUBJECT_TYPES_SUPPORTED,
            id_token_signing_alg_values_supported: idTokenSigningAlgorithmsForTenant(tenantSigningAlgorithm),
            token_endpoint_auth_methods_supported: DiscoveryService.TOKEN_ENDPOINT_AUTH_METHODS_SUPPORTED,
            code_challenge_methods_supported: DiscoveryService.CODE_CHALLENGE_METHODS_SUPPORTED,
        };

        const body = JSON.stringify(document);
        const etag = `"${createHash("sha256").update(body).digest("hex")}"`;

        return {body, etag};
    }
}
