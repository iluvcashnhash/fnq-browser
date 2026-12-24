//! Translation of a piece of text with the languages of macOS. A small program of its own does it, because Apple
//! offers it only to Swift. The text goes to that program and nowhere else, and is not kept.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::channel;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{Failure, Output, reply, storage};

/// As much as a long article. The answer may be longer than the text.
const LONGEST: usize = 40_000;
const MOST: u64 = 1024 * 1024;
const TIME: Duration = Duration::from_secs(60);
/// The person reads a question of macOS and waits for a download.
const PATIENCE: Duration = Duration::from_secs(20 * 60);

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    TranslateText { text: String, to: String, other: String },
    /// Lets macOS offer the download of what is missing, and translates afterwards.
    TranslatePrepare { text: String, to: String, other: String },
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
enum State {
    Done,
    Missing,
    Unsupported,
    Unknown,
    Old,
    Failed,
}

#[derive(Deserialize, Serialize, Debug)]
struct Answer {
    state: State,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

pub fn handle(out: &Output, id: u64, request: Value) {
    let out = Arc::clone(out);
    std::thread::spawn(move || {
        let _ = reply(&out, id, answer(request));
    });
}

fn failure(code: &'static str) -> Failure {
    Failure { code, message: code.into() }
}

fn answer(request: Value) -> Result<Value, Failure> {
    let request = serde_json::from_value(request).map_err(|e| Failure { code: "invalid", message: e.to_string() })?;
    let (mode, time, text, to, other) = match request {
        Request::TranslateText { text, to, other } => ("text", TIME, text, to, other),
        Request::TranslatePrepare { text, to, other } => ("prepare", PATIENCE, text, to, other),
    };
    if text.chars().count() > LONGEST {
        return Err(failure("translate_long"));
    }
    let answer = ask(mode, time, &json!({ "text": text, "to": to, "other": other }))?;
    match answer.state {
        State::Old => Err(failure("translate_old")),
        State::Unknown => Err(failure("translate_unknown")),
        State::Failed => Err(failure("translate_failed")),
        _ => serde_json::to_value(answer).map_err(|_| failure("translate_failed")),
    }
}

fn ask(mode: &str, time: Duration, question: &Value) -> Result<Answer, Failure> {
    let program = program().map_err(storage)?;
    let mut child = Command::new(program)
        .arg(mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failure("translate_failed"))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else { return Err(failure("translate_failed")) };
    let question = question.to_string();
    std::thread::spawn(move || stdin.write_all(question.as_bytes()));
    let (tell, told) = channel();
    std::thread::spawn(move || {
        let mut answer = Vec::new();
        let read = stdout.take(MOST).read_to_end(&mut answer);
        let _ = tell.send(read.map(|_| answer));
    });
    let answer = told.recv_timeout(time);
    let _ = child.kill();
    let _ = child.wait();
    match answer {
        Ok(Ok(bytes)) => serde_json::from_slice(&bytes).map_err(|_| failure("translate_failed")),
        _ => Err(failure("translate_failed")),
    }
}

#[cfg(not(feature = "insecure-test-key"))]
fn program() -> std::io::Result<PathBuf> {
    crate::install::translate_path()
}

/// Tests bring their own translator. The languages of this Mac are not touched.
#[cfg(feature = "insecure-test-key")]
fn program() -> std::io::Result<PathBuf> {
    Ok(crate::data_dir()?.join("translate-helper"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_that_is_too_long_starts_nothing() {
        let request = json!({ "op": "translate_text", "text": "я".repeat(LONGEST + 1), "to": "en", "other": "ru" });
        assert_eq!(answer(request).unwrap_err().code, "translate_long");
    }

    #[test]
    fn requests_have_exactly_the_known_fields() {
        let request = json!({ "op": "translate_text", "text": "a", "to": "en", "other": "ru", "path": "/" });
        assert_eq!(answer(request).unwrap_err().code, "invalid");
    }
}
