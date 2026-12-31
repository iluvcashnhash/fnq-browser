use std::path::{Path, PathBuf};

use fnq_core::{Error, Result};
use fnq_core::vault::{SlotKind, Vault, new_password, new_recovery, slots, testing};
use fnq_core::vault_api::{IDLE_MS, VaultRequest, Way};
use serde_json::{Value, json};

mod common;
use common::{Env, PASSWORD};

#[test]
fn nothing_is_saved_until_the_code_is_typed_back() {
    let env = Env::empty();
    let code = env.code();
    assert!(!env.path().exists());
    assert!(matches!(env.call(json!({"op": "vault_confirm", "code": "nope"})), Err(Error::WrongCode)));
    assert!(!env.path().exists());
    env.call(json!({"op": "vault_confirm", "code": code.to_lowercase().replace('-', " ")})).unwrap();
    let status = env.call(json!({"op": "vault_status"})).unwrap();
    assert_eq!(status, json!({"exists": true, "unlocked": true, "touch": true, "password": false, "way": "touch"}));
    let files: Vec<_> = std::fs::read_dir(env.dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert!(files.iter().all(|f| !f.to_string_lossy().contains(".new")), "{files:?}");
}

#[test]
fn both_methods_open_the_vault_and_a_wrong_code_does_not() {
    let (env, code) = Env::ready();
    env.login("example.com", "pw");
    let lock = || env.call(json!({"op": "vault_lock"})).unwrap();
    lock();
    assert!(matches!(env.list(), Err(Error::Locked)));
    env.fake.cancel.set(true);
    assert_eq!(env.call(json!({"op": "vault_unlock"})).unwrap()["cancelled"], true);
    assert!(matches!(env.list(), Err(Error::Locked)));
    env.fake.cancel.set(false);
    env.call(json!({"op": "vault_unlock"})).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
    lock();
    let (other, _) = new_recovery().unwrap();
    assert!(matches!(env.call(json!({"op": "vault_unlock_code", "code": *other})), Err(Error::WrongCode)));
    assert!(matches!(env.call(json!({"op": "vault_unlock_code", "code": &code[1..]})), Err(Error::BadCode)));
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
}

#[test]
fn a_mac_without_touch_id_still_gets_a_vault() {
    let env = Env::empty();
    env.fake.no_enclave.set(true);
    let code = env.code();
    assert_eq!(env.call(json!({"op": "vault_confirm", "code": code})).unwrap()["touch"], false);
    assert!(matches!(env.call(json!({"op": "vault_unlock"})), Err(Error::NotFound)));
}

/// A computer without Touch ID, with a vault that opens with a password as well.
fn with_password() -> (Env, String) {
    let env = Env::empty();
    env.fake.way.set(Way::Password);
    let code = env.code();
    assert_eq!(env.call(json!({"op": "vault_confirm", "code": code})).unwrap()["touch"], false);
    env.call(json!({"op": "vault_set_password", "password": OWN})).unwrap();
    env.login("example.com", "pw");
    env.call(json!({"op": "vault_lock"})).unwrap();
    (env, code)
}

const OWN: &str = "Три зелёных чайника";

fn try_password(env: &Env, password: &str) -> Result<Value> {
    env.call(json!({"op": "vault_unlock_password", "password": password}))
}

#[test]
fn a_password_opens_the_vault_and_a_wrong_one_does_not() {
    let (env, code) = with_password();
    assert_eq!(env.call(json!({"op": "vault_status"})).unwrap(), json!({"exists": true, "unlocked": false, "touch": false, "password": true, "way": "password"}));
    assert!(matches!(try_password(&env, "Три зелёных чайникa"), Err(Error::WrongPassword)), "the last letter is Latin");
    assert!(matches!(env.list(), Err(Error::Locked)));
    try_password(&env, OWN).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
    env.call(json!({"op": "vault_lock"})).unwrap();
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
}

#[test]
fn a_new_password_retires_the_old_one() {
    let (env, _) = with_password();
    let new = json!({"op": "vault_set_password", "password": "seven Loud kettles"});
    assert!(matches!(env.call(new.clone()), Err(Error::Locked)), "only somebody who is in can change it");
    try_password(&env, OWN).unwrap();
    env.call(new).unwrap();
    env.call(json!({"op": "vault_lock"})).unwrap();
    assert!(matches!(try_password(&env, OWN), Err(Error::WrongPassword)));
    try_password(&env, "seven Loud kettles").unwrap();
    assert_eq!(slots(&env.path()).unwrap().len(), 2);
}

#[test]
fn a_password_that_is_easy_to_guess_is_refused() {
    let (env, _) = with_password();
    try_password(&env, OWN).unwrap();
    for weak in ["", "kettle", "12345678901234567890"] {
        assert!(matches!(env.call(json!({"op": "vault_set_password", "password": weak})), Err(Error::WeakPassword)), "{weak}");
    }
    env.call(json!({"op": "vault_lock"})).unwrap();
    try_password(&env, OWN).unwrap();
}

#[test]
fn a_copied_vault_does_not_open_with_the_password_elsewhere() {
    let (env, code) = with_password();
    for other in [None, Some(b"another computer".to_vec())] {
        *env.fake.computer.borrow_mut() = other;
        assert!(matches!(try_password(&env, OWN), Err(Error::OtherComputer)));
    }
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
}

#[test]
fn a_vault_with_a_password_moves_to_a_mac_and_back() {
    let (env, code) = with_password();
    // The Mac does not take the password for Touch ID, and Touch ID takes its place.
    env.fake.way.set(Way::Touch);
    let status = || env.call(json!({"op": "vault_status"})).unwrap();
    assert_eq!((status()["touch"].clone(), status()["way"].clone()), (json!(false), json!("touch")));
    assert!(matches!(env.call(json!({"op": "vault_unlock"})), Err(Error::NotFound)));
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert!(matches!(env.call(json!({"op": "vault_set_password", "password": OWN})), Err(Error::NotHere)));
    env.call(json!({"op": "vault_enable_touch"})).unwrap();
    assert_eq!((status()["touch"].clone(), status()["password"].clone()), (json!(true), json!(false)));
    env.call(json!({"op": "vault_lock"})).unwrap();
    env.call(json!({"op": "vault_unlock"})).unwrap();
    // And back.
    env.fake.way.set(Way::Password);
    assert!(matches!(env.call(json!({"op": "vault_enable_touch"})), Err(Error::NotHere)));
    env.call(json!({"op": "vault_set_password", "password": OWN})).unwrap();
    env.call(json!({"op": "vault_lock"})).unwrap();
    try_password(&env, OWN).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
}

#[test]
fn an_older_fnq_reads_the_slot_of_a_password() {
    let (env, _) = with_password();
    // It knows two kinds of slots and would not open a file with a third.
    let kinds: Vec<Value> = slots(&env.path()).unwrap().iter().map(|s| json!(s)["kind"].clone()).collect();
    assert!(kinds.iter().all(|k| k == "recovery" || k == "enclave"), "{kinds:?}");
    let blobs: Vec<Vec<u8>> = slots(&env.path()).unwrap().into_iter().filter_map(|s| if let SlotKind::Enclave { blob } = s.kind { Some(blob) } else { None }).collect();
    assert!(blobs.len() == 1 && blobs[0].starts_with(b"fnq password 1"));
    let file = std::fs::read(env.path()).unwrap();
    assert!(!file.windows(OWN.len()).any(|w| w == OWN.as_bytes()));
}

#[test]
fn a_new_code_retires_the_old_one_and_touch_id_keeps_working() {
    let (env, old) = Env::ready();
    env.login("example.com", "pw");
    let new = env.code();
    env.call(json!({"op": "vault_confirm", "code": new})).unwrap();
    env.call(json!({"op": "vault_lock"})).unwrap();
    assert!(matches!(env.call(json!({"op": "vault_unlock_code", "code": old})), Err(Error::WrongCode)));
    env.call(json!({"op": "vault_unlock"})).unwrap();
    assert_eq!(env.list().unwrap().len(), 1);
    env.call(json!({"op": "vault_lock"})).unwrap();
    env.call(json!({"op": "vault_unlock_code", "code": new})).unwrap();
}

#[test]
fn a_removed_method_cannot_open_the_new_file_and_a_code_always_remains() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v.fnq");
    assert!(matches!(Vault::create(&path, vec![testing::software_method()]), Err(Error::LastRecovery)));
    let (code, recovery) = new_recovery().unwrap();
    let mut vault = Vault::create(&path, vec![recovery, testing::software_method()]).unwrap();
    let before = slots(&path).unwrap();
    assert!(matches!(vault.replace(|_| true, vec![]), Err(Error::LastRecovery)));
    vault.replace(|k| matches!(k, fnq_core::vault::SlotKind::Enclave { .. }), vec![]).unwrap();
    drop(vault);
    assert_eq!(slots(&path).unwrap().len(), 1);
    // Even someone who kept the old slot gets a key that no longer fits.
    let old = before.iter().find(|s| matches!(s.kind, fnq_core::vault::SlotKind::Enclave { .. })).unwrap();
    let fnq_core::vault::SlotKind::Enclave { blob } = &old.kind else { unreachable!() };
    let shared = testing::software_agree(blob, &old.ephemeral);
    assert!(matches!(Vault::unlock(&path, old, &shared), Err(Error::Decrypt)));
    assert!(Vault::unlock_with_code(&path, &code).is_ok());
}

#[test]
fn an_interrupted_key_change_leaves_the_vault_readable() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v.fnq");
    let (code, recovery) = new_recovery().unwrap();
    let mut vault = Vault::create(&path, vec![recovery]).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TRIGGER stop BEFORE DELETE ON slots BEGIN SELECT RAISE(ABORT, 'power cut'); END").unwrap();
    assert!(vault.replace(|_| false, vec![]).is_err());
    assert!(vault.store.vault_items().is_ok(), "the open vault still works");
    drop(vault);
    assert!(Vault::unlock_with_code(&path, &code).unwrap().store.vault_items().is_ok());
}

#[test]
fn it_locks_itself_after_idle_time_even_through_sleep() {
    let (env, _) = Env::ready();
    env.fake.now.set(1_000 + IDLE_MS - 1);
    json!(env.list().unwrap());
    // Asking for the status is not a use.
    env.fake.now.set(1_000 + 2 * IDLE_MS);
    assert_eq!(env.call(json!({"op": "vault_status"})).unwrap()["unlocked"], false);
    assert!(matches!(env.list(), Err(Error::Locked)));
}

#[test]
fn logins_go_only_to_their_own_site() {
    let (env, _) = Env::ready();
    let id = env.login("https://www.example.com/login?x=1", "pw");
    let fill = |origin: &str| env.call(json!({"op": "vault_fill", "id": id, "origin": origin}));
    assert_eq!(fill("https://example.com").unwrap(), json!({"username": "ann", "password": "pw"}));
    for bad in ["http://example.com", "https://example.com:8443", "https://evil.example.com",
        "https://example.com.evil.test", "https://exаmple.com", "https://notexample.com"] {
        assert!(matches!(fill(bad), Err(Error::WrongSite)), "{bad}");
    }
    env.call(json!({"op": "vault_trash", "id": id})).unwrap();
    assert!(matches!(fill("https://example.com"), Err(Error::WrongSite)));
}

#[test]
fn lists_logs_and_files_carry_no_secrets() {
    let (env, code) = Env::ready();
    env.login("example.com", "SECRETPW");
    env.call(json!({"op": "vault_save", "title": "Card", "note": "SECRETNOTE",
        "data": {"kind": "card", "holder": "Ann", "number": "4111 1111 1111 1234", "month": "01", "year": "30"}})).unwrap();
    let list = json!(env.list().unwrap()).to_string();
    assert!(list.contains("•••• 1234"));
    for secret in ["SECRET", "41111111"] {
        assert!(!list.contains(secret));
    }
    let request: VaultRequest =
        serde_json::from_value(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert!(!format!("{request:?}").contains(&code));
    for entry in std::fs::read_dir(env.dir.path()).unwrap() {
        let bytes = std::fs::read(entry.unwrap().path()).unwrap();
        for secret in ["SECRET", "example.com", "ann", &code[..9]] {
            assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()), "{secret}");
        }
    }
}

#[test]
fn changed_passwords_are_kept_for_a_while() {
    let (env, _) = Env::ready();
    let id = env.login("example.com", "p0");
    for n in 1..=7 {
        env.call(json!({"op": "vault_save", "id": id, "title": "t", "note": "",
            "data": {"kind": "login", "sites": ["example.com"], "username": "ann", "password": format!("p{n}")}})).unwrap();
    }
    let item = env.call(json!({"op": "vault_get", "id": id})).unwrap();
    assert_eq!(item["data"]["password"], "p7");
    assert_eq!(item["data"]["old"], json!(["p6", "p5", "p4", "p3", "p2"]));
}

#[test]
fn erasing_needs_the_trash_first() {
    let (env, _) = Env::ready();
    let id = env.login("example.com", "pw");
    assert!(env.call(json!({"op": "vault_erase", "id": id})).is_err());
    env.call(json!({"op": "vault_trash", "id": id})).unwrap();
    env.call(json!({"op": "vault_erase", "id": id})).unwrap();
    assert!(matches!(env.call(json!({"op": "vault_get", "id": id})), Err(Error::NotFound)));
}

#[test]
fn import_reads_a_browser_export_once_and_can_delete_it() {
    let (env, _) = Env::ready();
    std::fs::write(&env.fake.csv, "\u{feff}name,url,username,password,note\n\
        Shop,https://shop.test/login,ann,\"a,\"\"b\nc\",hi\n\
        ,https://mail.test/,боб,пароль,\n\
        App,android://hash@com.app/,ann,x,\n").unwrap();
    let run = || env.call(json!({"op": "vault_import"}));
    assert_eq!(run().unwrap(), json!({"added": 2, "same": 0, "skipped": 1}));
    assert_eq!(run().unwrap(), json!({"added": 0, "same": 2, "skipped": 1}));
    let list = json!(env.list().unwrap());
    assert_eq!(list[0]["title"], "mail.test");
    let shop = env.call(json!({"op": "vault_get", "id": list[1]["id"]})).unwrap();
    assert_eq!(shop["data"]["password"], "a,\"b\nc");
    assert_eq!(shop["data"]["sites"], json!(["https://shop.test"]));
    env.call(json!({"op": "vault_import_cleanup"})).unwrap();
    assert!(!env.fake.csv.exists());
    assert!(matches!(env.call(json!({"op": "vault_import_cleanup"})), Err(Error::NotFound)));

    std::fs::write(&env.fake.csv, "a,b\n1,2\n").unwrap();
    assert!(matches!(run(), Err(Error::Invalid(_))));
}

#[test]
fn import_reads_the_files_of_safari_and_firefox() {
    let (env, _) = Env::ready();
    let run = |text: &str| {
        std::fs::write(&env.fake.csv, text).unwrap();
        env.call(json!({"op": "vault_import"}))
    };
    let safari = "Title,URL,Username,Password,Notes,OTPAuth\n\
        Shop,https://shop.test/,ann,pw,hi,otpauth://totp/Shop:ann?secret=GEZDGNBVGY3TQOJQ&issuer=Shop\n\
        Mail,https://mail.test/,ann,pw2,,\n";
    assert_eq!(run(safari).unwrap(), json!({"added": 2, "same": 0, "skipped": 0}));
    let list = json!(env.list().unwrap());
    assert_eq!([&list[0]["title"], &list[1]["title"]], ["Mail", "Shop"]);
    let shop = env.call(json!({"op": "vault_get", "id": list[1]["id"]})).unwrap();
    assert_eq!(shop["note"], "hi");
    assert!(shop["data"]["otp"].as_str().unwrap().contains("GEZDGNBVGY3TQOJQ"), "the code would be lost: {shop}");

    let firefox = "\"url\",\"username\",\"password\",\"httpRealm\",\"formActionOrigin\",\"guid\"\n\
        \"https://fox.test\",\"ann\",\"pw3\",,\"https://fox.test\",\"{1}\"\n";
    assert_eq!(run(firefox).unwrap()["added"], 1);

    let cards = r#"{"metadata": {"data_type": "payment_cards", "schema_version": 1}, "payment_cards": [
        {"card_number": "4111111111111111", "card_name": "Trips", "cardholder_name": "ANN LEE",
         "card_expiration_month": 3, "card_expiration_year": 2031, "card_last_used_time_usec": 1722730594744987},
        {"card_number": "5555555555554444"}, {"card_number": "not a card"}]}"#;
    assert_eq!(run(cards).unwrap(), json!({"added": 2, "same": 0, "skipped": 1}));
    assert_eq!(run(cards).unwrap(), json!({"added": 0, "same": 2, "skipped": 1}));
    let list = json!(env.list().unwrap());
    let trips = list.as_array().unwrap().iter().find(|i| i["title"] == "Trips").unwrap();
    let card = env.call(json!({"op": "vault_get", "id": trips["id"]})).unwrap();
    assert_eq!(card["data"]["number"], "4111111111111111");
    assert_eq!([&card["data"]["holder"], &card["data"]["month"], &card["data"]["year"]], ["ANN LEE", "03", "2031"]);
    assert!(matches!(run(r#"{"bookmarks": []}"#), Err(Error::Invalid(_))));
}

#[test]
fn copying_goes_through_the_system_not_the_page() {
    let (env, _) = Env::ready();
    let id = env.login("example.com", "pw");
    assert_eq!(env.call(json!({"op": "vault_copy", "id": id, "field": "password"})).unwrap(), Value::Null);
    assert_eq!(*env.fake.copied.borrow(), "pw");
}

#[test]
fn generated_passwords_are_long_varied_and_unique() {
    let made: std::collections::HashSet<String> = (0..200).map(|_| new_password().unwrap().to_string()).collect();
    assert_eq!(made.len(), 200);
    for p in made {
        assert_eq!(p.len(), 20);
        assert!(p.chars().any(|c| c.is_ascii_uppercase()) && p.chars().any(|c| c.is_ascii_digit()));
        assert!(!p.contains(['O', '0', 'l', 'I', '1']));
    }
}

/* ---------- found by review ---------- */

#[test]
fn a_second_profile_cannot_write_with_a_replaced_key() {
    let (a, code) = Env::ready();
    let b = a.other_profile();
    b.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    let new = a.code();
    a.call(json!({"op": "vault_confirm", "code": new})).unwrap();
    let save = json!({"op": "vault_save", "id": null, "title": "x", "note": "",
        "data": {"kind": "login", "sites": [], "username": "u", "password": "p"}});
    assert!(matches!(b.call(save), Err(Error::Locked)));
    a.login("example.com", "pw");
    assert_eq!(a.list().unwrap().len(), 1);
    b.call(json!({"op": "vault_unlock_code", "code": new})).unwrap();
    assert_eq!(b.list().unwrap().len(), 1);
}

#[test]
fn import_never_shortens_or_hides_anything() {
    let (env, _) = Env::ready();
    let long = "n".repeat(3000);
    let run = |rows: &str| {
        std::fs::write(&env.fake.csv, format!("name,url,username,password,note\n{rows}")).unwrap();
        env.call(json!({"op": "vault_import"})).unwrap()
    };
    assert_eq!(run(&format!("S,https://s.test,a,p,{long}\n"))["added"], 1);
    let id = env.list().unwrap()[0]["id"].clone();
    assert_eq!(env.call(json!({"op": "vault_get", "id": id})).unwrap()["note"], long);
    assert_eq!(run("S,https://s.test,a,p,other note\n")["added"], 1);
    env.call(json!({"op": "vault_trash", "id": id})).unwrap();
    assert_eq!(run(&format!("S,https://s.test,a,p,{long}\n"))["added"], 1, "a trashed twin does not count");
    assert_eq!(run(&format!("S,https://s.test,a,p,{}\n", "n".repeat(10_001)))["skipped"], 1);
}

#[test]
fn confirming_twice_makes_one_vault() {
    let env = Env::empty();
    let code = env.code();
    env.call(json!({"op": "vault_confirm", "code": code})).unwrap();
    assert!(matches!(env.call(json!({"op": "vault_confirm", "code": code})), Err(Error::NotFound)));
    // Another process that finishes first keeps its vault.
    let late = Env::empty();
    let code = late.code();
    let path = late.path();
    *late.fake.meanwhile.borrow_mut() = Some(Box::new(move || std::fs::write(&path, "theirs").unwrap()));
    assert!(matches!(late.call(json!({"op": "vault_confirm", "code": code})), Err(Error::Exists)));
    assert_eq!(std::fs::read(late.path()).unwrap(), b"theirs");
}

#[test]
fn a_swapped_public_key_gets_nothing() {
    let (env, code) = Env::ready();
    let (evil, method) = new_recovery().unwrap();
    let db = rusqlite::Connection::open(env.path()).unwrap();
    let (id, text): (String, String) = db
        .query_row("SELECT id, json FROM slots WHERE json LIKE '%recovery%'", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    let mut slot: Value = serde_json::from_str(&text).unwrap();
    slot["public"] = json!(method.public);
    db.execute("UPDATE slots SET json = ?2 WHERE id = ?1", [id, slot.to_string()]).unwrap();
    drop(db);
    env.call(json!({"op": "vault_enable_touch"})).unwrap();
    env.call(json!({"op": "vault_lock"})).unwrap();
    assert!(matches!(env.call(json!({"op": "vault_unlock_code", "code": *evil})), Err(Error::WrongCode)));
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
}

#[test]
fn a_lock_during_touch_id_wins() {
    let (env, _) = Env::ready();
    env.call(json!({"op": "vault_lock"})).unwrap();
    let env: &'static Env = Box::leak(Box::new(env));
    *env.fake.meanwhile.borrow_mut() = Some(Box::new(|| env.session.lock().unwrap().lock()));
    assert!(matches!(env.call(json!({"op": "vault_unlock"})), Err(Error::Locked)));
    assert_eq!(env.call(json!({"op": "vault_status"})).unwrap()["unlocked"], false);
    env.call(json!({"op": "vault_unlock"})).unwrap();
}

#[test]
fn other_requests_during_touch_id_do_not_lock_the_vault() {
    let (env, _) = Env::ready();
    let env: &'static Env = Box::leak(Box::new(env));
    *env.fake.meanwhile.borrow_mut() = Some(Box::new(|| {
        env.fake.now.set(env.fake.now.get() + 50);
        env.list().unwrap();
    }));
    env.call(json!({"op": "vault_enable_touch"})).unwrap();
    env.fake.now.set(env.fake.now.get() - 20); // a small clock correction
    env.list().unwrap();
}

#[test]
fn every_way_of_closing_is_reported_once() {
    let (env, _) = Env::ready();
    let closed = || env.session.lock().unwrap().take_closed();
    assert!(!closed());
    env.call(json!({"op": "vault_lock"})).unwrap();
    assert!(closed() && !closed());
    env.call(json!({"op": "vault_unlock"})).unwrap();
    env.fake.now.set(env.fake.now.get() + IDLE_MS);
    assert!(env.list().is_err());
    assert!(closed());
}

#[test]
fn typing_keeps_the_vault_open() {
    let (env, _) = Env::ready();
    for _ in 0..4 {
        env.fake.now.set(env.fake.now.get() + IDLE_MS - 1);
        env.call(json!({"op": "vault_stay"})).unwrap();
    }
    env.list().unwrap();
}

#[test]
fn thousands_of_logins_come_in_pages() {
    let (env, _) = Env::ready();
    let mut csv = String::from("name,url,username,password\n");
    for n in 0..6000 {
        csv += &format!("Service number {n},https://service-{n}.example.com/login,person{n}@example.com,pw{n}\n");
    }
    std::fs::write(&env.fake.csv, csv).unwrap();
    env.call(json!({"op": "vault_import"})).unwrap();
    let first = env.call(json!({"op": "vault_list", "offset": 0})).unwrap();
    assert!(first.to_string().len() < 1_000_000 && !first["next"].is_null());
    assert_eq!(env.list().unwrap().len(), 6000);
}

#[test]
fn leftover_logs_of_a_deleted_vault_do_no_harm() {
    let (old, _) = Env::ready();
    old.login("example.com", "pw");
    let env = Env::empty();
    for tail in ["-wal", "-shm"] {
        std::fs::copy(old.dir.path().join(format!("vault.fnq{tail}")), env.dir.path().join(format!("vault.fnq{tail}"))).unwrap();
    }
    let code = env.code();
    env.call(json!({"op": "vault_confirm", "code": code})).unwrap();
    env.call(json!({"op": "vault_lock"})).unwrap();
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    assert_eq!(env.list().unwrap().len(), 0);
}

#[test]
fn agents_get_names_only_and_do_not_keep_the_vault_open() {
    let (env, _) = Env::ready();
    let id = env.login("https://example.com", "hunter2hunter2");
    env.call(json!({"op": "vault_save", "title": "Bank", "note": "",
        "data": {"kind": "card", "holder": "Ann", "number": "4111111111111111", "month": "1", "year": "2030"}})).unwrap();
    env.fake.now.set(env.fake.now.get() + IDLE_MS - 1);
    let names = env.call(json!({"op": "vault_names", "offset": 0})).unwrap();
    assert_eq!(names["logins"].as_array().unwrap().len(), 1);
    assert_eq!(names["logins"][0]["id"], json!(id));
    for hidden in ["ann", "hunter2", "4111", "Bank"] {
        assert!(!names.to_string().contains(hidden), "{hidden}");
    }
    env.fake.now.set(env.fake.now.get() + 1);
    assert!(matches!(env.call(json!({"op": "vault_names", "offset": 0})), Err(Error::Locked)));
}

#[test]
fn one_time_codes_are_kept_shown_and_copied_without_their_key() {
    let (env, _) = Env::ready();
    let save = |otp: &str| {
        env.call(json!({"op": "vault_save", "title": "", "note": "",
            "data": {"kind": "login", "sites": ["a.example"], "username": "ann", "password": "x", "otp": otp}}))
    };
    assert!(matches!(save("not a key!"), Err(Error::BadSetup)));
    let key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    let item = save(&format!(" {key} ")).unwrap();
    assert_eq!(item["otp"], true);
    env.fake.now.set(59_000);
    let id = &item["id"];
    assert_eq!(env.call(json!({"op": "vault_code", "id": id})).unwrap(), json!({"code": "287082", "left": 1}));
    env.call(json!({"op": "vault_copy", "id": id, "field": "code"})).unwrap();
    assert_eq!(*env.fake.copied.borrow(), "287082");
    assert!(!json!(env.list().unwrap()).to_string().contains(key));
    assert!(matches!(env.call(json!({"op": "vault_code", "id": env.login("b.example", "y")})), Err(Error::BadSetup)));
}

#[test]
fn weak_and_repeated_passwords_are_pointed_out() {
    let (env, _) = Env::ready();
    let strong = new_password().unwrap();
    for (site, password) in [("a", "summer2024"), ("b", "correct horse battery staple"), ("c", &strong), ("d", "Vx7#pQ!m2Lz9rT"), ("e", "Vx7#pQ!m2Lz9rT"), ("f", "")] {
        env.login(&format!("{site}.example"), password);
    }
    let twice = env.login("g.example", &strong);
    env.call(json!({"op": "vault_trash", "id": twice})).unwrap();
    let risks: Vec<Value> = env.list().unwrap().into_iter().filter(|i| i["trashed"] == false).map(|i| i["risk"].clone()).collect();
    assert_eq!(json!(risks), json!(["weak", null, null, "reused", "reused", null]));
}

/* ---------- other browsers ---------- */

fn sealed_with(password: &str, plain: &[u8]) -> Vec<u8> {
    use cbc::cipher::{BlockEncryptMut, KeyIvInit, block_padding::Pkcs7};
    let mut key = [0u8; 16];
    pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password.as_bytes(), b"saltysalt", 1003, &mut key);
    let mut body = [plain, &[0; 16]].concat(); // with room for the padding
    let cipher = cbc::Encryptor::<aes::Aes128>::new(&key.into(), &[b' '; 16].into());
    [b"v10", cipher.encrypt_padded_mut::<Pkcs7>(&mut body, plain.len()).unwrap()].concat()
}

fn sealed(plain: &str) -> Vec<u8> {
    sealed_with(PASSWORD, plain.as_bytes())
}

/// Tables as Chromium makes them.
const LOGINS: &str = "
    CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE logins (origin_url VARCHAR NOT NULL, action_url VARCHAR, username_element VARCHAR,
        username_value VARCHAR, password_element VARCHAR, password_value BLOB, submit_element VARCHAR,
        signon_realm VARCHAR NOT NULL, date_created INTEGER NOT NULL, blacklisted_by_user INTEGER NOT NULL,
        scheme INTEGER NOT NULL, password_type INTEGER, times_used INTEGER, form_data BLOB, display_name VARCHAR,
        icon_url VARCHAR, federation_url VARCHAR, id INTEGER PRIMARY KEY AUTOINCREMENT, date_last_used INTEGER NOT NULL DEFAULT 0,
        UNIQUE (origin_url, username_element, username_value, password_element, signon_realm));";
const NOTES: &str = "
    CREATE TABLE password_notes (id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_id INTEGER NOT NULL REFERENCES logins ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
        key VARCHAR NOT NULL, value BLOB, date_created INTEGER NOT NULL, confidential INTEGER, UNIQUE (parent_id, key));";
const CARDS: &str = "
    CREATE TABLE credit_cards (guid VARCHAR PRIMARY KEY, name_on_card VARCHAR, expiration_month INTEGER,
        expiration_year INTEGER, card_number_encrypted BLOB, date_modified INTEGER NOT NULL DEFAULT 0,
        origin VARCHAR DEFAULT '', use_count INTEGER NOT NULL DEFAULT 0, use_date INTEGER NOT NULL DEFAULT 0,
        billing_address_id VARCHAR, nickname VARCHAR);
    CREATE TABLE local_stored_cvc (guid VARCHAR PRIMARY KEY NOT NULL, value_encrypted VARCHAR NOT NULL, last_updated_timestamp INTEGER NOT NULL);
    CREATE TABLE masked_credit_cards (id VARCHAR, name_on_card VARCHAR, network VARCHAR, last_four VARCHAR,
        exp_month INTEGER DEFAULT 0, exp_year INTEGER DEFAULT 0, bank_name VARCHAR, nickname VARCHAR);";

impl Env {
    /// A profile of a made-up browser, with a name in `Local State`.
    fn profile(&self, folder: &str, dir: &str, name: &str) -> PathBuf {
        let root = self.fake.home.join("Library/Application Support").join(folder);
        std::fs::create_dir_all(root.join(dir)).unwrap();
        let mut state: Value =
            std::fs::read(root.join("Local State")).map_or(json!({}), |b| serde_json::from_slice(&b).unwrap());
        state["profile"]["info_cache"][dir] = json!({"name": name, "user_name": "ann@example.com"});
        std::fs::write(root.join("Local State"), state.to_string()).unwrap();
        root.join(dir)
    }
    fn chrome(&self) -> PathBuf {
        self.profile("Google/Chrome", "Default", "Ann")
    }
    fn sources(&self) -> Vec<Value> {
        self.call(json!({"op": "vault_browsers"})).unwrap()["sources"].as_array().unwrap().clone()
    }
    fn take(&self, source: &str, passwords: bool, cards: bool) -> Result<Value> {
        let done = self.call(json!({"op": "vault_browser_import", "source": source, "passwords": passwords, "cards": cards}));
        let left: Vec<_> = std::fs::read_dir(self.dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert!(left.iter().all(|n| !n.to_string_lossy().starts_with("browser-copy")), "{left:?}");
        done
    }
    /// Everything of one kind in the vault, by title.
    fn items(&self) -> Vec<Value> {
        let get = |i: &Value| self.call(json!({"op": "vault_get", "id": i["id"]})).unwrap();
        self.list().unwrap().iter().map(get).collect()
    }
}

fn database(path: PathBuf, tables: &str) -> rusqlite::Connection {
    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch(tables).unwrap();
    db
}

fn add_login(db: &rusqlite::Connection, site: &str, user: &str, password: &[u8], never: bool) -> i64 {
    db.execute(
        "INSERT INTO logins (origin_url, username_element, username_value, password_element, password_value, signon_realm, date_created, blacklisted_by_user, scheme)
         VALUES (?1, 'u', ?2, 'p', ?3, ?1, 13300000000000000, ?4, 0)",
        rusqlite::params![site, user, password, never],
    )
    .unwrap();
    db.last_insert_rowid()
}

fn add_note(db: &rusqlite::Connection, login: i64, key: &str, note: &[u8]) {
    db.execute("INSERT INTO password_notes (parent_id, key, value, date_created) VALUES (?1, ?2, ?3, 1)", rusqlite::params![login, key, note]).unwrap();
}

fn add_card(db: &rusqlite::Connection, guid: &str, date: (i64, i64), number: &[u8], nickname: &str) {
    db.execute(
        "INSERT INTO credit_cards (guid, name_on_card, expiration_month, expiration_year, card_number_encrypted, nickname) VALUES (?1, 'Ann Example', ?2, ?3, ?4, ?5)",
        rusqlite::params![guid, date.0, date.1, number, nickname],
    )
    .unwrap();
}

/// Every file below a folder with its bytes.
fn files(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut out = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            out.extend(files(&path));
        } else {
            out.insert(path.clone(), std::fs::read(path).unwrap());
        }
    }
    out
}

#[test]
fn browsers_are_listed_without_asking_for_a_key() {
    let env = Env::empty();
    assert_eq!(env.sources(), Vec::<Value>::new());
    let chrome = env.chrome();
    let work = env.profile("Google/Chrome", "Profile 1", "Работа");
    env.profile("net.imput.helium", "Default", "");
    let db = database(chrome.join("Login Data"), LOGINS);
    add_login(&db, "https://a.test/", "ann", &sealed("x"), false);
    add_login(&db, "https://never.test/", "", b"", true);
    add_login(&db, "https://with-google.test/", "ann", b"", false);
    add_login(&database(chrome.join("Login Data For Account"), LOGINS), "https://b.test/", "ann", &sealed("x"), false);
    let db = database(chrome.join("Web Data"), CARDS);
    add_card(&db, "1", (1, 2030), &sealed("4111111111111111"), "");
    db.execute("INSERT INTO masked_credit_cards (id, last_four) VALUES ('s', '1234')", []).unwrap();
    std::fs::write(work.join("Login Data"), "not a database, and long enough to be looked at").unwrap();
    // A locked vault, or none at all, is no obstacle: there are no secrets in the answer.
    let list = env.sources();
    assert_eq!(list, [
        json!({"id": "chrome/Default", "browser": "Google Chrome", "profile": "Ann", "logins": 2, "cards": 1, "masked": 1}),
        json!({"id": "chrome/Profile 1", "browser": "Google Chrome", "profile": "Работа", "logins": null, "cards": null, "masked": null}),
        json!({"id": "helium/Default", "browser": "Helium", "profile": "Default", "logins": 0, "cards": 0, "masked": 0}),
    ]);
    assert!(env.fake.asked.borrow().is_empty());
    assert!(matches!(env.take("chrome/Default", true, true), Err(Error::NotFound | Error::Locked)));
    assert!(env.fake.asked.borrow().is_empty(), "macOS must not ask in vain");
}

#[test]
fn passwords_and_cards_come_straight_from_a_browser() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    let db = database(chrome.join("Login Data"), &format!("{LOGINS}{NOTES}"));
    let shop = add_login(&db, "https://shop.test/login?next=1", "ann", &sealed("пароль, \"1\""), false);
    add_note(&db, shop, "", &sealed("two\nlines"));
    add_note(&db, shop, "PasswordBackup", &sealed("the old one"));
    add_login(&db, "https://never.test/", "", b"", true);
    add_login(&db, "https://with-google.test/", "ann", b"", false);
    add_login(&db, "https://with-other.test/", "ann", &sealed(""), false);
    add_login(&db, "android://hash@com.app/", "ann", &sealed("x"), false);
    add_login(&database(chrome.join("Login Data For Account"), LOGINS), "https://mail.test/", "bob", &sealed("pw"), false);
    let db = database(chrome.join("Web Data"), CARDS);
    add_card(&db, "1", (3, 2031), &sealed("4111111111111111"), "Food");
    add_card(&db, "2", (0, 0), &sealed("5500 0000 0000 0004"), "");
    add_card(&db, "3", (1, 2030), &sealed("4111x11111111111"), "");
    add_card(&db, "4", (1, 2030), &sealed("1234"), "");
    db.execute_batch("INSERT INTO masked_credit_cards (id, last_four) VALUES ('a', '1234'), ('b', '5678');
        INSERT INTO local_stored_cvc VALUES ('1', 'x', 1)").unwrap();
    let done = env.take("chrome/Default", true, true).unwrap();
    assert_eq!(done, json!({
        "passwords": {"added": 2, "same": 0, "skipped": 1},
        "cards": {"added": 2, "same": 0, "skipped": 2, "masked": 2},
    }));
    assert_eq!(*env.fake.asked.borrow(), ["Chrome Safe Storage/Chrome"], "one question for both kinds");
    let items = env.items();
    let titles: Vec<_> = items.iter().map(|i| i["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Ann Example", "Food", "mail.test", "shop.test"]);
    assert_eq!(items[0]["data"], json!({"kind": "card", "holder": "Ann Example", "number": "5500000000000004", "month": "", "year": ""}));
    assert_eq!(items[1]["data"], json!({"kind": "card", "holder": "Ann Example", "number": "4111111111111111", "month": "03", "year": "2031"}));
    assert_eq!(items[3]["data"]["sites"], json!(["https://shop.test"]));
    assert_eq!((&items[3]["data"]["username"], &items[3]["data"]["password"]), (&json!("ann"), &json!("пароль, \"1\"")));
    assert_eq!(items[3]["note"], "two\nlines");

    // Again: nothing new. A twin in the trash does not count, and neither does one typed by hand in another way.
    assert_eq!(env.take("chrome/Default", true, true).unwrap(), json!({
        "passwords": {"added": 0, "same": 2, "skipped": 1},
        "cards": {"added": 0, "same": 2, "skipped": 2, "masked": 2},
    }));
    env.call(json!({"op": "vault_trash", "id": items[1]["id"]})).unwrap();
    env.call(json!({"op": "vault_save", "title": "By hand", "note": "mine",
        "data": {"kind": "card", "holder": "", "number": "4111 1111 1111 1111", "month": "3", "year": "31"}})).unwrap();
    env.call(json!({"op": "vault_trash", "id": items[2]["id"]})).unwrap();
    let done = env.take("chrome/Default", true, true).unwrap();
    assert_eq!((&done["passwords"]["added"], &done["cards"]["added"]), (&json!(1), &json!(0)));
}

#[test]
fn only_what_was_chosen_is_taken() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    add_login(&database(chrome.join("Login Data"), LOGINS), "https://a.test/", "ann", &sealed("pw"), false);
    let db = database(chrome.join("Web Data"), CARDS);
    db.execute("INSERT INTO masked_credit_cards (id, last_four) VALUES ('s', '1234')", []).unwrap();
    assert!(matches!(env.take("chrome/Default", false, false), Err(Error::Invalid(_))));
    assert_eq!(env.take("chrome/Default", false, true).unwrap(),
        json!({"passwords": null, "cards": {"added": 0, "same": 0, "skipped": 0, "masked": 1}}));
    assert!(env.fake.asked.borrow().is_empty(), "nothing there needs the key");
    assert_eq!(env.take("chrome/Default", true, false).unwrap(),
        json!({"passwords": {"added": 1, "same": 0, "skipped": 0}, "cards": null}));
}

#[test]
fn a_twin_from_a_csv_file_is_recognized() {
    let (env, _) = Env::ready();
    std::fs::write(&env.fake.csv, "name,url,username,password,note\nShop,https://shop.test/login,ann,pw,hi\n").unwrap();
    env.call(json!({"op": "vault_import"})).unwrap();
    let db = database(env.chrome().join("Login Data"), &format!("{LOGINS}{NOTES}"));
    let shop = add_login(&db, "https://shop.test/login", "ann", &sealed("pw"), false);
    add_note(&db, shop, "", &sealed("hi"));
    assert_eq!(env.take("chrome/Default", true, false).unwrap()["passwords"], json!({"added": 0, "same": 1, "skipped": 0}));
}

#[test]
fn a_refusal_or_a_wrong_key_brings_nothing() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    let db = database(chrome.join("Login Data"), &format!("{LOGINS}{NOTES}"));
    for n in 0..300 {
        add_login(&db, "https://a.test/", &format!("ann{n}"), &sealed(&format!("password {n}")), false);
    }
    add_card(&database(chrome.join("Web Data"), CARDS), "1", (1, 2030), &sealed("4111111111111111"), "");
    env.fake.browser_password.set(None);
    let refused = env.take("chrome/Default", true, true).unwrap_err();
    assert_eq!(refused.code(), "browser_key_denied");
    env.fake.browser_password.set(Some("another password"));
    assert_eq!(env.take("chrome/Default", true, true).unwrap(), json!({
        "passwords": {"added": 0, "same": 0, "skipped": 300},
        "cards": {"added": 0, "same": 0, "skipped": 1, "masked": 0},
    }));
    assert_eq!(env.list().unwrap().len(), 0);
}

#[test]
fn what_cannot_be_read_is_counted_and_left_out() {
    let (env, _) = Env::ready();
    let db = database(env.chrome().join("Login Data"), &format!("{LOGINS}{NOTES}"));
    let good = sealed("pw");
    let mut other_version = good.clone();
    other_version[2] = b'1';
    let odd: [&[u8]; 6] = [&other_version, b"v10", b"plain text", &good[..18], &good[..10], &sealed_with(PASSWORD, &[0xff, 0xfe])];
    for (n, bad) in odd.iter().enumerate() {
        add_login(&db, &format!("https://{n}.test/"), "ann", bad, false);
    }
    let noted = add_login(&db, "https://noted.test/", "ann", &good, false);
    add_note(&db, noted, "", b"v11 something");
    add_login(&db, "https://long.test/", "ann", &sealed(&"x".repeat(10_001)), false);
    add_login(&db, "https://good.test/", "ann", &good, false);
    assert_eq!(env.take("chrome/Default", true, false).unwrap()["passwords"], json!({"added": 1, "same": 0, "skipped": 8}));
    assert_eq!(env.list().unwrap()[0]["title"], "good.test");
}

#[test]
fn a_running_browser_is_not_disturbed() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    // Held open and locked, with the newest entries only in the log, as in a browser that is running.
    let db = database(chrome.join("Login Data"), &format!("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; {LOGINS}"));
    add_login(&db, "https://log.test/", "ann", &sealed("pw"), false);
    let cards = database(chrome.join("Web Data"), &format!("PRAGMA locking_mode = EXCLUSIVE; {CARDS}"));
    add_card(&cards, "1", (1, 2030), &sealed("4111111111111111"), "");
    assert!(std::fs::metadata(chrome.join("Login Data-wal")).unwrap().len() > 0);
    let before = files(&env.fake.home);
    assert_eq!((&env.sources()[0]["logins"], &env.sources()[0]["cards"]), (&json!(1), &json!(1)));
    let done = env.take("chrome/Default", true, true).unwrap();
    assert_eq!((&done["passwords"]["added"], &done["cards"]["added"]), (&json!(1), &json!(1)));
    assert!(files(&env.fake.home) == before, "the browser's files stay as they were, and no new ones appear");
}

#[test]
fn a_change_that_was_cut_off_is_not_taken() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    let db = database(chrome.join("Login Data"), LOGINS);
    add_login(&db, "https://kept.test/", "ann", &sealed("pw"), false);
    let before = std::fs::read(chrome.join("Login Data")).unwrap();
    // The unfinished change is on the disk already, and only the journal knows the way back.
    db.execute_batch("BEGIN; UPDATE logins SET password_value = x'00'").unwrap();
    db.cache_flush().unwrap();
    assert!(std::fs::read(chrome.join("Login Data")).unwrap() != before);
    assert_eq!(env.take("chrome/Default", true, false).unwrap()["passwords"], json!({"added": 1, "same": 0, "skipped": 0}));
    db.execute_batch("ROLLBACK").unwrap();
}

#[test]
fn older_versions_with_fewer_tables_work_too() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    add_login(&database(chrome.join("Login Data"), LOGINS), "https://a.test/", "ann", &sealed("pw"), false);
    database(chrome.join("Login Data For Account"), "CREATE TABLE meta(key LONGVARCHAR, value LONGVARCHAR)");
    let db = database(chrome.join("Web Data"), "CREATE TABLE credit_cards (guid VARCHAR PRIMARY KEY, name_on_card VARCHAR,
        expiration_month INTEGER, expiration_year INTEGER, card_number_encrypted BLOB, date_modified INTEGER NOT NULL DEFAULT 0)");
    db.execute("INSERT INTO credit_cards VALUES ('1', 'Ann', 12, 2029, ?1, 0)", [sealed("4111111111111111")]).unwrap();
    assert_eq!(env.take("chrome/Default", true, true).unwrap(), json!({
        "passwords": {"added": 1, "same": 0, "skipped": 0},
        "cards": {"added": 1, "same": 0, "skipped": 0, "masked": 0},
    }));
    let opera = env.profile("com.operasoftware.Opera", "", "");
    add_login(&database(opera.join("Login Data"), LOGINS), "https://o.test/", "ann", &sealed("pw"), false);
    assert_eq!(env.sources()[1]["id"], "opera", "it used to keep its only profile right in its folder");
    assert_eq!(env.take("opera", true, false).unwrap()["passwords"]["added"], 1);
}

#[test]
fn only_a_listed_id_counts() {
    let (env, _) = Env::ready();
    let chrome = env.chrome();
    add_login(&database(chrome.join("Login Data"), LOGINS), "https://a.test/", "ann", &sealed("pw"), false);
    // Even a browser's own list must not lead out of its folder.
    let outside = env.profile("Google/Chrome", "../Elsewhere", "Outside");
    add_login(&database(outside.join("Login Data"), LOGINS), "https://b.test/", "ann", &sealed("pw"), false);
    env.profile("Google/Chrome", "Default/.", "Twice");
    assert_eq!(env.sources().len(), 1);
    for id in ["", "chrome", "chrome/", "chrome/Profile 9", "chrome/../Elsewhere", "chrome/Default/../Default", "chrome/Default/",
        "chrome/Default/.", "../Chrome/Default", "firefox/Default", chrome.to_str().unwrap()] {
        assert!(matches!(env.take(id, true, true), Err(Error::NotFound)), "{id}");
    }
    assert!(env.fake.asked.borrow().is_empty());
}

#[test]
fn a_damaged_file_is_an_error_of_its_own() {
    let (env, _) = Env::ready();
    std::fs::write(env.chrome().join("Login Data"), "not a database, and long enough to be looked at").unwrap();
    assert_eq!(env.take("chrome/Default", true, false).unwrap_err().code(), "browser_files");
    assert!(env.fake.asked.borrow().is_empty());
}

#[test]
fn a_lock_while_macos_asks_wins() {
    let (env, _) = Env::ready();
    add_login(&database(env.chrome().join("Login Data"), LOGINS), "https://a.test/", "ann", &sealed("pw"), false);
    let env: &'static Env = Box::leak(Box::new(env));
    *env.fake.meanwhile.borrow_mut() = Some(Box::new(|| env.session.lock().unwrap().lock()));
    assert!(matches!(env.take("chrome/Default", true, false), Err(Error::Locked)));
    env.call(json!({"op": "vault_unlock"})).unwrap();
    assert_eq!(env.list().unwrap().len(), 0);
}
