use std::sync::LazyLock;
use std::time::Duration;

use serde_json::Value;
use ureq::Agent;
use ureq::http::{Request, header};
use ureq::tls::{RootCerts, TlsConfig};
use url::Url;

use crate::error::{Error, Result};

static AGENT: LazyLock<Agent> = LazyLock::new(|| {
    Agent::config_builder()
        .user_agent(concat!("auth-idp/", env!("CARGO_PKG_VERSION")))
        .timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        // Never followed: a redirect could take a token to another server
        .max_redirects(0)
        .max_redirects_will_error(false)
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .build()
        .into()
});

pub struct Answer {
    pub status: u16,
    /// The JSON of the answer, or null if it has none.
    pub body: Value,
    pub location: Option<String>,
}

impl Answer {
    /// What the server says went wrong, in its own words.
    pub fn message(&self) -> String {
        let said =
            ["error_description", "message", "error"].iter().map(|key| &self.body[key]).find(|value| !value.is_null());
        match said {
            Some(Value::String(text)) if !text.is_empty() => text.clone(),
            Some(Value::Array(texts)) => texts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; "),
            _ => format!("The server answered with HTTP {}", self.status),
        }
    }
}

pub enum Body<'a> {
    None,
    Json(&'a Value),
    Form(&'a [(&'a str, &'a str)]),
}

pub fn send(method: &str, url: &str, token: Option<&str>, body: &Body) -> Result<Answer> {
    let unreachable = |reason: String| {
        let server = Url::parse(url).map_or_else(|_| url.to_owned(), |url| url.origin().ascii_serialization());
        Error::new("unreachable", format!("Can't reach {server}: {reason}"))
    };
    let mut request = Request::builder().method(method).uri(url).header(header::ACCEPT, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let (content_type, text) = match body {
        Body::None => (None, None),
        Body::Json(value) => (Some("application/json"), Some(value.to_string())),
        Body::Form(fields) => (
            Some("application/x-www-form-urlencoded"),
            Some(url::form_urlencoded::Serializer::new(String::new()).extend_pairs(*fields).finish()),
        ),
    };
    if let Some(content_type) = content_type {
        request = request.header(header::CONTENT_TYPE, content_type);
    }
    let response = match text {
        Some(text) => request.body(text).map_err(ureq::Error::from).and_then(|request| AGENT.run(request)),
        None => request.body(()).map_err(ureq::Error::from).and_then(|request| AGENT.run(request)),
    };
    let mut response = response.map_err(|error| unreachable(error.to_string()))?;
    let text = response.body_mut().read_to_string().map_err(|error| unreachable(error.to_string()))?;
    Ok(Answer {
        status: response.status().as_u16(),
        // Something else than JSON is, for example, the error page of a proxy: the status says enough
        body: serde_json::from_str(&text).unwrap_or(Value::Null),
        location: response.headers().get(header::LOCATION).and_then(|value| value.to_str().ok()).map(str::to_owned),
    })
}

/// Tokens and codes travel to this address, so it must be https (RFC 6750 §5.3, RFC 6749 §3.1.2.1). Plain http is
/// accepted only for a server on this computer.
pub fn secure_url(address: &str) -> Result<Url> {
    let bad = |message: String| Error::new("bad_address", message);
    let url = Url::parse(address).map_err(|_| {
        bad(format!(
            "\"{address}\" is not a web address. Write it in full, like https://auth.example.com/acme.example.com"
        ))
    })?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err(bad(format!(
            "{address} must start with https://. Plain http is allowed only for a server on this computer."
        )));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(bad("The address must not contain a user name or password.".into()));
    }
    Ok(url)
}
