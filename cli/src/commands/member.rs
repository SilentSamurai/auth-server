use std::collections::HashMap;

use clap::Subcommand;
use serde::Deserialize;
use serde_json::json;

use super::{Options, join, or_none};
use crate::api::Api;
use crate::error::{Error, Result};
use crate::find::{self, find};
use crate::models::{AppRole, Member};
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum MemberCommand {
    /// List the members and their roles
    List,
    /// Show a member, including the roles they have in apps
    Show {
        /// Email address or id
        member: String,
    },
    /// Add people to the tenant
    ///
    /// Someone without an account on this server gets one. No email is sent: tell them to choose "Forgot password" on
    /// the sign-in page to set their password.
    ///
    /// A new member has no role yet. Give them one with "auth-idp member add-role".
    Add {
        #[arg(required = true)]
        email: Vec<String>,
    },
    /// Remove people from the tenant
    ///
    /// They lose their roles and groups in this tenant. Their account on the server stays.
    Remove {
        /// Email addresses or ids
        #[arg(required = true)]
        member: Vec<String>,
    },
    /// Give a member roles
    ///
    /// Roles of the tenant go by their name (auth-idp role list), roles of apps by the full name with a colon
    /// (auth-idp app roles). TENANT_ADMIN can manage the tenant, TENANT_VIEWER can look at it.
    AddRole {
        /// Email address or id
        member: String,
        #[arg(required = true)]
        role: Vec<String>,
    },
    /// Take roles away from a member
    RemoveRole {
        /// Email address or id
        member: String,
        #[arg(required = true)]
        role: Vec<String>,
    },
}

pub fn run(command: MemberCommand, options: &Options) -> Result<Outcome> {
    let api = options.api()?;
    match command {
        MemberCommand::List => Ok(Outcome::new(api.get::<Vec<Member>>("/tenant/my/members")?)),
        MemberCommand::Show { member } => Ok(Outcome::new(with_app_roles(&api, find::member(&api, &member)?)?)),
        MemberCommand::Add { email } => add(&api, email),
        MemberCommand::Remove { member } => {
            let emails: Vec<String> = find::members(&api, &member)?.into_iter().map(|member| member.email).collect();
            let list = join(&emails);
            options.confirm(format!("{list} will lose access to {}, with all roles and groups.", api.domain))?;
            api.call("DELETE", "/tenant/my/members/delete", json!({ "emails": emails }))?;
            Ok(Outcome::new(json!({ "removed": emails })).message(format!("Removed {list} from {}.", api.domain)))
        }
        MemberCommand::AddRole { member, role } => add_roles(&api, options, &member, role),
        MemberCommand::RemoveRole { member, role } => remove_roles(&api, options, &member, role),
    }
}

fn add(api: &Api, emails: Vec<String>) -> Result<Outcome> {
    let before: Vec<Member> = api.get("/tenant/my/members")?;
    let (already, added): (Vec<_>, Vec<_>) =
        emails.iter().cloned().partition(|email| before.iter().any(|member| member.email == *email));
    if !added.is_empty() {
        api.call("POST", "/tenant/my/members/add", json!({ "emails": added }))?;
    }
    let mut members: Vec<Member> = api.get("/tenant/my/members")?;
    members.retain(|member| emails.contains(&member.email));

    let mut message = vec![];
    if !added.is_empty() {
        message.push(format!("Added {} to {}.", join(&added), api.domain));
    }
    if !already.is_empty() {
        message.push(format!("Already a member: {}.", join(&already)));
    }
    Ok(Outcome::new(members).message(message.join("\n")))
}

fn add_roles(api: &Api, options: &Options, member: &str, wanted: Vec<String>) -> Result<Outcome> {
    let member = find::member(api, member)?;
    let (of_apps, own) = split(wanted);
    let own = find::role_names(api, &own)?;
    if !of_apps.is_empty() {
        for role in &of_apps {
            find(available_app_roles(api)?, role, "app role", &[|role: &AppRole| &role.name])?;
        }
    }
    if own.iter().any(|role| role == "TENANT_ADMIN") {
        options
            .confirm(format!("{} will be an admin of {} and can change everything in it.", member.email, api.domain))?;
    }

    let path = format!("/tenant/my/member/{}", member.id);
    if !own.is_empty() {
        api.call("POST", &format!("{path}/roles/add"), json!({ "roles": own }))?;
    }
    if !of_apps.is_empty() {
        api.call("POST", &format!("{path}/app-roles/add"), json!({ "roleNames": of_apps }))?;
    }
    let message = format!("{} now has {}.", member.email, join(&[own, of_apps].concat()));
    Ok(Outcome::new(with_app_roles(api, find::member(api, &member.id)?)?).message(message))
}

fn remove_roles(api: &Api, options: &Options, member: &str, wanted: Vec<String>) -> Result<Outcome> {
    let member = with_app_roles(api, find::member(api, member)?)?;
    let has = [member.roles.clone(), member.app_roles.clone().unwrap_or_default()].concat();
    let missing: Vec<String> = wanted.iter().filter(|role| !has.contains(role)).cloned().collect();
    if !missing.is_empty() {
        return Err(Error::not_found(format!(
            "{} doesn't have {}. Their roles: {}.",
            member.email,
            join(&missing),
            or_none(&has)
        )));
    }
    let list = join(&wanted);
    options.confirm(if member.id == api.user_id && wanted.iter().any(|role| role == "TENANT_ADMIN") {
        format!("This is you. You will no longer be an admin of {}, and can't undo that yourself.", api.domain)
    } else {
        format!("{} will lose {list} in {}.", member.email, api.domain)
    })?;

    let path = format!("/tenant/my/member/{}", member.id);
    let keep = |roles: Vec<String>| roles.into_iter().filter(|role| !wanted.contains(role)).collect();
    let message = format!("{} no longer has {list}.", member.email);
    // Shown as computed: whoever gives up their own admin role can't look any more
    let after = Member { roles: keep(member.roles), app_roles: member.app_roles.map(keep), ..member };
    let (of_apps, own) = split(wanted.clone());
    if !of_apps.is_empty() {
        api.call("DELETE", &format!("{path}/app-roles/remove"), json!({ "roleNames": of_apps }))?;
    }
    if !own.is_empty() {
        api.call("DELETE", &format!("{path}/roles/remove"), json!({ "roles": own }))?;
    }
    Ok(Outcome::new(after).message(message))
}

/// Separates roles of apps, whose names contain a colon, from the tenant's own.
fn split(roles: Vec<String>) -> (Vec<String>, Vec<String>) {
    roles.into_iter().partition(|role| role.contains(':'))
}

/// The roles of apps that members can get.
pub fn available_app_roles(api: &Api) -> Result<Vec<AppRole>> {
    app_roles(api, "/tenant/my/app-roles/available")
}

fn with_app_roles(api: &Api, member: Member) -> Result<Member> {
    let roles = app_roles(api, &format!("/tenant/my/member/{}/app-roles", member.id))?;
    Ok(Member { app_roles: Some(roles.into_iter().map(|role| role.name).collect()), ..member })
}

/// The server lists these roles without the alias of the app, which belongs to their name.
fn app_roles(api: &Api, path: &str) -> Result<Vec<AppRole>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Listed {
        name: String,
        app_id: String,
        app_name: String,
    }
    #[derive(Deserialize)]
    struct App {
        alias: String,
    }
    let mut aliases = HashMap::new();
    let mut roles = vec![];
    for role in api.get::<Vec<Listed>>(path)? {
        if !aliases.contains_key(&role.app_id) {
            let app: App = api.get(&format!("/apps/{}", role.app_id))?;
            aliases.insert(role.app_id.clone(), app.alias);
        }
        roles.push(AppRole { name: format!("{}:{}", aliases[&role.app_id], role.name), app: role.app_name });
    }
    Ok(roles)
}
