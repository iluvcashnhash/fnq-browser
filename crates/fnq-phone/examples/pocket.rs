//! A made-up phone for the browser tests, with its data in a folder. Every line of the standard input is a request:
//! `{"pair": code}`, `{"exchange": true}`, or anything that `Core::ask` takes. Every answer is one line too.

use std::io::{BufRead, Write, stdin, stdout};

use fnq_phone::{Core, Exchanged, Failure, new_key};
use serde_json::{Value, json};

fn told(done: Result<Exchanged, Failure>) -> String {
    match done {
        Ok(e) => json!({ "ok": { "name": e.name, "added": e.added, "changed": e.changed, "removed": e.removed } }),
        Err(Failure::Failed { code, .. }) => json!({ "error": { "code": code } }),
    }
    .to_string()
}

fn main() {
    let dir = std::env::args().nth(1).expect("a folder for made-up data");
    let core = Core::open(dir, new_key()).expect("the data opens");
    for line in stdin().lock().lines() {
        let line = line.unwrap();
        let request: Value = serde_json::from_str(&line).expect("a request in a line");
        let answer = if let Some(code) = request["pair"].as_str() {
            told(core.pair(code.into(), "Pocket".into()))
        } else if request["exchange"] == true {
            told(core.computers().and_then(|all| core.exchange(all.first().map(|c| c.id.clone()).unwrap_or_default())))
        } else {
            core.ask(line)
        };
        let mut out = stdout().lock();
        writeln!(out, "{answer}").unwrap();
        out.flush().unwrap();
    }
}
