use clap::Subcommand;
use serde_json::json;

use super::Options;
use crate::api::{Api, choose_session};
use crate::error::Result;
use crate::oauth::{has_fresh_access_token, parse_tenant_address, renew, revoke, sign_in, tenant_domain};
use crate::output::Outcome;
use crate::store;

const GUIDE: &str = include_str!("../../skills/auth-idp/SKILL.md");

#[derive(Subcommand)]
pub enum SessionCommand {
    /// Sign in to a tenant in your browser
    ///
    /// The tenant address is the server followed by the tenant's domain, for example
    /// https://auth.example.com/acme.example.com
    ///
    /// The command waits up to 5 minutes for you to sign in. The first time, an admin of the tenant has to create a
    /// client for auth-idp. The command says how if it is missing.
    Login {
        tenant_address: String,
        /// The client to sign in with [default: <tenant domain>.auth-idp]
        #[arg(long, value_name = "ID")]
        client_id: Option<String>,
        /// Only print the address, don't open a browser
        #[arg(long)]
        no_browser: bool,
    },
    /// Show who is signed in, and to which tenant
    Status,
    /// List the tenants you're signed in to
    Tenants,
    /// Switch to another tenant you're signed in to
    Use { tenant: String },
    /// Sign out of the tenant
    ///
    /// This ends the sign-in of auth-idp only. You stay signed in in your browser.
    Logout,
    /// Print the guide for AI agents
    ///
    /// The same text is a skill that an agent can install: skills/auth-idp/SKILL.md
    Guide,
}

pub fn run(command: SessionCommand, options: &Options) -> Result<Outcome> {
    match command {
        SessionCommand::Login { tenant_address, client_id, no_browser } => {
            login(&tenant_address, client_id, !no_browser)
        }
        SessionCommand::Status => {
            let api = options.api()?;
            Ok(Outcome::new(status(&api, &own_roles(&api)?)))
        }
        SessionCommand::Tenants => {
            let store = store::read()?;
            let tenants: Vec<_> = store
                .sessions
                .values()
                .map(|session| {
                    json!({
                        "tenant": tenant_domain(&session.issuer),
                        "address": session.issuer,
                        "signedInAs": session.email,
                        "current": store.current.as_ref() == Some(&session.issuer),
                    })
                })
                .collect();
            Ok(Outcome::new(tenants))
        }
        SessionCommand::Use { tenant } => {
            let issuer = store::update(|store| {
                let issuer = choose_session(store, Some(&tenant))?.issuer.clone();
                store.current = Some(issuer.clone());
                Ok(issuer)
            })?;
            let domain = tenant_domain(&issuer);
            Ok(Outcome::new(json!({ "tenant": domain, "address": issuer }))
                .message(format!("Commands now use {domain}.")))
        }
        SessionCommand::Logout => logout(options),
        SessionCommand::Guide => {
            // Without the lines at the top that are meant for the program that manages an agent's skills
            let guide = GUIDE.splitn(3, "---").nth(2).unwrap_or(GUIDE).trim();
            Ok(Outcome::new(json!({ "guide": guide })).message(guide))
        }
    }
}

fn login(tenant_address: &str, client_id: Option<String>, open_browser: bool) -> Result<Outcome> {
    let issuer = parse_tenant_address(tenant_address)?;
    let client_id = client_id.unwrap_or_else(|| format!("{}.auth-idp", tenant_domain(&issuer)));
    let session = sign_in(&issuer, &client_id, open_browser)?;
    let replaced = store::update(|store| {
        store.current = Some(issuer.clone());
        Ok(store.sessions.insert(issuer.clone(), session))
    })?;
    if let Some(replaced) = replaced.filter(has_fresh_access_token) {
        // Only tidies up: the old sign-in ends by itself as well
        let _ = revoke(&replaced);
    }

    let api = Api::open(Some(&issuer))?;
    let roles = own_roles(&api)?;
    let has = |name: &str| roles.iter().any(|role| role == name);
    let can = if has("TENANT_ADMIN") {
        "You are an admin of this tenant."
    } else if has("TENANT_VIEWER") {
        "You can look at this tenant, but not change it."
    } else {
        "You are not an admin of this tenant, so the server will refuse most commands."
    };
    let mut message = format!("Signed in to {} as {}. {can}", api.domain, api.email);
    if !api.stays_signed_in {
        message += &format!(
            "\nYou will have to sign in again after a while, and when you sign out in the browser. To stay signed in, an \
             admin adds the scope offline_access to the client {client_id}. Then sign in again."
        );
    }
    Ok(Outcome::new(status(&api, &roles)).message(message))
}

fn status(api: &Api, roles: &[String]) -> serde_json::Value {
    json!({
        "tenant": api.domain,
        "address": api.issuer,
        "signedInAs": api.email,
        "roles": roles,
        "staysSignedIn": api.stays_signed_in,
    })
}

fn own_roles(api: &Api) -> Result<Vec<String>> {
    // The answer for a single member has no id, but its other fields are the same
    #[derive(serde::Deserialize)]
    struct Me {
        #[serde(deserialize_with = "crate::models::names")]
        roles: Vec<String>,
    }
    match api.get::<Me>(&format!("/tenant/my/member/{}", api.user_id)) {
        Ok(me) => Ok(me.roles),
        // Neither an admin nor a viewer: the server doesn't even show them their own roles
        Err(error) if error.code == "forbidden" => Ok(vec![]),
        Err(error) => Err(error),
    }
}

fn logout(options: &Options) -> Result<Outcome> {
    let (session, on_server) = store::update(|store| {
        let mut session = choose_session(store, options.tenant().as_deref())?.clone();
        let ended = if has_fresh_access_token(&session) { Ok(()) } else { renew(&mut session) };
        let on_server = match ended.and_then(|()| revoke(&session)) {
            Ok(()) => true,
            // Ended already, which is just as good
            Err(error) => error.code == "sign_in_needed",
        };
        store.sessions.remove(&session.issuer);
        if store.current.as_ref() == Some(&session.issuer) {
            store.current = store.sessions.keys().next().cloned();
        }
        Ok((session, on_server))
    })?;
    let tenant = tenant_domain(&session.issuer);
    let message = if on_server {
        format!("Signed out of {tenant}.")
    } else {
        format!(
            "Signed out of {tenant} on this computer, but the server could not be told. The sign-in ends there by itself."
        )
    };
    let data = json!({
        "tenant": tenant, "address": session.issuer, "signedInAs": session.email, "endedOnServer": on_server,
    });
    Ok(Outcome::new(data).message(message))
}
