use std::cell::Cell;
use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::flash::{Draft, NewFlash, Seen, leave_draft};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};

const DAY: i64 = 86_400_000;

struct Env {
    dir: tempfile::TempDir,
    store: Store,
    now: Cell<i64>,
}

impl Desktop for Env {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(Some(self.dir.path().into()))
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        self.now.get()
    }
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("t.fnq"), [7; 32].into()).unwrap();
        Env { dir, store, now: Cell::new(10 * DAY) }
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), self)
    }
    fn add(&self, cards: Value, seen: Value) -> Value {
        self.call(json!({"op": "flash_add", "board": null, "cards": cards, "seen": seen, "draft": true})).unwrap()
    }
    fn today(&self, more: usize) -> Value {
        let from = self.now.get() / DAY * DAY;
        self.call(json!({"op": "flash_due", "from": from, "until": from + DAY - 1, "more": more})).unwrap()
    }
}

#[test]
fn a_flashcard_is_asked_answered_and_taken_back() {
    let env = Env::new();
    let card = env.call(json!({"op": "card_create", "folder": null, "title": "Wald", "body": "", "x": 0, "y": 0})).unwrap();
    env.add(json!([{"card": card["id"], "front": " Who? ", "back": "Abraham"}, {"card": null, "front": "Two", "back": "2"}]), json!([{"card": card["id"], "rev": 1}]));
    assert_eq!(env.call(json!({"op": "flash_seen"})).unwrap()[card["id"].as_str().unwrap()], 1);
    let due = env.today(0);
    assert_eq!((due["count"].as_u64(), due["flashes"][0]["front"].as_str(), &due["flashes"][0]["at"]["title"]), (Some(2), Some("Who?"), &json!("Wald")));
    assert_eq!(due["flashes"][0]["next"], json!([0, 1, 2, 8]));

    let id = due["flashes"][0]["id"].clone();
    let known = env.call(json!({"op": "flash_grade", "id": id, "grade": 3})).unwrap();
    assert_eq!(known["due"], env.now.get() + 2 * DAY);
    assert_eq!(env.today(0)["count"], 1);
    // A wrong press is put right with the card as it was.
    let mut before = due["flashes"][0].clone();
    for extra in ["at", "next"] {
        before.as_object_mut().unwrap().remove(extra);
    }
    env.call(json!({"op": "flash_put", "flash": before})).unwrap();
    assert_eq!(env.today(0)["count"], 2);

    // A forgotten one stays for today. Another day it is due by itself.
    env.call(json!({"op": "flash_grade", "id": id, "grade": 1})).unwrap();
    assert_eq!(env.today(0)["count"], 2);
    env.call(json!({"op": "flash_grade", "id": id, "grade": 3})).unwrap();
    env.now.set(env.now.get() + 4 * DAY);
    assert_eq!(env.today(0)["flashes"][0]["id"], id);

    // Without its card on the board it stays, and only the link goes.
    env.call(json!({"op": "card_trash", "id": card["id"]})).unwrap();
    assert_eq!(env.today(0)["flashes"][0]["at"], Value::Null);
    let gone = env.call(json!({"op": "flash_remove", "id": id})).unwrap();
    assert!(matches!(env.call(json!({"op": "flash_grade", "id": id, "grade": 3})), Err(Error::NotFound)));
    env.call(json!({"op": "flash_put", "flash": gone})).unwrap();
    assert_eq!(env.call(json!({"op": "flash_list", "offset": 0})).unwrap()["flashes"].as_array().unwrap().len(), 2);
}

#[test]
fn new_cards_come_twenty_a_day() {
    let env = Env::new();
    env.add((0..50).map(|i| json!({"card": null, "front": format!("Q{i}"), "back": "A"})).collect(), json!([]));
    let due = env.today(0);
    assert_eq!((due["count"].as_u64(), due["waiting"].as_u64(), due["flashes"][0]["front"].as_str()), (Some(20), Some(30), Some("Q0")));
    for f in due["flashes"].as_array().unwrap() {
        env.call(json!({"op": "flash_grade", "id": f["id"], "grade": 4})).unwrap();
    }
    assert_eq!((env.today(0)["count"].as_u64(), env.today(20)["count"].as_u64()), (Some(0), Some(20)));
    env.now.set(env.now.get() + DAY);
    assert_eq!(env.today(0)["count"], 20);
}

#[test]
fn a_draft_waits_until_it_is_taken_or_dropped() {
    let env = Env::new();
    let draft = |front: &str| Draft {
        board: None,
        cards: vec![NewFlash { card: None, front: front.into(), back: "b".into() }, NewFlash { card: None, front: " ".into(), back: "b".into() }],
        seen: vec![Seen { card: "x".into(), rev: 3 }],
    };
    let read = || env.call(json!({"op": "flash_draft", "board": null})).unwrap();
    assert_eq!(read(), Value::Null);
    assert_eq!(leave_draft(&env.store, draft("a")).unwrap(), 1);
    assert_eq!((read()["cards"][0]["front"].as_str(), read()["seen"][0]["rev"].as_u64()), (Some("a"), Some(3)));
    assert_eq!(env.call(json!({"op": "flash_draft", "board": "other"})).unwrap(), Value::Null);
    // One that the owner writes by hand has nothing to do with it.
    env.call(json!({"op": "flash_add", "board": null, "cards": [{"card": null, "front": "own", "back": "b"}], "seen": []})).unwrap();
    assert_ne!(read(), Value::Null);
    env.add(json!([]), json!([{"card": "x", "rev": 3}]));
    assert_eq!(read(), Value::Null);
    leave_draft(&env.store, draft("c")).unwrap();
    env.call(json!({"op": "flash_draft_drop", "board": null})).unwrap();
    assert_eq!(read(), Value::Null);
}

#[test]
fn empty_ones_are_refused_and_nothing_lies_open_on_the_disk() {
    let env = Env::new();
    assert!(env.call(json!({"op": "flash_add", "board": null, "cards": [{"card": null, "front": "good", "back": "x"}, {"card": null, "front": "", "back": "x"}], "seen": []})).is_err());
    assert_eq!(env.today(0)["all"], 0);
    env.add(json!([{"card": null, "front": "SECRETQUESTION", "back": "with, a comma"}]), json!([]));
    for name in ["t.fnq", "t.fnq-wal"] {
        let bytes = std::fs::read(env.dir.path().join(name)).unwrap_or_default();
        assert!(!bytes.windows(14).any(|w| w == b"SECRETQUESTION"), "{name}");
    }
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 1);
    let dir = std::fs::read_dir(env.dir.path()).unwrap().flatten().find(|e| e.path().is_dir() && e.file_name().to_string_lossy().contains("export")).unwrap();
    let table = std::fs::read_dir(dir.path()).unwrap().flatten().next().unwrap().path();
    assert_eq!(std::fs::read_to_string(table).unwrap(), "SECRETQUESTION,\"with, a comma\"\n");
}

impl Env {
    fn sets(&self) -> Vec<Value> {
        let from = self.now.get() / DAY * DAY;
        self.call(json!({"op": "flash_sets", "from": from, "until": from + DAY - 1, "main": "Shared"})).unwrap()["sets"].as_array().unwrap().clone()
    }
    fn fill(&self, set: &str, count: usize) -> String {
        let cards: Vec<Value> = (0..count).map(|i| json!({"card": null, "front": format!("{set}{i}"), "back": "A"})).collect();
        self.call(json!({"op": "flash_add", "board": null, "cards": cards, "seen": [], "set": {"name": set}})).unwrap()["set"].as_str().unwrap().into()
    }
    fn asked(&self, sets: Value, mix: Value) -> Vec<String> {
        let from = self.now.get() / DAY * DAY;
        let due = self.call(json!({"op": "flash_due", "from": from, "until": from + DAY - 1, "sets": sets, "mix": mix})).unwrap();
        due["flashes"].as_array().unwrap().iter().map(|f| f["front"].as_str().unwrap().into()).collect()
    }
}

fn brief(sets: &[Value]) -> Vec<(&str, u64, u64)> {
    sets.iter().map(|s| (s["name"].as_str().unwrap(), s["count"].as_u64().unwrap(), s["today"].as_u64().unwrap())).collect()
}

#[test]
fn cards_from_before_there_were_sets_go_to_the_set_of_their_board() {
    let env = Env::new();
    let board = env.call(json!({"op": "board_create", "name": "Economy"})).unwrap();
    let card = |folder: &Value| env.call(json!({"op": "card_create", "folder": folder, "title": "x", "body": "", "x": 0, "y": 0})).unwrap()["id"].clone();
    let (there, shared) = (card(&board["id"]), card(&Value::Null));
    env.add(json!([{"card": there, "front": "a", "back": "b"}, {"card": shared, "front": "c", "back": "d"}, {"card": there, "front": "e", "back": "f"}, {"card": null, "front": "g", "back": "h"}]), json!([]));
    let sets = env.sets();
    assert_eq!(brief(&sets), [("Economy", 2, 2), ("Shared", 1, 1), ("", 1, 1)]);
    assert_eq!((&sets[0]["board"], &sets[1]["board"], &sets[2]["id"]), (&board["id"], &json!(""), &json!("")));
    // Another name stays, and later cards of the board find the same set.
    env.call(json!({"op": "flash_set_name", "id": sets[0]["id"], "name": "Money"})).unwrap();
    env.add(json!([{"card": there, "front": "i", "back": "j"}]), json!([]));
    assert_eq!(brief(&env.sets()), [("Money", 3, 3), ("Shared", 1, 1), ("", 1, 1)]);
    // The set does not depend on the board.
    env.call(json!({"op": "board_delete", "id": board["id"]})).unwrap();
    assert_eq!(env.sets()[0]["count"], 3);
}

#[test]
fn one_set_some_or_all_are_repeated() {
    let env = Env::new();
    let (a, b) = (env.fill("a", 3), env.fill("b", 3));
    env.fill("c", 3);
    assert_eq!(env.asked(json!([a]), Value::Null), ["a0", "a1", "a2"]);
    let mut some = env.asked(json!([a, b]), json!(5));
    assert_eq!(some, env.asked(json!([a, b]), json!(5)));
    assert!((0..20).any(|seed| env.asked(json!([a, b]), json!(seed)) != some));
    some.sort();
    assert_eq!(some, ["a0", "a1", "a2", "b0", "b1", "b2"]);
    assert_eq!(env.asked(Value::Null, json!(1)).len(), 9);
}

#[test]
fn a_mix_takes_new_cards_from_every_set_and_keeps_its_order() {
    let env = Env::new();
    env.fill("a", 100);
    env.fill("b", 100);
    env.fill("c", 4);
    for seed in 0..10 {
        let asked = env.asked(Value::Null, json!(seed));
        let from = |set: &str| asked.iter().filter(|f| f.starts_with(set)).count();
        assert_eq!((from("a"), from("b"), from("c")), (8, 8, 4), "{seed}");
    }
    let before = env.asked(Value::Null, json!(3));
    let first = env.call(json!({"op": "flash_list", "offset": 0})).unwrap()["flashes"].as_array().unwrap().iter().find(|f| f["front"] == before[0].as_str()).unwrap()["id"].clone();
    env.call(json!({"op": "flash_grade", "id": first, "grade": 4})).unwrap();
    assert_eq!(env.asked(Value::Null, json!(3)), before[1..]);
}

#[test]
fn a_set_is_named_moved_to_removed_and_brought_back() {
    let env = Env::new();
    let (a, b) = (env.fill("Physics", 2), env.fill("Money", 1));
    assert_eq!(env.fill(" physics ", 1), a); // the same name is the same set
    assert!(env.call(json!({"op": "flash_set_name", "id": b, "name": "PHYSICS"})).is_err());
    let ids: Vec<Value> = env.call(json!({"op": "flash_list", "offset": 0})).unwrap()["flashes"].as_array().unwrap().iter().filter(|f| f["set"] == a.as_str()).take(2).map(|f| f["id"].clone()).collect();
    env.call(json!({"op": "flash_move", "ids": ids, "set": {"id": b}})).unwrap();
    assert_eq!(brief(&env.sets()), [("Physics", 1, 1), ("Money", 3, 3)]);
    assert!(matches!(env.call(json!({"op": "flash_move", "ids": ids, "set": {"id": "nothing"}})), Err(Error::NotFound)));

    env.call(json!({"op": "flash_set_remove", "id": b})).unwrap();
    assert_eq!((brief(&env.sets()), env.today(0)["all"].as_u64()), (vec![("Physics", 1, 1)], Some(1)));
    env.call(json!({"op": "flash_set_restore", "id": b})).unwrap();
    assert_eq!(env.sets().len(), 2);
    // A day later it is gone for good, and a card of it that is put back has no set.
    let card = env.call(json!({"op": "flash_remove", "id": ids[0]})).unwrap();
    env.call(json!({"op": "flash_set_remove", "id": b})).unwrap();
    env.now.set(env.now.get() + 2 * DAY);
    env.sets();
    assert!(env.call(json!({"op": "flash_set_restore", "id": b})).is_err());
    assert!(env.call(json!({"op": "flash_grade", "id": ids[1], "grade": 3})).is_err());
    env.call(json!({"op": "flash_put", "flash": card})).unwrap();
    assert_eq!(brief(&env.sets()), [("Physics", 1, 1), ("", 1, 1)]);
}

#[test]
fn every_set_is_exported_on_its_own() {
    let env = Env::new();
    env.fill("Physics", 1);
    env.fill("Money", 1);
    assert_eq!(env.call(json!({"op": "export"})).unwrap()["count"], 2);
    let dir = std::fs::read_dir(env.dir.path()).unwrap().flatten().find(|e| e.path().is_dir() && e.file_name().to_string_lossy().contains("export")).unwrap();
    let mut names: Vec<String> = std::fs::read_dir(dir.path()).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
    names.sort();
    assert_eq!(names, ["flashcards Money 2.csv", "flashcards Physics 1.csv"]);
}

#[test]
fn learning_has_levels_of_its_own_and_leaves_the_schedule_alone() {
    let env = Env::new();
    let set = env.fill("Physics", 2);
    let id = env.today(0)["flashes"][0]["id"].clone();
    let known = env.call(json!({"op": "flash_learn", "id": id, "level": 3})).unwrap();
    assert_eq!((&known["level"], &known["reps"], &known["first"]), (&json!(3), &json!(0), &Value::Null));
    assert!(env.call(json!({"op": "flash_learn", "id": id, "level": 4})).is_err());
    assert_eq!(env.call(json!({"op": "flash_star", "id": id, "on": true})).unwrap()["star"], true);
    env.call(json!({"op": "flash_set_exam", "id": set, "day": "2027-01-15"})).unwrap();
    assert!(env.call(json!({"op": "flash_set_exam", "id": set, "day": "tomorrow"})).is_err());
    let sets = env.sets();
    assert_eq!((&sets[0]["learned"], &sets[0]["exam"], &sets[0]["today"]), (&json!(1), &json!("2027-01-15"), &json!(2)));
    env.call(json!({"op": "flash_unlearn", "ids": [id]})).unwrap();
    env.call(json!({"op": "flash_set_exam", "id": set, "day": null})).unwrap();
    assert_eq!((&env.sets()[0]["learned"], &env.sets()[0]["exam"]), (&json!(0), &Value::Null));
}

#[test]
fn a_card_forgotten_just_before_midnight_comes_again_in_the_same_sitting() {
    let env = Env::new();
    env.add(json!([{"front": "a", "back": "b", "card": null}]), json!([]));
    env.now.set(11 * DAY - 5 * 60_000);
    let id = env.today(0)["flashes"][0]["id"].clone();
    env.call(json!({"op": "flash_grade", "id": id, "grade": 1})).unwrap();
    assert_eq!(env.today(0)["count"], 1);
    env.call(json!({"op": "flash_grade", "id": id, "grade": 4})).unwrap();
    assert_eq!(env.today(0)["count"], 0, "and once it is known, it waits for its day");
}
