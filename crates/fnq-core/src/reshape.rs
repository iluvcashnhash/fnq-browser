//! How the owner has changed the look of sites: which blocks are hidden, larger, wider, pinned or dimmed.
//!
//! A rule can come from a file that somebody else has made, so everything in it is checked here. It holds signs
//! that are only compared with a page, and one of a few known changes. There is no place in it for CSS or code.

use std::collections::{BTreeMap, HashMap};

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::events::is_day;
use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_RULES: usize = 2_000;
const MAX_ON_SITE: usize = 200;
const MAX_NAME: usize = 80;
const MAX_TEXT: usize = 200;
const MAX_PATH: usize = 1_000;
const MAX_LIST: usize = 12;
const MAX_SHAPE: usize = 40;
/// How far a title or a link may lie inside of its block.
const DEEPEST: u8 = 30;
/// Attributes that carry addresses, looks or code. They are no signs.
const NO_SIGNS: [&str; 12] = ["style", "class", "src", "srcset", "srcdoc", "href", "action", "formaction", "poster", "data", "ping", "background"];

/// Where a rule holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Reach {
    Site {},
    /// Pages whose address looks like this. `*` stands for one part of it.
    Like { path: String },
    Page { path: String, query: BTreeMap<String, String> },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Change {
    Hide {},
    Size { percent: u16 },
    Wide {},
    Pin {},
    Dim {},
    /// The width of the text of a whole site.
    Column { px: u16 },
    /// The size of the text of a whole site.
    Font { percent: u16 },
    Calm {},
}

impl Change {
    fn of_site(&self) -> bool {
        matches!(self, Change::Column { .. } | Change::Font { .. } | Change::Calm {})
    }
}

/// One step on the way from a block up to the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub tag: String,
    /// Which one it is among its neighbors with the same tag, from 1.
    pub n: u32,
    /// A lasting name, if it has one.
    pub key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Title {
    pub text: String,
    pub tag: String,
    /// So many steps lead from the title up to the block.
    pub up: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    /// How the addresses of the links in the block begin. Only a path on the same site, and nobody ever opens it.
    pub start: String,
    pub up: u8,
}

/// The signs by which a block is found again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Print {
    /// Everything of this kind, and not only one block.
    pub many: bool,
    pub tag: String,
    pub attrs: Vec<(String, String)>,
    pub classes: Vec<String>,
    /// The fixed front parts of classes that end in something random.
    pub starts: Vec<String>,
    pub title: Option<Title>,
    pub link: Option<Link>,
    pub path: Vec<Step>,
    pub n: u32,
    /// Which elements lie inside.
    pub shape: Vec<String>,
    /// The elements in whose shadow trees the block lies, the outermost first.
    pub hosts: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewRule {
    /// A host name without `www.`.
    pub site: String,
    pub reach: Reach,
    pub change: Change,
    /// How the owner sees the block in a list.
    pub name: String,
    pub on: bool,
    /// The ready-made rule that it comes from.
    pub ready: Option<String>,
    /// How the address of the page looked where the owner pointed at the block. Only there it is missed when it is gone.
    pub at: Option<String>,
    pub print: Option<Print>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rule {
    pub id: String,
    /// Milliseconds since the Unix epoch.
    pub made: i64,
    /// The last day on which it found something.
    pub seen: Option<String>,
    /// It has found nothing for a while.
    pub lost: bool,
    #[serde(flatten)]
    pub rule: Whole,
}

/// The same fields as [`NewRule`]. A newer fnq may know more of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Whole {
    pub site: String,
    pub reach: Reach,
    pub change: Change,
    pub name: String,
    pub on: bool,
    pub ready: Option<String>,
    pub at: Option<String>,
    pub print: Option<Print>,
}

fn ensure(ok: bool, why: &'static str) -> Result<()> {
    if ok { Ok(()) } else { Err(Error::Invalid(why)) }
}

/// Text that can be shown and compared: no control characters, and none that turn the direction of writing.
fn is_text(text: &str, most: usize) -> bool {
    text.chars().count() <= most && !text.chars().any(|c| c.is_control() || matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}
fn is_word(text: &str) -> bool {
    (1..=64).contains(&text.len()) && text.starts_with(|c: char| c.is_ascii_lowercase()) && text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.' | b':'))
}
fn is_tag(text: &str) -> bool {
    is_word(text) && !matches!(text, "html" | "head" | "script" | "style")
}
fn is_path(text: &str) -> bool {
    text.starts_with('/') && !text.starts_with("//") && !text.contains('\\') && is_text(text, MAX_PATH)
}
fn is_site(text: &str) -> bool {
    let bare = text.strip_prefix("www.").is_none_or(|rest| !rest.contains('.'));
    let plain = text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'));
    bare && plain && text.len() <= 253 && Url::parse(&format!("http://{text}/")).is_ok_and(|u| u.host_str() == Some(text) && u.as_str() == format!("http://{text}/"))
}
fn steps(list: &[Step], most: usize) -> bool {
    list.len() <= most && list.iter().all(|s| is_tag(&s.tag) && s.key.as_deref().is_none_or(|k| is_text(k, MAX_TEXT)))
}

impl Print {
    fn check(&self) -> Result<()> {
        ensure(is_tag(&self.tag) && self.tag != "body", "not a block")?;
        ensure(
            self.attrs.len() <= MAX_LIST && self.attrs.iter().all(|(k, v)| is_word(k) && !k.starts_with("on") && !NO_SIGNS.contains(&k.as_str()) && is_text(v, MAX_TEXT)),
            "not a sign of a block",
        )?;
        let class = |c: &String| !c.is_empty() && is_text(c, 100) && !c.contains(char::is_whitespace);
        ensure(self.classes.len() <= MAX_LIST && self.starts.len() <= MAX_LIST && self.classes.iter().chain(&self.starts).all(class), "not a class")?;
        ensure(self.title.as_ref().is_none_or(|t| !t.text.is_empty() && is_text(&t.text, MAX_TEXT) && is_tag(&t.tag) && t.up <= DEEPEST), "not a title")?;
        ensure(self.link.as_ref().is_none_or(|l| is_path(&l.start) && l.up <= DEEPEST), "not the beginning of a path")?;
        ensure(steps(&self.path, 32) && steps(&self.hosts, 8), "not a place in a page")?;
        let part = |p: &String| p.len() <= 200 && !p.is_empty() && p.split('>').all(is_word);
        ensure(self.shape.len() <= MAX_SHAPE && self.shape.iter().all(part), "not the shape of a block")
    }
}

impl NewRule {
    fn check(&self) -> Result<()> {
        ensure(is_site(&self.site), "not the name of a site")?;
        ensure(is_text(&self.name, MAX_NAME), "not a name")?;
        ensure(self.ready.as_deref().is_none_or(|r| r.len() <= 40 && r.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')), "not a ready-made rule")?;
        ensure(self.at.as_deref().is_none_or(is_path), "not a place on a site")?;
        ensure(
            match &self.reach {
                Reach::Site {} => true,
                Reach::Like { path } => is_path(path),
                Reach::Page { path, query } => is_path(path) && query.len() <= MAX_LIST && query.iter().all(|(k, v)| is_text(k, MAX_TEXT) && is_text(v, MAX_PATH)),
            },
            "not a place on a site",
        )?;
        ensure(
            match self.change {
                Change::Size { percent } | Change::Font { percent } => (50..=200).contains(&percent),
                Change::Column { px } => (400..=2400).contains(&px),
                _ => true,
            },
            "too much or too little",
        )?;
        ensure(self.change.of_site() == self.print.is_none(), "it must be clear what changes")?;
        self.print.as_ref().map_or(Ok(()), Print::check)
    }

    fn whole(self) -> Whole {
        let NewRule { site, reach, change, name, on, ready, at, print } = self;
        Whole { site, reach, change, name, on, ready, at, print }
    }
}

/// Ties a sealed rule to its table and its row.
fn place(id: &str) -> String {
    format!("reshape:{id}")
}

fn put(s: &Store, rule: &Rule) -> Result<()> {
    let blob = s.seal(place(&rule.id).as_bytes(), &serde_json::to_vec(rule)?)?;
    s.db().execute("INSERT INTO reshapes (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![rule.id, blob])?;
    Ok(())
}

/// In the order in which they were made. What a newer fnq has put there and this one does not know stays untouched and is left out.
fn all(s: &Store) -> Result<Vec<Rule>> {
    let mut query = s.db().prepare_cached("SELECT id, sealed FROM reshapes")?;
    let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
    let mut out = Vec::new();
    for row in rows {
        let (id, blob) = row?;
        out.extend(serde_json::from_slice::<Rule>(&s.unseal_part(place(&id).as_bytes(), &blob)?).ok());
    }
    out.sort_by(|a, b| (a.made, &a.id).cmp(&(b.made, &b.id)));
    Ok(out)
}

fn edit(store: &Store, id: &str, work: impl FnOnce(&mut Rule)) -> Result<Value> {
    store.write(|s| {
        let mut rule = all(s)?.into_iter().find(|r| r.id == id).ok_or(Error::NotFound)?;
        work(&mut rule);
        put(s, &rule)?;
        Ok(json!(rule))
    })
}

pub(crate) fn list(store: &Store, offset: usize) -> Result<Value> {
    crate::api::page("rules", &all(store)?, offset)
}

/// All of them or none, so that a bad file leaves nothing behind.
pub(crate) fn add(store: &Store, rules: Vec<NewRule>, now: i64) -> Result<Value> {
    rules.iter().try_for_each(NewRule::check)?;
    store.write(|s| {
        let kept = all(s)?;
        ensure(kept.len() + rules.len() <= MAX_RULES, "too many rules")?;
        let mut count: HashMap<&str, usize> = HashMap::new();
        for site in kept.iter().map(|r| &r.rule.site).chain(rules.iter().map(|r| &r.site)) {
            *count.entry(site).or_default() += 1;
        }
        ensure(rules.iter().all(|r| count[r.site.as_str()] <= MAX_ON_SITE), "too many rules for one site")?;
        let mut added = Vec::new();
        for rule in rules {
            let rule = Rule { id: new_id()?, made: now, seen: None, lost: false, rule: rule.whole() };
            put(s, &rule)?;
            added.push(rule);
        }
        Ok(json!({ "rules": added }))
    })
}

/// Pointed at again, or changed. The rule keeps its place in the list.
pub(crate) fn change(store: &Store, id: &str, new: NewRule) -> Result<Value> {
    new.check()?;
    edit(store, id, |rule| {
        rule.rule = new.whole();
        rule.seen = None;
        rule.lost = false;
    })
}

pub(crate) fn turn(store: &Store, id: &str, on: bool) -> Result<Value> {
    edit(store, id, |rule| rule.rule.on = on)
}

/// Whether the rule still finds something. Without a day the last one stays.
pub(crate) fn seen(store: &Store, id: &str, day: Option<String>, lost: bool) -> Result<Value> {
    ensure(day.as_deref().is_none_or(is_day), "not a day")?;
    edit(store, id, |rule| {
        rule.lost = lost;
        rule.seen = day.or(rule.seen.take());
    })
}

pub(crate) fn remove(store: &Store, ids: &[String]) -> Result<Value> {
    store.write(|s| {
        for id in ids {
            s.db().execute("DELETE FROM reshapes WHERE id = ?1", [id])?;
        }
        Ok(Value::Null)
    })
}
