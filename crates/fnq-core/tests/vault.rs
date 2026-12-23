use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fnq_core::api::{Desktop, Pick};
use fnq_core::vault::{Key, Method, Vault, new_password, new_recovery, slots, testing};
use fnq_core::vault_api::{IDLE_MS, Session, VaultDesktop, VaultRequest, handle};
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use tempfile::TempDir;

struct Fake {
    now: Cell<i64>,
    csv: PathBuf,
    cancel: Cell<bool>,
    no_enclave: Cell<bool>,
    copied: RefCell<String>,
    /// Runs while the person is looking at a Touch ID window.
    meanwhile: RefCell<Option<Box<dyn FnOnce()>>>,
}

impl Desktop for Fake {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(Some(self.csv.clone()))
    }
    fn open(&self, _: &Path) -> Result<()> {
        unreachable!()
    }
    fn now_ms(&self) -> i64 {
        self.now.get()
    }
}

impl VaultDesktop for Fake {
    fn enclave_create(&self) -> Result<Method> {
        self.wait();
        if self.no_enclave.get() { Err(Error::Desktop("none".into())) } else { Ok(testing::software_method()) }
    }
    fn enclave_agree(&self, blob: &[u8], ephemeral: &[u8]) -> Result<Option<Key>> {
        self.wait();
        Ok((!self.cancel.get()).then(|| testing::software_agree(blob, ephemeral)))
    }
    fn copy_secret(&self, text: &str) -> Result<()> {
        *self.copied.borrow_mut() = text.into();
        Ok(())
    }
}

impl Fake {
    fn wait(&self) {
        let work = self.meanwhile.borrow_mut().take();
        if let Some(work) = work {
            work();
        }
    }
}

struct Env {
    dir: TempDir,
    session: Mutex<Session>,
    fake: Fake,
}

impl Env {
    fn empty() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake {
            now: Cell::new(1_000),
            csv: dir.path().join("export.csv"),
            cancel: Cell::new(false),
            no_enclave: Cell::new(false),
            copied: RefCell::default(),
            meanwhile: RefCell::default(),
        };
        Env { session: Mutex::new(Session::new(dir.path().join("vault.fnq"))), dir, fake }
    }
    fn ready() -> (Self, String) {
        let env = Env::empty();
        let code = env.code();
        env.call(json!({"op": "vault_confirm", "code": code})).unwrap();
        (env, code)
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.session, serde_json::from_value::<VaultRequest>(v).unwrap(), &self.fake)
    }
    fn code(&self) -> String {
        self.call(json!({"op": "vault_prepare"})).unwrap()["code"].as_str().unwrap().into()
    }
    fn list(&self) -> Result<Vec<Value>> {
        let (mut all, mut offset) = (Vec::new(), json!(0));
        while !offset.is_null() {
            let mut page = self.call(json!({"op": "vault_list", "offset": offset}))?;
            all.extend(page["items"].as_array().unwrap().clone());
            offset = page["next"].take();
        }
        Ok(all)
    }
    /// A second browser profile that uses the same file.
    fn other_profile(&self) -> Env {
        Env { session: Mutex::new(Session::new(self.path())), ..Env::empty() }
    }
    fn path(&self) -> PathBuf {
        self.dir.path().join("vault.fnq")
    }
    fn login(&self, site: &str, password: &str) -> String {
        self.call(json!({"op": "vault_save", "title": "", "note": "",
            "data": {"kind": "login", "sites": [site], "username": "ann", "password": password}}))
            .unwrap()["id"].as_str().unwrap().into()
    }
}

#[test]
fn nothing_is_saved_until_the_code_is_typed_back() {
    let env = Env::empty();
    let code = env.code();
    assert!(!env.path().exists());
    assert!(matches!(env.call(json!({"op": "vault_confirm", "code": "nope"})), Err(Error::WrongCode)));
    assert!(!env.path().exists());
    env.call(json!({"op": "vault_confirm", "code": code.to_lowercase().replace('-', " ")})).unwrap();
    let status = env.call(json!({"op": "vault_status"})).unwrap();
    assert_eq!(status, json!({"exists": true, "unlocked": true, "touch": true}));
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
