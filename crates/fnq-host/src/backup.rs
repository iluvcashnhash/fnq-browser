//! Makes backups, carries them to the places the owner has chosen, and brings them back.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fnq_core::api::{Desktop, Pick};
use fnq_core::backup::{self, Every, Goal, Head, Keep, Made, Opened, Order, Settings};
use fnq_core::store::Store;
use fnq_core::vault::{Vault, has_code, new_recovery, recovery_public};
use fnq_core::Error;
use serde::Deserialize;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::desktop::System;
#[cfg(target_os = "macos")]
use crate::drive::Drive;
use crate::drive::{Login, read_client, sign_in, sign_out};
#[cfg(target_os = "macos")]
use crate::places::Icloud;
use crate::places::{Folder, Place, fail, home, trouble};
#[cfg(target_os = "macos")]
use crate::system::in_icloud;
use crate::system::{is_cloud, same_disk};
use crate::{Failure, Output, data_dir, key, notice, open_store, reply, restore, storage};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
/// A part that nothing names may belong to a backup of another Mac that is just being written.
const YOUNG: i64 = 2 * DAY;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Where {
    Folder,
    Icloud,
    Drive,
}

impl Where {
    /// The places that this computer can reach.
    const ALL: &[Where] = if cfg!(target_os = "macos") { &[Where::Folder, Where::Icloud, Where::Drive] } else { &[Where::Folder] };

    fn name(self) -> &'static str {
        match self {
            Where::Folder => "folder",
            Where::Icloud => "icloud",
            Where::Drive => "drive",
        }
    }
    fn of(self, all: &mut Settings) -> &mut Goal {
        match self {
            Where::Folder => &mut all.folder,
            Where::Icloud => &mut all.icloud,
            Where::Drive => &mut all.drive,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum BackupRequest {
    BackupState {},
    /// A new code for somebody who has no vault. Nothing is saved until it is typed back.
    BackupPrepare {},
    /// Turns backups on, or gives them the new code of the vault.
    BackupCode { code: Zeroizing<String> },
    BackupSet {
        on: Option<bool>,
        every: Option<Every>,
        keep: Option<Keep>,
        vault_near: Option<bool>,
        vault_cloud: Option<bool>,
        /// One place, and whether it is used.
        place: Option<Where>,
        used: Option<bool>,
    },
    /// Shows the system picker for the folder.
    BackupPick {},
    /// `settings` is what the browser keeps for fnq. Without `now` only what is due is made.
    BackupRun { settings: Value, now: bool },
    BackupDriveClient {},
    /// Answers the address of Google's page. `done` is shown there at the end.
    BackupDriveSignin { done: String },
    BackupDriveSignout {},
    /// What lies in a place. `pick` asks for another folder.
    BackupList { place: Where, pick: bool },
    BackupOpen { place: Where, name: String, code: Zeroizing<String> },
    /// Fetches all parts of the opened backup. The swap comes when this program starts the next time.
    BackupRestore {},
}

impl BackupRequest {
    /// Whether it is about a place that this computer can reach.
    fn is_here(&self) -> bool {
        let place = match self {
            Self::BackupDriveClient {} | Self::BackupDriveSignin { .. } | Self::BackupDriveSignout {} => Some(Where::Drive),
            Self::BackupSet { place, .. } => *place,
            Self::BackupList { place, .. } | Self::BackupOpen { place, .. } => Some(*place),
            _ => None,
        };
        place.is_none_or(|p| Where::ALL.contains(&p))
    }
}

#[derive(Clone, Copy)]
struct Work {
    place: Where,
    back: bool,
    done: usize,
    all: usize,
}

struct State {
    out: Output,
    work: Mutex<Option<Work>>,
    /// A code that was shown and not typed back yet.
    code: Mutex<Option<Zeroizing<String>>>,
    /// Kept here as well, because on a Mac without its key the store does not open.
    login: Mutex<Option<Login>>,
    /// The folder to restore from.
    looked: Mutex<Option<PathBuf>>,
    opened: Mutex<Option<(Opened, Where)>>,
    signins: AtomicU64,
}

pub struct Service(Arc<State>);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Service {
    pub fn new(out: Output) -> Self {
        Service(Arc::new(State { out, work: Mutex::default(), code: Mutex::default(), login: Mutex::default(), looked: Mutex::default(), opened: Mutex::default(), signins: AtomicU64::new(0) }))
    }

    pub fn handle(&self, id: u64, request: Value) {
        let state = Arc::clone(&self.0);
        std::thread::spawn(move || {
            // The parser's own message may quote the code, so it is not passed on.
            let result = serde_json::from_value(request).map_err(|_| fail("invalid", "bad backup request")).and_then(|r| state.run(r));
            let _ = reply(&state.out, id, result);
        });
    }
}

impl State {
    fn tell(&self) {
        let _ = notice(&self.out, &json!({ "event": "backup" }));
    }

    fn run(self: &Arc<Self>, request: BackupRequest) -> Result<Value, Failure> {
        let dir = data_dir().map_err(storage)?;
        if !request.is_here() {
            return Err(Error::NotHere.into());
        }
        match request {
            BackupRequest::BackupState {} => return self.state(&dir),
            BackupRequest::BackupPrepare {} => {
                let (code, _) = new_recovery()?;
                let shown = json!({ "code": &*code });
                *lock(&self.code) = Some(code);
                return Ok(shown);
            }
            BackupRequest::BackupCode { code } => self.take_code(&dir, &code)?,
            BackupRequest::BackupSet { on, every, keep, vault_near, vault_cloud, place, used } => {
                if keep.is_some_and(|k| k.days > 366 || k.weeks > 520 || k.months > 1200) {
                    return Err(fail("invalid", "too many backups"));
                }
                Settings::change(&open_store()?, |all| {
                    // Turning on needs a code first.
                    let was = all.on;
                    all.on = on.unwrap_or(was) && !all.public.is_empty();
                    if all.on && !was {
                        all.since = System.now_ms();
                    }
                    all.every = every.unwrap_or(all.every);
                    all.keep = keep.unwrap_or(all.keep);
                    all.vault_near = vault_near.unwrap_or(all.vault_near);
                    all.vault_cloud = vault_cloud.unwrap_or(all.vault_cloud);
                    if let (Some(place), Some(used)) = (place, used) {
                        let goal = place.of(all);
                        goal.on = used;
                        goal.error = None;
                        goal.failing = 0;
                    }
                    Ok(())
                })?;
            }
            BackupRequest::BackupPick {} => {
                let Some(path) = System.pick(Pick::AnyFolder)? else { return Ok(json!({ "cancelled": true })) };
                check_folder(&path, &dir)?;
                Settings::change(&open_store()?, |all| {
                    all.folder = Goal { on: true, path: Some(path), ..Goal::default() };
                    Ok(())
                })?;
            }
            BackupRequest::BackupRun { settings, now } => return self.begin(settings, now),
            BackupRequest::BackupDriveClient {} => {
                let Some(path) = System.pick(Pick::File)? else { return Ok(json!({ "cancelled": true })) };
                self.keep_login(Some(read_client(&path)?))?;
            }
            BackupRequest::BackupDriveSignin { done } => {
                let signin = sign_in(self.login().ok_or_else(|| fail("backup_client", "no key yet"))?)?;
                let (url, state) = (signin.url.clone(), Arc::clone(self));
                // A newer try ends the older one.
                let mine = self.signins.fetch_add(1, Ordering::Relaxed) + 1;
                std::thread::spawn(move || {
                    let over = || state.signins.load(Ordering::Relaxed) != mine;
                    let result = signin.wait(&done, &over).and_then(|login| {
                        state.keep_login(Some(login))?;
                        if let Ok(store) = open_store() {
                            Settings::change(&store, |all| {
                                all.drive.on = true;
                                all.drive.error = None;
                                all.drive.failing = 0;
                                Ok(())
                            })?;
                        }
                        Ok(())
                    });
                    if !over() {
                        let _ = notice(&state.out, &json!({ "event": "backup", "signin": result.as_ref().map_or_else(|e| e.code, |()| "ok") }));
                    }
                });
                return Ok(json!({ "url": url }));
            }
            BackupRequest::BackupDriveSignout {} => {
                if let Some(login) = self.login() {
                    sign_out(&login);
                    self.keep_login(Some(Login { refresh: None, account: None, ..login }))?;
                }
                if let Ok(store) = open_store() {
                    Settings::change(&store, |all| {
                        all.drive = Goal::default();
                        Ok(())
                    })?;
                }
            }
            BackupRequest::BackupList { place, pick } => return self.list(place, pick),
            BackupRequest::BackupOpen { place, name, code } => return self.open(&dir, place, &name, &code),
            BackupRequest::BackupRestore {} => return self.restore(&dir),
        }
        self.tell();
        self.state(&dir)
    }

    /* ---------- settings ---------- */

    fn state(&self, dir: &Path) -> Result<Value, Failure> {
        let work = lock(&self.work).map(|w| json!({ "place": w.place.name(), "back": w.back, "done": w.done, "all": w.all }));
        let waiting = restore::is_waiting(dir);
        // Without its key the data does not open. Restoring has to work just then.
        let store = match open_store() {
            Ok(store) => store,
            Err(e) if matches!(e.code, "key_missing" | "decrypt") => {
                return Ok(json!({ "closed": true, "work": work, "waiting": waiting, "has_vault": false, "client": self.login().is_some(), "account": self.login().and_then(|l| l.account) }));
            }
            Err(e) => return Err(e),
        };
        let all = Settings::load(&store)?;
        let login = self.login();
        let vault = dir.join("vault.fnq");
        let home = home()?;
        let goal = |g: &Goal| json!({ "on": g.on, "last": g.last, "tried": g.tried, "error": g.error, "failing": g.failing });
        let mut folder = goal(&all.folder);
        if let Some(path) = &all.folder.path {
            folder["path"] = json!(path);
            folder["same_disk"] = json!(same_disk(path, dir));
            folder["cloud"] = json!(is_cloud(path, &home));
        }
        let mut drive = goal(&all.drive);
        drive["client"] = json!(login.is_some());
        drive["signed"] = json!(login.as_ref().is_some_and(|l| l.refresh.is_some()));
        drive["account"] = json!(login.and_then(|l| l.account));
        Ok(json!({
            "on": all.on, "since": all.since, "every": all.every, "keep": all.keep, "vault_near": all.vault_near, "vault_cloud": all.vault_cloud,
            "has_vault": vault.exists(), "code_changed": code_changed(&vault, &all)?, "has_code": !all.public.is_empty(),
            "folder": folder, "icloud": goal(&all.icloud), "drive": drive, "work": work, "waiting": waiting,
        }))
    }

    fn take_code(&self, dir: &Path, code: &str) -> Result<(), Failure> {
        let public = recovery_public(code)?;
        let file = dir.join("vault.fnq");
        if file.exists() {
            // Really opens it, so that nobody finds out later that the code on paper is an old one.
            drop(Vault::unlock_with_code(&file, code)?);
        } else {
            let shown = lock(&self.code);
            let shown = shown.as_ref().ok_or(Error::NotFound)?;
            if recovery_public(shown)? != public {
                return Err(Error::WrongCode.into());
            }
        }
        Settings::change(&open_store()?, |all| {
            if !all.on {
                all.since = System.now_ms();
            }
            all.on = true;
            all.public = public;
            for &place in Where::ALL {
                place.of(all).error = None;
                place.of(all).failing = 0;
            }
            Ok(())
        })?;
        *lock(&self.code) = None;
        Ok(())
    }

    fn login(&self) -> Option<Login> {
        let mut kept = lock(&self.login);
        if kept.is_none() {
            *kept = open_store().ok().and_then(|s| backup::login(&s).ok().flatten()).and_then(|v| serde_json::from_value(v).ok());
        }
        kept.clone()
    }

    fn keep_login(&self, login: Option<Login>) -> Result<(), Failure> {
        let value = login.as_ref().map(|l| json!(l));
        *lock(&self.login) = login;
        match open_store() {
            Ok(store) => Ok(backup::keep_login(&store, value.as_ref())?),
            Err(e) if matches!(e.code, "key_missing" | "decrypt") => Ok(()),
            Err(e) => Err(e),
        }
    }

    fn place(&self, place: Where, folder: Option<&Path>) -> Result<Box<dyn Place>, Failure> {
        Ok(match place {
            Where::Folder => Box::new(Folder::new(folder.ok_or_else(|| fail("backup_missing", "no folder was chosen"))?)),
            #[cfg(not(target_os = "macos"))]
            Where::Icloud | Where::Drive => return Err(Error::NotHere.into()),
            #[cfg(target_os = "macos")]
            Where::Icloud => Box::new(Icloud::new()?),
            #[cfg(target_os = "macos")]
            Where::Drive => Box::new(Drive::new(self.login().filter(|l| l.refresh.is_some()).ok_or_else(|| fail("backup_signin", "not signed in"))?)),
        })
    }

    /* ---------- making backups ---------- */

    /// One thing at a time, in all browsers together. The lock ends with its file.
    fn take_turn(&self, place: Where, back: bool) -> Result<Turn<'_>, Failure> {
        let busy = || fail("backup_busy", "a backup is being made or restored");
        let mut work = lock(&self.work);
        if work.is_some() {
            return Err(busy());
        }
        let file = File::create(data_dir().map_err(storage)?.join("backup.lock")).map_err(storage)?;
        file.try_lock().map_err(|_| busy())?;
        *work = Some(Work { place, back, done: 0, all: 0 });
        Ok(Turn { state: self, _file: file })
    }

    fn step(&self, change: impl FnOnce(&mut Work)) {
        if let Some(work) = &mut *lock(&self.work) {
            change(work);
        }
        self.tell();
    }

    fn begin(self: &Arc<Self>, settings: Value, now: bool) -> Result<Value, Failure> {
        let mut all = Settings::load(&open_store()?)?;
        let (on, every, time) = (all.on, all.every, System.now_ms());
        let places: Vec<Where> = Where::ALL.iter().copied().filter(|p| on && is_due(p.of(&mut all), every, now, time)).collect();
        let Some(&first) = places.first() else {
            return if now { Err(fail("backup_nowhere", "no place was chosen")) } else { Ok(json!({ "begun": false })) };
        };
        // Taken here, so that a second click hears that it goes on already.
        let state = Arc::clone(self);
        drop(state.take_turn(first, false)?);
        std::thread::spawn(move || {
            if let Ok(turn) = state.take_turn(first, false) {
                for place in places {
                    state.step(|w| *w = Work { place, back: false, done: 0, all: 0 });
                    let result = state.make(place, &settings);
                    if let Err(e) = &result {
                        eprintln!("fnq-host: backup to {}: {} {}", place.name(), e.code, e.message);
                    }
                    let _ = open_store().and_then(|store| {
                        Ok(Settings::change(&store, |all| {
                            let goal = place.of(all);
                            goal.tried = System.now_ms();
                            goal.error = result.err().map(|e| e.code.to_owned());
                            if goal.error.is_none() {
                                goal.last = goal.tried;
                                goal.failing = 0;
                            } else if goal.failing == 0 {
                                goal.failing = goal.tried;
                            }
                            Ok(())
                        })?)
                    });
                }
                drop(turn);
                state.tell();
            }
        });
        Ok(json!({ "begun": true }))
    }

    fn make(&self, place: Where, settings: &Value) -> Result<(), Failure> {
        let dir = data_dir().map_err(storage)?;
        let store = open_store()?;
        let all = Settings::load(&store)?;
        let vault = dir.join("vault.fnq");
        if code_changed(&vault, &all)? {
            return Err(fail("backup_code", "the vault has another code now"));
        }
        let cloud = match (&all.folder.path, place) {
            (Some(path), Where::Folder) => {
                check_folder(path, &dir)?;
                is_cloud(path, &home()?)
            }
            _ => true,
        };
        let there = self.place(place, all.folder.path.as_deref())?;
        // Asked first: a disk that is not there costs nothing.
        let found: HashMap<String, Option<u64>> = there.list()?.into_iter().map(|t| (t.name, t.size)).collect();
        let work = Room::new(&dir)?;
        let order = Order {
            public: &all.public,
            source: &all.source,
            key: &key::load(&dir, &dir.join("data.fnq"))?,
            vault: Some(vault.as_path()).filter(|v| v.exists() && if cloud { all.vault_cloud } else { all.vault_near }),
            settings,
            now: System.now_ms(),
        };
        let mut made = make(&store, &work.0, &order)?;
        // A file that is deleted at this very moment is not in a newer snapshot.
        let mut tries = 0;
        while !hold(&store, &made.head, &found, &work.0)? {
            tries += 1;
            if tries == 4 {
                return Err(fail("backup_failed", "files keep changing"));
            }
            made = make(&store, &work.0, &Order { now: System.now_ms(), ..order })?;
        }
        let new: Vec<_> = made.head.parts.iter().filter(|p| !is_there(&found, &p.name, p.size)).collect();
        self.step(|w| w.all = new.len() + 1);
        for part in new {
            let file = work.0.join(&part.name);
            there.put(&part.name, &file)?;
            fs::remove_file(file).map_err(trouble)?;
            self.step(|w| w.done += 1);
        }
        // Comes last: a backup is there only once everything it names is there.
        there.put(&made.name, &made.file)?;
        self.step(|w| w.done += 1);
        // What is old goes only after what is new has arrived. A place that does not want to delete is no reason to worry.
        if let Err(e) = tidy(&*there, &all, &made.head) {
            eprintln!("fnq-host: old backups stay: {} {}", e.code, e.message);
        }
        Ok(())
    }

    /* ---------- bringing them back ---------- */

    fn list(&self, place: Where, pick: bool) -> Result<Value, Failure> {
        let settings = open_store().ok().and_then(|s| Settings::load(&s).ok()).unwrap_or_default();
        if place == Where::Folder && pick {
            let Some(path) = System.pick(Pick::AnyFolder)? else { return Ok(json!({ "cancelled": true })) };
            *lock(&self.looked) = Some(path);
        }
        let folder = self.folder(&settings);
        if place == Where::Folder && folder.is_none() {
            return Ok(json!({ "copies": [], "path": null }));
        }
        let mut copies: Vec<(i64, Value)> = self
            .place(place, folder.as_deref())?
            .list()?
            .into_iter()
            .filter_map(|t| {
                let (made, source) = backup::when(&t.name)?;
                Some((made, json!({ "name": t.name, "made": made, "mine": source == settings.source })))
            })
            .collect();
        copies.sort_by_key(|c| std::cmp::Reverse(c.0));
        Ok(json!({ "copies": copies.into_iter().map(|c| c.1).collect::<Vec<_>>(), "path": folder.filter(|_| place == Where::Folder) }))
    }

    fn folder(&self, settings: &Settings) -> Option<PathBuf> {
        lock(&self.looked).clone().or_else(|| settings.folder.path.clone())
    }

    fn open(&self, dir: &Path, place: Where, name: &str, code: &str) -> Result<Value, Failure> {
        backup::when(name).ok_or_else(|| fail("invalid", "not a backup"))?;
        // Before anything is fetched, a slip in the code is told.
        recovery_public(code)?;
        let _turn = self.take_turn(place, true)?;
        *lock(&self.opened) = None;
        let settings = open_store().ok().and_then(|s| Settings::load(&s).ok()).unwrap_or_default();
        let there = self.place(place, self.folder(&settings).as_deref())?;
        let work = Room::new(dir)?;
        let file = work.0.join("snapshot");
        there.get(name, &file)?;
        let opened = backup::open(&file, code, &restore::room(dir)?).map_err(|e| match e {
            Error::Decrypt | Error::NotFound => fail("backup_broken", e),
            e => e.into(),
        })?;
        let bytes: u64 = opened.head.parts.iter().map(|p| p.size).sum();
        let answer = json!({ "made": opened.head.made, "summary": opened.summary, "bytes": bytes });
        *lock(&self.opened) = Some((opened, place));
        Ok(answer)
    }

    fn restore(&self, dir: &Path) -> Result<Value, Failure> {
        let (opened, place) = lock(&self.opened).take().ok_or_else(|| fail("not_found", "no backup is open"))?;
        let _turn = self.take_turn(place, true)?;
        let settings = open_store().ok().and_then(|s| Settings::load(&s).ok()).unwrap_or_default();
        let there = self.place(place, self.folder(&settings).as_deref())?;
        let work = Room::new(dir)?;
        self.step(|w| w.all = opened.head.parts.len());
        for part in &opened.head.parts {
            let file = work.0.join(&part.name);
            there.get(&part.name, &file).map_err(|e| if e.code == "backup_missing" { fail("backup_incomplete", e.message) } else { e })?;
            backup::put_part(&opened, part, &file).map_err(|e| match e {
                Error::Decrypt => fail("backup_broken", e),
                e => e.into(),
            })?;
            self.step(|w| w.done += 1);
        }
        let kept = opened.settings.clone();
        // A backup never has a sign-in inside. The one of this Mac goes on.
        if let Some(login) = self.login() {
            backup::keep_login(&opened.store, Some(&json!(login)))?;
        }
        restore::prepare(dir, &key::keys(dir), opened)?;
        Ok(json!({ "settings": kept }))
    }
}

/// Every backup gets a number of its own first. With it a phone that begins with this backup can prove that later.
fn make(store: &Store, work: &Path, order: &Order) -> Result<Made, Failure> {
    if let Err(e) = fnq_meet::before_backup(store) {
        eprintln!("fnq-host: a phone will not know this backup: {}", e.code());
    }
    Ok(backup::make(store, work, order)?)
}

/// Whether the vault opens with another code than the backups by now.
fn code_changed(file: &Path, all: &Settings) -> Result<bool, Failure> {
    if all.public.is_empty() {
        return Ok(false);
    }
    match has_code(file, &all.public) {
        Ok(same) => Ok(!same),
        Err(Error::NotFound) => Ok(false),
        Err(e) => Err(e.into()),
    }
}

fn check_folder(path: &Path, dir: &Path) -> Result<(), Failure> {
    #[cfg(target_os = "macos")]
    if in_icloud(path, &home()?) {
        // It has a switch of its own, and a permission that lasts.
        return Err(fail("backup_use_icloud", "the folder is in iCloud Drive"));
    }
    if let (Ok(path), Ok(dir)) = (path.canonicalize(), dir.canonicalize())
        && path.starts_with(dir)
    {
        return Err(fail("backup_inside", "the folder is inside fnq's own data"));
    }
    Ok(())
}

/// Whether it is time. A failed try is repeated with the next look, and what has arrived already stays there.
fn is_due(goal: &Goal, every: Every, now: bool, time: i64) -> bool {
    let wait = match every {
        _ if now => 0,
        // A little less than the full span, or the hour would move on every day.
        Every::Day => 20 * HOUR,
        Every::Week => 7 * DAY - 4 * HOUR,
        Every::Hand => return false,
    };
    // A clock that was set back must not stop the backups for long.
    goal.on && (now || !(0..wait).contains(&(time - goal.last)))
}

fn is_there(found: &HashMap<String, Option<u64>>, name: &str, size: u64) -> bool {
    // iCloud does not always know the size of a file that it has taken off this Mac.
    found.get(name).is_some_and(|there| there.is_none_or(|s| s == size))
}

/// Links the files and writes out the books that have to go, so that deleting one meanwhile changes nothing. False if one is gone already.
fn hold(store: &Store, head: &Head, found: &HashMap<String, Option<u64>>, work: &Path) -> Result<bool, Failure> {
    for part in head.parts.iter().filter(|p| !is_there(found, &p.name, p.size)) {
        let to = work.join(&part.name);
        let Some(from) = backup::part_file(store, &part.name)? else {
            backup::write_book(store, &part.name, &to)?;
            if fs::metadata(&to).map_err(trouble)?.len() != part.size {
                return Ok(false);
            }
            continue;
        };
        match fs::hard_link(from, to) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(trouble(e)),
            _ => {}
        }
    }
    Ok(true)
}

/// Removes this fnq's old backups by the owner's rule, and then parts that no backup of anybody names.
fn tidy(place: &dyn Place, all: &Settings, last: &Head) -> Result<(), Failure> {
    let things = place.list()?;
    let mine: Vec<(&str, i64)> = things.iter().filter_map(|t| backup::when(&t.name).filter(|w| w.1 == all.source).map(|w| (t.name.as_str(), w.0))).collect();
    let stays = backup::keep(&mine.iter().map(|m| m.1).collect::<Vec<_>>(), all.keep);
    let gone: HashSet<&str> = mine.iter().zip(stays).filter(|(_, stays)| !stays).map(|(m, _)| m.0).collect();
    for name in &gone {
        place.remove(name)?;
    }
    let mut named: HashSet<String> = last.parts.iter().map(|p| p.name.clone()).collect();
    let old = |name: &str, written: i64| backup::is_part(name) && System.now_ms() - written > YOUNG;
    if !things.iter().any(|t| old(&t.name, t.written) && !named.contains(&t.name)) {
        return Ok(());
    }
    for name in things.iter().map(|t| t.name.as_str()).filter(|n| backup::when(n).is_some() && !gone.contains(n)) {
        // One that cannot be read may need anything, so then all parts stay.
        named.extend(head_of(place, name)?.parts.into_iter().map(|p| p.name));
    }
    for thing in things.iter().filter(|t| old(&t.name, t.written) && !named.contains(&t.name)) {
        place.remove(&thing.name)?;
    }
    Ok(())
}

fn head_of(place: &dyn Place, name: &str) -> Result<Head, Failure> {
    const START: usize = 64 * 1024;
    let mut bytes = place.read(name, 0, START)?;
    let size = backup::head_size(&bytes)?;
    if size > bytes.len() {
        bytes.extend(place.read(name, bytes.len() as u64, size - bytes.len())?);
    }
    Ok(backup::head(&bytes)?)
}

/// The turn ends when this is dropped, also after an error.
struct Turn<'a> {
    state: &'a State,
    _file: File,
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        *lock(&self.state.work) = None;
    }
}

/// A folder for what is being made. It goes away with this value, or with the next one after a crash.
struct Room(PathBuf);

impl Room {
    fn new(dir: &Path) -> Result<Self, Failure> {
        let room = dir.join("backup-work");
        match fs::remove_dir_all(&room) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(trouble(e)),
            _ => {}
        }
        crate::install::private_dir(&room).map_err(trouble)?;
        Ok(Room(room))
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::places::FOLDER;

    #[test]
    fn it_is_time_once_a_day_or_a_week() {
        let goal = |last| Goal { on: true, last, ..Goal::default() };
        let t = 1_000 * DAY;
        assert!(is_due(&goal(0), Every::Day, false, t));
        assert!(!is_due(&goal(t - 19 * HOUR), Every::Day, false, t) && is_due(&goal(t - 21 * HOUR), Every::Day, false, t));
        assert!(!is_due(&goal(t - 6 * DAY), Every::Week, false, t) && is_due(&goal(t - 7 * DAY), Every::Week, false, t));
        assert!(is_due(&goal(t + 30 * DAY), Every::Day, false, t), "the clock was set back");
        assert!(!is_due(&goal(0), Every::Hand, false, t) && is_due(&goal(t), Every::Hand, true, t));
        assert!(!is_due(&Goal::default(), Every::Day, true, t), "not a place that is off");
    }

    #[test]
    fn old_backups_go_with_their_parts() {
        let (dir, work) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let place = Folder::new(dir.path());
        let there = dir.path().join(FOLDER);
        let store = Store::open(&work.path().join("x.fnq"), [3; 32].into()).unwrap();
        let public = recovery_public(&new_recovery().unwrap().0).unwrap();
        let mut head = None;
        // Each backup names one file of its own.
        let mut one = |made: i64, source: &str| {
            let mut file = fnq_core::files::Writer::new(&store).unwrap();
            file.push(made.to_string().as_bytes()).unwrap();
            let id = file.finish().unwrap();
            let card = json!({"op": "card_create", "folder": null, "title": "", "body": "", "x": 0.0, "y": 0.0, "art": {"kind": "media", "file": id, "name": "a", "mime": "image/png", "bytes": 1}});
            let card = fnq_core::api::handle(&store, serde_json::from_value(card).unwrap(), &System).unwrap();
            let order = Order { public: &public, source, key: &[3; 32].into(), vault: None, settings: &Value::Null, now: made };
            let made = backup::make(&store, work.path(), &order).unwrap();
            for part in &made.head.parts {
                place.put(&part.name, &backup::part_file(&store, &part.name).unwrap().unwrap()).ok().unwrap();
            }
            place.put(&made.name, &made.file).ok().unwrap();
            store.delete(card["id"].as_str().unwrap()).unwrap();
            let part = made.head.parts[0].name.clone();
            head = Some(made.head);
            (made.name, part)
        };
        let now = System.now_ms();
        let old = one(now - 40 * DAY, "aa");
        let other = one(now - 41 * DAY, "bb");
        let young = one(now - 39 * DAY, "aa");
        let last = one(now, "aa");
        let age = |name: &str| File::options().append(true).open(there.join(name)).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 86_400)).unwrap();
        for part in [&old.1, &other.1, &last.1] {
            age(part);
        }
        let all = Settings { source: "aa".into(), keep: Keep { days: 1, weeks: 0, months: 0 }, ..Settings::default() };
        let has = |name: &str| there.join(name).exists();
        // One that cannot be read may need any of the parts.
        let strange = backup::name(now - 50 * DAY, "cc");
        fs::write(there.join(&strange), "broken").unwrap();
        assert!(tidy(&place, &all, head.as_ref().unwrap()).is_err());
        assert!(!has(&old.0) && has(&old.1));
        fs::remove_file(there.join(&strange)).unwrap();

        tidy(&place, &all, head.as_ref().unwrap()).ok().unwrap();
        assert!(!has(&old.0) && !has(&old.1), "an old one with its part");
        assert!(has(&other.0) && has(&other.1), "that of another Mac stays");
        assert!(!has(&young.0) && has(&young.1), "a part that has just come stays for now");
        assert!(has(&last.0) && has(&last.1));
    }

    #[test]
    fn each_backup_gets_a_number_for_phones() {
        let (dir, work) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let store = Store::open(&dir.path().join("x.fnq"), [3; 32].into()).unwrap();
        let public = recovery_public(&new_recovery().unwrap().0).unwrap();
        let order = Order { public: &public, source: "aa", key: &[3; 32].into(), vault: None, settings: &Value::Null, now: 1 };
        let numbers = || -> Vec<String> { fnq_core::rows::mark(&store, "copies").unwrap().map(|p| serde_json::from_slice(&p).unwrap()).unwrap_or_default() };
        for n in 1..3 {
            make(&store, work.path(), &order).ok().unwrap();
            assert_eq!(numbers().len(), n);
        }
    }
}
