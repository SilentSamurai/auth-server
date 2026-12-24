use clap::{Args, Subcommand, ValueEnum};
use serde::Serialize;
use serde_json::{Map, Value, json};

use super::{Options, changes, deleted, encoded};
use crate::error::Result;
use crate::find;
use crate::models::Policy;
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum PolicyCommand {
    /// List what a role may do in your apps
    List {
        /// Name or id
        role: String,
    },
    /// Add a policy to a role
    ///
    /// Example: auth-idp policy add accountant --action read --subject Invoice --condition country=IE
    Add {
        /// Name or id of the role
        role: String,
        #[arg(long)]
        action: Action,
        /// What the action applies to, as your app names it, like Invoice
        #[arg(long)]
        subject: String,
        #[command(flatten)]
        rest: Rest,
    },
    /// Change a policy
    ///
    /// What you leave out stays as it is. --condition replaces all conditions of the policy.
    Update {
        policy_id: String,
        #[arg(long)]
        action: Option<Action>,
        /// What the action applies to, as your app names it, like Invoice
        #[arg(long)]
        subject: Option<String>,
        #[command(flatten)]
        rest: Rest,
    },
    /// Delete a policy
    Delete { policy_id: String },
}

#[derive(Args)]
pub struct Rest {
    /// ALLOW if not given for a new policy
    #[arg(long, ignore_case = true)]
    effect: Option<Effect>,
    /// Only for subjects with this value in this field. Can be given several times
    #[arg(long, value_name = "FIELD=VALUE", value_parser = condition)]
    condition: Vec<(String, String)>,
}

#[derive(Clone, Copy, ValueEnum, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// All of the others
    Manage,
    Create,
    Read,
    Update,
    Delete,
}

#[derive(Clone, Copy, ValueEnum, Serialize)]
#[serde(rename_all = "UPPERCASE")]
#[value(rename_all = "UPPER")]
pub enum Effect {
    Allow,
    Deny,
}

fn condition(text: &str) -> std::result::Result<(String, String), String> {
    match text.split_once('=') {
        Some((field, value)) if !field.is_empty() => Ok((field.to_owned(), value.to_owned())),
        _ => Err("must look like field=value".to_owned()),
    }
}

impl Rest {
    fn conditions(self) -> Option<Map<String, Value>> {
        let conditions = self.condition.into_iter().map(|(field, value)| (field, value.into())).collect::<Map<_, _>>();
        Some(conditions).filter(|conditions| !conditions.is_empty())
    }
}

pub fn run(command: PolicyCommand, options: &Options) -> Result<Outcome> {
    let api = options.api()?;
    match command {
        PolicyCommand::List { role } => {
            let role = find::role(&api, &role)?;
            Ok(Outcome::new(api.get::<Vec<Policy>>(&format!("/v1/policy/byRole/{}", role.id))?))
        }
        PolicyCommand::Add { role, action, subject, rest } => {
            let role = find::role(&api, &role)?;
            let policy: Policy = api.post(
                "/v1/policy/create",
                json!({
                    "role": role.id,
                    "effect": rest.effect.unwrap_or(Effect::Allow),
                    "action": action,
                    "subject": subject,
                    "conditions": rest.conditions().unwrap_or_default(),
                }),
            )?;
            let message = format!("{}: {}. Policy id: {}", role.name, describe(&policy), policy.id);
            Ok(Outcome::new(policy).message(message))
        }
        PolicyCommand::Update { policy_id, action, subject, rest } => {
            let changes = changes(json!({
                "effect": rest.effect, "action": action, "subject": subject, "conditions": rest.conditions(),
            }))?;
            let policy: Policy = api.patch(&format!("/v1/policy/{}", encoded(&policy_id)), changes)?;
            let message = format!("Now: {}.", describe(&policy));
            Ok(Outcome::new(policy).message(message))
        }
        PolicyCommand::Delete { policy_id } => {
            let path = format!("/v1/policy/{}", encoded(&policy_id));
            let policy: Policy = api.get(&path)?;
            options.confirm(format!("The policy \"{}\" will be deleted from {}.", describe(&policy), api.domain))?;
            api.call("DELETE", &path, Value::Null)?;
            Ok(deleted(&policy.id).message("Deleted the policy."))
        }
    }
}

fn describe(policy: &Policy) -> String {
    let conditions: Vec<String> = policy
        .conditions
        .iter()
        .map(|(field, value)| match value {
            Value::String(value) => format!("{field}={value}"),
            value => format!("{field}={value}"),
        })
        .collect();
    let when = if conditions.is_empty() { String::new() } else { format!(" where {}", conditions.join(" and ")) };
    format!("{} {} {}{when}", policy.effect, policy.action, policy.subject)
}
