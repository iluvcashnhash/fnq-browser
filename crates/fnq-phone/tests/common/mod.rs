#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::shelf::Vault;
use fnq_core::store::Store;
use fnq_phone::{Core, Failure};
use serde_json::Value;

pub const KEY: [u8; 32] = [7; 32];

pub fn text(path: &Path) -> String {
    path.to_str().unwrap().into()
}

pub fn open(dir: &Path, key: [u8; 32]) -> Arc<Core> {
    Core::open(text(dir), key.to_vec()).unwrap()
}

pub fn code_of(failure: Failure) -> String {
    let Failure::Failed { code, .. } = failure;
    code
}

/// The code with which data does not open.
pub fn refused(dir: &Path, key: Vec<u8>) -> String {
    code_of(Core::open(text(dir), key).err().expect("it must not open"))
}

pub fn ask(core: &Core, request: Value) -> Value {
    serde_json::from_str(&core.ask(request.to_string())).unwrap()
}

pub fn made(core: &Core, request: Value) -> Value {
    let mut answer = ask(core, request);
    assert!(answer.get("error").is_none(), "{answer}");
    answer["ok"].take()
}

pub fn code(core: &Core, request: Value) -> String {
    ask(core, request)["error"]["code"].as_str().expect("it must fail").into()
}

/// The same data on a computer, where files, apps and Obsidian can be picked.
pub struct Computer {
    pub store: Store,
}

struct Hands;

impl Desktop for Hands {
    fn pick(&self, what: Pick) -> fnq_core::Result<Option<PathBuf>> {
        Ok(Some(if what == Pick::App { "/Applications/Maps.app" } else { "/made/up/report.pdf" }.into()))
    }
    fn open(&self, _: &Path) -> fnq_core::Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        1
    }
    fn vaults(&self) -> fnq_core::Result<Vec<Vault>> {
        Ok(vec![Vault { id: "ab12".into(), name: "Notes".into() }])
    }
}

impl Computer {
    pub fn new(dir: &Path) -> Self {
        Computer { store: Store::open(&dir.join("data.fnq"), KEY.into()).unwrap() }
    }
    pub fn ask(&self, request: Value) -> Value {
        handle(&self.store, serde_json::from_value::<Request>(request).unwrap(), &Hands).unwrap()
    }
}
