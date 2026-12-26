# Resource Server Verification

This guide explains how resource servers should verify access tokens issued by this Auth Server in a multi-tenant
environment.

## Overview

Every tenant is its own issuer: the `iss` claim is `{ISSUER}/{tenantDomain}`. Tenant isolation is enforced through:

1. **`iss` claim** — Names the tenant that issued the token
2. **Per-tenant RSA key pairs** — Each tenant has its own signing keys with unique `kid` values
3. **`tenant_id` claim** — Every token contains the UUID of the issuing tenant
4. **Tenant-scoped JWKS endpoint** — Each tenant's keys are published at a dedicated endpoint

Resource servers must verify both the cryptographic signature AND the tenant context to prevent cross-tenant token
reuse.

---

## Verification Checklist

Follow these steps in order when verifying an access token:

| Step | Action                                                  | Purpose                                                   |
|------|---------------------------------------------------------|-----------------------------------------------------------|
| 1    | Extract `kid` from JWT JOSE header                      | Identify which key was used to sign the token             |
| 2    | Fetch JWKS from `/{tenantDomain}/.well-known/jwks.json` | Get the public keys for the expected tenant               |
| 3    | Find JWK with matching `kid`                            | Locate the correct verification key                       |
| 4    | Verify the signature with the JWK's `alg`               | Confirm the token was signed by the tenant's private key  |
| 5    | Validate standard claims (`exp`, `nbf`, `iss`, `aud`)   | Ensure token is not expired and intended for your service |
| 6    | Confirm `tenant_id` matches expected tenant             | Prevent cross-tenant token reuse                          |

---

## Step-by-Step Verification

### 1. Extract the `kid` from the JWT Header

The JWT header contains the Key ID (`kid`) that identifies which key was used to sign the token.

```javascript
const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
const kid = header.kid;
const alg = header.alg; // "RS256" by default; must equal the matching JWK's alg
```

> Access tokens are `RS256` unless the tenant opted into `ES256`, `Ed25519` or post-quantum `ML-DSA-44` / `ML-DSA-65` /
> `ML-DSA-87`. The examples below use `RS256`; for an opted-in tenant, verify with the JWK's `alg` (see
> [Opted-in algorithms](#opted-in-algorithms-es256-eddsa-ml-dsa)) and reject the token if its header `alg` differs from
> the JWK's `alg`. ML-DSA tokens are several KB — see [Token Size](#token-size).

### 2. Fetch the JWKS for the Expected Tenant

Request the JSON Web Key Set from the tenant-specific endpoint. You must know the tenant domain in advance.

```http
GET /{tenantDomain}/.well-known/jwks.json
Accept: application/json
```

**Response:**

```json
{
    "keys": [
        {
            "kty": "RSA",
            "alg": "RS256",
            "use": "sig",
            "kid": "a1b2c3d4e5f6g7h8",
            "n": "...",
            "e": "AQAB"
        }
    ]
}
```

### 3. Find the JWK with Matching `kid`

Locate the key in the JWKS that matches the `kid` from the JWT header.

```javascript
const jwk = jwks.keys.find(k => k.kid === kid);
if (!jwk) {
    throw new Error('Key not found for kid');
}
```

### 4. Verify the RS256 Signature

Use the JWK to verify the token signature.

```javascript
const {createPublicKey} = require('crypto');
const jwt = require('jsonwebtoken');

const keyObject = createPublicKey({
    key: {kty: 'RSA', n: jwk.n, e: jwk.e},
    format: 'jwk',
});
const pem = keyObject.export({type: 'spki', format: 'pem'});

const payload = jwt.verify(token, pem, {algorithms: ['RS256']});
```

#### Opted-in algorithms (ES256, Ed25519, ML-DSA)

`jsonwebtoken` verifies `RS256` and `ES256`, but neither `Ed25519` (RFC 9864) nor ML-DSA (RFC 9964). Use a JOSE library
that implements them, or `node:crypto` on Node.js 24 with OpenSSL 3.5 (the version in this repo's `.nvmrc`).

ML-DSA public keys are published as `AKP` JWKs (`{"kty": "AKP", "alg": "ML-DSA-65", "pub": "…"}`). Keep `alg` when
importing the key: it names the ML-DSA parameter set. JOSE ML-DSA is pure ML-DSA with an empty context string, so the
signing input is verified directly (no digest):

```javascript
const {createPublicKey, verify} = require('crypto');

const ML_DSA = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];
const [encodedHeader, encodedPayload, signature] = token.split('.');
const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString());

if (!ML_DSA.includes(jwk.alg) || header.alg !== jwk.alg) {
    throw new Error('Unexpected alg');
}
const key = createPublicKey({key: {kty: jwk.kty, alg: jwk.alg, pub: jwk.pub}, format: 'jwk'});
const valid = verify(
    null,
    Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii'),
    key,
    Buffer.from(signature, 'base64url'),
);
if (!valid) {
    throw new Error('Invalid signature');
}
const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString());
// Then validate exp / nbf / iss / aud (step 5) and tenant_id (step 6) yourself.
```

`Ed25519` works the same way with `{kty: 'OKP', crv: 'Ed25519', x: jwk.x}`. Tenants that opted in before `Ed25519`
replaced the deprecated name `EdDSA` (RFC 9864) may still use `"alg": "EdDSA"`: same key and signature, other name.

### 5. Validate Standard Claims

Verify the standard JWT claims:

| Claim | Validation                                                  |
|-------|-------------------------------------------------------------|
| `exp` | Token must not be expired                                   |
| `nbf` | Token must be valid at current time                         |
| `iss` | Must equal the expected tenant's issuer (e.g., `https://auth.server.com/acme.example.com`) |
| `aud` | Must include your resource server's audience                |

### 6. Confirm `tenant_id` Matches Expected Tenant

**This is the critical step for multi-tenant isolation.**

```javascript
if (payload.tenant_id !== expectedTenantId) {
    throw new Error('Token tenant_id does not match expected tenant');
}
```

The `tenant_id` claim in the token must match the tenant whose resources are being accessed. This prevents a token
issued for Tenant A from being used to access Tenant B's resources.

---

## Complete Verification Example

```javascript
const {createPublicKey} = require('crypto');
const jwt = require('jsonwebtoken');

async function verifyToken(token, expectedTenantDomain, expectedTenantId) {
    // Step 1: Extract kid from header
    const header = JSON.parse(
        Buffer.from(token.split('.')[0], 'base64url').toString()
    );

    if (header.alg !== 'RS256') {
        throw new Error('Unsupported algorithm');
    }

    // Step 2: Fetch JWKS for the expected tenant
    const jwksRes = await fetch(
        `https://auth.server.com/${expectedTenantDomain}/.well-known/jwks.json`
    );
    if (!jwksRes.ok) {
        throw new Error('Failed to fetch JWKS');
    }
    const jwks = await jwksRes.json();

    // Step 3: Find matching JWK
    const jwk = jwks.keys.find(k => k.kid === header.kid);
    if (!jwk) {
        throw new Error('Key not found for kid');
    }

    // Step 4: Verify signature
    const keyObject = createPublicKey({
        key: {kty: 'RSA', n: jwk.n, e: jwk.e},
        format: 'jwk',
    });
    const pem = keyObject.export({type: 'spki', format: 'pem'});

    const payload = jwt.verify(token, pem, {
        algorithms: ['RS256'],
        issuer: `https://auth.server.com/${expectedTenantDomain}`,
    });

    // Step 5: Standard claims validated by jwt.verify above

    // Step 6: Confirm tenant_id
    if (payload.tenant_id !== expectedTenantId) {
        throw new Error('Token tenant_id does not match expected tenant');
    }

    return payload;
}
```

---

## Token Size

ML-DSA signatures are large, and so are the access tokens signed with them. Measured on this server (client
credentials and authorization code tokens with one role and one audience):

| Access token `alg` | Signature (base64url chars) | Access token | Left in one 8 KB header line |
|--------------------|-----------------------------|--------------|------------------------------|
| `RS256`            | 342                         | ~1.1 KB      | ~7 KB                        |
| `ES256` / `Ed25519`  | 86                          | ~0.8 KB      | ~7.3 KB                      |
| `ML-DSA-44`        | 3227                        | ~3.9 KB      | ~4.2 KB                      |
| `ML-DSA-65`        | 4412                        | ~5.1 KB      | ~3 KB                        |
| `ML-DSA-87`        | 6170                        | ~6.9 KB      | ~1.2 KB                      |

Claims add to that: each extra role or audience adds its length (×4/3 for base64url). ID tokens are `RS256` unless a
client registers the tenant's algorithm for them, so `id_token_hint` in logout URLs stays small; a client that registers
an ML-DSA algorithm gets ID tokens (and logout URLs) of the same size class.

Limits to check on every hop that carries `Authorization: Bearer <token>` — in front of the auth server and in front of
each resource server:

| Component              | Setting                                                    | Default                    |
|------------------------|------------------------------------------------------------|----------------------------|
| nginx                  | `large_client_header_buffers` — one header line must fit one buffer, else `400 Request Header Or Cookie Too Large` (also used for HTTP/2) | `4 8k` |
| ingress-nginx          | controller ConfigMap key `large-client-header-buffers` (controller-wide; there is no per-Ingress annotation) | `4 8k` |
| Apache httpd           | `LimitRequestFieldSize` (per header)                       | `8190` bytes               |
| Node.js                | `--max-http-header-size` (all headers together)            | 16 KB                      |
| Browser cookies        | one cookie                                                 | ~4 KB — ML-DSA tokens do not fit (this server never puts tokens in cookies) |

**Recommendation.** `ML-DSA-65` (NIST category 3) fits the 8 KB defaults with ~3 KB to spare. `ML-DSA-87` fits, but
with only ~1.2 KB: a user with many app-owned roles, a long tenant name or domain, or several audiences can push it past
8 KB. Before a tenant opts into `ML-DSA-87`, raise the header buffer on every proxy, for example
`large-client-header-buffers: "4 16k"` (see the per-proxy settings in the table above). The integration test
`srv/tests/signing-algorithm-opt-in.integration.spec.ts` asserts a size budget per level.

---

## Common Mistakes

| Mistake                                         | Consequence                                         | Prevention                                                               |
|-------------------------------------------------|-----------------------------------------------------|--------------------------------------------------------------------------|
| Trusting signature without checking `tenant_id` | Token from Tenant A can access Tenant B's resources | Always verify `payload.tenant_id === expectedTenantId`                   |
| Fetching JWKS from wrong tenant endpoint        | Verification fails or succeeds with wrong key       | Use the tenant-specific endpoint `/{tenantDomain}/.well-known/jwks.json` |
| Caching JWKS across tenants                     | Key confusion, verification failures                | Cache keys per-tenant, keyed by tenant domain                            |
| Using global JWKS endpoint                      | May receive keys from wrong tenant                  | Always use tenant-scoped JWKS endpoint                                   |
| Ignoring `kid` mismatch                         | Verification with wrong key                         | Ensure `kid` in JWT header matches `kid` in JWK                          |

---

## Why Tenant-Scoped Verification Matters

All tenants share one server and, by default, one audience. If a resource server fetches keys for whatever tenant a token
names, and checks neither `iss` nor `tenant_id` against the tenant it expects:

1. An attacker obtains a valid token for Tenant A
2. The attacker presents the token to a resource server for Tenant B
3. Signature verification succeeds (the key is valid)
4. The attacker gains access to Tenant B's resources

By requiring `tenant_id` to match the expected tenant, you ensure that tokens are only valid within their issuing
tenant's context.

---

## Token Claims Reference

Access tokens are RS256-signed JWTs. The payload contains the following claims:

### Standard Claims

| Claim | Description                                                                     | Example                                |
|-------|---------------------------------------------------------------------------------|----------------------------------------|
| `iss` | Issuer of the tenant that issued the token, `{ISSUER}/{tenantDomain}`           | `https://auth.server.com/acme.example.com` |
| `sub` | Subject — user ID (UUID) for user tokens; `oauth` for client_credentials tokens | `550e8400-e29b-41d4-a716-446655440000` |
| `aud` | Audience — JSON array of intended recipients                                    | `["my-api", "auth.server.com"]`        |
| `exp` | Expiration time (Unix timestamp)                                                | `1700000000`                           |
| `nbf` | Not valid before (Unix timestamp)                                               | `1699999000`                           |
| `iat` | Issued at (Unix timestamp)                                                      | `1699999000`                           |
| `jti` | JWT ID — unique token identifier                                                | `550e8400-e29b-41d4-a716-446655440001` |

### Auth Server Claims

| Claim        | Description                                                                 | Example                                                                 |
|--------------|-----------------------------------------------------------------------------|-------------------------------------------------------------------------|
| `tenant_id`  | Issuing tenant's UUID                                                       | `550e8400-e29b-41d4-a716-446655440002`                                  |
| `tenant`     | Issuing tenant object: `{id, name, domain}`                                 | `{"id":"...","name":"Acme","domain":"acme.local"}`                      |
| `scope`      | Space-delimited OIDC scopes (never contains role names)                     | `openid profile email`                                                  |
| `roles`      | Array of role names (user tokens only; absent on client_credentials tokens) | `["TENANT_ADMIN"]`                                                      |
| `client_id`  | OAuth client that requested the token                                       | `my-client.local`                                                       |
| `grant_type` | OAuth grant used to obtain the token                                        | `authorization_code`, `password`, `client_credentials`, `refresh_token` |

### App-Owned Roles

When a user has roles assigned via app subscriptions, those roles appear in the `roles` array using the format
`"appName:roleName"`:

```json
{
  "roles": ["TENANT_ADMIN", "my-app:editor", "my-app:viewer"]
}
```

### Subscribed User Tokens

When a token is issued for a user accessing a tenant via an app subscription (rather than direct membership), the
token also includes a `userTenant` claim identifying the user's home tenant:

```json
{
  "tenant_id": "issuing-tenant-uuid",
  "tenant": {"id": "issuing-tenant-uuid", "name": "App Tenant", "domain": "app.local"},
  "userTenant": {"id": "user-home-tenant-uuid", "name": "User Tenant", "domain": "user.local"}
}
```

`roles` are then the user's roles in `userTenant`, not in `tenant`: `TENANT_ADMIN` means an admin of the subscriber
tenant. The auth server gives such a token no rights over either tenant in its own API, only over the user's own profile.
Apps must read `roles` together with `userTenant` as well.

### Token Type Differences

| Claim        | User Token (`TenantToken`)                           | Machine Token (`TechnicalToken`)  |
|--------------|------------------------------------------------------|-----------------------------------|
| `sub`        | User UUID                                            | `oauth`                           |
| `roles`      | Present (array of role names)                        | Absent                            |
| `grant_type` | `authorization_code`, `password`, or `refresh_token` | `client_credentials`              |
| `scope`      | OIDC scopes granted to the user                      | OIDC scopes granted to the client |

---

## Error Handling

When token verification fails, return HTTP 401 with:

```http
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer error="invalid_token"
Content-Type: application/json

{
  "error": "invalid_token",
  "error_description": "The access token is invalid or has expired"
}
```

Do not reveal whether the failure was due to:

- Expired token
- Wrong tenant
- Invalid signature
- Unknown key

This prevents information leakage that could aid attackers.
