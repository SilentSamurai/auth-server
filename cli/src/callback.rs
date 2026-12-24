//! Waits on a free port of the loopback interface for the browser to come back from the server (RFC 8252 §7.3, §8.3).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::Duration;

use url::Url;

use crate::error::{Error, Result};

/// The path of the redirect URI. The port differs each time, and the server accepts any (RFC 8252 §7.3).
pub const CALLBACK_PATH: &str = "/callback";

const MAX_REQUEST: u64 = 32 * 1024;

pub struct Listener {
    port: u16,
    callbacks: Receiver<Callback>,
}

/// The browser has come back and waits for a page.
pub struct Callback {
    pub params: HashMap<String, String>,
    browser: TcpStream,
}

impl Listener {
    pub fn start(state: &str) -> Result<Listener> {
        let failed = |error: std::io::Error| Error::failed(format!("Can't wait for the browser: {error}"));
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(failed)?;
        let port = listener.local_addr().map_err(failed)?.port();
        let (sender, callbacks) = mpsc::channel();
        let state = state.to_owned();
        thread::spawn(move || {
            for browser in listener.incoming().flatten() {
                let (sender, state) = (sender.clone(), state.clone());
                // Browsers also open connections that they may use later, and those must not hold up the others
                thread::spawn(move || {
                    if let Some(callback) = receive(browser, &state) {
                        // Nobody listens any more once a sign-in is over
                        let _ = sender.send(callback);
                    }
                });
            }
        });
        Ok(Listener { port, callbacks })
    }

    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{CALLBACK_PATH}", self.port)
    }

    pub fn wait(self, timeout: Duration) -> Option<Callback> {
        self.callbacks.recv_timeout(timeout).ok()
    }
}

/// Reads one request. Without the state of this sign-in it is not an answer of the server, and is ignored
/// (RFC 6749 §10.12).
fn receive(mut browser: TcpStream, state: &str) -> Option<Callback> {
    let request = read_head(&mut browser)?;
    let mut line = request.lines().next()?.split(' ');
    let (method, target) = (line.next()?, line.next()?);
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    if method != "GET" || url.path() != CALLBACK_PATH {
        // For example /favicon.ico
        respond(&mut browser, "404 Not Found", "");
        return None;
    }
    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
    if params.get("state").is_none_or(|given| given != state) {
        respond(&mut browser, "400 Bad Request", "");
        return None;
    }
    Some(Callback { params, browser })
}

/// The request up to the empty line that ends its head. A GET request has nothing after it.
fn read_head(browser: &mut TcpStream) -> Option<String> {
    browser.set_read_timeout(Some(Duration::from_secs(30))).ok()?;
    let mut head = Vec::new();
    let mut buffer = [0; 4096];
    let mut limited = browser.take(MAX_REQUEST);
    while !head.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
        match limited.read(&mut buffer).ok()? {
            0 => return None,
            count => head.extend_from_slice(&buffer[..count]),
        }
    }
    String::from_utf8(head).ok()
}

impl Callback {
    /// Tells the person in the browser how it went.
    pub fn answer(mut self, title: &str, text: &str) {
        let (title, text) = (escape(title), escape(text));
        let page = format!(
            r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
:root {{ color-scheme: light dark; }}
body {{ font: 1rem/1.5 system-ui, sans-serif; max-width: 32rem; margin: 20vh auto 0; padding: 0 1rem; }}
p {{ white-space: pre-line; }}
</style>
</head>
<body><h1>{title}</h1><p>{text}</p></body>
</html>
"#
        );
        respond(&mut self.browser, "200 OK", &page);
    }
}

fn respond(browser: &mut TcpStream, status: &str, page: &str) {
    // The person may have closed the tab. The command line says how it went, too.
    let _ = write!(
        browser,
        "HTTP/1.1 {status}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n\
         Cache-Control: no-store\r\n\
         Referrer-Policy: no-referrer\r\n\
         Connection: close\r\n\r\n{page}",
        page.len()
    );
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}
