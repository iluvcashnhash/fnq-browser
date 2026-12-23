//! A password that waits for the owner's answer after a sign-in.

use fnq_core::Error;
use fnq_core::vault_api::{HOLD_MS, IDLE_MS, VaultRequest};
use serde_json::{Value, json};

mod common;
use common::Env;

const SITE: &str = "https://a.example";

fn add(env: &Env, site: &str, name: &str, password: &str) -> String {
    env.call(json!({"op": "vault_save", "title": format!("{name} title"), "note": "my note",
        "data": {"kind": "login", "sites": [site], "username": name, "password": password}}))
        .unwrap()["id"].as_str().unwrap().into()
}
fn hold(env: &Env, site: &str, name: &str, password: &str) -> String {
    env.call(json!({"op": "vault_hold", "site": site, "username": name, "password": password, "fresh": false}))
        .unwrap()["offer"].as_str().unwrap().into()
}
fn offer(env: &Env, id: &str) -> fnq_core::Result<Value> {
    env.call(json!({"op": "vault_offer", "offer": id}))
}
fn ask(env: &Env, site: &str, name: &str, password: &str) -> (Value, usize) {
    let said = offer(env, &hold(env, site, name, password)).unwrap();
    (said["ask"].clone(), said["logins"].as_array().unwrap().len())
}
fn keep(env: &Env, id: &str, login: Option<&str>, name: &str) -> fnq_core::Result<Value> {
    env.call(json!({"op": "vault_keep", "offer": id, "login": login, "username": name}))
}
fn data(env: &Env, id: &str) -> Value {
    env.call(json!({"op": "vault_get", "id": id})).unwrap()
}

#[test]
fn every_row_of_the_table() {
    let (env, _) = Env::ready();
    assert_eq!(ask(&env, SITE, "ann", "one"), (json!("save"), 0));
    let ann = add(&env, SITE, "Ann@x.com", "one");
    assert_eq!(ask(&env, SITE, " ann@X.com ", "one"), (json!("none"), 0));
    assert_eq!(ask(&env, SITE, "ann@x.com", "two"), (json!("update"), 1));
    assert_eq!(ask(&env, "https://www.a.example/login?x=1", "ann@x.com", "two"), (json!("update"), 1));
    assert_eq!(ask(&env, "http://a.example", "ann@x.com", "two"), (json!("save"), 0));
    assert_eq!(ask(&env, "https://b.a.example", "ann@x.com", "two"), (json!("save"), 0));
    assert_eq!(ask(&env, SITE, "bob", "two"), (json!("save"), 0));
    assert_eq!(ask(&env, SITE, "", "two"), (json!("pick"), 1));
    assert_eq!(ask(&env, SITE, "", "one"), (json!("none"), 0));
    add(&env, SITE, "bob", "three");
    assert_eq!(ask(&env, SITE, "", "two"), (json!("pick"), 2));
    env.call(json!({"op": "vault_trash", "id": ann})).unwrap();
    assert_eq!(ask(&env, SITE, "ann@x.com", "two"), (json!("save"), 0));
    env.fake.now.set(env.fake.now.get() + IDLE_MS);
    assert_eq!(ask(&env, SITE, "ann@x.com", "two"), (json!("locked"), 0));
}

#[test]
fn an_offer_says_what_it_is_about() {
    let (env, _) = Env::ready();
    let id = env.call(json!({"op": "vault_hold", "site": "https://a.example/x", "username": " ann ", "password": "p", "fresh": true})).unwrap();
    let said = offer(&env, id["offer"].as_str().unwrap()).unwrap();
    assert_eq!(said, json!({"ask": "save", "site": SITE, "username": "ann", "fresh": true, "logins": []}));
}

#[test]
fn an_update_keeps_the_rest() {
    let (env, _) = Env::ready();
    let key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    let id = env.call(json!({"op": "vault_save", "title": "Mine", "note": "my note",
        "data": {"kind": "login", "sites": [SITE, "https://c.example"], "username": "Ann", "password": "one", "otp": key}})).unwrap()["id"].as_str().unwrap().to_owned();
    let held = hold(&env, SITE, "ann", "two");
    assert_eq!(keep(&env, &held, Some(&id), " ann ").unwrap(), json!({"done": "updated"}));
    let now = data(&env, &id);
    assert_eq!((&now["title"], &now["note"]), (&json!("Mine"), &json!("my note")));
    assert_eq!(now["data"], json!({"kind": "login", "sites": [SITE, "https://c.example"], "username": "Ann",
        "password": "two", "old": ["one"], "otp": key}));
    assert!(matches!(offer(&env, &held), Err(Error::NotFound)));
}

#[test]
fn a_new_login_is_saved_under_the_typed_name() {
    let (env, _) = Env::ready();
    let held = hold(&env, "https://www.a.example/login", "ann", "one");
    assert_eq!(keep(&env, &held, None, " bob ").unwrap(), json!({"done": "saved"}));
    let list = env.list().unwrap();
    assert_eq!(list.len(), 1);
    let item = data(&env, list[0]["id"].as_str().unwrap());
    assert_eq!(item["title"], "www.a.example");
    assert_eq!((&item["data"]["username"], &item["data"]["password"]), (&json!("bob"), &json!("one")));
}

#[test]
fn a_known_name_is_not_saved_twice() {
    let (env, _) = Env::ready();
    let id = add(&env, SITE, "ann", "one");
    let held = hold(&env, SITE, "bob", "two");
    let said = keep(&env, &held, None, "ANN").unwrap();
    assert_eq!(said, json!({"exists": {"id": id, "title": "ann title", "username": "ann"}}));
    assert_eq!(env.list().unwrap().len(), 1);
    assert_eq!(data(&env, &id)["data"]["password"], "one");
    // The answer is still open, so the owner may now agree to the update.
    assert_eq!(keep(&env, &held, Some(&id), "ann").unwrap(), json!({"done": "updated"}));
    let held = hold(&env, SITE, "ann", "two");
    assert_eq!(keep(&env, &held, None, "ann").unwrap(), json!({"done": "same"}));
    assert_eq!(data(&env, &id)["data"]["old"], json!(["one"]));
}

#[test]
fn an_update_needs_the_name_that_was_on_the_screen() {
    let (env, _) = Env::ready();
    let id = add(&env, SITE, "ann", "one");
    let held = hold(&env, SITE, "bob", "two");
    for shown in ["bob", ""] {
        assert_eq!(keep(&env, &held, Some(&id), shown).unwrap(), json!({"exists": {"id": id, "title": "ann title", "username": "ann"}}));
        assert_eq!(data(&env, &id)["data"]["password"], "one");
    }
    let unnamed = add(&env, SITE, "", "one");
    assert_eq!(keep(&env, &held, Some(&unnamed), "").unwrap(), json!({"done": "updated"}));
}

#[test]
fn another_sites_login_cannot_be_updated() {
    let (env, _) = Env::ready();
    let other = add(&env, "https://b.example", "ann", "one");
    let gone = add(&env, SITE, "ann", "one");
    env.call(json!({"op": "vault_trash", "id": gone})).unwrap();
    let held = hold(&env, SITE, "ann", "two");
    for id in [&other, &gone] {
        assert!(matches!(keep(&env, &held, Some(id), "ann"), Err(Error::WrongSite)));
        assert_eq!(data(&env, id)["data"]["password"], "one");
    }
}

#[test]
fn the_waiting_password_goes_away() {
    let (env, code) = Env::ready();
    let gone = |id: &str| matches!(offer(&env, id), Err(Error::NotFound));
    let later = |ms: i64| env.fake.now.set(env.fake.now.get() + ms);

    let held = hold(&env, SITE, "ann", "one");
    later(HOLD_MS - 1);
    assert!(!gone(&held));
    later(1);
    assert!(gone(&held));

    let (one, two) = (hold(&env, SITE, "ann", "one"), hold(&env, SITE, "bob", "one"));
    env.call(json!({"op": "vault_drop", "offer": one})).unwrap();
    assert!(gone(&one) && !gone(&two));
    env.call(json!({"op": "vault_drop", "offer": null})).unwrap();
    assert!(gone(&two));

    let held = hold(&env, SITE, "ann", "one");
    env.call(json!({"op": "vault_lock"})).unwrap();
    assert!(gone(&held));
    let held = hold(&env, SITE, "ann", "one");
    env.session.lock().unwrap().shut();
    assert!(gone(&held));

    // A vault that locks by itself must not take along what Touch ID is about to save.
    env.call(json!({"op": "vault_unlock_code", "code": code})).unwrap();
    later(IDLE_MS - 1000);
    let held = hold(&env, SITE, "ann", "one");
    later(1000);
    assert_eq!(offer(&env, &held).unwrap()["ask"], "locked");
    assert!(matches!(keep(&env, &held, None, "ann"), Err(Error::Locked)));
    env.call(json!({"op": "vault_unlock"})).unwrap();
    assert_eq!(keep(&env, &held, None, "ann").unwrap(), json!({"done": "saved"}));
}

#[test]
fn asking_does_not_keep_the_vault_open() {
    let (env, _) = Env::ready();
    env.fake.now.set(env.fake.now.get() + IDLE_MS - 1);
    let held = hold(&env, SITE, "ann", "one");
    assert_eq!(offer(&env, &held).unwrap()["ask"], "save");
    env.fake.now.set(env.fake.now.get() + 1);
    assert_eq!(offer(&env, &held).unwrap()["ask"], "locked");
}

#[test]
fn a_page_cannot_fill_the_memory() {
    let env = Env::empty();
    let first = hold(&env, SITE, "ann", "one");
    let last = (0..100).map(|n| hold(&env, SITE, &format!("ann{n}"), "one")).last().unwrap();
    assert!(matches!(offer(&env, &first), Err(Error::NotFound)));
    assert_eq!(offer(&env, &last).unwrap()["ask"], "locked");
}

#[test]
fn no_answer_shows_the_password() {
    let (env, _) = Env::ready();
    let id = add(&env, SITE, "ann", "SECRETOLD");
    let ask = json!({"op": "vault_hold", "site": SITE, "username": "ann", "password": "SECRETNEW", "fresh": true});
    assert!(!format!("{:?}", serde_json::from_value::<VaultRequest>(ask.clone()).unwrap()).contains("SECRET"));
    let held = env.call(ask).unwrap();
    let held = held["offer"].as_str().unwrap();
    let said = [offer(&env, held).unwrap(), keep(&env, held, None, "ann").unwrap(), keep(&env, held, Some(&id), "").unwrap(),
        env.call(json!({"op": "vault_for_site", "site": SITE})).unwrap()];
    assert!(!json!(said).to_string().contains("SECRET"));
}

#[test]
fn an_empty_name_works_and_a_huge_password_does_not() {
    let (env, _) = Env::ready();
    let held = hold(&env, SITE, "", "one");
    assert_eq!(keep(&env, &held, None, "").unwrap(), json!({"done": "saved"}));
    for (name, password) in [("ann".into(), "x".repeat(10_001)), ("x".repeat(10_001), "one".into()), ("ann".into(), String::new())] {
        let said = env.call(json!({"op": "vault_hold", "site": SITE, "username": name, "password": password, "fresh": false}));
        assert!(matches!(said, Err(Error::Invalid(_))));
    }
    assert!(env.call(json!({"op": "vault_hold", "site": "file:///x", "username": "", "password": "one", "fresh": false})).is_err());
}

#[test]
fn a_site_gets_only_its_own_list() {
    let (env, _) = Env::ready();
    let id = add(&env, SITE, "ann", "one");
    add(&env, "https://b.example", "bob", "one");
    let gone = add(&env, SITE, "old", "one");
    env.call(json!({"op": "vault_trash", "id": gone})).unwrap();
    let said = env.call(json!({"op": "vault_for_site", "site": "https://www.a.example"})).unwrap();
    assert_eq!(said, json!({"logins": [{"id": id, "title": "ann title", "username": "ann", "otp": false}]}));
}

#[test]
fn codes_go_only_to_their_own_site() {
    let (env, _) = Env::ready();
    let id = env.call(json!({"op": "vault_save", "title": "", "note": "",
        "data": {"kind": "login", "sites": [SITE], "username": "ann", "password": "x", "otp": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}})).unwrap()["id"].clone();
    env.fake.now.set(59_000);
    let code = |origin: &str| env.call(json!({"op": "vault_fill_code", "id": id, "origin": origin}));
    assert_eq!(code(SITE).unwrap(), json!({"code": "287082"}));
    assert!(matches!(code("https://b.example"), Err(Error::WrongSite)));
    env.call(json!({"op": "vault_trash", "id": id})).unwrap();
    assert!(matches!(code(SITE), Err(Error::WrongSite)));
}
