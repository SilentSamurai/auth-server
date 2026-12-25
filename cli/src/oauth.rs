//! Signing in, the way RFC 8252 (OAuth 2.0 for Native Apps) describes it: in the user's own browser, with the
//! authorization code flow, PKCE and a redirect to a port on this computer. The password never passes through here.

use std::collections::HashMap;
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::Url;

use crate::callback::{CALLBACK_PATH, Listener};
use crate::error::{Error, Result};
use crate::http::{Answer, Body, secure_url, send};
use crate::store::Session;

/// offline_access keeps the user signed in after their session in the browser has ended (OpenID Connect Core 1.0 §11).
const OFFLINE_ACCESS: &str = "offline_access";
const SCOPE: &str = "openid profile email offline_access";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// A token that ends within this time is renewed, so that it doesn't end on the way to the server.
const EXPIRY_MARGIN_MS: u64 = 60_000;

/// OpenID Connect Discovery 1.0 §3
#[derive(Deserialize)]
struct Provider {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    userinfo_endpoint: String,
    revocation_endpoint: Option<String>,
}

/// The tenant's address as the user typed it, in the exact form of its issuer.
pub fn parse_tenant_address(address: &str) -> Result<String> {
    let url = secure_url(address)?;
    if url.query().is_some() || url.fragment().is_some() {
        return Err(Error::new("bad_address", "The tenant address must not contain \"?\" or \"#\"."));
    }
    let server = url.origin().ascii_serialization();
    let path = url.path().trim_end_matches("/.well-known/openid-configuration").trim_end_matches('/');
    if path.is_empty() {
        return Err(Error::new(
            "bad_address",
            format!("Add the tenant's domain to the address, like {server}/acme.example.com"),
        ));
    }
    Ok(server + path)
}

pub fn tenant_domain(issuer: &str) -> &str {
    issuer.rsplit('/').next().unwrap_or(issuer)
}

fn discover(issuer: &str) -> Result<Provider> {
    let answer = send("GET", &format!("{issuer}/.well-known/openid-configuration"), None, &Body::None)?;
    let no_tenant = |message: String| Error::new("no_tenant", message).status(answer.status);
    if answer.status == 404 {
        return Err(no_tenant(format!("There is no tenant at {issuer}. Check the server and the tenant's domain.")));
    }
    let provider = Provider::deserialize(&answer.body)
        .ok()
        .filter(|_| answer.status == 200)
        .ok_or_else(|| no_tenant(format!("{issuer} is not a tenant of an auth server: {}", answer.message())))?;
    // §4.3: must be identical, or another server could pose as this one
    if provider.issuer != issuer {
        return Err(Error::new(
            "wrong_address",
            format!("This tenant's address is {}, not {issuer}. Use that one.", provider.issuer),
        ));
    }
    for endpoint in [&provider.authorization_endpoint, &provider.token_endpoint, &provider.userinfo_endpoint] {
        secure_url(endpoint)?;
    }
    Ok(provider)
}

pub fn sign_in(issuer: &str, client_id: &str, open_browser: bool) -> Result<Session> {
    let provider = discover(issuer)?;
    let (state, nonce, code_verifier) = (random()?, random()?, random()?);

    let listener = Listener::start(&state)?;
    let redirect_uri = listener.redirect_uri();
    let mut url = secure_url(&provider.authorization_endpoint)?;
    url.query_pairs_mut().clear().extend_pairs([
        ("response_type", "code"),
        ("client_id", client_id),
        ("redirect_uri", &redirect_uri),
        ("scope", SCOPE),
        ("state", &state),
        ("nonce", &nonce),
        ("code_challenge", &BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(&code_verifier))),
        ("code_challenge_method", "S256"),
        // OpenID Connect Core 1.0 §11: offline access needs the user's consent each time
        ("prompt", "consent"),
    ]);
    assert_accepted(&url, &redirect_uri, issuer, client_id)?;

    if open_browser {
        eprintln!("Sign in in your browser. If it doesn't open, use this address:\n\n{url}\n");
        launch_browser(url.as_str());
    } else {
        eprintln!("Open this address in a browser on this computer and sign in:\n\n{url}\n");
    }

    let callback = listener
        .wait(SIGN_IN_TIMEOUT)
        .ok_or_else(|| sign_in_failed("Nobody signed in within 5 minutes. Try again."))?;
    let session = redeem(&callback.params, &provider, client_id, &redirect_uri, &nonce, &code_verifier);
    match &session {
        Ok(_) => callback.answer("You're signed in", "You can close this tab and go back to the command line."),
        Err(error) => callback.answer("The sign-in failed", &error.message),
    }
    session
}

fn sign_in_failed(message: impl Into<String>) -> Error {
    Error::new("sign_in_failed", message)
}

fn random() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|error| Error::failed(format!("The system has no random numbers: {error}")))?;
    Ok(BASE64_URL_SAFE_NO_PAD.encode(bytes))
}

/// Asks the server first whether it accepts the request at all. A browser would only show an error page for a client
/// that is not registered, and the command would wait for an answer that never comes (RFC 6749 §4.1.2.1).
fn assert_accepted(url: &Url, redirect_uri: &str, issuer: &str, client_id: &str) -> Result<()> {
    let answer = send("GET", url.as_str(), None, &Body::None)?;
    match answer.status {
        // An error comes back through the redirect, any other answer leads to the sign-in page
        300..400 => match answer.location.filter(|location| location.starts_with(&format!("{redirect_uri}?"))) {
            Some(location) => {
                let location = Url::parse(&location).map_err(|_| sign_in_failed("The sign-in failed."))?;
                assert_no_error(&location.query_pairs().into_owned().collect())
            }
            None => Ok(()),
        },
        400 => Err(Error::new("setup_needed", setup_instructions(issuer, client_id, &answer.message())).status(400)),
        status => Err(sign_in_failed(format!("The server can't sign you in: {}", answer.message())).status(status)),
    }
}

fn setup_instructions(issuer: &str, client_id: &str, reason: &str) -> String {
    let domain = tenant_domain(issuer);
    let alias = client_id.strip_prefix(&format!("{domain}.")).unwrap_or("auth-idp");
    let server = issuer.strip_suffix(domain).unwrap_or(issuer);
    format!(
        "This tenant doesn't accept sign-ins from auth-idp ({reason}).

Every tenant does, unless an admin has deleted the client. To bring it back, an admin of the tenant does this once:
  1. Open {server} and sign in to {domain}.
  2. Go to Tenant Overview > Clients > Create and fill in:
       Name              auth-idp
       Alias             {alias}
       Redirect URIs     http://127.0.0.1{CALLBACK_PATH}
       Allowed Scopes    {SCOPE}
       Public Client     on
       Require PKCE      on
     Leave the rest as it is.
  3. Run this command again."
    )
}

/// RFC 6749 §4.1.2.1
fn assert_no_error(params: &HashMap<String, String>) -> Result<()> {
    match params.get("error").map(String::as_str) {
        None => Ok(()),
        Some("access_denied") => Err(sign_in_failed("The sign-in was cancelled.")),
        Some(error) => Err(sign_in_failed(format!(
            "The sign-in failed: {}",
            params.get("error_description").map_or(error, String::as_str)
        ))),
    }
}

fn redeem(
    params: &HashMap<String, String>,
    provider: &Provider,
    client_id: &str,
    redirect_uri: &str,
    nonce: &str,
    code_verifier: &str,
) -> Result<Session> {
    assert_no_error(params)?;
    let answer = post_form(
        &provider.token_endpoint,
        None,
        &[
            ("grant_type", "authorization_code"),
            ("code", params.get("code").map_or("", String::as_str)),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id),
            ("code_verifier", code_verifier),
        ],
    )?;
    let failed =
        |answer: &Answer| sign_in_failed(format!("The sign-in failed: {}", answer.message())).status(answer.status);
    let tokens = Tokens::from(&answer).ok_or_else(|| failed(&answer))?;
    let user_id = subject(&answer.body["id_token"], &provider.issuer, client_id, nonce)
        .ok_or_else(|| sign_in_failed("The server sent an ID token that does not belong to this sign-in."))?;

    let user = send("GET", &provider.userinfo_endpoint, Some(&tokens.access_token), &Body::None)?;
    // OpenID Connect Core 1.0 §5.3.2: the claims count only if they are about the same person
    if user.status != 200 || user.body["sub"] != user_id.as_str() {
        return Err(failed(&user));
    }
    Ok(Session {
        issuer: provider.issuer.clone(),
        client_id: client_id.to_owned(),
        token_endpoint: provider.token_endpoint.clone(),
        revocation_endpoint: provider.revocation_endpoint.clone(),
        user_id,
        email: user.body["email"].as_str().unwrap_or_default().to_owned(),
        access_token_expires_at: tokens.expires_at(),
        stays_signed_in: tokens.has_offline_access(),
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
    })
}

/// Checks the ID token and returns whose it is (OpenID Connect Core 1.0 §3.1.3.7). It comes straight from the token
/// endpoint, so TLS vouches for it in place of the signature (point 6).
fn subject(id_token: &Value, issuer: &str, client_id: &str, nonce: &str) -> Option<String> {
    let payload = id_token.as_str()?.split('.').nth(1)?;
    let claims: Value = serde_json::from_slice(&BASE64_URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
    let for_us = match &claims["aud"] {
        Value::Array(audiences) => audiences.iter().any(|audience| audience == client_id),
        audience => audience == client_id,
    };
    let valid = claims["iss"] == issuer
        && for_us
        && claims["nonce"] == nonce
        && claims["exp"].as_f64()? * 1000.0 > now().saturating_sub(EXPIRY_MARGIN_MS) as f64;
    claims["sub"].as_str().filter(|_| valid).map(str::to_owned)
}

/// RFC 6749 §5.1
#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    #[serde(default)]
    expires_in: u64,
    refresh_token: Option<String>,
    scope: Option<String>,
}

impl Tokens {
    fn has_offline_access(&self) -> bool {
        // Without a scope, the server granted what was asked for
        self.scope.as_deref().unwrap_or(SCOPE).split(' ').any(|scope| scope == OFFLINE_ACCESS)
    }

    fn from(answer: &Answer) -> Option<Tokens> {
        Tokens::deserialize(&answer.body).ok().filter(|_| answer.status == 200)
    }

    fn expires_at(&self) -> u64 {
        now() + self.expires_in * 1000
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as u64)
}

pub fn has_fresh_access_token(session: &Session) -> bool {
    session.access_token_expires_at > now() + EXPIRY_MARGIN_MS
}

/// RFC 6749 §6. Call it only inside store::update, which keeps two commands from using the same refresh token.
pub fn renew(session: &mut Session) -> Result<()> {
    let sign_in_again = || {
        Error::sign_in_needed(format!(
            "Your sign-in to {} has ended. Sign in again: auth-idp login {}",
            tenant_domain(&session.issuer),
            session.issuer
        ))
    };
    let refresh_token = session.refresh_token.as_deref().ok_or_else(sign_in_again)?;
    let answer = post_form(
        &session.token_endpoint,
        None,
        &[("grant_type", "refresh_token"), ("refresh_token", refresh_token), ("client_id", &session.client_id)],
    )?;
    if matches!(answer.status, 400 | 401) {
        return Err(sign_in_again());
    }
    let tokens = Tokens::from(&answer)
        .ok_or_else(|| Error::failed(format!("Can't renew the sign-in: {}", answer.message())).status(answer.status))?;
    session.access_token_expires_at = tokens.expires_at();
    session.access_token = tokens.access_token;
    // The server may keep the refresh token and send none
    if tokens.refresh_token.is_some() {
        session.refresh_token = tokens.refresh_token;
    }
    Ok(())
}

/// Ends the sign-in on the server (RFC 7009).
pub fn revoke(session: &Session) -> Result<()> {
    let (Some(endpoint), Some(token)) = (&session.revocation_endpoint, &session.refresh_token) else {
        return Ok(());
    };
    let answer = post_form(
        secure_url(endpoint)?.as_str(),
        Some(&session.access_token),
        &[("token", token), ("token_type_hint", "refresh_token"), ("client_id", &session.client_id)],
    )?;
    if answer.status == 200 { Ok(()) } else { Err(Error::failed(answer.message()).status(answer.status)) }
}

fn post_form(url: &str, token: Option<&str>, fields: &[(&str, &str)]) -> Result<Answer> {
    send("POST", url, token, &Body::Form(fields))
}

/// No shell is involved, so nothing in the address can be taken for a command. If there is no browser, the user still
/// has the address on the screen.
fn launch_browser(url: &str) {
    let mut command = if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
    };
    let _ = command.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}
