use std::fs;
use std::io::{ErrorKind, Write};
use std::path::PathBuf;

use clap::{ArgAction, Args, Subcommand};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Options, changes, deleted, given, join, or_none, yes_no};
use crate::api::Api;
use crate::error::{Error, Result};
use crate::find;
use crate::models::{App, Client, Tenant};
use crate::output::Outcome;
use crate::store::create_private;

const DEFAULT_SCOPES: &str = "openid profile email";

#[derive(Subcommand)]
pub enum ClientCommand {
    /// List the clients
    List,
    /// Show all settings of a client
    Show {
        /// Client id, alias or name
        client: String,
    },
    /// Register a client
    ///
    /// The full alias is <tenant domain>.<alias>. It can be used as the client id, too.
    ///
    /// A confidential client, such as a web application with a server, gets a secret. A program that runs on people's
    /// devices or in their browser can't keep one: register it with --public.
    Create {
        /// Lower case letters, digits and hyphens
        alias: String,
        /// Name that people see when they sign in [default: the alias]
        #[arg(long)]
        name: Option<String>,
        /// A client without a secret
        #[arg(long, conflicts_with_all = ["secret_file", "show_secret"])]
        public: bool,
        /// Where people go after they signed in. Can be given several times
        #[arg(long, value_name = "URI")]
        redirect_uri: Vec<String>,
        /// Scopes it may ask for, separated by spaces
        #[arg(long, value_name = "SCOPES", default_value = DEFAULT_SCOPES)]
        scope: String,
        /// An API it may ask for access to. Can be given several times
        #[arg(long, value_name = "URI")]
        resource: Vec<String>,
        /// How it gets tokens. Can be given several times
        #[arg(long, value_name = "TYPE", default_value = "authorization_code")]
        grant_type: Vec<String>,
        /// Whether sign-ins need PKCE
        #[arg(long, value_name = "yes|no", value_parser = yes_no(), action = ArgAction::Set, default_value = "yes")]
        require_pkce: bool,
        /// Whether it can stay signed in
        #[arg(long, value_name = "yes|no", value_parser = yes_no(), action = ArgAction::Set, default_value = "yes")]
        refresh_token: bool,
        /// How ID tokens are signed [default: RS256]
        #[arg(long, value_name = "ALGORITHM")]
        id_token_alg: Option<String>,
        #[command(flatten)]
        secret: SecretPlace,
    },
    /// Change a client
    ///
    /// What you leave out stays as it is. A change applies from the next sign-in: people who are signed in keep the
    /// scopes they agreed to.
    Update {
        /// Client id, alias or name
        client: String,
        /// New name
        #[arg(long)]
        name: Option<String>,
        #[command(flatten)]
        lists: Lists,
        /// Whether sign-ins need PKCE
        #[arg(long, value_name = "yes|no", value_parser = yes_no())]
        require_pkce: Option<bool>,
        /// Whether it can stay signed in
        #[arg(long, value_name = "yes|no", value_parser = yes_no())]
        refresh_token: Option<bool>,
        /// How ID tokens are signed
        #[arg(long, value_name = "ALGORITHM")]
        id_token_alg: Option<String>,
    },
    /// Give a client a new secret
    ///
    /// The old secret keeps working for 24 hours, so there is time to change it in the program.
    RotateSecret {
        /// Client id, alias or name
        client: String,
        #[command(flatten)]
        secret: SecretPlace,
    },
    /// Delete a client
    Delete {
        /// Client id, alias or name
        client: String,
    },
}

/// The options with "add" and "remove". Each can be given several times.
#[derive(Args)]
pub struct Lists {
    /// Allow this address after sign-in
    #[arg(long, value_name = "URI")]
    add_redirect_uri: Vec<String>,
    /// Don't allow it any more
    #[arg(long, value_name = "URI")]
    remove_redirect_uri: Vec<String>,
    /// Let it ask for this scope
    #[arg(long, value_name = "SCOPE")]
    add_scope: Vec<String>,
    /// Don't let it ask for this scope any more
    #[arg(long, value_name = "SCOPE")]
    remove_scope: Vec<String>,
    /// Let it ask for access to this API
    #[arg(long, value_name = "URI")]
    add_resource: Vec<String>,
    /// Don't let it ask for access to this API any more
    #[arg(long, value_name = "URI")]
    remove_resource: Vec<String>,
}

#[derive(Args)]
pub struct SecretPlace {
    /// Save the secret in this new file, which only you can read
    #[arg(long, value_name = "PATH", conflicts_with = "show_secret")]
    secret_file: Option<PathBuf>,
    /// Print the secret. It then stays in the terminal and in the memory of an AI agent
    #[arg(long)]
    show_secret: bool,
}

pub fn run(command: ClientCommand, options: &Options) -> Result<Outcome> {
    match command {
        ClientCommand::List => {
            let clients: Vec<Client> = options.api()?.get("/clients/my/clients")?;
            Ok(Outcome::new(clients).columns(&["clientId", "alias", "name", "type", "redirectUris", "allowedScopes"]))
        }
        ClientCommand::Show { client } => Ok(Outcome::new(find::client(&options.api()?, &client)?)),
        ClientCommand::Create {
            alias,
            name,
            public,
            redirect_uri,
            scope,
            resource,
            grant_type,
            require_pkce,
            refresh_token,
            id_token_alg,
            secret,
        } => {
            let api = options.api()?;
            let request = || {
                let tenant: Tenant = api.get("/tenant/my/info")?;
                let client = given(json!({
                    "tenantId": tenant.id,
                    "name": name.as_ref().unwrap_or(&alias),
                    "alias": alias,
                    "isPublic": public,
                    // RFC 7591 §2: a client without a secret uses "none"
                    "tokenEndpointAuthMethod": if public { "none" } else { "client_secret_basic" },
                    "redirectUris": redirect_uri,
                    "allowedScopes": scope,
                    "allowedResources": resource,
                    "grantTypes": grant_type.join(" "),
                    "requirePkce": require_pkce,
                    "allowRefreshToken": refresh_token,
                    "idTokenSignedResponseAlg": id_token_alg,
                }));
                api.post("/clients/create", client)
            };
            if public {
                let WithSecret { client, .. } = request()?;
                let message = format!("Registered {}. Client id: {}", client.alias, client.client_id);
                return Ok(Outcome::new(client).message(message));
            }
            secret.keep(|client| format!("Registered {}. Client id: {}", client.alias, client.client_id), request)
        }
        ClientCommand::Update { client, name, lists, require_pkce, refresh_token, id_token_alg } => {
            let api = options.api()?;
            let client = find::client(&api, &client)?;
            let scopes: Vec<String> = client.allowed_scopes.split_whitespace().map(str::to_owned).collect();
            let changes = changes(json!({
                "name": name,
                "redirectUris": edited(&client.redirect_uris, &lists.add_redirect_uri, &lists.remove_redirect_uri)?,
                "allowedScopes": edited(&scopes, &lists.add_scope, &lists.remove_scope)?.map(|scopes| scopes.join(" ")),
                "allowedResources": edited(&client.allowed_resources, &lists.add_resource, &lists.remove_resource)?,
                "requirePkce": require_pkce,
                "allowRefreshToken": refresh_token,
                "idTokenSignedResponseAlg": id_token_alg,
            }))?;
            let removed = [lists.remove_redirect_uri, lists.remove_scope, lists.remove_resource].concat();
            if !removed.is_empty() {
                options.confirm(format!(
                    "{} will no longer have {}. Sign-ins that use it will fail.",
                    describe(&client),
                    join(&removed)
                ))?;
            }
            let client: Client = api.patch(&format!("/clients/{}", client.client_id), changes)?;
            let message = format!("Changed {}.", client.alias);
            Ok(Outcome::new(client).message(message))
        }
        ClientCommand::RotateSecret { client, secret } => {
            let api = options.api()?;
            let client = find::client(&api, &client)?;
            secret.keep(|client| format!("{} has a new secret.", client.alias), || {
                options.confirm(if client.is_public {
                    format!(
                        "{} is a public client. It will turn into a confidential one, for good, and can't sign anyone in until it uses the secret.",
                        describe(&client)
                    )
                } else {
                    format!("{} will get a new secret. The old one stops working in 24 hours.", describe(&client))
                })?;
                api.post(&format!("/clients/{}/rotate-secret", client.client_id), json!({}))
            })
        }
        ClientCommand::Delete { client } => {
            let api = options.api()?;
            let client = find::client(&api, &client)?;
            assert_no_app(&api, &client)?;
            options.confirm(if client.alias == api.domain {
                format!(
                    "This is the client that the auth server's own pages use. Without it nobody can sign in to manage {}.",
                    api.domain
                )
            } else {
                format!("{} will be deleted. Nobody can sign in with it any more.", describe(&client))
            })?;
            api.call("DELETE", &format!("/clients/{}", client.client_id), Value::Null)?;
            Ok(deleted(&client.alias).message(format!("Deleted {}.", client.alias)))
        }
    }
}

fn describe(client: &Client) -> String {
    format!("{} ({})", client.name.as_deref().unwrap_or("The client"), client.alias)
}

/// The list after the changes, or None if there are none.
fn edited(values: &[String], add: &[String], remove: &[String]) -> Result<Option<Vec<String>>> {
    if add.is_empty() && remove.is_empty() {
        return Ok(None);
    }
    let missing: Vec<String> = remove.iter().filter(|value| !values.contains(value)).cloned().collect();
    if !missing.is_empty() {
        return Err(Error::usage(format!("Can't remove {}. The client has: {}", join(&missing), or_none(values))));
    }
    let mut result: Vec<String> = values.iter().filter(|value| !remove.contains(value)).cloned().collect();
    for value in add {
        if !result.contains(value) {
            result.push(value.clone());
        }
    }
    Ok(Some(result))
}

fn assert_no_app(api: &Api, client: &Client) -> Result<()> {
    let apps: Vec<App> = api.get("/apps/my/created")?;
    match apps.iter().find(|app| app.client_id == client.client_id) {
        None => Ok(()),
        Some(app) => Err(Error::usage(format!(
            "{} belongs to the app {}. Use: auth-idp app delete {}",
            client.alias, app.name, app.id
        ))),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WithSecret {
    client: Client,
    client_secret: Option<String>,
}

/// A client together with its new secret, or with the file that has it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Kept {
    #[serde(flatten)]
    client: Client,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_secret: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    secret_file: Option<PathBuf>,
}

impl SecretPlace {
    /// Gets a secret from the server and puts it where the user wants it. The server shows a secret only once, so the
    /// place is settled, and the file open, before there is one.
    fn keep(self, done: impl Fn(&Client) -> String, request: impl FnOnce() -> Result<WithSecret>) -> Result<Outcome> {
        let secret_of = |answer: WithSecret| match answer.client_secret {
            Some(secret) => Ok((answer.client, secret)),
            None => Err(Error::failed("The server sent no secret.")),
        };
        let Some(path) = self.secret_file else {
            if !self.show_secret {
                return Err(Error::usage(
                    "The secret is shown only once. Say where it goes: --secret-file <PATH> to save it, or --show-secret to print it.",
                ));
            }
            let (client, secret) = secret_of(request()?)?;
            let message = format!("{}\nSecret, shown only this once: {secret}", done(&client));
            return Ok(Outcome::new(Kept { client, client_secret: Some(secret), secret_file: None }).message(message));
        };

        let mut file = create_private(&path).map_err(|error| match error.kind() {
            ErrorKind::AlreadyExists => Error::failed(format!("{} exists already. Choose a new file.", path.display())),
            _ => Error::failed(format!("Can't write to {}: {error}", path.display())),
        })?;
        let (client, secret) = request().and_then(secret_of).inspect_err(|_| {
            // Nothing is in it yet
            let _ = fs::remove_file(&path);
        })?;
        writeln!(file, "{secret}").and_then(|()| file.sync_all()).map_err(|error| {
            Error::failed(format!(
                "{}, but its secret could not be saved in {}: {error}. Get a new one with: auth-idp client rotate-secret {}",
                done(&client),
                path.display(),
                client.client_id
            ))
        })?;
        let path = std::path::absolute(&path).unwrap_or(path);
        let message = format!("{}\nThe secret is in {}", done(&client), path.display());
        Ok(Outcome::new(Kept { client, client_secret: None, secret_file: Some(path) }).message(message))
    }
}
