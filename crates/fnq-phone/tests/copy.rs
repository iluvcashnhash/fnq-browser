//! Taking data from a backup. Whatever is wrong with it, nothing half done may stay behind.

mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{Computer, KEY, code_of, made, open, text};
use fnq_core::backup::{self, Order};
use fnq_core::books::{Facts, Import, Original};
use fnq_core::files::Writer;
use fnq_core::vault::{new_recovery, recovery_public};
use fnq_phone::{Taken, copies, take_copy};
use serde_json::{Value, json};
use tempfile::TempDir;

const MADE: i64 = 1_766_000_000_000;

/// A folder with one backup of a made-up computer, as fnq lays it down.
struct There {
    dir: TempDir,
    code: String,
    name: String,
    parts: Vec<String>,
}

impl There {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for name in ["computer", "work", "backups"] {
            fs::create_dir(dir.path().join(name)).unwrap();
        }
        let computer = Computer::new(&dir.path().join("computer"));
        let store = &computer.store;
        let folder = computer.ask(json!({"op": "folder_create", "name": "Диплом", "parent": null}));
        for size in [700_000, 1_000] {
            let mut file = Writer::new(store).unwrap();
            file.push(&vec![9; size]).unwrap();
            let file = file.finish().unwrap();
            computer.ask(json!({"op": "card_create", "folder": folder["id"], "title": "Рисунок", "body": "", "x": 0.0, "y": 0.0, "art": {"kind": "media", "file": file, "name": "a.png", "mime": "image/png", "bytes": size}}));
        }
        let mut original = Writer::new(store).unwrap();
        original.push(b"the book").unwrap();
        let original = Original { name: "a.epub".into(), bytes: 8, file: original.finish().unwrap(), hash: "h".into() };
        let mut import = Import::new(store).unwrap();
        import.part(&json!([["p", {"o": 0}, "one page"]]).to_string(), "one page", None, false).unwrap();
        import.finish(Facts { format: "EPUB".into(), title: "Книга".into(), ..Facts::default() }, vec![], original, 1).unwrap();

        let code = new_recovery().unwrap().0.to_string();
        let public = recovery_public(&code).unwrap();
        let order = Order { public: &public, source: "a1b2c3", key: &KEY.into(), vault: None, settings: &Value::Null, now: MADE };
        let made = backup::make(store, &dir.path().join("work"), &order).unwrap();
        let backups = dir.path().join("backups");
        fs::rename(&made.file, backups.join(&made.name)).unwrap();
        for part in &made.head.parts {
            let to = backups.join(&part.name);
            match backup::part_file(store, &part.name).unwrap() {
                Some(from) => drop(fs::copy(from, to).unwrap()),
                None => backup::write_book(store, &part.name, &to).unwrap(),
            }
        }
        let parts: Vec<String> = made.head.parts.into_iter().map(|p| p.name).collect();
        assert_eq!(parts.len(), 4, "two pictures, the book and its original");
        There { dir, code, name: made.name, parts }
    }

    fn backups(&self) -> PathBuf {
        self.dir.path().join("backups")
    }
    fn file(&self, name: &str) -> PathBuf {
        self.backups().join(name)
    }
    fn phone(&self) -> PathBuf {
        self.dir.path().join("phone")
    }
    fn take_with(&self, code: &str) -> Result<Taken, String> {
        take_copy(text(&self.file(&self.name)), text(&self.backups()), code.into(), text(&self.phone())).map_err(code_of)
    }
    /// It must fail with this code, and leave nothing behind.
    fn fails(&self, code: &str, why: &str) {
        assert_eq!(self.take_with(&self.code).err().as_deref(), Some(code), "{why}");
        self.nothing_left(why);
    }
    fn nothing_left(&self, why: &str) {
        assert_eq!(names(&self.phone()), [""; 0], "{why}");
    }
    /// Changes a file for as long as `check` runs.
    fn with(&self, name: &str, change: impl FnOnce(&mut Vec<u8>), check: impl FnOnce()) {
        let whole = fs::read(self.file(name)).unwrap();
        let mut other = whole.clone();
        change(&mut other);
        fs::write(self.file(name), other).unwrap();
        check();
        fs::write(self.file(name), whole).unwrap();
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut all: Vec<String> = fs::read_dir(dir).map(|d| d.map(|e| e.unwrap().file_name().into_string().unwrap()).collect()).unwrap_or_default();
    all.sort();
    all
}

#[test]
fn a_backup_becomes_the_data_of_the_phone() {
    let there = There::new();
    let before: Vec<Vec<u8>> = names(&there.backups()).iter().map(|n| fs::read(there.file(n)).unwrap()).collect();
    let taken = there.take_with(&there.code).unwrap();
    assert_eq!(taken.key, KEY);
    let summary: Value = serde_json::from_str(&taken.summary).unwrap();
    assert_eq!((&summary["folders"], &summary["cards"], &summary["books"]), (&json!(1), &json!(2), &json!(1)));

    // The app moves the folder into its place, so nothing in it may lie anywhere else yet.
    let place = there.dir.path().join("moved");
    fs::rename(there.phone(), &place).unwrap();
    assert_eq!(names(&place), ["data.files", "data.fnq", "meet.fnq"]);
    let core = open(&place, KEY);
    let folder = made(&core, json!({"op": "folder_list"}))["folders"][0].clone();
    assert_eq!(folder["name"], "Диплом");
    let cards = made(&core, json!({"op": "card_list", "folder": folder["id"], "trashed": false, "offset": 0}));
    for card in cards["cards"].as_array().unwrap() {
        let part = made(&core, json!({"op": "file_get", "id": card["art"]["file"], "part": 0}));
        assert!(part["data"].as_str().unwrap().starts_with("CQkJ"), "the picture is there");
    }
    let book = made(&core, json!({"op": "book_list", "offset": 0}))["books"][0]["id"].clone();
    assert!(made(&core, json!({"op": "book_part", "id": book, "part": 0})).to_string().contains("one page"));

    let after: Vec<Vec<u8>> = names(&there.backups()).iter().map(|n| fs::read(there.file(n)).unwrap()).collect();
    assert!(before == after, "the backup stays as it was");
}

#[test]
fn an_empty_folder_that_is_there_already_will_do() {
    let there = There::new();
    fs::create_dir(there.phone()).unwrap();
    there.take_with(&there.code).unwrap();
}

#[test]
fn it_never_writes_over_anything() {
    let there = There::new();
    fs::create_dir(there.phone()).unwrap();
    fs::write(there.phone().join("data.fnq"), "mine").unwrap();
    assert_eq!(there.take_with(&there.code).err().as_deref(), Some("not_empty"));
    assert_eq!(fs::read_to_string(there.phone().join("data.fnq")).unwrap(), "mine");
    assert_eq!(names(&there.phone()), ["data.fnq"]);
}

#[test]
fn another_code_and_a_slip_in_the_code_are_told_apart() {
    let there = There::new();
    let other = new_recovery().unwrap().0.to_string();
    assert_eq!(there.take_with(&other).err().as_deref(), Some("wrong_code"));
    there.nothing_left("a wrong code");
    assert_eq!(there.take_with("not a code").err().as_deref(), Some("bad_code"));
    there.nothing_left("a slip in the code");
}

#[test]
fn a_snapshot_that_is_cut_off_or_changed_anywhere_is_refused() {
    let there = There::new();
    let size = fs::metadata(there.file(&there.name)).unwrap().len() as usize;
    // Each try opens the snapshot, which is slow on purpose, so these are some places and not all of them.
    let places = [0, 5, 11, 14, 15, 40, 200, 400, size / 4, size / 2, size - 300, size - 17, size - 1];
    for at in places {
        there.with(&there.name, |b| b.truncate(at), || there.fails("backup_broken", &format!("cut off at {at} of {size}")));
        there.with(&there.name, |b| b[at] ^= 1, || {
            // A change in the open part of the head can also look like another code.
            let code = there.take_with(&there.code).err().unwrap_or_else(|| panic!("changed at {at} of {size}"));
            assert!(["backup_broken", "wrong_code"].contains(&code.as_str()), "{code}: changed at {at} of {size}");
            there.nothing_left("a changed snapshot");
        });
    }
    there.with(&there.name, |b| b.push(0), || there.fails("backup_broken", "something follows the end"));
    there.take_with(&there.code).unwrap();
}

#[test]
fn a_part_that_is_missing_cut_off_changed_or_another_one_is_refused() {
    let there = There::new();
    for name in &there.parts {
        let aside = there.dir.path().join("aside");
        fs::rename(there.file(name), &aside).unwrap();
        there.fails("backup_incomplete", &format!("{name} is missing"));
        fs::rename(&aside, there.file(name)).unwrap();

        there.with(name, |b| b.truncate(b.len() - 1), || there.fails("backup_broken", &format!("{name} is cut off")));
        there.with(name, Vec::clear, || there.fails("backup_broken", &format!("{name} is empty")));
        there.with(name, |b| { let at = b.len() / 2; b[at] ^= 1 }, || there.fails("backup_broken", &format!("{name} is changed")));
    }
    let pictures: Vec<&String> = there.parts.iter().filter(|n| n.starts_with("f-")).collect();
    let foreign = fs::read(there.file(pictures[0])).unwrap();
    there.with(pictures[1], |b| *b = foreign, || there.fails("backup_broken", "one picture in the place of another"));
    there.take_with(&there.code).unwrap();
}

#[test]
fn a_backup_that_is_not_there_is_told() {
    let there = There::new();
    let gone = take_copy(text(&there.file("none")), text(&there.backups()), there.code.clone(), text(&there.phone()));
    assert_eq!(gone.map_err(code_of).err().as_deref(), Some("backup_missing"));
    there.nothing_left("no backup");
}

#[test]
fn the_backups_of_a_folder_are_named_and_nothing_else_is() {
    let there = There::new();
    let later = backup::name(MADE + 86_400_000, "ffee00");
    for name in [later.as_str(), "notes.txt", "fnq 2026-01-01.fnqbackup", ".fnq 2026-01-01 00-00-00 ab.fnqbackup.icloud"] {
        fs::write(there.file(name), "").unwrap();
    }
    fs::create_dir(there.file(&backup::name(MADE + 1000, "ab"))).unwrap();
    let all = copies(text(&there.backups())).unwrap();
    let found: Vec<(&str, i64, &str)> = all.iter().map(|c| (c.name.as_str(), c.made, c.source.as_str())).collect();
    assert_eq!(found, [(later.as_str(), MADE + 86_400_000, "ffee00"), (there.name.as_str(), MADE, "a1b2c3")]);
    assert_eq!(copies(text(&there.dir.path().join("none"))).err().map(code_of).as_deref(), Some("backup_missing"));
}
