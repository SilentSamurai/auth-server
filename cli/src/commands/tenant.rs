use clap::Subcommand;
use serde_json::json;

use super::{Options, changes, yes_no};
use crate::api::Api;
use crate::error::Result;
use crate::models::Tenant;
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum TenantCommand {
    /// Show the tenant and the addresses that apps need to sign in with it
    Show,
    /// Change the tenant's name, or whether people can sign up by themselves
    Update {
        /// New name
        #[arg(long)]
        name: Option<String>,
        /// Whether anyone can create an account in this tenant
        #[arg(long, value_name = "yes|no", value_parser = yes_no())]
        allow_sign_up: Option<bool>,
    },
}

pub fn run(command: TenantCommand, options: &Options) -> Result<Outcome> {
    match command {
        TenantCommand::Show => {
            let api = options.api()?;
            Ok(Outcome::new(with_addresses(&api, api.get("/tenant/my/info")?)))
        }
        TenantCommand::Update { name, allow_sign_up } => {
            let changes = changes(json!({ "name": name, "allowSignUp": allow_sign_up }))?;
            let api = options.api()?;
            if allow_sign_up == Some(true) {
                options.confirm(format!("Anyone will be able to create an account in {}.", api.domain))?;
            }
            let tenant = api.patch("/tenant/my", changes)?;
            Ok(Outcome::new(with_addresses(&api, tenant)).message(format!("Changed {}.", api.domain)))
        }
    }
}

fn with_addresses(api: &Api, tenant: Tenant) -> Tenant {
    let discovery_url = format!("{}/.well-known/openid-configuration", api.issuer);
    Tenant { issuer: api.issuer.clone(), discovery_url, ..tenant }
}
