//! What the apps ask of the core, and what they are told when it cannot be.

mod common;

use std::fs;

use common::{Computer, KEY, ask, code, made, open, refused};
use fnq_phone::{Core, new_key, version};
use serde_json::json;

#[test]
fn what_is_written_is_there_after_opening_again() {
    let dir = tempfile::tempdir().unwrap();
    let core = open(dir.path(), KEY);
    let folder = made(&core, json!({"op": "folder_create", "name": "Диплом", "parent": null}));
    made(&core, json!({"op": "card_create", "folder": folder["id"], "title": "Мысль", "body": "Текст", "x": 1.0, "y": 2.0}));
    drop(core);

    let core = open(dir.path(), KEY);
    assert_eq!(made(&core, json!({"op": "folder_list"}))["folders"][0]["name"], "Диплом");
    let cards = made(&core, json!({"op": "card_list", "folder": folder["id"], "trashed": false, "offset": 0}));
    assert_eq!((&cards["cards"][0]["title"], &cards["cards"][0]["body"]), (&json!("Мысль"), &json!("Текст")));
}

#[test]
fn the_time_is_now() {
    let dir = tempfile::tempdir().unwrap();
    let card = made(&open(dir.path(), KEY), json!({"op": "card_create", "title": "a", "body": "", "x": 0.0, "y": 0.0}));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    assert!((now - card["updated"].as_i64().unwrap()).abs() < 60_000);
}

#[test]
fn files_and_apps_of_a_computer_open_only_there() {
    let dir = tempfile::tempdir().unwrap();
    let there = Computer::new(dir.path());
    let folder = there.ask(json!({"op": "folder_create", "name": "a", "parent": null}))["id"].clone();
    let file = there.ask(json!({"op": "item_pick_file", "folder": folder}))["items"][0]["id"].clone();
    let app = there.ask(json!({"op": "item_pick_app", "folder": folder}))["items"][1]["id"].clone();
    let site = there.ask(json!({"op": "item_add_site", "folder": folder, "title": "s", "url": "https://example.com/"}))["items"][2]["id"].clone();
    there.ask(json!({"op": "obsidian_add", "folder": folder, "vault": "ab12"}));
    let vault = there.ask(json!({"op": "shelf_list", "folder": folder, "offset": 0}))["entries"][0]["id"].clone();
    drop(there);

    let core = open(dir.path(), KEY);
    for request in [
        json!({"op": "item_pick_app", "folder": folder}),
        json!({"op": "item_pick_file", "folder": folder}),
        json!({"op": "item_open", "folder": folder, "item": file}),
        json!({"op": "item_open", "folder": folder, "item": app}),
        json!({"op": "shelf_open", "id": vault}),
        json!({"op": "export"}),
    ] {
        assert_eq!(code(&core, request.clone()), "only_computer", "{request}");
    }
    // The app opens these itself, and what is wrong with a request is still told as it is.
    assert_eq!(code(&core, json!({"op": "item_open", "folder": folder, "item": site})), "invalid");
    assert_eq!(code(&core, json!({"op": "item_open", "folder": folder, "item": "none"})), "not_found");
    assert_eq!(made(&core, json!({"op": "folder_list"}))["folders"][0]["items"].as_array().unwrap().len(), 3, "nothing is lost");
}

#[test]
fn errors_keep_their_codes() {
    let dir = tempfile::tempdir().unwrap();
    let core = open(dir.path(), KEY);
    assert_eq!(code(&core, json!({"op": "folder_delete", "id": "none"})), "not_found");
    assert_eq!(code(&core, json!({"op": "folder_create", "name": "", "parent": null})), "invalid");
    let card = made(&core, json!({"op": "card_create", "title": "a", "body": "", "x": 0.0, "y": 0.0}));
    let save = json!({"op": "card_save", "id": card["id"], "rev": card["rev"], "title": "b", "body": ""});
    made(&core, save.clone());
    assert_eq!(code(&core, save), "conflict");
}

#[test]
fn a_request_that_does_not_read_is_answered_too() {
    let dir = tempfile::tempdir().unwrap();
    let core = open(dir.path(), KEY);
    for text in ["", "null", "{", "[]", r#"{"op":"no_such_thing"}"#, r#"{"op":"ping","more":1}"#, r#"{"op":"folder_create"}"#, "{\"op\":\"ping\"}\0"] {
        let answer: serde_json::Value = serde_json::from_str(&core.ask(text.into())).unwrap();
        assert_eq!(answer["error"]["code"], "invalid", "{text}");
        assert!(answer["error"]["message"].is_string() && answer.get("ok").is_none());
    }
    assert_eq!(ask(&core, json!({"op": "ping"}))["ok"]["version"], version());
}

#[test]
fn a_wrong_key_opens_nothing_and_harms_nothing() {
    let dir = tempfile::tempdir().unwrap();
    made(&open(dir.path(), KEY), json!({"op": "folder_create", "name": "a", "parent": null}));

    assert_eq!(refused(dir.path(), new_key()), "decrypt");
    assert_eq!(refused(dir.path(), vec![]), "key_missing", "the app has lost its key");
    assert_eq!(refused(dir.path(), vec![7; 31]), "invalid");

    assert_eq!(made(&open(dir.path(), KEY), json!({"op": "folder_list"}))["folders"][0]["name"], "a");
}

#[test]
fn no_key_and_no_data_is_a_mistake_of_the_app() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(refused(dir.path(), vec![]), "invalid");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn files_without_their_database_are_not_taken_for_a_new_start() {
    let dir = tempfile::tempdir().unwrap();
    let kept = dir.path().join("data.files");
    fs::create_dir(&kept).unwrap();
    open(&dir.path().join("other"), KEY); // a folder that is not there yet is made
    drop(open(dir.path(), KEY)); // and so is data next to an empty folder of files

    for name in ["data.fnq", "data.fnq-wal", "data.fnq-shm"] {
        let _ = fs::remove_file(dir.path().join(name));
    }
    fs::write(kept.join("0a"), "a picture").unwrap();
    assert_eq!(refused(dir.path(), KEY.to_vec()), "data_missing");
    assert!(!dir.path().join("data.fnq").exists(), "nothing new stands where the old data was");

    fs::write(dir.path().join("data.fnq"), "").unwrap();
    assert_eq!(refused(dir.path(), KEY.to_vec()), "data_missing");
    assert_eq!(fs::read(kept.join("0a")).unwrap(), b"a picture");
}

#[test]
fn something_else_in_the_place_of_the_data_stays_as_it_is() {
    let dir = tempfile::tempdir().unwrap();
    let broken = "this is no database ".repeat(500);
    fs::write(dir.path().join("data.fnq"), &broken).unwrap();
    assert_eq!(refused(dir.path(), KEY.to_vec()), "storage");
    assert_eq!(fs::read_to_string(dir.path().join("data.fnq")).unwrap(), broken);
}

#[test]
fn many_threads_ask_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let core = open(dir.path(), KEY);
    std::thread::scope(|s| {
        for n in 0..8 {
            let core = &core;
            s.spawn(move || (0..10).for_each(|i| drop(made(core, json!({"op": "folder_create", "name": format!("{n} {i}"), "parent": null})))));
        }
    });
    assert_eq!(made(&core, json!({"op": "folder_list"}))["folders"].as_array().unwrap().len(), 80);
}

#[test]
fn every_key_is_new() {
    let (a, b) = (new_key(), new_key());
    assert_eq!((a.len(), b.len()), (32, 32));
    assert_ne!(a, b);
    Core::open(tempfile::tempdir().unwrap().path().to_str().unwrap().into(), a).unwrap();
}

/// Books are read in a process that is shut in, and a phone has none for them yet.
#[cfg(not(any(target_os = "ios", target_os = "android")))]
#[test]
fn the_reader_of_books_is_not_inside() {
    let out = std::process::Command::new(env!("CARGO"))
        .args(["tree", "--offline", "--locked", "-p", "fnq-phone", "-e", "normal", "--prefix", "none"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .unwrap();
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("fnq-core"), "{}", String::from_utf8_lossy(&out.stderr));
    for name in ["fnq-book", "fnq-shut", "fnq-host"] {
        assert!(!text.contains(name), "{name} is linked");
    }
}
