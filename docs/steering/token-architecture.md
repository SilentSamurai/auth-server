---
inclusion: manual
---

# Token Architecture — Scope/Role Separation

The JWT token model separates OAuth scopes from internal roles. These are independent concerns and must never be mixed.

## Token Types

| Token Type       | Grant Type        | Has User | Contains `roles` | Contains `scopes` | Refresh Token |
|------------------|-------------------|----------|-------------------|---------------------|---------------|
| `TenantToken`    | `authorization_code`, `password`, `refresh_token` | Yes | Yes | Yes | Yes |
| `TechnicalToken` | `client_credentials` | No | No — `roles` field absent | Yes | No |

## Token Fields

| Field                   | Contains                                                   | Used By                  | Purpose                            |
|-------------------------|------------------------------------------------------------|--------------------------|------------------------------------|
| `sub` (JWT)            | User UUID (TenantToken) or Client UUID (TechnicalToken)    | All consumers            | Subject identifier per RFC 7519    |
| `scopes` (JWT)         | OIDC values: `openid`, `profile`, `email`                  | OAuth client libraries   | Client access control per RFC 6749 |
| `roles` (JWT)          | Role enums and namespaced app-owned roles (`{clientAlias}:{roleName}`) | CASL ability factory, UI | User authorization                 |
| `scope` (HTTP response)| Space-delimited OIDC scopes                                | OAuth client libraries   | RFC 6749 §3.3 compliance           |
| `tenant` (JWT)         | `{ id, name, domain }`                                     | All consumers            | Tenant context for this token      |
| `email` (JWT)          | User email string                                          | Resource servers         | User identity                      |
| `grant_type` (JWT)     | `authorization_code`, `password`, `client_credentials`, `refresh_token` | Resource servers | How the token was obtained        |
| `iat` (JWT)            | Issued-at Unix timestamp                                   | All consumers            | RFC 7519                           |
| `exp` (JWT)            | Expiration Unix timestamp                                  | All consumers            | RFC 7519                           |
| `iss` (JWT)            | Issuer URL (tenant-scoped)                                 | All consumers            | RFC 7519                           |
| `aud` (JWT)            | Audience claim — see [Audience Model](audience-model.md)   | Resource servers         | Token validation                   |

## Rules

- `scopes` must only contain OIDC values. Never put role names in `scopes`.
- `roles` must only contain role enum names (`SUPER_ADMIN`, `TENANT_ADMIN`, `TENANT_VIEWER`) and namespaced app-owned roles (`{clientAlias}:{roleName}`). Never put OIDC values in `roles`.
- CASL abilities are derived from `token.roles`, never from `token.scopes`.
- `isSuperAdmin` checks `roles.includes('SUPER_ADMIN')` combined with the super tenant domain. It does not check scopes or app-owned roles.
- OAuth scope resolution is a two-way intersection: `requested \u2229 client.allowedScopes`. Roles are not involved in scope
  computation.
- When `scope` is omitted from a token request, the client's full `allowedScopes` are used as the default.
- `TechnicalToken` (client_credentials) has `scopes` but no `roles` field — there is no user.
- `TenantToken` (user grants) has both `scopes` and `roles`.

## Role Naming Conventions

| Role Type    | Format             | Example                                        | Namespace     |
|--------------|--------------------|------------------------------------------------|---------------|
| Internal     | `ROLE_NAME`        | `SUPER_ADMIN`, `TENANT_ADMIN`, `TENANT_VIEWER` | Global        |
| Tenant-local | `roleName`         | `reviewer`, `billing-admin`, `developer`       | Per tenant    |
| App-owned    | `appName:roleName` | `todo-app:editor`, `crm-app:sales-manager`     | Per app       |

- Internal and tenant-local role names must never contain the `:` separator.
- App-owned roles must always use the `{clientAlias}:{roleName}` format.
- A role name alone is ambiguous — `reviewer` could be a tenant-local role or an old naming convention. Always include
  the full namespaced form in tokens.

## Token Issuance Flow

```
[Token Request] 
  -> [Client Auth] -> [Password/Code/Client validation]
  -> [ScopeResolverService.resolveScopes(requested, clientAllowed)]  // Two-way intersection
  -> [fetch user roles from DB]
  -> [AuthService.createUserAccessToken(user, tenant, scopes, roles)]  // Separate params
  -> [TokenSigningService.signForTenant(tenantId, payload)]  // tenant's primary key (RS256 unless opted in)
  -> [Persist refresh token family in DB]
  -> [Return { access_token, refresh_token, id_token?, scope, token_type, expires_in }]
```

## Key Services

| Service                          | Responsibility                                                                                    |
|----------------------------------|---------------------------------------------------------------------------------------------------|
| `ScopeResolverService`          | Computes the two-way intersection of requested scopes and client allowed scopes. Throws `invalid_scope` if empty. |
| `ScopeNormalizer`               | Splits, deduplicates, sorts scope strings. Pure utility, no role awareness.                       |
| `CaslAbilityFactory`            | Reads `token.roles` to build CASL permission rules. Never reads `token.scopes`.                   |
| `SecurityService.isSuperAdmin()`| Checks `token.roles` for `SUPER_ADMIN` + super tenant domain (`auth.server.com`).                 |
| `AuthService.createUserAccessToken()` | Accepts scopes and roles as separate parameters. Builds the JWT payload.                    |
| `TokenIssuanceService`          | Orchestrates scope resolution (two-way) and role fetching from DB, then delegates to AuthService.  |
| `TokenSigningService`           | Signs tenant tokens with the algorithm recorded on the key: access/technical tokens with the tenant's primary key, ID tokens always with its current RS256 key. |
| `TokenVerificationService`      | Resolves the key by `kid`, requires header `alg` == key `alg`, then verifies with the generator for the key's algorithm (the key decides, RFC 8725 §3.1). Called via `AuthService.validateAccessToken` and `IdTokenHintValidator` (which accepts only RS256). |
| `KeyManagementService`          | Creates and rotates a tenant's key set: an RS256 key always, plus the opted-in key (`ES256`, `EdDSA` or `ML-DSA-44/65/87`). |

## Signing Algorithms

- Registry: `srv/src/core/signing-algorithms.ts` (`RS256`, `ES256`, `EdDSA`, `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`).
  Nothing outside it is generated, signed, verified or advertised. ES256/EdDSA are classical; ML-DSA (FIPS 204, JOSE
  names and the `AKP` key type from RFC 9964) is post-quantum. Recommended PQ level: `ML-DSA-65`.
- ID tokens are always `RS256` (`ID_TOKEN_SIGNING_ALGORITHM`): OIDC Core 1.0 §15.1 requires it and discovery must list it.
  Every tenant therefore keeps a current RS256 key.
- Access and technical tokens use the tenant's primary key: the newest current key. It is RS256 unless the tenant opted in
  through `TOKEN_SIGNING_ALGORITHM` (default for new tenants and rotations) or
  `PUT /api/admin/tenant/:tenantId/keys` with `{"algorithm": "ES256" | "EdDSA" | "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87"}`.
  ML-DSA never signs ID tokens (they stay RS256, which also keeps `id_token_hint` in logout URLs small).
- `JWKS_MAX_ACTIVE_KEYS_PER_TENANT` caps published keys per algorithm, so one rotation never drops a key that is still
  inside the overlap window.
- Routing is an explicit `switch` over the algorithm in `TokenSigningService.signWithAlgorithm` and
  `TokenVerificationService.verifierFor`, one injected generator per algorithm (`RS256_`, `ES256_`, `EDDSA_`,
  `ML_DSA_44_` / `ML_DSA_65_` / `ML_DSA_87_TOKEN_GENERATOR`); its `never` default makes a registry entry without a case
  a compile error. RS256/ES256 use `jsonwebtoken`; EdDSA and ML-DSA use `NodeCryptoJwsTokenGenerator`, a `node:crypto`
  compact-JWS generator (one instance per `alg`, `crypto.sign(null, …)`), because `jsonwebtoken` supports neither.
  Each generator also rejects keys of the wrong type for its `alg`.
- Verification picks the generator from the algorithm recorded on the key behind `kid`, never from the token alone, and
  requires the header `alg` to match it. Callers that verify one kind of token restrict the algorithms:
  `IdTokenHintValidator` accepts only `ID_TOKEN_SIGNING_ALGORITHM` (RFC 8725 §3.12).
- Code that only reads a token's header or claims uses `decodeJwtPayload` / `decodeJwtComplete`
  (`srv/src/core/jwt-decode.ts`): decoding is algorithm-agnostic and never a reason to inject a generator.
- ML-DSA access tokens are large (~3.9 / ~5.1 / ~6.9 KB for ML-DSA-44 / 65 / 87). The `Authorization` header line must
  fit the proxy's header buffer (nginx `large_client_header_buffers`, 8 KB by default); see
  `docs/resource-server-verification.md#token-size`.

## Default Scopes

- Client allowed scopes default: `openid profile email`
- Technical token default scopes: `['openid', 'profile', 'email']`
- Do not include `tenant.read`, `tenant.write`, or any role-derived values in scope defaults.

## Token Verification

### Local Verification (Recommended for Resource Servers)

Resource servers should verify tokens locally using the tenant's JWKS endpoint. This avoids a network roundtrip to the
auth server for every request. See [Resource Server Verification](resource-server-verification.md) and
[JWKS Endpoint](jwks-endpoint.md) for implementation details and caching strategies.

### Remote Verification

For cases where local verification is not feasible, use the `/api/oauth/verify` or `/api/oauth/introspect` endpoints.
See [Token API](token-api.md).

## UI Integration

- `DecodedToken` interface has both `scopes: string[]` and `roles: string[]`.
- `isSuperAdmin()` and `isTenantAdmin()` read from `roles`, not `scopes`.
- `TokenVerificationService` validates both `scopes` and `roles` are present arrays.
- The UI admin and user sections are completely independent — no shared components, dialogs, or API services.
