//! Finds what an argument means: people and agents name things, the API wants ids.

use crate::api::Api;
use crate::error::{Error, Result};
use crate::models::{App, Client, Group, Member, Role};

/// The one item that has the wanted value in one of the fields. The first field that has it counts.
pub fn find<T>(items: Vec<T>, wanted: &str, what: &str, fields: &[fn(&T) -> &str]) -> Result<T> {
    for field in fields {
        let count = items.iter().filter(|item| field(item) == wanted).count();
        if count > 1 {
            return Err(Error::usage(format!(
                "{count} entries are named \"{wanted}\". Use the id of the {what} instead."
            )));
        }
        if count == 1 {
            return Ok(items.into_iter().find(|item| field(item) == wanted).expect("counted one"));
        }
    }
    Err(Error::not_found(format!("There is no {what} \"{wanted}\" in this tenant.")))
}

pub fn member(api: &Api, wanted: &str) -> Result<Member> {
    pick_member(api.get("/tenant/my/members")?, wanted)
}

pub fn members(api: &Api, wanted: &[String]) -> Result<Vec<Member>> {
    wanted.iter().map(|wanted| member(api, wanted)).collect()
}

fn pick_member(members: Vec<Member>, wanted: &str) -> Result<Member> {
    // The server tells addresses apart by case, people don't
    let exact = members.iter().any(|member| member.id == wanted || member.email == wanted);
    if exact {
        return find(members, wanted, "member", &[|member| &member.id, |member| &member.email]);
    }
    let similar = members.iter().filter(|member| member.email.eq_ignore_ascii_case(wanted)).count();
    let wanted = match members.iter().find(|member| member.email.eq_ignore_ascii_case(wanted)) {
        Some(member) if similar == 1 => member.email.clone(),
        _ => wanted.to_owned(),
    };
    find(members, &wanted, "member", &[|member| &member.email])
}

pub fn role(api: &Api, wanted: &str) -> Result<Role> {
    find(api.get("/tenant/my/roles")?, wanted, "role", &[|role: &Role| &role.id, |role| &role.name])
}

/// The names of roles that were given by name or id. The server skips a role it doesn't know without a word.
pub fn role_names(api: &Api, wanted: &[String]) -> Result<Vec<String>> {
    wanted.iter().map(|wanted| Ok(role(api, wanted)?.name)).collect()
}

pub fn group(api: &Api, wanted: &str) -> Result<Group> {
    find(api.get("/tenant/my/groups")?, wanted, "group", &[|group: &Group| &group.id, |group| &group.name])
}

pub fn client(api: &Api, wanted: &str) -> Result<Client> {
    let clients: Vec<Client> = api.get("/clients/my/clients")?;
    let wanted = full_alias(api, wanted, clients.iter().map(|client| &client.alias));
    find(
        clients,
        &wanted,
        "client",
        &[|client| &client.client_id, |client| &client.alias, |client| client.name.as_deref().unwrap_or_default()],
    )
}

pub fn own_app(api: &Api, wanted: &str) -> Result<App> {
    let apps: Vec<App> = api.get("/apps/my/created")?;
    let wanted = full_alias(api, wanted, apps.iter().map(|app| &app.alias));
    find(apps, &wanted, "app", &[|app| &app.id, |app| &app.alias, |app| &app.name])
}

/// Aliases start with the tenant's domain. Within the tenant they can be named without it.
fn full_alias<'a>(api: &Api, wanted: &str, mut aliases: impl Iterator<Item = &'a String>) -> String {
    let full = format!("{}.{wanted}", api.domain);
    if aliases.any(|alias| *alias == full) { full } else { wanted.to_owned() }
}
