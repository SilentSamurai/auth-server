//! The commands, one file per area. The comments on them are what --help shows.

mod app;
mod client;
mod group;
mod member;
mod policy;
mod role;
mod session;
mod tenant;

use clap::builder::{PossibleValuesParser, TypedValueParser};
use clap::{Args, Subcommand};
use serde_json::{Map, Value, json};

use crate::api::Api;
use crate::error::{Error, Result};
use crate::output::{self, Outcome};

#[derive(Subcommand)]
pub enum Command {
    #[command(flatten)]
    Session(session::SessionCommand),
    /// The tenant itself: its settings and addresses
    #[command(subcommand)]
    Tenant(tenant::TenantCommand),
    /// The people in the tenant and their roles
    #[command(subcommand)]
    Member(member::MemberCommand),
    /// The roles that members can have
    #[command(subcommand)]
    Role(role::RoleCommand),
    /// What a role allows in your apps
    #[command(subcommand)]
    Policy(policy::PolicyCommand),
    /// Groups, which give roles to all their members
    #[command(subcommand)]
    Group(group::GroupCommand),
    /// Clients: the programs that can sign people in with this tenant
    #[command(subcommand)]
    Client(client::ClientCommand),
    /// Apps: clients that other tenants can use, and those of others that this tenant uses
    #[command(subcommand)]
    App(app::AppCommand),
}

#[derive(Args)]
pub struct Options {
    /// Work with this tenant: its domain or whole address
    #[arg(long, global = true, value_name = "TENANT", help_heading = "Options for every command")]
    tenant: Option<String>,
    /// Print the result as JSON
    #[arg(long, global = true, help_heading = "Options for every command")]
    pub json: bool,
    /// Don't ask before changes that take access away, give much of it, or can't be undone
    #[arg(long, global = true, help_heading = "Options for every command")]
    yes: bool,
}

impl Options {
    /// The tenant that --tenant or AUTH_IDP_TENANT names.
    fn tenant(&self) -> Option<String> {
        self.tenant.clone().or_else(|| std::env::var("AUTH_IDP_TENANT").ok()).filter(|tenant| !tenant.is_empty())
    }

    fn api(&self) -> Result<Api> {
        Api::open(self.tenant().as_deref())
    }

    fn confirm(&self, question: impl AsRef<str>) -> Result<()> {
        if self.yes { Ok(()) } else { output::confirm(question.as_ref()) }
    }
}

pub fn run(command: Command, options: &Options) -> Result<Outcome> {
    match command {
        Command::Session(command) => session::run(command, options),
        Command::Tenant(command) => tenant::run(command, options),
        Command::Member(command) => member::run(command, options),
        Command::Role(command) => role::run(command, options),
        Command::Policy(command) => policy::run(command, options),
        Command::Group(command) => group::run(command, options),
        Command::Client(command) => client::run(command, options),
        Command::App(command) => app::run(command, options),
    }
}

/// For options that take yes or no.
fn yes_no() -> impl TypedValueParser<Value = bool> {
    PossibleValuesParser::new(["yes", "no"]).map(|value| value == "yes")
}

/// The fields of a request, without those that were not given. The server leaves these as they are.
fn given(fields: Value) -> Value {
    let Value::Object(fields) = fields else { unreachable!("always called with an object") };
    Value::Object(fields.into_iter().filter(|(_, value)| !value.is_null()).collect::<Map<_, _>>())
}

/// Like [given], for a command that has to change something.
fn changes(fields: Value) -> Result<Value> {
    let fields = given(fields);
    if fields == json!({}) {
        return Err(Error::usage("Say what to change. --help lists the options."));
    }
    Ok(fields)
}

/// Makes text part of an address.
fn encoded(text: &str) -> String {
    url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>().replace('+', "%20")
}

fn join(names: &[String]) -> String {
    names.join(", ")
}

fn or_none(names: &[String]) -> String {
    if names.is_empty() { "none".into() } else { join(names) }
}

fn deleted(name: &str) -> Outcome {
    Outcome::new(json!({ "deleted": name }))
}
