# Tenant CLI

`auth-idp` manages a tenant from the command line: members, roles, policies, groups, clients and apps. A tenant admin
can use it by hand, in scripts, or let an AI agent use it for them.

It calls the same API as the pages of the auth server, as the person who signed in. The server checks every command, so
nobody can do more with it than on the pages.

---

## Install

`auth-idp` is one file that needs nothing else. Take the one for your computer from the
[releases](https://github.com/SilentSamurai/auth-server/releases), name it `auth-idp` (on Windows `auth-idp.exe`), and
put it in a folder of your `PATH`. On macOS and Linux, make it executable with `chmod +x auth-idp`.

With [Rust](https://rustup.rs) 1.89 or newer you can also build it from a copy of this repository:

```bash
cargo install --path cli
```

`auth-idp --version` shows that it works.

---

## The Client in Each Tenant

There is nothing to set up: every tenant has a client named `auth-idp` from the start. It gives nobody more access. People
still sign in and agree, and can do what their roles allow.

To stop all use of `auth-idp` in a tenant, an admin deletes this client. It does not come back by itself. To allow it
again, open **Tenant Overview → Clients → Create** and fill in:

| Field          | Value                                 |
|----------------|---------------------------------------|
| Name           | `auth-idp`                            |
| Alias          | `auth-idp`                            |
| Redirect URIs  | `http://127.0.0.1/callback`           |
| Allowed Scopes | `openid profile email offline_access` |
| Public Client  | on                                    |
| Require PKCE   | on                                    |

Leave the rest as it is. The scope `offline_access` keeps people signed in; without it they have to sign in again after a
while. `auth-idp login` shows the same list if the client is missing.

---

## Sign In

```bash
auth-idp login https://auth.example.com/acme.example.com
```

The address is the server followed by the tenant's domain. The browser opens, you sign in there and agree, and the
command says that you are signed in. `auth-idp` never sees your password.

You stay signed in from then on, also after you sign out of the auth server in your browser. The sign-in ends

- when you don't use it for 90 days,
- a year after you signed in,
- when your password changes, or you are removed from the tenant,
- with `auth-idp logout`.

The two periods are the defaults of the server.

The sign-in is saved in `~/.auth-idp/sessions.json`, which only you can read. Treat the file like a password. If it could
be in the wrong hands, change your password: that ends all sign-ins of this kind, on every computer.

The browser has to run on the same computer. `--no-browser` prints the address instead of opening it.

If you sign in to several tenants, commands work with the last one. `auth-idp use <domain>` switches, and `--tenant
<domain>` chooses one for a single command.

---

## Commands

`auth-idp --help` lists all commands, `auth-idp member add --help` explains one.

| Area     | What you can do                                                                             |
|----------|---------------------------------------------------------------------------------------------|
| `tenant` | Show the tenant and the addresses apps need, change its name or whether people can sign up  |
| `member` | List, add and remove members, email them how to get in, give them roles and take roles away |
| `role`   | List, create, change and delete roles                                                       |
| `policy` | Say what a role allows in your apps                                                         |
| `group`  | Manage groups with their members and roles                                                  |
| `client` | Register applications for sign-in, change them, give them a new secret, delete them         |
| `app`    | Offer apps to other tenants, use the apps of others                                         |

Members, roles, groups, clients and apps can be named the way you know them, by email address, name or alias, or by id.

```bash
auth-idp member add anna@example.com --role accountant
auth-idp client create billing --redirect-uri https://billing.example.com/callback --secret-file ./billing.secret
```

Deleting a tenant and changing its signing algorithm need a super admin and are not part of `auth-idp`.

### Before Something Can't Be Undone

Commands that take access away, make someone an admin, open something to others or delete something ask first. In a
script, or when an AI agent runs them, there is nobody to ask: they change nothing and end with exit code 4. `--yes`
skips the question.

### For Scripts

`--json` prints the result as JSON. Errors then go to standard error as `{"error": {"code", "message", "status"}}`.

| Exit code | Meaning                                                |
|-----------|--------------------------------------------------------|
| 0         | Done                                                   |
| 1         | Failed, for example refused by the server              |
| 2         | The command was written wrongly                        |
| 3         | Sign in first                                          |
| 4         | A person has to agree first: run it again with `--yes` |

`AUTH_IDP_TENANT` chooses the tenant like `--tenant`, and `AUTH_IDP_HOME` moves the folder with the sign-ins.

---

## Use It With an AI Agent

Sign in yourself first. Then the agent only needs to know how to use the command:

- **Claude Code and other agents with skills:** copy the folder `cli/skills/auth-idp` to the agent's skills, for Claude
  Code `~/.claude/skills/auth-idp`.
- **Any other agent that can run commands:** tell it to run `auth-idp guide` first.

Then ask in your own words, for example: "Add anna@example.com to our tenant and give her the same roles as Ben."

What you should know:

- The agent acts as you. Whatever it does counts as done by you, with everything you may do in the tenant.
- The guide tells the agent to come back to you when a command ends with exit code 4. That is an instruction, not a
  lock: an agent could add `--yes` itself. Let your agent ask before it runs `auth-idp` commands with `--yes`.
- To let an agent only look, sign in with an account that has just the role `TENANT_VIEWER`. The server then refuses
  every change.
- New client secrets can go straight into a file with `--secret-file`, so that they don't end up in the conversation.

---

## How the Sign-In Works

`auth-idp` is a public client that follows [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252) (OAuth 2.0 for Native
Apps): authorization code flow in the user's own browser, PKCE with S256, and a redirect to a free port on `127.0.0.1`.
It finds the endpoints through [OIDC Discovery](oidc-discovery.md) and accepts them only if the issuer is exactly the
address you typed.

The port differs each time, so the server accepts any port for a redirect URI on a loopback IP address (RFC 8252 §7.3).
See Decision 11 in [OIDC Compliance Requirements](oauth-oidc-compliance-requirements.md).

Refresh tokens work once ([Refresh Token Rotation](refresh-token-rotation.md)). `auth-idp` makes sure that commands
running at the same time don't use the same one.

---

## Related Documentation

- [Client API](client-api.md)
- [Member Management API](member-management-api.md)
- [Role Management API](role-management-api.md)
- [Group Management API](group-management-api.md)
- [Policy Management API](policy-management-api.md)
- [App Management API](app-management-api.md)
