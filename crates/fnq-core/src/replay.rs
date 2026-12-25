//! What the owner has shown fnq once and fnq repeats: steps on web pages, when to repeat them, and how it went.
//!
//! The extension records and repeats. Here the recordings are checked once more and kept sealed. A secret has no
//! place in them: the steps that need one say only that the vault or the owner has to step in.

use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::api::{MAX_NAME, MAX_URL, page, web_url};
use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_RECORDINGS: usize = 500;
const MAX_STEPS: usize = 200;
const MAX_SITES: usize = 20;
const MAX_TEXT: usize = 10_000;
/// Names of controls, headings, attributes.
const MAX_SIGN: usize = 400;
const MAX_SIGNS: usize = 12;
/// So many runs of each recording are kept.
const MAX_RUNS: usize = 20;
/// A picture as a data address. The page draws it small.
const MAX_SHOT: usize = 300_000;

/// How a control on a page is told from others.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    pub kind: String,
    pub name: String,
    /// What the page itself calls it, such as `id` or `name`.
    #[serde(default)]
    pub signs: BTreeMap<String, String>,
    /// The heading or the row that it belongs to.
    #[serde(default)]
    pub near: String,
    /// Its place among those of the same kind and name, and how many of them there were.
    pub at: u32,
    pub of: u32,
    /// Address of the frame without its query. `None` is the page itself.
    #[serde(default)]
    pub frame: Option<String>,
    /// Its way through the page, for a control that has nothing else.
    #[serde(default)]
    pub path: String,
}

/// What the owner has said about asking before a step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mark {
    /// Ask every time.
    Ask,
    /// This form does no harm. It does not count for words like "pay", which the extension sees to.
    Calm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Why {
    Code,
    Card,
    Captcha,
    File,
    Frame,
    /// Something that looked like a secret.
    Secret,
    /// The owner wants to do something here.
    Own,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case", deny_unknown_fields)]
pub enum Step {
    Open { url: String },
    /// `login` marks what belongs to a sign-in, and is left out when nobody has to sign in.
    Click {
        target: Target,
        #[serde(default)]
        mark: Option<Mark>,
        #[serde(default)]
        login: bool,
    },
    Type {
        target: Target,
        text: String,
        #[serde(default)]
        login: bool,
    },
    Choose { target: Target, text: String },
    Check {
        target: Target,
        on: bool,
        #[serde(default)]
        mark: Option<Mark>,
    },
    Enter {
        target: Target,
        #[serde(default)]
        mark: Option<Mark>,
        #[serde(default)]
        login: bool,
    },
    /// Until the page has moved on. `title` is only for people. `tab` means that the next page came in a new tab.
    Wait {
        title: String,
        #[serde(default)]
        tab: bool,
    },
    /// `name` is what the file shall be called, or empty for its own name. `page` means that the page itself is the file.
    Download {
        file: String,
        name: String,
        #[serde(default)]
        page: bool,
    },
    /// The owner fills in a login from the vault.
    Fill {},
    Person { why: Why, note: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Every {
    Day,
    Week,
    Month,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Schedule {
    pub every: Every,
    /// Day of the week from Sunday, 0 to 6, or of the month, 1 to 31. A shorter month ends earlier.
    pub on: u8,
    /// `09:00`, as the clock on the wall shows it.
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Recording {
    pub id: String,
    pub rev: u64,
    /// Milliseconds since the Unix epoch.
    pub created: i64,
    pub updated: i64,
    pub name: String,
    /// Origins. Nowhere else may it run.
    pub sites: Vec<String>,
    pub steps: Vec<Step>,
    /// A folder inside the browser's download folder, or empty.
    pub folder: String,
    pub schedule: Option<Schedule>,
    /// Turns of the schedule up to this moment have been dealt with.
    pub last: i64,
}

/// A new recording, or with `id` and `rev` all of a changed one.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    pub id: Option<String>,
    pub rev: Option<u64>,
    pub name: String,
    pub sites: Vec<String>,
    pub steps: Vec<Step>,
    pub folder: String,
    pub schedule: Option<Schedule>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ended {
    Running,
    Done,
    /// A step did not fit.
    Failed,
    /// By the owner.
    Stopped,
    /// The owner said no to a step.
    Refused,
    /// The browser was closed in the middle.
    Broken,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Run {
    pub id: String,
    pub recording: String,
    pub started: i64,
    pub ended: Option<i64>,
    /// The turn of the schedule that it stands for. `None` was started by hand.
    pub turn: Option<i64>,
    pub result: Ended,
    /// The step at which it ended, and a short code that tells why.
    pub step: u32,
    pub reason: Option<String>,
    /// More about the reason, such as the name of the control that was not found.
    pub detail: String,
    /// Names of the files that came.
    pub files: Vec<String>,
    /// A drawing of the page as a data address.
    pub shot: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Row {
    Recording(Recording),
    Run(Run),
}

fn short(text: &str, most: usize) -> bool {
    text.chars().count() <= most
}

/// Scheme, host and port, as the browser writes them.
fn origin(text: &str) -> Result<String> {
    Ok(web_url(text)?.origin().ascii_serialization())
}

/// A way inside the download folder that cannot lead out of it.
fn is_folder(text: &str) -> bool {
    text.is_empty() || (short(text, MAX_NAME) && text.split('/').all(is_file_name))
}

fn is_file_name(text: &str) -> bool {
    !text.trim().is_empty() && !text.starts_with('.') && !text.chars().any(|c| c.is_control() || r#"/\:*?"<>|"#.contains(c))
}

impl Target {
    fn check(&self) -> Result<()> {
        let signs = self.signs.len() <= MAX_SIGNS && self.signs.iter().all(|(k, v)| short(k, 40) && short(v, MAX_SIGN));
        if !signs || self.kind.is_empty() || ![&self.kind, &self.name, &self.near, &self.path].into_iter().all(|s| short(s, MAX_SIGN)) || self.at >= self.of {
            return Err(Error::Invalid("not a control"));
        }
        if let Some(frame) = &self.frame {
            origin(frame)?;
        }
        Ok(())
    }
}

impl Step {
    fn check(&self, sites: &[String]) -> Result<()> {
        match self {
            Step::Open { url } => {
                if url.len() > MAX_URL || !sites.contains(&origin(url)?) {
                    return Err(Error::Invalid("the address is on another site"));
                }
                Ok(())
            }
            Step::Click { target, .. } | Step::Check { target, .. } | Step::Enter { target, .. } => target.check(),
            Step::Type { target, text, .. } | Step::Choose { target, text } => {
                if !short(text, MAX_TEXT) {
                    return Err(Error::Invalid("the text is too long"));
                }
                target.check()
            }
            Step::Wait { title, .. } => if short(title, MAX_SIGN) { Ok(()) } else { Err(Error::Invalid("the title is too long")) },
            Step::Download { file, name, .. } => {
                // Dates are filled in only later, so braces and bars are fine here. The extension cleans the finished name.
                if !short(file, MAX_SIGN) || !short(name, MAX_NAME) || name.contains(['/', '\\']) || name.starts_with('.') {
                    return Err(Error::Invalid("not a file name"));
                }
                Ok(())
            }
            Step::Fill {} => Ok(()),
            Step::Person { note, .. } => if short(note, MAX_SIGN) { Ok(()) } else { Err(Error::Invalid("the note is too long")) },
        }
    }
}

impl Schedule {
    fn check(&self) -> Result<()> {
        let day = match self.every {
            Every::Day => self.on == 0,
            Every::Week => self.on <= 6,
            Every::Month => (1..=31).contains(&self.on),
        };
        let time = self.at.split_once(':').is_some_and(|(h, m)| {
            let number = |text: &str, most: u8| text.len() == 2 && text.bytes().all(|b| b.is_ascii_digit()) && text.parse::<u8>().is_ok_and(|n| n <= most);
            number(h, 23) && number(m, 59)
        });
        if day && time { Ok(()) } else { Err(Error::Invalid("not a schedule")) }
    }
}

impl Save {
    fn check(&mut self) -> Result<()> {
        self.name = self.name.trim().to_owned();
        self.folder = self.folder.trim().trim_matches('/').to_owned();
        if self.name.is_empty() || !short(&self.name, MAX_NAME) {
            return Err(Error::Invalid("the recording has no name"));
        }
        // Dates may be a part of the folder too, so it is looked at without them.
        let folder: String = self.folder.chars().filter(|c| !"{}|:".contains(*c)).collect();
        if !is_folder(&folder) {
            return Err(Error::Invalid("not a folder"));
        }
        if self.sites.is_empty() || self.sites.len() > MAX_SITES {
            return Err(Error::Invalid("a recording needs its sites"));
        }
        for site in &mut self.sites {
            *site = origin(site)?;
        }
        self.sites.sort();
        self.sites.dedup();
        if self.steps.is_empty() || self.steps.len() > MAX_STEPS {
            return Err(Error::Invalid("too many steps or none"));
        }
        // A run opens a tab of its own, which is nowhere yet.
        if !matches!(self.steps[0], Step::Open { .. }) {
            return Err(Error::Invalid("the first step has to open a page"));
        }
        self.steps.iter().try_for_each(|s| s.check(&self.sites))?;
        self.schedule.as_ref().map_or(Ok(()), Schedule::check)
    }
}

impl Run {
    fn check(&self) -> Result<()> {
        let shot = self.shot.as_ref().is_none_or(|s| s.len() <= MAX_SHOT && (s.starts_with("data:image/webp;base64,") || s.starts_with("data:image/png;base64,") || s.starts_with("data:image/jpeg;base64,")));
        let texts = short(&self.detail, 1_000) && self.reason.as_ref().is_none_or(|r| short(r, 40)) && self.files.len() <= MAX_STEPS && self.files.iter().all(|f| short(f, MAX_SIGN));
        let id = self.id.len() == 32 && self.id.bytes().all(|b| b.is_ascii_hexdigit());
        if shot && texts && id { Ok(()) } else { Err(Error::Invalid("not a run")) }
    }
}

/// Ties a sealed row to its table and its place.
fn place(id: &str) -> String {
    format!("replay:{id}")
}

fn put(s: &Store, id: &str, row: &Row) -> Result<()> {
    let plain = Zeroizing::new(serde_json::to_vec(row)?);
    let blob = s.seal(place(id).as_bytes(), &plain)?;
    s.db().execute("INSERT INTO replays (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![id, blob])?;
    Ok(())
}

fn get(s: &Store, id: &str) -> Result<Row> {
    let blob: Option<Vec<u8>> = s.db().query_row("SELECT sealed FROM replays WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    serde_json::from_slice(&s.unseal_part(place(id).as_bytes(), &blob.ok_or(Error::NotFound)?)?).map_err(|_| Error::NotFound)
}

fn recording(s: &Store, id: &str) -> Result<Recording> {
    match get(s, id)? {
        Row::Recording(r) => Ok(r),
        Row::Run(_) => Err(Error::NotFound),
    }
}

fn drop_row(s: &Store, id: &str) -> Result<()> {
    s.db().execute("DELETE FROM replays WHERE id = ?1", [id])?;
    Ok(())
}

/// The latest recording first, and so the runs. What a newer fnq has put there and this one does not know is left out.
fn all(s: &Store) -> Result<(Vec<Recording>, Vec<Run>)> {
    let mut query = s.db().prepare_cached("SELECT id, sealed FROM replays")?;
    let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
    let (mut recordings, mut runs) = (Vec::new(), Vec::new());
    for row in rows {
        let (id, blob) = row?;
        match serde_json::from_slice(&s.unseal_part(place(&id).as_bytes(), &blob)?) {
            Ok(Row::Recording(r)) => recordings.push(r),
            Ok(Row::Run(r)) => runs.push(r),
            Err(_) => {}
        }
    }
    recordings.sort_by(|a, b| (b.created, &a.id).cmp(&(a.created, &b.id)));
    runs.sort_by(|a, b| (b.started, &a.id).cmp(&(a.started, &b.id)));
    Ok((recordings, runs))
}

/// Every recording with its last runs. Of a picture only is told that there is one.
pub(crate) fn list(store: &Store, offset: usize) -> Result<Value> {
    let (recordings, runs) = all(store)?;
    let whole: Vec<Value> = recordings
        .iter()
        .map(|r| {
            let mut out = json!(r);
            out["runs"] = runs.iter().filter(|run| run.recording == r.id).map(|run| {
                let mut one = json!(run);
                one["shot"] = json!(run.shot.is_some());
                one
            }).collect();
            out
        })
        .collect();
    page("recordings", &whole, offset)
}

pub(crate) fn save(store: &Store, mut new: Save, now: i64) -> Result<Value> {
    new.check()?;
    store.write(|s| {
        let old = match &new.id {
            None => None,
            Some(id) => {
                let old = recording(s, id)?;
                if Some(old.rev) != new.rev {
                    return Err(Error::Conflict);
                }
                Some(old)
            }
        };
        if old.is_none() && all(s)?.0.len() >= MAX_RECORDINGS {
            return Err(Error::Invalid("too many recordings"));
        }
        let (id, rev, created, last) = match old {
            None => (new_id()?, 1, now, now),
            // A schedule counts from the moment when it was made, or it would have missed all of the past.
            Some(o) => (o.id, o.rev + 1, o.created, if o.schedule == new.schedule { o.last } else { now }),
        };
        let Save { name, sites, steps, folder, schedule, .. } = new;
        let done = Recording { id, rev, created, updated: now, name, sites, steps, folder, schedule, last };
        let out = json!(done);
        put(s, &done.id.clone(), &Row::Recording(done))?;
        Ok(out)
    })
}

/// Its runs go with it.
pub(crate) fn remove(store: &Store, id: &str) -> Result<Value> {
    store.write(|s| {
        recording(s, id)?;
        for run in all(s)?.1.iter().filter(|r| r.recording == id) {
            drop_row(s, &run.id)?;
        }
        drop_row(s, id)?;
        Ok(Value::Null)
    })
}

/// Written down before a run on schedule begins, so that no turn comes twice.
pub(crate) fn turned(store: &Store, id: &str, last: i64) -> Result<Value> {
    store.write(|s| {
        let mut r = recording(s, id)?;
        r.last = r.last.max(last);
        put(s, id, &Row::Recording(r))?;
        Ok(Value::Null)
    })
}

/// Keeps a run when it begins and again when it ends. Old ones make room, and only the last picture stays.
pub(crate) fn run(store: &Store, run: Run) -> Result<Value> {
    run.check()?;
    store.write(|s| {
        recording(s, &run.recording)?;
        match get(s, &run.id) {
            Ok(Row::Run(old)) if old.recording == run.recording => {}
            Err(Error::NotFound) => {}
            Ok(_) => return Err(Error::Conflict),
            Err(e) => return Err(e),
        }
        let pictured = run.shot.is_some();
        let (of, new) = (run.recording.clone(), run.id.clone());
        put(s, &new, &Row::Run(run))?;
        for (n, mut old) in all(s)?.1.into_iter().filter(|r| r.recording == of).enumerate() {
            if n >= MAX_RUNS && old.id != new {
                drop_row(s, &old.id)?;
            } else if pictured && old.shot.is_some() && old.id != new {
                old.shot = None;
                put(s, &old.id.clone(), &Row::Run(old))?;
            }
        }
        Ok(Value::Null)
    })
}

pub(crate) fn shot(store: &Store, id: &str) -> Result<Value> {
    match get(store, id)? {
        Row::Run(Run { shot: Some(shot), .. }) => Ok(json!({ "shot": shot })),
        _ => Err(Error::NotFound),
    }
}

/// Runs that the browser did not live to finish. `but` is the one that goes on right now.
pub(crate) fn broken(store: &Store, but: Option<&str>, now: i64) -> Result<Value> {
    store.write(|s| {
        for mut run in all(s)?.1 {
            if run.result == Ended::Running && Some(run.id.as_str()) != but {
                (run.result, run.ended) = (Ended::Broken, Some(now));
                put(s, &run.id.clone(), &Row::Run(run))?;
            }
        }
        Ok(Value::Null)
    })
}
