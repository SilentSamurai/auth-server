# Token Revocation

This page documents the token revocation and logout endpoints. Both endpoints
implement [RFC 7009](https://datatracker.ietf.org/doc/html/rfc7009) semantics and require client authentication.

---

## Client Authentication

Both endpoints require the caller to authenticate as a client application. Three methods are supported:

| Method              | Description                                                                                  |
|---------------------|----------------------------------------------------------------------------------------------|
| HTTP Basic          | `Authorization: Basic <base64(client_id:client_secret)>`                                     |
| Request body        | `client_id` and `client_secret` fields in the request body                                   |
| Bearer access token | `Authorization: Bearer <access_token>` — uses the token's embedded tenant and client context |

When both HTTP Basic and body credentials are present, HTTP Basic takes precedence.

---

## Revoke Token

```http
POST /api/oauth/revoke
```

`public`  `application/x-www-form-urlencoded` | `application/json`

Revokes a refresh token and its entire token family per [RFC 7009](https://datatracker.ietf.org/doc/html/rfc7009). Once
revoked, the token and all related tokens sharing the same `family_id` can no longer be used to obtain new access
tokens.

**Request (body credentials)**

```json
{
    "token": "string (the refresh token to revoke)",
    "token_type_hint": "string (optional: refresh_token | access_token)",
    "client_id": "string",
    "client_secret": "string"
}
```

**Request (Basic auth)**

```http
Authorization: Basic <base64(client_id:client_secret)>
Content-Type: application/x-www-form-urlencoded

token=<refresh_token>&token_type_hint=refresh_token
```

| Field             | Required | Description                                                                                                    |
|-------------------|----------|----------------------------------------------------------------------------------------------------------------|
| `token`           | Yes      | The token string to revoke                                                                                     |
| `token_type_hint` | No       | Hint for token type lookup. Accepted values: `refresh_token`, `access_token`. Unrecognized values are ignored. |
| `client_id`       | Yes*     | Required when not using HTTP Basic auth or Bearer token                                                        |
| `client_secret`   | Yes*     | Required when not using HTTP Basic auth or Bearer token                                                        |

**Response**

```json
{}
```

The endpoint always returns HTTP 200 with an empty body when client authentication succeeds, regardless of whether the
token was found, already revoked, or unrecognized. This prevents token existence enumeration.

**Response Headers**

```
Cache-Control: no-store
Pragma: no-cache
```

**Error Responses**

| Scenario                   | HTTP Status | Error Code        | Description                                 |
|----------------------------|-------------|-------------------|---------------------------------------------|
| Missing or empty `token`   | 400         | `invalid_request` | The `token` parameter is required           |
| Missing client credentials | 401         | `invalid_client`  | Client authentication is required           |
| Invalid client credentials | 401         | `invalid_client`  | The client_id or client_secret is incorrect |

**Example — Revoke a refresh token**

```http
POST /api/oauth/revoke
Content-Type: application/json

{
    "token": "opaque-refresh-token-string",
    "token_type_hint": "refresh_token",
    "client_id": "my-client",
    "client_secret": "my-secret"
}
```

```json
{}
```

> **Note:** Access tokens are short-lived JWTs validated locally and are not revocable through this endpoint. Submitting
> an access token string returns HTTP 200 with no action taken.

---

## Logout

```http
POST /api/oauth/logout
```

`public`  `application/x-www-form-urlencoded` | `application/json`

Performs a full server-side logout sequence. This is a superset of `/revoke` — clients should prefer this endpoint on
logout rather than calling both separately.

When called, the logout endpoint:

1. **Invalidates the login session** (the one of the `sid` cookie or the `sid` in the body) — marks the session record as
   invalidated server-side and revokes all refresh tokens tied to that session, except those with
   [offline access](refresh-token-rotation.md#offline-access).
2. **Revokes the refresh token family** (if `refresh_token` and a Bearer token are provided) — revokes the token and all
   tokens sharing the same `family_id`.
3. **Clears the `sid` cookie** — unless the cookie belongs to another session than the one that was ended.

**Who may call it**

| Caller                                    | What the request needs                                                               |
|-------------------------------------------|--------------------------------------------------------------------------------------|
| An application or UI with an access token | `Authorization: Bearer <access_token>`                                               |
| A page of the auth server                 | The `sid` cookie and a `csrf_token`, see below                                       |
| A caller without cookies                  | The `sid` in the body, from the `sid` claim of the ID token                          |

The browser attaches the `sid` cookie by itself, so without a valid Bearer token the cookie only counts together with the
`csrf_token` that belongs to the `flow_id` cookie. `GET /api/oauth/authorize` and
[`GET /api/oauth/logout`](oauth.md#rp-initiated-logout) hand it to the page they open. The page takes it out of its
address right away, and a page that is reloaded gets a new one from the same endpoint. No other site can attach a Bearer
token, so a request with a valid one needs no `csrf_token`, but a `csrf_token` that is sent is always verified.

**Request**

```json
{
    "refresh_token": "string (optional)",
    "sid": "string (optional)",
    "csrf_token": "string (optional)",
    "client_id": "string (optional)",
    "post_logout_redirect_uri": "string (optional)",
    "state": "string (optional)"
}
```

| Field                      | Required | Description                                                                                                     |
|----------------------------|----------|-----------------------------------------------------------------------------------------------------------------|
| `refresh_token`            | No       | The refresh token to revoke. If omitted, token revocation is skipped.                                           |
| `sid`                      | No       | The login session ID. Ignored when the request relies on the `sid` cookie.                                      |
| `csrf_token`               | No*      | Required when the request relies on the `sid` cookie                                                            |
| `client_id`                | No*      | `clientId` or alias of the application. Required with `post_logout_redirect_uri`                                |
| `post_logout_redirect_uri` | No       | Where to send the user afterwards. Must be a redirect URI of the client                                         |
| `state`                    | No       | Added to that address                                                                                           |

**Response**

`{}`, or the address to send the user to if the request had a `post_logout_redirect_uri`:

```json
{
    "post_logout_redirect_uri": "https://app.example.com/signed-out?state=abc123"
}
```

A session that is over already is no error: the answer is the same.

**Response Headers**

```
Cache-Control: no-store
Pragma: no-cache
Set-Cookie: sid=; Max-Age=0; Path=/api/oauth; HttpOnly; SameSite=Lax
```

**Error Responses**

Nothing is ended when the answer is an error.

| Scenario                                                        | HTTP Status | Error Code        |
|-----------------------------------------------------------------|-------------|-------------------|
| Neither a Bearer token nor a session                            | 400         | `invalid_request` |
| `post_logout_redirect_uri` is not registered for the client     | 400         | `invalid_request` |
| The `csrf_token` is missing or wrong                            | 403         |                   |

**Example — Full logout with session and refresh token**

```http
POST /api/oauth/logout
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...
Content-Type: application/json

{
    "refresh_token": "opaque-refresh-token-string",
    "sid": "550e8400-e29b-41d4-a716-446655440000"
}
```

```json
{}
```

> **Note:** If the server returns an error or is unreachable, the session is still alive. Tell the user and let them try
> again instead of clearing the local session only.
