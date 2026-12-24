//! Bookmarks, their groups, repositories and vaults in a folder.

use std::cell::RefCell;
use std::path::{Path, PathBuf};

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::XChaCha20Poly1305;
use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::shelf::{Vault, repo_of};
use fnq_core::store::Store;
use fnq_core::{Error, Result};
use serde_json::{Value, json};

struct Env {
    dir: tempfile::TempDir,
    store: Store,
    opened: RefCell<Vec<String>>,
}

impl Desktop for Env {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(None)
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        7
    }
    fn vaults(&self) -> Result<Vec<Vault>> {
        Ok(vec![Vault { id: "ab12".into(), name: "Notes".into() }])
    }
    fn open_vault(&self, id: &str) -> Result<()> {
        self.opened.borrow_mut().push(id.into());
        Ok(())
    }
}

fn open(dir: &Path) -> Store {
    Store::open(&dir.join("t.fnq"), [7; 32].into()).unwrap()
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        Env { dir, store, opened: RefCell::default() }
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), self)
    }
    fn ok(&self, v: Value) -> Value {
        self.call(v).unwrap()
    }
    fn folder(&self, name: &str) -> String {
        id(&self.ok(json!({"op": "folder_create", "name": name})))
    }
    fn group(&self, folder: &str, name: &str) -> String {
        id(&self.ok(json!({"op": "shelf_group_add", "folder": folder, "name": name})))
    }
    fn add(&self, folder: &str, group: Option<&str>, kind: &str, url: &str) -> Value {
        self.ok(json!({"op": "shelf_add", "folder": folder, "group": group, "links": [{"title": "", "url": url, "kind": kind}]}))
    }
    /// Adds a bookmark and answers its id.
    fn mark(&self, folder: &str, group: Option<&str>, url: &str) -> String {
        id(&self.add(folder, group, "bookmark", url)["added"][0])
    }
    fn entries(&self, folder: Option<&str>) -> Vec<Value> {
        let (mut all, mut offset) = (Vec::new(), json!(0));
        while !offset.is_null() {
            let page = self.ok(json!({"op": "shelf_list", "folder": folder, "offset": offset}));
            assert!(page.to_string().len() < 1_000_000);
            all.extend(page["entries"].as_array().unwrap().clone());
            offset = page["next"].clone();
        }
        all
    }
    fn things(&self, folder: &str) -> Vec<Value> {
        self.entries(Some(folder)).into_iter().filter(|e| e["type"] == "thing").collect()
    }
    /// The ids of the bookmarks in one group, in their order.
    fn inside(&self, folder: &str, group: Option<&str>) -> Vec<String> {
        self.things(folder).iter().filter(|t| t["what"]["group"] == json!(group)).map(id).collect()
    }
    fn groups(&self, folder: &str) -> Vec<String> {
        self.entries(Some(folder)).iter().filter(|e| e["type"] == "group").map(id).collect()
    }
}

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().into()
}

#[test]
fn bookmarks_and_groups_stay_and_are_not_readable_on_disk() {
    let mut env = Env::new();
    let f = env.folder("Work");
    let g = env.group(&f, " SECRETGROUP ");
    let m = env.mark(&f, Some(&g), "https://secretsite.example/a");
    assert_eq!(env.things(&f)[0]["title"], "secretsite.example", "without a title the site is the title");
    env.ok(json!({"op": "shelf_group_edit", "id": g, "name": "Articles", "folded": true}));
    for entry in std::fs::read_dir(env.dir.path()).unwrap() {
        let bytes = std::fs::read(entry.unwrap().path()).unwrap();
        assert!(!bytes.windows(10).any(|w| w == b"secretsite" || w == b"SECRETGROU"));
    }
    env.store = open(env.dir.path());
    let group = &env.entries(Some(&f))[0];
    assert_eq!((&group["name"], &group["folded"]), (&json!("Articles"), &json!(true)));
    assert_eq!(env.inside(&f, Some(&g)), [m]);
}

#[test]
fn an_address_lies_in_a_folder_once() {
    let env = Env::new();
    let (f, other) = (env.folder("Work"), env.folder("Home"));
    let g = env.group(&f, "Articles");
    let first = env.mark(&f, Some(&g), "https://example.com");
    let again = env.add(&f, None, "bookmark", "https://EXAMPLE.com/");
    assert_eq!((again["added"].as_array().unwrap().len(), id(&again["known"][0]), &again["known"][0]["what"]["group"]), (0, first, &json!(g)));
    env.mark(&other, None, "https://example.com"); // another folder has its own

    // Repositories and bookmarks count together, however the address is written.
    let repo = env.add(&f, Some(&g), "repo", "https://www.github.com/Rust-Lang/rust.git");
    assert_eq!((&repo["added"][0]["title"], &repo["added"][0]["what"]), (&json!("Rust-Lang/rust"), &json!({"kind": "repo", "url": "https://github.com/Rust-Lang/rust"})));
    assert_eq!(env.add(&f, None, "bookmark", "https://github.com/rust-lang/rust/")["known"][0]["what"]["kind"], "repo");
    assert_eq!(env.things(&f).len(), 2);

    // Without a wish the address decides.
    let auto = |url: &str| env.add(&other, None, "auto", url)["added"][0]["what"]["kind"].clone();
    assert_eq!((auto("https://github.com/a/b"), auto("https://github.com/a/b/issues")), (json!("repo"), json!("bookmark")));

    // Twice in one request, and next to what cannot be kept.
    let mixed = env.ok(json!({"op": "shelf_add", "folder": f, "group": null, "links": [
        {"title": "A", "url": "https://a.example", "kind": "bookmark"}, {"title": "A", "url": "https://a.example/", "kind": "bookmark"},
        {"title": "x", "url": "javascript:alert(1)", "kind": "bookmark"}, {"title": "x", "url": "https://me:pw@b.example", "kind": "bookmark"},
        {"title": "x", "url": "https://github.com/rust-lang/rust/issues", "kind": "repo"}]}));
    assert_eq!((mixed["added"].as_array().unwrap().len(), mixed["refused"].as_u64()), (1, Some(3)));
}

#[test]
fn what_a_repository_is() {
    for yes in ["https://github.com/a/b", "http://www.github.com/a/b/", "https://github.com/a/b.git", "https://github.com/a/b?tab=readme-ov-file"] {
        assert_eq!(repo_of(yes).as_deref(), Some("https://github.com/a/b"), "{yes}");
    }
    for no in ["https://github.com/a", "https://github.com/a/b/issues", "https://github.com/settings/profile", "https://github.com/a/b#x", "https://gitlab.com/a/b",
        "https://github.com.evil.example/a/b", "https://github.com/a/b?q=1", "https://github.com/a/..", "https://github.com/a%20/b", "https://github.com:8443/a/b"] {
        assert_eq!(repo_of(no), None, "{no}");
    }
}

#[test]
fn a_bookmark_gets_another_name_address_and_kind() {
    let env = Env::new();
    let f = env.folder("Work");
    let g = env.group(&f, "Code");
    let (a, b) = (env.mark(&f, Some(&g), "https://github.com/a/b"), env.mark(&f, None, "https://b.example"));
    let edit = |id: &str, title: &str, url: Value| env.call(json!({"op": "shelf_edit", "id": id, "title": title, "url": url}));
    assert_eq!(edit(&b, " New ", Value::Null).unwrap()["title"], "New");
    assert_eq!(edit(&b, "New", json!("https://c.example")).unwrap()["what"]["url"], "https://c.example/");
    assert!(matches!(edit(&b, "New", json!("https://github.com/A/B")), Err(Error::NameTaken)));
    assert!(matches!(edit(&b, "New", json!("file:///etc")), Err(Error::Invalid(_))));
    assert!(matches!(edit(&b, " ", Value::Null), Err(Error::Invalid(_))));

    let turn = |id: &str| env.call(json!({"op": "shelf_turn", "id": id}));
    assert_eq!(turn(&a).unwrap()["what"], json!({"kind": "repo", "url": "https://github.com/a/b"}));
    assert!(matches!(edit(&a, "x", json!("https://c.example/x")), Err(Error::Invalid(_))), "a repository keeps the address of one");
    assert_eq!(turn(&a).unwrap()["what"], json!({"kind": "bookmark", "url": "https://github.com/a/b", "group": null}));
    assert!(matches!(turn(&b), Err(Error::Invalid(_))));
}

#[test]
fn bookmarks_are_ordered_inside_groups_and_between_them() {
    let env = Env::new();
    let f = env.folder("Work");
    let (g, h) = (env.group(&f, "One"), env.group(&f, "Two"));
    let [a, b, c, d] = ["a", "b", "c", "d"].map(|n| env.mark(&f, Some(&g), &format!("https://{n}.example")));
    let order = |places: Value| env.call(json!({"op": "shelf_order", "folder": f, "places": places}));
    order(json!([{"id": c, "group": g}, {"id": a, "group": g}])).unwrap(); // the page did not show the others
    assert_eq!(env.inside(&f, Some(&g)), [c.clone(), b.clone(), a.clone(), d.clone()]);
    order(json!([{"id": d, "group": h}, {"id": b, "group": h}, {"id": a, "group": null}])).unwrap();
    assert_eq!((env.inside(&f, Some(&h)), env.inside(&f, None)), (vec![d, b.clone()], vec![a.clone()]));

    // A group of another folder is none, and then nothing at all moves.
    let foreign = env.group(&env.folder("Home"), "Other");
    assert!(matches!(order(json!([{"id": a, "group": h}, {"id": b, "group": foreign}])), Err(Error::NotFound)));
    assert_eq!(env.inside(&f, None), [a]);

    env.ok(json!({"op": "shelf_group_order", "folder": f, "ids": [h, g]}));
    assert_eq!(env.groups(&f), [h, g]);
}

#[test]
fn a_removed_group_frees_its_bookmarks_and_comes_back_with_them() {
    let env = Env::new();
    let f = env.folder("Work");
    let (g, h) = (env.group(&f, "One"), env.group(&f, "Two"));
    let (a, b) = (env.mark(&f, Some(&g), "https://a.example"), env.mark(&f, Some(&g), "https://b.example"));
    env.ok(json!({"op": "shelf_group_remove", "id": g}));
    assert_eq!((env.groups(&f), env.inside(&f, None)), (vec![h.clone()], vec![a.clone(), b.clone()]));
    env.ok(json!({"op": "shelf_restore", "ids": [a, b, g]}));
    assert_eq!((env.groups(&f), env.inside(&f, Some(&g))), (vec![g, h], vec![a, b]));
}

#[test]
fn what_was_removed_or_moved_can_be_put_back() {
    let env = Env::new();
    let (f, to) = (env.folder("Work"), env.folder("Home"));
    let g = env.group(&f, "One");
    let [a, b, c] = ["a", "b", "c"].map(|n| env.mark(&f, Some(&g), &format!("https://{n}.example")));
    env.ok(json!({"op": "shelf_remove", "ids": [b]}));
    assert_eq!(env.inside(&f, Some(&g)), [a.clone(), c.clone()]);
    env.ok(json!({"op": "shelf_restore", "ids": [b]}));
    assert_eq!(env.inside(&f, Some(&g)), [a.clone(), b.clone(), c.clone()]);

    // The other folder has one of them already.
    let twin = env.mark(&to, None, "https://b.example");
    env.ok(json!({"op": "shelf_move", "ids": [a, b], "to": to}));
    assert_eq!((env.inside(&f, Some(&g)), env.inside(&to, None)), (vec![c.clone()], vec![twin.clone(), a.clone()]));
    env.ok(json!({"op": "shelf_restore", "ids": [a, b]}));
    assert_eq!((env.inside(&f, Some(&g)), env.inside(&to, None)), (vec![a.clone(), b.clone(), c.clone()], vec![twin]));

    // Meanwhile the group has gone, or the address is there again.
    env.ok(json!({"op": "shelf_remove", "ids": [a, b, c]}));
    env.ok(json!({"op": "shelf_group_remove", "id": g}));
    let new = env.mark(&f, None, "https://b.example");
    env.ok(json!({"op": "shelf_restore", "ids": [a, b, "nobody"]}));
    assert_eq!(env.inside(&f, None), [a.clone(), new]);
    env.ok(json!({"op": "folder_delete", "id": f}));
    env.ok(json!({"op": "shelf_restore", "ids": [c]}));
    assert!(env.entries(None).iter().all(|e| e["folder"] == json!(to)));
}

#[test]
fn a_deleted_folder_takes_its_shelves_along_and_no_other() {
    let env = Env::new();
    let (f, to) = (env.folder("Work"), env.folder("Home"));
    env.mark(&f, Some(&env.group(&f, "One")), "https://a.example");
    let stays = env.mark(&to, None, "https://a.example");
    env.ok(json!({"op": "folder_delete", "id": f}));
    assert_eq!(env.entries(None).iter().map(id).collect::<Vec<_>>(), [stays]);
    for v in [
        json!({"op": "shelf_add", "folder": f, "group": null, "links": []}),
        json!({"op": "shelf_group_add", "folder": f, "name": "x"}),
        json!({"op": "shelf_group_remove", "id": "nobody"}),
    ] {
        assert!(matches!(env.call(v), Err(Error::NotFound)));
    }
}

#[test]
fn a_folder_keeps_thousands_of_bookmarks() {
    let env = Env::new();
    let f = env.folder("Work");
    let links = |from: usize| (from..from + 2_500).map(|n| json!({"title": "A name that is rather long ".repeat(4), "url": format!("https://example.com/{n}?{}", "x".repeat(150)), "kind": "bookmark"})).collect::<Vec<_>>();
    for from in [0, 2_500] {
        let out = env.ok(json!({"op": "shelf_add", "folder": f, "group": null, "links": links(from)}));
        assert_eq!(out["ids"].as_array().unwrap().len(), 2_500);
        assert!(out.to_string().len() < 1_000_000);
    }
    let all = env.things(&f);
    assert_eq!(all.len(), 5_000);
    assert!(all[4_999]["what"]["url"].as_str().unwrap().starts_with("https://example.com/4999?"));
    // The rest of the folder is not disturbed.
    env.ok(json!({"op": "item_add_site", "folder": f, "title": "t", "url": "https://tab.example"}));
}

#[test]
fn bookmarks_are_found_by_name_and_address() {
    let env = Env::new();
    let f = env.folder("Work");
    env.ok(json!({"op": "shelf_add", "folder": f, "group": null, "links": [
        {"title": "Ёлка и снег", "url": "https://one.example/tree", "kind": "bookmark"}, {"title": "Tree", "url": "https://two.example", "kind": "bookmark"}]}));
    let find = |q: &str| env.ok(json!({"op": "shelf_find", "query": q}))["things"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(find("tree"), ["Tree", "Ёлка и снег"]);
    assert_eq!(find("елка one"), ["Ёлка и снег"]);
    assert!(find(" ").is_empty() && find("nothing").is_empty());
    assert!(find("елка two").is_empty(), "every word has to fit");
}

#[test]
fn a_vault_is_chosen_from_obsidians_list_and_opened() {
    let env = Env::new();
    let f = env.folder("Work");
    assert_eq!(env.ok(json!({"op": "obsidian_list"}))["vaults"], json!([{"id": "ab12", "name": "Notes"}]));
    let add = |vault: &str| env.call(json!({"op": "obsidian_add", "folder": f, "vault": vault}));
    let made = add("ab12").unwrap()["added"][0].clone();
    assert_eq!((&made["title"], &made["what"]), (&json!("Notes"), &json!({"kind": "vault", "vault": "ab12"})));
    assert_eq!(add("ab12").unwrap()["known"][0]["id"], made["id"]);
    assert!(matches!(add("../x"), Err(Error::NotFound)));
    env.ok(json!({"op": "shelf_open", "id": made["id"]}));
    assert_eq!(*env.opened.borrow(), ["ab12"]);
    let site = env.mark(&f, None, "https://a.example");
    assert!(matches!(env.call(json!({"op": "shelf_open", "id": site})), Err(Error::Invalid(_))));
}

#[test]
fn what_a_newer_fnq_keeps_there_is_left_alone() {
    let env = Env::new();
    let f = env.folder("Work");
    env.mark(&f, None, "https://a.example");
    let odd = json!({"type": "thing", "id": "odd", "folder": f, "title": "Lecture", "order": 0, "created": 1, "what": {"kind": "event", "calendar": "x"}}).to_string();
    let nonce = [1; 24];
    let sealed = XChaCha20Poly1305::new((&[7; 32]).into()).encrypt((&nonce).into(), Payload { msg: odd.as_bytes(), aad: b"shelf:odd" }).unwrap();
    let db = rusqlite::Connection::open(env.dir.path().join("t.fnq")).unwrap();
    db.execute("INSERT INTO shelves (id, sealed) VALUES ('odd', ?1)", [[nonce.as_slice(), &sealed].concat()]).unwrap();
    assert_eq!(env.things(&f).len(), 1);
    env.mark(&f, None, "https://b.example");
    env.ok(json!({"op": "shelf_remove", "ids": ["odd"]}));
    let left: i64 = db.query_row("SELECT count(*) FROM shelves WHERE id = 'odd'", [], |r| r.get(0)).unwrap();
    assert_eq!((env.things(&f).len(), left), (2, 1));
}
