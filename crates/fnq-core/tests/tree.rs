//! Folders inside folders.

use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::store::{Record, Store};
use fnq_core::{Error, Result};
use serde_json::{Value, json};

struct Env {
    dir: tempfile::TempDir,
    store: Store,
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
}

fn open(dir: &Path) -> Store {
    Store::open(&dir.join("t.fnq"), [7; 32].into()).unwrap()
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        Env { dir, store }
    }
    fn call(&self, v: Value) -> Result<Value> {
        handle(&self.store, serde_json::from_value::<Request>(v).unwrap(), self)
    }
    fn folder(&self, name: &str, parent: Option<&str>) -> String {
        self.call(json!({"op": "folder_create", "name": name, "parent": parent})).unwrap()["id"].as_str().unwrap().into()
    }
    fn put(&self, id: &str, parent: Option<&str>) -> Result<Value> {
        self.call(json!({"op": "folder_move", "id": id, "parent": parent}))
    }
    /// All folders as one text, each inside the brackets of its parent.
    fn tree(&self) -> String {
        let all = self.call(json!({"op": "folder_list", "offset": 0})).unwrap()["folders"].as_array().unwrap().clone();
        fn part(all: &[Value], parent: &Value) -> String {
            let inside = all.iter().filter(|f| f["parent"] == *parent);
            inside.map(|f| {
                let deeper = part(all, &f["id"]);
                format!("{}{}", f["name"].as_str().unwrap(), if deeper.is_empty() { deeper } else { format!("({deeper})") })
            }).collect::<Vec<_>>().join(" ")
        }
        let tree = part(&all, &Value::Null);
        // The list itself is in the order in which one reads the tree.
        let read: Vec<&str> = tree.split(['(', ')', ' ']).filter(|n| !n.is_empty()).collect();
        assert_eq!(read, all.iter().map(|f| f["name"].as_str().unwrap()).collect::<Vec<_>>());
        tree
    }
}

#[test]
fn folders_lie_in_folders_to_any_depth() {
    let mut env = Env::new();
    let study = env.folder("study", None);
    env.folder("work", None);
    let uni = env.folder("uni", Some(&study));
    let maths = env.folder("maths", Some(&uni));
    env.folder("school", Some(&study));
    let mut deepest = maths;
    for name in ["a", "b", "c"] {
        deepest = env.folder(name, Some(&deepest));
    }
    env.store = open(env.dir.path());
    assert_eq!(env.tree(), "study(uni(maths(a(b(c)))) school) work");
    assert!(matches!(env.call(json!({"op": "folder_create", "name": "x", "parent": "nobody"})), Err(Error::NotFound)));
}

#[test]
fn a_folder_moves_with_everything_inside_but_never_into_itself() {
    let env = Env::new();
    let (study, work) = (env.folder("study", None), env.folder("work", None));
    let uni = env.folder("uni", Some(&study));
    let maths = env.folder("maths", Some(&uni));
    env.put(&uni, Some(&work)).unwrap();
    assert_eq!(env.tree(), "study work(uni(maths))");
    for (what, to) in [(&uni, &uni), (&uni, &maths), (&work, &maths)] {
        assert!(matches!(env.put(what, Some(to)), Err(Error::Invalid(_))));
    }
    assert!(matches!(env.put(&uni, Some("nobody")), Err(Error::NotFound)));
    env.put(&uni, None).unwrap();
    assert_eq!(env.tree(), "study work uni(maths)", "it comes last among the others");
    // The order counts among folders that lie side by side.
    env.call(json!({"op": "folder_reorder", "ids": [uni, study, work]})).unwrap();
    assert_eq!(env.tree(), "uni(maths) study work");
    // Other changes leave it where it is.
    env.call(json!({"op": "folder_update", "id": maths, "name": "algebra", "color": "red"})).unwrap();
    env.call(json!({"op": "item_add_site", "folder": maths, "title": "t", "url": "https://a.example"})).unwrap();
    assert_eq!(env.tree(), "uni(algebra) study work");
}

#[test]
fn a_deleted_folder_leaves_those_inside_in_its_place() {
    let env = Env::new();
    let study = env.folder("study", None);
    let uni = env.folder("uni", Some(&study));
    env.folder("school", Some(&study));
    let maths = env.folder("maths", Some(&uni));
    env.folder("physics", Some(&uni));
    env.folder("algebra", Some(&maths));
    env.call(json!({"op": "folder_delete", "id": uni})).unwrap();
    assert_eq!(env.tree(), "study(maths(algebra) physics school)");
    env.call(json!({"op": "folder_delete", "id": study})).unwrap();
    assert_eq!(env.tree(), "maths(algebra) physics school");
}

#[test]
fn a_folder_whose_parent_is_missing_or_goes_in_a_circle_is_still_shown() {
    let env = Env::new();
    let gone = env.folder("gone", None);
    let uni = env.folder("uni", Some(&gone));
    env.folder("maths", Some(&uni));
    env.store.delete(&gone).unwrap(); // as a damaged file or another version could leave it
    assert_eq!(env.tree(), "uni(maths)");
    let Record::Folder(mut folder) = env.store.get(&uni).unwrap() else { panic!("not a folder") };
    folder.parent = Some(uni.clone());
    env.store.put(&uni, &Record::Folder(folder)).unwrap();
    assert_eq!(env.tree(), "uni(maths)");
    env.put(&uni, None).unwrap();
    assert_eq!(env.tree(), "uni(maths)");
    // A longer ring is cut at one place, wherever that is.
    let (a, b) = (env.folder("a", None), env.folder("b", None));
    env.folder("c", Some(&b));
    for (id, parent) in [(&a, &b), (&b, &a)] {
        let Record::Folder(mut folder) = env.store.get(id).unwrap() else { panic!("not a folder") };
        folder.parent = Some(parent.clone());
        env.store.put(id, &Record::Folder(folder)).unwrap();
    }
    assert!(["uni(maths) a(b(c))", "uni(maths) b(c a)", "uni(maths) b(a c)"].contains(&env.tree().as_str()), "{}", env.tree());
}

#[test]
fn an_older_fnq_that_writes_a_folder_again_leaves_it_in_its_place() {
    let env = Env::new();
    let study = env.folder("study", None);
    let uni = env.folder("uni", Some(&study));
    // It writes the folder without a parent, and knows nothing of what else there is.
    let db = rusqlite::Connection::open(env.dir.path().join("t.fnq")).unwrap();
    db.execute_batch("CREATE TEMP TABLE kept AS SELECT * FROM nests").unwrap();
    let Record::Folder(mut folder) = env.store.get(&uni).unwrap() else { panic!("not a folder") };
    (folder.parent, folder.name) = (None, "university".into());
    env.store.put(&uni, &Record::Folder(folder)).unwrap();
    db.execute_batch("INSERT OR REPLACE INTO nests SELECT * FROM kept").unwrap();
    assert_eq!(env.tree(), "study(university)");
    // The other way round, a folder that it deleted leaves nothing in the way.
    db.execute("DELETE FROM records WHERE id = ?1", [&study]).unwrap();
    assert_eq!(env.tree(), "university");
}
