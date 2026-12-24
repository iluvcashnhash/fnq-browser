//! What the owner has read, answered and been spared, summed up by day and kept without an end.
//!
//! Only sums are here, never an address or a time of day. A row holds a whole month under a random id,
//! so that the file does not show on which days there was something.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::events::is_day;
use crate::store::{Record, Store};
use crate::{Error, Result, new_id};

const MAX_DAYS: usize = 1_000;
const MAX_BOOKS: usize = 500;
/// A day can have 25 hours.
const LONGEST: u32 = 90_000;
const MAX_GOAL: u32 = 1_440;
pub const BLOCKED: [&str; 5] = ["ads", "trackers", "danger", "other", "files"];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Day {
    /// Seconds.
    pub read: u32,
    /// Seconds for each book. Together they can be less than `read`, because books were not always told apart.
    pub books: BTreeMap<String, u32>,
    /// Minutes that the owner wanted to read on this day.
    pub goal: Option<u32>,
    /// Repeated flashcards by grade, from forgotten to easy.
    pub cards: [u32; 4],
    /// Answers while learning: wrong and right.
    pub learn: [u32; 2],
    /// By kind, see [`BLOCKED`].
    pub blocked: BTreeMap<String, u64>,
    /// Seconds at the computer, in whatever program.
    pub screen: u32,
    /// The part of `screen` that was spent in the browser.
    pub browser: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum Row {
    /// `month` is `2026-12`, and the days have their whole names.
    Month { month: String, days: BTreeMap<String, Day> },
    /// Titles of all books that were read, also of those that were removed since.
    Names { books: BTreeMap<String, String> },
}

/// All that the extension has counted on a day so far.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Keep {
    pub day: String,
    #[serde(default)]
    pub read: u32,
    #[serde(default)]
    pub books: BTreeMap<String, u32>,
    #[serde(default)]
    pub goal: Option<u32>,
    #[serde(default)]
    pub blocked: BTreeMap<String, u64>,
    #[serde(default)]
    pub screen: u32,
    #[serde(default)]
    pub browser: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum What {
    All,
    Blocked,
}

impl Keep {
    fn check(&self) -> Result<()> {
        let books = self.books.len() <= MAX_BOOKS && self.books.iter().all(|(id, s)| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) && *s <= LONGEST);
        if !is_day(&self.day) || self.read > LONGEST || self.screen > LONGEST || self.browser > self.screen || !books || self.goal.is_some_and(|g| !(1..=MAX_GOAL).contains(&g)) || !self.blocked.keys().all(|k| BLOCKED.contains(&k.as_str())) {
            return Err(Error::Invalid("not the sums of a day"));
        }
        Ok(())
    }
}

/// Changes one day inside a transaction that is open already.
fn change(s: &Store, day: &str, work: impl FnOnce(&mut Day)) -> Result<()> {
    change_all(s, [(day.to_owned(), work)])
}

fn change_all<F: FnOnce(&mut Day)>(s: &Store, work: impl IntoIterator<Item = (String, F)>) -> Result<()> {
    let mut months: BTreeMap<String, (Option<String>, BTreeMap<String, Day>)> = BTreeMap::new();
    for (id, row) in s.stats()? {
        if let Row::Month { month, days } = row {
            months.insert(month, (Some(id), days));
        }
    }
    let mut touched = BTreeSet::new();
    for (day, f) in work {
        let month = day[..7].to_owned();
        let sums = months.entry(month.clone()).or_default().1.entry(day).or_default();
        let before = sums.clone();
        f(sums);
        // The same sums come every few minutes, and are not written each time.
        if *sums != before {
            touched.insert(month);
        }
    }
    for month in touched {
        let Some((id, days)) = months.remove(&month) else { continue };
        s.put_stat(&id.map_or_else(new_id, Ok)?, &Row::Month { month, days })?;
    }
    Ok(())
}

/// The larger number wins, so the same day may come as often as it likes.
pub(crate) fn keep(store: &Store, days: Vec<Keep>) -> Result<Value> {
    if days.len() > MAX_DAYS {
        return Err(Error::Invalid("too many days at once"));
    }
    days.iter().try_for_each(Keep::check)?;
    store.write(|s| {
        name(s, days.iter().flat_map(|d| d.books.keys()))?;
        change_all(s, days.into_iter().map(|new| {
            (new.day.clone(), move |day: &mut Day| {
                day.read = day.read.max(new.read);
                day.screen = day.screen.max(new.screen);
                day.browser = day.browser.max(new.browser);
                day.goal = new.goal.or(day.goal);
                for (id, seconds) in new.books {
                    let old = day.books.entry(id).or_default();
                    *old = seconds.max(*old);
                }
                for (kind, count) in new.blocked {
                    let old = day.blocked.entry(kind).or_default();
                    *old = count.max(*old);
                }
            })
        }))?;
        Ok(Value::Null)
    })
}

/// Remembers how these books are called now, as long as they are there.
fn name<'a>(s: &Store, ids: impl Iterator<Item = &'a String>) -> Result<()> {
    let (row, mut books) = names(s)?;
    let before = books.clone();
    for id in ids.collect::<BTreeSet<_>>() {
        match s.get(id) {
            Ok(Record::Book(book)) => drop(books.insert(id.clone(), book.title)),
            Ok(_) | Err(Error::NotFound) => {}
            Err(e) => return Err(e),
        }
    }
    if books == before {
        return Ok(());
    }
    s.put_stat(&row.map_or_else(new_id, Ok)?, &Row::Names { books })
}

fn names(s: &Store) -> Result<(Option<String>, BTreeMap<String, String>)> {
    Ok(s.stats()?.into_iter().find_map(|(id, row)| match row {
        Row::Names { books } => Some((Some(id), books)),
        Row::Month { .. } => None,
    }).unwrap_or_default())
}

fn checked(day: &str) -> Result<()> {
    if is_day(day) { Ok(()) } else { Err(Error::Invalid("not a day")) }
}

/// Counts an answer to a repeated flashcard, inside the transaction that saves it.
pub(crate) fn graded(s: &Store, day: &str, grade: u8) -> Result<()> {
    checked(day)?;
    let at = usize::from(grade.clamp(1, 4)) - 1;
    change(s, day, |d| d.cards[at] = d.cards[at].saturating_add(1))
}

/// The answer was a mistake and does not count.
pub(crate) fn ungraded(s: &Store, day: &str, grade: u8) -> Result<()> {
    let at = usize::from(grade.clamp(1, 4)) - 1;
    change(s, day, |d| d.cards[at] = d.cards[at].saturating_sub(1))
}

pub(crate) fn learned(store: &Store, day: &str, right: bool) -> Result<Value> {
    checked(day)?;
    store.write(|s| {
        change(s, day, |d| d.learn[usize::from(right)] = d.learn[usize::from(right)].saturating_add(1))?;
        Ok(Value::Null)
    })
}

pub(crate) fn list(store: &Store, offset: usize) -> Result<Value> {
    let mut all: Vec<Value> = Vec::new();
    for (_, row) in store.stats()? {
        if let Row::Month { days, .. } = row {
            for (day, sums) in days {
                let mut out = json!(sums);
                out["day"] = json!(day);
                all.push(out);
            }
        }
    }
    all.sort_by(|a, b| a["day"].as_str().cmp(&b["day"].as_str()));
    crate::api::page("days", &all, offset)
}

pub(crate) fn books(store: &Store) -> Result<Value> {
    // A book that is still there may have got another title.
    let mut books = names(store)?.1;
    for (id, title) in &mut books {
        if let Ok(Record::Book(book)) = store.get(id) {
            *title = book.title;
        }
    }
    Ok(json!({ "books": books }))
}

/// Both days belong to it. Without them there is no limit on that side.
pub(crate) fn clear(store: &Store, from: Option<&str>, until: Option<&str>, what: What) -> Result<Value> {
    from.into_iter().chain(until).try_for_each(checked)?;
    let gone = |day: &str| from.is_none_or(|f| day >= f) && until.is_none_or(|u| day <= u);
    store.write(|s| {
        let mut left = BTreeSet::new();
        let mut names = None;
        for (id, row) in s.stats()? {
            match row {
                Row::Names { books } => names = Some((id, books)),
                Row::Month { month, mut days } => {
                    let before = days.clone();
                    for (_, day) in days.iter_mut().filter(|(day, _)| gone(day)) {
                        if what == What::All { *day = Day::default() } else { day.blocked.clear() }
                    }
                    days.retain(|_, day| *day != Day::default());
                    left.extend(days.values().flat_map(|d| d.books.keys().cloned()));
                    if days.is_empty() {
                        s.drop_stat(&id)?;
                    } else if days != before {
                        s.put_stat(&id, &Row::Month { month, days })?;
                    }
                }
            }
        }
        // Nobody deletes their reading to have its titles stay behind.
        if let Some((id, mut books)) = names {
            books.retain(|book, _| left.contains(book));
            if books.is_empty() { s.drop_stat(&id)? } else { s.put_stat(&id, &Row::Names { books })? }
        }
        Ok(Value::Null)
    })
}
