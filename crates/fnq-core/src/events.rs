//! Events of the owner that live in fnq. The calendars of the Mac never come here.
//!
//! Times are what the clock on the wall shows, so that something at nine stays at nine when the clocks change.
//! The page works out the days on which an event repeats.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_EVENTS: usize = 10_000;
const MAX_TITLE: usize = 300;
const MAX_PLACE: usize = 1_000;
const MAX_NOTE: usize = 20_000;
const MAX_SKIPPED: usize = 2_000;
const MAX_AT_ONCE: usize = 10;
/// Four weeks, in minutes.
const LONGEST_NOTICE: u32 = 40_320;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Every {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Repeat {
    pub every: Every,
    /// The last day on which it may begin.
    pub until: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Event {
    pub id: String,
    pub rev: u64,
    /// Milliseconds since the Unix epoch.
    pub created: i64,
    pub title: String,
    pub all_day: bool,
    /// `2026-12-23T18:00`, or `2026-12-23` for whole days.
    pub start: String,
    /// For whole days this is the last of them.
    pub end: String,
    pub place: String,
    pub note: String,
    pub repeat: Option<Repeat>,
    /// Minutes before the start.
    pub remind: Option<u32>,
    /// Days on which the repeat is left out.
    pub skip: Vec<String>,
}

/// A new event, or with `id` and `rev` all of a changed one.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    pub id: Option<String>,
    pub rev: Option<u64>,
    pub title: String,
    pub all_day: bool,
    pub start: String,
    pub end: String,
    pub place: String,
    pub note: String,
    pub repeat: Option<Repeat>,
    pub remind: Option<u32>,
    pub skip: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Gone {
    pub id: String,
    pub rev: u64,
}

fn digits(text: &str, least: u32, most: u32) -> bool {
    text.bytes().all(|b| b.is_ascii_digit()) && text.parse().is_ok_and(|n: u32| (least..=most).contains(&n))
}

pub(crate) fn is_day(text: &str) -> bool {
    let (Some(year), Some("-"), Some(month), Some("-"), Some(day), 10) =
        (text.get(..4), text.get(4..5), text.get(5..7), text.get(7..8), text.get(8..), text.len())
    else {
        return false;
    };
    if !digits(year, 1900, 2999) || !digits(month, 1, 12) {
        return false;
    }
    let year: u32 = year.parse().unwrap_or_default();
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let most = match month {
        "02" if leap => 29,
        "02" => 28,
        "04" | "06" | "09" | "11" => 30,
        _ => 31,
    };
    digits(day, 1, most)
}

fn is_time(text: &str) -> bool {
    let (Some(day), Some("T"), Some(hour), Some(":"), Some(minute), 16) =
        (text.get(..10), text.get(10..11), text.get(11..13), text.get(13..14), text.get(14..), text.len())
    else {
        return false;
    };
    is_day(day) && digits(hour, 0, 23) && digits(minute, 0, 59)
}

fn clip(text: &str, most: usize) -> String {
    text.trim().chars().take(most).collect()
}

impl Save {
    fn check(&mut self) -> Result<()> {
        self.title = clip(&self.title, MAX_TITLE);
        self.place = clip(&self.place, MAX_PLACE);
        if self.title.is_empty() {
            return Err(Error::Invalid("the event has no name"));
        }
        if self.note.chars().count() > MAX_NOTE {
            return Err(Error::Invalid("the note is too long"));
        }
        let fits = if self.all_day { is_day } else { is_time };
        // Written like this, times sort like text.
        if !fits(&self.start) || !fits(&self.end) || self.end < self.start {
            return Err(Error::Invalid("not a time"));
        }
        if let Some(until) = self.repeat.as_ref().and_then(|r| r.until.as_deref())
            && (!is_day(until) || until < &self.start[..10])
        {
            return Err(Error::Invalid("the repeat ends before it begins"));
        }
        if self.remind.is_some_and(|m| m > LONGEST_NOTICE) {
            return Err(Error::Invalid("the reminder is too early"));
        }
        if self.skip.len() > MAX_SKIPPED || !self.skip.iter().all(|d| is_day(d)) {
            return Err(Error::Invalid("not a day"));
        }
        self.skip.sort();
        self.skip.dedup();
        Ok(())
    }
}

pub(crate) fn list(store: &Store, offset: usize) -> Result<Value> {
    crate::api::page("events", &store.events()?, offset)
}

/// All of it or nothing, because a repeat that is cut in two must not lose a half.
pub(crate) fn change(store: &Store, mut save: Vec<Save>, remove: Vec<Gone>, now: i64) -> Result<Value> {
    if save.len() + remove.len() > MAX_AT_ONCE {
        return Err(Error::Invalid("too many events at once"));
    }
    save.iter_mut().try_for_each(Save::check)?;
    store.write(|s| {
        for gone in remove {
            if s.event(&gone.id)?.rev != gone.rev {
                return Err(Error::Conflict);
            }
            s.drop_event(&gone.id)?;
        }
        if save.iter().any(|e| e.id.is_none()) && s.events()?.len() + save.len() > MAX_EVENTS {
            return Err(Error::Invalid("too many events"));
        }
        let mut saved = Vec::new();
        for new in save {
            let (id, rev, created) = match new.id {
                None => (new_id()?, 1, now),
                Some(id) => {
                    let old = s.event(&id)?;
                    if Some(old.rev) != new.rev {
                        return Err(Error::Conflict);
                    }
                    (id, old.rev + 1, old.created)
                }
            };
            let Save { title, all_day, start, end, place, note, repeat, remind, skip, .. } = new;
            let event = Event { id, rev, created, title, all_day, start, end, place, note, repeat, remind, skip };
            s.put_event(&event)?;
            saved.push(event);
        }
        Ok(json!({ "saved": saved }))
    })
}
