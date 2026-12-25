use std::fs;
use std::path::PathBuf;

use fnq_core::Error;
use fnq_core::memory::store::Memory;
use fnq_core::memory::{Request, Session, handle};
use serde_json::{Value, json};
use tempfile::TempDir;

const KEY: [u8; 32] = [7; 32];
const MINUTE: i64 = 60_000;
const DAY: i64 = 1_440 * MINUTE;

struct Env {
    dir: TempDir,
    memory: Memory,
    session: Session,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let memory = Memory::open(&dir.path().join("memory.fnq"), &KEY).unwrap();
        Env { dir, memory, session: Session::default() }
    }
    fn file(&self) -> PathBuf {
        self.dir.path().join("memory.fnq")
    }
    fn ask(&mut self, now: i64, request: Value) -> Result<Value, Error> {
        let request: Request = serde_json::from_value(request).unwrap_or_else(|e| panic!("{e}"));
        handle(&self.memory, &mut self.session, request, now)
    }
    fn ok(&mut self, now: i64, request: Value) -> Value {
        self.ask(now, request).unwrap()
    }
    fn read(&mut self, now: i64, url: &str, texts: &[String]) -> Value {
        self.ok(now, json!({ "op": "memory_read", "url": url, "title": "Terms", "lang": "en", "blocks": blocks(texts), "seconds": 20, "reach": 90 }))
    }
    fn here(&mut self, now: i64, url: &str, texts: &[String]) -> Value {
        self.ok(now, json!({ "op": "memory_here", "url": url, "blocks": blocks(texts) }))
    }
}

fn blocks(texts: &[String]) -> Value {
    texts.iter().map(|t| json!({ "kind": "text", "text": t })).collect()
}
fn terms() -> Vec<String> {
    (1..=40).map(|n| format!("Paragraph {n} says that the customer keeps every right of section {n} without a limit.")).collect()
}
const URL: &str = "https://shop.example/terms";

#[test]
fn a_page_that_was_read_shows_what_is_new() {
    let mut e = Env::new();
    let old = terms();
    let mut new = old.clone();
    new[4] = new[4].replace("keeps", "loses");
    assert_eq!(e.here(0, URL, &old)["known"], false);
    assert_eq!(e.read(0, URL, &old), json!({ "left": null }));
    let found = e.here(DAY, "https://shop.example/terms?utm_source=mail#top", &new);
    assert_eq!((&found["known"], &found["found"], &found["since"], &found["changes"][0]["at"]), (&json!(true), &json!("changes"), &json!(0), &json!(4)));
    // Written down as read, the same visit still shows it after a reload. The next visit does not.
    e.read(DAY, URL, &new);
    assert_eq!(e.here(DAY + 5 * MINUTE, URL, &new)["changes"][0]["at"], 4);
    e.read(DAY + 20 * MINUTE, URL, &new);
    assert_eq!(e.here(DAY + 45 * MINUTE, URL, &new)["found"], "changes");
    assert_eq!(e.here(2 * DAY, URL, &new)["found"], "nothing");
    let state = e.ok(2 * DAY, json!({ "op": "memory_state", "url": URL }));
    assert_eq!((&state["pages"], &state["page"]["left"], &state["page"]["last"], &state["page"]["reach"]), (&json!(1), &Value::Null, &json!(DAY + 20 * MINUTE), &json!(90)));
}

#[test]
fn a_visit_without_reading_changes_nothing() {
    let mut e = Env::new();
    let old = terms();
    let mut new = old.clone();
    new[4].push_str(" Except on Sundays.");
    e.read(0, URL, &old);
    assert_eq!(e.here(DAY, URL, &new)["found"], "changes");
    assert_eq!(e.here(2 * DAY, URL, &new)["found"], "changes");
}

#[test]
fn private_pages_and_short_ones_are_not_kept() {
    let mut e = Env::new();
    for (url, why) in [("https://online.mybank.example/", "bank"), ("https://mail.example/1", "mail"), ("https://shop.example/account", "account"), ("http://192.168.0.1/", "local")] {
        assert_eq!(e.read(0, url, &terms()), json!({ "left": why }), "{url}");
        assert_eq!(e.ok(0, json!({ "op": "memory_may", "url": url }))["left"], why);
    }
    assert_eq!(e.read(0, URL, &terms()[..2]), json!({ "left": "short" }));
    assert_eq!(e.ok(0, json!({ "op": "memory_state", "url": null }))["pages"], 0);
}

#[test]
fn the_owner_can_allow_a_site_or_shut_it_out() {
    let mut e = Env::new();
    let clinic = "https://city-clinic.example/news";
    let rule = |site: &str, rule: Value| json!({ "op": "memory_rule", "site": site, "rule": rule });
    e.ok(0, rule("city-clinic.example", json!("allow")));
    assert_eq!(e.read(0, clinic, &terms()), json!({ "left": null }));
    e.ok(0, rule("192.168.0.1", json!("allow")));
    assert_eq!(e.read(0, "http://192.168.0.1/", &terms()), json!({ "left": "local" }), "this cannot be allowed");
    e.read(0, "https://help.shop.example/a", &terms());
    e.read(0, "https://othershop.example/a", &terms());
    e.ok(0, rule("www.shop.example", json!("never")));
    let state = e.ok(0, json!({ "op": "memory_state", "url": "https://help.shop.example/a" }));
    assert_eq!((&state["pages"], &state["page"]["left"], &state["page"]["last"]), (&json!(2), &json!("never"), &Value::Null), "what was there is erased too");
    assert_eq!(e.read(DAY, "https://help.shop.example/a", &terms()), json!({ "left": "never" }));
    assert_eq!(e.ok(0, json!({ "op": "memory_rules" }))["rules"].as_array().unwrap().len(), 3);
    e.ok(0, rule("shop.example", Value::Null));
    assert_eq!(e.read(DAY, "https://help.shop.example/a", &terms()), json!({ "left": null }));
}

/// All bytes of the file and its log.
fn bytes(e: &Env) -> Vec<u8> {
    let mut all = fs::read(e.file()).unwrap();
    all.extend(fs::read(e.dir.path().join("memory.fnq-wal")).unwrap_or_default());
    all
}
fn has(all: &[u8], part: &[u8]) -> bool {
    all.windows(part.len()).any(|w| w == part)
}

#[test]
fn erasing_leaves_no_bytes_behind() {
    for op in [json!({ "op": "memory_forget", "url": URL }), json!({ "op": "memory_wipe" }), json!({ "op": "memory_rule", "site": "shop.example", "rule": "never" })] {
        let mut e = Env::new();
        e.read(0, URL, &terms());
        e.read(DAY, URL, &terms());
        let db = rusqlite::Connection::open(e.file()).unwrap();
        let sealed: Vec<u8> = db.query_row("SELECT sealed FROM rows WHERE kind = 'text'", [], |r| r.get(0)).unwrap();
        drop(db);
        let part = &sealed[30..62];
        assert!(has(&bytes(&e), part));
        assert_eq!(e.ok(DAY, op.clone())["clean"], true, "{op}");
        assert!(!has(&bytes(&e), part), "{op}");
        assert_eq!(e.here(2 * DAY, URL, &terms())["known"], false);
    }
}

#[test]
fn the_file_tells_nothing_without_its_key() {
    let mut e = Env::new();
    e.read(0, URL, &terms());
    let all = bytes(&e);
    for word in ["shop.example", "Terms", "customer"] {
        assert!(!has(&all, word.as_bytes()), "{word}");
    }
    assert!(matches!(Memory::open(&e.file(), &[8; 32]), Err(Error::Decrypt)));
    // A row that was put into the place of another one does not open.
    e.read(0, "https://shop.example/other", &terms());
    let db = rusqlite::Connection::open(e.file()).unwrap();
    // Copied first: one statement would change the first row and then read it for the second.
    db.execute_batch(
        "CREATE TEMP TABLE was AS SELECT id, sealed FROM rows WHERE kind = 'text';
         UPDATE rows SET sealed = (SELECT sealed FROM was WHERE was.id <> rows.id) WHERE kind = 'text';",
    )
    .unwrap();
    assert!(matches!(e.ask(DAY, json!({ "op": "memory_here", "url": URL, "blocks": blocks(&terms()) })), Err(Error::Decrypt)));
}

#[test]
fn a_newer_file_is_refused_and_unknown_rows_stay() {
    let mut e = Env::new();
    e.memory.put("sense", "x", &json!({ "from": "later" })).unwrap();
    e.read(0, URL, &terms());
    e.ok(0, json!({ "op": "memory_wipe" }));
    assert_eq!(e.memory.get::<Value>("sense", "x").unwrap().unwrap()["from"], "later");
    let db = rusqlite::Connection::open(e.file()).unwrap();
    db.pragma_update(None, "user_version", 2).unwrap();
    drop(db);
    assert!(matches!(Memory::open(&e.file(), &KEY), Err(Error::Newer)));
}

fn price(number: f64) -> Value {
    json!({ "what": "number", "number": number, "unit": "₽", "text": format!("{number} ₽") })
}
fn add(e: &mut Env, now: i64, url: &str, more: Value) -> Value {
    let mut request = json!({ "op": "memory_watch_add", "url": url, "name": "Ticket", "piece": { "tag": "b" }, "goal": { "when": "change" }, "every": 60, "alone": true, "seen": price(14_200.0) });
    request.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    e.ok(now, request)
}

#[test]
fn a_watch_goes_from_picking_to_news() {
    let mut e = Env::new();
    assert_eq!(e.ok(0, json!({ "op": "memory_watch_due" })), json!({ "due": [], "next": null, "any": false }));
    let id = add(&mut e, 0, "https://fly.example/moscow-rome?utm_medium=x", json!({}))["id"].as_str().unwrap().to_owned();
    let due = e.ok(0, json!({ "op": "memory_watch_due" }));
    assert_eq!((&due["due"], &due["any"]), (&json!([]), &json!(true)));
    let next = due["next"].as_i64().unwrap();
    assert!((54 * MINUTE..=66 * MINUTE).contains(&next));
    let due = e.ok(next, json!({ "op": "memory_watch_due" }));
    assert_eq!((&due["due"][0]["url"], &due["due"][0]["piece"]["tag"]), (&json!("https://fly.example/moscow-rome"), &json!("b")));
    let told = e.ok(next, json!({ "op": "memory_watch_report", "id": id, "seen": price(11_900.0), "trouble": null }));
    assert_eq!((&told["news"]["was"]["number"], &told["news"]["now"]["number"]), (&json!(14_200.0), &json!(11_900.0)));
    let list = e.ok(next, json!({ "op": "memory_watch_list" }));
    assert_eq!(list["watches"][0]["points"].as_array().unwrap().len(), 2);
    assert!(list["watches"][0].get("piece").is_none());
    assert_eq!(e.ok(0, json!({ "op": "memory_watch_at", "url": "https://fly.example/moscow-rome#x" }))["watches"][0]["id"], json!(id));
    assert_eq!(e.ok(0, json!({ "op": "memory_may", "url": "https://fly.example/moscow-rome" }))["watched"], true);
}

#[test]
fn a_watch_can_be_changed_put_to_rest_removed_and_brought_back() {
    let mut e = Env::new();
    let id = add(&mut e, 0, "https://fly.example/a", json!({ "alone": false }))["id"].as_str().unwrap().to_owned();
    assert_eq!(e.ok(0, json!({ "op": "memory_watch_due" }))["next"], Value::Null);
    let edit = |goal: Value, every: u32, paused: bool| json!({ "op": "memory_watch_edit", "id": id, "name": "Rome", "goal": goal, "every": every, "alone": true, "paused": paused });
    let changed = e.ok(5, edit(json!({ "when": "below", "than": 12_000.0 }), 180, false));
    assert!(changed["next"].as_i64().unwrap() > 160 * MINUTE);
    assert_eq!(e.ok(5, edit(json!({ "when": "change" }), 180, true))["next"], Value::Null);
    assert!(e.ask(5, edit(json!({ "when": "change" }), 5, false)).is_err(), "too often");
    assert!(e.ask(5, edit(json!({ "when": "free" }), 60, false)).is_err(), "a number is not chosen");
    e.ok(5, json!({ "op": "memory_watch_remove", "id": id }));
    assert_eq!(e.ok(5, json!({ "op": "memory_watch_list" }))["watches"], json!([]));
    e.ok(5, json!({ "op": "memory_watch_restore", "id": id }));
    assert_eq!(e.ok(5, json!({ "op": "memory_watch_list" }))["watches"][0]["name"], "Rome");
}

#[test]
fn a_watch_is_allowed_on_a_private_page_and_survives_erasing_what_was_read() {
    let mut e = Env::new();
    add(&mut e, 0, "https://online.mybank.example/rates", json!({}));
    e.ok(0, json!({ "op": "memory_wipe" }));
    e.ok(0, json!({ "op": "memory_rule", "site": "mybank.example", "rule": "never" }));
    assert_eq!(e.ok(0, json!({ "op": "memory_watch_list" }))["watches"].as_array().unwrap().len(), 1);
}
