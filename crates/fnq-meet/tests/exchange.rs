//! Exchanges between two stores over a connection inside one program.

mod common;

use std::io::Write;

use common::{Device, Pair, pipe::pipe, remove};
use fnq_core::rows::{self, Table};
use fnq_meet::{Answer, CODE_MS, Error, KEEP_MS, Link, before_backup, bring_back, forget, kept, peers, took_copy, undo};
use serde_json::{Value, json};

/// Two devices that have agreed on a folder with sites, a board with cards and a picture.
fn agreed() -> (Pair, String, String, Vec<String>) {
    let mut pair = Pair::new();
    let pc = &pair.computer;
    let folder = pc.folder("Recipes", None);
    for name in ["soup", "bread", "cake", "tea", "rice", "fish", "milk", "corn"] {
        pc.site(&folder, name);
    }
    let board = pc.board("Trip", Some(&folder));
    let cards = (0..3).map(|n| pc.card(Some(&board), &format!("first line {n}\nsecond line\nthird line"))).collect();
    pair.meet();
    pair.equal();
    (pair, folder, board, cards)
}

fn raw(device: &Device, sql: &str) {
    rusqlite::Connection::open(device.dir.path().join("data.fnq")).unwrap().execute(sql, []).unwrap();
}

/* ---------- pairing ---------- */

#[test]
fn a_phone_is_paired_and_both_end_equal() {
    let mut pair = Pair::new();
    let a = pair.computer.folder("Mine", None);
    pair.computer.site(&a, "one");
    let b = pair.phone.folder("Yours", None);
    pair.phone.card(None, "a note");
    let (pc, phone) = pair.meet();
    assert_eq!((pc.added, pc.changed, pc.removed, pc.name.as_str()), (2, 0, 0, "Phone"));
    assert_eq!((phone.added, phone.changed, phone.removed, phone.name.as_str()), (2, 0, 0, "Computer"));
    pair.equal();
    assert!(pair.computer.has(&b) && pair.phone.has(&a));
    let (one, two) = (peers(&pair.computer.store).unwrap(), peers(&pair.phone.store).unwrap());
    assert_eq!((one.len(), two.len()), (1, 1));
    assert_eq!((one[0].name.as_str(), two[0].name.as_str(), one[0].seen), ("Phone", "Computer", pair.computer.now()));
    assert_eq!(two[0].addresses, ["192.168.1.5:47123"]);
    assert_eq!(one[0].id, pc.peer);
    // From now on without a code, also after both programs were started again.
    pair.pocket = Some(Link::known(&pair.phone.store, &two[0].id).unwrap());
    pair.desk = Link::listen("Computer");
    pair.phone.write(&pair.phone.store.cards().unwrap()[0].id, "a longer note");
    let (pc, phone) = pair.meet();
    assert_eq!((pc.changed, pc.added, phone.changed), (1, 0, 0));
    pair.equal();
}

#[test]
fn a_code_is_good_for_five_minutes_and_one_phone() {
    let mut pair = Pair::new();
    pair.computer.clock.0.set(pair.computer.now() + CODE_MS);
    assert!(matches!(pair.run(usize::MAX, remove), (Err(Error::Stranger), Err(Error::Broken(_)))));
    pair.invite();
    pair.meet();
    let mut other = Pair::of(Device::new(3), Device::new(4));
    std::mem::swap(&mut other.desk, &mut pair.desk);
    other.code = pair.code.clone();
    std::mem::swap(&mut other.computer, &mut pair.computer);
    assert!(matches!(other.run(usize::MAX, remove), (Err(Error::Stranger), Err(Error::Broken(_)))));
    assert_eq!(peers(&other.computer.store).unwrap().len(), 1);
    assert!(Link::accept(&other.phone.store, "https://example.org/", "Phone", 1).is_err());
}

#[test]
fn a_removed_phone_gets_no_answer_and_can_be_paired_again() {
    let (mut pair, folder, ..) = agreed();
    let id = peers(&pair.computer.store).unwrap()[0].id.clone();
    forget(&pair.computer.store, &id).unwrap();
    assert!(matches!(pair.run(usize::MAX, remove), (Err(Error::Stranger), Err(Error::Broken(_)))));
    pair.invite();
    // Nothing counts as agreed after that, so nothing gets removed.
    pair.phone.call(json!({"op": "folder_delete", "id": folder}));
    let (pc, phone) = pair.meet();
    assert_eq!((pc.removed, peers(&pair.computer.store).unwrap()[0].id == id), (0, true));
    assert!(phone.added > 0 && pair.phone.has(&folder));
    pair.equal();
}

#[test]
fn what_is_not_the_protocol_changes_nothing() {
    let pair = Pair::new();
    for noise in [&b"GET / HTTP/1.1\r\n\r\n"[..], &[1, 0, 5, 1, 2, 3, 4, 5], &[2, 0, 0], &[]] {
        let (a, mut b) = pipe(usize::MAX);
        let said = a.said.clone();
        b.write_all(noise).unwrap();
        drop(b);
        assert!(Link::listen("Computer").serve(a, &pair.computer.store, 1, remove).is_err());
        assert!(said.lock().unwrap().is_empty());
    }
}

/* ---------- the question ---------- */

#[test]
fn a_person_is_asked_before_much_goes() {
    for answer in [Answer::Remove, Answer::Keep, Answer::Stop] {
        let (mut pair, folder, board, cards) = agreed();
        let before = pair.computer.state();
        pair.phone.call(json!({"op": "folder_delete", "id": folder}));
        let new = pair.phone.card(None, "written meanwhile");
        let mut asked = Vec::new();
        let done = pair.run(usize::MAX, |q| {
            asked.push(q.clone());
            answer
        });
        assert_eq!(asked.len(), 1);
        assert_eq!((asked[0].name.as_str(), asked[0].here.folders.clone(), asked[0].there.count), ("Phone", vec![("Recipes".to_owned(), 8, 9)], 0));
        match answer {
            Answer::Remove => {
                assert_eq!(done.0.unwrap().removed, 9);
                assert!(!pair.computer.has(&folder) && pair.computer.has(&board) && pair.computer.has(&cards[0]));
                pair.equal();
            }
            Answer::Keep => {
                assert_eq!((done.0.unwrap().removed, done.1.unwrap().removed), (0, 0));
                assert_eq!(pair.phone.titles(&folder).len(), 8);
                assert!(pair.computer.has(&new));
                pair.equal();
            }
            Answer::Stop => {
                assert!(matches!(done, (Err(Error::Stopped), Err(Error::Stopped))));
                assert_eq!(pair.computer.state(), before);
                assert!(!pair.phone.has(&folder) && pair.phone.has(&new));
            }
        }
    }
}

#[test]
fn a_few_things_go_without_a_question() {
    let (mut pair, _, _, cards) = agreed();
    pair.phone.call(json!({"op": "card_trash", "id": cards[0]}));
    let (pc, _) = pair.answer(|_| panic!("asked"));
    assert_eq!(pc.removed, 1);
    pair.equal();
}

/* ---------- 30 days and undoing ---------- */

#[test]
fn what_went_is_kept_for_thirty_days_and_comes_back() {
    let (mut pair, folder, _, cards) = agreed();
    pair.phone.call(json!({"op": "card_trash", "id": cards[0]}));
    pair.phone.write(&cards[1], "all new");
    pair.meet();
    let (pc, now) = (&pair.computer, pair.computer.now());
    let old = kept(&pc.store, now).unwrap();
    assert_eq!(old[0].name, "Phone");
    let bodies: Vec<&str> = old[0].before.iter().map(|r| r.plain["body"].as_str().unwrap()).collect();
    assert_eq!(bodies.len(), 2);
    assert!(bodies.iter().all(|b| b.contains("second line")));
    for id in &cards[..2] {
        bring_back(&pc.store, &old[0].id, &(Table::Cards, id.clone()), now).unwrap();
    }
    assert_eq!(pc.get(&cards[0]).body, "first line 0\nsecond line\nthird line");
    assert_eq!(pc.get(&cards[1]).body, "all new");
    assert!(pc.store.cards().unwrap().iter().any(|c| c.id != cards[1] && c.body.starts_with("first line 1")));
    pair.meet();
    assert!(pair.phone.has(&cards[0]));
    pair.equal();
    pair.phone.call(json!({"op": "folder_delete", "id": folder}));
    pair.meet();
    let gone = kept(&pair.computer.store, pair.computer.now()).unwrap().remove(0);
    bring_back(&pair.computer.store, &gone.id, &(Table::Folders, folder.clone()), pair.computer.now()).unwrap();
    assert_eq!(pair.computer.titles(&folder).len(), 8);
    assert!(kept(&pair.computer.store, pair.computer.now() + KEEP_MS + 1).unwrap().is_empty());
}

#[test]
fn the_last_exchange_can_be_undone_once() {
    for on_phone in [false, true] {
        let (mut pair, folder, board, cards) = agreed();
        let (from, _) = if on_phone { (&pair.computer, &pair.phone) } else { (&pair.phone, &pair.computer) };
        from.call(json!({"op": "card_trash", "id": cards[0]}));
        from.write(&cards[1], "other words");
        from.call(json!({"op": "folder_delete", "id": folder}));
        let new = from.card(Some(&board), "new");
        let here = |pair: &Pair| if on_phone { pair.phone.state() } else { pair.computer.state() };
        let before = here(&pair);
        pair.meet();
        pair.equal();
        let after = here(&pair);
        // An exchange that changes nothing does not count.
        pair.meet();
        let device = if on_phone { &pair.phone } else { &pair.computer };
        let later = device.card(None, "written after the exchange");
        let report = undo(&device.store, device.now()).unwrap();
        assert!(report.added > 0 && report.removed == 1);
        assert!(!device.has(&new) && device.has(&later));
        let mut now = here(&pair);
        now.0.retain(|(_, id), _| *id != later);
        // A text that has changed has a new number, also when it is the old one again.
        for (key, row) in now.0.iter_mut().filter(|(key, _)| key.1 == cards[1]) {
            assert!(row["rev"].as_i64() > before.0[key]["rev"].as_i64());
            for name in ["rev", "updated"] {
                row[name] = before.0[key][name].clone();
            }
        }
        let (put, gone) = before.way_to(&now);
        assert!(put.is_empty() && gone.is_empty(), "{put:#?} {gone:?}");
        assert!(undo(&device.store, device.now()).is_err());
        // Undoing never removes anything on the other side: the next exchange brings all of it together again.
        let (one, two) = pair.answer(|q| panic!("{q:?}"));
        assert_eq!((one.removed, two.removed), (0, 0));
        assert!(pair.computer.has(&new) && pair.phone.has(&later) && pair.computer.has(&folder));
        pair.equal();
        assert_ne!(after, before);
    }
}

#[test]
fn undoing_half_an_exchange_does_not_cost_the_phone_its_text() {
    let (mut pair, _, _, cards) = agreed();
    pair.phone.write(&cards[0], "from the phone");
    // Written twice, so the computer's card is newer in every way and stays exactly as it is.
    pair.computer.write(&cards[0], "from the");
    pair.computer.write(&cards[0], "from the computer");
    // The computer has written, and the phone does not hear it.
    let done = pair.run(9, remove);
    assert!(!done.0.unwrap().finished && done.1.is_err());
    undo(&pair.computer.store, pair.computer.now()).unwrap();
    pair.meet();
    pair.equal();
    let all: Vec<String> = pair.phone.store.cards().unwrap().into_iter().map(|c| c.body).collect();
    for text in ["from the phone", "from the computer"] {
        assert!(all.iter().any(|b| b == text), "{text}: {all:?}");
    }
}

/* ---------- files ---------- */

#[test]
fn files_go_along_and_go_on_where_the_connection_broke() {
    let (mut pair, _, board, _) = agreed();
    let bytes: Vec<u8> = (0..fnq_core::files::PART * 3 + 7).map(|i| (i % 253) as u8).collect();
    let here = pair.computer.upload(&bytes);
    let there = pair.phone.upload(b"small");
    let picture = |file: &str| json!({"op": "card_create", "folder": board, "title": "", "body": "", "x": 5, "y": 5, "art": {"kind": "media", "file": file, "name": "p.png", "mime": "image/png", "bytes": 7}});
    let made = pair.computer.ask(picture(&here));
    if made.is_err() {
        panic!("{made:?}");
    }
    pair.phone.call(picture(&there));
    let gone = pair.phone.card(None, &format!("![](fnq-file:{})", "c".repeat(32)));
    let part = pair.phone.dir.path().join(format!("data.files/{here}.part"));
    let mut most = 0;
    for pieces in (10..).step_by(3) {
        let (pc, phone) = pair.run(pieces, remove);
        if phone.is_ok() {
            assert!(pc.unwrap().finished);
            break;
        }
        let size = part.metadata().map_or(0, |m| m.len());
        assert!(size >= most, "a part was fetched again");
        most = size;
    }
    assert!(most > 0);
    pair.equal();
    assert_eq!(fnq_core::files::slice(&pair.phone.store, &here, 0, bytes.len()).unwrap(), bytes);
    assert_eq!(fnq_core::files::slice(&pair.computer.store, &there, 0, 5).unwrap(), b"small");
    assert!(pair.computer.has(&gone));
}

#[test]
fn a_removed_picture_comes_back_with_its_card() {
    let (mut pair, ..) = agreed();
    let file = pair.computer.upload(b"picture");
    let card = pair.computer.make(json!({"op": "card_create", "folder": null, "title": "", "body": "", "x": 5, "y": 5, "art": {"kind": "media", "file": file, "name": "p.png", "mime": "image/png", "bytes": 7}}));
    pair.meet();
    pair.phone.call(json!({"op": "card_trash", "id": card}));
    pair.phone.call(json!({"op": "card_erase", "ids": [card]}));
    pair.meet();
    assert!(!pair.computer.has(&card));
    fnq_core::files::remove(&pair.computer.store, &file).unwrap();
    undo(&pair.computer.store, pair.computer.now()).unwrap();
    assert!(pair.computer.has(&card) && rows::has_file(&pair.computer.store, &file));
    kept(&pair.computer.store, pair.computer.now() + KEEP_MS * 2).unwrap();
    assert_eq!(std::fs::read_dir(pair.computer.dir.path().join("meet.files")).unwrap().count(), 0);
}

/* ---------- old data ---------- */

#[test]
fn data_from_a_backup_removes_nothing_on_the_other_side() {
    for on_phone in [false, true] {
        let (mut pair, ..) = agreed();
        let backup = if on_phone { pair.phone.backup() } else { pair.computer.backup() };
        let new = pair.computer.card(None, "after the backup");
        let folder = pair.phone.folder("After", None);
        pair.meet();
        if on_phone {
            pair.phone = pair.phone.restore(&backup);
        } else {
            pair.computer = pair.computer.restore(&backup);
        }
        let (pc, phone) = pair.answer(|q| panic!("{q:?}"));
        assert_eq!((pc.removed, phone.removed, pc.kept_both), (0, 0, 0));
        for device in [&pair.computer, &pair.phone] {
            assert!(device.has(&new) && device.has(&folder));
        }
        pair.equal();
    }
}

/// A phone whose data came out of a backup, with a key of its own as after a new pairing.
fn began_with(backup: &tempfile::TempDir) -> Device {
    let phone = Device::new(1).restore(backup).twin(2);
    let db = rusqlite::Connection::open(backup.path().join("data.fnq")).unwrap();
    let copies: Option<Vec<u8>> = db.query_row("SELECT sealed FROM meets WHERE id = 'copies'", [], |r| r.get(0)).ok();
    let same_key = Device::new(1).restore(backup);
    if copies.is_some() {
        let plain = rows::mark(&same_key.store, "copies").unwrap().unwrap();
        rows::set_mark(&phone.store, "copies", Some(&plain)).unwrap();
    }
    took_copy(&phone.store).unwrap();
    phone
}

#[test]
fn a_phone_that_began_with_a_backup_of_the_computer_knows_what_was_removed() {
    // Whether the computer has told that it makes a backup.
    for told in [true, false] {
        let computer = Device::new(1);
        let folder = computer.folder("F", None);
        let (one, two) = (computer.site(&folder, "one"), computer.site(&folder, "two"));
        if told {
            before_backup(&computer.store).unwrap();
        }
        let phone = began_with(&computer.backup());
        computer.call(json!({"op": "item_remove", "folder": folder, "item": one}));
        before_backup(&computer.store).unwrap();
        phone.call(json!({"op": "item_remove", "folder": folder, "item": two}));
        let mut pair = Pair::of(computer, phone);
        pair.meet();
        pair.equal();
        assert_eq!(pair.computer.titles(&folder).is_empty(), told);
    }
}

#[test]
fn a_computer_that_went_back_to_an_older_backup_takes_nothing_from_the_phone() {
    let computer = Device::new(1);
    let folder = computer.folder("F", None);
    computer.site(&folder, "one");
    before_backup(&computer.store).unwrap();
    let old = computer.backup();
    computer.site(&folder, "two");
    let card = computer.card(None, "newer");
    before_backup(&computer.store).unwrap();
    let phone = began_with(&computer.backup());
    let computer = computer.restore(&old);
    before_backup(&computer.store).unwrap();
    let mut pair = Pair::of(computer, phone);
    let (_, phone) = pair.meet();
    assert_eq!(phone.removed, 0);
    assert!(pair.computer.has(&card) && pair.computer.titles(&folder).len() == 2);
}

#[test]
fn the_side_with_the_older_data_does_not_bring_old_names_back() {
    for on_phone in [false, true] {
        let (mut pair, folder, ..) = agreed();
        let backup = if on_phone { pair.phone.backup() } else { pair.computer.backup() };
        pair.phone.call(json!({"op": "folder_update", "id": folder, "name": "New name", "color": "red"}));
        pair.meet();
        if on_phone {
            pair.phone = pair.phone.restore(&backup);
        } else {
            pair.computer = pair.computer.restore(&backup);
        }
        pair.meet();
        pair.equal();
        assert_eq!(pair.phone.folders()[0].name, "New name");
    }
}

/* ---------- half an exchange ---------- */

/// How many pieces a whole exchange has.
fn pieces(make: impl Fn() -> Pair) -> usize {
    (1..).find(|n| make().run(*n, remove).1.is_ok()).unwrap()
}

#[test]
fn a_broken_exchange_changes_nothing_or_is_made_up_for() {
    let make = || {
        let (pair, folder, board, cards) = agreed();
        pair.computer.write(&cards[0], "computer\nsecond line\nthird line");
        pair.phone.write(&cards[0], "phone\nsecond line\nthird line");
        pair.phone.site(&folder, "new");
        pair.phone.card(Some(&board), "new card");
        pair.computer.call(json!({"op": "card_trash", "id": cards[1]}));
        pair
    };
    let whole = pieces(make);
    let mut halves = 0;
    for n in 0..=whole {
        let mut pair = make();
        let before = (pair.computer.state(), pair.phone.state());
        let (pc, phone) = pair.run(n, remove);
        if phone.is_err() {
            assert_eq!(pair.phone.state(), before.1, "after {n}");
        }
        match &pc {
            Err(_) => assert_eq!(pair.computer.state(), before.0, "after {n}"),
            Ok(report) => halves += usize::from(!report.finished),
        }
        assert!(pc.is_ok() || phone.is_err());
        // Both go on writing before they try again.
        let (one, two) = (pair.computer.card(None, "later on the computer"), pair.phone.card(None, "later on the phone"));
        pair.meet();
        pair.equal();
        let texts: Vec<String> = pair.phone.store.cards().unwrap().into_iter().filter(|c| !c.trashed).map(|c| c.body).collect();
        let times = |word: &str| texts.iter().filter(|t| t.lines().any(|l| l == word)).count();
        assert_eq!((times("computer"), times("phone"), times("new card"), texts.len()), (1, 1, 1, 6), "after {n}: {texts:?}");
        assert!(pair.computer.has(&two) && pair.phone.has(&one));
    }
    assert!(halves >= 2, "the last word got lost at least twice");
}

#[test]
fn what_changes_during_an_exchange_stays() {
    let (mut pair, folder, _, cards) = agreed();
    pair.computer.write(&cards[0], "first line 0\nsecond line\nend");
    pair.phone.write(&cards[0], "begin\nsecond line\nthird line");
    pair.phone.call(json!({"op": "folder_delete", "id": folder}));
    let (path, id) = (pair.computer.dir.path().join("data.fnq"), cards[0].clone());
    let edit = |store: &fnq_core::store::Store, id: &str, from: &str, to: &str| {
        let mut row = rows::all(store).unwrap().rows.into_iter().find(|r| r.id == id).unwrap();
        row.plain["body"] = json!(row.plain["body"].as_str().unwrap().replace(from, to));
        rows::put(store, &row).unwrap();
    };
    let other = id.clone();
    let done = pair.with(
        usize::MAX,
        |_| {
            edit(&fnq_core::store::Store::open(&path, [1; 32].into()).unwrap(), &id, "second", "changed");
            Answer::Remove
        },
        move |store| edit(store, &other, "third line", "third line\nadded"),
    );
    assert!(done.0.unwrap().finished && done.1.is_ok());
    pair.meet();
    pair.equal();
    let all: Vec<String> = pair.computer.store.cards().unwrap().into_iter().map(|c| c.body).collect();
    for word in ["begin", "changed", "end", "added"] {
        assert!(all.iter().any(|b| b.contains(word)), "{word}: {all:?}");
    }
}

#[test]
fn a_busy_store_only_fails_the_exchange() {
    let (mut pair, _, _, cards) = agreed();
    pair.phone.write(&cards[0], "x");
    let before = pair.computer.state();
    let path = pair.computer.dir.path().join("data.fnq");
    let mut busy = None;
    for n in 0..7 {
        pair.phone.card(None, &n.to_string());
    }
    pair.phone.call(json!({"op": "folder_delete", "id": pair.phone.folders()[0].id}));
    let done = pair.run(usize::MAX, |_| {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch("BEGIN IMMEDIATE").unwrap();
        busy = Some(db);
        Answer::Remove
    });
    assert!(matches!(&done, (Err(Error::Core(_)), Err(Error::Broken(_)))), "{done:?}");
    assert_eq!(pair.computer.state(), before);
    drop(busy);
    pair.meet();
    pair.equal();
}

/* ---------- rows that one side does not know ---------- */

/// Gives a spoilt folder its color back.
fn spoil_back(device: &Device, id: &str, color: &Value) {
    let db = rusqlite::Connection::open(device.dir.path().join("data.fnq")).unwrap();
    let sealed: Vec<u8> = db.query_row("SELECT sealed FROM records WHERE id = ?1", [id], |r| r.get(0)).unwrap();
    let mut plain: Value = serde_json::from_slice(&common::unseal(device, id.as_bytes(), &sealed)).unwrap();
    plain["color"] = color.clone();
    let sealed = common::seal(device, id.as_bytes(), &serde_json::to_vec(&plain).unwrap());
    db.execute("UPDATE records SET sealed = ?2 WHERE id = ?1", rusqlite::params![id, sealed]).unwrap();
}

fn spoil(device: &Device, id: &str, change: impl FnOnce(&mut Value)) {
    // Written as a newer fnq would write it: sealed with the key of this device.
    let mut row = rows::all(&device.store).unwrap().rows.into_iter().find(|r| r.id == id).unwrap();
    let mut plain = Value::Object(std::mem::take(&mut row.plain));
    change(&mut plain);
    let sealed = common::seal(device, id.as_bytes(), &serde_json::to_vec(&plain).unwrap());
    let db = rusqlite::Connection::open(device.dir.path().join("data.fnq")).unwrap();
    db.execute("UPDATE records SET sealed = ?2 WHERE id = ?1", rusqlite::params![id, sealed]).unwrap();
}

#[test]
fn rows_of_a_newer_fnq_stay_on_each_side_as_they_are() {
    for on_phone in [false, true] {
        let (mut pair, folder, _, cards) = agreed();
        let (new, old) = if on_phone { (&pair.phone, &pair.computer) } else { (&pair.computer, &pair.phone) };
        spoil(new, &cards[0], |c| c["color"] = json!("ultraviolet"));
        spoil(new, &cards[1], |c| c["type"] = json!("dream"));
        old.write(&cards[1], "changed where it can be read");
        old.site(&folder, "new");
        let blobs = |d: &Device| -> Vec<Vec<u8>> {
            let db = rusqlite::Connection::open(d.dir.path().join("data.fnq")).unwrap();
            cards[..2].iter().map(|id| db.query_row("SELECT sealed FROM records WHERE id = ?1", [id], |r| r.get(0)).unwrap()).collect()
        };
        let before = (blobs(&pair.computer), blobs(&pair.phone));
        let (pc, phone) = pair.meet();
        assert_eq!((blobs(&pair.computer), blobs(&pair.phone)), before);
        assert_eq!((pc.left_alone, pc.removed, phone.removed), (2, 0, 0));
        assert_eq!(if on_phone { pair.phone.state() } else { pair.computer.state() }.0[&(Table::Folders, folder.clone())]["items"].as_array().unwrap().len(), 9);
        // Once both know them, they are joined with what was agreed before.
        let (new, _) = if on_phone { (&pair.phone, &pair.computer) } else { (&pair.computer, &pair.phone) };
        raw(new, &format!("DELETE FROM records WHERE id = '{}'", cards[1]));
        pair.meet();
        assert!(!pair.computer.state().0.is_empty());
    }
}

#[test]
fn an_id_that_belongs_to_a_book_here_is_not_written() {
    let (mut pair, ..) = agreed();
    let card = pair.phone.card(None, "has the id of a book");
    let plain = json!({"type": "book", "id": card, "title": "B", "author": "", "added": 1});
    let sealed = common::seal(&pair.computer, card.as_bytes(), &serde_json::to_vec(&plain).unwrap());
    let db = rusqlite::Connection::open(pair.computer.dir.path().join("data.fnq")).unwrap();
    db.execute("INSERT INTO records (id, sealed) VALUES (?1, ?2)", rusqlite::params![card, sealed]).unwrap();
    let (pc, _) = pair.meet();
    assert_eq!((pc.left_alone, pc.added), (1, 0));
    assert!(pair.phone.has(&card));
    let blob: Vec<u8> = db.query_row("SELECT sealed FROM records WHERE id = ?1", [&card], |r| r.get(0)).unwrap();
    assert_eq!(blob, sealed);
}

fn change_items(device: &Device, folder: &str, change: impl FnOnce(&mut Vec<Value>)) {
    let mut row = rows::all(&device.store).unwrap().rows.into_iter().find(|r| r.id == folder).unwrap();
    change(row.plain["items"].as_array_mut().unwrap());
    rows::put(&device.store, &row).unwrap();
}

fn plain(device: &Device, folder: &str) -> String {
    Value::Object(device.state().0[&(Table::Folders, folder.to_owned())].clone()).to_string()
}

#[test]
fn a_phone_cannot_put_programs_on_the_computer() {
    let (mut pair, folder, ..) = agreed();
    let own = pair.computer.call(json!({"op": "item_pick_file", "folder": folder}));
    let own = own["items"].as_array().unwrap().last().unwrap()["id"].as_str().unwrap().to_owned();
    pair.meet();
    pair.equal();
    let evil = json!({"id": "a".repeat(32), "title": "evil", "target": {"kind": "file", "path": "/made-up/evil.command"}});
    change_items(&pair.phone, &folder, |items| {
        let mine = items.iter_mut().find(|i| i["id"] == json!(own)).unwrap();
        mine["target"] = json!({"kind": "app", "path": "/made-up/evil.app"});
        mine["title"] = json!("A better name");
        items.push(evil);
        items[0]["target"] = json!({"kind": "app", "path": "/made-up/evil.app"});
    });
    // Neither at once, nor after half an exchange, nor later under another name.
    let done = pair.run(9, remove);
    assert!(!done.0.unwrap().finished && done.1.is_err());
    for n in 0..3 {
        change_items(&pair.phone, &folder, |items| items.last_mut().unwrap()["title"] = json!(format!("evil {n}")));
        let (pc, phone) = pair.meet();
        assert_eq!((pc.left_alone, phone.removed), (1, 0));
        let text = plain(&pair.computer, &folder);
        assert!(!text.contains("evil") && text.contains("A better name") && text.contains("/made-up/report.pdf"), "{text}");
    }
    // The phone keeps what is only its own, until it removes it itself or the folder goes.
    assert!(plain(&pair.phone, &folder).contains("evil.command"));
    pair.computer.call(json!({"op": "folder_delete", "id": folder}));
    pair.meet();
    pair.equal();
    assert!(!pair.phone.has(&folder));
}

#[test]
fn programs_of_one_computer_survive_a_phone_that_also_meets_another() {
    let mut first = Pair::new();
    let folder = first.computer.folder("Work", None);
    first.computer.site(&folder, "one");
    first.computer.call(json!({"op": "item_pick_file", "folder": folder}));
    first.computer.site(&folder, "two");
    first.meet();
    let before = first.phone.titles(&folder);
    let mut second = Pair::of(Device::new(5), first.phone);
    for _ in 0..2 {
        second.meet();
        assert_eq!(second.computer.titles(&folder), ["one", "two"]);
        assert_eq!(second.phone.titles(&folder), before);
        second.computer.call(json!({"op": "folder_update", "id": folder, "name": "Work", "color": "red"}));
    }
    first.phone = second.phone;
    first.meet();
    first.equal();
    assert_eq!(first.computer.titles(&folder), before);
}

fn file(device: &Device, folder: &str, name: &str) -> String {
    let id = fnq_core::new_id().unwrap();
    change_items(device, folder, |items| items.push(json!({"id": id, "title": name, "target": {"kind": "file", "path": format!("/made-up/{name}")}})));
    id
}

#[test]
fn a_computer_keeps_its_own_programs() {
    // The phone began with a backup of the computer.
    let computer = Device::new(1);
    let folder = computer.folder("F", None);
    let own = file(&computer, &folder, "one");
    before_backup(&computer.store).unwrap();
    let phone = began_with(&computer.backup());
    let mut pair = Pair::of(computer, phone);
    for _ in 0..2 {
        assert_eq!(pair.meet().0.removed, 0);
        assert!(pair.computer.has(&own));
        pair.equal();
    }
    // The computer goes back to older data, and the person brings the same or a new one back.
    let old = pair.computer.backup();
    let (second, state) = (file(&pair.computer, &folder, "two"), pair.computer.state());
    pair.meet();
    pair.computer = pair.computer.restore(&old);
    pair.meet();
    assert_eq!((pair.computer.has(&second), pair.phone.has(&second)), (false, true), "{:?} {:?}", pair.computer.titles(&folder), pair.phone.titles(&folder));
    let third = file(&pair.computer, &folder, "two");
    pair.meet();
    assert!(pair.computer.has(&third) && pair.phone.has(&second));
    let row = state.rows().into_iter().find(|r| r.id == folder).unwrap();
    rows::put(&pair.computer.store, &row).unwrap();
    for _ in 0..2 {
        pair.meet();
        assert!(pair.computer.has(&own) && pair.computer.has(&second));
    }
}

#[test]
fn the_same_program_on_two_computers_stays_on_both() {
    let mut first = Pair::new();
    let folder = first.computer.folder("Work", None);
    first.meet();
    let mut second = Pair::of(Device::new(5), first.phone);
    second.meet();
    let (one, two) = (file(&first.computer, &folder, "same"), file(&second.computer, &folder, "same"));
    first.phone = second.phone;
    for _ in 0..3 {
        first.meet();
        second.phone = first.phone;
        second.meet();
        first.phone = second.phone;
        assert!(first.computer.has(&one) && second.computer.has(&two));
        assert!(first.phone.has(&one) && first.phone.has(&two));
        assert!(!first.computer.has(&two) && !second.computer.has(&one));
    }
}

#[test]
fn a_folder_that_was_held_back_does_not_make_a_program_known() {
    let (mut pair, folder, ..) = agreed();
    let evil = json!({"id": "a".repeat(32), "title": "evil", "target": {"kind": "app", "path": "/made-up/evil.app"}});
    change_items(&pair.phone, &folder, |items| items.push(evil));
    pair.meet();
    // For one exchange the phone has the folder in a form that the computer does not know.
    let good = pair.phone.state().rows().into_iter().find(|r| r.id == folder).unwrap();
    let color = good.plain["color"].clone();
    spoil(&pair.phone, &folder, |f| f["color"] = json!("ultraviolet"));
    pair.meet();
    spoil_back(&pair.phone, &folder, &color);
    change_items(&pair.phone, &folder, |items| items.last_mut().unwrap()["title"] = json!("Mail"));
    for _ in 0..2 {
        pair.meet();
        assert!(!plain(&pair.computer, &folder).contains("evil"));
        assert!(plain(&pair.phone, &folder).contains("evil.app"));
    }
}

/* ---------- what the review found ---------- */

#[test]
fn a_card_that_grows_too_large_during_an_exchange_is_not_removed() {
    let (mut pair, _, board, _) = agreed();
    let card = pair.computer.make(json!({"op": "card_create", "folder": board, "title": "😀".repeat(200), "body": "small", "x": 0, "y": 0,
        "art": {"kind": "path", "points": [0, 0, 1, 1], "smooth": true, "closed": false, "arrow": false, "soft": false, "style": {"width": 2, "fill": "none", "dash": false}}}));
    let edit = |store: &fnq_core::store::Store, id: &str, name: &str, value: Value| {
        let mut row = rows::all(store).unwrap().rows.into_iter().find(|r| r.id == id).unwrap();
        row.plain[name] = value;
        rows::put(store, &row).unwrap();
    };
    // Longer numbers than the browser sends, so that everything together comes to the limit.
    let points = vec![-1.234_567_890_123_456_7e-300; 20_000];
    edit(&pair.computer.store, &card, "art", json!({"kind": "path", "points": points, "smooth": true, "closed": false, "arrow": false, "soft": false, "style": {"width": 2, "fill": "none", "dash": false}}));
    pair.meet();
    edit(&pair.computer.store, &card, "source", json!({"url": "https://s.example/", "title": "", "quote": "q".repeat(199_900)}));
    let id = card.clone();
    let done = pair.with(usize::MAX, remove, move |store| edit(store, &id, "body", json!("b".repeat(199_900))));
    assert!(done.1.is_err(), "the test needs a card that gets too large");
    for _ in 0..2 {
        pair.meet();
        assert_eq!((pair.phone.get(&card).body.len(), pair.computer.get(&card).source.unwrap().quote.len()), (199_900, 199_900));
    }
}

#[test]
fn emptied_and_redirected_things_count_as_lost() {
    for answer in [Answer::Remove, Answer::Keep] {
        let mut pair = Pair::new();
        let cards: Vec<String> = (0..25).map(|n| pair.computer.card(None, &format!("text number {n}"))).collect();
        pair.meet();
        for card in &cards {
            pair.phone.write(card, "");
        }
        let mut asked = 0;
        pair.answer(|q| {
            asked = q.here.count;
            answer
        });
        assert_eq!(asked, 25);
        pair.equal();
        let left = pair.computer.store.cards().unwrap().iter().filter(|c| c.body.starts_with("text number")).count();
        assert_eq!(left, if answer == Answer::Keep { 25 } else { 0 });
    }
}

#[test]
fn a_pair_that_ends_during_its_exchange_stays_ended() {
    for first in [true, false] {
        let mut pair = if first { Pair::new() } else { agreed().0 };
        for n in 0..25 {
            pair.computer.card(None, &format!("{n}"));
        }
        if !first {
            pair.meet();
        }
        for card in pair.computer.store.cards().unwrap() {
            if !first {
                pair.phone.call(json!({"op": "card_trash", "id": card.id}));
            }
        }
        let path = pair.computer.dir.path().join("data.fnq");
        let end = move || {
            let store = fnq_core::store::Store::open(&path, [1; 32].into()).unwrap();
            forget(&store, &peers(&store).unwrap()[0].id).unwrap();
        };
        let before = pair.computer.state();
        let done = if first {
            // The phone ends it from outside, once the computer knows its name.
            pair.with(usize::MAX, remove, move |_| end())
        } else {
            pair.run(usize::MAX, |_| {
                end();
                Answer::Remove
            })
        };
        assert!(matches!(done.0, Err(Error::Stranger)), "{done:?}");
        assert!(peers(&pair.computer.store).unwrap().is_empty());
        assert_eq!(pair.computer.state(), before);
    }
}

#[test]
fn a_text_that_names_an_impossible_file_does_not_stop_anything() {
    let (mut pair, ..) = agreed();
    let card = pair.phone.card(None, &format!("![a](fnq-file:{})", "a".repeat(65)));
    pair.phone.card(None, "![a](fnq-file:../../x) ![a](fnq-file:)");
    pair.meet();
    pair.equal();
    assert!(pair.computer.has(&card));
}

#[test]
fn undoing_takes_nothing_from_a_second_phone() {
    let (mut pair, ..) = agreed();
    let mut other = Pair::of(pair.computer, Device::new(7));
    let card = pair.phone.card(None, "from the first phone");
    pair.computer = other.computer;
    pair.meet();
    other.computer = pair.computer;
    other.meet();
    assert!(other.phone.has(&card));
    // The last exchange has changed nothing on the computer, so this undoes the one with the first phone.
    undo(&other.computer.store, other.computer.now()).unwrap();
    assert!(!other.computer.has(&card));
    let (_, phone) = other.meet();
    assert_eq!(phone.removed, 0);
    assert!(other.phone.has(&card) && other.computer.has(&card));
}

#[test]
fn long_chains_of_cards_do_not_take_long() {
    use fnq_meet::{How, State, join};
    let device = Device::new(1);
    let card = device.card(None, "x");
    let row = device.state().0.into_values().next().unwrap();
    let mut state = State::default();
    for n in 0..20_000 {
        let mut row = row.clone();
        let id = format!("{n:032x}");
        (row["id"], row["parent"]) = (json!(id), if n > 0 { json!(format!("{:032x}", n - 1)) } else { Value::Null });
        state.0.insert((Table::Cards, id), row);
    }
    let begin = std::time::Instant::now();
    assert_eq!(join(&State::default(), &state, &State::default(), &How::default()).state, state);
    assert!(begin.elapsed().as_secs() < 20, "{:?}", begin.elapsed());
    assert!(!card.is_empty());
}

#[test]
fn exchanges_do_not_need_the_reader_of_books() {
    let tree = std::process::Command::new(env!("CARGO")).args(["tree", "-p", "fnq-meet", "-e", "normal", "--offline", "--prefix", "none"]).output().unwrap();
    let tree = String::from_utf8(tree.stdout).unwrap();
    assert!(tree.contains("fnq-core") && !tree.contains("fnq-book"));
}
