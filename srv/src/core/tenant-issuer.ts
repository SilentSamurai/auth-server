/**
 * Issuer identifier of a tenant: `{ISSUER}/{tenantDomain}`.
 *
 * It is the `issuer` of the tenant's discovery document and the `iss` of every token the
 * tenant signs. The document is served from `{issuer}/.well-known/openid-configuration`,
 * which is what makes the two match (OIDC Discovery 1.0 §4.3, RFC 8414 §3.3).
 *
 * @param baseIssuer - The configured ISSUER (public base URL of the server)
 * @param tenantDomain - The domain of the tenant whose keys sign the token
 */
export function tenantIssuer(baseIssuer: string, tenantDomain: string): string {
    return `${baseIssuer.replace(/\/+$/, "")}/${tenantDomain}`;
}
