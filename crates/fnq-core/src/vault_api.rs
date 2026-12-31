//! Vault requests, and the session that decides when secrets are reachable.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;
use zeroize::Zeroizing;

use crate::api::{Desktop, MAX_NAME, Pick, clip, page, web_url};
use crate::browsers::{Found, sources};
use crate::store::Record;
use crate::vault::{Key, Method, Slot, SlotKind, Vault, is_password, new_password, new_recovery, password_agree, password_method, slots};
use crate::vault_hold::{Held, Waiting, belongs, brief, has_password, logins_of, name, same_name};
use crate::vault_item::{Secret, VaultData, VaultItem};
use crate::{Error, Result, new_id, otp};

pub use crate::vault_hold::HOLD_MS;

/// Without use for this long, the vault locks itself.
pub const IDLE_MS: i64 = 5 * 60 * 1000;
const MAX_FIELD: usize = 10_000;
const MAX_SITES: usize = 50;
const OLD_PASSWORDS: usize = 5;
const MAX_CSV: u64 = 20 * 1024 * 1024;

/// How this computer opens a vault without the recovery code.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Way {
    Touch,
    Password,
}

pub trait VaultDesktop: Desktop {
    fn way(&self) -> Way {
        Way::Touch
    }
    /// A random secret that stays on this computer. It is made when `make` says so and there is none.
    fn computer_secret(&self, _make: bool) -> Result<Option<Zeroizing<Vec<u8>>>> {
        Err(Error::NotHere)
    }
    /// A key inside the Secure Enclave that needs the person's presence.
    fn enclave_create(&self) -> Result<Method> {
        Err(Error::NotHere)
    }
    /// Asks for Touch ID. `None` means the person cancelled.
    fn enclave_agree(&self, _blob: &[u8], _ephemeral: &[u8]) -> Result<Option<Key>> {
        Err(Error::NotHere)
    }
    /// Copies without leaving traces in clipboard managers, and clears it later.
    fn copy_secret(&self, text: &str) -> Result<()>;
    /// The home folder, where other browsers keep their profiles.
    fn home(&self) -> Result<PathBuf> {
        Err(Error::NotHere)
    }
    /// Another browser's password in the Keychain. macOS asks the person, and a refusal
    /// is [`Error::BrowserKeyDenied`].
    fn browser_password(&self, _service: &str, _account: &str) -> Result<Zeroizing<Vec<u8>>> {
        Err(Error::NotHere)
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum VaultRequest {
    VaultStatus {},
    /// Returns a recovery code. Nothing is saved until it is typed back.
    VaultPrepare {},
    VaultConfirm { code: Secret },
    VaultUnlock {},
    VaultUnlockCode { code: Secret },
    VaultUnlockPassword { password: Secret },
    VaultLock {},
    VaultEnableTouch {},
    /// The first password, or a new one. Not on a computer with Touch ID.
    VaultSetPassword { password: Secret },
    VaultList { offset: usize },
    /// For the owner's agents: titles and sites of logins and nothing more.
    VaultNames { offset: usize },
    /// Sent while the person types, so that a long note does not count as idle.
    VaultStay {},
    VaultGet { id: String },
    VaultSave { id: Option<String>, title: String, note: Secret, data: VaultData },
    VaultTrash { id: String },
    VaultRestore { id: String },
    VaultErase { id: String },
    VaultCopy { id: String, field: Field },
    VaultFill { id: String, origin: String },
    /// Shows the current one-time code.
    VaultCode { id: String },
    VaultGenerate {},
    VaultImport {},
    VaultImportCleanup {},
    /// Other browsers on this Mac that passwords and cards can be taken from. Reads no secrets.
    VaultBrowsers {},
    /// `source` is an id from [`VaultRequest::VaultBrowsers`].
    VaultBrowserImport { source: String, passwords: bool, cards: bool },
    /// Keeps a login that was typed on a site, in memory only, until the owner answers.
    VaultHold { site: String, username: String, password: Secret, fresh: bool },
    /// What to ask about it. Never tells the password.
    VaultOffer { offer: String },
    /// Saves it as a new login, or as the new password of `login`.
    VaultKeep { offer: String, login: Option<String>, username: String },
    /// Forgets one, or all.
    VaultDrop { offer: Option<String> },
    VaultForSite { site: String },
    /// The current one-time code, for a site of this login.
    VaultFillCode { id: String, origin: String },
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Username,
    Password,
    Number,
    Note,
    Code,
}

pub struct Session {
    path: PathBuf,
    open: Option<Vault>,
    /// A shown recovery code that has not been typed back yet.
    pending: Option<(Zeroizing<String>, Method)>,
    imported: Option<PathBuf>,
    waiting: Waiting,
    last_use: i64,
    /// Counts lock requests. An unlock that began before one must not win.
    locks: u64,
    /// Set when an open vault closed and nobody has been told yet.
    closed: bool,
}

impl Session {
    pub fn new(path: PathBuf) -> Self {
        Session { path, open: None, pending: None, imported: None, waiting: Waiting::default(), last_use: 0, locks: 0, closed: false }
    }

    pub fn lock(&mut self) {
        self.locks += 1;
        if self.open.take().is_some() {
            self.pending = None;
            self.closed = true;
        }
    }

    /// Locks and also forgets the logins that wait for an answer, for when the owner leaves.
    pub fn shut(&mut self) {
        self.lock();
        self.waiting.clear();
    }

    /// Locks after [`IDLE_MS`] of real time, asleep or awake.
    pub fn tick(&mut self, now: i64) {
        self.waiting.tick(now);
        // The clock may also have been set back, which must not keep the vault open for long.
        if self.open.is_some() && now.saturating_sub(self.last_use).saturating_abs() >= IDLE_MS {
            self.lock();
        }
    }

    /// True once after the vault has closed, for whatever reason.
    pub fn take_closed(&mut self) -> bool {
        std::mem::take(&mut self.closed)
    }

    /// The folder of the vault, which only this person can read.
    fn room(&self) -> Result<PathBuf> {
        self.path.parent().map(PathBuf::from).ok_or(Error::NotFound)
    }

    fn vault(&mut self, now: i64) -> Result<&mut Vault> {
        self.tick(now);
        if self.open.as_ref().is_some_and(|v| matches!(v.store.check(), Err(Error::Decrypt))) {
            self.lock(); // another browser profile replaced the key
        }
        self.last_use = now;
        self.open.as_mut().ok_or(Error::Locked)
    }
}

fn enter(session: &Mutex<Session>) -> Result<MutexGuard<'_, Session>> {
    session.lock().map_err(|_| Error::Desktop("session lock".into()))
}

/// The session is not held while a picker or Touch ID waits for the person.
pub fn handle(session: &Mutex<Session>, request: VaultRequest, desktop: &dyn VaultDesktop) -> Result<Value> {
    // Read only after the session is held, or a waiting request would see time run backwards.
    let now = || desktop.now_ms();
    match request {
        VaultRequest::VaultStatus {} => {
            let mut s = enter(session)?;
            s.tick(now());
            let methods = match slots(&s.path) {
                Ok(list) => list,
                Err(Error::NotFound) => Vec::new(),
                Err(e) => return Err(e),
            };
            Ok(json!({
                "exists": !methods.is_empty(),
                "unlocked": s.open.is_some(),
                "touch": methods.iter().any(|m| is_touch(&m.kind)),
                "password": methods.iter().any(|m| is_password(&m.kind)),
                "way": desktop.way(),
            }))
        }
        VaultRequest::VaultPrepare {} => {
            let mut s = enter(session)?;
            if s.path.exists() {
                s.vault(now())?;
            }
            let (code, method) = new_recovery()?;
            let shown = json!({ "code": &*code });
            s.pending = Some((code, method));
            Ok(shown)
        }
        VaultRequest::VaultConfirm { code } => confirm(session, &code, desktop),
        VaultRequest::VaultUnlock {} => {
            let (path, slot, locks) = {
                let s = enter(session)?;
                let slot: Option<Slot> =
                    slots(&s.path)?.into_iter().find(|m| is_touch(&m.kind));
                (s.path.clone(), slot.ok_or(Error::NotFound)?, s.locks)
            };
            let SlotKind::Enclave { blob } = &slot.kind else { return Err(Error::NotFound) };
            let Some(shared) = desktop.enclave_agree(blob, &slot.ephemeral)? else {
                return Ok(json!({ "cancelled": true }));
            };
            opened(session, Vault::unlock(&path, &slot, &shared)?, locks, desktop)
        }
        VaultRequest::VaultUnlockCode { code } => {
            let (path, locks) = {
                let s = enter(session)?;
                (s.path.clone(), s.locks)
            };
            opened(session, Vault::unlock_with_code(&path, code.expose())?, locks, desktop)
        }
        VaultRequest::VaultUnlockPassword { password } => {
            let (path, slot, locks) = {
                let s = enter(session)?;
                let slot = slots(&s.path)?.into_iter().find(|m| is_password(&m.kind));
                (s.path.clone(), slot.ok_or(Error::NotFound)?, s.locks)
            };
            // Without its secret this is another computer, or one that was set up anew.
            let computer = desktop.computer_secret(false)?.ok_or(Error::OtherComputer)?;
            let shared = password_agree(&slot, password.expose(), &computer)?;
            let vault = Vault::unlock(&path, &slot, &shared).map_err(|e| if matches!(e, Error::Decrypt) { Error::WrongPassword } else { e })?;
            opened(session, vault, locks, desktop)
        }
        VaultRequest::VaultLock {} => {
            enter(session)?.shut();
            Ok(Value::Null)
        }
        VaultRequest::VaultEnableTouch {} => {
            if desktop.way() != Way::Touch {
                return Err(Error::NotHere);
            }
            enter(session)?.vault(now())?;
            let method = desktop.enclave_create()?;
            // An old enclave slot may belong to another Mac, so it goes away.
            enter(session)?
                .vault(now())?
                .replace(|kind| matches!(kind, SlotKind::Enclave { .. }), vec![method])?;
            Ok(Value::Null)
        }
        VaultRequest::VaultSetPassword { password } => {
            if desktop.way() != Way::Password {
                return Err(Error::NotHere);
            }
            check_len(password.expose())?;
            if is_weak(password.expose()) {
                return Err(Error::WeakPassword);
            }
            enter(session)?.vault(now())?;
            // Both take a moment, and one may ask the person to open the key store.
            let computer = desktop.computer_secret(true)?.ok_or(Error::NotHere)?;
            let method = password_method(password.expose(), &computer)?;
            enter(session)?
                .vault(now())?
                .replace(|kind| matches!(kind, SlotKind::Enclave { .. }), vec![method])?;
            Ok(Value::Null)
        }

        VaultRequest::VaultStay {} => enter(session)?.vault(now()).map(|_| Value::Null),
        VaultRequest::VaultList { offset } => {
            let mut items = enter(session)?.vault(now())?.store.vault_items()?;
            items.sort_by_key(|i| (i.title.to_lowercase(), i.id.clone()));
            let risks = risks(&items);
            let all: Vec<Value> = items
                .iter()
                .map(|i| {
                    let mut line = outline(i);
                    line["risk"] = json!(risks.get(&i.id));
                    line
                })
                .collect();
            page("items", &all, offset)
        }
        VaultRequest::VaultNames { offset } => {
            let mut s = enter(session)?;
            // This is not the person using the vault, so it must not keep it open.
            s.tick(now());
            let mut items = s.open.as_ref().ok_or(Error::Locked)?.store.vault_items()?;
            items.sort_by_key(|i| (i.title.to_lowercase(), i.id.clone()));
            let names: Vec<Value> = items
                .iter()
                .filter(|i| !i.trashed)
                .filter_map(|i| match &i.data {
                    VaultData::Login { sites, .. } => Some(json!({ "id": i.id, "title": i.title, "sites": sites })),
                    _ => None,
                })
                .collect();
            page("logins", &names, offset)
        }
        VaultRequest::VaultGet { id } => Ok(json!(get(enter(session)?.vault(now())?, &id)?)),
        VaultRequest::VaultSave { id, title, note, data } => {
            let mut s = enter(session)?;
            let now = now();
            let vault = s.vault(now)?;
            vault.write(|_| {
                let before = id.map(|id| get(vault, &id)).transpose()?;
                let data = checked(data, before.as_ref().map(|b| &b.data))?;
                check_len(note.expose())?;
                let title = clip(title.trim(), MAX_NAME);
                let item = VaultItem {
                    id: before.as_ref().map_or_else(new_id, |b| Ok(b.id.clone()))?,
                    title: if title.is_empty() { default_title(&data) } else { title },
                    note,
                    trashed: false,
                    created: before.as_ref().map_or(now, |b| b.created),
                    updated: now,
                    data,
                };
                put(vault, &item)?;
                Ok(outline(&item))
            })
        }
        VaultRequest::VaultTrash { id } => set_trashed(enter(session)?.vault(now())?, &id, true),
        VaultRequest::VaultRestore { id } => set_trashed(enter(session)?.vault(now())?, &id, false),
        VaultRequest::VaultErase { id } => {
            let mut s = enter(session)?;
            let vault = s.vault(now())?;
            if !get(vault, &id)?.trashed {
                return Err(Error::Invalid("only items in the trash can be erased"));
            }
            vault.write(|s| s.delete(&id))?;
            Ok(Value::Null)
        }
        VaultRequest::VaultCopy { id, field } => {
            let item = get(enter(session)?.vault(now())?, &id)?;
            if let (Field::Code, VaultData::Login { otp, .. }) = (field, &item.data) {
                desktop.copy_secret(&otp::code(otp.expose(), now())?.text)?;
                return Ok(Value::Null);
            }
            let text = match (field, &item.data) {
                (Field::Username, VaultData::Login { username, .. }) => username,
                (Field::Password, VaultData::Login { password, .. }) => password.expose(),
                (Field::Number, VaultData::Card { number, .. }) => number.expose(),
                (Field::Note, _) => item.note.expose(),
                _ => return Err(Error::NotFound),
            };
            desktop.copy_secret(text)?;
            Ok(Value::Null)
        }
        VaultRequest::VaultFill { id, origin } => {
            let item = get(enter(session)?.vault(now())?, &id)?;
            let VaultData::Login { username, password, .. } = &item.data else {
                return Err(Error::NotFound);
            };
            if !belongs(&item, &site(&origin)?) {
                return Err(Error::WrongSite);
            }
            Ok(json!({ "username": username, "password": password }))
        }
        VaultRequest::VaultCode { id } => match get(enter(session)?.vault(now())?, &id)?.data {
            VaultData::Login { otp, .. } => {
                let code = otp::code(otp.expose(), now())?;
                Ok(json!({ "code": &*code.text, "left": code.left }))
            }
            _ => Err(Error::NotFound),
        },
        VaultRequest::VaultGenerate {} => Ok(json!({ "password": &*new_password()? })),

        VaultRequest::VaultImport {} => {
            enter(session)?.vault(now())?;
            let Some(path) = desktop.pick(Pick::PasswordCsv)? else {
                return Ok(json!({ "cancelled": true }));
            };
            let io = |e: std::io::Error| Error::Desktop(e.to_string());
            if std::fs::metadata(&path).map_err(io)?.len() > MAX_CSV {
                return Err(Error::Invalid("the file is too large"));
            }
            let bytes = Zeroizing::new(std::fs::read(&path).map_err(io)?);
            let mut s = enter(session)?;
            let done = import(s.vault(now())?, &bytes, now())?;
            s.imported = Some(path);
            Ok(json!(done))
        }
        VaultRequest::VaultImportCleanup {} => {
            // Only the file that was just imported can be deleted, never a path from the page.
            let path = enter(session)?.imported.take().ok_or(Error::NotFound)?;
            std::fs::remove_file(path).map_err(|e| Error::Desktop(e.to_string()))?;
            Ok(Value::Null)
        }
        VaultRequest::VaultBrowsers {} => {
            let room = enter(session)?.room()?;
            let list: Vec<Value> = sources(&desktop.home()?)
                .iter()
                .map(|s| {
                    // One profile that cannot be read must not hide the others.
                    let counts = s.count(&room).ok();
                    json!({
                        "id": s.id, "browser": s.browser.name, "profile": s.profile,
                        "logins": counts.as_ref().map(|c| c.logins),
                        "cards": counts.as_ref().map(|c| c.cards),
                        "masked": counts.as_ref().map(|c| c.masked),
                    })
                })
                .collect();
            Ok(json!({ "sources": list }))
        }
        VaultRequest::VaultBrowserImport { source, passwords, cards } => {
            if !passwords && !cards {
                return Err(Error::Invalid("nothing is chosen"));
            }
            let room = {
                let mut s = enter(session)?;
                s.vault(now())?;
                s.room()?
            };
            let source = sources(&desktop.home()?).into_iter().find(|s| s.id == source).ok_or(Error::NotFound)?;
            let sealed = source.read(&room, passwords, cards)?;
            let found = sealed.open(|| desktop.browser_password(source.browser.service, source.browser.account))?;
            let mut s = enter(session)?;
            let now = now();
            let vault = s.vault(now)?;
            vault.write(|_| {
                let put_in = |rows: Option<Vec<_>>| rows.map(|r| keep(vault, r.into_iter().map(Ok), now)).transpose();
                let passwords = json!(put_in(found.logins)?);
                let mut cards = json!(put_in(found.cards)?);
                if !cards.is_null() {
                    cards["masked"] = json!(found.masked);
                }
                Ok(json!({ "passwords": passwords, "cards": cards }))
            })
        }

        VaultRequest::VaultHold { site, username, password, fresh } => {
            let mut s = enter(session)?;
            let now = now();
            s.tick(now);
            Ok(json!({ "offer": s.waiting.add(&site, &username, password, fresh, now)? }))
        }
        VaultRequest::VaultOffer { offer } => {
            let mut s = enter(session)?;
            // fnq asks by itself, so this is not the person using the vault.
            s.tick(now());
            s.waiting.get(&offer)?.question(s.open.as_ref().map(|v| &v.store))
        }
        VaultRequest::VaultKeep { offer, login, username } => {
            let mut s = enter(session)?;
            let now = now();
            s.tick(now);
            let held = s.waiting.get(&offer)?;
            let done = keep_held(s.vault(now)?, &held, login, &username, now)?;
            if done.get("done").is_some() {
                s.waiting.drop_one(&offer);
            }
            Ok(done)
        }
        VaultRequest::VaultDrop { offer } => {
            let mut s = enter(session)?;
            match offer {
                Some(id) => s.waiting.drop_one(&id),
                None => s.waiting.clear(),
            }
            Ok(Value::Null)
        }
        VaultRequest::VaultForSite { site: address } => {
            let origin = site(&address)?;
            let logins: Vec<Value> = logins_of(&enter(session)?.vault(now())?.store, &origin)?
                .iter()
                .map(|i| {
                    let mut line = brief(i);
                    line["otp"] = outline(i)["otp"].take();
                    line
                })
                .collect();
            Ok(json!({ "logins": logins }))
        }
        VaultRequest::VaultFillCode { id, origin } => {
            let item = get(enter(session)?.vault(now())?, &id)?;
            if !belongs(&item, &site(&origin)?) {
                return Err(Error::WrongSite);
            }
            let VaultData::Login { otp, .. } = &item.data else { return Err(Error::NotFound) };
            Ok(json!({ "code": &*otp::code(otp.expose(), now())?.text }))
        }
    }
}

/// The name decides: a second login with a name that this site already has is never made silently.
fn keep_held(vault: &Vault, held: &Held, login: Option<String>, username: &str, now: i64) -> Result<Value> {
    vault.write(|store| {
        let before = match login {
            Some(id) => {
                let item = get(vault, &id)?;
                if !belongs(&item, &held.site) {
                    return Err(Error::WrongSite);
                }
                // The owner agreed to replace the password of the name that was on the screen, and of no other.
                if !same_name(name(&item), username) {
                    return Ok(json!({ "exists": brief(&item) }));
                }
                Some(item)
            }
            None => {
                let named: Vec<VaultItem> =
                    logins_of(store, &held.site)?.into_iter().filter(|i| same_name(name(i), username)).collect();
                if named.iter().any(|i| has_password(i, &held.password)) {
                    return Ok(json!({ "done": "same" }));
                }
                if let Some(item) = named.first() {
                    return Ok(json!({ "exists": brief(item) }));
                }
                None
            }
        };
        if before.as_ref().is_some_and(|i| has_password(i, &held.password)) {
            return Ok(json!({ "done": "same" }));
        }
        let updated = before.is_some();
        let item = match before {
            Some(mut item) => {
                let mut data = item.data.clone();
                if let VaultData::Login { password, .. } = &mut data {
                    *password = held.password.clone();
                }
                item.data = checked(data, Some(&item.data))?;
                item.updated = now;
                item
            }
            None => {
                let data = VaultData::Login {
                    sites: vec![held.site.clone()],
                    username: username.to_owned(),
                    password: held.password.clone(),
                    old: Vec::new(),
                    otp: Secret::default(),
                };
                let data = checked(data, None)?;
                VaultItem {
                    id: new_id()?,
                    title: clip(&default_title(&data), MAX_NAME),
                    note: Secret::default(),
                    trashed: false,
                    created: now,
                    updated: now,
                    data,
                }
            }
        };
        put(vault, &item)?;
        Ok(json!({ "done": if updated { "updated" } else { "saved" } }))
    })
}

fn confirm(session: &Mutex<Session>, typed: &Secret, desktop: &dyn VaultDesktop) -> Result<Value> {
    let plain = |t: &str| -> Zeroizing<String> {
        Zeroizing::new(t.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_uppercase())
    };
    let mut s = enter(session)?;
    // Taking the code out means that a second click finds nothing to confirm.
    let (code, method) = s.pending.take().ok_or(Error::NotFound)?;
    if plain(&code) != plain(typed.expose()) {
        s.pending = Some((code, method));
        return Err(Error::WrongCode);
    }
    if s.path.exists() {
        s.vault(desktop.now_ms())?.replace(|kind| *kind == SlotKind::Recovery, vec![method])?;
        return Ok(Value::Null);
    }
    let (path, locks) = (s.path.clone(), s.locks);
    drop(s);
    let mut methods = vec![method.clone()];
    // A Mac without Touch ID still gets a vault that opens with the code.
    let touch = if desktop.way() == Way::Touch { desktop.enclave_create() } else { Err(Error::NotHere) };
    let has_touch = touch.is_ok();
    methods.extend(touch);
    match Vault::create(&path, methods) {
        Ok(vault) => opened(session, vault, locks, desktop)?,
        Err(e) => {
            enter(session)?.pending = Some((code, method));
            return Err(e);
        }
    };
    Ok(json!({ "touch": has_touch }))
}

fn is_touch(kind: &SlotKind) -> bool {
    matches!(kind, SlotKind::Enclave { .. }) && !is_password(kind)
}

fn opened(session: &Mutex<Session>, vault: Vault, locks: u64, desktop: &dyn VaultDesktop) -> Result<Value> {
    let mut s = enter(session)?;
    if s.locks != locks {
        return Err(Error::Locked); // the screen was locked while this was under way
    }
    s.pending = None;
    s.open = Some(vault);
    s.last_use = desktop.now_ms();
    Ok(json!({}))
}

fn get(vault: &Vault, id: &str) -> Result<VaultItem> {
    match vault.store.get(id)? {
        Record::Vault(item) => Ok(item),
        _ => Err(Error::NotFound),
    }
}

fn put(vault: &Vault, item: &VaultItem) -> Result<()> {
    vault.store.put(&item.id, &Record::Vault(item.clone()))
}

fn set_trashed(vault: &Vault, id: &str, trashed: bool) -> Result<Value> {
    vault.write(|_| {
        let mut item = get(vault, id)?;
        item.trashed = trashed;
        put(vault, &item)?;
        Ok(Value::Null)
    })
}

/// What lists show. It carries no password, card number or note.
fn outline(item: &VaultItem) -> Value {
    let (kind, detail, sites) = match &item.data {
        VaultData::Login { username, sites, .. } => ("login", username.clone(), sites.as_slice()),
        VaultData::Card { number, .. } => {
            let digits: Vec<char> = number.expose().chars().filter(char::is_ascii_digit).collect();
            let end: String = digits[digits.len().saturating_sub(4)..].iter().collect();
            ("card", format!("•••• {end}"), [].as_slice())
        }
        VaultData::Address { city, street, .. } => ("address", format!("{street}, {city}"), [].as_slice()),
    };
    let otp = matches!(&item.data, VaultData::Login { otp, .. } if !otp.expose().is_empty());
    json!({ "id": item.id, "title": item.title, "kind": kind, "detail": detail, "sites": sites, "trashed": item.trashed, "otp": otp })
}

/// Logins whose password is easy to guess or stands in more than one place.
fn risks(items: &[VaultItem]) -> HashMap<String, &'static str> {
    let logins = || {
        items.iter().filter(|i| !i.trashed).filter_map(|i| match &i.data {
            VaultData::Login { password, .. } if !password.expose().is_empty() => Some((&i.id, password.expose())),
            _ => None,
        })
    };
    let mut uses: HashMap<&str, usize> = HashMap::new();
    for (_, password) in logins() {
        *uses.entry(password).or_default() += 1;
    }
    let risk = |password: &str| match uses[password] {
        2.. => Some("reused"),
        _ if is_weak(password) => Some("weak"),
        _ => None,
    };
    logins().filter_map(|(id, password)| Some((id.clone(), risk(password)?))).collect()
}

/// A rough guess at how many tries it takes. Long phrases pass, short clever ones do not.
fn is_weak(password: &str) -> bool {
    let has = |test: fn(char) -> bool| password.chars().any(test);
    let mut kinds = 0u32;
    for (found, size) in [(has(|c| c.is_ascii_digit()), 10), (has(char::is_lowercase), 26), (has(char::is_uppercase), 26), (has(|c| !c.is_alphanumeric()), 32)] {
        kinds += if found { size } else { 0 };
    }
    // Repeats and runs such as `aaaa` or `1234` add next to nothing.
    let letters: Vec<u32> = password.chars().map(u32::from).collect();
    let runs = letters.windows(2).filter(|w| w[0].abs_diff(w[1]) <= 1).count();
    let length = letters.len() - runs;
    length as f64 * f64::from(kinds.max(1)).log2() < 50.0
}

fn default_title(data: &VaultData) -> String {
    match data {
        VaultData::Login { sites, .. } => sites
            .first()
            .and_then(|s| Url::parse(s).ok()?.host_str().map(str::to_owned))
            .unwrap_or_default(),
        VaultData::Card { holder, .. } => holder.clone(),
        VaultData::Address { name, .. } => name.clone(),
    }
}

pub(crate) fn check_len(text: &str) -> Result<()> {
    if text.len() > MAX_FIELD { Err(Error::Invalid("the text is too long")) } else { Ok(()) }
}

fn checked(data: VaultData, before: Option<&VaultData>) -> Result<VaultData> {
    match data {
        VaultData::Login { sites, username, password, otp, .. } => {
            check_len(&username)?;
            check_len(otp.expose())?;
            if !otp.expose().trim().is_empty() {
                otp::check(otp.expose())?;
            }
            check_len(password.expose())?;
            if sites.len() > MAX_SITES {
                return Err(Error::Invalid("too many sites"));
            }
            let mut clean: Vec<String> = Vec::new();
            for s in sites.iter().filter(|s| !s.trim().is_empty()) {
                let s = site(s)?;
                if !clean.contains(&s) {
                    clean.push(s);
                }
            }
            let old = match before {
                Some(VaultData::Login { password: last, old, .. }) => {
                    let mut old = old.clone();
                    if *last != password && !last.expose().is_empty() {
                        old.insert(0, last.clone());
                        old.truncate(OLD_PASSWORDS);
                    }
                    old
                }
                _ => Vec::new(),
            };
            Ok(VaultData::Login { sites: clean, username: username.trim().into(), password, old, otp: Secret::new(otp.expose().trim()) })
        }
        VaultData::Card { holder, number, month, year } => {
            for text in [&holder, number.expose(), &month, &year] {
                check_len(text)?;
            }
            let digits = Secret::new(number.expose().chars().filter(char::is_ascii_digit).collect::<String>());
            if !(12..=19).contains(&digits.expose().len()) {
                return Err(Error::Invalid("not a card number"));
            }
            Ok(VaultData::Card { holder, number: digits, month, year })
        }
        VaultData::Address { ref name, ref street, ref city, ref region, ref postcode, ref country, ref phone, ref email } => {
            for text in [name, street, city, region, postcode, country, phone, email] {
                check_len(text)?;
            }
            Ok(data)
        }
    }
}

/// Reduces an address to its origin. A bare name such as `example.com` means https.
pub(crate) fn site(text: &str) -> Result<String> {
    let text = text.trim();
    let url = if text.contains("://") { web_url(text)? } else { web_url(&format!("https://{text}"))? };
    Ok(url.origin().ascii_serialization())
}

/// Same scheme, host and port. `www.` is the only difference allowed: anything
/// looser would hand a login to whoever controls a neighbouring subdomain.
pub(crate) fn same_site(a: &str, b: &str) -> bool {
    let bare = |s: &str| s.replacen("://www.", "://", 1);
    bare(a) == bare(b)
}

/// How many entries of one kind went into the vault, were there already, or could not be taken.
#[derive(Default, Serialize)]
struct Tally {
    added: usize,
    same: usize,
    skipped: usize,
}

/// Reads what other browsers export: passwords as CSV, and the cards of Safari as JSON.
fn import(vault: &Vault, bytes: &[u8], now: i64) -> Result<Tally> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    if bytes.trim_ascii_start().starts_with(b"{") { import_cards(vault, bytes, now) } else { import_logins(vault, bytes, now) }
}

/// Safari's file of cards. Apple describes it under "Importing data exported from Safari".
#[derive(Deserialize)]
struct SafariCards {
    payment_cards: Vec<SafariCard>,
}

#[derive(Deserialize)]
struct SafariCard {
    card_number: Secret,
    #[serde(default)]
    card_name: Option<String>,
    #[serde(default)]
    cardholder_name: Option<String>,
    #[serde(default)]
    card_expiration_month: Option<u8>,
    #[serde(default)]
    card_expiration_year: Option<u16>,
}

fn import_cards(vault: &Vault, bytes: &[u8], now: i64) -> Result<Tally> {
    let file: SafariCards = serde_json::from_slice(bytes).map_err(|_| Error::Invalid("not a card export"))?;
    let rows = file.payment_cards.into_iter().map(|c| {
        let data = VaultData::Card {
            holder: c.cardholder_name.unwrap_or_default(),
            number: c.card_number,
            month: c.card_expiration_month.map(|m| format!("{m:02}")).unwrap_or_default(),
            year: c.card_expiration_year.map(|y| y.to_string()).unwrap_or_default(),
        };
        Ok(Some(Found { title: c.card_name.unwrap_or_default(), note: Secret::default(), data }))
    });
    vault.write(|_| keep(vault, rows, now))
}

/// Columns of Chromium: name, url, username, password, note. Safari has its own names for some and codes besides,
/// and Firefox has no names and no notes.
fn import_logins(vault: &Vault, bytes: &[u8], now: i64) -> Result<Tally> {
    let broken = |_| Error::Invalid("not a password export");
    let mut csv = csv::ReaderBuilder::new().flexible(true).from_reader(bytes);
    let headers = csv.headers().map_err(broken)?.clone();
    let column = |name: &str| headers.iter().position(|h| h.trim().eq_ignore_ascii_case(name));
    let (Some(url), Some(user), Some(pass)) = (column("url"), column("username"), column("password")) else {
        return Err(Error::Invalid("not a password export"));
    };
    let name = column("name").or_else(|| column("title"));
    let note = column("note").or_else(|| column("notes"));
    let code = column("otpauth");
    let rows = csv.records().map(|row| {
        let row = row.map_err(broken)?;
        let cell = |i: Option<usize>| i.and_then(|i| row.get(i)).unwrap_or_default();
        let data = VaultData::Login {
            sites: vec![cell(Some(url)).to_owned()],
            username: cell(Some(user)).to_owned(),
            password: Secret::new(cell(Some(pass))),
            old: Vec::new(),
            otp: Secret::new(cell(code)),
        };
        Ok(Some(Found { title: cell(name).to_owned(), note: Secret::new(cell(note)), data }))
    });
    vault.write(|_| keep(vault, rows, now))
}

/// Puts in what is not there yet. `None` stands for an entry that could not be read.
/// Call it inside [`Vault::write`], so that a failure leaves nothing behind.
fn keep(vault: &Vault, rows: impl IntoIterator<Item = Result<Option<Found>>>, now: i64) -> Result<Tally> {
    // Something in the trash does not count as already here.
    let mut known: Vec<(VaultData, Secret)> =
        vault.store.vault_items()?.into_iter().filter(|i| !i.trashed).map(|i| (i.data, i.note)).collect();
    let mut tally = Tally::default();
    for row in rows {
        // Entries of Android apps have no web address, so they cannot be filled.
        // Nothing is ever shortened: the person may delete the source afterwards.
        let fit = row?.and_then(|f| {
            check_len(f.note.expose()).ok()?;
            Some((f.title, checked(f.data, None).ok()?, f.note))
        });
        let Some((title, data, note)) = fit else {
            tally.skipped += 1;
            continue;
        };
        if known.iter().any(|(k, n)| twins(k, n, &data, &note)) {
            tally.same += 1;
            continue;
        }
        let title = clip(title.trim(), MAX_NAME);
        let item = VaultItem {
            id: new_id()?,
            title: if title.is_empty() { default_title(&data) } else { title },
            note: note.clone(),
            trashed: false,
            created: now,
            updated: now,
            data: data.clone(),
        };
        put(vault, &item)?;
        known.push((data, note));
        tally.added += 1;
    }
    Ok(tally)
}

/// Whether the new entry would add nothing to the one that is here.
fn twins(here: &VaultData, here_note: &Secret, new: &VaultData, new_note: &Secret) -> bool {
    match (here, new) {
        (
            VaultData::Login { sites: s1, username: u1, password: p1, .. },
            VaultData::Login { sites: s2, username: u2, password: p2, .. },
        ) => here_note == new_note && u1 == u2 && p1 == p2 && s2.iter().all(|s| s1.contains(s)),
        // A renewed card may keep its number, so the date counts too, however it was typed.
        (
            VaultData::Card { number: n1, month: m1, year: y1, .. },
            VaultData::Card { number: n2, month: m2, year: y2, .. },
        ) => {
            let date = |m: &str, y: &str| {
                let number = |t: &str| t.trim().parse::<u32>().ok();
                (number(m), number(y).map(|y| y % 100))
            };
            n1 == n2 && date(m1, y1) == date(m2, y2)
        }
        _ => false,
    }
}
