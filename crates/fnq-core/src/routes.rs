//! Which folder the links of a site go to, when another program opens them.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::{Host, Url};

use crate::api::get_folder;
use crate::lock::Closed;
use crate::store::Store;
use crate::{Error, Result};

const MAX_SITES: usize = 200;

/// What is kept for one folder.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Sites(Vec<String>);

/// The rules of the folders that are still there. An older fnq deletes a folder without knowing of its rules.
fn rules(store: &Store) -> Result<HashMap<String, Sites>> {
    let mut all = store.by_folder::<Sites>("routes")?;
    let there: HashSet<String> = store.folders()?.into_iter().map(|f| f.id).collect();
    all.retain(|id, _| there.contains(id));
    Ok(all)
}

/// The name of a site as rules know it: small letters, no `www.`. `None` if the text names none.
fn site(text: &str) -> Option<String> {
    let text = text.trim();
    let url = if text.contains("://") { Url::parse(text) } else { Url::parse(&format!("https://{text}")) }.ok()?;
    host(&url)
}

fn host(url: &Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.trim_end_matches('.');
    let host = host.strip_prefix("www.").unwrap_or(host);
    // A single word is a whole top domain, and not a site. The computer itself is the one of its kind.
    let whole = host.split('.').all(|label| !label.is_empty()) && (host.contains('.') || host.starts_with('[') || host == "localhost");
    whole.then(|| host.to_owned())
}

/// The folder that has exactly this site.
pub(crate) fn holder(store: &Store, text: &str) -> Result<Option<String>> {
    let Some(site) = site(text) else { return Ok(None) };
    Ok(rules(store)?.into_iter().find(|(_, sites)| sites.0.contains(&site)).map(|(id, _)| id))
}

/// Gives a site to a folder, or takes its rule away.
pub(crate) fn set(store: &Store, text: &str, folder: Option<&str>) -> Result<Value> {
    let site = site(text).ok_or(Error::Invalid("not a site"))?;
    store.write(|s| {
        if let Some(id) = folder {
            get_folder(s, id)?;
        }
        let mut all = s.by_folder::<Sites>("routes")?;
        if let Some(id) = folder {
            all.entry(id.to_owned()).or_default();
        }
        for (id, mut sites) in all {
            let had = sites.0.contains(&site);
            let gets = folder == Some(id.as_str());
            if had == gets {
                continue;
            }
            if gets {
                if sites.0.len() >= MAX_SITES {
                    return Err(Error::Invalid("too many sites for one folder"));
                }
                sites.0.push(site.clone());
            } else {
                sites.0.retain(|other| *other != site);
            }
            s.put_by_folder("routes", &id, (!sites.0.is_empty()).then_some(&sites))?;
        }
        Ok(Value::Null)
    })
}

/// The rules, without those of shut folders.
pub(crate) fn list(store: &Store, closed: &Closed) -> Result<Value> {
    let mut all: Vec<(String, String)> = rules(store)?
        .into_iter()
        .filter(|(id, _)| !closed.folder(id))
        .flat_map(|(id, sites)| sites.0.into_iter().map(move |site| (site, id.clone())))
        .collect();
    all.sort();
    Ok(json!({ "routes": all.into_iter().map(|(site, folder)| json!({ "site": site, "folder": folder })).collect::<Vec<_>>() }))
}

/// The folder for an address: the rule of the closest site. A shut folder is named too, so that it can be asked for.
pub(crate) fn find(store: &Store, closed: &Closed, address: &str) -> Result<Value> {
    let Some(url) = Url::parse(address).ok() else { return Ok(Value::Null) };
    let Some(mut name) = host(&url) else { return Ok(Value::Null) };
    let all = rules(store)?;
    loop {
        if let Some((id, _)) = all.iter().find(|(_, sites)| sites.0.contains(&name)) {
            return Ok(json!({ "folder": id, "shut": closed.folder(id) }));
        }
        // The parts of a number are no sites of their own.
        match name.split_once('.') {
            Some((_, rest)) if rest.contains('.') && matches!(url.host(), Some(Host::Domain(_))) => name = rest.to_owned(),
            _ => return Ok(Value::Null),
        }
    }
}
