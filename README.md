# Auth Server

[![Build, Test & Create Docker Image](https://github.com/SilentSamurai/auth-server/actions/workflows/build.yaml/badge.svg)](https://github.com/SilentSamurai/auth-server/actions/workflows/build.yaml)
[![Publish Docker Image](https://github.com/SilentSamurai/auth-server/actions/workflows/publish.yaml/badge.svg)](https://github.com/SilentSamurai/auth-server/actions/workflows/publish.yaml)

A production-ready, OIDC-compatible OAuth Authorization service built
with [NestJS](https://nestjs.com), [Angular](https://angular.io/), and [TypeScript](https://www.typescriptlang.org/).

**Post-quantum ready:** tokens can be signed with the post-quantum ML-DSA algorithms (ML-DSA-44 / 65 / 87, FIPS 204,
RFC 9964) as well as RS256, ES256 and Ed25519, chosen per tenant. See
[Token Signing Algorithms](docs/README.md#token-signing-algorithms).

---

## 🐳 Quick Start with Docker

The easiest way to run Auth Server — no source code needed. The standalone image bundles both the UI and backend API.

**Image:** [`sd25/auth-server`](https://hub.docker.com/r/sd25/auth-server)

> **Note:** The image boots `systemd` as PID 1 (the same model it runs under in production, a Proxmox LXC). A plain
> `docker run` therefore needs `--privileged`, a writable cgroup mount, and tmpfs for `/run` — the flags below provide
> them. It also needs `COOKIE_SECRET`: the backend runs in production mode and refuses to start without it.

### SQLite (zero dependencies)

```bash
docker run -d \
  --name auth-server \
  --privileged \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
  --tmpfs /run --tmpfs /run/lock \
  -p 80:80 \
  -p 9001:9001 \
  -e COOKIE_SECRET=change-this-to-a-long-random-string \
  -e SUPER_ADMIN_EMAIL=admin@auth.server.com \
  -e SUPER_ADMIN_PASSWORD=changeme \
  -e SUPER_TENANT_DOMAIN=auth.server.com \
  -e ISSUER=http://localhost:9001 \
  sd25/auth-server:latest
```

- UI → [http://localhost](http://localhost)
- API → [http://localhost:9001](http://localhost:9001)

### With PostgreSQL

```bash
docker run -d \
  --name auth-server \
  --privileged \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
  --tmpfs /run --tmpfs /run/lock \
  -p 80:80 \
  -p 9001:9001 \
  -e DATABASE_TYPE=postgres \
  -e DATABASE_HOST=your-db-host \
  -e DATABASE_PORT=5432 \
  -e DATABASE_NAME=auth_db \
  -e DATABASE_USERNAME=dbuser \
  -e DATABASE_PASSWORD=dbpassword \
  -e COOKIE_SECRET=change-this-to-a-long-random-string \
  -e SUPER_ADMIN_EMAIL=admin@auth.server.com \
  -e SUPER_ADMIN_PASSWORD=changeme \
  -e SUPER_TENANT_DOMAIN=auth.server.com \
  -e ISSUER=https://your-domain.com:9001 \
  sd25/auth-server:latest
```

### Environment Variables

| Variable                        | Purpose                                       | Default                 |
|---------------------------------|-----------------------------------------------|-------------------------|
| `ISSUER`                        | Your public URL; a tenant's token issuer is `{ISSUER}/{tenantDomain}` | `http://localhost:9001` |
| `BASE_URL`                      | Public URL of the UI. In production it must start with `https://`, except on localhost | `http://localhost:4200` |
| `BASE_BACKEND_URL`              | Public URL of the backend                     | `http://localhost:9001` |
| `SUPER_ADMIN_EMAIL`             | Initial super-admin email                     | `admin@auth.server.com` |
| `SUPER_ADMIN_PASSWORD`          | Initial super-admin password                  | `admin9000`             |
| `SUPER_TENANT_DOMAIN`           | Domain of the root tenant                     | `auth.server.com`       |
| `COOKIE_SECRET`                 | Secret used to sign cookies. Required in production — the server refuses to start without it | — |
| `DATABASE_TYPE`                 | `sqlite` or `postgres`                        | `sqlite`                |
| `DATABASE_HOST`                 | PostgreSQL host                               | `127.0.0.1`             |
| `DATABASE_PORT`                 | PostgreSQL port                               | `5432`                  |
| `DATABASE_NAME`                 | Database name (or SQLite file path)           | `db/database.sqlite3`   |
| `DATABASE_USERNAME`             | Database user                                 | `root`                  |
| `DATABASE_PASSWORD`             | Database password                             | —                       |
| `DATABASE_SSL`                  | Enable SSL for database connection            | `false`                 |
| `MAIL_HOST`                     | SMTP host                                     | `localhost`             |
| `MAIL_PORT`                     | SMTP port                                     | `5870`                  |
| `MAIL_USER`                     | SMTP username                                 | —                       |
| `MAIL_PASSWORD`                 | SMTP password                                 | —                       |
| `TOKEN_EXPIRATION_TIME`         | Access token lifetime                         | `1h`                    |
| `REFRESH_TOKEN_EXPIRATION_TIME` | Refresh token lifetime                        | `7d`                    |
| `OFFLINE_ACCESS_SLIDING_EXPIRY` | How long a sign-in with offline access (such as that of `auth-idp`) may go unused | `90d` |
| `OFFLINE_ACCESS_ABSOLUTE_EXPIRY` | How long after signing in it ends at the latest | `365d` |
| `TOKEN_INVITATION_EXPIRATION_TIME` | How long the link in the email to a new member works | `7d`             |
| `TOKEN_SIGNING_ALGORITHM`       | Signing algorithm stored on new tenants: `RS256`, `ES256`, `Ed25519`, `ML-DSA-44`, `ML-DSA-65` or `ML-DSA-87`. Existing tenants keep theirs; change it per tenant on key rotation. ID tokens are `RS256` unless a client registers the tenant's algorithm; ML-DSA tokens are 4–7 KB, see [token size](docs/resource-server-verification.md#token-size) | `RS256` |
| `JWKS_MAX_ACTIVE_KEYS_PER_TENANT` | Published keys kept per tenant and algorithm | `3`                     |
| `PORT`                          | Backend HTTP port                             | `9001`                  |
| `ENABLE_HTTPS`                  | Enable TLS                                    | `false`                 |

> **Note:** Change `SUPER_ADMIN_PASSWORD` before exposing the server publicly. The defaults are for local development
> only.

---

## 📂 Project Structure

```text
.
├── srv                 → NestJS backend service
│   ├── src/            → Source code (modules, controllers, services)
│   ├── envs/           → Environment configuration files
│   ├── Dockerfile      → Backend container definition
│   └── package.json    → Backend dependencies and scripts
├── ui                  → Angular frontend application
│   ├── src/            → Frontend source code
│   ├── Dockerfile      → Frontend container definition
│   └── package.json    → Frontend dependencies and scripts
├── compat-tests        → OIDC compatibility and integration tests
├── external-user-app   → Mock external application for testing integrations
├── cli                 → auth-idp, the command line for tenant admins and their AI agents
├── Taskfile.yml        → Task runner configuration for orchestration
└── docker-compose.yml  → Local multi-container setup
```

---

## ✨ Features

* **OIDC & OAuth2**: Support for standard flows including Authorization Code (with PKCE), Client Credentials, and
  Refresh Token rotation.
* **User Management**: Registration with email verification, password reset, and profile management.
* **Role-Based Access Control**: Permissions powered by **CASL**.
* **Security**: JWT-based authentication, password hashing with Argon2, and CORS protection.
* **Command Line for Tenant Admins**: `auth-idp` manages members, roles, groups, clients and apps, by hand or with an AI
  agent. See [Tenant CLI](docs/tenant-cli.md).
* **Developer Friendly**:
    * Fake SMTP server for local email testing.
    * Comprehensive test suites (Unit, Integration, E2E, OIDC Compatibility).
    * Task runner (`task`) for easy orchestration.
* **Deployment Ready**: Dockerfiles and CI/CD workflows provided.

---

## ⚙️ Requirements

* [Node.js](https://nodejs.org/) (v18+)
* [npm](https://www.npmjs.com/)
* [Task](https://taskfile.dev/) (optional, but recommended for orchestration)
* [Docker](https://www.docker.com/) & [Docker Compose](https://docs.docker.com/compose/) (for containerized setup)
* [PostgreSQL](https://www.postgresql.org/) (or use the provided Docker setup)

---

## ⚡️ Quick Start

### Using Task (Recommended)

```bash
# 1. Install dependencies for both UI and Server
task build

# 2. Setup environment (copy examples if they don't exist)
# cp srv/envs/.env.example srv/envs/.env.development

# 3. Start both UI and Server concurrently
task serve
```

### Manual Setup

#### Backend (srv)

```bash
cd srv
npm install
# Ensure srv/envs/.env.development exists
npm run start:debug
```

#### Frontend (ui)

```bash
cd ui
npm install
npm run ui:serve
```

---

## 🛠️ Configuration

The backend loads configuration from `.env` files located in `srv/envs/`. Set the `ENV` environment variable to select a
profile — the app loads `./envs/.env.{ENV}`. Defaults to `development` if not set.

Available profiles: `development`, `testing`, `production`, `cf`, `aws`.

### Key Environment Variables

| Variable                  | Purpose                                       | Default       |
|---------------------------|-----------------------------------------------|---------------|
| `ENV`                     | Config profile name                           | `development` |
| `PORT`                    | Backend HTTP port                             | `9000`        |
| `NODE_ENV`                | Environment mode (`development`/`production`) | `development` |
| `DATABASE_HOST`           | PostgreSQL host                               | `localhost`   |
| `ENABLE_FAKE_SMTP_SERVER` | Enable built-in dev SMTP server               | `true`        |
| `ENABLE_HTTPS`            | Enable TLS/HTTPS                              | `false`       |

---

## 🚀 Useful Scripts

### Backend (`srv`)

* `npm run start:debug`: Start with watch mode and debugger.
* `npm run test`: Run Jest tests.
* `npm run typeorm`: Execute TypeORM CLI.
* `npm run generate-migration`: Create a new DB migration.

### Frontend (`ui`)

* `npm run ui:serve`: Start Angular dev server with proxy.
* `npm run test`: Run Karma unit tests.
* `npm run e2e:test`: Run Cypress end-to-end tests.

### Orchestration (`root`)

* `task build`: Build all components.
* `task test`: Run all tests (backend & frontend).
* `task serve`: Run both components in dev mode.

---

## 🧪 Testing

### Backend

```bash
cd srv
npm test
```

### Frontend

```bash
cd ui
npm test          # Unit tests
npm run e2e:test  # Cypress E2E
```

### OIDC Compatibility

```bash
cd compat-tests
npm install
npm test
```

---

## 🐳 Deployment

### Docker Compose (Build from Source)

```bash
docker-compose up --build
```

---

## 🤝 Contributing

1. Fork the repository.
2. Create your feature branch (`git checkout -b feat/amazing-feature`).
3. Commit your changes.
4. Push to the branch.
5. Open a Pull Request.

---

## © License

Distributed under the [MIT](LICENSE) License. © 2024 Silent Samurai
