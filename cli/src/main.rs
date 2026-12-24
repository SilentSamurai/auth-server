//! auth-idp manages a tenant of the auth server from the command line, by hand or with an AI agent. See
//! docs/tenant-cli.md.

mod api;
mod callback;
mod commands;
mod error;
mod find;
mod http;
mod models;
mod oauth;
mod output;
mod store;

use std::process::ExitCode;

use clap::Parser;
use serde_json::json;

use crate::error::Error;

/// Manage a tenant of the auth server from the command line
///
/// Start with: auth-idp login https://<server>/<tenant domain>
#[derive(Parser)]
#[command(
    name = "auth-idp",
    bin_name = "auth-idp",
    version,
    disable_help_subcommand = true,
    after_help = "Exit codes: 0 done, 1 failed, 2 wrong usage, 3 sign in first, 4 a person has to agree first (--yes)"
)]
struct Cli {
    #[command(flatten)]
    options: commands::Options,
    #[command(subcommand)]
    command: commands::Command,
}

fn main() -> ExitCode {
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        // Help and the version come this way, too
        Err(error) if !error.use_stderr() || !std::env::args().any(|arg| arg == "--json") => error.exit(),
        Err(error) => return fail(&Error::usage(error.to_string().trim_start_matches("error: ").trim()), true),
    };
    match commands::run(cli.command, &cli.options) {
        Ok(outcome) => {
            outcome.print(cli.options.json);
            ExitCode::SUCCESS
        }
        Err(error) => fail(&error, cli.options.json),
    }
}

fn fail(error: &Error, json: bool) -> ExitCode {
    if json {
        let mut details = json!({ "code": error.code, "message": error.message });
        if let Some(status) = error.status {
            details["status"] = status.into();
        }
        eprintln!("{}", output::to_json(&json!({ "error": details })));
    } else {
        eprintln!("Error: {}", output::safe(&error.message));
    }
    ExitCode::from(error.exit_code)
}
