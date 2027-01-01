//! Made-up devices: each has a store of its own, a key of its own and a clock that the test turns.
#![allow(dead_code)]

pub mod pipe;

use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::thread;

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::model::{Card, Folder};
use fnq_core::rows;
use fnq_core::store::Store;
use fnq_core::{Error, Result, files};
use fnq_meet::{Answer, Link, Question, Report, State};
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
    key: u8,
}

impl Device {
    pub fn new(key: u8) -> Self {
        Device::on(key, tempfile::tempdir().unwrap())
    }

    fn on(key: u8, dir: TempDir) -> Self {
        Device { store: Store::open(&dir.path().join("data.fnq"), [key; 32].into()).unwrap(), clock: Clock(Cell::new(1000)), dir, key }
    }

    pub fn now(&self) -> i64 {
        self.clock.0.get()
    }

    /// The data as they are now, like a backup. What lies beside them does not come along.
    pub fn backup(&self) -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        let db = rusqlite::Connection::open(self.dir.path().join("data.fnq")).unwrap();
        db.execute("VACUUM INTO ?1", [dir.path().join("data.fnq").to_str().unwrap()]).unwrap();
        dir
    }

    /// Goes back to a backup. `meet.fnq` stays as it is.
    pub fn restore(self, backup: &TempDir) -> Self {
        let Device { store, clock, dir, key } = self;
        drop(store);
        for end in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(dir.path().join(format!("data.fnq{end}")));
        }
        std::fs::copy(backup.path().join("data.fnq"), dir.path().join("data.fnq")).unwrap();
        Device { clock, ..Device::on(key, dir) }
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

/* ---------- two devices and the way between them ---------- */

pub struct Pair {
    pub computer: Device,
    pub phone: Device,
    pub desk: Link,
    pub pocket: Option<Link>,
    pub code: String,
}

/// What the computer says and what the phone says.
pub type Both = (fnq_meet::Result<Report>, fnq_meet::Result<Report>);

pub fn remove(_: &Question) -> Answer {
    Answer::Remove
}

impl Pair {
    pub fn new() -> Self {
        Pair::of(Device::new(1), Device::new(2))
    }

    pub fn of(computer: Device, phone: Device) -> Self {
        let (desk, code) = Link::invite(&computer.store, "Computer", vec!["192.168.1.5:47123".into()], computer.now()).unwrap();
        Pair { computer, phone, desk, pocket: None, code }
    }

    /// One try. The connection breaks after so many pieces.
    pub fn run(&mut self, pieces: usize, ask: impl FnMut(&Question) -> Answer) -> Both {
        self.with(pieces, ask, |_| ())
    }

    /// `also` changes the phone's data before it says that it is ready, if both know each other and no file has to go.
    pub fn with(&mut self, pieces: usize, ask: impl FnMut(&Question) -> Answer, also: impl FnOnce(&Store) + Send + 'static) -> Both {
        // Both clocks run together.
        let now = self.computer.now().max(self.phone.now()) + 10;
        self.computer.clock.0.set(now);
        self.phone.clock.0.set(now);
        let (a, b) = pipe::pipe(pieces);
        let (path, key, code) = (self.phone.dir.path().join("data.fnq"), self.phone.key, self.code.clone());
        let mut pocket = self.pocket.take();
        let (computer, phone, pocket) = thread::scope(|s| {
            let phone = s.spawn(move || {
                let store = Store::open(&path, [key; 32].into()).unwrap();
                let mut link = pocket.take().unwrap_or_else(|| Link::accept(&store, &code, "Phone", now).unwrap());
                let mut b = b;
                b.at = Some((5, Box::new(move || also(&Store::open(&path, [key; 32].into()).unwrap()))));
                let out = link.exchange(b, &store, now);
                (out, link)
            });
            let computer = self.desk.serve(a, &self.computer.store, now, ask);
            let (phone, link) = phone.join().unwrap();
            (computer, phone, link)
        });
        self.pocket = Some(pocket);
        (computer, phone)
    }

    /// An exchange that has to go well, after which both sides are equal.
    pub fn meet(&mut self) -> (Report, Report) {
        self.answer(remove)
    }

    pub fn answer(&mut self, ask: impl FnMut(&Question) -> Answer) -> (Report, Report) {
        let (computer, phone) = self.run(usize::MAX, ask);
        let out = (computer.unwrap(), phone.unwrap());
        assert!(out.0.finished && out.1.finished);
        out
    }

    pub fn equal(&self) {
        let (a, b) = (self.computer.state(), self.phone.state());
        let (put, gone) = a.way_to(&b);
        assert!(put.is_empty() && gone.is_empty(), "{put:#?} {gone:?}");
        for (key, row) in &a.0 {
            for file in rows::files_of(&fnq_core::rows::Row { table: key.0, id: key.1.clone(), plain: row.clone() }) {
                assert_eq!(rows::has_file(&self.computer.store, &file), rows::has_file(&self.phone.store, &file));
            }
        }
    }

    /// A new code, as when the page is opened again.
    pub fn invite(&mut self) {
        let (desk, code) = Link::invite(&self.computer.store, "Computer", vec!["192.168.1.5:47123".into()], self.computer.now()).unwrap();
        (self.desk, self.code, self.pocket) = (desk, code, None);
    }
}

/// Seals like the store of a device: 24 bytes of a nonce and then the text.
pub fn seal(device: &Device, tie: &[u8], plain: &[u8]) -> Vec<u8> {
    use chacha20poly1305::aead::{Aead, KeyInit, Payload};
    let cipher = chacha20poly1305::XChaCha20Poly1305::new(&[device.key; 32].into());
    let nonce = [7; 24];
    [&nonce[..], &cipher.encrypt(&nonce.into(), Payload { msg: plain, aad: tie }).unwrap()].concat()
}

pub fn unseal(device: &Device, tie: &[u8], sealed: &[u8]) -> Vec<u8> {
    use chacha20poly1305::aead::{Aead, KeyInit, Payload};
    let cipher = chacha20poly1305::XChaCha20Poly1305::new(&[device.key; 32].into());
    cipher.decrypt(sealed[..24].into(), Payload { msg: &sealed[24..], aad: tie }).unwrap()
}
