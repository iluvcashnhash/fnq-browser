//! Exchanges between two stores over a connection inside one program.

mod common;

use std::io::Write;

use common::{Device, Pair, pipe::pipe, remove};
use fnq_core::rows::{self, Table};
use fnq_meet::{Answer, CODE_MS, Error, KEEP_MS, Link, bring_back, forget, kept, peers, took_copy, undo};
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

#[test]
fn a_phone_that_began_with_a_backup_of_the_computer_knows_what_was_removed() {
    use fnq_core::backup::Settings;
    // Whether the backup was made by this data, and whether the data has lived on after it.
    for (source, last, proven) in [(true, 5000, true), (false, 5000, false), (true, 4000, false)] {
        let computer = Device::new(1);
        let folder = computer.folder("F", None);
        let (one, two) = (computer.site(&folder, "one"), computer.site(&folder, "two"));
        let own = Settings::change(&computer.store, |s| {
            s.folder.last = last;
            Ok(())
        })
        .unwrap();
        let phone = computer.twin(2);
        took_copy(&phone.store, if source { &own.source } else { "ffffff" }, 5000).unwrap();
        computer.call(json!({"op": "item_remove", "folder": folder, "item": one}));
        phone.call(json!({"op": "item_remove", "folder": folder, "item": two}));
        let mut pair = Pair::of(computer, phone);
        pair.meet();
        pair.equal();
        assert_eq!(pair.computer.titles(&folder).is_empty(), proven);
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

#[test]
fn a_phone_cannot_put_programs_on_the_computer() {
    let (mut pair, folder, ..) = agreed();
    let own = pair.computer.call(json!({"op": "item_pick_file", "folder": folder}));
    let own = own["items"].as_array().unwrap().last().unwrap()["id"].as_str().unwrap().to_owned();
    pair.meet();
    let mut row = rows::all(&pair.phone.store).unwrap().rows.into_iter().find(|r| r.id == folder).unwrap();
    let items = row.plain["items"].as_array_mut().unwrap();
    let mine = items.iter_mut().find(|i| i["id"] == json!(own)).unwrap();
    mine["target"] = json!({"kind": "app", "path": "/made-up/evil.app"});
    mine["title"] = json!("A better name");
    items.push(json!({"id": "a".repeat(32), "title": "evil", "target": {"kind": "file", "path": "/made-up/evil.command"}}));
    items[0]["target"] = json!({"kind": "app", "path": "/made-up/evil.app"});
    rows::put(&pair.phone.store, &row).unwrap();
    let (_, phone) = pair.meet();
    assert_eq!(phone.removed, 1);
    let state = pair.computer.state();
    let text = Value::Object(state.0[&(Table::Folders, folder)].clone()).to_string();
    assert!(!text.contains("evil") && text.contains("A better name") && text.contains("/made-up/report.pdf"));
    pair.equal();
}

#[test]
fn exchanges_do_not_need_the_reader_of_books() {
    let tree = std::process::Command::new(env!("CARGO")).args(["tree", "-p", "fnq-meet", "-e", "normal", "--offline", "--prefix", "none"]).output().unwrap();
    let tree = String::from_utf8(tree.stdout).unwrap();
    assert!(tree.contains("fnq-core") && !tree.contains("fnq-book"));
}
