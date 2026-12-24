use std::io::{IsTerminal, Write};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};

/// What a command has to say.
pub struct Outcome {
    /// What --json prints.
    data: Value,
    /// The fields to show in a table. All of them if empty.
    columns: &'static [&'static str],
    /// Said instead of showing the data.
    message: Option<String>,
}

impl Outcome {
    pub fn new(data: impl Serialize) -> Outcome {
        let data = serde_json::to_value(data).expect("the results of commands have text keys only");
        Outcome { data, columns: &[], message: None }
    }

    pub fn columns(self, columns: &'static [&'static str]) -> Outcome {
        Outcome { columns, ..self }
    }

    pub fn message(self, message: impl Into<String>) -> Outcome {
        Outcome { message: Some(message.into()), ..self }
    }

    pub fn print(&self, json: bool) {
        let text = match &self.message {
            _ if json => to_json(&self.data),
            Some(message) => safe(message),
            None => to_text(&self.data, self.columns),
        };
        // Fails when the reader has seen enough, as in "auth-idp member list | head"
        let _ = writeln!(std::io::stdout(), "{text}");
    }
}

/// Names come from other people, even from other tenants. Control characters in them could rewrite what a terminal
/// shows, and direction marks could turn a text around.
fn is_unsafe(character: char) -> bool {
    (character.is_control() && character != '\n')
        || matches!(character, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

pub fn safe(text: &str) -> String {
    text.chars().map(|character| if is_unsafe(character) { '\u{fffd}' } else { character }).collect()
}

/// JSON with unsafe characters escaped rather than replaced: a program that reads it gets the exact value.
pub fn to_json(data: &Value) -> String {
    let mut text = String::new();
    for character in format!("{data:#}").chars() {
        if is_unsafe(character) {
            text += &format!("\\u{:04x}", character as u32);
        } else {
            text.push(character);
        }
    }
    text
}

/// A list as a table, and one thing as a line for each of its fields.
fn to_text(data: &Value, columns: &[&str]) -> String {
    match data {
        Value::Array(rows) => {
            let Some(first) = rows.first().and_then(Value::as_object) else { return "None".into() };
            let all: Vec<&str> = first.keys().map(String::as_str).collect();
            let columns = if columns.is_empty() { &all } else { columns };
            let header = columns.iter().map(|key| label(key)).collect();
            let rows = rows.iter().map(|row| columns.iter().map(|key| cell(&row[key])).collect());
            align(std::iter::once(header).chain(rows).collect())
        }
        Value::Object(fields) => align(fields.iter().map(|(key, value)| vec![label(key), cell(value)]).collect()),
        other => cell(other),
    }
}

fn cell(value: &Value) -> String {
    match value {
        Value::Null => "-".into(),
        Value::Bool(yes) => if *yes { "yes" } else { "no" }.into(),
        Value::String(text) if text.is_empty() => "-".into(),
        Value::String(text) => safe(text).replace('\n', " "),
        Value::Array(values) if values.is_empty() => "-".into(),
        Value::Array(values) => values.iter().map(cell).collect::<Vec<_>>().join(", "),
        other => safe(&other.to_string()),
    }
}

/// "allowSignUp" reads as "Allow sign up".
fn label(key: &str) -> String {
    let mut words = vec![String::new()];
    for character in key.chars() {
        if character.is_uppercase() {
            words.push(String::new());
        }
        words.last_mut().expect("starts with one").push(character);
    }
    let words: Vec<String> = words
        .iter()
        .enumerate()
        .map(|(index, word)| match word.to_lowercase().as_str() {
            "id" => "ID".into(),
            "url" => "URL".into(),
            "uris" => "URIs".into(),
            "pkce" => "PKCE".into(),
            word if index == 0 => word[..1].to_uppercase() + &word[1..],
            word => word.into(),
        })
        .collect();
    words.join(" ")
}

fn align(rows: Vec<Vec<String>>) -> String {
    let width = |column: usize| rows.iter().map(|row| row[column].chars().count()).max().unwrap_or(0);
    let widths: Vec<usize> = (0..rows[0].len()).map(width).collect();
    let line = |row: &Vec<String>| {
        let cells: Vec<String> = row.iter().zip(&widths).map(|(cell, width)| format!("{cell:width$}")).collect();
        cells.join("  ").trim_end().to_owned()
    };
    rows.iter().map(line).collect::<Vec<_>>().join("\n")
}

/// Asks before something that takes access away or can't be undone. Without a terminal there is nobody to ask: the
/// command stops, and an AI agent has to go back to the person it works for.
pub fn confirm(question: &str) -> Result<()> {
    if !std::io::stdin().is_terminal() || !std::io::stderr().is_terminal() {
        return Err(Error::confirmation_needed(format!(
            "{question}\nNothing was changed. This needs a person's agreement. With it, run the same command again with --yes."
        )));
    }
    eprint!("{} [y/N] ", safe(question));
    let mut answer = String::new();
    // Without an answer it stays empty, which means no
    let _ = std::io::stdin().read_line(&mut answer);
    match answer.trim().to_lowercase().as_str() {
        "y" | "yes" => Ok(()),
        _ => Err(Error::new("cancelled", "Nothing was changed.")),
    }
}
