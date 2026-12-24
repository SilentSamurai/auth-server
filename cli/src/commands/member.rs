use std::collections::HashMap;

use clap::Subcommand;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{Options, join, or_none};
use crate::api::Api;
use crate::error::{Error, Result};
use crate::find;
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
    /// They get an email that tells them how to get in. Someone without an account on this server gets one, and sets it
    /// up through the link in the email.
    ///
    /// Without --role they can sign in, but have no role yet.
    Add {
        #[arg(required = true)]
        email: Vec<String>,
        /// A role that all of them get, as in "auth-idp member add-role". Can be given several times
        #[arg(long)]
        role: Vec<String>,
    },
    /// Send members the email again that tells them how to get in
    SendInvitation {
        /// Email addresses or ids
        #[arg(required = true)]
        member: Vec<String>,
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
        MemberCommand::Add { email, role } => add(&api, options, email, role),
        MemberCommand::SendInvitation { member } => {
            let members = find::members(&api, &member)?;
            for member in &members {
                api.call("POST", &format!("/tenant/my/member/{}/send-invitation", member.id), json!({}))?;
            }
            let emails: Vec<String> = members.into_iter().map(|member| member.email).collect();
            Ok(Outcome::new(json!({ "emailed": emails })).message(format!("Sent the email to {}.", join(&emails))))
        }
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

fn add(api: &Api, options: &Options, emails: Vec<String>, roles: Vec<String>) -> Result<Outcome> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Added {
        emailed: Vec<String>,
        not_emailed: Vec<String>,
    }
    #[derive(Serialize)]
    struct Listed {
        #[serde(flatten)]
        member: Member,
        /// Whether they were sent an email just now.
        emailed: bool,
    }
    let list = join(&emails);
    let (of_apps, own) = check_roles(api, options, roles, &list)?;
    let added: Added = api.post("/tenant/my/members/add", json!({ "emails": emails, "roles": own }))?;

    let mut members: Vec<Member> = api.get("/tenant/my/members")?;
    members.retain(|member| emails.contains(&member.email));
    if !of_apps.is_empty() {
        for member in &mut members {
            add_app_roles(api, &member.id, &of_apps)?;
            member.app_roles = Some(of_apps.clone());
        }
    }

    let already: Vec<String> = emails
        .iter()
        .filter(|email| !added.emailed.contains(email) && !added.not_emailed.contains(email))
        .cloned()
        .collect();
    let mut message = vec![];
    if !added.emailed.is_empty() {
        message.push(format!("Added {} to {} and sent them an email.", join(&added.emailed), api.domain));
    }
    if !added.not_emailed.is_empty() {
        let list = join(&added.not_emailed);
        message.push(format!(
            "Added {list} to {}, but the email could not be sent. Try again with: auth-idp member send-invitation {}",
            api.domain,
            added.not_emailed.join(" ")
        ));
    }
    if !already.is_empty() {
        message.push(format!("Already a member: {}.", join(&already)));
    }
    let given = [own, of_apps].concat();
    if !given.is_empty() {
        message.push(format!("Roles given: {}.", join(&given)));
    }
    let members: Vec<Listed> =
        members.into_iter().map(|member| Listed { emailed: added.emailed.contains(&member.email), member }).collect();
    Ok(Outcome::new(members).message(message.join("\n")))
}

/// Separates the roles into those of apps and the tenant's own, and makes sure that they exist. Asks before someone
/// becomes an admin.
fn check_roles(api: &Api, options: &Options, wanted: Vec<String>, who: &str) -> Result<(Vec<String>, Vec<String>)> {
    let (of_apps, own) = split(wanted);
    let own = find::role_names(api, &own)?;
    if !of_apps.is_empty() {
        let available = available_app_roles(api)?;
        for role in &of_apps {
            if !available.iter().any(|available| available.name == *role) {
                return Err(Error::not_found(format!("There is no app role \"{role}\" in this tenant.")));
            }
        }
    }
    if own.iter().any(|role| role == "TENANT_ADMIN") {
        options.confirm(format!("{who} will be an admin of {} and can change everything in it.", api.domain))?;
    }
    Ok((of_apps, own))
}

fn add_app_roles(api: &Api, member_id: &str, roles: &[String]) -> Result<()> {
    api.call("POST", &format!("/tenant/my/member/{member_id}/app-roles/add"), json!({ "roleNames": roles }))
}

fn add_roles(api: &Api, options: &Options, member: &str, wanted: Vec<String>) -> Result<Outcome> {
    let member = find::member(api, member)?;
    let (of_apps, own) = check_roles(api, options, wanted, &member.email)?;
    if !own.is_empty() {
        api.call("POST", &format!("/tenant/my/member/{}/roles/add", member.id), json!({ "roles": own }))?;
    }
    if !of_apps.is_empty() {
        add_app_roles(api, &member.id, &of_apps)?;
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
