use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};

struct Mac;
impl Desktop for Mac {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(None)
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        1_000
    }
}

const SITE: &str = "https://phone.example";

fn store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap()
}
fn call(store: &Store, v: Value) -> Result<Value> {
    handle(store, serde_json::from_value::<Request>(v).unwrap(), &Mac)
}
fn target(name: &str) -> Value {
    json!({"kind": "button", "name": name, "signs": {"id": "bill"}, "near": "Bills", "at": 0, "of": 1, "frame": null, "path": ""})
}
fn recording(more: Value) -> Value {
    let mut out = json!({"id": null, "rev": null, "name": " Bill ", "sites": [format!("{SITE}/bills?x=1")], "folder": "Bills/Phone", "schedule": null, "steps": [
        {"do": "open", "url": format!("{SITE}/bills")},
        {"do": "fill"},
        {"do": "click", "target": target("Show the marmalade bill")},
        {"do": "wait", "title": "Bill"},
        {"do": "download", "file": "bill.pdf", "name": "Bill {last_month|yyyy-MM|en}"},
    ]});
    for (k, v) in more.as_object().unwrap() {
        out[k] = v.clone();
    }
    out
}
fn save(store: &Store, more: Value) -> Result<Value> {
    call(store, json!({"op": "replay_save", "recording": recording(more)}))
}
fn list(store: &Store) -> Vec<Value> {
    call(store, json!({"op": "replay_list", "offset": 0})).unwrap()["recordings"].as_array().unwrap().clone()
}
fn run(n: u32, of: &Value, more: Value) -> Value {
    let mut out = json!({"id": format!("{n:032x}"), "recording": of, "started": n, "ended": null, "turn": null, "result": "running", "step": 0, "reason": null, "detail": "", "files": [], "shot": null});
    for (k, v) in more.as_object().unwrap() {
        out[k] = v.clone();
    }
    json!({"op": "replay_run", "run": out})
}

#[test]
fn a_recording_is_kept_changed_and_removed() {
    let dir = tempfile::tempdir().unwrap();
    let first = store(&dir);
    let made = save(&first, json!({})).unwrap();
    assert_eq!((&made["name"], &made["rev"], &made["sites"], &made["last"]), (&json!("Bill"), &json!(1), &json!([SITE]), &json!(1_000)));
    drop(first);

    let store = store(&dir);
    let mut kept = made.clone();
    kept["runs"] = json!([]);
    assert_eq!(list(&store), [kept]);
    let again = save(&store, json!({"id": made["id"], "rev": 1, "name": "Phone"})).unwrap();
    assert_eq!((&again["name"], &again["rev"]), (&json!("Phone"), &json!(2)));
    assert!(matches!(save(&store, json!({"id": made["id"], "rev": 1})), Err(Error::Conflict)));
    call(&store, run(1, &made["id"], json!({}))).unwrap();
    call(&store, json!({"op": "replay_remove", "id": made["id"]})).unwrap();
    assert!(list(&store).is_empty());
    assert!(matches!(call(&store, json!({"op": "replay_shot", "run": format!("{:032x}", 1)})), Err(Error::NotFound)));
}

#[test]
fn nothing_of_a_recording_lies_open_on_the_disk() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    save(&store, json!({})).unwrap();
    let mut seen = 0;
    for file in std::fs::read_dir(dir.path()).unwrap().flatten().filter(|f| f.path().is_file()) {
        let bytes = std::fs::read(file.path()).unwrap();
        seen += bytes.len();
        for word in ["marmalade", "phone.example", "Bills"] {
            assert!(!bytes.windows(word.len()).any(|w| w == word.as_bytes()), "{word} in {:?}", file.path());
        }
    }
    assert!(seen > 1_000);
}

#[test]
fn a_recording_stays_on_its_sites() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    for url in ["https://evil.example/", "http://phone.example/bills", "https://phone.example:444/", "https://phone.example.evil.example/", "file:///etc/passwd", "javascript:alert(1)", "https://me:secret@phone.example/"] {
        assert!(save(&store, json!({"steps": [{"do": "open", "url": url}]})).is_err(), "{url}");
    }
    assert!(save(&store, json!({"sites": []})).is_err());
    // A run has no page before its first step opens one.
    assert!(save(&store, json!({"steps": [{"do": "fill"}]})).is_err());
}

#[test]
fn a_step_that_needs_a_secret_has_no_place_for_one() {
    for step in [
        json!({"do": "fill", "text": "hunter2"}),
        json!({"do": "fill", "password": "hunter2"}),
        json!({"do": "person", "why": "code", "note": "", "text": "1234"}),
        json!({"do": "script", "code": "alert(1)"}),
    ] {
        let request = json!({"op": "replay_save", "recording": recording(json!({"steps": [{"do": "open", "url": SITE}, step]}))});
        assert!(serde_json::from_value::<Request>(request).is_err(), "{step}");
    }
}

#[test]
fn nonsense_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let with = |step: Value| json!({"steps": [{"do": "open", "url": SITE}, step]});
    let mut lost = target("x");
    lost["at"] = json!(1);
    for bad in [
        json!({"name": " "}),
        json!({"folder": "../../Library"}),
        json!({"folder": "Bills/../.."}),
        json!({"folder": "Bills//x"}),
        json!({"folder": ".hidden"}),
        json!({"schedule": {"every": "month", "on": 0, "at": "09:00"}}),
        json!({"schedule": {"every": "week", "on": 7, "at": "09:00"}}),
        json!({"schedule": {"every": "day", "on": 0, "at": "24:00"}}),
        json!({"schedule": {"every": "day", "on": 0, "at": "+9:00"}}),
        json!({"steps": []}),
        with(json!({"do": "click", "target": lost})),
        with(json!({"do": "type", "target": target("x"), "text": "x".repeat(10_001)})),
        with(json!({"do": "download", "file": "", "name": "../x"})),
        with(json!({"do": "download", "file": "", "name": ".zshrc"})),
    ] {
        assert!(matches!(save(&store, bad.clone()), Err(Error::Invalid(_))), "{bad}");
    }
    assert!(list(&store).is_empty());
    save(&store, json!({"folder": "/Bills {last_month|LLLL yyyy|en}/", "schedule": {"every": "month", "on": 31, "at": "09:00"}})).unwrap();
}

#[test]
fn a_turn_of_the_schedule_comes_once() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let daily = json!({"every": "day", "on": 0, "at": "09:00"});
    let made = save(&store, json!({"schedule": daily})).unwrap();
    let turned = |last: i64| call(&store, json!({"op": "replay_turned", "id": made["id"], "last": last})).unwrap();
    turned(5_000);
    turned(4_000);
    assert_eq!(list(&store)[0]["last"], json!(5_000));
    // Another name leaves the turns alone, and another time begins anew.
    let named = save(&store, json!({"id": made["id"], "rev": 1, "name": "Other", "schedule": daily})).unwrap();
    assert_eq!(named["last"], json!(5_000));
    let moved = save(&store, json!({"id": made["id"], "rev": 2, "schedule": {"every": "day", "on": 0, "at": "10:00"}})).unwrap();
    assert_eq!(moved["last"], json!(1_000));
}

#[test]
fn runs_are_kept_up_to_a_number_and_one_picture() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let id = save(&store, json!({})).unwrap()["id"].clone();
    let shot = "data:image/webp;base64,AAAA";
    for n in 1..=25 {
        call(&store, run(n, &id, json!({}))).unwrap();
        call(&store, run(n, &id, json!({"result": "failed", "ended": n + 1, "step": 2, "reason": "not_found", "shot": if n % 2 == 0 { json!(shot) } else { Value::Null }}))).unwrap();
    }
    let runs = list(&store)[0]["runs"].as_array().unwrap().clone();
    assert_eq!((runs.len(), &runs[0]["started"], &runs[19]["started"]), (20, &json!(25), &json!(6)));
    assert_eq!(runs.iter().filter(|r| r["shot"] == json!(true)).map(|r| &r["started"]).collect::<Vec<_>>(), [&json!(24)]);
    assert_eq!(call(&store, json!({"op": "replay_shot", "run": runs[1]["id"]})).unwrap()["shot"], json!(shot));
    assert!(call(&store, run(30, &id, json!({"shot": "https://evil.example/x.png"}))).is_err());
    assert!(matches!(call(&store, run(30, &json!("nobody"), json!({}))), Err(Error::NotFound)));
}

#[test]
fn a_run_that_the_browser_did_not_finish_is_broken_off() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let id = save(&store, json!({})).unwrap()["id"].clone();
    for n in 1..=3 {
        call(&store, run(n, &id, if n == 1 { json!({"result": "done", "ended": 9}) } else { json!({}) })).unwrap();
    }
    call(&store, json!({"op": "replay_broken", "but": format!("{:032x}", 3)})).unwrap();
    let results: Vec<Value> = list(&store)[0]["runs"].as_array().unwrap().iter().map(|r| r["result"].clone()).collect();
    assert_eq!(results, ["running", "broken", "done"]);
}
