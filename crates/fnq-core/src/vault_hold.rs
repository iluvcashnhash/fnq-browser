//! A login that was just typed on a site and waits, in memory only, for the owner's answer.

use serde_json::{Value, json};

use crate::store::Store;
use crate::vault_api::{check_len, same_site, site};
use crate::vault_item::{Secret, VaultData, VaultItem};
use crate::{Error, Result, new_id};

/// After this long without an answer the password is wiped.
pub const HOLD_MS: i64 = 5 * 60 * 1000;
/// A page could send any number of them.
const MOST: usize = 20;

#[derive(Clone)]
pub(crate) struct Held {
    pub id: String,
    pub site: String,
    pub username: String,
    pub password: Secret,
    /// Set as a new password, not used to sign in.
    pub fresh: bool,
    at: i64,
}

#[derive(Default)]
pub(crate) struct Waiting(Vec<Held>);

impl Waiting {
    pub fn add(&mut self, address: &str, username: &str, password: Secret, fresh: bool, now: i64) -> Result<String> {
        check_len(username)?;
        check_len(password.expose())?;
        if password.expose().is_empty() {
            return Err(Error::Invalid("there is no password"));
        }
        let held = Held { id: new_id()?, site: site(address)?, username: username.trim().into(), password, fresh, at: now };
        let id = held.id.clone();
        if self.0.len() >= MOST {
            self.0.remove(0);
        }
        self.0.push(held);
        Ok(id)
    }

    pub fn get(&self, id: &str) -> Result<Held> {
        self.0.iter().find(|h| h.id == id).cloned().ok_or(Error::NotFound)
    }

    pub fn drop_one(&mut self, id: &str) {
        self.0.retain(|h| h.id != id);
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }

    pub fn tick(&mut self, now: i64) {
        // The clock may have been set back, which must not make a password wait for long.
        self.0.retain(|h| now.saturating_sub(h.at).saturating_abs() < HOLD_MS);
    }
}

impl Held {
    /// What to ask the owner. Without an open vault nobody can know.
    pub fn question(&self, store: Option<&Store>) -> Result<Value> {
        let (ask, logins) = match store {
            None => ("locked", Vec::new()),
            Some(store) => {
                let here = logins_of(store, &self.site)?;
                let named: Vec<&VaultItem> = here.iter().filter(|i| self.username.is_empty() || same_name(name(i), &self.username)).collect();
                if named.iter().any(|i| has_password(i, &self.password)) {
                    ("none", Vec::new())
                } else if named.is_empty() {
                    ("save", Vec::new())
                } else {
                    let ask = if named.len() == 1 && !self.username.is_empty() { "update" } else { "pick" };
                    (ask, named.into_iter().map(brief).collect())
                }
            }
        };
        Ok(json!({ "ask": ask, "site": self.site, "username": self.username, "fresh": self.fresh, "logins": logins }))
    }
}

/// Logins that may be filled in on this site, apart from the trash.
pub(crate) fn logins_of(store: &Store, address: &str) -> Result<Vec<VaultItem>> {
    let mut items = store.vault_items()?;
    items.retain(|i| belongs(i, address));
    items.sort_by_key(|i| (i.title.to_lowercase(), i.id.clone()));
    Ok(items)
}

pub(crate) fn belongs(item: &VaultItem, origin: &str) -> bool {
    !item.trashed && matches!(&item.data, VaultData::Login { sites, .. } if sites.iter().any(|s| same_site(s, origin)))
}

pub(crate) fn name(item: &VaultItem) -> &str {
    if let VaultData::Login { username, .. } = &item.data { username } else { "" }
}

pub(crate) fn has_password(item: &VaultItem, wanted: &Secret) -> bool {
    matches!(&item.data, VaultData::Login { password, .. } if password == wanted)
}

pub(crate) fn same_name(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

pub(crate) fn brief(item: &VaultItem) -> Value {
    json!({ "id": item.id, "title": item.title, "username": name(item) })
}
