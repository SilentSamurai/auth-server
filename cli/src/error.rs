/// An error to show to the user as it is.
#[derive(Debug)]
pub struct Error {
    /// For programs: what kind of error it is.
    pub code: &'static str,
    pub message: String,
    /// The HTTP status, if the server answered.
    pub status: Option<u16>,
    pub exit_code: u8,
}

pub type Result<T> = std::result::Result<T, Error>;

/// Scripts and AI agents rely on these. They are listed in --help, SKILL.md and docs/tenant-cli.md.
const FAILED: u8 = 1;
pub const USAGE: u8 = 2;
const SIGN_IN_NEEDED: u8 = 3;
const CONFIRMATION_NEEDED: u8 = 4;

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Error { code, message: message.into(), status: None, exit_code: FAILED }
    }

    pub fn failed(message: impl Into<String>) -> Self {
        Error::new("failed", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Error::new("not_found", message)
    }

    pub fn usage(message: impl Into<String>) -> Self {
        Error { exit_code: USAGE, ..Error::new("usage", message) }
    }

    pub fn sign_in_needed(message: impl Into<String>) -> Self {
        Error { exit_code: SIGN_IN_NEEDED, ..Error::new("sign_in_needed", message) }
    }

    pub fn confirmation_needed(message: impl Into<String>) -> Self {
        Error { exit_code: CONFIRMATION_NEEDED, ..Error::new("confirmation_needed", message) }
    }

    pub fn status(self, status: u16) -> Self {
        Error { status: Some(status), ..self }
    }
}
