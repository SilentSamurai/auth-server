# auth-idp

Manage a tenant of the auth server from the command line, by hand or with an AI agent.

```bash
cargo install --path .

auth-idp login https://auth.example.com/acme.example.com
auth-idp member list
auth-idp --help
```

- **Using it:** [docs/tenant-cli.md](../docs/tenant-cli.md), including the one-time setup of a tenant
- **For AI agents:** [skills/auth-idp/SKILL.md](skills/auth-idp/SKILL.md), which `auth-idp guide` also prints

## Working on it

| File              | Holds                                                                     |
|-------------------|---------------------------------------------------------------------------|
| `src/main.rs`     | The start and the exit codes                                              |
| `src/commands/`   | The commands, one file per area. The comments on them are the help texts  |
| `src/models.rs`   | What the API sends, and what the commands show of it                      |
| `src/find.rs`     | Finding members, roles and clients by the names people use                |
| `src/oauth.rs`    | Signing in, renewing and signing out                                      |
| `src/callback.rs` | Waiting for the browser to come back                                      |
| `src/api.rs`      | Calls to the API as the signed-in user                                    |
| `src/store.rs`    | The saved sign-ins                                                        |

There are no tests in here: they run the finished program against the real server. Build it with `cargo build` first.

- `srv/tests/cli/` with the backend tests: `cd srv && npm test -- --testPathPattern=tests/cli/`
- `ui/cypress/e2e/tenant-cli.cy.ts` in the browser

## Releasing

Set the version in `Cargo.toml`, merge, and push the tag `auth-idp-v<version>`. The workflow `auth-idp.yaml` builds the
program for Windows, macOS and Linux and puts the files on a GitHub release.
