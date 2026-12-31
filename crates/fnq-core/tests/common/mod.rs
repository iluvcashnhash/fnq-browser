//! A vault in a temporary folder, with a clock and a finger that the tests control.
#![allow(dead_code)]

use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fnq_core::api::{Desktop, Pick};
use fnq_core::vault::{Key, Method, testing};
use fnq_core::vault_api::{Session, VaultDesktop, VaultRequest, Way, handle};
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use tempfile::TempDir;
use zeroize::Zeroizing;

/// Of the made-up browsers. No real one has it.
pub const PASSWORD: &str = "made-up password";

pub struct Fake {
    pub now: Cell<i64>,
    pub csv: PathBuf,
    pub cancel: Cell<bool>,
    pub no_enclave: Cell<bool>,
    pub way: Cell<Way>,
    /// What only this computer knows.
    pub computer: RefCell<Option<Vec<u8>>>,
    pub copied: RefCell<String>,
    /// Where the made-up browsers lie.
    pub home: PathBuf,
    /// The services that the Keychain was asked for.
    pub asked: RefCell<Vec<String>>,
    pub browser_password: Cell<Option<&'static str>>,
    /// Runs while the person is looking at a Touch ID window.
    pub meanwhile: RefCell<Option<Box<dyn FnOnce()>>>,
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
    fn way(&self) -> Way {
        self.way.get()
    }
    fn computer_secret(&self, make: bool) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let mut kept = self.computer.borrow_mut();
        if make && kept.is_none() {
            *kept = Some(fnq_core::new_id()?.into_bytes());
        }
        Ok(kept.clone().map(Zeroizing::new))
    }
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
    fn home(&self) -> Result<PathBuf> {
        Ok(self.home.clone())
    }
    fn browser_password(&self, service: &str, account: &str) -> Result<Zeroizing<Vec<u8>>> {
        self.asked.borrow_mut().push(format!("{service}/{account}"));
        self.wait();
        self.browser_password.get().map(|p| Zeroizing::new(p.into())).ok_or(Error::BrowserKeyDenied)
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

pub struct Env {
    pub dir: TempDir,
    pub session: Mutex<Session>,
    pub fake: Fake,
}

impl Env {
    pub fn empty() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake {
            now: Cell::new(1_000),
            csv: dir.path().join("export.csv"),
            cancel: Cell::new(false),
            no_enclave: Cell::new(false),
            way: Cell::new(Way::Touch),
            computer: RefCell::default(),
            copied: RefCell::default(),
            home: dir.path().join("home"),
            asked: RefCell::default(),
            browser_password: Cell::new(Some(PASSWORD)),
            meanwhile: RefCell::default(),
        };
        Env { session: Mutex::new(Session::new(dir.path().join("vault.fnq"))), dir, fake }
    }
    pub fn ready() -> (Self, String) {
        let env = Env::empty();
        let code = env.code();
        env.call(json!({"op": "vault_confirm", "code": code})).unwrap();
        (env, code)
    }
    pub fn call(&self, v: Value) -> Result<Value> {
        handle(&self.session, serde_json::from_value::<VaultRequest>(v).unwrap(), &self.fake)
    }
    pub fn code(&self) -> String {
        self.call(json!({"op": "vault_prepare"})).unwrap()["code"].as_str().unwrap().into()
    }
    pub fn list(&self) -> Result<Vec<Value>> {
        let (mut all, mut offset) = (Vec::new(), json!(0));
        while !offset.is_null() {
            let mut page = self.call(json!({"op": "vault_list", "offset": offset}))?;
            all.extend(page["items"].as_array().unwrap().clone());
            offset = page["next"].take();
        }
        Ok(all)
    }
    /// A second browser profile that uses the same file.
    pub fn other_profile(&self) -> Env {
        Env { session: Mutex::new(Session::new(self.path())), ..Env::empty() }
    }
    pub fn path(&self) -> PathBuf {
        self.dir.path().join("vault.fnq")
    }
    pub fn login(&self, site: &str, password: &str) -> String {
        self.call(json!({"op": "vault_save", "title": "", "note": "",
            "data": {"kind": "login", "sites": [site], "username": "ann", "password": password}}))
            .unwrap()["id"].as_str().unwrap().into()
    }
}
