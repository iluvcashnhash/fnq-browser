//! Made-up devices: each has a store of its own, a key of its own and a clock that the test turns.
#![allow(dead_code)]

pub mod pipe;

use std::cell::Cell;
use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::model::{Card, Folder};
use fnq_core::rows;
use fnq_core::store::Store;
use fnq_core::{Error, Result, files};
use fnq_meet::State;
use serde_json::{Value, json};
use tempfile::TempDir;

pub struct Clock(pub Cell<i64>);

impl Desktop for Clock {
    fn pick(&self, what: Pick) -> Result<Option<PathBuf>> {
        Ok((what == Pick::File).then(|| "/made-up/report.pdf".into()))
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        self.0.get()
    }
}

pub struct Device {
    pub store: Store,
    pub clock: Clock,
    pub dir: TempDir,
}

impl Device {
    pub fn new(key: u8) -> Self {
        let dir = tempfile::tempdir().unwrap();
        Device { store: Store::open(&dir.path().join("data.fnq"), [key; 32].into()).unwrap(), clock: Clock(Cell::new(1000)), dir }
    }

    /// Another device with the same rows and files.
    pub fn twin(&self, key: u8) -> Self {
        let out = Device::new(key);
        out.clock.0.set(self.clock.0.get());
        out.store.write(|s| self.state().rows().iter().try_for_each(|r| rows::put(s, r))).unwrap();
        for row in self.state().rows() {
            for id in rows::files_of(&row).iter().filter(|id| rows::has_file(&self.store, id)) {
                rows::begin_file(&out.store, id).unwrap();
                for part in 0..files::size(&self.store, id).unwrap().div_ceil(files::PART as u64) {
                    files::put(&out.store, id, part, &files::get(&self.store, id, part).unwrap()).unwrap();
                }
                files::keep(&out.store, id).unwrap();
            }
        }
        out
    }

    pub fn ask(&self, v: Value) -> Result<Value> {
        self.clock.0.set(self.clock.0.get() + 1);
        handle(&self.store, serde_json::from_value::<Request>(v).map_err(Error::Json)?, &self.clock)
    }

    pub fn call(&self, v: Value) -> Value {
        self.ask(v.clone()).unwrap_or_else(|e| panic!("{v}: {e}"))
    }

    pub fn make(&self, v: Value) -> String {
        self.call(v)["id"].as_str().unwrap().into()
    }

    pub fn state(&self) -> State {
        State::new(rows::all(&self.store).unwrap().rows)
    }

    /* ---------- short words for what the tests do most ---------- */

    pub fn folder(&self, name: &str, parent: Option<&str>) -> String {
        self.make(json!({"op": "folder_create", "name": name, "parent": parent}))
    }

    pub fn site(&self, folder: &str, name: &str) -> String {
        let all = self.call(json!({"op": "item_add_site", "folder": folder, "title": name, "url": format!("https://{name}.example/")}));
        all["items"].as_array().unwrap().last().unwrap()["id"].as_str().unwrap().into()
    }

    pub fn bookmark(&self, folder: &str, group: Option<&str>, name: &str) -> String {
        let link = json!([{"title": name, "url": format!("https://{name}.example/"), "kind": "bookmark"}]);
        self.call(json!({"op": "shelf_add", "folder": folder, "group": group, "links": link}))["ids"][0].as_str().unwrap().into()
    }

    pub fn board(&self, name: &str, folder: Option<&str>) -> String {
        self.make(json!({"op": "board_create", "name": name, "folder": folder}))
    }

    pub fn card(&self, board: Option<&str>, body: &str) -> String {
        self.make(json!({"op": "card_create", "folder": board, "title": "", "body": body, "x": 0, "y": 0}))
    }

    pub fn write(&self, id: &str, body: &str) {
        let card = self.get(id);
        self.call(json!({"op": "card_save", "id": id, "rev": card.rev, "title": card.title, "body": body}));
    }

    pub fn arrange(&self, id: &str, change: Value) {
        let c = self.get(id);
        let mut place = json!({"id": id, "folder": c.folder, "parent": c.parent, "x": c.x, "y": c.y, "color": c.color, "trashed": c.trashed, "w": c.w, "h": c.h, "layer": c.layer});
        place.as_object_mut().unwrap().extend(change.as_object().unwrap().clone());
        self.call(json!({"op": "card_arrange", "cards": [place]}));
    }

    pub fn get(&self, id: &str) -> Card {
        self.find(id).unwrap_or_else(|| panic!("no card {id}"))
    }

    pub fn find(&self, id: &str) -> Option<Card> {
        self.store.cards().unwrap().into_iter().find(|c| c.id == id)
    }

    pub fn has(&self, id: &str) -> bool {
        self.state().0.keys().any(|(_, own)| own == id) || self.folders().iter().any(|f| f.items.iter().any(|i| i.id == id))
    }

    pub fn folders(&self) -> Vec<Folder> {
        self.store.folders().unwrap()
    }

    /// The titles of the items of a folder in their order.
    pub fn titles(&self, folder: &str) -> Vec<String> {
        self.folders().into_iter().find(|f| f.id == folder).map(|f| f.items.into_iter().map(|i| i.title).collect()).unwrap_or_default()
    }

    /// Makes a file of the boards and answers its id.
    pub fn upload(&self, bytes: &[u8]) -> String {
        let mut w = files::Writer::new(&self.store).unwrap();
        w.push(bytes).unwrap();
        w.finish().unwrap()
    }
}
