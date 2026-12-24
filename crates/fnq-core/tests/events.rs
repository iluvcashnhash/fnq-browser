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
        7
    }
}

fn store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap()
}
fn call(store: &Store, v: Value) -> Result<Value> {
    handle(store, serde_json::from_value::<Request>(v).unwrap(), &Mac)
}
fn event(more: Value) -> Value {
    let mut out = json!({"title": "Exam", "all_day": false, "start": "2026-12-23T18:00", "end": "2026-12-23T19:30", "place": "", "note": "", "repeat": null, "remind": 10, "skip": []});
    for (k, v) in more.as_object().unwrap() {
        out[k] = v.clone();
    }
    out
}
fn save(store: &Store, events: Value) -> Result<Value> {
    call(store, json!({"op": "event_change", "save": events, "remove": []}))
}
fn list(store: &Store) -> Vec<Value> {
    call(store, json!({"op": "event_list", "offset": 0})).unwrap()["events"].as_array().unwrap().clone()
}

#[test]
fn an_event_is_kept_changed_and_removed() {
    let dir = tempfile::tempdir().unwrap();
    let first = store(&dir);
    let made = save(&first, json!([event(json!({"title": "  Exam ", "repeat": {"every": "week", "until": "2027-02-01"}, "skip": ["2026-12-30", "2026-12-30"]}))])).unwrap()["saved"][0].clone();
    assert_eq!((&made["title"], &made["rev"], &made["created"], &made["skip"]), (&json!("Exam"), &json!(1), &json!(7), &json!(["2026-12-30"])));
    drop(first);

    let store = store(&dir);
    assert_eq!(list(&store), [made.clone()]);
    let id = &made["id"];
    let again = save(&store, json!([event(json!({"id": id, "rev": 1, "all_day": true, "start": "2028-02-29", "end": "2028-03-01"}))])).unwrap();
    assert_eq!((&again["saved"][0]["rev"], &again["saved"][0]["repeat"]), (&json!(2), &Value::Null));
    call(&store, json!({"op": "event_change", "save": [], "remove": [{"id": id, "rev": 2}]})).unwrap();
    assert!(list(&store).is_empty());
}

#[test]
fn an_old_version_changes_nothing_at_all() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let made = save(&store, json!([event(json!({}))])).unwrap()["saved"][0].clone();
    let id = &made["id"];
    save(&store, json!([event(json!({"id": id, "rev": 1, "title": "Moved"}))])).unwrap();
    let both = json!([event(json!({"title": "Second half"})), event(json!({"id": id, "rev": 1}))]);
    assert!(matches!(save(&store, both), Err(Error::Conflict)));
    assert!(matches!(call(&store, json!({"op": "event_change", "save": [event(json!({}))], "remove": [{"id": id, "rev": 1}]})), Err(Error::Conflict)));
    assert_eq!(list(&store).iter().map(|e| e["title"].clone()).collect::<Vec<_>>(), ["Moved"]);
    assert!(matches!(save(&store, json!([event(json!({"id": "nobody", "rev": 1}))])), Err(Error::NotFound)));
}

#[test]
fn nonsense_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    for bad in [
        json!({"title": "  "}),
        json!({"start": "2026-02-30T10:00"}),
        json!({"end": "2026-12-23T24:00"}),
        json!({"end": "2026-12-23T17:59"}),
        json!({"all_day": true}),
        json!({"all_day": true, "start": "2027-02-29", "end": "2027-03-01"}),
        json!({"start": "2026-12-23T+1:00"}),
        json!({"start": "२०२६-12"}),
        json!({"repeat": {"every": "day", "until": "2026-12-22"}}),
        json!({"skip": ["soon"]}),
        json!({"remind": 40_321}),
        json!({"note": "x".repeat(20_001)}),
    ] {
        assert!(matches!(save(&store, json!([event(bad.clone())])), Err(Error::Invalid(_))), "{bad}");
    }
    assert!(list(&store).is_empty());
}
