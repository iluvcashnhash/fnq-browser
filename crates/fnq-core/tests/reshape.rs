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
/// What the extension sends is read like in the host: an unknown field is refused there already.
fn call(store: &Store, v: Value) -> std::result::Result<Value, String> {
    let request = serde_json::from_value::<Request>(v).map_err(|e| e.to_string())?;
    handle(store, request, &Mac).map_err(|e| match e {
        Error::Invalid(why) => why.to_owned(),
        e => e.code().to_owned(),
    })
}
fn rule() -> Value {
    json!({
        "site": "news.example.com", "reach": {"kind": "site"}, "change": {"kind": "hide"}, "name": "Читают сейчас", "on": true, "ready": null, "at": "/article/*",
        "print": {
            "many": false, "tag": "aside", "attrs": [["data-testid", "now"], ["role", "complementary"]], "classes": ["side-now"], "starts": ["Aside_root__"],
            "title": {"text": "Читают сейчас", "tag": "h2", "up": 2}, "link": {"start": "/news/", "up": 3},
            "path": [{"tag": "div", "n": 2, "key": "side"}, {"tag": "body", "n": 1, "key": null}], "n": 1, "shape": ["h2", "ul>li"], "hosts": []
        }
    })
}
fn with(at: &str, value: Value) -> Value {
    let mut rule = rule();
    *rule.pointer_mut(at).unwrap_or_else(|| panic!("{at}")) = value;
    rule
}
fn whole(change: Value) -> Value {
    let mut rule = with("/change", change);
    rule["print"] = Value::Null;
    rule
}
fn add(store: &Store, rules: Value) -> std::result::Result<Value, String> {
    call(store, json!({"op": "reshape_add", "rules": rules}))
}
fn list(store: &Store) -> Vec<Value> {
    let (mut all, mut at) = (Vec::new(), json!(0));
    while !at.is_null() {
        let page = call(store, json!({"op": "reshape_list", "offset": at})).unwrap();
        all.extend(page["rules"].as_array().unwrap().clone());
        at = page["next"].clone();
    }
    all
}

#[test]
fn a_rule_is_kept_changed_switched_and_removed() {
    let dir = tempfile::tempdir().unwrap();
    let first = store(&dir);
    let made = add(&first, json!([rule(), whole(json!({"kind": "calm"}))])).unwrap()["rules"].clone();
    assert_eq!((&made[0]["made"], &made[0]["on"], &made[0]["seen"], &made[0]["lost"]), (&json!(7), &json!(true), &Value::Null, &json!(false)));
    for key in ["site", "reach", "change", "name", "print"] {
        assert_eq!(made[0][key], rule()[key], "{key}");
    }
    drop(first);

    let store = store(&dir);
    assert_eq!(list(&store).len(), 2);
    let id = made[0]["id"].clone();
    call(&store, json!({"op": "reshape_turn", "id": id, "on": false})).unwrap();
    call(&store, json!({"op": "reshape_seen", "id": id, "day": "2026-12-24", "lost": false})).unwrap();
    call(&store, json!({"op": "reshape_seen", "id": id, "day": null, "lost": true})).unwrap();
    let one = |store: &Store| list(store).into_iter().find(|r| r["id"] == id).unwrap();
    assert_eq!((&one(&store)["on"], &one(&store)["seen"], &one(&store)["lost"]), (&json!(false), &json!("2026-12-24"), &json!(true)));
    // Pointed at again: it is found by new signs, and is on.
    call(&store, json!({"op": "reshape_change", "id": id, "rule": with("/print/tag", json!("section"))})).unwrap();
    assert_eq!((&one(&store)["print"]["tag"], &one(&store)["lost"], &one(&store)["on"], &one(&store)["made"]), (&json!("section"), &json!(false), &json!(true), &json!(7)));
    call(&store, json!({"op": "reshape_remove", "ids": [id, "gone already"]})).unwrap();
    assert_eq!(list(&store).len(), 1);
    assert_eq!(call(&store, json!({"op": "reshape_turn", "id": id, "on": true})), Err("not_found".into()));
}

#[test]
fn only_known_kinds_of_changes_come_in() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    for change in [
        json!({"kind": "css", "text": "body{background:url(https://evil.example)}"}),
        json!({"kind": "hide", "css": "x"}),
        json!({"kind": "size", "percent": "120%;}"}),
        json!({"kind": "size", "percent": 900}),
        json!({"kind": "size", "percent": 10}),
        json!({"kind": "script"}),
    ] {
        assert!(add(&store, json!([with("/change", change.clone())])).is_err(), "{change}");
    }
    let mut extra = rule();
    extra["selector"] = json!("body");
    assert!(add(&store, json!([extra])).is_err());
    let mut extra = rule();
    extra["print"]["style"] = json!("x");
    assert!(add(&store, json!([extra])).is_err());
    for change in [json!({"kind": "size", "percent": 120}), json!({"kind": "wide"}), json!({"kind": "pin"}), json!({"kind": "dim"})] {
        add(&store, json!([with("/change", change)])).unwrap();
    }
    for change in [json!({"kind": "column", "px": 720}), json!({"kind": "font", "percent": 115}), json!({"kind": "calm"})] {
        assert!(add(&store, json!([with("/change", change.clone())])).is_err(), "a change of the whole site points at nothing: {change}");
        add(&store, json!([whole(change)])).unwrap();
    }
    assert!(add(&store, json!([whole(json!({"kind": "hide"}))])).is_err(), "nothing says what to hide");
    assert_eq!(list(&store).len(), 7);
}

#[test]
fn a_hostile_rule_is_refused_whole() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let long = "x".repeat(5_000);
    for (at, value) in [
        ("/site", json!("*")),
        ("/site", json!("")),
        ("/site", json!("example.com/path")),
        ("/site", json!("user@example.com")),
        ("/site", json!("example.com:80")),
        ("/site", json!("EXAMPLE.com")),
        ("/site", json!("www.example.com")),
        ("/reach", json!({"kind": "like", "path": "https://evil.example/"})),
        ("/reach", json!({"kind": "page", "path": "//evil.example/", "query": {}})),
        ("/reach", json!({"kind": "everywhere"})),
        ("/name", json!(long)),
        ("/name", json!("a\u{202e}b")),
        ("/ready", json!("../../x")),
        ("/at", json!("https://evil.example/")),
        ("/print/tag", json!("div{}")),
        ("/print/tag", json!("*")),
        ("/print/tag", json!("body")),
        ("/print/attrs/0/0", json!("onclick")),
        ("/print/attrs/0/0", json!("style")),
        ("/print/attrs/0/0", json!("src")),
        ("/print/attrs/0/0", json!("a]b")),
        ("/print/attrs/0/1", json!(long)),
        ("/print/attrs/0/1", json!("a\nb")),
        ("/print/classes/0", json!("a b")),
        ("/print/link/start", json!("https://evil.example/")),
        ("/print/link/start", json!("//evil.example/")),
        ("/print/link/start", json!("javascript:alert(1)")),
        ("/print/title/tag", json!("h2,body")),
        ("/print/title/up", json!(200)),
        ("/print/shape/0", json!("a{color:red}")),
        ("/print/path/0/tag", json!("a b")),
    ] {
        // One bad rule keeps the good one next to it out as well.
        assert!(add(&store, json!([rule(), with(at, value.clone())])).is_err(), "{at} {value}");
    }
    let many = |n| (0..n).map(|_| json!(["data-a", "b"])).collect::<Vec<_>>();
    assert!(add(&store, json!([with("/print/attrs", json!(many(50)))])).is_err());
    assert!(add(&store, json!(vec![rule(); 201])).is_err(), "too many for one site");
    assert!(list(&store).is_empty());
}

#[test]
fn unusual_but_honest_rules_are_taken() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    for (at, value) in [
        ("/site", json!("127.0.0.1")),
        ("/site", json!("localhost")),
        ("/site", json!("xn--80aesfpebagmfblc0a.xn--p1ai")),
        ("/site", json!("www.com")),
        ("/reach", json!({"kind": "like", "path": "/article/*"})),
        ("/reach", json!({"kind": "page", "path": "/watch", "query": {"v": "a b&c"}})),
        ("/print/tag", json!("ytd-rich-shelf-renderer")),
        ("/print/attrs", json!([["is-shorts", ""], ["aria-label", "Кто читает"]])),
        ("/print/classes/0", json!("md:w-1/2")),
        ("/print/title", Value::Null),
        ("/print/link", Value::Null),
        ("/print/hosts", json!([{"tag": "news-app", "n": 1, "key": null}])),
    ] {
        add(&store, json!([with(at, value.clone())])).unwrap_or_else(|e| panic!("{at} {value}: {e}"));
    }
}
