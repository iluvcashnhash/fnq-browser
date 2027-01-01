//! Servers that tabs with a mask may go through. They hold keys, so a page of fnq gets their names and never the rest.

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use crate::store::Store;
use crate::{Error, Result, new_id};

const MAX_SERVERS: usize = 500;
const MAX_NAME: usize = 80;
const MAX_LABEL: usize = 40;
/// Longer than any with its keys. The tunnel takes no more either.
const MAX_BYTES: usize = 60 * 1024;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewServer {
    name: String,
    /// The kind of it in words for people.
    label: String,
    /// Whether somebody on the way could read along.
    open: bool,
    /// As `tunnel/server.go` wants it, which checks every field.
    server: Map<String, Value>,
}

#[derive(Serialize, Deserialize)]
struct Server {
    id: String,
    name: String,
    label: String,
    open: bool,
    added: i64,
    server: Map<String, Value>,
}

fn place(id: &str) -> String {
    format!("server:{id}")
}

fn named(name: &str, most: usize) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > most || name.chars().any(char::is_control) {
        return Err(Error::Invalid("the name of a server"));
    }
    Ok(name.into())
}

fn put(s: &Store, server: &Server) -> Result<()> {
    let plain = Zeroizing::new(serde_json::to_vec(server)?);
    let blob = s.seal(place(&server.id).as_bytes(), &plain)?;
    s.db().execute("INSERT INTO servers (id, sealed) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET sealed = excluded.sealed", params![server.id, blob])?;
    Ok(())
}

/// What a newer fnq has put there and this one does not know stays untouched and is left out.
fn all(s: &Store) -> Result<Vec<Server>> {
    let mut query = s.db().prepare_cached("SELECT id, sealed FROM servers")?;
    let rows = query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
    let mut all: Vec<Server> = rows
        .map(|row| {
            let (id, blob) = row?;
            Ok(serde_json::from_slice(&s.unseal_part(place(&id).as_bytes(), &blob)?).ok())
        })
        .filter_map(Result::transpose)
        .collect::<Result<_>>()?;
    all.sort_by(|a, b| a.added.cmp(&b.added).then_with(|| a.id.cmp(&b.id)));
    Ok(all)
}

pub fn list(store: &Store) -> Result<Value> {
    let all = all(store)?;
    Ok(json!({ "servers": all.iter().map(|s| json!({ "id": s.id, "name": s.name, "label": s.label, "open": s.open })).collect::<Vec<_>>() }))
}

/// Adds servers, all of them or none.
pub fn add(store: &Store, servers: Vec<NewServer>, now: i64) -> Result<Value> {
    if servers.is_empty() {
        return Err(Error::Invalid("no server"));
    }
    store.write(|s| {
        if all(s)?.len() + servers.len() > MAX_SERVERS {
            return Err(Error::Invalid("too many servers"));
        }
        let mut ids = Vec::new();
        for (n, new) in servers.into_iter().enumerate() {
            let text = |key| new.server.get(key).and_then(Value::as_str).is_some_and(|v| !v.is_empty());
            if !text("kind") || !text("host") || serde_json::to_vec(&new.server)?.len() > MAX_BYTES {
                return Err(Error::Invalid("a server"));
            }
            let server = Server { id: new_id()?, name: named(&new.name, MAX_NAME)?, label: named(&new.label, MAX_LABEL)?, open: new.open, added: now + n as i64, server: new.server };
            put(s, &server)?;
            ids.push(server.id);
        }
        Ok(json!({ "ids": ids }))
    })
}

pub fn rename(store: &Store, id: &str, name: &str) -> Result<Value> {
    store.write(|s| {
        let mut server = all(s)?.into_iter().find(|x| x.id == id).ok_or(Error::NotFound)?;
        server.name = named(name, MAX_NAME)?;
        put(s, &server)?;
        Ok(json!({}))
    })
}

pub fn remove(store: &Store, id: &str) -> Result<Value> {
    if store.db().execute("DELETE FROM servers WHERE id = ?1", [id])? == 0 {
        return Err(Error::NotFound);
    }
    Ok(json!({}))
}

/// The whole server with its keys, as one line. Only for the program of the tunnel, and for no page.
pub fn for_tunnel(store: &Store, id: &str) -> Result<Zeroizing<Vec<u8>>> {
    let blob: Option<Vec<u8>> = store.db().query_row("SELECT sealed FROM servers WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    let server: Server = serde_json::from_slice(&store.unseal_part(place(id).as_bytes(), &blob.ok_or(Error::NotFound)?)?)?;
    Ok(Zeroizing::new(serde_json::to_vec(&server.server)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("data.fnq"), Zeroizing::new([7; 32])).unwrap();
        (dir, store)
    }
    fn new(name: &str) -> NewServer {
        serde_json::from_value(json!({ "name": name, "label": "VLESS Reality", "open": false, "server": { "kind": "vless", "host": "a.example", "port": 443, "user": "a secret" } })).unwrap()
    }

    #[test]
    fn a_page_sees_names_and_no_keys() {
        let (dir, store) = store();
        let ids = add(&store, vec![new("One"), new(" Two ")], 5).unwrap();
        let seen = list(&store).unwrap();
        assert_eq!(seen["servers"][1]["name"], "Two");
        assert!(!seen.to_string().contains("secret") && !seen.to_string().contains("a.example"));
        let id = ids["ids"][0].as_str().unwrap();
        assert!(String::from_utf8(for_tunnel(&store, id).unwrap().to_vec()).unwrap().contains("a secret"));
        rename(&store, id, "First").unwrap();
        assert_eq!(list(&store).unwrap()["servers"][0]["name"], "First");
        drop(store);
        for file in std::fs::read_dir(dir.path()).unwrap().flatten().filter(|f| f.path().is_file()) {
            let bytes = std::fs::read(file.path()).unwrap();
            assert!(!bytes.windows(8).any(|w| w == b"a secret"), "{:?}", file.path());
        }
    }

    #[test]
    fn one_bad_server_keeps_all_out() {
        let (_dir, store) = store();
        let mut bad = new("Bad");
        bad.server.remove("host");
        assert!(add(&store, vec![new("Good"), bad], 1).is_err());
        assert!(add(&store, vec![new("\n")], 1).is_err());
        assert!(add(&store, vec![], 1).is_err());
        assert_eq!(list(&store).unwrap()["servers"], json!([]));
    }

    #[test]
    fn what_is_removed_is_gone() {
        let (_dir, store) = store();
        let ids = add(&store, vec![new("One")], 1).unwrap();
        let id = ids["ids"][0].as_str().unwrap();
        remove(&store, id).unwrap();
        assert!(matches!(remove(&store, id), Err(Error::NotFound)));
        assert!(matches!(for_tunnel(&store, id), Err(Error::NotFound)));
        assert!(matches!(rename(&store, id, "x"), Err(Error::NotFound)));
    }
}
