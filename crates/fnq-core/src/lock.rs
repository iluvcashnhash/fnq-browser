//! A lock on folders. What is shut is not given out until the person at the computer has said who they are.
//!
//! The lock is not a second encryption. It keeps the content away from whoever sits down at the computer:
//! every request passes [`Closed`] first.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::{Desktop, MAX_ITEMS, get_folder};
use crate::model::{Folder, Site};
use crate::store::Store;
use crate::{Error, Result};

/// What is kept for one folder.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct Lock {
    pub locked: bool,
    /// Tabs that were open when it shut.
    pub tabs: Vec<Site>,
}

/// The locks of the folders that have one.
pub(crate) fn all(store: &Store) -> Result<HashMap<String, Lock>> {
    store.by_folder("locks")
}

/// One that holds nothing any more goes away.
fn put(store: &Store, id: &str, lock: &Lock) -> Result<()> {
    store.put_by_folder("locks", id, (lock.locked || !lock.tabs.is_empty()).then_some(lock))
}

/// The locked folders that were opened since the program started. Never written to disk.
#[derive(Debug, Default)]
pub struct Opened(Mutex<HashSet<String>>);

impl Opened {
    pub fn shut_all(&self) {
        self.with(HashSet::clear);
    }

    fn with<T>(&self, f: impl FnOnce(&mut HashSet<String>) -> T) -> T {
        // A set of ids stays whole, whatever went wrong while it was held.
        f(&mut self.0.lock().unwrap_or_else(|broken| broken.into_inner()))
    }
}

/// What is shut at the moment.
#[derive(Default)]
pub(crate) struct Closed {
    /// Folders that are shut, with everything inside them.
    folders: HashSet<String>,
    /// Boards that lie in them.
    boards: HashSet<String>,
}

impl Closed {
    pub fn read(store: &Store) -> Result<Self> {
        let locks = all(store)?;
        let shut: HashSet<&String> = store.opened.with(|open| locks.iter().filter(|(id, lock)| lock.locked && !open.contains(*id)).map(|(id, _)| id).collect());
        let mut out = Closed { folders: HashSet::new(), boards: HashSet::new() };
        if shut.is_empty() {
            return Ok(out);
        }
        // Every folder comes right after the one that holds it.
        for folder in store.folders()? {
            if shut.contains(&folder.id) || folder.parent.as_ref().is_some_and(|p| out.folders.contains(p)) {
                out.folders.insert(folder.id);
            }
        }
        out.boards = store.boards()?.into_iter().filter(|b| b.folder.as_ref().is_some_and(|f| out.folders.contains(f))).map(|b| b.id).collect();
        Ok(out)
    }

    pub fn is_empty(&self) -> bool {
        self.folders.is_empty()
    }

    pub fn folder(&self, id: &str) -> bool {
        self.folders.contains(id)
    }

    /// A board is named by its own id, or by the id of a folder, which has one too.
    pub fn board(&self, id: Option<&str>) -> bool {
        id.is_some_and(|id| self.folders.contains(id) || self.boards.contains(id))
    }
}

/// The folders as a list may show them: a shut one without anything in it, and nothing of those inside it.
pub(crate) fn shown(store: &Store, closed: &Closed, folders: Vec<Folder>) -> Result<Vec<Value>> {
    let locks = all(store)?;
    let mut out = Vec::new();
    for mut folder in folders {
        if folder.parent.as_ref().is_some_and(|p| closed.folder(p)) {
            continue;
        }
        let shut = closed.folder(&folder.id);
        if shut {
            folder.items.clear();
        }
        let lock = locks.get(&folder.id);
        let mut row = json!(folder);
        if lock.is_some_and(|l| l.locked) {
            row["lock"] = json!(if shut { "shut" } else { "open" });
        }
        if let Some(kept) = lock.map(|l| l.tabs.len()).filter(|n| *n > 0 && !shut) {
            row["kept"] = json!(kept);
        }
        out.push(row);
    }
    Ok(out)
}

/// The locked folders on the way from one to the top, itself included.
fn around(store: &Store, id: &str, locks: &HashMap<String, Lock>) -> Result<Vec<String>> {
    get_folder(store, id)?;
    // As the folders are listed: one whose parent is gone lies at the top.
    let parents: HashMap<String, Option<String>> = store.folders()?.into_iter().map(|f| (f.id, f.parent)).collect();
    let mut at = Some(id.to_owned());
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    while let Some(id) = at.filter(|id| seen.insert(id.clone())) {
        at = parents.get(&id).cloned().flatten();
        if locks.get(&id).is_some_and(|l| l.locked) {
            out.push(id);
        }
    }
    Ok(out)
}

pub(crate) fn set(store: &Store, id: &str, on: bool, desktop: &dyn Desktop) -> Result<Value> {
    get_folder(store, id)?;
    // A lock that nobody could open would be a loss.
    if !desktop.can_confirm() {
        return Err(Error::NotHere);
    }
    if on && !desktop.ready_to_confirm()? {
        return Err(Error::Desktop("this computer has no password, so a lock could never be opened".into()));
    }
    if !on && !desktop.confirm()? {
        return Ok(json!({ "cancelled": true }));
    }
    store.write(|s| {
        let mut lock = all(s)?.remove(id).unwrap_or_default();
        lock.locked = on;
        put(s, id, &lock)
    })?;
    store.opened.with(|open| open.remove(id));
    Ok(Value::Null)
}

pub(crate) fn open(store: &Store, id: &str, desktop: &dyn Desktop) -> Result<Value> {
    let chain = around(store, id, &all(store)?)?;
    if store.opened.with(|open| chain.iter().all(|id| open.contains(id))) {
        return Ok(json!({}));
    }
    // Nothing is held while the person thinks about it.
    if !desktop.confirm()? {
        return Ok(json!({ "cancelled": true }));
    }
    store.opened.with(|open| open.extend(chain));
    Ok(json!({}))
}

pub(crate) fn state(store: &Store, closed: &Closed) -> Result<Value> {
    let shut: Vec<Value> = store.folders()?.into_iter().filter(|f| closed.folder(&f.id)).map(|f| json!({ "id": f.id, "name": f.name, "color": f.color })).collect();
    Ok(json!({ "shut": shut, "boards": closed.boards }))
}

pub(crate) fn keep(store: &Store, id: &str, tabs: Vec<Site>) -> Result<Value> {
    store.write(|s| {
        let mut locks = all(s)?;
        if around(s, id, &locks)?.is_empty() {
            return Err(Error::Invalid("the folder has no lock"));
        }
        let mut lock = locks.remove(id).unwrap_or_default();
        for tab in tabs {
            if lock.tabs.len() < MAX_ITEMS && lock.tabs.iter().all(|t| t.url != tab.url) {
                lock.tabs.push(tab);
            }
        }
        put(s, id, &lock)
    })?;
    Ok(Value::Null)
}

pub(crate) fn take(store: &Store, closed: &Closed, id: &str) -> Result<Value> {
    if closed.folder(id) {
        return Err(Error::Shut);
    }
    store.write(|s| {
        let mut lock = all(s)?.remove(id).unwrap_or_default();
        let tabs = std::mem::take(&mut lock.tabs);
        put(s, id, &lock)?;
        Ok(json!({ "tabs": tabs }))
    })
}
