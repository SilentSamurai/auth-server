# Refresh Token Rotation

## Overview

Refresh tokens are opaque, single-use strings backed by a server-side database record. Every time a refresh token is
used, the old token is invalidated and a new one is issued. This rotation mechanism limits the exposure window if a
token is compromised.

Tokens are organized into **families** — a chain of tokens originating from a single authentication event (login or
authorization code exchange). If a previously used token is presented again, the server treats it as a potential theft
and revokes the entire family.

## How It Works

1. **Login / Auth Code Exchange** — The server returns an opaque `refresh_token` alongside the `access_token`, for every
   client. Only the client credentials grant returns none (RFC 6749 §4.4.3).
2. **Refresh** — To obtain a new access token, POST to `/api/oauth/token` with `grant_type=refresh_token`, the current
   refresh token, and client credentials (`client_id`, `client_secret`).
3. **Rotation** — The server invalidates the old refresh token and returns a new `access_token` and a new
   `refresh_token`.
4. **Replace** — The client must discard the old refresh token and store the new one. Each token can only be used once.

```
Login ──► Token A ──► Token B ──► Token C ──► ...
           (used)      (used)      (current)
```

## Token Rotation

Every successful refresh request:

- Marks the presented token as **used** (sets `used_at` timestamp).
- Issues a new token in the same family with a new `parent_id` linking back to the consumed token.
- Preserves `user_id`, `client_id`, `tenant_id`, `subscriber_tenant_id`, and `absolute_expires_at` from the original
  family.

The new token is the only valid refresh token for that session going forward.

## Tenant and Access Check

A user can log in to an app as a direct member of the tenant that owns it, or through a tenant that subscribes to it. The
refresh token records which: `subscriber_tenant_id` holds the subscriber tenant and is `NULL` for a direct member. A
refreshed access token keeps the same `userTenant` claim and carries the user's current roles in that same tenant.

Every refresh checks that the access behind the login still exists:

- **Subscriber tenant login** — the user is still a member of the recorded tenant, and that tenant is still subscribed.
- **Direct member** — the user is still a member of the tenant that owns the app.

If not, the server revokes the token family and returns `invalid_grant`. It never falls back to another tenant of the user.

Refresh tokens issued before `subscriber_tenant_id` existed have no recorded tenant. They keep working for direct members.
For everyone else they return `invalid_grant`, and the user logs in again.

## Replay Detection

If a previously consumed token (one that already has `used_at` set) is presented again:

1. The server identifies this as a **replay** — a sign that the token may have been stolen.
2. All tokens in the family are **revoked** (`revoked = true`).
3. The server returns `invalid_grant`.
4. The legitimate user and the attacker both lose access and must re-authenticate.

This containment strategy ensures that a stolen token can be used at most once before the theft is detected and the
entire session is invalidated.

It makes no difference whether the token is presented again later or at the same moment: of several parallel requests
with the same token at most one gets new tokens, and its new refresh token does not work either. A family with a revoked
token is over as a whole, so a refresh that runs next to a sign-out can't bring it back.

The server also revokes the family that came from an authorization code when the same client presents that code a second
time (RFC 6749 §4.1.2).

### Grace Window

A configurable grace window (default: 0 seconds, max: 30 seconds) handles network retry scenarios. If a client's
response is lost and it retries with the same token within the grace window, the server returns the same child token (
idempotent response) instead of triggering replay detection.

Once the grace window elapses, any reuse triggers full family revocation.

## Scope Down-Scoping

Clients can request a narrower scope on refresh by including the `scope` parameter:

```json
{
    "grant_type": "refresh_token",
    "refresh_token": "current-token",
    "client_id": "my-client",
    "client_secret": "my-secret",
    "scope": "openid profile"
}
```

- The requested scope must be a **subset** of the originally granted scope.
- If the requested scope includes any value not in the original grant, the server returns `invalid_scope`.
- If `scope` is omitted, the original scope is preserved on the new token.

Scope can only be narrowed, never broadened. This prevents a compromised token from escalating privileges.

## Token Expiry

Refresh tokens enforce two independent expiry windows:

### Sliding Expiry

Each individual token has an `expires_at` timestamp (default: 7 days from issuance). This resets with every rotation —
an active session stays alive as long as the user refreshes within the window.

### Absolute Expiry

The token family has an `absolute_expires_at` timestamp (default: 30 days from the initial login). This is the hard
maximum session lifetime regardless of activity. Once reached, the user must re-authenticate.

When a new token is issued via rotation, its `expires_at` is clamped to the family's `absolute_expires_at`, ensuring the
sliding window never exceeds the absolute lifetime.

| Setting                           | Default | Applies to                               |
|-----------------------------------|---------|------------------------------------------|
| `REFRESH_TOKEN_SLIDING_EXPIRY`    | `7d`    | Tokens without offline access            |
| `REFRESH_TOKEN_ABSOLUTE_EXPIRY`   | `30d`   | Tokens without offline access            |
| `OFFLINE_ACCESS_SLIDING_EXPIRY`   | `90d`   | Tokens with offline access               |
| `OFFLINE_ACCESS_ABSOLUTE_EXPIRY`  | `365d`  | Tokens with offline access               |

## Offline Access

A refresh token normally depends on the [login session](login-sessions.md) it came from: when the user signs out in the
browser, or the session runs out, it ends too.

A client that needs access while the user is not there asks for the scope `offline_access` (OIDC Core 1.0 §11). The user
always has to agree to it, whatever they agreed to before in this client. A refresh token with this scope

- goes on after the login session has ended (OIDC Back-Channel Logout 1.0 §2.7),
- lasts longer, see the table above,
- ends when the user's password changes, because the user could not stop it otherwise (RFC 9700 §4.14.2).

Everything else is the same: it is used once, it can be [revoked](token-revocation.md), and each renewal checks that the
user is not locked and still has access.

## Error Responses

All errors follow RFC 6749 Section 5.2 format.

| Scenario                             | Error Code      | Description                                   |
|--------------------------------------|-----------------|-----------------------------------------------|
| Token not found, revoked, or expired | `invalid_grant` | The refresh token is invalid or has expired   |
| Replay detected (reused token)       | `invalid_grant` | The refresh token is invalid (family revoked) |
| Client ID mismatch                   | `invalid_grant` | The refresh token is invalid                  |
| Membership or subscription removed   | `invalid_grant` | The refresh token is invalid or has expired   |
| Scope escalation                     | `invalid_scope` | The requested scope exceeds the granted scope |

Error messages are intentionally generic to prevent information leakage. The server does not reveal whether a token
exists, why it was rejected, or any internal state.

## Best Practices for Clients

- **Always store the new refresh token** from each response. The old one is invalidated immediately.
- **Never reuse a refresh token.** Each token is single-use. Reuse triggers family revocation.
- **Handle `invalid_grant` by re-authenticating.** When a refresh fails, redirect the user to the login flow.
- **Retry once on network failure.** If the response to a refresh request is lost, retry with the same token. The
  server's grace window may return the same result idempotently.
- **Use `scope` to request only what you need.** Down-scope on refresh if your client only needs a subset of the
  original permissions.
