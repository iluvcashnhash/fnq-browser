//! All exchanged rows of one side at one moment.

use std::collections::{BTreeMap, BTreeSet};

use fnq_core::rows::{Row, Table};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

pub type Fields = Map<String, Value>;
pub type Key = (Table, String);

#[derive(Debug, Clone, Default, PartialEq)]
pub struct State(pub BTreeMap<Key, Fields>);

impl State {
    pub fn new(rows: impl IntoIterator<Item = Row>) -> Self {
        State(rows.into_iter().map(|r| ((r.table, r.id), r.plain)).collect())
    }

    pub fn rows(&self) -> Vec<Row> {
        self.0.iter().map(|(key, plain)| row(key, plain)).collect()
    }

    /// The same number on both sides means the same rows.
    pub fn sum(&self) -> String {
        let mut text = String::new();
        for ((table, id), plain) in &self.0 {
            write(&serde_json::json!([table, id]), &mut text);
            for (name, value) in plain.iter().collect::<BTreeMap<_, _>>() {
                write(&Value::String(name.clone()), &mut text);
                write(value, &mut text);
            }
            text.push('\n');
        }
        hash(text.as_bytes())
    }

    /// What has to be put and what has to be removed to get from this state to another.
    pub fn way_to(&self, other: &State) -> (Vec<Row>, Vec<Key>) {
        let put = other.0.iter().filter(|(key, plain)| self.0.get(*key) != Some(*plain)).map(|(key, plain)| row(key, plain)).collect();
        let gone = self.0.keys().filter(|key| !other.0.contains_key(*key)).cloned().collect();
        (put, gone)
    }

    pub fn go(&mut self, put: Vec<Row>, gone: &[Key]) {
        for key in gone {
            self.0.remove(key);
        }
        self.0.extend(put.into_iter().map(|r| ((r.table, r.id), r.plain)));
    }

    pub fn without(mut self, held: &BTreeSet<Key>) -> Self {
        self.0.retain(|key, _| !held.contains(key));
        self
    }
}

pub fn row(key: &Key, plain: &Fields) -> Row {
    Row { table: key.0, id: key.1.clone(), plain: plain.clone() }
}

/// JSON with its names in order, whatever the library does.
fn write(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            out.push('{');
            for (name, value) in map.iter().collect::<BTreeMap<_, _>>() {
                write(&Value::String(name.clone()), out);
                write(value, out);
            }
            out.push('}');
        }
        Value::Array(list) => {
            out.push('[');
            list.iter().for_each(|v| write(v, out));
            out.push(']');
        }
        plain => {
            out.push_str(&plain.to_string());
            out.push(',');
        }
    }
}

/// 128 bits in hex, like every id of fnq.
pub fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().take(16).map(|b| format!("{b:02x}")).collect()
}
