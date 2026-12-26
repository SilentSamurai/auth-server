# Client API

OAuth clients (applications) are registered per tenant. Each client has a unique `clientId` and, for confidential
clients, a `clientSecret`. The secret is only revealed at creation time or when rotated.

Every tenant starts with two clients: the default client, which the auth server's own pages use, and `auth-idp`, the
[command line](tenant-cli.md). Delete the second one if nobody should use the command line in the tenant.

All endpoints require a valid JWT bearer token (`Authorization: Bearer <token>`).

---

## Client Object

A client object returned by the API has the following shape:

```json
{
    "id": "uuid",
    "clientId": "uuid",
    "name": "string",
    "alias": "string | null",
    "redirectUris": ["string"],
    "allowedScopes": "string",
    "grantTypes": "string",
    "responseTypes": "string",
    "tokenEndpointAuthMethod": "string",
    "isPublic": false,
    "requirePkce": false,
    "allowPasswordGrant": false,
    "allowRefreshToken": true,
    "allowedResources": ["string"] | null,
    "idTokenSignedResponseAlg": "RS256",
    "tenantId": "uuid",
    "createdAt": "ISO 8601 timestamp"
}
```

> **Note:** The stored secrets of a client, hashed as they are, are in no response of the API. The plain-text secret is
> returned once, at creation or rotation time.

---

## Endpoints

### Create Client

```http
POST /api/clients/create
```

`protected`  `application/json`

Creates a new OAuth client for a tenant. The caller must have permission to create clients in the specified tenant.

**Request Body**

| Parameter                 | Required | Default                 | Description                                                                   |
|---------------------------|----------|-------------------------|-------------------------------------------------------------------------------|
| `tenantId`                | Yes      | —                       | UUID of the tenant to create the client in                                    |
| `name`                    | Yes      | —                       | Display name for the client (max 128 characters)                              |
| `redirectUris`            | No       | `[]`                    | Array of redirect URIs (see [Redirect URIs](#redirect-uris))                  |
| `allowedScopes`           | No       | `""` (empty)            | Space-delimited scope string (e.g., `"openid profile email"`), see [Allowed scopes and resources](#allowed-scopes-and-resources) |
| `grantTypes`              | No       | `"authorization_code"`  | Space-delimited grant types (e.g., `"authorization_code client_credentials"`) |
| `responseTypes`           | No       | `"code"`                | Space-delimited response types (e.g., `"code"`)                               |
| `tokenEndpointAuthMethod` | No       | `"client_secret_basic"` | Token endpoint auth method (e.g., `"client_secret_post"`, `"none"`)           |
| `isPublic`                | No       | `false`                 | If `true`, no client secret is generated (for SPAs and native apps)           |
| `requirePkce`             | No       | `false`                 | If `true`, PKCE is required for authorization code flows                      |
| `allowPasswordGrant`      | No       | `false`                 | If `true`, the resource owner password grant is enabled                       |
| `allowRefreshToken`       | No       | `true`                  | If `false`, refresh tokens will not be issued                                 |
| `allowedResources`        | No       | `null`                  | Array of absolute URIs for resource indicators (RFC 8707), see [Allowed scopes and resources](#allowed-scopes-and-resources) |
| `idTokenSignedResponseAlg` | No      | `"RS256"`               | Algorithm of this client's ID tokens: `RS256` or the tenant's signing algorithm (see [ID token signing algorithm](#id-token-signing-algorithm)) |

**Response** `201 Created`

```json
{
    "client": {
        "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        "clientId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        "name": "My App",
        "alias": null,
        "redirectUris": ["https://myapp.example.com/callback"],
        "allowedScopes": "openid profile email",
        "grantTypes": "authorization_code",
        "responseTypes": "code",
        "tokenEndpointAuthMethod": "client_secret_basic",
        "isPublic": false,
        "requirePkce": true,
        "allowPasswordGrant": false,
        "allowRefreshToken": true,
        "allowedResources": null,
        "idTokenSignedResponseAlg": "RS256",
        "tenantId": "1a2b3c4d-5e6f-7890-abcd-ef1234567890",
        "createdAt": "2024-01-15T10:30:00.000Z"
    },
    "clientSecret": "a3f8b2c1d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1"
}
```

> **Note:** The `clientSecret` is only revealed upon creation. Store it securely — it cannot be retrieved again. For
> public clients (`isPublic: true`), `clientSecret` will be `null`.

---

### List My Clients

```http
GET /api/clients/my/clients
```

`protected`  `application/json`

Returns all clients belonging to the tenant associated with the authenticated user's JWT token. The caller must be able
to read that tenant (its admins and viewers).

**Response** `200 OK`

```json
[
    {
        "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        "clientId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        "name": "My App",
        "alias": "myapp",
        "redirectUris": ["https://myapp.example.com/callback"],
        "allowedScopes": "openid profile email",
        "grantTypes": "authorization_code",
        "responseTypes": "code",
        "tokenEndpointAuthMethod": "client_secret_basic",
        "isPublic": false,
        "requirePkce": true,
        "allowPasswordGrant": false,
        "allowRefreshToken": true,
        "allowedResources": null,
        "idTokenSignedResponseAlg": "RS256",
        "tenantId": "1a2b3c4d-5e6f-7890-abcd-ef1234567890",
        "createdAt": "2024-01-15T10:30:00.000Z"
    }
]
```

---

### Get Client Details

```http
GET /api/clients/{clientId}
```

`protected`  `application/json`

Returns details for a specific client by its `clientId` (UUID). The caller must be able to read the client's tenant (its
admins and viewers, and super admins), otherwise the answer is `403`.

**Path Parameters**

| Parameter  | Description                          |
|------------|--------------------------------------|
| `clientId` | The client's UUID (`clientId` field) |

**Response** `200 OK`

```json
{
    "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
    "clientId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    "name": "My App",
    "alias": null,
    "redirectUris": ["https://myapp.example.com/callback"],
    "allowedScopes": "openid profile email",
    "grantTypes": "authorization_code",
    "responseTypes": "code",
    "tokenEndpointAuthMethod": "client_secret_basic",
    "isPublic": false,
    "requirePkce": true,
    "allowPasswordGrant": false,
    "allowRefreshToken": true,
    "allowedResources": null,
    "idTokenSignedResponseAlg": "RS256",
    "tenantId": "1a2b3c4d-5e6f-7890-abcd-ef1234567890",
    "createdAt": "2024-01-15T10:30:00.000Z"
}
```

> **Note:** The plain-text `clientSecret` is never returned by this endpoint.

---

### Rotate Client Secret

```http
POST /api/clients/{clientId}/rotate-secret
```

`protected`  `application/json`

Generates a new client secret. The caller must have permission to update clients in the client's tenant (its tenant
admin or a super admin), otherwise the answer is `403`. The existing secret remains valid for a 24-hour overlap window
to allow zero-downtime rotation, after which only the new secret is accepted. A public client becomes confidential.

The tenant's default client can't have a secret, because the auth server's own pages sign in with it: the answer is `400`.
Create another client for anything that needs one.

**Path Parameters**

| Parameter  | Description       |
|------------|-------------------|
| `clientId` | The client's UUID |

**Response** `201 Created`

```json
{
    "client": {
        "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        "clientId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        "name": "My App",
        "alias": null,
        "redirectUris": ["https://myapp.example.com/callback"],
        "allowedScopes": "openid profile email",
        "grantTypes": "authorization_code",
        "responseTypes": "code",
        "tokenEndpointAuthMethod": "client_secret_basic",
        "isPublic": false,
        "requirePkce": true,
        "allowPasswordGrant": false,
        "allowRefreshToken": true,
        "allowedResources": null,
        "idTokenSignedResponseAlg": "RS256",
        "tenantId": "1a2b3c4d-5e6f-7890-abcd-ef1234567890",
        "createdAt": "2024-01-15T10:30:00.000Z"
    },
    "clientSecret": "b4c9d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4"
}
```

> **Note:** The new `clientSecret` is only revealed during this rotation operation. The previous secret remains valid
> for 24 hours to allow a graceful transition.

---

### Update Client

```http
PATCH /api/clients/{clientId}
```

`protected`  `application/json`

Updates mutable properties of a client. The caller must have permission to update clients in the client's tenant. Only
the fields listed below can be updated — other fields (such as `grantTypes`, `isPublic`, or
`tokenEndpointAuthMethod`) are fixed after creation, and an update ignores them.

**Path Parameters**

| Parameter  | Description       |
|------------|-------------------|
| `clientId` | The client's UUID |

**Request Body** (all fields optional)

| Parameter            | Type       | Description                                            |
|----------------------|------------|--------------------------------------------------------|
| `name`               | `string`   | New display name (max 128 characters)                  |
| `redirectUris`       | `string[]` | Replacement list of [redirect URIs](#redirect-uris)    |
| `allowedScopes`      | `string`   | Replacement for the [allowed scopes](#allowed-scopes-and-resources) |
| `allowedResources`   | `string[]` | Replacement list of [allowed resources](#allowed-scopes-and-resources); `[]` or `null` removes them all |
| `requirePkce`        | `boolean`  | Enable or disable PKCE requirement                     |
| `allowPasswordGrant` | `boolean`  | Enable or disable the resource owner password grant    |
| `allowRefreshToken`  | `boolean`  | Enable or disable refresh token issuance               |
| `idTokenSignedResponseAlg` | `string` | `RS256` or the tenant's signing algorithm (see below) |

**Response** `200 OK`

Returns the updated client object (same shape as [Get Client Details](#get-client-details)).

---

### Delete Client

```http
DELETE /api/clients/{clientId}
```

`protected`

Permanently deletes a client. The caller must have permission to delete clients in the client's tenant. This action is
irreversible.

**Path Parameters**

| Parameter  | Description       |
|------------|-------------------|
| `clientId` | The client's UUID |

**Response** `200 OK`

```json
{
    "status": "success"
}
```

---

## Redirect URIs

Each redirect URI is one of these, without a fragment (RFC 6749 §3.1.2). Anything else is a `400`.

| Kind                 | Example                                   | Rule                                                                                  |
|----------------------|-------------------------------------------|---------------------------------------------------------------------------------------|
| `https`              | `https://app.example.com/callback`        | Any host                                                                              |
| Loopback `http`      | `http://127.0.0.1:3000/callback`          | `127.0.0.1`, `[::1]` or `localhost` only (RFC 8252 §7.3, RFC 9700 §2.6)               |
| Native app's scheme  | `com.example.app:/oauth2redirect`         | A reversed domain name, so with a period, followed by a slash (RFC 8252 §7.1 and §8.4) |

The redirect URI of a sign-in has to match a registered one exactly. Only the port may differ, and only for `http` on
`127.0.0.1` or `[::1]`: a native app listens on whatever port the system gives it (RFC 8252 §7.3). Such an app registers
`http://127.0.0.1/callback` once. For `localhost` the port has to match, because it is a name and not an IP address.

---

## Allowed scopes and resources

`allowedScopes` lists the scopes a client may request (`scope` in RFC 7591 §2), separated by spaces and in the syntax of
RFC 6749 §3.3. `allowedResources` lists the values it may send as `resource` (RFC 8707). Each is an absolute URI without a
fragment, and a request has to match one exactly. Anything else is a `400`.

A request gets the scopes that it asks for and the client is allowed. If there are none, it is refused with
`invalid_scope`, so nobody can sign in through the authorize endpoint while `allowedScopes` is empty. A `resource` that is
not in the list is refused with `invalid_target`.

Both can be changed at any time, in the API and in the client's Edit dialog. The change applies like this:

| Change           | Next sign-in                                        | Refresh tokens issued before                                             |
|------------------|-----------------------------------------------------|--------------------------------------------------------------------------|
| Scope added      | Can be requested; the user may be asked for consent | Don't get it: a renewal can't exceed the original grant (RFC 6749 §6)    |
| Scope removed    | Is no longer granted                                | Keep it, because the user granted it. Revoke the tokens to end it sooner |
| Resource added   | Can be requested                                    | Can be requested at the next renewal                                     |
| Resource removed | Is refused with `invalid_target`                    | Is refused with `invalid_target` at the next renewal that names it       |

Access tokens that were already issued stay valid until they expire. Why these settings can be changed is recorded as
Decision 10 in [OIDC Compliance Requirements](oauth-oidc-compliance-requirements.md).

---

## ID token signing algorithm

`idTokenSignedResponseAlg` is the client's `id_token_signed_response_alg`
([OIDC Dynamic Client Registration 1.0 §2](https://openid.net/specs/openid-connect-registration-1_0.html#ClientMetadata)).
It defaults to `RS256`, which every relying party supports and expects when it registered nothing else
(OIDC Core 1.0 §3.1.3.7).

- Allowed values are `RS256` and the tenant's signing algorithm (`signingAlgorithm` in the
  [admin tenant API](admin-tenant-api.md#tenant-keys)): the tenant always has current keys for exactly those two. Any other
  value, `none` and `HS*` included, is a `400`.
- The client's ID tokens are signed with the tenant's current key of that algorithm, from the token endpoint for the
  `authorization_code` and `refresh_token` grants alike. The key is published in the tenant's JWKS.
- `at_hash` uses the hash of the ID token's `alg` (OIDC Core 1.0 §3.1.3.6): SHA-256 for `RS256` and `ES256`, SHA-512
  for `Ed25519` (no specification names one; RP libraries such as oauth4webapi use SHA-512). ML-DSA has no
  defined hash, so ML-DSA ID tokens carry no `at_hash`; the claim is optional for ID tokens from the token endpoint.
- An `id_token_hint` (authorize and logout) is accepted only if it is signed with `RS256` or the client's registered
  algorithm.
- While a client uses the tenant's algorithm for its ID tokens, a key rotation that changes the tenant's algorithm is
  refused with `409`; set the client back to `RS256` first.
- Both client screens (tenant and super-admin) show the algorithm and change it in the Create and Edit dialogs.
- The tenant's discovery document lists these algorithms in `id_token_signing_alg_values_supported`.
