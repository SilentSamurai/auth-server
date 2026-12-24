use clap::Subcommand;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Options, changes, deleted, encoded, given};
use crate::error::Result;
use crate::find;
use crate::models::{Member, Role, RoleDetails};
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum RoleCommand {
    /// List the roles
    List,
    /// Show a role with its members and policies
    Show {
        /// Name or id
        role: String,
    },
    /// Create a role
    Create {
        name: String,
        /// What the role is for
        #[arg(long, value_name = "TEXT")]
        description: Option<String>,
        /// Make it a role of this app, which the tenants that use the app can give
        #[arg(long)]
        app: Option<String>,
    },
    /// Change the name or description of a role
    Update {
        /// Name or id
        role: String,
        /// New name. Apps that look for the old name have to follow
        #[arg(long)]
        name: Option<String>,
        /// New description
        #[arg(long, value_name = "TEXT")]
        description: Option<String>,
    },
    /// Delete a role that no member has
    Delete {
        /// Name or id
        role: String,
    },
}

pub fn run(command: RoleCommand, options: &Options) -> Result<Outcome> {
    let api = options.api()?;
    match command {
        RoleCommand::List => Ok(Outcome::new(api.get::<Vec<Role>>("/tenant/my/roles")?)),
        RoleCommand::Show { role } => {
            #[derive(Deserialize)]
            struct WithUsers {
                users: Vec<Member>,
            }
            let role = find::role(&api, &role)?;
            let with_users: WithUsers = api.get(&format!("/role/{}", role.id))?;
            Ok(Outcome::new(RoleDetails {
                members: with_users.users.into_iter().map(|user| user.email).collect(),
                policies: api.get(&format!("/v1/policy/byRole/{}", role.id))?,
                role,
            }))
        }
        RoleCommand::Create { name, description, app } => {
            let app_id = app.map(|app| find::own_app(&api, &app)).transpose()?.map(|app| app.id);
            let mut role: Role = api.post(&format!("/tenant/my/role/{}", encoded(&name)), json!({}))?;
            let details = given(json!({ "description": description, "appId": app_id }));
            if details != json!({}) {
                role = api.patch(&format!("/role/{}", role.id), details)?;
            }
            let message = format!("Created the role {}.", role.name);
            Ok(Outcome::new(role).message(message))
        }
        RoleCommand::Update { role, name, description } => {
            let changes = changes(json!({ "name": name, "description": description }))?;
            let role = find::role(&api, &role)?;
            if let Some(name) = name.filter(|name| *name != role.name) {
                let old = &role.name;
                options.confirm(format!(
                    "The role {old} will be named {name}. An app that looks for {old} no longer finds it."
                ))?;
            }
            let role: Role = api.patch(&format!("/role/{}", role.id), changes)?;
            let message = format!("Changed the role {}.", role.name);
            Ok(Outcome::new(role).message(message))
        }
        RoleCommand::Delete { role } => {
            let name = find::role(&api, &role)?.name;
            options.confirm(format!("The role {name} and its policies will be deleted from {}.", api.domain))?;
            api.call("DELETE", &format!("/tenant/my/role/{}", encoded(&name)), Value::Null)?;
            Ok(deleted(&name).message(format!("Deleted the role {name}.")))
        }
    }
}
