# App Management API

## Overview

The App Management API provides endpoints for creating, managing, and subscribing to applications. Apps represent
external services that integrate with the auth server, potentially across multiple subscriber tenants. Apps can define
their own roles (see [App-Owned Roles](app-owned-roles.md)) and offer onboarding flows for new tenants.

**Base path:** `/api/apps`

---

## Authentication

All endpoints require an `Authorization` header with a valid Bearer token:

```http
Authorization: Bearer <access_token>
```

---

## Roles and Permissions

| Role            | Permissions                                                                         |
|-----------------|-------------------------------------------------------------------------------------|
| `TENANT_ADMIN`  | Create, update, delete, publish apps; manage subscriptions; onboard customers        |
| `TENANT_VIEWER` | View app details and subscriptions (read-only)                                      |

These roles count in the tenant that owns the app. For subscribing and unsubscribing they count in the subscriber tenant.

---

## Create App

```http
POST /api/apps/create
```

`protected`  `application/json`

Creates a new application in the current tenant.

**Request Body**

```json
{
    "tenantId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "name": "Todo App",
    "alias": "todo-app",
    "appUrl": "https://todo.example.com",
    "description": "A collaborative task management application",
    "onboardingEnabled": true,
    "onboardingCallbackUrl": "https://todo.example.com/api/onboard"
}
```

| Parameter               | Required | Type    | Description                                                      |
|-------------------------|----------|---------|------------------------------------------------------------------|
| `tenantId`              | Yes      | string  | UUID of the tenant that owns this app                            |
| `name`                  | Yes      | string  | Display name of the application                                  |
| `alias`                 | Yes      | string  | Unique alias for the app (used as namespace for app-owned roles) |
| `appUrl`                | Yes      | string  | The application's URL, opened in the browser: `https`, or `http` on localhost |
| `description`           | No       | string  | Description of the application                                   |
| `onboardingEnabled`     | No       | boolean | Whether tenant onboarding is enabled (default false)             |
| `onboardingCallbackUrl` | No       | string  | Webhook URL called after successful onboarding: `https`, or `http` on localhost |

**Response**

Returns the created app object with a generated `id` and `clientId`.

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `400`  | Invalid request body            |
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |

---

## Update App

```http
PATCH /api/apps/:appId
```

`protected`  `application/json`

Updates an application's configuration.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Request Body**

```json
{
    "name": "Todo App v2",
    "appUrl": "https://todo-v2.example.com",
    "description": "Updated description",
    "onboardingEnabled": false,
    "onboardingCallbackUrl": "https://todo-v2.example.com/api/onboard"
}
```

| Parameter               | Required | Type    | Description                              |
|-------------------------|----------|---------|------------------------------------------|
| `name`                  | No       | string  | New display name                         |
| `appUrl`                | No       | string  | New application URL                      |
| `description`           | No       | string  | New description                          |
| `onboardingEnabled`     | No       | boolean | Enable or disable tenant onboarding      |
| `onboardingCallbackUrl` | No       | string  | New onboarding webhook URL               |

**Response**

Returns the updated app object.

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `400`  | Invalid request body            |
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | App not found                   |

---

## Delete App

```http
DELETE /api/apps/:appId
```

`protected`  `application/json`

Permanently deletes an application. An app that tenants still subscribe to cannot be deleted: they have to unsubscribe
first. A super admin can [end the subscriptions along with the app](admin-tenant-api.md#delete-app-of-a-tenant).

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

```json
{
    "status": "success"
}
```

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | App not found                   |
| `409`  | Tenants still subscribe to it; the message names their domains |

---

## Get App Detail

```http
GET /api/apps/:appId
```

`protected`  `application/json`

Returns details for a specific app: all of them to the tenant that owns it and to super admins, and what is public about
it to everyone else if the app is published.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

Returns the app object and its publish status. The owner also gets the app's `client`, `onboardingEnabled` and
`onboardingCallbackUrl`.

**Error Responses**

| Status | Description                                         |
|--------|-----------------------------------------------------|
| `403`  | An app of another tenant that is not published      |
| `404`  | App not found                                       |

---

## List My Created Apps

```http
GET /api/apps/my/created
```

`protected`  `application/json`

Returns all apps created by the current tenant.

**Response**

Array of app objects that the current tenant owns.

---

## List My Available Apps

```http
GET /api/apps/my/available
```

`protected`  `application/json`

Returns all published apps from other tenants that are available for subscription by the current tenant.

**Response**

Array of published app objects from other tenants.

---

## Subscription Management

### Subscribe to App

```http
POST /api/apps/:appId/my/subscribe
```

`protected`  `application/json`

Subscribes the current tenant to a published app. Once subscribed, the tenant can assign the app's roles to its members.
The caller must be an admin of the current tenant.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

Returns the subscription object.

**Error Responses**

| Status | Description                                                                          |
|--------|--------------------------------------------------------------------------------------|
| `400`  | The app belongs to the current tenant                                                |
| `403`  | The caller is not an admin of the current tenant, or the app is not published        |
| `404`  | App not found                                                                        |
| `409`  | A subscription to this app is already in progress                                    |
| `502`  | The app's onboarding webhook did not answer or answered with an error                |

### Unsubscribe from App

```http
POST /api/apps/:appId/my/unsubscribe
```

`protected`  `application/json`

Removes the current tenant's subscription to an app. App-owned roles assigned to members within the tenant are also
removed. The caller must be an admin of the current tenant.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

```json
{
    "success": true
}
```

### List My Subscriptions

```http
GET /api/apps/my/subscriptions
```

`protected`  `application/json`

Returns all apps the current tenant is subscribed to.

**Response**

Array of subscription objects with app details.

### Get All Subscribers

```http
GET /api/apps/subscriptions/:appId
```

`protected`  `application/json`

Returns all tenants subscribed to an app. Only the tenant that owns the app and super admins can list them.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

Array of subscription objects including subscriber tenant details.

---

## Publish App

```http
PATCH /api/apps/:appId/publish
```

`protected`  `application/json`

Publishes an app, making it available for other tenants to discover and subscribe to.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

Returns the updated app object with published status.

---

## Test Webhook

```http
POST /api/apps/:appId/test-webhook
```

`protected`  `application/json`

Sends a test notification to the app's configured onboarding callback URL. Use this to verify that the webhook
integration works correctly before enabling onboarding for live tenants.

To prevent server-side request forgery (CWE-918), the server refuses to call a webhook whose host is — or whose DNS
name resolves to — a private, loopback, link-local or otherwise internal address (loopback is allowed outside
production for local development), and it never follows an HTTP redirect from a webhook. A refused or redirecting
destination is reported as a failed probe (`status: null`); the same guard applies to the onboard/offboard webhooks
called during subscribe and unsubscribe.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Response**

```json
{
    "success": true
}
```

---

## Onboard Customer

```http
POST /api/apps/:appId/onboard-customer
```

`protected`  `application/json`

Provisions a new tenant, creates an admin user, and subscribes the tenant to the app in a single operation. The app's
onboarding webhook is called after successful provisioning. See [Multi-Tenant Onboarding](multi-tenant-onboarding.md)
for the full flow description.

**Path Parameters**

| Parameter | Description         |
|-----------|---------------------|
| `appId`   | UUID of the app     |

**Request Body**

```json
{
    "tenantName": "Acme Corp",
    "tenantDomain": "acme.example.com",
    "userEmail": "admin@acme.example.com",
    "userName": "Acme Admin"
}
```

| Parameter      | Required | Type   | Description                                   |
|----------------|----------|--------|-----------------------------------------------|
| `tenantName`   | Yes      | string | Display name for the new tenant               |
| `tenantDomain` | Yes      | string | Unique domain for the new tenant: a valid host name in lower case |
| `userEmail`    | No       | string | Email for the initial admin user              |
| `userName`     | No       | string | Display name for the initial admin user       |

> **Note:** If `userEmail` is provided, `userName` is also required.

**Response**

```json
{
    "tenantId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "subscriptionId": "s1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "userId": "u1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "userEmail": "admin@acme.example.com",
    "roleNames": ["todo-app:editor"]
}
```
