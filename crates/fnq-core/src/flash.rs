//! Flashcards: what is asked, and when it is asked again (FSRS-6 with its default numbers).

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::model::Card;
use crate::lock::Closed;
use crate::store::Store;
use crate::{Error, Result, new_id};

const DAY: f64 = 86_400_000.0;
/// A forgotten card comes back in the same sitting.
const AGAIN: i64 = 10 * 60 * 1000;
const LONGEST: f64 = 36_500.0;
const NEW_PER_DAY: usize = 20;
/// Cards of one answer. More are asked for when these are done.
const MOST_DUE: usize = 200;
const MAX_FRONT: usize = 2_000;
const MAX_BACK: usize = 8_000;
const MAX_AT_ONCE: usize = 500;

const W: [f64; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425,
    0.0912, 0.0658, 0.1542,
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Flash {
    pub id: String,
    pub front: String,
    pub back: String,
    /// The card of a board that it was made from.
    pub card: Option<String>,
    /// Days until the chance to remember falls to 90 %. Zero until the first answer.
    pub stability: f64,
    /// From 1 to 10.
    pub difficulty: f64,
    /// Milliseconds since the Unix epoch.
    pub first: Option<i64>,
    pub last: Option<i64>,
    pub due: i64,
    pub reps: u32,
    pub lapses: u32,
    pub created: i64,
    /// The [`Set`] that it belongs to. Cards from before there were sets have none until [`sets`] sorts them in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<String>,
    /// How well it is learned, from 0 (new) to [`LEARNED`]. The schedule does not depend on it.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub level: u8,
    /// Marked by the owner.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub star: bool,
}

pub const LEARNED: u8 = 3;

#[allow(clippy::trivially_copy_pass_by_ref)] // serde asks for a reference
fn is_zero(level: &u8) -> bool {
    *level == 0
}

/// Flashcards that belong together.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Set {
    pub id: String,
    pub name: String,
    /// The board whose flashcards come here by default. The shared board is an empty text.
    pub board: Option<String>,
    pub created: i64,
    /// When it was removed. It goes for good a day later, together with its cards.
    #[serde(default)]
    pub gone: Option<i64>,
    /// The day by which it has to be learned, as `2026-01-31`.
    #[serde(default)]
    pub exam: Option<String>,
}

/// A set that is there, or the name of one that may have to be made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Home {
    Id(String),
    Name(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewFlash {
    pub card: Option<String>,
    pub front: String,
    pub back: String,
}

/// Flashcards were made from this text of a card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Seen {
    pub card: String,
    pub rev: u64,
}

/// What an agent has made and the owner has not looked at yet. One for each board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Draft {
    pub board: Option<String>,
    pub cards: Vec<NewFlash>,
    pub seen: Vec<Seen>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Kept {
    Flash(Flash),
    Seen(Seen),
    Draft(Draft),
    Set(Set),
}

/* ---------- when ---------- */

fn remembered(days: f64, stability: f64) -> f64 {
    let factor = 0.9f64.powf(-1.0 / W[20]) - 1.0;
    (1.0 + factor * days / stability).powf(-W[20])
}

fn first_difficulty(grade: f64) -> f64 {
    W[4] - (W[5] * (grade - 1.0)).exp() + 1.0
}

/// Stability and difficulty after an answer, from 1 (forgotten) to 4 (easy).
fn after(flash: &Flash, grade: u8, now: i64) -> (f64, f64) {
    let g = f64::from(grade);
    let Some(last) = flash.last else {
        return (W[usize::from(grade) - 1], first_difficulty(g).clamp(1.0, 10.0));
    };
    let (s, d) = (flash.stability.max(0.001), flash.difficulty);
    let days = ((now - last).max(0) as f64 / DAY).round();
    let stability = if days < 1.0 {
        let grown = (W[17] * (g - 3.0 + W[18])).exp() * s.powf(-W[19]);
        s * if grade >= 2 { grown.max(1.0) } else { grown }
    } else {
        let r = remembered(days, s);
        if grade == 1 {
            (W[11] * d.powf(-W[12]) * ((s + 1.0).powf(W[13]) - 1.0) * (W[14] * (1.0 - r)).exp()).min(s)
        } else {
            let bonus = [W[15], 1.0, W[16]][usize::from(grade) - 2];
            s * (1.0 + W[8].exp() * (11.0 - d) * s.powf(-W[9]) * ((W[10] * (1.0 - r)).exp() - 1.0) * bonus)
        }
    };
    let moved = d - W[6] * (g - 3.0) * (10.0 - d) / 9.0;
    let difficulty = W[7] * first_difficulty(4.0) + (1.0 - W[7]) * moved;
    (stability.clamp(0.001, LONGEST), difficulty.clamp(1.0, 10.0))
}

/// Days until the next time for every answer. Zero is "in this sitting". A better answer never comes back earlier.
fn steps(flash: &Flash, now: i64) -> [u32; 4] {
    let mut out = [0; 4];
    for grade in 2..=4u8 {
        let days = after(flash, grade, now).0.round().clamp(1.0, LONGEST) as u32;
        let least = if grade == 2 { 1 } else { out[usize::from(grade) - 2] + 1 };
        out[usize::from(grade) - 1] = days.max(least);
    }
    out
}

fn answer(flash: &mut Flash, grade: u8, now: i64) -> Result<()> {
    if !(1..=4).contains(&grade) {
        return Err(Error::Invalid("not a grade"));
    }
    let days = steps(flash, now)[usize::from(grade) - 1];
    let known = flash.last.is_some();
    (flash.stability, flash.difficulty) = after(flash, grade, now);
    flash.due = if grade == 1 { now + AGAIN } else { now + i64::from(days) * DAY as i64 };
    flash.first = flash.first.or(Some(now));
    flash.last = Some(now);
    flash.reps += 1;
    flash.lapses += u32::from(known && grade == 1);
    Ok(())
}

/* ---------- requests ---------- */

/// Where the card of a board lies now that a flashcard was made from.
struct Places(HashMap<String, Card>);

impl Places {
    fn read(store: &Store) -> Result<Self> {
        Ok(Places(store.cards()?.into_iter().filter(|c| !c.trashed).map(|c| (c.id.clone(), c)).collect()))
    }
    fn view(&self, flash: &Flash) -> Value {
        let mut out = json!(flash);
        out["at"] = flash.card.as_ref().and_then(|id| self.0.get(id)).map_or(Value::Null, |c| json!({ "folder": c.folder, "title": c.title }));
        out
    }
}

/// The sets and flashcards that were not removed.
fn read(store: &Store) -> Result<(Vec<Set>, Vec<Flash>)> {
    let (mut sets, mut flashes, mut gone) = (Vec::new(), Vec::new(), HashSet::new());
    for kept in store.kept()? {
        match kept {
            Kept::Flash(f) => flashes.push(f),
            Kept::Set(set) if set.gone.is_some() => drop(gone.insert(set.id)),
            Kept::Set(set) => sets.push(set),
            Kept::Seen(_) | Kept::Draft(_) => {}
        }
    }
    flashes.retain(|f| f.set.as_ref().is_none_or(|id| !gone.contains(id)));
    flashes.sort_by(|a, b| (a.created, &a.id).cmp(&(b.created, &b.id)));
    sets.sort_by(|a, b| (a.created, &a.id).cmp(&(b.created, &b.id)));
    Ok((sets, flashes))
}

fn all(store: &Store) -> Result<Vec<Flash>> {
    Ok(read(store)?.1)
}

/// The flashcards and sets that come from what is shut.
pub(crate) struct Shut {
    /// Made from a locked card, or lying in a set of a locked board.
    pub flashes: HashSet<String>,
    sets: HashSet<String>,
    /// Sets that hold some of those, so that taking one away would take them along.
    pub holed: HashSet<String>,
}

impl Shut {
    pub fn read(store: &Store, closed: &Closed) -> Result<Self> {
        let mut out = Shut { flashes: HashSet::new(), sets: HashSet::new(), holed: HashSet::new() };
        if closed.is_empty() {
            return Ok(out);
        }
        // A card in the trash still tells where its flashcards come from.
        let cards: HashSet<String> = store.cards()?.into_iter().filter(|c| closed.board(c.folder.as_deref())).map(|c| c.id).collect();
        let (sets, flashes) = read(store)?;
        out.sets = sets.into_iter().filter(|s| closed.board(s.board.as_deref())).map(|s| s.id).collect();
        for f in flashes {
            if f.card.as_ref().is_some_and(|c| cards.contains(c)) || f.set.as_ref().is_some_and(|s| out.sets.contains(s)) {
                out.holed.extend(f.set);
                out.flashes.insert(f.id);
            }
        }
        Ok(out)
    }
}

/// The board of a set, named as a request names it.
pub(crate) fn board_of(store: &Store, set: &Home) -> Result<Option<String>> {
    let named = |s: &Set| match set {
        Home::Id(id) => s.id == *id,
        Home::Name(name) => same(&s.name, name.trim()),
    };
    Ok(read(store)?.0.into_iter().find(|s| named(s)).and_then(|s| s.board))
}

pub(crate) fn list(store: &Store, closed: &Closed, offset: usize) -> Result<Value> {
    let (places, shut) = (Places::read(store)?, Shut::read(store, closed)?);
    let views: Vec<Value> = all(store)?.iter().filter(|f| !shut.flashes.contains(&f.id)).map(|f| places.view(f)).collect();
    crate::api::page("flashes", &views, offset)
}

pub(crate) fn seen(store: &Store) -> Result<Value> {
    Ok(store.kept()?.into_iter().filter_map(|k| if let Kept::Seen(s) = k { Some((s.card, json!(s.rev))) } else { None }).collect::<serde_json::Map<_, _>>().into())
}

/// What is asked for on one day.
pub(crate) struct Day {
    pub from: i64,
    pub until: i64,
    /// New cards beyond the usual number.
    pub more: usize,
    /// Only these sets. An empty text stands for cards without a set.
    pub sets: Option<Vec<String>>,
    /// Shuffles the cards. The same number gives the same order for the whole sitting.
    pub mix: Option<u64>,
}

fn set_of(flash: &Flash) -> &str {
    flash.set.as_deref().unwrap_or_default()
}

/// New cards that may still be started today. The number is for all sets together.
fn room(flashes: &[Flash], from: i64) -> usize {
    NEW_PER_DAY.saturating_sub(flashes.iter().filter(|f| f.first.is_some_and(|t| t >= from)).count())
}

fn lot(seed: u64, flash: &Flash) -> u64 {
    let mut hasher = DefaultHasher::new();
    (seed, &flash.id).hash(&mut hasher);
    hasher.finish()
}

/// The turn of every card within its set, so that a large set does not push the new cards of a small one away.
/// Cards that were started today keep theirs, or the order would change with every answer.
fn turns(flashes: &[&Flash], from: i64, seed: u64) -> HashMap<String, usize> {
    let mut sets: HashMap<&str, Vec<&Flash>> = HashMap::new();
    for f in flashes.iter().filter(|f| f.first.is_none_or(|t| t >= from)) {
        sets.entry(set_of(f)).or_default().push(f);
    }
    let mut out = HashMap::new();
    for cards in sets.values_mut() {
        cards.sort_by_key(|f| lot(seed, f));
        out.extend(cards.iter().enumerate().map(|(turn, f)| (f.id.clone(), turn)));
    }
    out
}

pub(crate) fn due(store: &Store, closed: &Closed, day: &Day, now: i64) -> Result<Value> {
    let (mut flashes, shut) = (all(store)?, Shut::read(store, closed)?);
    flashes.retain(|f| !shut.flashes.contains(&f.id));
    let started = flashes.iter().filter(|f| f.first.is_some_and(|t| t >= day.from)).count();
    let wanted: Vec<&Flash> = flashes.iter().filter(|f| day.sets.as_ref().is_none_or(|ids| ids.iter().any(|id| id == set_of(f)))).collect();
    let (mut fresh, mut known): (Vec<&Flash>, Vec<&Flash>) = wanted.iter().partition(|f| f.first.is_none());
    // A card that was forgotten shortly before midnight still comes again in this sitting.
    let until = day.until.max(now + AGAIN);
    let later = known.iter().filter(|f| f.due > until).map(|f| f.due).min();
    known.retain(|f| f.due <= until);
    known.sort_by_key(|f| f.due);
    if let Some(seed) = day.mix {
        let turns = turns(&wanted, day.from, seed);
        fresh.sort_by_key(|f| (turns.get(&f.id).copied(), lot(seed, f)));
    }
    let room = (NEW_PER_DAY + day.more).saturating_sub(started).min(fresh.len());
    let waiting = fresh.len() - room;
    let mut today = known;
    today.extend(&fresh[..room]);
    if let Some(seed) = day.mix {
        today.sort_by_key(|f| lot(seed, f));
    }
    let places = Places::read(store)?;
    let views: Vec<Value> = today
        .iter()
        .take(MOST_DUE)
        .map(|f| {
            let mut view = places.view(f);
            view["next"] = json!(steps(f, now));
            view
        })
        .collect();
    Ok(json!({ "flashes": views, "count": today.len(), "waiting": waiting, "later": later, "all": wanted.len() }))
}

/* ---------- sets ---------- */

/// All sets, each with the number of its cards and of those for today. `main` is what the shared board is called.
pub(crate) fn sets(store: &Store, closed: &Closed, from: i64, until: i64, main: &str, now: i64) -> Result<Value> {
    clear(store, now)?;
    sort_in(store, main, now)?;
    let ((mut sets, mut flashes), shut) = (read(store)?, Shut::read(store, closed)?);
    sets.retain(|s| !shut.sets.contains(&s.id));
    flashes.retain(|f| !shut.flashes.contains(&f.id));
    let room = room(&flashes, from);
    let mut counts: HashMap<&str, (usize, usize, usize)> = HashMap::new();
    let mut learned: HashMap<&str, usize> = HashMap::new();
    for f in &flashes {
        let (count, known, fresh) = counts.entry(set_of(f)).or_default();
        *count += 1;
        *known += usize::from(f.first.is_some() && f.due <= until);
        *fresh += usize::from(f.first.is_none());
        *learned.entry(set_of(f)).or_default() += usize::from(f.level == LEARNED);
    }
    let today = |(count, known, fresh): (usize, usize, usize)| (count, known + fresh.min(room));
    let whole = counts.values().fold((0, 0, 0), |a, b| (a.0 + b.0, a.1 + b.1, a.2 + b.2));
    let mut out: Vec<Value> = Vec::new();
    for set in &sets {
        let (count, today) = today(counts.get(set.id.as_str()).copied().unwrap_or_default());
        out.push(json!({ "id": set.id, "name": set.name, "board": set.board, "exam": set.exam, "count": count, "today": today, "learned": learned.get(set.id.as_str()).copied().unwrap_or_default() }));
    }
    if let Some(&loose) = counts.get("") {
        let (count, today) = today(loose);
        out.push(json!({ "id": "", "name": "", "board": null, "exam": null, "count": count, "today": today, "learned": learned.get("").copied().unwrap_or_default() }));
    }
    Ok(json!({ "sets": out, "today": today(whole).1 }))
}

/// Flashcards that were made before there were sets go to the set of their board.
fn sort_in(store: &Store, main: &str, now: i64) -> Result<()> {
    let homeless = |flashes: Vec<Flash>, places: &Places| -> Vec<(Flash, String)> {
        let at = |f: &Flash| f.card.as_ref().and_then(|id| places.0.get(id)).map(|c| c.folder.clone().unwrap_or_default());
        flashes.into_iter().filter(|f| f.set.is_none()).filter_map(|f| at(&f).map(|board| (f, board))).collect()
    };
    if homeless(all(store)?, &Places::read(store)?).is_empty() {
        return Ok(());
    }
    store.write(|s| {
        let mut names: HashMap<String, String> = s.folders()?.into_iter().map(|f| (f.id, f.name)).collect();
        names.extend(s.boards()?.into_iter().map(|b| (b.id, b.name)));
        names.insert(String::new(), main.to_owned());
        let mut found: HashMap<String, String> = HashMap::new();
        for (mut flash, board) in homeless(all(s)?, &Places::read(s)?) {
            let Some(name) = names.get(&board) else { continue };
            let set = match found.get(&board) {
                Some(id) => id.clone(),
                None => match read(s)?.0.into_iter().find(|set| set.board.as_ref() == Some(&board)) {
                    Some(set) => set.id,
                    None => resolve(s, Home::Name(name.clone()), Some(&board), now)?,
                },
            };
            found.insert(board, set.clone());
            flash.set = Some(set);
            s.keep(&flash.id, &Kept::Flash(flash.clone()))?;
        }
        Ok(())
    })
}

/// Ends the sets that were removed more than a day ago.
fn clear(store: &Store, now: i64) -> Result<()> {
    let old = |s: &Store| -> Result<HashSet<String>> {
        Ok(s.kept()?.into_iter().filter_map(|k| if let Kept::Set(set) = k { set.gone.is_some_and(|t| now - t > DAY as i64).then_some(set.id) } else { None }).collect())
    };
    if old(store)?.is_empty() {
        return Ok(());
    }
    store.write(|s| {
        let old = old(s)?;
        for kept in s.kept()? {
            if let Kept::Flash(f) = kept && f.set.as_ref().is_some_and(|id| old.contains(id)) {
                s.drop_kept(&f.id)?;
            }
        }
        old.iter().try_for_each(|id| s.drop_kept(id))
    })
}

fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// The id of a set. Makes one if no set has the name yet. A new one becomes the set of `board`, unless that has one.
fn resolve(store: &Store, target: Home, board: Option<&str>, now: i64) -> Result<String> {
    let sets = read(store)?.0;
    match target {
        Home::Id(id) => sets.into_iter().find(|s| s.id == id).map(|s| s.id).ok_or(Error::NotFound),
        Home::Name(name) => {
            let name = words(&name, crate::api::MAX_NAME)?;
            if let Some(set) = sets.iter().find(|s| same(&s.name, &name)) {
                return Ok(set.id.clone());
            }
            let board = board.filter(|b| !sets.iter().any(|s| s.board.as_deref() == Some(b))).map(str::to_owned);
            // Two that are made at once keep their order.
            let created = sets.last().map_or(now, |s| now.max(s.created + 1));
            let set = Set { id: new_id()?, name, board, created, gone: None, exam: None };
            store.keep(&set.id, &Kept::Set(set.clone()))?;
            Ok(set.id)
        }
    }
}

fn edit_set(store: &Store, id: &str, change: impl FnOnce(&Store, &mut Set) -> Result<()>) -> Result<Value> {
    store.write(|s| {
        let Kept::Set(mut set) = s.kept_one(id)? else { return Err(Error::NotFound) };
        change(s, &mut set)?;
        s.keep(id, &Kept::Set(set.clone()))?;
        Ok(json!(set))
    })
}

pub(crate) fn add_set(store: &Store, name: String, now: i64) -> Result<Value> {
    store.write(|s| Ok(json!({ "id": resolve(s, Home::Name(name), None, now)? })))
}

pub(crate) fn name_set(store: &Store, id: &str, name: &str) -> Result<Value> {
    let name = words(name, crate::api::MAX_NAME)?;
    edit_set(store, id, |s, set| {
        if read(s)?.0.iter().any(|other| other.id != set.id && same(&other.name, &name)) {
            return Err(Error::Invalid("another set has this name"));
        }
        set.name = name;
        Ok(())
    })
}

/// Its cards go along, and come back with it.
pub(crate) fn remove_set(store: &Store, id: &str, now: i64) -> Result<Value> {
    edit_set(store, id, |_, set| {
        set.gone = Some(now);
        Ok(())
    })
}

pub(crate) fn restore_set(store: &Store, id: &str) -> Result<Value> {
    edit_set(store, id, |_, set| {
        set.gone = None;
        Ok(())
    })
}

pub(crate) fn examine(store: &Store, id: &str, day: Option<String>) -> Result<Value> {
    let digits = |d: &str| d.len() == 10 && d.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    if day.as_deref().is_some_and(|d| !digits(d)) {
        return Err(Error::Invalid("not a day"));
    }
    edit_set(store, id, |_, set| {
        set.exam = day;
        Ok(())
    })
}

pub(crate) fn move_to(store: &Store, ids: &[String], target: Home, now: i64) -> Result<Value> {
    store.write(|s| {
        let set = resolve(s, target, None, now)?;
        for id in ids {
            let mut flash = get(s, id)?;
            flash.set = Some(set.clone());
            s.keep(id, &Kept::Flash(flash))?;
        }
        Ok(json!({ "set": set }))
    })
}

/* ---------- single cards ---------- */

fn words(text: &str, most: usize) -> Result<String> {
    let text: String = text.trim().chars().take(most).collect();
    if text.is_empty() { Err(Error::Invalid("the flashcard is empty")) } else { Ok(text) }
}

fn get(store: &Store, id: &str) -> Result<Flash> {
    match store.kept_one(id)? {
        Kept::Flash(f) => Ok(f),
        _ => Err(Error::NotFound),
    }
}

fn edit(store: &Store, id: &str, change: impl FnOnce(&mut Flash) -> Result<()>) -> Result<Value> {
    store.write(|s| {
        let mut flash = get(s, id)?;
        change(&mut flash)?;
        s.keep(id, &Kept::Flash(flash.clone()))?;
        Ok(json!(flash))
    })
}

/// `draft` is the board whose draft this was.
pub(crate) fn add(store: &Store, draft: Option<Option<&str>>, cards: Vec<NewFlash>, seen: Vec<Seen>, set: Option<Home>, now: i64) -> Result<Value> {
    if cards.len() > MAX_AT_ONCE {
        return Err(Error::Invalid("too many flashcards at once"));
    }
    store.write(|s| {
        let count = cards.len();
        let set = set.filter(|_| count > 0).map(|target| resolve(s, target, draft.map(Option::unwrap_or_default), now)).transpose()?;
        for (i, NewFlash { card, front, back }) in cards.into_iter().enumerate() {
            let id = new_id()?;
            // They keep their order.
            let created = now + i as i64;
            let (front, back) = (words(&front, MAX_FRONT)?, words(&back, MAX_BACK)?);
            s.keep(&id, &Kept::Flash(Flash { id: id.clone(), front, back, card, stability: 0.0, difficulty: 0.0, first: None, last: None, due: created, reps: 0, lapses: 0, created, set: set.clone(), level: 0, star: false }))?;
        }
        for entry in seen {
            s.keep(&format!("seen:{}", entry.card), &Kept::Seen(entry))?;
        }
        if let Some(board) = draft {
            s.drop_kept(&draft_id(board))?;
        }
        Ok(json!({ "count": count, "set": set }))
    })
}

pub(crate) fn grade(store: &Store, id: &str, grade: u8, day: Option<String>, now: i64) -> Result<Value> {
    let done = store.write(|s| {
        let mut flash = get(s, id)?;
        answer(&mut flash, grade, now)?;
        s.keep(id, &Kept::Flash(flash.clone()))?;
        if let Some(day) = &day {
            crate::stats::graded(s, day, grade)?;
        }
        Ok(json!(flash))
    })?;
    match day {
        Some(day) => store.graded.borrow_mut().insert(id.to_owned(), (day, grade)),
        None => store.graded.borrow_mut().remove(id),
    };
    Ok(done)
}

pub(crate) fn learn(store: &Store, id: &str, level: u8) -> Result<Value> {
    if level > LEARNED {
        return Err(Error::Invalid("not a level"));
    }
    edit(store, id, |f| {
        f.level = level;
        Ok(())
    })
}

/// Learning begins anew for these cards.
pub(crate) fn unlearn(store: &Store, ids: &[String]) -> Result<Value> {
    store.write(|s| {
        for id in ids {
            let mut flash = get(s, id)?;
            flash.level = 0;
            s.keep(id, &Kept::Flash(flash))?;
        }
        Ok(Value::Null)
    })
}

pub(crate) fn star(store: &Store, id: &str, on: bool) -> Result<Value> {
    edit(store, id, |f| {
        f.star = on;
        Ok(())
    })
}

/// Puts a flashcard back as it was, after a wrong answer or after it was removed.
pub(crate) fn put(store: &Store, mut flash: Flash) -> Result<Value> {
    let sane = flash.stability.is_finite() && (0.0..=10.0).contains(&flash.difficulty) && flash.level <= LEARNED && flash.id.len() == 32 && flash.id.bytes().all(|b| b.is_ascii_hexdigit());
    if !sane || words(&flash.front, MAX_FRONT)? != flash.front || words(&flash.back, MAX_BACK)? != flash.back {
        return Err(Error::Invalid("not a flashcard"));
    }
    let counted = store.graded.borrow().get(&flash.id).cloned();
    let (out, back) = store.write(|s| {
        // One answer less than now means that the last one is taken back.
        let back = counted.filter(|_| get(s, &flash.id).is_ok_and(|now| now.reps == flash.reps + 1));
        if let Some((day, grade)) = &back {
            crate::stats::ungraded(s, day, *grade)?;
        }
        // Its set may be gone for good meanwhile.
        flash.set = flash.set.take().filter(|id| matches!(s.kept_one(id), Ok(Kept::Set(_))));
        s.keep(&flash.id, &Kept::Flash(flash.clone()))?;
        Ok((json!(flash), back.is_some()))
    })?;
    if back {
        store.graded.borrow_mut().remove(&flash.id);
    }
    Ok(out)
}

pub(crate) fn rewrite(store: &Store, id: &str, front: &str, back: &str) -> Result<Value> {
    let (front, back) = (words(front, MAX_FRONT)?, words(back, MAX_BACK)?);
    edit(store, id, |f| {
        (f.front, f.back) = (front, back);
        Ok(())
    })
}

pub(crate) fn remove(store: &Store, id: &str) -> Result<Value> {
    store.write(|s| {
        let flash = get(s, id)?;
        s.drop_kept(id)?;
        Ok(json!(flash))
    })
}

fn draft_id(board: Option<&str>) -> String {
    format!("draft:{}", board.unwrap_or_default())
}

pub(crate) fn draft(store: &Store, board: Option<&str>) -> Result<Value> {
    match store.kept_one(&draft_id(board)) {
        Ok(Kept::Draft(d)) => Ok(json!(d)),
        Ok(_) | Err(Error::NotFound) => Ok(Value::Null),
        Err(e) => Err(e),
    }
}

pub(crate) fn drop_draft(store: &Store, board: Option<&str>) -> Result<Value> {
    store.write(|s| s.drop_kept(&draft_id(board))).map(|()| Value::Null)
}

/// For the program that lets an agent make them.
pub fn leave_draft(store: &Store, mut draft: Draft) -> Result<usize> {
    draft.cards.retain(|c| !c.front.trim().is_empty() && !c.back.trim().is_empty());
    draft.cards.truncate(MAX_AT_ONCE);
    let count = draft.cards.len();
    store.write(|s| s.keep(&draft_id(draft.board.as_deref()), &Kept::Draft(draft)))?;
    Ok(count)
}

/// Every set as a table that other programs for flashcards read, with its name. Cards without a set have none.
pub(crate) fn csv(store: &Store, closed: &Closed) -> Result<Vec<(String, Vec<u8>)>> {
    let ((sets, mut flashes), shut) = (read(store)?, Shut::read(store, closed)?);
    flashes.retain(|f| !shut.flashes.contains(&f.id));
    let names = sets.iter().map(|s| (s.id.as_str(), s.name.as_str())).chain([("", "")]);
    let mut out = Vec::new();
    for (id, name) in names {
        let mut table = csv::Writer::from_writer(Vec::new());
        for f in flashes.iter().filter(|f| set_of(f) == id) {
            table.write_record([&f.front, &f.back]).map_err(|e| Error::Desktop(e.to_string()))?;
        }
        let table = table.into_inner().map_err(|e| Error::Desktop(e.to_string()))?;
        if !table.is_empty() {
            out.push((name.to_owned(), table));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh() -> Flash {
        Flash { id: String::new(), front: "a".into(), back: "b".into(), card: None, stability: 0.0, difficulty: 0.0, first: None, last: None, due: 0, reps: 0, lapses: 0, created: 0, set: None, level: 0, star: false }
    }
    const D: i64 = DAY as i64;

    #[test]
    fn the_first_answer_sets_the_pace() {
        assert_eq!(steps(&fresh(), 0), [0, 1, 2, 8]);
        let mut f = fresh();
        answer(&mut f, 3, 0).unwrap();
        assert_eq!((f.due, f.stability, f.first), (2 * D, W[2], Some(0)));
        assert!(answer(&mut f, 5, 0).is_err() && answer(&mut f, 0, 0).is_err());
    }

    #[test]
    fn it_is_remembered_with_ninety_percent_at_the_due_day() {
        for s in [0.5, 3.0, 200.0] {
            assert!((remembered(s, s) - 0.9).abs() < 1e-9);
        }
    }

    #[test]
    fn pauses_grow_with_good_answers_and_shrink_after_a_lapse() {
        let mut f = fresh();
        let (mut now, mut before) = (0, 0);
        for _ in 0..6 {
            answer(&mut f, 3, now).unwrap();
            let pause = f.due - now;
            assert!(pause > before, "{pause} after {before}");
            (before, now) = (pause, f.due);
        }
        assert!(before > 60 * D);
        let easy = f.difficulty;
        answer(&mut f, 1, now).unwrap();
        assert_eq!((f.due - now, f.lapses), (AGAIN, 1));
        assert!(f.difficulty > easy);
        now = f.due;
        let [again, hard, good, best] = steps(&f, now);
        assert!(again == 0 && hard < good && good < best && i64::from(best) * D < before);
    }

    #[test]
    fn a_better_answer_never_comes_back_earlier() {
        for stability in [0.01, 1.0, 40.0, 36_000.0] {
            for days in [0, 1, 30, 4_000] {
                let f = Flash { stability, difficulty: 9.5, first: Some(0), last: Some(0), ..fresh() };
                let [_, hard, good, easy] = steps(&f, days * D);
                assert!(0 < hard && hard < good && good < easy, "{stability} {days}");
            }
        }
    }
}
