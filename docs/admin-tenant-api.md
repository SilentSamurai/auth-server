# Admin Tenant API

## Overview

The Admin Tenant API provides super admin endpoints for managing all tenants in the system. Unlike the [Tenant
Management API](tenant-management-api.md) which operates on "my" tenant (derived from the token), this API allows super
admins to perform operations on any tenant by specifying its ID.

All endpoints require a valid Bearer access token with the `SUPER_ADMIN` role from the super tenant
(`auth.server.com`).

**Base path:** `/api/admin/tenant`

---

## Authentication

All endpoints require an `Authorization` header with a valid Bearer token issued by the super tenant:

```http
Authorization: Bearer <access_token>
```

---

## Roles and Permissions

| Role           | Permissions                                         |
|----------------|-----------------------------------------------------|
| `SUPER_ADMIN`  | Full access to all endpoints                        |

> **Note:** All endpoints in this controller are guarded by `JwtAuthGuard` and `SuperAdminGuard`. The super tenant
> domain (`auth.server.com`) is implied in the token — you must authenticate with a token from the super tenant.

---

## List All Tenants

```http
GET /api/admin/tenant
```

`protected`  `application/json`

Returns all tenants in the system.

**Response**

Returns an array of tenant objects:

```json
[
    {
        "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        "name": "Acme Corp",
        "domain": "acme.example.com",
        "allowSignUp": false,
        "signingAlgorithm": "RS256",
        "createdAt": "2024-01-01T00:00:00.000Z"
    }
]
```

| Field         | Type    | Description                                      |
|---------------|---------|--------------------------------------------------|
| `id`          | string  | UUID of the tenant                               |
| `name`        | string  | Display name of the tenant                       |
| `domain`      | string  | Unique domain identifier for the tenant          |
| `allowSignUp` | boolean | Whether self-registration is enabled             |
| `signingAlgorithm` | string | Algorithm of the tenant's access tokens; read-only, changed by [key rotation](#rotate-tenant-keys) |
| `createdAt`   | string  | ISO 8601 timestamp of tenant creation            |

**Error Responses**

| Status | Description                         |
|--------|-------------------------------------|
| `401`  | Missing or invalid access token     |
| `403`  | Insufficient permissions            |

---

## Get Tenant

```http
GET /api/admin/tenant/:tenantId
```

`protected`  `application/json`

Returns details for a specific tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Response**

```json
{
    "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "name": "Acme Corp",
    "domain": "acme.example.com",
    "allowSignUp": false,
    "signingAlgorithm": "RS256",
    "createdAt": "2024-01-01T00:00:00.000Z"
}
```

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |

---

## Update Tenant

```http
PATCH /api/admin/tenant/:tenantId
```

`protected`  `application/json`

Updates a tenant's name and/or signup configuration.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Request Body**

```json
{
    "name": "Acme Corp Updated",
    "allowSignUp": true
}
```

| Parameter     | Required | Type    | Description                          |
|---------------|----------|---------|--------------------------------------|
| `name`        | No       | string  | New display name (max 128 chars)     |
| `allowSignUp` | No       | boolean | Enable or disable self-registration  |

**Response**

Returns the updated tenant object (same shape as Get Tenant).

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `400`  | Invalid request body            |
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |

---

## Delete Tenant

```http
DELETE /api/admin/tenant/:tenantId
```

`protected`  `application/json`

Permanently deletes a tenant and all associated data.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Response**

```json
{
    "success": true
}
```

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |
| `409`  | The tenant owns apps; the message names them, nothing is deleted. [Delete them](#delete-app-of-a-tenant) first |

---

## Tenant Keys

### Get Tenant Keys

```http
GET /api/admin/tenant/:tenantId/keys
```

`protected`  `application/json`

Returns the tenant's signing keys (public metadata only: `kid`, `algorithm`, version, status and timestamps), the
per-algorithm cap `maxActiveKeys` (`JWKS_MAX_ACTIVE_KEYS_PER_TENANT`) and `tokenExpirationSeconds`.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Response**

Returns key metadata for the tenant's signing keys.

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |

### Rotate Tenant Keys

```http
PUT /api/admin/tenant/:tenantId/keys
```

`protected`  `application/json`

Replaces the tenant's current keys with a new key set: an `RS256` key (the default ID token algorithm) and, for any
other algorithm, a key of that algorithm, which signs access and technical tokens. Superseded keys stay published until
the tokens they signed expire, also across an algorithm change.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Request Body** (optional)

```json
{
    "algorithm": "ML-DSA-65"
}
```

| Parameter   | Required | Description |
|-------------|----------|-------------|
| `algorithm` | No       | `RS256`, `ES256`, `Ed25519`, `ML-DSA-44`, `ML-DSA-65` or `ML-DSA-87`. Becomes the tenant's stored `signingAlgorithm`. Omitted, the stored algorithm is kept. |

The tenant's `signingAlgorithm` is set from `TOKEN_SIGNING_ALGORITHM` when the tenant is created and changes only when
a rotation names another algorithm. A rotation without an algorithm keeps it; `TOKEN_SIGNING_ALGORITHM` does not apply
to existing tenants.

`EdDSA` is the old name of `Ed25519`, deprecated by RFC 9864. Switching a tenant to `EdDSA` is a `400`. A tenant already
on it keeps working, plain rotations included, until a rotation names `Ed25519`. Its tokens and JWKS then carry
`"alg": "Ed25519"`, so check first that its resource servers and clients accept that name.

**Response**

Returns the tenant object (same shape as Get Tenant) with its `signingAlgorithm`.

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `400`  | `algorithm` is not a supported signing algorithm; nothing changes |
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |
| `409`  | The rotation changes the algorithm while a client of the tenant signs its ID tokens with the current one (`idTokenSignedResponseAlg`, see [Client API](client-api.md#id-token-signing-algorithm)); the message names the clients, nothing changes |

---

## Tenant Credentials

```http
GET /api/admin/tenant/:tenantId/credentials
```

`protected`  `application/json`

Returns the default client credentials for a tenant. The response includes `Cache-Control: no-store` to prevent
credential caching.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Response**

Returns the tenant's default OAuth client credentials.

**Error Responses**

| Status | Description                     |
|--------|---------------------------------|
| `401`  | Missing or invalid access token |
| `403`  | Insufficient permissions        |
| `404`  | Tenant not found                |

---

## Member Management

### List Members

```http
GET /api/admin/tenant/:tenantId/members
```

`protected`  `application/json`

Returns all members of the specified tenant, including their roles.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Response**

Array of member objects (same shape as [Member Management API list](member-management-api.md#list-members)).

### Get Member

```http
GET /api/admin/tenant/:tenantId/member/:userId
```

`protected`  `application/json`

Returns details for a specific member, including their assigned roles.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

**Response**

Member detail object with tenant context and roles.

### Get Member Roles

```http
GET /api/admin/tenant/:tenantId/member/:userId/roles
```

`protected`  `application/json`

Returns only the roles assigned to a specific member.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

**Response**

Array of role objects assigned to the user within this tenant.

### Set Member Roles

```http
PUT /api/admin/tenant/:tenantId/member/:userId/roles
```

`protected`  `application/json`

Replaces all roles for a member. The provided role list becomes the complete set of roles — any roles not in the list
are removed.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

**Request Body**

```json
{
    "roles": ["TENANT_ADMIN", "reviewer"]
}
```

| Parameter | Required | Type     | Description                                     |
|-----------|----------|----------|-------------------------------------------------|
| `roles`   | Yes      | string[] | Complete list of role names to assign           |

**Response**

Returns the updated member with the new role assignments.

### Add Members

```http
POST /api/admin/tenant/:tenantId/members/add
```

`protected`  `application/json`

Adds people to a tenant by email address, gives them roles, and emails each new member how to get in. Shadow accounts are
created if the email does not exist. See [Add Members](member-management-api.md#add-members) for the emails.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Request Body**

```json
{
    "emails": ["alice@example.com", "bob@example.com"],
    "roles": ["accountant"]
}
```

| Parameter | Required | Type     | Description                             |
|-----------|----------|----------|-----------------------------------------|
| `emails`  | Yes      | string[] | Valid email addresses to add (1 to 100, max 128 chars each); if one is invalid, nobody is added |
| `roles`   | No       | string[] | Names of the tenant's roles that all of them get; if one does not exist, nobody is added |

**Response**

Returns the tenant with two more fields: `emailed` and `notEmailed`, the new members who were and were not sent the email.

### Send the Invitation Again

```http
POST /api/admin/tenant/:tenantId/member/:userId/send-invitation
```

`protected`

Sends a member the email from Add Members again, with a new link. Returns `204`, `404` if the user is not a member of the
tenant, and `503` if the email could not be sent.

### Remove Members

```http
DELETE /api/admin/tenant/:tenantId/members/delete
```

`protected`  `application/json`

Removes users from a tenant by email address. User accounts are not deleted.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

**Request Body**

```json
{
    "emails": ["bob@example.com"]
}
```

| Parameter | Required | Type     | Description                             |
|-----------|----------|----------|-----------------------------------------|
| `emails`  | Yes      | string[] | Emails to remove (max 128 chars each)   |

**Response**

Returns the updated tenant object.

---

## App-Owned Role Management

> See [App-Owned Roles](app-owned-roles.md) for the architecture overview.

### Get Member App Roles

```http
GET /api/admin/tenant/:tenantId/member/:userId/app-roles
```

`protected`  `application/json`

Returns all app-owned roles assigned to the user within this tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

### Add Member App Roles

```http
POST /api/admin/tenant/:tenantId/member/:userId/app-roles/add
```

`protected`  `application/json`

Assigns app-owned roles to a member.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

**Request Body**

```json
{
    "roleNames": ["todo-app:editor", "crm-app:viewer"]
}
```

| Parameter   | Required | Type     | Description                                                    |
|-------------|----------|----------|----------------------------------------------------------------|
| `roleNames` | Yes      | string[] | App role names in `{clientAlias}:{roleName}` format            |

### Remove Member App Roles

```http
DELETE /api/admin/tenant/:tenantId/member/:userId/app-roles/remove
```

`protected`  `application/json`

Removes app-owned roles from a member.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `userId`   | UUID of the user       |

**Request Body**

```json
{
    "roleNames": ["todo-app:editor"]
}
```

| Parameter   | Required | Type     | Description                                                    |
|-------------|----------|----------|----------------------------------------------------------------|
| `roleNames` | Yes      | string[] | App role names in `{clientAlias}:{roleName}` format            |

### Get Available App Roles

```http
GET /api/admin/tenant/:tenantId/app-roles/available
```

`protected`  `application/json`

Returns all app-owned roles available to the tenant based on its app subscriptions.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

---

## Role Management

### List Tenant Roles

```http
GET /api/admin/tenant/:tenantId/roles
```

`protected`  `application/json`

Returns all roles defined in the tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

### Create Role

```http
POST /api/admin/tenant/:tenantId/role/:name
```

`protected`  `application/json`

Creates a new role for the tenant.

**Path Parameters**

| Parameter  | Description              |
|------------|--------------------------|
| `tenantId` | UUID of the tenant       |
| `name`     | Name for the new role    |

### Delete Role

```http
DELETE /api/admin/tenant/:tenantId/role/:name
```

`protected`  `application/json`

Deletes a role from the tenant.

**Path Parameters**

| Parameter  | Description              |
|------------|--------------------------|
| `tenantId` | UUID of the tenant       |
| `name`     | Name of the role to delete |

---

## Groups

### List Tenant Groups

```http
GET /api/admin/tenant/:tenantId/groups
```

`protected`  `application/json`

Returns all groups defined in the tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

---

## Clients

### List Tenant Clients

```http
GET /api/admin/tenant/:tenantId/clients
```

`protected`  `application/json`

Returns all OAuth client registrations for the tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |

---

## App Subscriptions

### Get Apps Created by Tenant

```http
GET /api/admin/tenant/:tenantId/apps/created
```

`protected`  `application/json`

Returns all apps created by the tenant (where the tenant is the app publisher).

### Get Tenant Subscriptions

```http
GET /api/admin/tenant/:tenantId/apps/subscriptions
```

`protected`  `application/json`

Returns all apps the tenant is subscribed to.

### Subscribe Tenant to App

```http
POST /api/admin/tenant/:tenantId/apps/:appId/subscribe
```

`protected`  `application/json`

Subscribes a tenant to an app.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `appId`    | UUID of the app        |

### Unsubscribe Tenant from App

```http
POST /api/admin/tenant/:tenantId/apps/:appId/unsubscribe
```

`protected`  `application/json`

Removes a tenant's subscription to an app, and takes the roles of the app from the tenant's members. The app's offboarding
webhook is called, but the subscription is removed even if the app fails or does not answer within 5 seconds. Such an app
may keep its own data of the tenant.

**Path Parameters**

| Parameter  | Description            |
|------------|------------------------|
| `tenantId` | UUID of the tenant     |
| `appId`    | UUID of the app        |

### Delete App of a Tenant

```http
DELETE /api/admin/tenant/:tenantId/apps/:appId
```

`protected`  `application/json`

Permanently deletes an app, whether or not tenants subscribe to it. Every subscriber is unsubscribed first, as described
above.

**Path Parameters**

| Parameter  | Description                          |
|------------|--------------------------------------|
| `tenantId` | UUID of the tenant that owns the app |
| `appId`    | UUID of the app                      |

**Error Responses**

| Status | Description                               |
|--------|-------------------------------------------|
| `401`  | Missing or invalid access token           |
| `403`  | Insufficient permissions                  |
| `404`  | App not found, or owned by another tenant |

---

## Search

```http
POST /api/search/:entity
```

`protected`  `application/json`

Returns a page of the records of all tenants. This is what the lists of the admin UI use. `entity` is one of `Users`,
`Tenants`, `TenantMembers`, `Roles`, `Groups`, `Apps` and `Clients`.

**Request Body** (every field is optional)

```json
{
    "pageNo": 0,
    "pageSize": 50,
    "where": [
        {"field": "name", "operator": "contains", "value": "admin"},
        {"field": "tenant/domain", "operator": "contains", "value": "example.com"}
    ],
    "orderBy": [{"field": "tenant/domain", "order": "asc"}],
    "expand": ["Tenants"]
}
```

| Field      | Type   | Description                                                                                   |
|------------|--------|-----------------------------------------------------------------------------------------------|
| `pageNo`   | number | Page to return, from 0 (default 0)                                                            |
| `pageSize` | number | Records per page, 1 to 1000 (default 30)                                                      |
| `where`    | array  | Filters. All of them apply, also several on the same field                                    |
| `orderBy`  | array  | Fields to sort by, most important first, each with an `order` of `asc` or `desc`              |
| `expand`   | array  | Related records to include                                                                    |
| `select`   | string | `count` returns only `{"count": n}`                                                           |

A field of a related record is written `relation/field`. Operators: `equals`, `notEquals`, `contains`, `nlike`, `matches`
(`*` stands for any text), `greaterThan`, `greaterThanEqual`, `lessThan`, `lessThanEquals`, `in`, `nin`, `isnull` and
`isnotnull`. Text comparisons with `contains`, `nlike` and `matches` ignore case.

**Sortable fields**

| Entity          | Fields                                                                                                        |
|-----------------|---------------------------------------------------------------------------------------------------------------|
| `Users`         | `id`, `name`, `email`, `createdAt`                                                                            |
| `Tenants`       | `id`, `name`, `domain`, `allowSignUp`, `signingAlgorithm`, `createdAt`                                        |
| `TenantMembers` | `tenantId`, `userId`                                                                                          |
| `Roles`         | `id`, `name`, `description`, `removable`, `createdAt`, `tenant/name`, `tenant/domain`                         |
| `Groups`        | `id`, `name`, `tenantId`, `createdAt`, `tenant/name`, `tenant/domain`                                         |
| `Apps`          | `id`, `name`, `description`, `appUrl`, `isPublic`, `createdAt`, `owner/name`, `owner/domain`                  |
| `Clients`       | `id`, `name`, `clientId`, `alias`, `isPublic`, `grantTypes`, `createdAt`, `tenant/name`, `tenant/domain`      |

Without `orderBy`, the oldest records come first. Records that are equal otherwise are sorted by their ID, so going through
the pages returns each record once. Sorting by a field of a related record includes that record in the response.

**Response**

```json
{
    "pageNo": 0,
    "pageSize": 50,
    "data": [],
    "totalCount": 0
}
```

`totalCount` is the number of records that match the filters, on all pages.

**Error Responses**

| Status | Description                                                                                             |
|--------|---------------------------------------------------------------------------------------------------------|
| `400`  | Unknown filter field, field that can't be sorted by, unknown operator, or malformed body. Password and client secret fields can't be searched or sorted by |
| `401`  | Missing or invalid access token                                                                         |
| `403`  | Insufficient permissions                                                                                |
| `404`  | Unknown entity                                                                                          |
