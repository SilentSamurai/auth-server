//! Calls to the server's API as the signed-in user.

use std::cell::RefCell;

use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::http::{Answer, Body, send};
use crate::oauth::{has_fresh_access_token, renew, tenant_domain};
use crate::store::{self, Session, Store};

/// The sign-in a command works with: the one that --tenant names, or else the current one.
pub fn choose_session<'a>(store: &'a Store, tenant: Option<&str>) -> Result<&'a Session> {
    if store.sessions.is_empty() {
        return Err(Error::sign_in_needed(
            "You're not signed in. Sign in with: auth-idp login https://<server>/<tenant domain>",
        ));
    }
    let list = store.sessions.keys().map(|issuer| format!("  {issuer}")).collect::<Vec<_>>().join("\n");
    let Some(wanted) = tenant.or(store.current.as_deref()) else {
        return Err(Error::usage(format!(
            "Choose the tenant with \"auth-idp use <tenant>\" or --tenant. You're signed in to:\n{list}"
        )));
    };
    let mut matches =
        store.sessions.values().filter(|session| session.issuer == wanted || tenant_domain(&session.issuer) == wanted);
    match (matches.next(), matches.next()) {
        (Some(session), None) => Ok(session),
        (Some(_), Some(_)) => Err(Error::usage(format!(
            "You're signed in to several tenants named {wanted}. Use the whole address:\n{list}"
        ))),
        (None, _) => {
            Err(Error::sign_in_needed(format!("You're not signed in to {wanted}. You're signed in to:\n{list}")))
        }
    }
}

pub struct Api {
    session: RefCell<Session>,
    pub issuer: String,
    pub domain: String,
    pub user_id: String,
    pub email: String,
    pub stays_signed_in: bool,
}

impl Api {
    pub fn open(tenant: Option<&str>) -> Result<Api> {
        let session = choose_session(&store::read()?, tenant)?.clone();
        Ok(Api {
            issuer: session.issuer.clone(),
            domain: tenant_domain(&session.issuer).to_owned(),
            user_id: session.user_id.clone(),
            email: session.email.clone(),
            stays_signed_in: session.stays_signed_in,
            session: RefCell::new(session),
        })
    }

    pub fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.read("GET", path, Body::None)
    }

    pub fn post<T: DeserializeOwned>(&self, path: &str, body: Value) -> Result<T> {
        self.read("POST", path, Body::Json(&body))
    }

    pub fn patch<T: DeserializeOwned>(&self, path: &str, body: Value) -> Result<T> {
        self.read("PATCH", path, Body::Json(&body))
    }

    /// For requests whose answer doesn't matter as long as they succeed.
    pub fn call(&self, method: &str, path: &str, body: Value) -> Result<()> {
        self.request(method, path, if body.is_null() { Body::None } else { Body::Json(&body) }).map(|_| ())
    }

    fn read<T: DeserializeOwned>(&self, method: &str, path: &str, body: Body) -> Result<T> {
        serde_json::from_value(self.request(method, path, body)?)
            .map_err(|error| Error::failed(format!("The server sent something else than expected: {error}")))
    }

    fn request(&self, method: &str, path: &str, body: Body) -> Result<Value> {
        if !has_fresh_access_token(&self.session.borrow()) {
            self.renew_session()?;
        }
        let mut answer = self.send(method, path, &body)?;
        if answer.status == 401 {
            // The token ended early, for example because the server's signing keys changed
            self.renew_session()?;
            answer = self.send(method, path, &body)?;
        }
        let message = answer.message();
        match answer.status {
            200..300 => Ok(answer.body),
            401 => Err(Error::sign_in_needed(format!(
                "The server refused your sign-in to {}. Sign in again: auth-idp login {}",
                self.domain, self.issuer
            ))),
            403 => {
                let message = format!("{} is not allowed to do this in {}: {message}", self.email, self.domain);
                Err(Error::new("forbidden", message).status(403))
            }
            404 => Err(Error::not_found(message).status(404)),
            409 => Err(Error::new("conflict", message).status(409)),
            status => Err(Error::new("refused", message).status(status)),
        }
    }

    fn send(&self, method: &str, path: &str, body: &Body) -> Result<Answer> {
        // The issuer is {server}/{tenant domain}
        let server = self.issuer.strip_suffix(&self.domain).unwrap_or(&self.issuer);
        send(method, &format!("{server}api{path}"), Some(&self.session.borrow().access_token), body)
    }

    fn renew_session(&self) -> Result<()> {
        let renewed = store::update(|store| {
            let saved = store
                .sessions
                .get_mut(&self.issuer)
                .ok_or_else(|| Error::sign_in_needed(format!("You're not signed in to {} any more.", self.domain)))?;
            // Another command may have renewed it while this one waited for its turn
            if saved.access_token == self.session.borrow().access_token || !has_fresh_access_token(saved) {
                renew(saved)?;
            }
            Ok(saved.clone())
        })?;
        self.session.replace(renewed);
        Ok(())
    }
}
