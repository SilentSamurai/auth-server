# Password Reset API

## Overview

The Password Reset API provides endpoints for the forgot-password flow. Users request a password reset link via email,
then complete the reset by submitting a new password with the emailed token.

**Base path:** `/api/oauth`

---

## Authentication

These endpoints are public — no access token is required.

---

## Forgot Password

```http
POST /api/oauth/forgot-password
```

`public`  `application/json`

Initiates the password reset flow. If the email address belongs to a registered user, a password reset email is sent
with a unique reset token link. The response is always `200` regardless of whether the email exists, to prevent user
enumeration.

**Request Body**

```json
{
    "email": "user@example.com"
}
```

| Parameter   | Required | Type   | Description                                                                          |
|-------------|----------|--------|--------------------------------------------------------------------------------------|
| `email`     | Yes      | string | Email address of the user                                                            |
| `client_id` | No       | string | The client the user wants to log in to. The emailed link carries it on to the login. |

An unknown `client_id` is left out of the link and does not change the response.

**Response**

```json
{
    "status": true
}
```

> **Security note:** The endpoint always returns successfully to prevent email enumeration attacks. Whether the email
> exists in the system is not revealed.

**Flow**

1. Client submits an email address.
2. If the email exists in the system, a password reset token is generated and emailed to the user.
3. The user clicks the link, `{BASE_URL}/reset-password/{token}?client_id={alias of the client}`, which takes them to
   the reset password page.
4. The token is single-use and expires after a configured duration.

**Error Responses**

| Status | Description              |
|--------|--------------------------|
| `400`  | Invalid email format     |

---

## Reset Password

```http
POST /api/oauth/reset-password/:token
```

`public`  `application/json`

Completes the password reset flow. Accepts the reset token from the email link and the new password. The token of an
[invitation](member-management-api.md#add-members) works the same way: the person chooses their first password and says
their name.

**Path Parameters**

| Parameter | Description                                      |
|-----------|--------------------------------------------------|
| `token`   | The reset token received via the email link      |

**Request Body**

```json
{
    "password": "new-secure-password"
}
```

| Parameter  | Required | Type   | Description          |
|------------|----------|--------|----------------------|
| `password` | Yes      | string | The new password     |
| `name`     | No       | string | The person's name, if it should be set, too |

**Response**

```json
{
    "status": true
}
```

After a successful reset:
- The user's password is updated, and their name if one was given.
- The user's email address counts as confirmed, because the link was sent there.
- The reset token is invalidated (single-use).
- Any existing sessions for the user may be invalidated (depending on configuration).

**Error Responses**

| Status | Description                                       |
|--------|---------------------------------------------------|
| `400`  | Invalid password or name (too weak or validation failure) |
| `401`  | Invalid, expired or already used reset token      |

---

## Email Templates

The password reset email is sent to the user's registered email address. The email contains a link with the reset token
as a path parameter. The exact format and branding of the email is configurable in the server environment settings.
