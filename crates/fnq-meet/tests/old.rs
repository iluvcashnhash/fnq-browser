//! The fnq that is installed today works with data that an exchange has written.
//!
//! Needs the program of commit `f463140`, built with `--features insecure-test-key`:
//! `FNQ_OLD_HOST=…/fnq-host cargo test -p fnq-meet --test old -- --ignored`

mod common;

use std::io::{Read, Write};
use std::process::{Command, Stdio};

use common::{Device, Pair};
use fnq_core::rows::{self, Table};
use serde_json::{Value, json};

/// Asks the old program the way a browser does.
fn old(device: &Device, request: Value) -> Value {
    let host = std::env::var_os("FNQ_OLD_HOST").expect("FNQ_OLD_HOST names the old fnq-host");
    let mut child = Command::new(host)
        .arg("chrome-extension://ingainpadcimlnhjclcblcfhojochglh/")
        .env("FNQ_TEST_DIR", device.dir.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let bytes = serde_json::to_vec(&json!({"id": 1, "request": request})).unwrap();
    let input = child.stdin.as_mut().unwrap();
    input.write_all(&u32::try_from(bytes.len()).unwrap().to_le_bytes()).unwrap();
    input.write_all(&bytes).unwrap();
    let mut out = child.stdout.take().unwrap();
    let answer = loop {
        let mut length = [0; 4];
        out.read_exact(&mut length).unwrap();
        let mut answer = vec![0; u32::from_le_bytes(length) as usize];
        out.read_exact(&mut answer).unwrap();
        let answer: Value = serde_json::from_slice(&answer).unwrap();
        if answer["id"] == json!(1) {
            break answer;
        }
    };
    drop(child.stdin.take());
    child.wait().unwrap();
    assert!(answer.get("ok").is_some(), "{request}: {answer}");
    answer["ok"].clone()
}

fn same_lists(device: &Device, folder: &str, board: &str) {
    for request in [
        json!({"op": "folder_list"}),
        json!({"op": "board_list"}),
        json!({"op": "card_list", "folder": null, "trashed": false, "offset": 0}),
        json!({"op": "card_list", "folder": board, "trashed": false, "offset": 0}),
        json!({"op": "card_list", "folder": null, "trashed": true, "offset": 0}),
        json!({"op": "shelf_list", "folder": folder, "offset": 0}),
        json!({"op": "search", "query": "line"}),
    ] {
        assert_eq!(old(device, request.clone()), device.call(request.clone()), "{request}");
    }
}

#[test]
#[ignore = "needs an old fnq-host in FNQ_OLD_HOST"]
fn the_old_fnq_reads_and_writes_what_an_exchange_has_written() {
    let computer = Device::new(1);
    std::fs::write(computer.dir.path().join("insecure-test.key"), [1; 32]).unwrap();
    // The old one makes the first data.
    let folder = old(&computer, json!({"op": "folder_create", "name": "Old", "parent": null}))["id"].as_str().unwrap().to_owned();
    old(&computer, json!({"op": "item_add_site", "folder": folder, "title": "one", "url": "https://one.example/"}));
    let card = old(&computer, json!({"op": "card_create", "folder": null, "title": "", "body": "line 1\nline 2\nline 3", "x": 1.1, "y": 2}))["id"].as_str().unwrap().to_owned();

    let mut pair = Pair::of(computer, Device::new(2));
    pair.meet();
    // Everything that a phone can make.
    let phone = &pair.phone;
    let inner = phone.folder("Inner", Some(&folder));
    phone.site(&inner, "two");
    phone.call(json!({"op": "item_add_window", "folder": inner, "title": "W", "tabs": [{"title": "t", "url": "https://t.example/"}]}));
    phone.call(json!({"op": "item_add_search", "folder": inner, "query": "words"}));
    let film = fnq_core::media::put(&phone.store, std::path::Path::new("/made-up/film.mkv"), fnq_core::media::Kind::Video, 1).unwrap().id;
    phone.call(json!({"op": "item_add_media", "folder": inner, "media": film}));
    let group = phone.make(json!({"op": "shelf_group_add", "folder": inner, "name": "Group"}));
    phone.bookmark(&inner, Some(&group), "mark");
    let board = phone.board("Board", Some(&inner));
    let first = phone.card(Some(&board), "line of the phone");
    let file = phone.upload(b"made up");
    phone.call(json!({"op": "card_create", "folder": board, "parent": first, "label": "why", "title": "2", "body": "line", "x": 0.1, "y": 0.2, "w": 10, "h": 20, "layer": 3, "color": "red",
        "source": {"url": "https://s.example/", "title": "S", "quote": "q"}, "art": {"kind": "media", "file": file, "name": "p.png", "mime": "image/png", "bytes": 7}}));
    phone.write(&card, "line 1\nchanged on the phone\nline 3");
    // The old one writes into the same card before the exchange, so there are two afterwards.
    old(&pair.computer, json!({"op": "card_save", "id": card, "rev": 1, "title": "", "body": "line 1\nchanged by the old one\nline 3"}));
    let (report, _) = pair.meet();
    assert_eq!(report.kept_both, 1);
    pair.equal();
    same_lists(&pair.computer, &inner, &board);

    // It goes on writing, and what it does not know about survives.
    let mut row = rows::all(&pair.phone.store).unwrap().rows.into_iter().find(|r| r.table == Table::Cards && r.id == card).unwrap();
    row.plain.insert("mood".into(), json!("a field of a newer fnq"));
    rows::put(&pair.phone.store, &row).unwrap();
    pair.meet();
    let rev = pair.computer.get(&card).rev;
    old(&pair.computer, json!({"op": "card_save", "id": card, "rev": rev, "title": "", "body": "line of the old one"}));
    old(&pair.computer, json!({"op": "folder_update", "id": inner, "name": "Renamed", "color": "red"}));
    old(&pair.computer, json!({"op": "file_begin"}));
    assert!(!pair.computer.state().0[&(Table::Cards, card.clone())].contains_key("mood"));
    pair.meet();
    pair.equal();
    let state = pair.computer.state();
    let now = &state.0[&(Table::Cards, card.clone())];
    assert_eq!((&now["mood"], &now["body"]), (&json!("a field of a newer fnq"), &json!("line of the old one")));
    assert!(pair.phone.folders().iter().any(|f| f.name == "Renamed" && f.parent.as_ref() == Some(&folder)));
    same_lists(&pair.computer, &inner, &board);
}
