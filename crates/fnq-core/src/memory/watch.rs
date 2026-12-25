//! Pieces of pages that the owner watches: what counts as news, and when to look again.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::diff::meaning;
use crate::{Error, Result, random};

pub const MINUTE: i64 = 60_000;
const DAY: i64 = 1_440 * MINUTE;
/// Minutes between two visits.
pub const OFTEN: u32 = 30;
pub const SELDOM: u32 = 10_080;
const POINTS: usize = 500;
const SEEN: usize = 5_000;
pub const MAX_TEXT: usize = 500;
pub const MAX_ENTRIES: usize = 500;
const FRESH: usize = 20;
/// So many failures in a row are told.
const PATIENCE: u32 = 3;

/// What counts as news.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "when", rename_all = "snake_case", deny_unknown_fields)]
pub enum Goal {
    /// Any change of a number or a text, and new entries of a list.
    Change {},
    /// The number is this or less.
    Below { than: f64 },
    Above { than: f64 },
    /// The text has these words.
    Has { words: String },
    /// It could not be chosen, and now it can: a size that is back in stock.
    Free {},
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    /// Its link, or its words if it has none.
    pub key: String,
    pub text: String,
}

/// What a visit has found.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "snake_case", deny_unknown_fields)]
pub enum Seen {
    Number { number: f64, unit: String, text: String },
    /// `off` says that the page does not let one choose it.
    Text { text: String, off: bool },
    List { entries: Vec<Entry> },
}

/// Why a visit has found nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Trouble {
    Gone,
    /// There are several that it could be.
    Unsure,
    /// The number has another unit now.
    Unit,
    Empty,
    Offline,
    Slow,
    Captcha,
    Signin,
    Refused,
    /// fnq may not read this site any more.
    Access,
}

impl Trouble {
    /// Here only the owner can help, and more visits would do harm.
    fn stops(self) -> bool {
        matches!(self, Trouble::Captcha | Trouble::Signin | Trouble::Refused | Trouble::Access)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "snake_case")]
pub enum Value {
    Number { number: f64, unit: String, text: String },
    Text { text: String, off: bool },
    List { count: usize, fresh: Vec<Entry> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub at: i64,
    pub value: Value,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Track {
    /// Every value that differed from the one before.
    pub points: Vec<Point>,
    /// The last visit that found it, and the last one at all.
    pub found: i64,
    pub tried: i64,
    /// When to look again. Without it only the owner's own visits count.
    pub next: Option<i64>,
    pub fails: u32,
    pub trouble: Option<Trouble>,
    trouble_told: bool,
    /// The goal is reached, and this number was told.
    met: bool,
    told: Option<f64>,
    seen: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "news", rename_all = "snake_case")]
pub enum News {
    /// A list has no `was`.
    Value { was: Option<Value>, now: Value },
    Trouble { trouble: Trouble },
}

/// How often fnq looks by itself. `None` is never.
pub type Pace = Option<u32>;

fn clip(text: &str) -> String {
    text.trim().chars().take(MAX_TEXT).collect()
}

fn mark(key: &str) -> u64 {
    Sha256::digest(key.as_bytes()).iter().take(8).fold(0, |n, b| n << 8 | u64::from(*b))
}

impl Seen {
    pub fn check(&mut self) -> Result<()> {
        match self {
            Seen::Number { number, unit, text } => {
                if !number.is_finite() {
                    return Err(Error::Invalid("not a number"));
                }
                (*unit, *text) = (clip(unit), clip(text));
            }
            Seen::Text { text, .. } => *text = clip(text),
            Seen::List { entries } => {
                entries.truncate(MAX_ENTRIES);
                for entry in entries {
                    (entry.key, entry.text) = (entry.key.chars().take(2_000).collect(), clip(&entry.text));
                }
            }
        }
        Ok(())
    }
}

impl Goal {
    pub fn check(&mut self, seen: &Value) -> Result<()> {
        let fits = match (&mut *self, seen) {
            (Goal::Change {}, _) => true,
            (Goal::Below { than } | Goal::Above { than }, Value::Number { .. }) => than.is_finite(),
            (Goal::Has { words }, Value::Text { .. }) => {
                *words = clip(words);
                !words.is_empty()
            }
            (Goal::Free {}, Value::Text { .. }) => true,
            _ => false,
        };
        if fits { Ok(()) } else { Err(Error::Invalid("this cannot be waited for here")) }
    }
}

/// Time until the next visit, a tenth more or less, so that visits do not come at the stroke of the clock.
fn pause(every: u32, fails: u32) -> Result<i64> {
    let usual = i64::from(every) * MINUTE;
    let long = usual.saturating_mul(1 << fails.min(10)).min(usual.max(DAY));
    let tenth = long / 10;
    Ok(long - tenth + (u64::from_le_bytes(random()?) % (2 * tenth as u64 + 1)) as i64)
}

impl Track {
    /// Starts with what the owner saw while choosing. That is no news.
    pub fn begin(seen: Seen, goal: &mut Goal, pace: Pace, now: i64) -> Result<Track> {
        let mut track = Track::default();
        track.report(seen, &Goal::Change {}, pace, now)?;
        goal.check(&track.points[0].value)?;
        track.aim(goal);
        Ok(track)
    }

    /// Another goal. If it is reached already, the owner sees that and need not be told.
    pub fn aim(&mut self, goal: &Goal) {
        self.told = None;
        self.met = self.points.last().is_some_and(|p| self.reached(goal, &p.value));
        if let (true, Some(Point { value: Value::Number { number, .. }, .. })) = (self.met, self.points.last()) {
            self.told = Some(*number);
        }
    }

    pub fn pace(&mut self, pace: Pace, now: i64) -> Result<()> {
        self.next = match pace {
            Some(every) if !self.trouble.is_some_and(Trouble::stops) => Some(now + pause(every, self.fails)?),
            _ => None,
        };
        Ok(())
    }

    fn reached(&self, goal: &Goal, value: &Value) -> bool {
        match (goal, value) {
            (Goal::Below { than }, Value::Number { number, .. }) => number <= than,
            (Goal::Above { than }, Value::Number { number, .. }) => number >= than,
            (Goal::Has { words }, Value::Text { text, .. }) => text.to_lowercase().contains(&words.to_lowercase()),
            (Goal::Free {}, Value::Text { off, .. }) => !off,
            _ => false,
        }
    }

    pub fn report(&mut self, mut seen: Seen, goal: &Goal, pace: Pace, now: i64) -> Result<Option<News>> {
        seen.check()?;
        let last = self.points.last().map(|p| p.value.clone());
        let (value, changed) = match seen {
            Seen::Number { number, unit, text } => {
                match &last {
                    Some(Value::Number { unit: old, .. }) if *old != unit => return self.fail(Trouble::Unit, pace, now),
                    Some(Value::Number { .. }) | None => {}
                    _ => return Err(Error::Invalid("not what is watched")),
                }
                let changed = !matches!(&last, Some(Value::Number { number: old, .. }) if *old == number);
                (Value::Number { number, unit, text }, changed)
            }
            Seen::Text { text, off } => {
                let same = match &last {
                    Some(Value::Text { text: old, off: was }) => meaning(old) == meaning(&text) && *was == off,
                    None => false,
                    _ => return Err(Error::Invalid("not what is watched")),
                };
                (Value::Text { text, off }, !same)
            }
            Seen::List { entries } => {
                if !matches!(last, Some(Value::List { .. }) | None) {
                    return Err(Error::Invalid("not what is watched"));
                }
                if entries.is_empty() {
                    return self.fail(Trouble::Empty, pace, now);
                }
                let known: HashSet<u64> = self.seen.iter().copied().collect();
                let count = entries.len();
                let mut fresh = Vec::new();
                for entry in entries {
                    let mark = mark(&entry.key);
                    if !known.contains(&mark) && !self.seen.contains(&mark) {
                        self.seen.push(mark);
                        fresh.push(entry);
                    }
                }
                self.seen.drain(..self.seen.len().saturating_sub(SEEN));
                let changed = !fresh.is_empty();
                fresh.truncate(FRESH);
                (Value::List { count, fresh }, changed)
            }
        };
        (self.found, self.tried, self.fails, self.trouble, self.trouble_told) = (now, now, 0, None, false);
        self.pace(pace, now)?;
        if !changed {
            return Ok(None);
        }
        self.points.push(Point { at: now, value: value.clone() });
        self.points.drain(..self.points.len().saturating_sub(POINTS));
        let Some(was) = last else { return Ok(None) };
        let tell = match goal {
            Goal::Change {} => true,
            _ => {
                let (before, met) = (self.met, self.reached(goal, &value));
                self.met = met;
                let better = match (goal, &value, self.told) {
                    (Goal::Below { .. }, Value::Number { number, .. }, Some(told)) => *number < told,
                    (Goal::Above { .. }, Value::Number { number, .. }, Some(told)) => *number > told,
                    _ => false,
                };
                if !met {
                    self.told = None;
                }
                met && (!before || better)
            }
        };
        if tell && let Value::Number { number, .. } = value {
            self.told = Some(number);
        }
        let was = (!matches!(was, Value::List { .. })).then_some(was);
        Ok(tell.then_some(News::Value { was, now: value }))
    }

    pub fn fail(&mut self, trouble: Trouble, pace: Pace, now: i64) -> Result<Option<News>> {
        self.fails = self.fails.saturating_add(1);
        (self.tried, self.trouble) = (now, Some(trouble));
        self.pace(pace, now)?;
        if self.trouble_told || !(trouble.stops() || self.fails >= PATIENCE) {
            return Ok(None);
        }
        self.trouble_told = true;
        Ok(Some(News::Trouble { trouble }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * MINUTE;

    fn price(number: f64) -> Seen {
        Seen::Number { number, unit: "₽".into(), text: format!("{number} ₽") }
    }
    fn text(text: &str, off: bool) -> Seen {
        Seen::Text { text: text.into(), off }
    }
    fn list(keys: &[&str]) -> Seen {
        Seen::List { entries: keys.iter().map(|k| Entry { key: (*k).into(), text: format!("Entry {k}") }).collect() }
    }
    fn begin(seen: Seen, goal: &mut Goal) -> Track {
        Track::begin(seen, goal, Some(60), 0).unwrap()
    }
    fn told(track: &mut Track, goal: &Goal, seen: Seen) -> bool {
        track.report(seen, goal, Some(60), HOUR).unwrap().is_some()
    }

    #[test]
    fn a_cheaper_ticket_is_told_with_both_prices() {
        let mut goal = Goal::Change {};
        let mut track = begin(price(14_200.0), &mut goal);
        assert!(!told(&mut track, &goal, price(14_200.0)));
        let Some(News::Value { was: Some(Value::Number { number: was, .. }), now: Value::Number { number: now, .. } }) = track.report(price(11_900.0), &goal, Some(60), HOUR).unwrap() else { panic!() };
        assert_eq!((was, now), (14_200.0, 11_900.0));
        assert_eq!(track.points.len(), 2);
    }

    #[test]
    fn a_limit_is_told_once_and_again_only_for_better() {
        let mut goal = Goal::Below { than: 12_000.0 };
        let mut track = begin(price(14_200.0), &mut goal);
        let steps = [(13_000.0, false), (12_000.0, true), (11_950.0, true), (11_990.0, false), (11_900.0, true), (12_500.0, false), (11_990.0, true)];
        for (number, tell) in steps {
            assert_eq!(told(&mut track, &goal, price(number)), tell, "{number}");
        }
        // Reached already while choosing: only a still lower price is news.
        let mut track = begin(price(11_000.0), &mut goal);
        assert!(!told(&mut track, &goal, price(11_500.0)));
        assert!(told(&mut track, &goal, price(10_500.0)));
        let mut goal = Goal::Above { than: 5.0 };
        let mut track = begin(price(4.0), &mut goal);
        assert!(told(&mut track, &goal, price(5.0)) && !told(&mut track, &goal, price(4.9)));
    }

    #[test]
    fn a_size_in_stock_and_words() {
        let mut goal = Goal::Free {};
        let mut track = begin(text("42", true), &mut goal);
        assert!(!told(&mut track, &goal, text("42", true)));
        assert!(told(&mut track, &goal, text("42", false)));
        let mut goal = Goal::Has { words: "в наличии ".into() };
        let mut track = begin(text("Нет на складе", false), &mut goal);
        assert!(!told(&mut track, &goal, text("Скоро будет", false)));
        assert!(told(&mut track, &goal, text("Снова В наличии", false)));
        let mut goal = Goal::Change {};
        let mut track = begin(text("Обновлено 5 минут назад", false), &mut goal);
        assert!(!told(&mut track, &goal, text("Обновлено 2 часа назад", false)));
    }

    #[test]
    fn only_entries_that_were_never_there_are_new() {
        let mut goal = Goal::Change {};
        let mut track = begin(list(&["a", "b", "c"]), &mut goal);
        assert!(!told(&mut track, &goal, list(&["c", "a"])));
        let Some(News::Value { now: Value::List { count, fresh }, was: None }) = track.report(list(&["d", "b", "a"]), &goal, Some(60), HOUR).unwrap() else { panic!() };
        assert_eq!((count, fresh.len(), fresh[0].text.as_str()), (3, 1, "Entry d"));
        assert_eq!(track.report(list(&[]), &goal, Some(60), HOUR).unwrap(), None);
        assert_eq!(track.trouble, Some(Trouble::Empty));
    }

    #[test]
    fn failures_wait_longer_and_are_told_once() {
        let goal = Goal::Change {};
        let mut track = begin(price(1.0), &mut goal.clone());
        let mut waits = Vec::new();
        let mut news = 0;
        for _ in 0..8 {
            news += usize::from(track.fail(Trouble::Gone, Some(60), 0).unwrap().is_some());
            waits.push(track.next.unwrap());
        }
        assert_eq!(news, 1);
        assert!((108 * MINUTE..=132 * MINUTE).contains(&waits[0]), "{waits:?}");
        assert!((216 * MINUTE..=264 * MINUTE).contains(&waits[1]), "{waits:?}");
        assert!(waits[7] <= DAY + DAY / 10, "{waits:?}");
        assert!(!told(&mut track, &goal, price(1.0)));
        assert_eq!((track.fails, track.trouble), (0, None));
        assert!((54 * MINUTE..=66 * MINUTE).contains(&(track.next.unwrap() - HOUR)));
    }

    #[test]
    fn a_captcha_stops_until_the_owner_has_been_there() {
        let goal = Goal::Change {};
        let mut track = begin(price(1.0), &mut goal.clone());
        assert_eq!(track.fail(Trouble::Captcha, Some(60), 5).unwrap(), Some(News::Trouble { trouble: Trouble::Captcha }));
        assert_eq!(track.next, None);
        track.pace(Some(30), 9).unwrap();
        assert_eq!(track.next, None);
        assert_eq!(track.points.len(), 1, "no value is made up");
        track.report(price(1.0), &goal, Some(60), HOUR).unwrap();
        assert!(track.next.is_some());
    }

    #[test]
    fn another_currency_is_no_price() {
        let goal = Goal::Below { than: 500.0 };
        let mut track = begin(price(14_200.0), &mut goal.clone());
        let dollars = Seen::Number { number: 150.0, unit: "$".into(), text: "$150".into() };
        assert_eq!(track.report(dollars, &goal, Some(60), HOUR).unwrap(), None);
        assert_eq!((track.trouble, track.points.len()), (Some(Trouble::Unit), 1));
    }

    #[test]
    fn goals_have_to_fit() {
        for (seen, mut goal) in [(text("x", false), Goal::Below { than: 1.0 }), (price(1.0), Goal::Free {}), (list(&["a"]), Goal::Has { words: "a".into() }), (text("x", false), Goal::Has { words: " ".into() }), (price(1.0), Goal::Above { than: f64::NAN })] {
            assert!(Track::begin(seen, &mut goal, None, 0).is_err(), "{goal:?}");
        }
        assert_eq!(begin(price(1.0), &mut Goal::Change {}).points.len(), 1);
        assert_eq!(Track::begin(price(1.0), &mut Goal::Change {}, None, 0).unwrap().next, None);
    }

    #[test]
    fn a_long_history_keeps_the_latest() {
        let goal = Goal::Change {};
        let mut track = begin(price(0.0), &mut goal.clone());
        (1..=600).for_each(|n| drop(track.report(price(f64::from(n)), &goal, None, 0).unwrap()));
        assert_eq!(track.points.len(), POINTS);
        assert!(matches!(track.points.last(), Some(Point { value: Value::Number { number, .. }, .. }) if *number == 600.0));
    }
}
