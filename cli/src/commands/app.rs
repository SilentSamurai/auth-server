use clap::{Args, Subcommand};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::member::available_app_roles;
use super::{Options, changes, deleted, given, yes_no};
use crate::api::Api;
use crate::error::{Error, Result};
use crate::find::{self, find};
use crate::models::{App, Tenant};
use crate::output::Outcome;

#[derive(Subcommand)]
pub enum AppCommand {
    /// List the apps that this tenant offers
    List,
    /// Show an app of this tenant
    Show {
        /// Id, alias or name
        app: String,
    },
    /// Create an app, which other tenants can use once it is published
    Create {
        /// Lower case letters, digits and hyphens
        alias: String,
        /// Name that people see [default: the alias]
        #[arg(long)]
        name: Option<String>,
        /// Address of the app. People also go there after they signed in
        #[arg(long)]
        url: String,
        #[command(flatten)]
        details: Details,
    },
    /// Change an app
    ///
    /// What you leave out stays as it is.
    Update {
        /// Id, alias or name
        app: String,
        /// New name
        #[arg(long)]
        name: Option<String>,
        /// New address
        #[arg(long)]
        url: Option<String>,
        #[command(flatten)]
        details: Details,
    },
    /// Offer an app to all tenants of the server
    Publish {
        /// Id, alias or name
        app: String,
    },
    /// Check that an app answers when it is told about tenants
    TestWebhook {
        /// Id, alias or name
        app: String,
    },
    /// Delete an app that no tenant uses
    Delete {
        /// Id, alias or name
        app: String,
    },
    /// List the tenants that use an app of this tenant
    Subscribers {
        /// Id, alias or name
        app: String,
    },
    /// List the apps of other tenants that this tenant could use
    Available,
    /// List the apps that this tenant uses
    Subscriptions,
    /// Start using an app, so that members can sign in to it
    Subscribe {
        /// Id, full alias or name
        app: String,
    },
    /// Stop using an app
    Unsubscribe {
        /// Id or name
        app: String,
    },
    /// List the roles of apps that this tenant can give to its members
    Roles,
}

#[derive(Args)]
pub struct Details {
    /// What the app does
    #[arg(long, value_name = "TEXT")]
    description: Option<String>,
    /// Whether the app is told when a tenant starts or stops using it
    #[arg(long, value_name = "yes|no", value_parser = yes_no())]
    onboarding: Option<bool>,
    /// Where it is told, if not at its own address
    #[arg(long, value_name = "URL")]
    onboarding_url: Option<String>,
}

pub fn run(command: AppCommand, options: &Options) -> Result<Outcome> {
    let api = &options.api()?;
    match command {
        AppCommand::List => {
            let apps: Vec<App> = api.get("/apps/my/created")?;
            Ok(Outcome::new(apps).columns(&["id", "name", "alias", "url", "published"]))
        }
        AppCommand::Show { app } => Ok(Outcome::new(find::own_app(api, &app)?)),
        AppCommand::Create { alias, name, url, details } => {
            let tenant: Tenant = api.get("/tenant/my/info")?;
            let app: App = api.post(
                "/apps/create",
                given(json!({
                    "tenantId": tenant.id,
                    "name": name.as_ref().unwrap_or(&alias),
                    "alias": alias,
                    "appUrl": url,
                    "description": details.description,
                    "onboardingEnabled": details.onboarding,
                    "onboardingCallbackUrl": details.onboarding_url,
                })),
            )?;
            let message = format!("Created the app {}. Client id: {}", app.name, app.client_id);
            Ok(Outcome::new(app).message(message))
        }
        AppCommand::Update { app, name, url, details } => {
            let mut changes = changes(json!({
                "name": name,
                "appUrl": url,
                "description": details.description,
                "onboardingEnabled": details.onboarding,
                "onboardingCallbackUrl": details.onboarding_url,
            }))?;
            let app = find::own_app(api, &app)?;
            // The server wants these two each time
            changes["name"] = name.unwrap_or(app.name).into();
            changes["appUrl"] = url.unwrap_or(app.url).into();
            let app: App = api.patch(&format!("/apps/{}", app.id), changes)?;
            let message = format!("Changed the app {}.", app.name);
            Ok(Outcome::new(app).message(message))
        }
        AppCommand::Publish { app } => {
            let app = find::own_app(api, &app)?;
            options.confirm(format!(
                "Every tenant on this server will see {} and can start using it. This can't be taken back.",
                app.name
            ))?;
            api.call("PATCH", &format!("/apps/{}/publish", app.id), json!({}))?;
            let message = format!("Published {}.", app.name);
            Ok(Outcome::new(App { published: true, ..app }).message(message))
        }
        AppCommand::TestWebhook { app } => test_webhook(api, &find::own_app(api, &app)?),
        AppCommand::Delete { app } => {
            let app = find::own_app(api, &app)?;
            options.confirm(format!(
                "The app {} ({}) and its client will be deleted. Nobody can sign in with it any more.",
                app.name, app.alias
            ))?;
            api.call("DELETE", &format!("/apps/{}", app.id), Value::Null)?;
            Ok(deleted(&app.name).message(format!("Deleted the app {}.", app.name)))
        }
        AppCommand::Subscribers { app } => {
            let app = find::own_app(api, &app)?;
            let subscribers: Vec<ServerSubscriber> = api.get(&format!("/apps/subscriptions/{}", app.id))?;
            Ok(Outcome::new(subscribers.into_iter().map(Subscriber::from).collect::<Vec<_>>()))
        }
        AppCommand::Available => {
            let apps: Vec<App> = api.get("/apps/my/available")?;
            Ok(Outcome::new(apps).columns(&["id", "name", "alias", "url", "description"]))
        }
        AppCommand::Subscriptions => Ok(Outcome::new(subscriptions(api)?)),
        AppCommand::Subscribe { app } => subscribe(api, options, &app),
        AppCommand::Unsubscribe { app } => {
            let used = find(subscriptions(api)?, &app, "app in use", &[|used| &used.app_id, |used| &used.app])?;
            options.confirm(format!(
                "The members of {} will no longer be able to sign in to {}, and lose the roles they have in it.",
                api.domain, used.app
            ))?;
            api.call("POST", &format!("/apps/{}/my/unsubscribe", used.app_id), json!({}))?;
            let message = format!("{} no longer uses {}.", api.domain, used.app);
            Ok(Outcome::new(json!({ "unsubscribed": used.app })).message(message))
        }
        AppCommand::Roles => Ok(Outcome::new(available_app_roles(api)?)),
    }
}

fn subscribe(api: &Api, options: &Options, wanted: &str) -> Result<Outcome> {
    let mut apps: Vec<App> = api.get("/apps/my/available")?;
    apps.extend(api.get::<Vec<App>>("/apps/my/created")?);
    let app = find(apps, wanted, "app to use", &[|app| &app.id, |app| &app.alias, |app| &app.name])?;
    options.confirm(format!(
        "The members of {} will be able to sign in to {} ({}), and the app learns who they are.",
        api.domain, app.name, app.url
    ))?;
    api.call("POST", &format!("/apps/{}/my/subscribe", app.id), json!({}))?;
    let subscription = find(subscriptions(api)?, &app.id, "app in use", &[|used| &used.app_id])?;
    if subscription.status != "success" {
        let reason = subscription.message.unwrap_or(subscription.status);
        return Err(Error::failed(format!("{} did not accept the tenant: {reason}", app.name)));
    }
    Ok(Outcome::new(subscription).message(format!("{} now uses {}.", api.domain, app.name)))
}

fn test_webhook(api: &Api, app: &App) -> Result<Outcome> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Answer {
        onboarding_enabled: bool,
        onboard: Option<Probe>,
        offboard: Option<Probe>,
    }
    #[derive(Deserialize)]
    struct Probe {
        url: String,
        ok: bool,
        status: Option<u16>,
        error: Option<String>,
    }
    let answer: Answer = api.post(&format!("/apps/{}/test-webhook", app.id), json!({}))?;
    if !answer.onboarding_enabled {
        return Err(Error::failed(format!(
            "{} is not told about tenants. Turn it on with: auth-idp app update {} --onboarding yes",
            app.name, app.id
        )));
    }
    let calls: Vec<Value> = [("onboard", answer.onboard), ("offboard", answer.offboard)]
        .into_iter()
        .filter_map(|(call, probe)| {
            let Probe { url, ok, status, error } = probe?;
            Some(json!({ "call": call, "url": url, "ok": ok, "status": status, "error": error }))
        })
        .collect();
    Ok(Outcome::new(calls))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Subscription {
    app: String,
    app_id: String,
    url: String,
    status: String,
    message: Option<String>,
    subscribed_at: Option<String>,
}

fn subscriptions(api: &Api) -> Result<Vec<Subscription>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Listed {
        app: ListedApp,
        status: String,
        message: Option<String>,
        subscribed_at: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ListedApp {
        id: String,
        name: String,
        app_url: String,
    }
    let listed: Vec<Listed> = api.get("/apps/my/subscriptions")?;
    Ok(listed
        .into_iter()
        .map(|Listed { app, status, message, subscribed_at }| Subscription {
            app: app.name,
            app_id: app.id,
            url: app.app_url,
            status,
            message,
            subscribed_at,
        })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Subscriber {
    tenant: String,
    domain: String,
    status: String,
    subscribed_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerSubscriber {
    subscriber: SubscriberTenant,
    status: String,
    subscribed_at: Option<String>,
}

#[derive(Deserialize)]
struct SubscriberTenant {
    name: String,
    domain: String,
}

impl From<ServerSubscriber> for Subscriber {
    fn from(ServerSubscriber { subscriber, status, subscribed_at }: ServerSubscriber) -> Self {
        Subscriber { tenant: subscriber.name, domain: subscriber.domain, status, subscribed_at }
    }
}
