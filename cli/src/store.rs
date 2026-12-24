//! The sign-ins, in one file that only the user can read: ~/.auth-idp/sessions.json. AUTH_IDP_HOME moves the folder.

use std::collections::BTreeMap;
use std::fs::{self, DirBuilder, File, OpenOptions, TryLockError};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The tenant's address: the issuer of its tokens, {server}/{tenant domain}.
    pub issuer: String,
    pub client_id: String,
    pub token_endpoint: String,
    pub revocation_endpoint: Option<String>,
    pub user_id: String,
    pub email: String,
    pub access_token: String,
    /// Milliseconds since 1970.
    pub access_token_expires_at: u64,
    pub refresh_token: Option<String>,
    /// Whether the sign-in goes on after the user's session in the browser has ended.
    #[serde(default)]
    pub stays_signed_in: bool,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Store {
    /// Issuer of the tenant that commands use when --tenant is not given.
    pub current: Option<String>,
    pub sessions: BTreeMap<String, Session>,
}

/// More than a request may take, because a command that renews its sign-in keeps the lock meanwhile.
const LOCK_WAIT: Duration = Duration::from_secs(40);

fn folder() -> Result<PathBuf> {
    match std::env::var_os("AUTH_IDP_HOME").filter(|path| !path.is_empty()) {
        Some(path) => Ok(path.into()),
        None => std::env::home_dir().map(|home| home.join(".auth-idp")).ok_or_else(|| {
            Error::failed("Can't find your home folder. Set AUTH_IDP_HOME to a folder for the sign-ins.")
        }),
    }
}

fn failed(path: &Path) -> impl Fn(std::io::Error) -> Error {
    move |error| Error::failed(format!("Can't use {}: {error}", path.display()))
}

pub fn read() -> Result<Store> {
    let path = folder()?.join("sessions.json");
    let text = match fs::read_to_string(&path) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Store::default()),
        text => text.map_err(failed(&path))?,
    };
    serde_json::from_str(&text)
        .map_err(|_| Error::failed(format!("{} is damaged. Delete it and sign in again.", path.display())))
}

/// Changes the file. Only one command at a time gets here, and it sees what the one before it saved.
///
/// Renewing a sign-in must happen in here as well: a refresh token works once, and the server ends the whole sign-in
/// when it sees one again (RFC 9700 §4.14.2). Two commands running side by side would do exactly that.
pub fn update<T>(change: impl FnOnce(&mut Store) -> Result<T>) -> Result<T> {
    let folder = folder()?;
    create_folder(&folder).map_err(failed(&folder))?;
    // The system gives the lock back when the program ends, however it ends
    let _lock = lock(&folder.join("lock"))?;
    let mut store = read()?;
    let result = change(&mut store)?;
    let path = folder.join("sessions.json");
    write(&path, &store).map_err(failed(&path))?;
    Ok(result)
}

fn create_folder(folder: &Path) -> std::io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

/// Creates a file that only the user can read. On Windows the home folder keeps others out.
pub fn create_private(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

fn write(path: &Path, store: &Store) -> std::io::Result<()> {
    // Written next to the file and moved over it, so nobody ever reads half a file. Only the holder of the lock
    // writes, so a file that is there already was left by a command that was stopped.
    let temporary = path.with_extension("new");
    match fs::remove_file(&temporary) {
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let mut file = create_private(&temporary)?;
    file.write_all(&serde_json::to_vec_pretty(store)?)?;
    file.sync_all()?;
    drop(file);

    // Windows refuses to replace a file while another program looks at it, which takes a moment at most
    let mut attempts = 20;
    loop {
        match fs::rename(&temporary, path) {
            Err(error) if error.kind() == ErrorKind::PermissionDenied && attempts > 0 => attempts -= 1,
            result => return result,
        }
        sleep(Duration::from_millis(25));
    }
}

fn lock(path: &Path) -> Result<File> {
    let file = OpenOptions::new().write(true).create(true).truncate(false).open(path).map_err(failed(path))?;
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::Error(error)) => return Err(failed(path)(error)),
            Err(TryLockError::WouldBlock) if start.elapsed() > LOCK_WAIT => {
                return Err(Error::failed("Another auth-idp command is still running. Try again in a moment."));
            }
            Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(50)),
        }
    }
}
