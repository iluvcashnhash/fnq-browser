//! Thousands of random changes on two devices, with connections that break anywhere and data that comes back from backups.
//!
//! Every line of a card, every page in a folder and every bookmark that is made here has a name of its own. One that
//! nobody has removed on purpose must be on both devices in the end. `FNQ_MEET_SEED=n` runs another row of chances.

mod common;

use std::collections::{BTreeMap, BTreeSet};

use common::{Device, Pair, remove};
use fnq_core::model::{Card, Target};
use fnq_core::rows;
use fnq_meet::{Error, State, undo};
use serde_json::{Value, json};
use tempfile::TempDir;

struct Chance(u64);

impl Chance {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
    fn one<'a, T>(&mut self, all: &'a [T]) -> Option<&'a T> {
        if all.is_empty() { None } else { all.get(self.below(all.len())) }
    }
    /// One of them, or nothing in one of four cases.
    fn maybe<'a, T>(&mut self, all: &'a [T]) -> Option<&'a T> {
        if self.below(4) == 0 { None } else { self.one(all) }
    }
}

struct World {
    pair: Pair,
    chance: Chance,
    names: usize,
    /// Names that somebody has removed on purpose.
    removed: BTreeSet<String>,
    all: BTreeSet<String>,
    backups: [Option<TempDir>; 2],
    log: Vec<String>,
    counts: [usize; 6],
}

fn names(device: &Device) -> BTreeSet<String> {
    count(device).into_keys().collect()
}

/// The names on lines of cards that are not in the trash, in folders and on shelves, and how often each is there.
fn count(device: &Device) -> BTreeMap<String, usize> {
    let cards = device.store.cards().unwrap();
    let words = cards.iter().filter(|c| !c.trashed).flat_map(|c| c.body.split_whitespace().chain(c.label.split(" / ")).chain(c.links.iter().flat_map(|l| l.label.split(" / "))));
    let items = device.folders().into_iter().flat_map(|f| f.items).map(|i| i.title);
    let mut out = BTreeMap::new();
    for word in words.map(str::to_owned).chain(items).chain(entries(device).into_iter().map(|(_, title)| title)).filter(|w| w.starts_with('n')) {
        *out.entry(word).or_default() += 1;
    }
    out
}

/// Files that open with a click, by their ids: those of the computer begin with `c`, those of the phone with `p`. With the folder of each.
fn programs(device: &Device) -> BTreeMap<String, String> {
    let all = device.folders().into_iter().flat_map(|f| f.items.into_iter().map(move |i| (i, f.id.clone())));
    all.filter(|(i, _)| matches!(i.target, Target::File { .. })).map(|(i, folder)| (i.id, folder)).collect()
}

/// Everything but these.
fn others(device: &Device) -> State {
    let mut state = device.state();
    for items in state.0.values_mut().filter_map(|r| r.get_mut("items")?.as_array_mut()) {
        items.retain(|i| i["target"]["kind"] != "file");
    }
    state
}

/// The bookmarks: the folder and the title.
fn entries(device: &Device) -> Vec<(String, String)> {
    let all = device.state();
    let things = all.0.iter().filter(|((t, _), r)| *t == fnq_core::rows::Table::Shelves && r["type"] == "thing");
    things.map(|((_, id), r)| (id.clone(), r["title"].as_str().unwrap_or_default().to_owned())).collect()
}

fn groups(device: &Device) -> Vec<(String, String)> {
    device.state().0.into_values().filter(|r| r.get("type") == Some(&json!("group"))).map(|r| (r["id"].as_str().unwrap().into(), r["folder"].as_str().unwrap().into())).collect()
}

impl World {
    fn new(seed: u64) -> Self {
        World { pair: Pair::new(), chance: Chance(seed), names: 0, removed: BTreeSet::new(), all: BTreeSet::new(), backups: [None, None], log: Vec::new(), counts: [0; 6] }
    }

    fn watch(&mut self) {
        let Ok(name) = std::env::var("WATCH") else { return };
        let line: Vec<String> = [&self.pair.computer, &self.pair.phone].iter().map(|d| {
            d.store.cards().unwrap().into_iter().filter(|c| c.body.split_whitespace().any(|w| w == name)).map(|c| format!("{} r{} trashed {} {:?}", &c.id[..4], c.rev, c.trashed, c.body)).collect::<Vec<_>>().join("; ")
        }).collect();
        self.log.push(format!("    C[{}]\n    P[{}]", line[0], line[1]));
    }

    fn device(&self, on_phone: bool) -> &Device {
        if on_phone { &self.pair.phone } else { &self.pair.computer }
    }

    fn name(&mut self) -> String {
        self.names += 1;
        let name = format!("n{}", self.names);
        self.all.insert(name.clone());
        name
    }

    /// A request like those of the browser. What is no longer there afterwards was removed on purpose.
    fn ask(&mut self, on_phone: bool, request: Value) {
        self.counts[0] += 1;
        let removes = ["delete", "remove", "trash", "erase", "save", "arrange"].iter().any(|w| request["op"].as_str().unwrap().contains(w));
        let before = if removes { count(self.device(on_phone)) } else { BTreeMap::new() };
        let own = programs(self.device(on_phone));
        let done = self.device(on_phone).ask(request.clone());
        self.log.push(format!("{} {request} {}", if on_phone { "phone" } else { "computer" }, done.as_ref().map_or_else(ToString::to_string, |_| "ok".into())));
        let left = programs(self.device(on_phone));
        self.removed.extend(own.into_keys().filter(|id| !left.contains_key(id)));
        if removes {
            // Of a line that lies there twice, each side can remove another one.
            let after = count(self.device(on_phone));
            self.removed.extend(before.into_iter().filter(|(name, n)| after.get(name).is_none_or(|left| left < n)).map(|(name, _)| name));
        }
    }

    fn step(&mut self) {
        let (phone, made) = (self.chance.below(2) == 0, self.names);
        self.act(phone);
        // A request may be refused, and then its names have never been anywhere.
        let there = names(self.device(phone));
        for name in (made + 1..=self.names).map(|n| format!("n{n}")).filter(|n| !there.contains(n)) {
            self.all.remove(&name);
        }
    }

    fn act(&mut self, phone: bool) {
        let folders: Vec<_> = self.device(phone).folders();
        let ids: Vec<String> = folders.iter().map(|f| f.id.clone()).collect();
        let boards: Vec<String> = self.device(phone).store.boards().unwrap().into_iter().map(|b| b.id).collect();
        let (trash, cards): (Vec<Card>, Vec<Card>) = self.device(phone).store.cards().unwrap().into_iter().partition(|c| c.trashed);
        let color = (*self.chance.one(&["red", "blue", "green"]).unwrap()).to_owned();
        if self.chance.below(12) == 0 {
            return self.program(phone);
        }
        let n = self.chance.below(100);
        let request = match n {
            0..=3 => json!({"op": "folder_create", "name": format!("F{n}"), "parent": self.chance.maybe(&ids)}),
            4..=5 => {
                let Some(id) = self.chance.one(&ids) else { return };
                json!({"op": "folder_update", "id": id, "name": format!("G{}", self.names), "color": color})
            }
            6..=8 => {
                let (Some(id), parent) = (self.chance.one(&ids).cloned(), self.chance.maybe(&ids)) else { return };
                json!({"op": "folder_move", "id": id, "parent": parent})
            }
            9 => {
                let Some(id) = self.chance.one(&ids) else { return };
                json!({"op": "folder_delete", "id": id})
            }
            10 => {
                let mut ids = ids;
                if !ids.is_empty() {
                    let at = self.chance.below(ids.len());
                    ids.rotate_left(at);
                }
                json!({"op": "folder_reorder", "ids": ids})
            }
            11..=20 => {
                let Some(folder) = self.chance.one(&ids).cloned() else { return };
                let name = self.name();
                json!({"op": "item_add_site", "folder": folder, "title": name, "url": format!("https://{name}.example/")})
            }
            21 => {
                // Both sides save this one again and again.
                let Some(folder) = self.chance.one(&ids) else { return };
                json!({"op": "item_add_site", "folder": folder, "title": "same", "url": "https://same.example/"})
            }
            22..=29 => {
                let full: Vec<_> = folders.iter().filter(|f| !f.items.is_empty()).collect();
                let Some(folder) = self.chance.one(&full) else { return };
                let item = self.chance.one(&folder.items).unwrap().id.clone();
                match n {
                    22..=23 => json!({"op": "item_remove", "folder": folder.id, "item": item}),
                    24..=27 => json!({"op": "items_move", "from": folder.id, "to": self.chance.one(&ids), "items": [item]}),
                    _ => {
                        let mut ids: Vec<&str> = folder.items.iter().map(|i| i.id.as_str()).collect();
                        let at = self.chance.below(ids.len());
                        ids.rotate_left(at);
                        json!({"op": "item_reorder", "folder": folder.id, "ids": ids})
                    }
                }
            }
            30..=31 => {
                let Some(folder) = self.chance.one(&ids) else { return };
                json!({"op": "shelf_group_add", "folder": folder, "name": "group"})
            }
            32..=37 => {
                let name = self.name();
                let group = groups(self.device(phone));
                let (folder, group) = match self.chance.maybe(&group) {
                    Some((id, folder)) => (folder.clone(), Some(id.clone())),
                    None => {
                        let Some(folder) = self.chance.one(&ids) else { return };
                        (folder.clone(), None)
                    }
                };
                json!({"op": "shelf_add", "folder": folder, "group": group, "links": [{"title": name, "url": format!("https://{name}.example/"), "kind": "bookmark"}]})
            }
            38 => {
                let all = entries(self.device(phone));
                let Some((id, _)) = self.chance.one(&all) else { return };
                json!({"op": "shelf_remove", "ids": [id]})
            }
            39 => {
                let all = groups(self.device(phone));
                let Some((id, _)) = self.chance.one(&all) else { return };
                json!({"op": "shelf_group_remove", "id": id})
            }
            40..=42 => json!({"op": "board_create", "name": format!("B{n}"), "folder": self.chance.maybe(&ids)}),
            43 => {
                let Some(id) = self.chance.one(&boards).cloned() else { return };
                json!({"op": "board_move", "id": id, "folder": self.chance.maybe(&ids)})
            }
            44 => {
                let Some(id) = self.chance.one(&boards) else { return };
                json!({"op": "board_delete", "id": id})
            }
            45..=56 => {
                let lines: Vec<String> = (0..=self.chance.below(4)).map(|_| self.name()).collect();
                json!({"op": "card_create", "folder": self.chance.maybe(&boards), "title": "", "body": lines.join("\n"), "x": 0.1, "y": self.names})
            }
            57..=80 => {
                let Some(card) = self.chance.one(&cards).cloned() else { return };
                let mut lines: Vec<String> = card.body.lines().map(str::to_owned).collect();
                for _ in 0..=self.chance.below(2) {
                    let at = self.chance.below(lines.len() + 1);
                    match self.chance.below(6) {
                        0 if at < lines.len() => drop(lines.remove(at)),
                        // Into the line itself, so that both sides often write into the same one.
                        1 | 2 if at < lines.len() => lines[at] = format!("{} {}", lines[at], self.name()),
                        _ => lines.insert(at, self.name()),
                    }
                }
                json!({"op": "card_save", "id": card.id, "rev": card.rev, "title": card.title, "body": lines.join("\n")})
            }
            81..=88 => {
                let Some(c) = self.chance.one(&cards).cloned() else { return };
                let folder = if self.chance.below(3) == 0 { self.chance.maybe(&boards).cloned() } else { c.folder.clone() };
                let beside: Vec<&Card> = cards.iter().filter(|o| o.folder == folder && o.id != c.id).collect();
                let from = self.chance.maybe(&beside).map(|o| o.id.clone());
                let mut links = json!(c.links);
                if let Some(from) = from.clone().filter(|f| self.chance.below(2) == 0 && !c.links.iter().any(|l| l.from == *f)) {
                    let name = self.name();
                    links.as_array_mut().unwrap().push(json!({"from": from, "label": name}));
                }
                json!({"op": "card_arrange", "cards": [{"id": c.id, "folder": folder, "parent": from, "x": self.names, "y": 0.3, "color": color, "trashed": false, "w": c.w, "h": c.h, "layer": c.layer, "links": links}]})
            }
            89..=92 => {
                let Some(card) = self.chance.one(&cards) else { return };
                json!({"op": "card_trash", "id": card.id})
            }
            93..=94 => {
                let Some(card) = self.chance.one(&trash) else { return };
                json!({"op": "card_restore", "id": card.id})
            }
            95..=96 => {
                let Some(card) = self.chance.one(&trash) else { return };
                json!({"op": "card_erase", "ids": [card.id]})
            }
            97 => {
                let before = names(self.device(phone));
                let done = undo(&self.device(phone).store, self.device(phone).now());
                self.gone(phone, before);
                self.log.push(format!("undo on the phone: {phone} {done:?}"));
                self.counts[3] += usize::from(done.is_ok());
                return;
            }
            98 => {
                let copy = self.device(phone).backup();
                self.backups[usize::from(phone)] = Some(copy);
                return;
            }
            _ => return self.go_back(phone),
        };
        self.ask(phone, request);
    }

    /// The data of one device come back from a backup.
    fn go_back(&mut self, phone: bool) {
        let Some(backup) = self.backups[usize::from(phone)].take() else { return };
        self.log.push(format!("back to a backup on the phone: {phone}"));
        self.counts[4] += 1;
        let slot = if phone { &mut self.pair.phone } else { &mut self.pair.computer };
        let before = names(slot);
        let device = std::mem::replace(slot, Device::new(9)).restore(&backup);
        *slot = device;
        self.gone(phone, before);
    }

    /// A new file in a folder, or another name for one that is there.
    fn program(&mut self, phone: bool) {
        let all = self.device(phone).state().rows();
        let folders: Vec<_> = all.into_iter().filter(|r| r.table == rows::Table::Folders).collect();
        let Some(mut row) = self.chance.one(&folders).cloned() else { return };
        self.names += 1;
        let (new, n) = (self.chance.below(3) > 0, self.names);
        let items = row.plain["items"].as_array_mut().unwrap();
        if new {
            // The same few paths again and again, on both.
            let id = format!("{}{n:031}", if phone { 'p' } else { 'c' });
            items.push(json!({"id": id, "title": "program", "target": {"kind": "file", "path": format!("/made-up/{}", n % 3)}}));
        } else if let Some(item) = items.iter_mut().find(|i| i["target"]["kind"] == "file") {
            item["title"] = json!(format!("program {n}"));
        }
        rows::put(&self.device(phone).store, &row).unwrap();
        self.log.push(format!("program on the phone: {phone} {}", json!(row.plain)));
    }

    /// What was only on this device and is not any more was given up on purpose.
    fn gone(&mut self, phone: bool, before: BTreeSet<String>) {
        let (here, there) = (names(self.device(phone)), names(self.device(!phone)));
        self.removed.extend(before.into_iter().filter(|n| !here.contains(n) && !there.contains(n)));
    }

    fn meet(&mut self, whole: bool) {
        // The last pieces are those after which only one side has written.
        let pieces = match self.chance.below(3) {
            _ if whole => usize::MAX,
            0 => 8 + self.chance.below(3),
            _ => self.chance.below(16),
        };
        let before = (self.pair.computer.state(), self.pair.phone.state());
        let own = (programs(&self.pair.computer), programs(&self.pair.phone));
        let (mut pc, mut phone) = self.pair.run(pieces, remove);
        if whole && matches!(pc, Err(Error::Stranger)) {
            // The phone does not know whether the computer has heard its name. The second try tells.
            (pc, phone) = self.pair.run(pieces, remove);
        }
        self.log.push(format!("exchange broken after {pieces}: {pc:?} {phone:?}"));
        self.counts[1] += 1;
        for error in [pc.as_ref().err(), phone.as_ref().err()].into_iter().flatten() {
            assert!(matches!(error, Error::Broken(_) | Error::Stranger), "{error}");
        }
        assert!(pc.is_ok() || self.pair.computer.state() == before.0);
        assert!(phone.is_ok() || self.pair.phone.state() == before.1);
        let now = (programs(&self.pair.computer), programs(&self.pair.phone));
        assert!(now.0.keys().all(|id| id.starts_with('c')), "a program from the phone: {now:?}");
        for id in own.0.keys().filter(|id| !self.removed.contains(*id)) {
            assert!(now.0.contains_key(id), "the computer has lost its {id}");
        }
        let folders: BTreeSet<String> = self.pair.phone.folders().into_iter().map(|f| f.id).collect();
        for (id, folder) in own.1.iter().filter(|(id, folder)| !self.removed.contains(*id) && folders.contains(*folder)) {
            assert!(now.1.contains_key(id), "the phone has lost its {id} in {folder}");
        }
        match (&pc, &phone) {
            (Ok(_), Ok(_)) => {
                let (put, gone) = others(&self.pair.computer).way_to(&others(&self.pair.phone));
                assert!(put.is_empty() && gone.is_empty(), "{put:#?} {gone:?}");
            }
            (Ok(_), Err(_)) => self.counts[2] += 1,
            _ => {}
        }
        assert!(!whole || phone.is_ok(), "{pc:?} {phone:?}");
    }

    /// Everything that the pages show can be read, and no name is gone.
    fn check(&self) {
        for device in [&self.pair.computer, &self.pair.phone] {
            for request in [json!({"op": "folder_list"}), json!({"op": "board_list"}), json!({"op": "card_list", "folder": null, "trashed": false, "offset": 0})] {
                device.call(request);
            }
            let there = names(device);
            let lost: Vec<&String> = self.all.iter().filter(|n| !self.removed.contains(*n) && !there.contains(*n)).collect();
            assert!(lost.is_empty(), "gone: {lost:?}");
            for name in &there {
                assert!(self.all.contains(name), "{name} comes from nowhere");
            }
        }
    }
}

fn run(first: u64) {
    let extra = std::env::var("FNQ_MEET_SEED").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or_default();
    let mut counts = [0; 6];
    for seed in std::env::var("ONLY").map_or(first..first + 15, |n| n.parse().map(|n: u64| n..n+1).unwrap()) {
        let seed = seed + extra * 1000;
        let mut world = World::new(seed);
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            for _ in 0..14 {
                for _ in 0..world.chance.below(24) {
                    world.step();
                    world.watch();
                }
                let whole = world.chance.below(3) == 0;
                world.meet(whole);
                world.watch();
            }
            world.meet(true);
            world.check();
            // Once they are equal, nothing moves any more.
            let before = world.pair.computer.state();
            let (pc, phone) = world.pair.meet();
            assert_eq!((pc.added, pc.changed, pc.removed, phone.added, phone.changed, phone.removed), (0, 0, 0, 0, 0, 0));
            assert_eq!(world.pair.computer.state(), before);
        }));
        if let Err(what) = done {
            println!("seed {seed}\n{}", world.log.join("\n"));
            std::panic::resume_unwind(what);
        }
        world.counts[5] = world.all.len() - world.removed.len();
        counts.iter_mut().zip(world.counts).for_each(|(sum, n)| *sum += n);
    }
    println!("changes, exchanges, half ones, undone, from backups, names still there: {counts:?}");
    assert!(counts[0] > 1500 && counts[1..5].iter().all(|n| *n > 0));
}

// In parts, so that they run at the same time.

#[test]
fn random_changes_first_part() {
    run(100);
}

#[test]
fn random_changes_second_part() {
    run(200);
}

#[test]
fn random_changes_third_part() {
    run(300);
}

#[test]
fn random_changes_fourth_part() {
    run(400);
}
