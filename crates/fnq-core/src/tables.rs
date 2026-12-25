//! How the owner has set up lists on sites: names of columns, formulas, order and filters.
//!
//! No row of a page is ever kept, only the setup. The names of the sites are sealed with it.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_SETUPS: usize = 500;
const MAX_COLUMNS: usize = 120;
const MAX_TEXT: usize = 500;
const MAX_VALUES: usize = 500;
const MAX_BYTES: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Setup {
    pub id: String,
    /// The host name.
    pub site: String,
    /// The kind of page on it, with `*` for parts that have digits.
    pub path: String,
    pub name: String,
    pub spec: Spec,
    /// Milliseconds since the Unix epoch.
    pub when: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spec {
    /// How the list is found again.
    pub token: Token,
    pub view: View,
    pub dock: Dock,
    pub columns: Vec<Column>,
    pub sort: Vec<Sort>,
    pub filters: Vec<Filter>,
    pub group: Option<String>,
    pub totals: Vec<Total>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Token {
    pub kind: Kind,
    pub size: u32,
    pub tag: String,
    pub sign: String,
    pub shape: Vec<String>,
    pub width: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Table,
    Cards,
    Turns,
    Flat,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum View {
    Page,
    Table,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Dock {
    Bottom,
    Side,
    Full,
}

/// A column of the site has a place, one of the owner's has a formula or the columns that it joins.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Column {
    pub key: String,
    pub name: String,
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loose: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub join: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sort {
    pub key: String,
    pub down: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Filter {
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Total {
    pub key: String,
    pub how: How,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum How {
    Sum,
    Avg,
    Min,
    Max,
    Count,
}

/// A new setup, or with an `id` one that takes the place of an older one of the same site.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    #[serde(default)]
    pub id: Option<String>,
    pub site: String,
    pub path: String,
    pub name: String,
    pub spec: Spec,
}

fn is_site(site: &str) -> bool {
    !site.is_empty() && site.len() <= 253 && !site.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '/' | '@' | '?' | '#'))
}

impl Save {
    fn check(&self) -> Result<()> {
        let Spec { token, columns, sort, filters, group, totals, .. } = &self.spec;
        let fits = |s: &str| s.len() <= MAX_TEXT * 4;
        let counts = columns.len() <= MAX_COLUMNS && sort.len() <= MAX_COLUMNS && filters.len() <= MAX_COLUMNS && totals.len() <= MAX_COLUMNS && token.shape.len() <= MAX_COLUMNS
            && columns.iter().all(|c| c.join.as_ref().is_none_or(|j| (2..=MAX_COLUMNS).contains(&j.len())) && !(c.join.is_some() && c.formula.is_some()))
            && filters.iter().all(|f| f.values.as_ref().is_none_or(|v| v.len() <= MAX_VALUES));
        let texts = columns.iter().all(|c| fits(&c.key) && fits(&c.name) && c.formula.as_deref().is_none_or(fits)) && group.as_deref().is_none_or(fits) && fits(&token.sign) && fits(&token.tag);
        if !is_site(&self.site) || !self.path.starts_with('/') || !fits(&self.path) || !counts || !texts || serde_json::to_vec(&self.spec)?.len() > MAX_BYTES {
            return Err(Error::Invalid("not the setup of a table"));
        }
        Ok(())
    }
}

/// Setups of one site, or of all, the latest first.
pub(crate) fn list(store: &Store, site: Option<&str>, offset: usize) -> Result<Value> {
    let mut all = store.setups()?;
    all.retain(|s| site.is_none_or(|site| s.site == site));
    all.sort_by(|a, b| b.when.cmp(&a.when).then_with(|| a.id.cmp(&b.id)));
    crate::api::page("setups", &all, offset)
}

/// Each site once, with the number of its setups.
pub(crate) fn sites(store: &Store) -> Result<Value> {
    let mut sites = std::collections::BTreeMap::<String, u32>::new();
    for setup in store.setups()? {
        *sites.entry(setup.site).or_default() += 1;
    }
    Ok(json!({ "sites": sites.into_iter().map(|(site, count)| json!({ "site": site, "count": count })).collect::<Vec<_>>() }))
}

pub(crate) fn save(store: &Store, new: Save, now: i64) -> Result<Value> {
    new.check()?;
    let name = crate::api::short(&new.name)?;
    store.write(|s| {
        let all = s.setups()?;
        // An id that belongs to another site is not to be touched from this one.
        let id = match new.id.filter(|id| all.iter().any(|x| x.id == *id && x.site == new.site)) {
            Some(id) => id,
            None if all.len() >= MAX_SETUPS => return Err(Error::Invalid("too many setups")),
            None => new_id()?,
        };
        let setup = Setup { id, site: new.site, path: new.path, name, spec: new.spec, when: now };
        s.put_setup(&setup)?;
        Ok(json!(setup))
    })
}

/// Forgets one setup of a site, or with no `id` all of them.
pub(crate) fn remove(store: &Store, site: &str, id: Option<&str>) -> Result<Value> {
    store.write(|s| {
        for setup in s.setups()?.iter().filter(|x| x.site == site && id.is_none_or(|id| x.id == id)) {
            s.drop_setup(&setup.id)?;
        }
        Ok(Value::Null)
    })
}
