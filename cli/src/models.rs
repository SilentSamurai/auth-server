//! What the API sends, and what the commands show of it. Each type does both: serde reads the server's fields and
//! writes the ones that people and agents see.

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tenant {
    pub id: String,
    pub name: String,
    pub domain: String,
    #[serde(default)]
    pub issuer: String,
    #[serde(default)]
    pub discovery_url: String,
    pub allow_sign_up: bool,
    pub signing_algorithm: String,
    pub created_at: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: String,
    pub email: String,
    pub name: Option<String>,
    #[serde(default, deserialize_with = "names")]
    pub roles: Vec<String>,
    /// Only where a single member is shown: it takes requests of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_roles: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Role {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    #[serde(rename(deserialize = "removable"), deserialize_with = "not")]
    pub built_in: bool,
}

#[derive(Serialize)]
pub struct RoleDetails {
    #[serde(flatten)]
    pub role: Role,
    pub members: Vec<String>,
    pub policies: Vec<Policy>,
}

#[derive(Serialize, Deserialize)]
pub struct Policy {
    pub id: String,
    pub effect: String,
    pub action: String,
    pub subject: String,
    #[serde(default, deserialize_with = "or_default")]
    pub conditions: Map<String, Value>,
}

#[derive(Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub name: String,
}

#[derive(Serialize)]
pub struct GroupDetails {
    #[serde(flatten)]
    pub group: Group,
    pub roles: Vec<String>,
    pub members: Vec<String>,
}

/// A role of an app that a tenant uses.
#[derive(Serialize)]
pub struct AppRole {
    /// Its name in tokens and in the API: {client alias of the app}:{role}
    pub name: String,
    pub app: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub client_id: String,
    pub alias: String,
    pub name: Option<String>,
    #[serde(rename(deserialize = "isPublic", serialize = "type"), serialize_with = "client_type")]
    pub is_public: bool,
    #[serde(default, deserialize_with = "or_default")]
    pub redirect_uris: Vec<String>,
    #[serde(default, deserialize_with = "or_default")]
    pub allowed_scopes: String,
    #[serde(default, deserialize_with = "or_default")]
    pub allowed_resources: Vec<String>,
    pub grant_types: Option<String>,
    pub token_endpoint_auth_method: Option<String>,
    pub require_pkce: bool,
    pub allow_refresh_token: bool,
    pub allow_password_grant: bool,
    pub id_token_signed_response_alg: Option<String>,
    pub created_at: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub id: String,
    pub name: String,
    pub alias: String,
    pub client_id: String,
    #[serde(rename(deserialize = "appUrl", serialize = "url"))]
    pub url: String,
    pub description: Option<String>,
    #[serde(rename(deserialize = "isPublic", serialize = "published"))]
    pub published: bool,
    /// The server tells this and the address only to the owner of the app.
    #[serde(
        default,
        rename(deserialize = "onboardingEnabled", serialize = "onboarding"),
        skip_serializing_if = "Option::is_none"
    )]
    pub onboarding: Option<bool>,
    #[serde(
        default,
        rename(deserialize = "onboardingCallbackUrl", serialize = "onboardingUrl"),
        skip_serializing_if = "Option::is_none"
    )]
    pub onboarding_url: Option<String>,
}

/// Reads the names out of a list of things that have one.
pub fn names<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<String>, D::Error> {
    #[derive(Deserialize)]
    struct Named {
        name: String,
    }
    Ok(or_default::<_, Vec<Named>>(deserializer)?.into_iter().map(|named| named.name).collect())
}

/// Reads null like a value that is missing.
fn or_default<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(deserializer: D) -> Result<T, D::Error> {
    Ok(Option::deserialize(deserializer)?.unwrap_or_default())
}

fn not<'de, D: Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    bool::deserialize(deserializer).map(|value| !value)
}

fn client_type<S: Serializer>(is_public: &bool, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(if *is_public { "public" } else { "confidential" })
}
