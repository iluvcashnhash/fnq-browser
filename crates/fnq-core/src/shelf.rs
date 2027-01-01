//! What a folder keeps for long: bookmarks in groups, GitHub repositories and Obsidian vaults.
//!
//! Tabs that were saved for later are not here. They are items of the folder itself.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::api::{Desktop, get_folder, page, short, title_or, web_url};
use crate::lock::Closed;
use crate::search::fold;
use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_THINGS: usize = 10_000;
const MAX_GROUPS: usize = 200;
/// How many things an answer describes. More than that nobody reads.
const TOLD: usize = 200;
const FOUND: usize = 20;
/// How many things can still be put back.
const MAX_REMEMBERED: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Entry {
    Group(Group),
    Thing(Thing),
}

/// A named part of the bookmarks of one folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub folder: String,
    pub name: String,
    pub order: i64,
    pub folded: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Thing {
    pub id: String,
    pub folder: String,
    pub title: String,
    pub order: i64,
    /// Milliseconds since the Unix epoch.
    pub created: i64,
    pub what: What,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum What {
    Bookmark { url: String, group: Option<String> },
    Repo { url: String },
    /// Obsidian's own number of it. Where it lies is Obsidian's business.
    Vault { vault: String },
}

/// A vault as Obsidian lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Vault {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkKind {
    Bookmark,
    Repo,
    /// A repository if the address is one, otherwise a bookmark.
    Auto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    title: String,
    url: String,
    kind: LinkKind,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    id: String,
    /// Only bookmarks have one.
    group: Option<String>,
}

impl Entry {
    pub fn id(&self) -> &str {
        match self {
            Entry::Group(g) => &g.id,
            Entry::Thing(t) => &t.id,
        }
    }

    fn folder(&self) -> &str {
        match self {
            Entry::Group(g) => &g.folder,
            Entry::Thing(t) => &t.folder,
        }
    }

    fn order(&self) -> i64 {
        match self {
            Entry::Group(g) => g.order,
            Entry::Thing(t) => t.order,
        }
    }
}

impl What {
    /// Two things with the same key are the same thing for a folder.
    fn key(&self) -> String {
        match self {
            What::Bookmark { url, .. } | What::Repo { url } => repo_of(url).map_or_else(|| url.clone(), |r| r.to_lowercase()),
            What::Vault { vault } => format!("vault:{vault}"),
        }
    }

    fn set_group(&mut self, to: Option<String>) {
        if let What::Bookmark { group, .. } = self {
            *group = to;
        }
    }
}

/// First parts of GitHub's own pages, which look like owners.
const NOT_OWNERS: [&str; 34] = [
    "about", "account", "apps", "codespaces", "collections", "contact", "customer-stories", "dashboard", "enterprise", "events", "explore", "features", "issues",
    "join", "login", "marketplace", "new", "notifications", "organizations", "orgs", "pricing", "pulls", "readme", "resources", "search", "security", "settings",
    "site", "solutions", "sponsors", "stars", "team", "topics", "trending",
];

/// The address of the repository, if this is the front page of one on GitHub.
pub fn repo_of(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    let github = matches!(url.host_str()?, "github.com" | "www.github.com") && url.port().is_none();
    // GitHub adds `tab` itself when somebody looks at the text of the front page.
    let plain = url.fragment().is_none() && url.query().is_none_or(|q| q.starts_with("tab=") && !q.contains('&'));
    let path = url.path().strip_prefix('/')?;
    let (owner, name) = path.strip_suffix('/').unwrap_or(path).split_once('/')?;
    let name = name.strip_suffix(".git").unwrap_or(name);
    let written = |text: &str, more: &str| !text.is_empty() && text.len() <= 100 && text.bytes().all(|b| b.is_ascii_alphanumeric() || more.as_bytes().contains(&b));
    let fits = written(owner, "-") && written(name, "-_.") && !matches!(name, "." | "..") && !NOT_OWNERS.contains(&owner.to_lowercase().as_str());
    (github && plain && fits).then(|| format!("https://github.com/{owner}/{name}"))
}

/* ---------- reading ---------- */

/// Groups first, and everything in its order.
fn all(store: &Store, folder: Option<&str>) -> Result<Vec<Entry>> {
    let mut out: Vec<Entry> = store.entries()?.into_iter().filter(|e| folder.is_none_or(|f| e.folder() == f)).collect();
    out.sort_by(|a, b| {
        let place = |e: &Entry| (matches!(e, Entry::Thing(_)), e.order());
        place(a).cmp(&place(b)).then_with(|| a.id().cmp(b.id()))
    });
    Ok(out)
}

fn things(store: &Store, folder: Option<&str>) -> Result<Vec<Thing>> {
    Ok(all(store, folder)?.into_iter().filter_map(|e| if let Entry::Thing(t) = e { Some(t) } else { None }).collect())
}

fn groups(store: &Store, folder: &str) -> Result<Vec<Group>> {
    Ok(all(store, Some(folder))?.into_iter().filter_map(|e| if let Entry::Group(g) = e { Some(g) } else { None }).collect())
}

fn thing(store: &Store, id: &str) -> Result<Thing> {
    if let Entry::Thing(t) = store.entry(id)? { Ok(t) } else { Err(Error::NotFound) }
}

fn group(store: &Store, id: &str) -> Result<Group> {
    if let Entry::Group(g) = store.entry(id)? { Ok(g) } else { Err(Error::NotFound) }
}

fn check_group(store: &Store, folder: &str, id: Option<&str>) -> Result<()> {
    match id {
        Some(id) if group(store, id)?.folder != folder => Err(Error::NotFound),
        _ => Ok(()),
    }
}

pub(crate) fn list(store: &Store, closed: &Closed, folder: Option<&str>, offset: usize) -> Result<Value> {
    let mut entries = all(store, folder)?;
    entries.retain(|e| !closed.folder(e.folder()));
    page("entries", &entries, offset)
}

/// The folder that a group or a thing belongs to, also of one that was just removed.
pub(crate) fn folder_of(store: &Store, id: &str) -> Result<Option<String>> {
    match store.entry(id) {
        Ok(entry) => Ok(Some(entry.folder().to_owned())),
        Err(Error::NotFound) => Ok(store.unshelved.borrow().iter().find(|e| e.id() == id).map(|e| e.folder().to_owned())),
        Err(e) => Err(e),
    }
}

pub(crate) fn find(store: &Store, closed: &Closed, query: &str) -> Result<Value> {
    let query = fold(query);
    let words: Vec<&str> = query.split_whitespace().collect();
    let mut hits: Vec<(usize, Thing)> = Vec::new();
    if !words.is_empty() {
        for t in things(store, None)?.into_iter().filter(|t| !closed.folder(&t.folder)) {
            let title = fold(&t.title);
            let url = if let What::Bookmark { url, .. } | What::Repo { url } = &t.what { fold(url) } else { String::new() };
            if words.iter().all(|w| title.contains(w) || url.contains(w)) {
                hits.push((words.iter().filter(|w| title.contains(**w)).count(), t));
            }
        }
    }
    hits.sort_by(|(a, ta), (b, tb)| b.cmp(a).then(tb.created.cmp(&ta.created)));
    Ok(json!({ "things": hits.into_iter().take(FOUND).map(|(_, t)| t).collect::<Vec<_>>() }))
}

/* ---------- changing ---------- */

fn put_thing(store: &Store, thing: Thing) -> Result<Value> {
    let out = json!(thing);
    store.put_entry(&Entry::Thing(thing))?;
    Ok(out)
}

fn put_group(store: &Store, group: Group) -> Result<Value> {
    let out = json!(group);
    store.put_entry(&Entry::Group(group))?;
    Ok(out)
}

/// The place behind everything, also behind what may still come back.
fn next_order(store: &Store, folder: &str) -> Result<i64> {
    let kept = store.entries()?.iter().filter(|e| e.folder() == folder).map(Entry::order).max();
    let gone = store.unshelved.borrow().iter().filter(|e| e.folder() == folder).map(Entry::order).max();
    Ok(kept.max(gone).map_or(0, |n| n + 1))
}

fn remember(store: &Store, entries: Vec<Entry>) {
    let mut kept = store.unshelved.borrow_mut();
    let new: HashSet<&str> = entries.iter().map(Entry::id).collect();
    kept.retain(|e| !new.contains(e.id()));
    kept.extend(entries);
    let extra = kept.len().saturating_sub(MAX_REMEMBERED);
    kept.drain(..extra);
}

/// Puts things behind the others of a folder. What it has already is only named.
fn put_all(store: &Store, folder: &str, new: Vec<(String, What)>, refused: usize, now: i64) -> Result<Value> {
    get_folder(store, folder)?;
    let mut here: HashMap<String, Thing> = things(store, Some(folder))?.into_iter().map(|t| (t.what.key(), t)).collect();
    let mut order = next_order(store, folder)?;
    let (mut ids, mut added, mut known) = (Vec::new(), Vec::new(), Vec::new());
    for (title, what) in new {
        let key = what.key();
        if let Some(t) = here.get(&key) {
            if known.len() < TOLD && !ids.contains(&t.id) {
                known.push(t.clone());
            }
            continue;
        }
        if here.len() >= MAX_THINGS {
            return Err(Error::Invalid("the folder is full"));
        }
        let thing = Thing { id: new_id()?, folder: folder.into(), title, order, created: now, what };
        order += 1;
        store.put_entry(&Entry::Thing(thing.clone()))?;
        ids.push(thing.id.clone());
        if added.len() < TOLD {
            added.push(thing.clone());
        }
        here.insert(key, thing);
    }
    Ok(json!({ "ids": ids, "added": added, "known": known, "refused": refused }))
}

pub(crate) fn add(store: &Store, folder: &str, group: Option<String>, links: Vec<Link>, now: i64) -> Result<Value> {
    let count = links.len();
    let new: Vec<(String, What)> = links
        .into_iter()
        .filter_map(|link| {
            let url = web_url(&link.url).ok()?;
            let repo = if link.kind == LinkKind::Bookmark { None } else { repo_of(url.as_str()) };
            match repo {
                Some(url) => Some((repo_name(&url).into(), What::Repo { url })),
                None if link.kind == LinkKind::Repo => None,
                None => Some((title_or(&link.title, url.host_str().unwrap_or_default()), What::Bookmark { url: url.into(), group: group.clone() })),
            }
        })
        .collect();
    store.write(|s| {
        get_folder(s, folder)?;
        check_group(s, folder, group.as_deref())?;
        let refused = count - new.len();
        put_all(s, folder, new, refused, now)
    })
}

fn repo_name(url: &str) -> &str {
    url.strip_prefix("https://github.com/").unwrap_or(url)
}

pub(crate) fn add_vault(store: &Store, folder: &str, id: &str, desktop: &dyn Desktop) -> Result<Value> {
    let vault = desktop.vaults()?.into_iter().find(|v| v.id == id).ok_or(Error::NotFound)?;
    store.write(|s| put_all(s, folder, vec![(title_or(&vault.name, "Obsidian"), What::Vault { vault: vault.id })], 0, desktop.now_ms()))
}

pub(crate) fn open(store: &Store, id: &str, desktop: &dyn Desktop) -> Result<Value> {
    let What::Vault { vault } = thing(store, id)?.what else { return Err(Error::Invalid("the browser opens web addresses")) };
    desktop.open_vault(&vault)?;
    Ok(Value::Null)
}

pub(crate) fn edit(store: &Store, id: &str, title: &str, url: Option<&str>) -> Result<Value> {
    let title = short(title)?;
    let new = url.map(web_url).transpose()?;
    store.write(|s| {
        let mut thing = thing(s, id)?;
        thing.title = title;
        if let Some(new) = new {
            match &mut thing.what {
                What::Bookmark { url, .. } => *url = new.into(),
                What::Repo { url } => *url = repo_of(new.as_str()).ok_or(Error::Invalid("not a repository"))?,
                What::Vault { .. } => return Err(Error::Invalid("a vault has no address")),
            }
            let key = thing.what.key();
            if things(s, Some(&thing.folder))?.iter().any(|t| t.id != thing.id && t.what.key() == key) {
                return Err(Error::NameTaken);
            }
        }
        put_thing(s, thing)
    })
}

pub(crate) fn turn(store: &Store, id: &str) -> Result<Value> {
    store.write(|s| {
        let mut thing = thing(s, id)?;
        thing.what = match thing.what {
            What::Bookmark { url, .. } => What::Repo { url: repo_of(&url).ok_or(Error::Invalid("not a repository"))? },
            What::Repo { url } => What::Bookmark { url, group: None },
            What::Vault { .. } => return Err(Error::Invalid("not a repository")),
        };
        put_thing(s, thing)
    })
}

/// Gives the places of some, sorted, to the same ones in their new order.
fn shared_out(orders: impl Iterator<Item = i64>) -> Vec<i64> {
    let mut places: Vec<i64> = orders.collect();
    places.sort_unstable();
    places
}

pub(crate) fn order(store: &Store, folder: &str, places: Vec<Place>) -> Result<Value> {
    store.write(|s| {
        let known: HashSet<String> = groups(s, folder)?.into_iter().map(|g| g.id).collect();
        if places.iter().any(|p| p.group.as_ref().is_some_and(|g| !known.contains(g))) {
            return Err(Error::NotFound);
        }
        let mut here: HashMap<String, Thing> = things(s, Some(folder))?.into_iter().map(|t| (t.id.clone(), t)).collect();
        // Something may have been removed since the page was drawn.
        let named: Vec<(Thing, Option<String>)> = places.into_iter().filter_map(|p| Some((here.remove(&p.id)?, p.group))).collect();
        let orders = shared_out(named.iter().map(|(t, _)| t.order));
        for ((mut thing, group), order) in named.into_iter().zip(orders) {
            let before = thing.clone();
            thing.order = order;
            thing.what.set_group(group);
            if thing != before {
                put_thing(s, thing)?;
            }
        }
        Ok(Value::Null)
    })
}

pub(crate) fn remove(store: &Store, ids: &[String]) -> Result<Value> {
    let gone = store.write(|s| {
        let mut gone = Vec::new();
        for id in ids {
            match thing(s, id) {
                Ok(t) => gone.push(Entry::Thing(t)),
                Err(Error::NotFound) => continue, // another page was faster
                Err(e) => return Err(e),
            }
            s.drop_entry(id)?;
        }
        Ok(gone)
    })?;
    remember(store, gone);
    Ok(Value::Null)
}

pub(crate) fn shift(store: &Store, ids: &[String], to: &str) -> Result<Value> {
    let before = store.write(|s| {
        get_folder(s, to)?;
        let mut there: HashSet<String> = things(s, Some(to))?.iter().map(|t| t.what.key()).collect();
        let mut order = next_order(s, to)?;
        let mut before = Vec::new();
        for id in ids {
            let mut thing = thing(s, id)?;
            if thing.folder == to {
                continue;
            }
            before.push(Entry::Thing(thing.clone()));
            if !there.insert(thing.what.key()) {
                s.drop_entry(id)?;
                continue;
            }
            if there.len() > MAX_THINGS {
                return Err(Error::Invalid("the folder is full"));
            }
            (thing.folder, thing.order) = (to.into(), order);
            thing.what.set_group(None);
            order += 1;
            put_thing(s, thing)?;
        }
        Ok(before)
    })?;
    remember(store, before);
    Ok(Value::Null)
}

pub(crate) fn restore(store: &Store, ids: &[String]) -> Result<Value> {
    let wanted: HashSet<&String> = ids.iter().collect();
    let mut back: Vec<Entry> = store.unshelved.borrow().iter().filter(|e| wanted.iter().any(|id| *id == e.id())).cloned().collect();
    // Groups first, so that their bookmarks find them.
    back.sort_by_key(|e| (matches!(e, Entry::Thing(_)), e.order()));
    store.write(|s| {
        let mut taken: HashMap<String, HashSet<String>> = HashMap::new();
        for entry in back {
            match get_folder(s, entry.folder()) {
                Ok(_) => {}
                Err(Error::NotFound) => continue,
                Err(e) => return Err(e),
            }
            let Entry::Thing(mut thing) = entry else {
                s.put_entry(&entry)?;
                continue;
            };
            if !taken.contains_key(&thing.folder) {
                let keys = things(s, Some(&thing.folder))?.iter().filter(|t| !wanted.contains(&t.id)).map(|t| t.what.key()).collect();
                taken.insert(thing.folder.clone(), keys);
            }
            if !taken.get_mut(&thing.folder).is_some_and(|keys| keys.insert(thing.what.key())) {
                continue;
            }
            let own = if let What::Bookmark { group, .. } = &thing.what { group.clone() } else { None };
            match check_group(s, &thing.folder, own.as_deref()) {
                Ok(()) => {}
                Err(Error::NotFound) => thing.what.set_group(None),
                Err(e) => return Err(e),
            }
            put_thing(s, thing)?;
        }
        Ok(Value::Null)
    })?;
    store.unshelved.borrow_mut().retain(|e| !wanted.iter().any(|id| *id == e.id()));
    Ok(Value::Null)
}

/// Drops everything of a folder that is being deleted.
pub(crate) fn forget(store: &Store, folder: &str) -> Result<()> {
    for entry in store.entries()?.iter().filter(|e| e.folder() == folder) {
        store.drop_entry(entry.id())?;
    }
    Ok(())
}

/* ---------- groups ---------- */

pub(crate) fn add_group(store: &Store, folder: &str, name: &str) -> Result<Value> {
    let name = short(name)?;
    store.write(|s| {
        get_folder(s, folder)?;
        if groups(s, folder)?.len() >= MAX_GROUPS {
            return Err(Error::Invalid("too many groups"));
        }
        let order = next_order(s, folder)?;
        put_group(s, Group { id: new_id()?, folder: folder.into(), name, order, folded: false })
    })
}

pub(crate) fn edit_group(store: &Store, id: &str, name: &str, folded: bool) -> Result<Value> {
    let name = short(name)?;
    store.write(|s| put_group(s, Group { name, folded, ..group(s, id)? }))
}

pub(crate) fn order_groups(store: &Store, folder: &str, ids: &[String]) -> Result<Value> {
    store.write(|s| {
        let mut here: HashMap<String, Group> = groups(s, folder)?.into_iter().map(|g| (g.id.clone(), g)).collect();
        let named: Vec<Group> = ids.iter().filter_map(|id| here.remove(id)).collect();
        let orders = shared_out(named.iter().map(|g| g.order));
        for (group, order) in named.into_iter().zip(orders) {
            put_group(s, Group { order, ..group })?;
        }
        Ok(Value::Null)
    })
}

pub(crate) fn remove_group(store: &Store, id: &str) -> Result<Value> {
    let before = store.write(|s| {
        let gone = group(s, id)?;
        let mut before = Vec::new();
        for mut thing in things(s, Some(&gone.folder))? {
            if matches!(&thing.what, What::Bookmark { group: Some(g), .. } if g == id) {
                before.push(Entry::Thing(thing.clone()));
                thing.what.set_group(None);
                put_thing(s, thing)?;
            }
        }
        s.drop_entry(id)?;
        before.push(Entry::Group(gone));
        Ok(before)
    })?;
    remember(store, before);
    Ok(Value::Null)
}
