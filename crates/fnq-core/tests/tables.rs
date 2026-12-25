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
        1_800_000_000_000
    }
}

fn store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap()
}
fn call(store: &Store, v: Value) -> Result<Value> {
    handle(store, serde_json::from_value::<Request>(v).map_err(|_| Error::Invalid("request"))?, &Mac)
}
fn setup(site: &str) -> Value {
    json!({"site": site, "path": "/flats/*", "name": "Price per m² ↑", "spec": {
        "token": {"kind": "cards", "size": 1, "tag": "DIV", "sign": "div.list", "shape": ["DIV", "DIV>A"], "width": 1},
        "view": "page", "dock": "bottom", "group": null,
        "columns": [{"key": "div>span.price", "loose": "DIV>SPAN", "name": "Price", "hidden": false}, {"key": "own:Per m²", "name": "Per m²", "hidden": false, "formula": "Price ÷ Area"}, {"key": "own:Both", "name": "Both", "hidden": true, "join": ["a", "b"]}],
        "sort": [{"key": "own:Per m²", "down": false}],
        "filters": [{"key": "div>span.price", "from": 5.5}, {"key": "own:Both", "values": ["x"]}],
        "totals": [{"key": "div>span.price", "how": "avg"}]}})
}
fn list(store: &Store, site: Value) -> Vec<Value> {
    call(store, json!({"op": "table_list", "site": site, "offset": 0})).unwrap()["setups"].as_array().unwrap().clone()
}

#[test]
fn a_setup_comes_back_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let first = store(&dir);
    let saved = call(&first, json!({"op": "table_save", "setup": setup("flats.example")})).unwrap();
    drop(first);
    let store = store(&dir);
    let all = list(&store, json!("flats.example"));
    assert_eq!(all, [saved.clone()]);
    assert_eq!(all[0]["spec"], setup("flats.example")["spec"]);
    assert_eq!(list(&store, json!("other.example")), Vec::<Value>::new());

    // The same one again takes its place.
    let mut again = setup("flats.example");
    again["id"] = saved["id"].clone();
    again["name"] = json!("Area ↓");
    call(&store, json!({"op": "table_save", "setup": again})).unwrap();
    assert_eq!(list(&store, Value::Null).iter().map(|s| s["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Area ↓"]);
}

#[test]
fn one_site_cannot_touch_the_setups_of_another() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let mine = call(&store, json!({"op": "table_save", "setup": setup("mine.example")})).unwrap();
    let mut theirs = setup("theirs.example");
    theirs["id"] = mine["id"].clone();
    let theirs = call(&store, json!({"op": "table_save", "setup": theirs})).unwrap();
    assert_ne!(theirs["id"], mine["id"]);
    call(&store, json!({"op": "table_remove", "site": "theirs.example", "id": mine["id"]})).unwrap();
    assert_eq!(call(&store, json!({"op": "table_sites"})).unwrap(), json!({"sites": [{"site": "mine.example", "count": 1}, {"site": "theirs.example", "count": 1}]}));
    call(&store, json!({"op": "table_remove", "site": "mine.example", "id": null})).unwrap();
    assert_eq!(list(&store, Value::Null).len(), 1);
}

#[test]
fn what_is_no_setup_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let bad = |change: fn(&mut Value)| {
        let mut s = setup("flats.example");
        change(&mut s);
        assert!(call(&store, json!({"op": "table_save", "setup": s})).is_err(), "{s}");
    };
    bad(|s| s["site"] = json!("https://flats.example/"));
    bad(|s| s["site"] = json!(""));
    bad(|s| s["path"] = json!("flats"));
    bad(|s| s["name"] = json!(" "));
    bad(|s| s["spec"]["extra"] = json!(1));
    bad(|s| s["spec"]["view"] = json!("cinema"));
    bad(|s| s["spec"]["columns"][0]["formula"] = json!("x".repeat(3000)));
    bad(|s| s["spec"]["columns"][2]["join"] = json!(["a"]));
    bad(|s| s["spec"]["filters"][1]["values"] = json!(vec!["x"; 501]));
    bad(|s| s["spec"]["token"]["shape"] = json!(vec!["y".repeat(2000); 100]));
    assert!(list(&store, Value::Null).is_empty());
}

#[test]
fn nothing_of_it_can_be_read_in_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    call(&store, json!({"op": "table_save", "setup": setup("flats.example")})).unwrap();
    drop(store);
    for file in std::fs::read_dir(dir.path()).unwrap() {
        let path = file.unwrap().path();
        if path.is_file() {
            let bytes = std::fs::read(&path).unwrap();
            for word in ["flats.example", "Price", "own:"] {
                assert!(!bytes.windows(word.len()).any(|w| w == word.as_bytes()), "{word} in {path:?}");
            }
        }
    }
}
