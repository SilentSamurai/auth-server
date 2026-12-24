use clap::Subcommand;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Options, deleted, join, or_none};
use crate::api::Api;
use crate::error::{Error, Result};
use crate::find;
use crate::models::{Group, GroupDetails, Member, Tenant, names};
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum GroupCommand {
    /// List the groups
    List,
    /// Show a group with its roles and members
    Show {
        /// Name or id
        group: String,
    },
    /// Create a group. Its members get all its roles
    Create { name: String },
    /// Rename a group
    Rename {
        /// Name or id
        group: String,
        new_name: String,
    },
    /// Delete a group. Its members lose the roles they have through it
    Delete {
        /// Name or id
        group: String,
    },
    /// Put members into a group
    AddMember {
        /// Name or id
        group: String,
        /// Email addresses or ids
        #[arg(required = true)]
        member: Vec<String>,
    },
    /// Take members out of a group
    RemoveMember {
        /// Name or id
        group: String,
        /// Email addresses or ids
        #[arg(required = true)]
        member: Vec<String>,
    },
    /// Give roles to everyone in a group
    AddRole {
        /// Name or id
        group: String,
        #[arg(required = true)]
        role: Vec<String>,
    },
    /// Take roles away from a group
    RemoveRole {
        /// Name or id
        group: String,
        #[arg(required = true)]
        role: Vec<String>,
    },
}

pub fn run(command: GroupCommand, options: &Options) -> Result<Outcome> {
    let api = &options.api()?;
    match command {
        GroupCommand::List => Ok(Outcome::new(api.get::<Vec<Group>>("/tenant/my/groups")?)),
        GroupCommand::Show { group } => Ok(Outcome::new(details(api, &group)?)),
        GroupCommand::Create { name } => {
            let tenant: Tenant = api.get("/tenant/my/info")?;
            let group: Group = api.post("/group/create", json!({ "name": name, "tenantId": tenant.id }))?;
            Ok(Outcome::new(group).message(format!("Created the group {name}.")))
        }
        GroupCommand::Rename { group, new_name } => {
            let Group { id, name } = find::group(api, &group)?;
            api.call("PATCH", &format!("/group/{id}/update"), json!({ "name": new_name }))?;
            let message = format!("Renamed {name} to {new_name}.");
            Ok(Outcome::new(Group { id, name: new_name }).message(message))
        }
        GroupCommand::Delete { group } => {
            let GroupDetails { group: Group { id, name }, roles, members } = details(api, &group)?;
            options.confirm(format!(
                "The group {name} will be deleted from {}. Its members ({}) lose the roles they have through it ({}).",
                api.domain,
                or_none(&members),
                or_none(&roles)
            ))?;
            api.call("DELETE", &format!("/group/{id}/delete"), Value::Null)?;
            Ok(deleted(&name).message(format!("Deleted the group {name}.")))
        }
        GroupCommand::AddMember { group, member } => {
            let GroupDetails { group, roles, .. } = details(api, &group)?;
            let emails = emails(api, &member)?;
            let list = join(&emails);
            if roles.iter().any(|role| role == "TENANT_ADMIN") {
                options.confirm(format!(
                    "This group makes its members admins: {list} will be able to change everything in {}.",
                    api.domain
                ))?;
            }
            api.call("POST", &format!("/group/{}/add-users", group.id), json!({ "users": emails }))?;
            Ok(Outcome::new(details(api, &group.id)?).message(format!("{list} joined {}.", group.name)))
        }
        GroupCommand::RemoveMember { group, member } => {
            let GroupDetails { group, roles, members } = details(api, &group)?;
            let emails = emails(api, &member)?;
            assert_has(&group, &members, &emails)?;
            let list = join(&emails);
            options.confirm(format!(
                "{list} will leave {} and lose the roles they have through it ({}).",
                group.name,
                or_none(&roles)
            ))?;
            api.call("POST", &format!("/group/{}/remove-users", group.id), json!({ "users": emails }))?;
            Ok(Outcome::new(details(api, &group.id)?).message(format!("{list} left {}.", group.name)))
        }
        GroupCommand::AddRole { group, role } => {
            let GroupDetails { group, members, .. } = details(api, &group)?;
            let roles = find::role_names(api, &role)?;
            if roles.iter().any(|role| role == "TENANT_ADMIN") {
                options.confirm(format!(
                    "Everyone in {} ({}) will be an admin of {} and can change everything in it.",
                    group.name,
                    or_none(&members),
                    api.domain
                ))?;
            }
            api.call("POST", &format!("/group/{}/add-roles", group.id), json!({ "roles": roles }))?;
            let message = format!("Everyone in {} now has {}.", group.name, join(&roles));
            Ok(Outcome::new(details(api, &group.id)?).message(message))
        }
        GroupCommand::RemoveRole { group, role } => {
            let GroupDetails { group, roles: has, members } = details(api, &group)?;
            let roles = find::role_names(api, &role)?;
            assert_has(&group, &has, &roles)?;
            let list = join(&roles);
            options.confirm(format!("The members of {} ({}) will lose {list}.", group.name, or_none(&members)))?;
            api.call("POST", &format!("/group/{}/remove-roles", group.id), json!({ "roles": roles }))?;
            Ok(Outcome::new(details(api, &group.id)?).message(format!("{} no longer gives {list}.", group.name)))
        }
    }
}

fn details(api: &Api, wanted: &str) -> Result<GroupDetails> {
    #[derive(Deserialize)]
    struct Answer {
        group: Group,
        #[serde(deserialize_with = "names")]
        roles: Vec<String>,
        users: Vec<Member>,
    }
    let Answer { group, roles, users } = api.get(&format!("/group/{}", find::group(api, wanted)?.id))?;
    Ok(GroupDetails { group, roles, members: users.into_iter().map(|user| user.email).collect() })
}

fn emails(api: &Api, members: &[String]) -> Result<Vec<String>> {
    Ok(find::members(api, members)?.into_iter().map(|member| member.email).collect())
}

fn assert_has(group: &Group, has: &[String], wanted: &[String]) -> Result<()> {
    let missing: Vec<String> = wanted.iter().filter(|value| !has.contains(value)).cloned().collect();
    if missing.is_empty() {
        return Ok(());
    }
    Err(Error::not_found(format!(
        "{} is not in the group {}, which has: {}.",
        join(&missing),
        group.name,
        or_none(has)
    )))
}
