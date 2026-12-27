//! What fnq remembers of pages that were read, and the pieces of pages that the owner watches.
//!
//! The file is one of its own, because `data.fnq` is read as a whole for every list of folders.
//! Of the design of Memory only "what changed" is built. The rest can add kinds of rows here.

pub mod diff;
pub mod sites;
pub mod store;
pub mod watch;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::api::page;
use crate::{Error, Result, new_id};
use diff::{Block, Found, compare};
use sites::{covers, left_out, parse, plain};
use store::Memory;
use watch::{Goal, News, OFTEN, Pace, SELDOM, Seen, Track, Trouble};

const PAGE: &str = "page";
const TEXT: &str = "text";
const RULE: &str = "rule";
const WATCH: &str = "watch";
const TRACK: &str = "track";

const DAY: i64 = 86_400_000;
const YEAR: i64 = 366 * DAY;
/// Coming back sooner than this is the same visit.
const VISIT: i64 = 30 * watch::MINUTE;
const VISITS: usize = 50;
const MAX_BYTES: i64 = 2 * 1024 * 1024 * 1024;
const MIN_FREE: u64 = 5 * 1024 * 1024 * 1024;
const MIN_TEXT: usize = 600;
const MAX_CHARS: usize = 300_000;
const MAX_BLOCKS: usize = 6_000;
const MAX_WATCHES: usize = 100;
const MAX_PIECE: usize = 40_000;
const MAX_TITLE: usize = 300;
/// So many values of a watch go into one list.
const POINTS: usize = 60;

#[derive(Debug, Serialize, Deserialize)]
struct Page {
    url: String,
    title: String,
    lang: String,
    /// When each visit began, the latest last.
    visits: Vec<i64>,
    last: i64,
    seconds: u64,
    /// The furthest place, in percent of the text.
    reach: u8,
    read: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct Version {
    at: i64,
    blocks: Vec<Block>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Texts {
    last: Version,
    before: Option<Version>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rule {
    Never,
    /// Remember it although its address looks private.
    Allow,
}

#[derive(Debug, Serialize, Deserialize)]
struct Site {
    site: String,
    rule: Rule,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Watch {
    id: String,
    url: String,
    name: String,
    /// How the page's script finds the piece. Only that script understands it.
    piece: Value,
    goal: Goal,
    every: u32,
    /// Whether fnq looks by itself, or only when the owner has the page open.
    alone: bool,
    paused: bool,
    created: i64,
}

impl Watch {
    fn pace(&self) -> Pace {
        (self.alone && !self.paused).then_some(self.every)
    }
    fn check(&mut self) -> Result<()> {
        self.name = clip(&self.name, MAX_TITLE);
        if self.name.is_empty() {
            return Err(Error::Invalid("the watch has no name"));
        }
        if !(OFTEN..=SELDOM).contains(&self.every) {
            return Err(Error::Invalid("this is too often or too seldom"));
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    /// Whether this page may be remembered, judged by its address and the owner's rules.
    MemoryMay { url: String },
    /// The numbers for the settings, and what is known about one page.
    MemoryState { url: Option<String> },
    /// The page is open again: what is new in it?
    MemoryHere { url: String, blocks: Vec<Block> },
    /// The page was read, or is being read on.
    MemoryRead { url: String, title: String, lang: String, blocks: Vec<Block>, seconds: u32, reach: u8 },
    MemoryForget { url: String },
    /// `None` takes the rule away.
    MemoryRule { site: String, rule: Option<Rule> },
    MemoryRules {},
    /// Erases everything that was read. Watches and rules stay.
    MemoryWipe {},
    MemoryWatchAdd { url: String, name: String, piece: Value, goal: Goal, every: u32, alone: bool, seen: Seen },
    MemoryWatchEdit { id: String, name: String, goal: Goal, every: u32, alone: bool, paused: bool },
    MemoryWatchRemove { id: String },
    /// Brings back one that was removed since the browser started.
    MemoryWatchRestore { id: String },
    MemoryWatchList {
        #[serde(default)]
        offset: usize,
    },
    /// All values of one.
    MemoryWatchTrack { id: String },
    /// Those whose time has come, and when the next one comes.
    MemoryWatchDue {},
    /// Those that look at this address.
    MemoryWatchAt { url: String },
    MemoryWatchReport { id: String, seen: Option<Seen>, trouble: Option<Trouble> },
}

/// What lives only as long as the program.
#[derive(Default)]
pub struct Session {
    removed: Vec<(Watch, Track)>,
}

fn clip(text: &str, most: usize) -> String {
    text.trim().chars().take(most).collect()
}

struct Address {
    url: Url,
    plain: String,
    id: String,
}

impl Address {
    fn of(m: &Memory, address: &str) -> Result<Address> {
        let url = parse(address)?;
        let plain = plain(&url);
        let id = m.id(PAGE, &plain);
        Ok(Address { url, plain, id })
    }
    fn host(&self) -> String {
        self.url.host_str().unwrap_or_default().trim_end_matches('.').to_lowercase()
    }
}

/// The owner's rule for a site or for what it belongs to. The nearest one counts.
fn rule_for(m: &Memory, host: &str) -> Result<Option<Rule>> {
    let mut name = host;
    loop {
        if let Some(Site { rule, .. }) = m.get(RULE, &m.id(RULE, name))? {
            return Ok(Some(rule));
        }
        match name.split_once('.') {
            Some((_, rest)) if rest.contains('.') => name = rest,
            _ => return Ok(None),
        }
    }
}

/// Why a page is not remembered, if it is not.
fn refusal(m: &Memory, at: &Address) -> Result<Option<&'static str>> {
    Ok(match rule_for(m, &at.host())? {
        Some(Rule::Never) => Some("never"),
        // Nothing is ever kept of what is on this computer or its network.
        Some(Rule::Allow) => left_out(&at.url).filter(|why| *why == "local"),
        None => left_out(&at.url),
    })
}

fn check_blocks(blocks: &mut Vec<Block>) {
    blocks.truncate(MAX_BLOCKS);
    let mut left = MAX_CHARS;
    blocks.retain(|b| {
        let length = b.text.chars().count();
        let fits = length <= left;
        left = if fits { left - length } else { 0 };
        fits && !b.text.is_empty()
    });
}

fn here(m: &Memory, url: &str, mut blocks: Vec<Block>, now: i64) -> Result<Value> {
    let at = Address::of(m, url)?;
    let unknown = json!({ "known": false });
    if refusal(m, &at)?.is_some() {
        return Ok(unknown);
    }
    let Some(Texts { last, before }) = m.get(TEXT, &at.id)? else { return Ok(unknown) };
    // During the visit that has already been written down, the version before it still counts.
    let Some(old) = (if now - last.at > VISIT { Some(last) } else { before }) else { return Ok(unknown) };
    check_blocks(&mut blocks);
    let found = if blocks.is_empty() { Found::Nothing } else { compare(&old.blocks, &blocks) };
    let mut out = json!(found);
    out["known"] = json!(true);
    out["since"] = json!(old.at);
    Ok(out)
}

fn read(m: &Memory, at: &Address, title: &str, lang: &str, mut blocks: Vec<Block>, seconds: u32, reach: u8, now: i64) -> Result<Value> {
    if let Some(why) = refusal(m, at)? {
        return Ok(json!({ "left": why }));
    }
    check_blocks(&mut blocks);
    if blocks.iter().map(|b| b.text.chars().count()).sum::<usize>() < MIN_TEXT {
        return Ok(json!({ "left": "short" }));
    }
    if free(m).is_some_and(|free| free < MIN_FREE) {
        return Ok(json!({ "left": "disk" }));
    }
    m.write(|m| {
        let old: Option<Page> = m.get(PAGE, &at.id)?;
        let same = old.as_ref().is_some_and(|p| now - p.last <= VISIT);
        let mut page = old.unwrap_or(Page { url: String::new(), title: String::new(), lang: String::new(), visits: Vec::new(), last: 0, seconds: 0, reach: 0, read: false });
        if !same {
            page.visits.push(now);
            page.visits.drain(..page.visits.len().saturating_sub(VISITS));
        }
        page.url = at.plain.clone();
        page.title = clip(title, MAX_TITLE);
        page.lang = clip(lang, 35);
        page.last = now;
        page.seconds += u64::from(seconds.min(86_400));
        page.reach = page.reach.max(reach.min(100));
        page.read |= reach >= 80;
        let fresh = Version { at: now, blocks };
        let texts = match m.get::<Texts>(TEXT, &at.id)? {
            Some(Texts { before, .. }) if same => Texts { last: fresh, before },
            Some(Texts { last, .. }) => Texts { last: fresh, before: Some(last) },
            None => Texts { last: fresh, before: None },
        };
        m.put(PAGE, &at.id, &page)?;
        m.put(TEXT, &at.id, &texts)
    })?;
    prune(m, now)?;
    Ok(json!({ "left": null }))
}

fn free(m: &Memory) -> Option<u64> {
    #[cfg(windows)]
    return fnq_windows::free_space(m.path());
    #[cfg(unix)]
    {
        let stat = rustix::fs::statvfs(m.path()).ok()?;
        Some(stat.f_bavail.saturating_mul(stat.f_frsize))
    }
}

fn drop_page(m: &Memory, id: &str) -> Result<()> {
    m.delete(PAGE, id)?;
    m.delete(TEXT, id)
}

/// Lets go of what is too old, and of the oldest if there is too much.
fn prune(m: &Memory, now: i64) -> Result<()> {
    let last: i64 = m.get("about", "pruned")?.unwrap_or(0);
    if now - last < DAY {
        return Ok(());
    }
    m.write(|m| {
        m.put("about", "pruned", &now)?;
        shrink(m, now, MAX_BYTES)
    })?;
    m.sweep().map(drop)
}

fn shrink(m: &Memory, now: i64, most: i64) -> Result<()> {
    let mut pages: Vec<(i64, String)> = m.all::<Page>(PAGE)?.into_iter().map(|(id, p)| (p.last, id)).collect();
    pages.sort();
    let mut size = m.size(PAGE, None)? + m.size(TEXT, None)?;
    for (last, id) in pages {
        if now - last <= YEAR && size <= most {
            break;
        }
        size -= m.size(PAGE, Some(&id))? + m.size(TEXT, Some(&id))?;
        drop_page(m, &id)?;
    }
    Ok(())
}

/// The name of a site as a rule knows it.
fn site_name(site: &str) -> Result<String> {
    let url = parse(&format!("https://{}/", site.trim()))?;
    let name = url.host_str().unwrap_or_default().trim_end_matches('.').to_lowercase();
    Ok(name.strip_prefix("www.").unwrap_or(&name).to_owned())
}

fn set_rule(m: &Memory, site: &str, rule: Option<Rule>) -> Result<Value> {
    let site = site_name(site)?;
    let id = m.id(RULE, &site);
    m.write(|m| {
        let Some(rule) = rule else { return m.delete(RULE, &id) };
        if rule == Rule::Never {
            for (id, page) in m.all::<Page>(PAGE)? {
                if parse(&page.url).is_ok_and(|u| u.host_str().is_some_and(|host| covers(&site, host))) {
                    drop_page(m, &id)?;
                }
            }
        }
        m.put(RULE, &id, &Site { site: site.clone(), rule })
    })?;
    Ok(json!({ "clean": m.sweep()? }))
}

/* ---------- watches ---------- */

fn watch_of(m: &Memory, id: &str) -> Result<(Watch, Track)> {
    Ok((m.get(WATCH, id)?.ok_or(Error::NotFound)?, m.get(TRACK, id)?.ok_or(Error::NotFound)?))
}

fn shown(watch: &Watch, track: &Track, points: usize) -> Value {
    let mut out = json!(watch);
    if let Some(all) = out.as_object_mut() {
        all.remove("piece");
    }
    let from = track.points.len().saturating_sub(points);
    out["points"] = json!(track.points[from..]);
    out["found"] = json!(track.found);
    out["tried"] = json!(track.tried);
    out["next"] = json!(track.next);
    out["fails"] = json!(track.fails);
    out["trouble"] = json!(track.trouble);
    out
}

fn watches(m: &Memory) -> Result<Vec<(Watch, Track)>> {
    let mut all = Vec::new();
    for (id, watch) in m.all::<Watch>(WATCH)? {
        if let Some(track) = m.get(TRACK, &id)? {
            all.push((watch, track));
        }
    }
    all.sort_by(|(a, _), (b, _)| (b.created, &a.id).cmp(&(a.created, &b.id)));
    Ok(all)
}

fn put_watch(m: &Memory, watch: &Watch, track: &Track) -> Result<()> {
    m.put(WATCH, &watch.id, watch)?;
    m.put(TRACK, &watch.id, track)
}

/// Those that a visit should look at, with what the page's script needs.
fn tasks(all: impl Iterator<Item = (Watch, Track)>) -> Vec<Value> {
    all.map(|(w, t)| json!({ "id": w.id, "url": w.url, "name": w.name, "piece": w.piece, "next": t.next })).collect()
}

pub fn handle(m: &Memory, session: &mut Session, request: Request, now: i64) -> Result<Value> {
    match request {
        Request::MemoryMay { url } => {
            let at = Address::of(m, &url)?;
            Ok(json!({ "left": refusal(m, &at)?, "watched": watches(m)?.iter().any(|(w, _)| !w.paused && w.url == at.plain) }))
        }
        Request::MemoryState { url } => {
            let page = match url.as_deref().map(|u| Address::of(m, u)) {
                Some(Ok(at)) => {
                    let kept: Option<Page> = m.get(PAGE, &at.id)?;
                    json!({ "left": refusal(m, &at)?, "why": left_out(&at.url), "site": site_name(&at.host())?, "rule": rule_for(m, &at.host())?,
                        "last": kept.as_ref().map(|p| p.last), "reach": kept.as_ref().map(|p| p.reach) })
                }
                _ => Value::Null,
            };
            Ok(json!({ "pages": m.count(Some(PAGE))?, "bytes": m.size(PAGE, None)? + m.size(TEXT, None)?, "page": page }))
        }
        Request::MemoryHere { url, blocks } => here(m, &url, blocks, now),
        Request::MemoryRead { url, title, lang, blocks, seconds, reach } => read(m, &Address::of(m, &url)?, &title, &lang, blocks, seconds, reach, now),
        Request::MemoryForget { url } => {
            let at = Address::of(m, &url)?;
            m.write(|m| drop_page(m, &at.id))?;
            Ok(json!({ "clean": m.sweep()? }))
        }
        Request::MemoryRule { site, rule } => set_rule(m, &site, rule),
        Request::MemoryRules {} => {
            let mut all: Vec<Site> = m.all(RULE)?.into_iter().map(|(_, s)| s).collect();
            all.sort_by(|a, b| a.site.cmp(&b.site));
            Ok(json!({ "rules": all }))
        }
        Request::MemoryWipe {} => {
            m.write(|m| m.all::<serde_json::Value>(PAGE)?.iter().try_for_each(|(id, _)| drop_page(m, id)))?;
            Ok(json!({ "clean": m.sweep()? }))
        }
        Request::MemoryWatchAdd { url, name, piece, mut goal, every, alone, seen } => {
            let at = Address::of(m, &url)?;
            if !piece.is_object() || piece.to_string().len() > MAX_PIECE {
                return Err(Error::Invalid("not a piece of a page"));
            }
            let track = Track::begin(seen, &mut goal, alone.then_some(every), now)?;
            let mut watch = Watch { id: new_id()?, url: at.plain, name, piece, goal, every, alone, paused: false, created: now };
            watch.check()?;
            m.write(|m| {
                if m.count(Some(WATCH))? >= MAX_WATCHES as i64 {
                    return Err(Error::Invalid("too many watches"));
                }
                put_watch(m, &watch, &track)
            })?;
            Ok(shown(&watch, &track, POINTS))
        }
        Request::MemoryWatchEdit { id, name, mut goal, every, alone, paused } => m.write(|m| {
            let (mut watch, mut track) = watch_of(m, &id)?;
            goal.check(&track.points.last().ok_or(Error::NotFound)?.value)?;
            let other = goal != watch.goal;
            let pace = (watch.pace(), track.next);
            (watch.name, watch.goal, watch.every, watch.alone, watch.paused) = (name, goal, every, alone, paused);
            watch.check()?;
            if other {
                track.aim(&watch.goal);
            }
            if watch.pace() != pace.0 {
                track.pace(watch.pace(), now)?;
            }
            put_watch(m, &watch, &track)?;
            Ok(shown(&watch, &track, POINTS))
        }),
        Request::MemoryWatchRemove { id } => {
            let old = m.write(|m| {
                let old = watch_of(m, &id)?;
                m.delete(WATCH, &id)?;
                m.delete(TRACK, &id)?;
                Ok(old)
            })?;
            session.removed.push(old);
            session.removed.drain(..session.removed.len().saturating_sub(MAX_WATCHES));
            m.sweep()?;
            Ok(Value::Null)
        }
        Request::MemoryWatchRestore { id } => {
            let at = session.removed.iter().position(|(w, _)| w.id == id).ok_or(Error::NotFound)?;
            let (watch, track) = &session.removed[at];
            m.write(|m| put_watch(m, watch, track))?;
            session.removed.remove(at);
            Ok(Value::Null)
        }
        Request::MemoryWatchList { offset } => {
            let all: Vec<Value> = watches(m)?.iter().map(|(w, t)| shown(w, t, POINTS)).collect();
            page("watches", &all, offset)
        }
        Request::MemoryWatchTrack { id } => {
            let (watch, track) = watch_of(m, &id)?;
            Ok(shown(&watch, &track, usize::MAX))
        }
        Request::MemoryWatchDue {} => {
            let all = watches(m)?;
            let next = all.iter().filter_map(|(_, t)| t.next).min();
            let any = !all.is_empty();
            let mut due = tasks(all.into_iter().filter(|(_, t)| t.next.is_some_and(|n| n <= now)));
            due.sort_by_key(|w| w["next"].as_i64());
            // The rest comes with the next question.
            due.truncate(10);
            Ok(json!({ "due": due, "next": next, "any": any }))
        }
        Request::MemoryWatchAt { url } => {
            let at = Address::of(m, &url)?;
            Ok(json!({ "watches": tasks(watches(m)?.into_iter().filter(|(w, _)| !w.paused && w.url == at.plain)) }))
        }
        Request::MemoryWatchReport { id, seen, trouble } => m.write(|m| {
            let (watch, mut track) = watch_of(m, &id)?;
            let news = match (seen, trouble) {
                (Some(seen), None) => track.report(seen, &watch.goal, watch.pace(), now)?,
                (None, Some(trouble)) => track.fail(trouble, watch.pace(), now)?,
                _ => return Err(Error::Invalid("either a value or a trouble")),
            };
            m.put(TRACK, &id, &track)?;
            // A piece that has gone is worth no words any more once the owner has put the watch to rest.
            let news = news.filter(|n| !watch.paused || matches!(n, News::Value { .. }));
            Ok(json!({ "name": watch.name, "url": watch.url, "goal": watch.goal, "news": news, "trouble": track.trouble }))
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn too_much_and_too_old_goes_first() {
        let dir = tempfile::tempdir().unwrap();
        let m = Memory::open(&dir.path().join("memory.fnq"), &[1; 32]).unwrap();
        let blocks = |n: i64| (0..40).map(|i| Block { kind: diff::Kind::Text, text: format!("Words {i} of page {n} that somebody has read") }).collect::<Vec<_>>();
        for n in 0..5 {
            let at = Address::of(&m, &format!("https://a.example/{n}")).unwrap();
            read(&m, &at, "A page", "en", blocks(n), 20, 50, n * DAY).unwrap();
        }
        let size = m.size(PAGE, None).unwrap() + m.size(TEXT, None).unwrap();
        shrink(&m, 5 * DAY, size * 3 / 5 + 50).unwrap();
        let left = |n: i64| m.get::<Page>(PAGE, &Address::of(&m, &format!("https://a.example/{n}")).unwrap().id).unwrap().is_some();
        assert_eq!((0..5).map(left).collect::<Vec<_>>(), [false, false, true, true, true]);
        shrink(&m, YEAR + 3 * DAY + 1, MAX_BYTES).unwrap();
        assert_eq!((0..5).map(left).collect::<Vec<_>>(), [false, false, false, false, true]);
        assert_eq!(m.count(Some(TEXT)).unwrap(), 1);
    }
}
