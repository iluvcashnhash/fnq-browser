use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::{Record, Store};
use fnq_core::Result;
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

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap()
}
fn call(store: &Store, v: Value) -> Result<Value> {
    handle(store, serde_json::from_value::<Request>(v).unwrap(), &Mac)
}
fn keep(store: &Store, days: Value) -> Result<Value> {
    call(store, json!({"op": "stat_keep", "days": days}))
}
fn days(store: &Store) -> Vec<Value> {
    let (mut all, mut at) = (Vec::new(), json!(0));
    while !at.is_null() {
        let page = call(store, json!({"op": "stat_list", "offset": at})).unwrap();
        all.extend(page["days"].as_array().unwrap().clone());
        at = page["next"].clone();
    }
    all
}
fn clear(store: &Store, from: Option<&str>, until: Option<&str>, what: &str) {
    call(store, json!({"op": "stat_clear", "from": from, "until": until, "what": what})).unwrap();
}
fn book(store: &Store, id: &str, title: &str) {
    let book = json!({"type": "book", "id": id, "title": title, "author": "", "lang": "en", "format": "TXT", "paged": false, "file": A, "name": "a.txt", "bytes": 1, "hash": "",
        "pictures": null, "cover": false, "parts": 1, "units": 1, "place": [0, 0], "done": 0.0, "marks": [], "added": 1, "opened": 1});
    store.put(id, &serde_json::from_value::<Record>(book).unwrap()).unwrap();
}

#[test]
fn a_day_that_comes_again_is_not_counted_twice() {
    let dir = tempfile::tempdir().unwrap();
    let first = store(&dir);
    keep(&first, json!([{"day": "2026-12-23", "read": 600, "books": {A: 400}, "goal": 30, "blocked": {"ads": 5}, "screen": 7200, "browser": 3000}, {"day": "2016-02-29", "read": 60}])).unwrap();
    keep(&first, json!([{"day": "2026-12-23", "read": 600, "books": {A: 400}}])).unwrap();
    // The extension was loaded anew and begins from nothing: what was there stays.
    keep(&first, json!([{"day": "2026-12-23", "read": 20, "books": {B: 20}, "blocked": {"ads": 2, "files": 1}, "screen": 60, "browser": 60}])).unwrap();
    drop(first);
    let store = store(&dir);
    let all = days(&store);
    assert_eq!(all.iter().map(|d| d["day"].as_str().unwrap()).collect::<Vec<_>>(), ["2016-02-29", "2026-12-23"], "nothing is too old");
    assert_eq!(all[1], json!({"day": "2026-12-23", "read": 600, "books": {A: 400, B: 20}, "goal": 30, "cards": [0, 0, 0, 0], "learn": [0, 0], "blocked": {"ads": 5, "files": 1}, "screen": 7200, "browser": 3000}));
}

#[test]
fn many_years_fit_and_come_in_order() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    let mut sent = Vec::new();
    for year in 2000..2030 {
        for month in 1..=12 {
            for day in 1..=28 {
                sent.push(json!({"day": format!("{year}-{month:02}-{day:02}"), "read": 3600, "books": {A: 1800, B: 1800}, "blocked": {"ads": 100, "trackers": 5000}}));
            }
        }
    }
    for part in sent.chunks(1000) {
        keep(&store, json!(part)).unwrap();
    }
    let all = days(&store);
    assert_eq!(all.len(), 30 * 12 * 28);
    assert!(all.is_sorted_by_key(|d| d["day"].as_str().unwrap().to_owned()));
}

#[test]
fn nonsense_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    for wrong in [json!({"day": "2026-02-30"}), json!({"day": "2026-12-23", "read": 90_001}), json!({"day": "2026-12-23", "books": {"https://example.com": 5}}),
        json!({"day": "2026-12-23", "blocked": {"example.com": 5}}), json!({"day": "2026-12-23", "goal": 0}), json!({"day": "2026-12-23", "screen": 90_001}), json!({"day": "2026-12-23", "screen": 5, "browser": 6})] {
        assert!(keep(&store, json!([{"day": "2026-12-22", "read": 5}, wrong])).is_err());
    }
    assert!(days(&store).is_empty());
}

#[test]
fn an_answer_counts_once_and_not_when_it_is_taken_back() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    call(&store, json!({"op": "flash_add", "board": null, "cards": [{"front": "a", "back": "b", "card": null}], "seen": [], "draft": false})).unwrap();
    let card = || {
        let mut card = call(&store, json!({"op": "flash_list", "offset": 0})).unwrap()["flashes"][0].clone();
        card.as_object_mut().unwrap().remove("at");
        card
    };
    let new = card();
    let grade = |grade: u8, day: Value| call(&store, json!({"op": "flash_grade", "id": new["id"], "grade": grade, "day": day})).unwrap();
    grade(3, json!("2026-12-23"));
    let once = card();
    grade(1, json!("2026-12-23"));
    assert_eq!(days(&store)[0]["cards"], json!([1, 0, 1, 0]));
    call(&store, json!({"op": "flash_put", "flash": once})).unwrap();
    assert_eq!(days(&store)[0]["cards"], json!([0, 0, 1, 0]));
    // To put back a removed card is not to take an answer back.
    call(&store, json!({"op": "flash_remove", "id": new["id"]})).unwrap();
    call(&store, json!({"op": "flash_put", "flash": once})).unwrap();
    assert_eq!(days(&store)[0]["cards"], json!([0, 0, 1, 0]));
    grade(4, Value::Null);
    assert_eq!(days(&store)[0]["cards"], json!([0, 0, 1, 0]), "an extension from before does not count");
    assert!(call(&store, json!({"op": "flash_grade", "id": new["id"], "grade": 3, "day": "today"})).is_err());
    for right in [true, true, false] {
        call(&store, json!({"op": "stat_learn", "day": "2026-12-24", "right": right})).unwrap();
    }
    assert_eq!(days(&store)[1]["learn"], json!([1, 2]));
}

#[test]
fn a_removed_book_keeps_its_title_until_its_days_are_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let store = store(&dir);
    book(&store, A, "Solaris");
    let names = || call(&store, json!({"op": "stat_books"})).unwrap()["books"].clone();
    keep(&store, json!([{"day": "2026-11-30", "read": 60, "books": {A: 60, B: 5}}, {"day": "2026-12-01", "read": 60, "blocked": {"ads": 1}}, {"day": "2026-12-02", "blocked": {"ads": 1}}])).unwrap();
    assert_eq!(names(), json!({A: "Solaris"}));
    book(&store, A, "Solaris, again");
    assert_eq!(names(), json!({A: "Solaris, again"}));
    store.delete(A).unwrap();
    assert_eq!(names(), json!({A: "Solaris"}));

    clear(&store, None, None, "blocked");
    assert_eq!(days(&store).iter().map(|d| d["read"].clone()).collect::<Vec<_>>(), [60, 60], "only what was blocked has gone, and the day that had nothing else");
    clear(&store, Some("2026-12-01"), Some("2026-12-31"), "all");
    assert_eq!((days(&store).len(), names()), (1, json!({A: "Solaris"})));
    clear(&store, None, Some("2026-11-30"), "all");
    assert_eq!((days(&store).len(), names()), (0, json!({})));
}
