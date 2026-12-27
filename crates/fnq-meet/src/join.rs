//! Joins what two sides have made of the state on which they last agreed. Nothing here touches a store.
//!
//! The rules, in the words of the person: what one side has changed is taken over. What one side has removed
//! goes, unless the other side has changed it. A folder, a board and a group count as changed when something
//! was put into them or changed inside, and then they stay with all that was in them. No text is ever dropped:
//! where both have changed the same lines, there are two cards afterwards.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use fnq_core::api::{HOME_TASKS, MAX_BODY, MAX_ITEMS};
use fnq_core::rows::Table;
use fnq_core::shelf::repo_of;
use serde_json::{Value, json};

use crate::lines;
use crate::state::{Fields, Key, State, hash};

/// What the rows alone do not say.
#[derive(Debug, Clone, Default)]
pub struct How {
    /// Rows that one side does not know. They stay as they are on each side.
    pub held: BTreeSet<Key>,
    /// Things that the person wants to keep although one side has removed them.
    pub spare: Spare,
}

/// Rows, and items of folders by their ids.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Spare {
    pub rows: BTreeSet<Key>,
    pub items: BTreeSet<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Joined {
    pub state: State,
    /// Cards that lie there twice now, because both sides had changed the same lines.
    pub kept_both: usize,
    /// Those of which the other text lies next to them.
    pub beside: BTreeSet<String>,
    /// Pages that both sides had saved. One of each two is enough.
    pub doubles: BTreeSet<String>,
}

type Rows = BTreeMap<String, Fields>;

/// Names of fields that exist only while joining. No field of fnq begins with a space.
const IN: &str = " in";
const GROUP: &str = " group";
const AVATAR: &str = " avatar";
const COVER: &str = " cover";

/// Changes of these alone do not save something from being removed. Putting things in order changes them on many rows at once.
const LIGHT_FOLDER: &[&str] = &["order"];
const LIGHT_SHELF: &[&str] = &["order", "folded", "created"];
const LIGHT_CARD: &[&str] = &["x", "y", "w", "h", "layer", "rev", "created", "updated"];

/// As JSON. A folder travels in one answer, together with its items.
const MAX_FOLDER: usize = 500_000;
const MAX_LINKS: usize = 100;
const MAX_LABEL: usize = 120;

/* ---------- fields ---------- */

fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
    a.filter(|v| !v.is_null()) == b.filter(|v| !v.is_null())
}

fn text<'a>(row: &'a Fields, name: &str) -> &'a str {
    row.get(name).and_then(Value::as_str).unwrap_or_default()
}

fn at<'a>(row: &'a Fields, name: &str) -> Option<&'a str> {
    row.get(name).and_then(Value::as_str)
}

fn number(row: &Fields, name: &str) -> i64 {
    row.get(name).and_then(Value::as_i64).unwrap_or_default()
}

fn flag(row: &Fields, name: &str) -> bool {
    row.get(name).and_then(Value::as_bool).unwrap_or_default()
}

fn touched(old: &Fields, new: &Fields, light: &[&str]) -> bool {
    old.keys().chain(new.keys()).any(|name| !light.contains(&name.as_str()) && !same(old.get(name), new.get(name)))
}

/// New, or changed in more than its place in a row.
fn fresh(old: Option<&Fields>, new: &Fields, light: &[&str]) -> bool {
    old.is_none_or(|old| touched(old, new, light))
}

/// Takes some fields together from one side. Ours, if both sides have changed them.
fn from_theirs(base: Option<&Fields>, ours: &Fields, theirs: &Fields, names: &[&str]) -> bool {
    let equal = |a: &Fields, b: &Fields| names.iter().all(|n| same(a.get(*n), b.get(*n)));
    base.is_some_and(|b| equal(b, ours) && !equal(b, theirs))
}

fn copy(from: &Fields, to: &mut Fields, names: &[&str]) {
    for name in names {
        match from.get(*name) {
            Some(value) => drop(to.insert((*name).into(), value.clone())),
            None => drop(to.remove(*name)),
        }
    }
}

/// Every field by itself.
fn fields(_id: &str, base: Option<&Fields>, ours: &Fields, theirs: &Fields) -> Fields {
    let mut out = ours.clone();
    for name in ours.keys().chain(theirs.keys()) {
        if from_theirs(base, ours, theirs, &[name]) {
            copy(theirs, &mut out, &[name]);
        } else if base.is_none() && !ours.contains_key(name) {
            copy(theirs, &mut out, &[name]);
        }
    }
    out
}

/// Joins the rows of one kind. What one side has removed goes, unless the other has changed it.
fn rows(base: &Rows, ours: &Rows, theirs: &Rows, light: &[&str], spare: impl Fn(&str) -> bool, mut both: impl FnMut(&str, Option<&Fields>, &Fields, &Fields) -> Fields) -> Rows {
    let ids: BTreeSet<&String> = ours.keys().chain(theirs.keys()).collect();
    ids.into_iter()
        .filter_map(|id| {
            let row = match (base.get(id), ours.get(id), theirs.get(id)) {
                (old, Some(o), Some(t)) => both(id, old, o, t),
                (Some(old), Some(left), None) | (Some(old), None, Some(left)) => {
                    if !spare(id) && !touched(old, left, light) {
                        return None;
                    }
                    left.clone()
                }
                (None, Some(new), None) | (None, None, Some(new)) => new.clone(),
                (_, None, None) => return None,
            };
            Some((id.clone(), row))
        })
        .collect()
}

/* ---------- taking a state apart ---------- */

#[derive(Debug, Clone, Default)]
struct Parts {
    folders: Rows,
    /// By their ids, wherever they lie, so that a moved one is still the same.
    items: Rows,
    /// The order of the items in every folder.
    lists: BTreeMap<String, Vec<String>>,
    boards: Rows,
    cards: Rows,
    shelves: Rows,
}

fn items(row: &Fields) -> impl Iterator<Item = &Fields> {
    row.get("items").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_object)
}

/// Items that lie in two folders of one side at once. Each of them is one of its own.
fn twins(states: [&State; 3]) -> HashSet<String> {
    let mut out = HashSet::new();
    for state in states {
        let mut seen = HashSet::new();
        for item in state.0.iter().filter(|((table, _), _)| *table == Table::Folders).flat_map(|(_, row)| items(row)) {
            if !seen.insert(text(item, "id")) {
                out.insert(text(item, "id").to_owned());
            }
        }
    }
    out
}

fn is_plain(cover: &Value) -> bool {
    *cover == json!({ "kind": "plain" })
}

impl Parts {
    fn new(state: &State, twins: &HashSet<String>) -> Self {
        let mut out = Parts::default();
        for ((table, id), row) in &state.0 {
            let mut row = row.clone();
            match table {
                Table::Folders => {
                    let mut list = Vec::new();
                    for item in items(&row) {
                        let own = text(item, "id");
                        let name = if twins.contains(own) { format!("{id}/{own}") } else { own.to_owned() };
                        let mut item = item.clone();
                        item.insert(IN.into(), json!(id));
                        out.items.insert(name.clone(), item);
                        list.push(name);
                    }
                    out.lists.insert(id.clone(), list);
                    row.remove("items");
                    if let Some(Value::Object(mut look)) = row.remove("look") {
                        row.extend(look.remove("avatar").map(|v| (AVATAR.into(), v)));
                        row.extend(look.remove("cover").filter(|v| !is_plain(v)).map(|v| (COVER.into(), v)));
                    }
                    out.folders.insert(id.clone(), row);
                }
                Table::Boards => drop(out.boards.insert(id.clone(), row)),
                Table::Cards => drop(out.cards.insert(id.clone(), row)),
                Table::Shelves => {
                    if let Some(group) = row.get_mut("what").and_then(Value::as_object_mut).and_then(|what| what.remove("group")) {
                        row.insert(GROUP.into(), group);
                    }
                    out.shelves.insert(id.clone(), row);
                }
            }
        }
        out
    }

    fn state(self) -> State {
        let Parts { folders, mut items, mut lists, boards, cards, shelves } = self;
        let mut out = BTreeMap::new();
        for (id, mut row) in folders {
            let list = lists.remove(&id).unwrap_or_default().into_iter().filter_map(|name| {
                let mut item = items.remove(&name)?;
                item.remove(IN);
                Some(Value::Object(item))
            });
            row.insert("items".into(), list.collect());
            let (avatar, cover) = (row.remove(AVATAR), row.remove(COVER));
            row.insert("look".into(), json!({ "avatar": avatar, "cover": cover.filter(|c| !c.is_null()).unwrap_or_else(|| json!({ "kind": "plain" })) }));
            out.insert((Table::Folders, id), row);
        }
        for (id, mut row) in shelves {
            let group = row.remove(GROUP);
            if let Some(what) = row.get_mut("what").and_then(Value::as_object_mut).filter(|w| text(w, "kind") == "bookmark") {
                what.insert("group".into(), group.unwrap_or_default());
            }
            out.insert((Table::Shelves, id), row);
        }
        out.extend(boards.into_iter().map(|(id, row)| ((Table::Boards, id), row)));
        out.extend(cards.into_iter().map(|(id, row)| ((Table::Cards, id), row)));
        State(out)
    }
}

/* ---------- what was put into something that the other side has removed ---------- */

/// Whatever lies in a folder, removed or not, up to the top.
fn above(folders: &Rows, id: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut next = folders.get(id).and_then(|f| at(f, "parent"));
    while let Some(id) = next.filter(|id| !out.iter().any(|o| o == id)) {
        out.push(id.to_owned());
        next = folders.get(id).and_then(|f| at(f, "parent"));
    }
    out
}

/// `here` as it would be if it had not removed those folders, boards and groups which stay, because `there` has gone on using them.
fn healed(base: &Parts, here: &Parts, there: &Parts, spare: &BTreeSet<Key>) -> Parts {
    let mut out = here.clone();
    let spared = |table, id: &String| spare.contains(&(table, id.clone()));
    let lies = |row: &Fields, name: &str, id: &str| at(row, name) == Some(id);
    // Lies there now, and did not before or was different.
    let used = |old: &Rows, new: &Rows, name: &str, id: &str, light: &[&str]| new.iter().any(|(own, row)| lies(row, name, id) && !flag(row, "trashed") && fresh(old.get(own), row, light));

    for (id, was) in base.folders.iter().filter(|(id, _)| !here.folders.contains_key(*id)) {
        let Some(now) = there.folders.get(id) else { continue };
        let inside = used(&base.items, &there.items, IN, id, &[])
            || used(&base.shelves, &there.shelves, "folder", id, LIGHT_SHELF)
            || used(&base.boards, &there.boards, "folder", id, LIGHT_FOLDER)
            || used(&base.cards, &there.cards, "folder", id, LIGHT_CARD)
            || there.folders.iter().any(|(own, row)| lies(row, "parent", id) && !base.folders.get(own).is_some_and(|b| lies(b, "parent", id)));
        if !(inside || spared(Table::Folders, id) || touched(was, now, LIGHT_FOLDER)) {
            continue;
        }
        out.folders.insert(id.clone(), was.clone());
        out.lists.insert(id.clone(), base.lists.get(id).cloned().unwrap_or_default());
        for (name, item) in base.items.iter().filter(|(name, item)| lies(item, IN, id) && !here.items.contains_key(*name)) {
            out.items.insert(name.clone(), item.clone());
        }
        for (name, entry) in base.shelves.iter().filter(|(name, entry)| lies(entry, "folder", id) && !here.shelves.contains_key(*name)) {
            out.shelves.insert(name.clone(), entry.clone());
        }
        // Removing a folder puts what lies in it to where nothing is chosen.
        for (old, new) in [(&base.cards, &mut out.cards), (&base.boards, &mut out.boards)] {
            for (_, row) in new.iter_mut().filter(|(own, row)| at(row, "folder").is_none() && old.get(*own).is_some_and(|b| lies(b, "folder", id))) {
                row.insert("folder".into(), json!(id));
            }
        }
        let upwards = above(&base.folders, id);
        for (own, row) in &mut out.folders {
            let moved = at(row, "parent").is_none_or(|p| upwards.iter().any(|u| u == p));
            if own != id && moved && base.folders.get(own).is_some_and(|b| lies(b, "parent", id)) {
                row.insert("parent".into(), json!(id));
            }
        }
    }
    for (id, was) in base.boards.iter().filter(|(id, _)| !here.boards.contains_key(*id)) {
        let Some(now) = there.boards.get(id) else { continue };
        if !(used(&base.cards, &there.cards, "folder", id, LIGHT_CARD) || spared(Table::Boards, id) || touched(was, now, LIGHT_FOLDER)) {
            continue;
        }
        out.boards.insert(id.clone(), was.clone());
        for (own, row) in &mut out.cards {
            // Removing a board throws its cards away.
            if let Some(old) = base.cards.get(own).filter(|b| lies(b, "folder", id) && at(row, "folder").is_none() && flag(row, "trashed")) {
                copy(old, row, &["folder", "trashed"]);
            }
        }
    }
    for (id, was) in &base.shelves {
        if out.shelves.contains_key(id) {
            continue;
        }
        let Some(now) = there.shelves.get(id).filter(|_| text(was, "type") == "group") else { continue };
        if !(used(&base.shelves, &there.shelves, GROUP, id, LIGHT_SHELF) || spared(Table::Shelves, id) || touched(was, now, LIGHT_SHELF)) {
            continue;
        }
        out.shelves.insert(id.clone(), was.clone());
        let folder = at(was, "folder");
        for (own, row) in out.shelves.iter_mut().filter(|(_, row)| at(row, GROUP).is_none() && at(row, "folder") == folder) {
            if base.shelves.get(own).is_some_and(|b| lies(b, GROUP, id)) {
                row.insert(GROUP.into(), json!(id));
            }
        }
    }
    out
}

/* ---------- cards ---------- */

const TEXT: [&str; 3] = ["title", "body", "source"];

/// One text out of two. `None` if both sides have changed the same part of it.
fn words(id: &str, base: Option<&Fields>, ours: &Fields, theirs: &Fields) -> Option<Fields> {
    let mut out = Fields::new();
    for name in ["title", "source"] {
        let (o, t) = (ours.get(name), theirs.get(name));
        let from = if same(o, t) || base.is_some_and(|b| same(t, b.get(name))) {
            ours
        } else if base.is_some_and(|b| same(o, b.get(name))) {
            theirs
        } else {
            return None;
        };
        copy(from, &mut out, &[name]);
    }
    let (o, t) = (text(ours, "body"), text(theirs, "body"));
    let body = match base {
        _ if o == t => o.to_owned(),
        Some(b) => lines::join(text(b, "body"), o, t)?,
        None if id == HOME_TASKS => lines::join_tasks(o, t)?,
        None => return None,
    };
    let fits = json!(body).to_string().len() <= MAX_BODY || body == o || body == t;
    out.insert("body".into(), json!(body));
    fits.then_some(out)
}

/// The words on a line. If both sides have written some, both stay, as far as there is room.
fn label(base: Option<&str>, ours: &str, theirs: &str) -> Option<String> {
    if ours == theirs || base == Some(theirs) {
        return Some(ours.to_owned());
    }
    // Words that one side took away are gone only if the other side has left them alone.
    if ours.is_empty() || base == Some(ours) {
        return Some(theirs.to_owned());
    }
    if theirs.is_empty() {
        return Some(ours.to_owned());
    }
    let both = format!("{ours} / {theirs}");
    (both.chars().count() <= MAX_LABEL).then_some(both)
}

fn links(row: Option<&Fields>) -> Vec<(&str, &str)> {
    let list = row.and_then(|r| r.get("links")).and_then(Value::as_array);
    list.into_iter().flatten().filter_map(Value::as_object).map(|l| (text(l, "from"), text(l, "label"))).collect()
}

/// The words on all lines that come to a card, and the lines themselves. `None` if there is no room for all of them.
fn wires(base: Option<&Fields>, ours: &Fields, theirs: &Fields) -> Option<(String, Vec<Value>)> {
    let first = label(base.map(|b| text(b, "label")), text(ours, "label"), text(theirs, "label"))?;
    let (b, o, t) = (links(base), links(Some(ours)), links(Some(theirs)));
    let find = |list: &[(&str, &str)], from: &str| list.iter().find(|(f, _)| *f == from).map(|(_, words)| (*words).to_owned());
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for (from, _) in o.iter().chain(&t).filter(|(from, _)| seen.insert(*from)) {
        let words = match (find(&b, from), find(&o, from), find(&t, from)) {
            (old, Some(o), Some(t)) => label(old.as_deref(), &o, &t)?,
            (Some(old), Some(left), None) | (Some(old), None, Some(left)) if old == left => continue,
            (_, Some(left), _) | (_, _, Some(left)) => left,
            (_, None, None) => continue,
        };
        out.push(if words.is_empty() { json!({ "from": from }) } else { json!({ "from": from, "label": words }) });
    }
    (out.len() <= MAX_LINKS).then_some((first, out))
}

/// Joins a card. The second one is what did not fit into the first.
fn card(id: &str, base: Option<&Fields>, ours: &Fields, theirs: &Fields, spare: bool) -> (Fields, Option<Fields>) {
    let mut out = fields(id, base, ours, theirs);
    // A place on a board belongs to that board.
    if from_theirs(base, ours, theirs, &["folder"]) {
        copy(theirs, &mut out, &["folder", "parent", "x", "y"]);
    } else if base.is_some_and(|b| !same(b.get("folder"), ours.get("folder"))) {
        copy(ours, &mut out, &["folder", "parent", "x", "y"]);
    } else {
        copy(if from_theirs(base, ours, theirs, &["x", "y"]) { theirs } else { ours }, &mut out, &["x", "y"]);
    }
    copy(if from_theirs(base, ours, theirs, &["w", "h"]) { theirs } else { ours }, &mut out, &["w", "h"]);

    // Throwing a card away is removing it: it stays where it was if the other side has gone on writing.
    match base {
        None => drop(out.insert("trashed".into(), json!(flag(ours, "trashed") && flag(theirs, "trashed")))),
        Some(b) => {
            for (thrown, other) in [(ours, theirs), (theirs, ours)] {
                let wrote = ["title", "body", "source", "label", "links", "art"].iter().any(|n| !same(b.get(*n), other.get(*n)));
                if flag(thrown, "trashed") && !flag(b, "trashed") && !flag(other, "trashed") && (wrote || spare) {
                    copy(other, &mut out, &["folder", "parent", "x", "y", "trashed"]);
                }
            }
        }
    }

    let later = |name: &str| json!(number(ours, name).max(number(theirs, name)));
    out.insert("updated".into(), later("updated"));
    out.insert("created".into(), json!(number(ours, "created").min(number(theirs, "created"))));
    let (one, wired) = (words(id, base, ours, theirs), wires(base, ours, theirs));
    let mut second = None;
    if let (Some(one), Some((label, links))) = (one, wired) {
        out.extend(one);
        out.remove("label");
        out.remove("links");
        if !label.is_empty() {
            out.insert("label".into(), json!(label));
        }
        if !links.is_empty() {
            out.insert("links".into(), json!(links));
        }
    } else {
        let (winner, other) = if number(theirs, "updated") > number(ours, "updated") { (theirs, ours) } else { (ours, theirs) };
        copy(winner, &mut out, &["title", "body", "source", "label", "links"]);
        let mut next = other.clone();
        copy(&out, &mut next, &["folder", "parent", "y", "trashed", "layer"]);
        let place = |name: &str| out.get(name).and_then(Value::as_f64);
        next.insert("x".into(), json!((place("x").unwrap_or_default() + place("w").unwrap_or(260.0) + 24.0).min(1e6)));
        second = Some(next);
    }
    // An open card is saved with the number of the text that it shows. Another text needs another number.
    let top = number(ours, "rev").max(number(theirs, "rev"));
    let stale = [ours, theirs].iter().any(|side| number(side, "rev") == top && TEXT.iter().any(|n| !same(side.get(*n), out.get(*n))));
    out.insert("rev".into(), json!(top + i64::from(stale)));
    (out, second)
}

/* ---------- order and doubles ---------- */

/// Puts both orders into one. Ours leads, unless only the other side has changed the order.
fn order(base: &[String], ours: &[String], theirs: &[String], stay: &BTreeSet<&String>) -> Vec<String> {
    let moved = |side: &[String]| {
        let (was, is): (HashSet<&String>, HashSet<&String>) = (base.iter().collect(), side.iter().collect());
        !base.iter().filter(|x| is.contains(x)).eq(side.iter().filter(|x| was.contains(x)))
    };
    let (lead, other) = if ours.is_empty() || (moved(theirs) && !moved(ours)) { (theirs, ours) } else { (ours, theirs) };
    let mut out: Vec<String> = lead.iter().filter(|x| stay.contains(x)).cloned().collect();
    let beside: HashSet<&String> = other.iter().collect();
    for (n, own) in other.iter().enumerate().filter(|(_, x)| stay.contains(x)) {
        if out.contains(own) {
            continue;
        }
        // What was put at the end belongs to the end, wherever its neighbour has gone.
        if !other[n..].iter().any(|x| out.contains(x)) {
            out.push(own.clone());
            continue;
        }
        let before = other[..n].iter().rev().find_map(|x| out.iter().position(|o| o == x));
        let mut place = match before {
            Some(place) => place + 1,
            None => other[n..].iter().find_map(|x| out.iter().position(|o| o == x)).unwrap_or(out.len()),
        };
        // What the leading side has added at the same place comes first.
        while before.is_some() && out.get(place).is_some_and(|x| !beside.contains(x)) {
            place += 1;
        }
        out.insert(place, own.clone());
    }
    for own in base.iter().chain(stay.iter().copied()).filter(|x| stay.contains(x)) {
        if !out.contains(own) {
            out.push(own.clone());
        }
    }
    out
}

/// Finds things that both sides have put into one folder. A side that has two of them itself keeps both.
fn doubles(out: &Rows, base: &Rows, ours: &Rows, theirs: &Rows, folder: &str, what: impl Fn(&Fields) -> Option<String>) -> Vec<String> {
    let mut seen: HashMap<(String, String), Vec<&String>> = HashMap::new();
    for (id, row) in out {
        if let (Some(place), Some(what)) = (at(row, folder), what(row)) {
            seen.entry((place.to_owned(), what)).or_default().push(id);
        }
    }
    let mut gone = Vec::new();
    for mut ids in seen.into_values().filter(|ids| ids.len() > 1) {
        // The one that both know stays, then ours.
        ids.sort_by_key(|id| (!base.contains_key(*id), !ours.contains_key(*id), (*id).clone()));
        let first = ids[0];
        for id in &ids[1..] {
            let together = [ours, theirs].iter().any(|side| side.contains_key(first) && side.contains_key(*id));
            if !together && !base.contains_key(*id) {
                gone.push((*id).clone());
            }
        }
    }
    gone
}

fn thing(row: &Fields) -> Option<String> {
    let what = row.get("what")?.as_object()?;
    match at(what, "url") {
        Some(url) => Some(repo_of(url).map_or_else(|| url.to_owned(), |r| r.to_lowercase())),
        None => Some(format!("vault:{}", at(what, "vault")?)),
    }
}

/* ---------- what the rows say about each other ---------- */

/// Cuts rings that neither side has made alone. `ours` has none, so going back to it ends every ring.
fn cut_rings(rows: &mut Rows, ours: &Rows) {
    // Those from which the way up is known to end.
    let mut fine: HashSet<String> = HashSet::new();
    loop {
        let ring = rows.keys().find_map(|start| {
            let (mut way, mut steps, mut next) = (vec![start.clone()], HashMap::from([(start.clone(), 0)]), at(&rows[start], "parent"));
            while let Some(id) = next.filter(|id| !fine.contains(*id)) {
                if let Some(from) = steps.get(id) {
                    return Some(way.split_off(*from));
                }
                let Some(row) = rows.get(id) else { break };
                next = at(row, "parent");
                steps.insert(id.to_owned(), way.len());
                way.push(id.to_owned());
            }
            fine.extend(way);
            None
        });
        let Some(ring) = ring else { return };
        let own = |id: &String| ours.get(id).and_then(|o| at(o, "parent")).filter(|p| rows.contains_key(*p)).map(str::to_owned);
        let back: Vec<(String, Option<String>)> = ring.iter().map(|id| (id.clone(), own(id))).filter(|(id, p)| at(&rows[id], "parent") != p.as_deref()).collect();
        if back.is_empty() {
            let first = ring.iter().min().cloned().unwrap_or_default();
            rows.entry(first).and_modify(|r| drop(r.insert("parent".into(), Value::Null)));
        }
        for (id, parent) in back {
            rows.entry(id).and_modify(|r| drop(r.insert("parent".into(), json!(parent))));
        }
    }
}

fn repair(out: &mut Parts, sides: [&Parts; 3], held: &BTreeSet<Key>) {
    let holds = |table, id: &str| held.contains(&(table, id.to_owned()));
    let known = |id: &str| sides.iter().any(|s| s.folders.contains_key(id) || s.boards.contains_key(id));
    // An item or a bookmark in no folder would be lost, so its folder comes back.
    let homes: Vec<String> = out.items.values().filter_map(|i| at(i, IN)).chain(out.shelves.values().filter_map(|s| at(s, "folder"))).map(str::to_owned).collect();
    for id in homes {
        if !out.folders.contains_key(&id) && let Some(row) = sides.iter().find_map(|s| s.folders.get(&id)) {
            out.folders.insert(id, row.clone());
        }
    }
    let parents: Vec<(String, Option<String>)> = out
        .folders
        .iter()
        .filter_map(|(id, row)| {
            let mut next = at(row, "parent")?.to_owned();
            let mut steps = 0;
            while !out.folders.contains_key(&next) && !holds(Table::Folders, &next) {
                steps += 1;
                match sides.iter().find_map(|s| s.folders.get(&next)).and_then(|f| at(f, "parent")).filter(|_| steps < 1000) {
                    Some(up) => next = up.to_owned(),
                    None => return Some((id.clone(), None)),
                }
            }
            Some((id.clone(), Some(next)))
        })
        .collect();
    for (id, parent) in parents {
        out.folders.entry(id).and_modify(|r| drop(r.insert("parent".into(), json!(parent))));
    }
    cut_rings(&mut out.folders, &sides[0].folders);

    let (folders, boards) = (&out.folders, &out.boards);
    let lost = |id: &str, on_boards: bool| {
        let here = folders.contains_key(id) || (on_boards && boards.contains_key(id)) || holds(Table::Folders, id) || holds(Table::Boards, id);
        !here && known(id)
    };
    let top: Vec<String> = boards.iter().filter(|(_, b)| at(b, "folder").is_some_and(|f| lost(f, false))).map(|(id, _)| id.clone()).collect();
    for row in out.cards.values_mut().filter(|c| at(c, "folder").is_some_and(|f| lost(f, true))) {
        row.insert("folder".into(), Value::Null);
    }
    for id in top {
        out.boards.entry(id).and_modify(|r| drop(r.insert("folder".into(), Value::Null)));
    }

    // A line on a map holds only inside one board. One that leads to an erased card harms nobody and stays.
    let boards: HashMap<String, Option<String>> = out.cards.iter().map(|(id, c)| (id.clone(), at(c, "folder").map(str::to_owned))).collect();
    for row in out.cards.values_mut() {
        if at(row, "parent").and_then(|p| boards.get(p)).is_some_and(|board| board.as_deref() != at(row, "folder")) {
            row.insert("parent".into(), Value::Null);
        }
    }
    cut_rings(&mut out.cards, &sides[0].cards);

    let groups: HashMap<String, Option<String>> =
        out.shelves.iter().filter(|(_, s)| text(s, "type") == "group").map(|(id, s)| (id.clone(), at(s, "folder").map(str::to_owned))).collect();
    for row in out.shelves.values_mut() {
        if at(row, GROUP).is_some_and(|g| !holds(Table::Shelves, g) && groups.get(g).is_none_or(|f| f.as_deref() != at(row, "folder"))) {
            row.insert(GROUP.into(), Value::Null);
        }
    }
}

/// A folder that got too large for one answer to the browser gives its last items to a second one next to it.
fn spill(state: &mut State, sides: [&State; 2]) {
    let size = |row: &Fields| (items(row).count(), json!(row).to_string().len());
    let fits = |row: &Fields| size(row).0 <= MAX_ITEMS && size(row).1 <= MAX_FOLDER;
    let large: Vec<Key> = state
        .0
        .iter()
        .filter(|(key, row)| {
            // A side that had one as large as this can live with it.
            key.0 == Table::Folders && !fits(row) && sides.iter().all(|s| s.0.get(*key).is_none_or(|r| size(r).0 < size(row).0 || size(r).1 < size(row).1))
        })
        .map(|(key, _)| key.clone())
        .collect();
    for key in large {
        let Some(row) = state.0.remove(&key) else { continue };
        let all: Vec<Value> = items(&row).cloned().map(Value::Object).collect();
        let name = text(&row, "name").to_owned();
        let (mut rest, mut own, mut n) = (all.as_slice(), key.1.clone(), 1);
        while n == 1 || !rest.is_empty() {
            let mut part = row.clone();
            part.insert("id".into(), json!(own));
            if n > 1 {
                part.insert("name".into(), json!(format!("{} {n}", name.chars().take(190).collect::<String>())));
                part.insert("look".into(), json!({ "avatar": null, "cover": { "kind": "plain" } }));
            }
            let (mut count, mut bytes) = (0, 2000);
            for item in rest.iter().take(MAX_ITEMS) {
                bytes += item.to_string().len() + 1;
                if bytes > MAX_FOLDER && count > 0 {
                    break;
                }
                count += 1;
            }
            part.insert("items".into(), json!(rest[..count]));
            rest = &rest[count..];
            state.0.insert((Table::Folders, own.clone()), part);
            n += 1;
            own = hash(format!("{} {n} {}", key.1, rest.first().map(Value::to_string).unwrap_or_default()).as_bytes());
        }
    }
}

/* ---------- all of it ---------- */

/// Joins two states that began from `base`. An empty one stands for two sides that have never agreed.
pub fn join(base: &State, ours: &State, theirs: &State, how: &How) -> Joined {
    let mine = [base, ours, theirs].map(|s| s.clone().without(&how.held));
    let twins = twins([&mine[0], &mine[1], &mine[2]]);
    let [b, o, t] = [&mine[0], &mine[1], &mine[2]].map(|s| Parts::new(s, &twins));
    let spare = |table: Table| move |id: &str| how.spare.rows.contains(&(table, id.to_owned()));
    let (o, t) = (healed(&b, &o, &t, &how.spare.rows), healed(&b, &t, &o, &how.spare.rows));

    let mut seconds: Vec<(String, Fields)> = Vec::new();
    let mut out = Parts {
        folders: rows(&b.folders, &o.folders, &t.folders, LIGHT_FOLDER, spare(Table::Folders), fields),
        items: rows(&b.items, &o.items, &t.items, &[], |id| how.spare.items.contains(id), fields),
        lists: BTreeMap::new(),
        boards: rows(&b.boards, &o.boards, &t.boards, LIGHT_FOLDER, spare(Table::Boards), fields),
        shelves: rows(&b.shelves, &o.shelves, &t.shelves, LIGHT_SHELF, spare(Table::Shelves), |id, b, o, t| {
            let mut out = fields(id, b, o, t);
            // A group belongs to its folder.
            copy(if from_theirs(b, o, t, &["folder", GROUP]) { t } else { o }, &mut out, &["folder", GROUP]);
            out
        }),
        cards: rows(&b.cards, &o.cards, &t.cards, LIGHT_CARD, spare(Table::Cards), |id, b, o, t| {
            // To keep a text that was replaced, nothing counts as agreed about it.
            let keep = spare(Table::Cards)(id);
            let b = b.filter(|_| !(keep && (replaced(o, t) || replaced(t, o))));
            let (one, second) = card(id, b, o, t, keep);
            seconds.extend(second.map(|s| (id.to_owned(), s)));
            one
        }),
    };
    let (kept_both, beside) = (seconds.len(), seconds.iter().map(|(id, _)| id.clone()).collect());
    for (id, mut second) in seconds {
        let says = json!([id, second["title"], second["body"], second.get("source"), second.get("label"), second.get("links")]).to_string();
        // The same dispute gives the same card, unless somebody has already had it and done something with it.
        for n in 0.. {
            let new = hash(format!("{says} {n}").as_bytes());
            if [&b.cards, &o.cards, &t.cards, &out.cards].iter().any(|c| c.contains_key(&new)) {
                continue;
            }
            second.insert("id".into(), json!(new));
            out.cards.insert(new, second);
            break;
        }
    }
    let mut twice: BTreeSet<String> = BTreeSet::new();
    // The same path on two computers is not the same program.
    for id in doubles(&out.items, &b.items, &o.items, &t.items, IN, |i| i.get("target").filter(|t| !matches!(t.get("kind").and_then(Value::as_str), Some("app" | "file"))).map(Value::to_string)) {
        out.items.remove(&id);
        twice.insert(id);
    }
    for id in doubles(&out.shelves, &b.shelves, &o.shelves, &t.shelves, "folder", thing) {
        out.shelves.remove(&id);
        twice.insert(id);
    }
    repair(&mut out, [&o, &t, &b], &how.held);
    let mut inside: BTreeMap<&str, BTreeSet<&String>> = BTreeMap::new();
    for (id, item) in &out.items {
        inside.entry(text(item, IN)).or_default().insert(id);
    }
    let lists: BTreeMap<String, Vec<String>> = inside
        .into_iter()
        .map(|(folder, stay)| {
            let [b, o, t] = [&b, &o, &t].map(|p| p.lists.get(folder).map(Vec::as_slice).unwrap_or_default());
            (folder.to_owned(), order(b, o, t, &stay))
        })
        .collect();
    out.lists = lists;
    let mut state = out.state();
    spill(&mut state, [ours, theirs]);
    Joined { state, kept_both, beside, doubles: twice }
}

/* ---------- what would be lost ---------- */

/// Whether nothing is left of the words that a card had.
fn replaced(old: &Fields, new: &Fields) -> bool {
    let words = |row| -> HashSet<String> { ["title", "body"].iter().flat_map(|n| text(row, n).split_whitespace()).map(str::to_owned).collect() };
    let was = words(old);
    !was.is_empty() && was.is_disjoint(&words(new))
}

/// Where an item or a bookmark leads.
fn target(row: &Fields) -> Option<&Value> {
    row.get("target").or_else(|| row.get("what")?.get("url"))
}

/// What one side would lose: things that go, texts of which no word stays, and things that would lead elsewhere.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Loss {
    pub things: Spare,
    pub count: usize,
    /// Folders that lose more than half of what is in them: the name, how much goes, how much there was.
    pub folders: Vec<(String, usize, usize)>,
}

/// A few things may go without a question, however small the folder is.
const FEW: usize = 5;
const MANY: usize = 20;

impl Loss {
    pub fn is_large(&self) -> bool {
        self.count > MANY || !self.folders.is_empty()
    }
}

pub fn loss(before: &State, joined: &Joined) -> Loss {
    let after = &joined.state;
    let mut out = Loss::default();
    let folders = |s: &State| -> Vec<(String, Fields)> { s.0.iter().filter(|((t, _), _)| *t == Table::Folders).map(|((_, id), r)| (id.clone(), r.clone())).collect() };
    let left: HashMap<String, Option<Value>> = folders(after).iter().flat_map(|(_, r)| items(r).map(|i| (text(i, "id").to_owned(), target(i).cloned())).collect::<Vec<_>>()).collect();
    let mut inside: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    let mut count = |folder: Option<&str>, gone: bool| {
        if let Some(folder) = folder {
            let all = inside.entry(folder.to_owned()).or_default();
            *all = (all.0 + usize::from(gone), all.1 + 1);
        }
        gone
    };
    for (folder, row) in folders(before) {
        for (item, goal) in items(&row).map(|i| (text(i, "id"), target(i))).filter(|(id, _)| !joined.doubles.contains(*id) && !joined.doubles.contains(&format!("{folder}/{id}"))) {
            if count(Some(&folder), left.get(item).is_none_or(|now| now.as_ref() != goal)) {
                out.things.items.insert(item.to_owned());
                out.count += 1;
            }
        }
    }
    for (key, row) in before.0.iter().filter(|(key, _)| !joined.doubles.contains(&key.1)) {
        let now = after.0.get(key);
        let thrown = |now: &Fields| flag(now, "trashed") || (replaced(row, now) && !joined.beside.contains(&key.1));
        let gone = now.is_none_or(|now| if key.0 == Table::Cards { !flag(row, "trashed") && thrown(now) } else { target(row) != target(now) });
        let place = if key.0 == Table::Folders || flag(row, "trashed") { None } else { at(row, "folder") };
        if count(place, gone) {
            out.things.rows.insert(key.clone());
            out.count += 1;
        }
    }
    let names: HashMap<String, String> = before.0.iter().filter(|((t, _), _)| matches!(t, Table::Folders | Table::Boards)).map(|((_, id), r)| (id.clone(), text(r, "name").to_owned())).collect();
    for (id, (gone, all)) in inside {
        if gone > FEW && gone * 2 > all {
            out.folders.push((names.get(&id).cloned().unwrap_or_default(), gone, all));
        }
    }
    out
}

/// For a side whose older fnq has dropped fields that it does not know: they are as both had agreed.
pub fn complete(base: &State, side: &mut State, knows: impl Fn(Table) -> Vec<String>, item: &[String]) {
    for (key, row) in &mut side.0 {
        let Some(old) = base.0.get(key) else { continue };
        let known = knows(key.0);
        for (name, value) in old.iter().filter(|(name, _)| !known.contains(name)) {
            row.entry(name.clone()).or_insert_with(|| value.clone());
        }
    }
    let was: HashMap<&str, &Fields> = base.0.iter().filter(|((t, _), _)| *t == Table::Folders).flat_map(|(_, r)| items(r)).map(|i| (text(i, "id"), i)).collect();
    for row in side.0.iter_mut().filter(|((t, _), _)| *t == Table::Folders).filter_map(|(_, r)| r.get_mut("items")?.as_array_mut()) {
        for new in row.iter_mut().filter_map(Value::as_object_mut) {
            let Some(old) = was.get(text(new, "id")) else { continue };
            for (name, value) in old.iter().filter(|(name, _)| !item.contains(name)) {
                new.entry(name.clone()).or_insert_with(|| value.clone());
            }
        }
    }
}
