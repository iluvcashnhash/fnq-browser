//! Pairing and exchanging over a real connection, with a made-up computer on this one.

mod common;

use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use common::{KEY, code_of, made, open, text};
use fnq_core::backup::{self, Order};
use fnq_core::store::Store;
use fnq_core::vault::{new_recovery, recovery_public};
use fnq_meet::{Answer, Error, Link, Report};
use fnq_phone::{Core, Failure, new_key, take_copy};
use serde_json::{Value, json};

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

/// A computer that listens. `break_first` connections end before they have said a word.
struct Desk {
    address: String,
    listener: TcpListener,
    data: std::path::PathBuf,
}

impl Desk {
    fn new(dir: &Path) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        Desk { address: listener.local_addr().unwrap().to_string(), listener, data: dir.join("data.fnq") }
    }

    fn store(&self) -> Store {
        Store::open(&self.data, KEY.into()).unwrap()
    }

    fn invite(&self, addresses: Vec<String>) -> (Link, String) {
        Link::invite(&self.store(), "Desk", addresses, now()).unwrap()
    }

    /// Answers this many connections, one after another.
    fn serve(self, mut link: Link, connections: usize, answer: Answer) -> JoinHandle<(Self, Vec<Result<Report, Error>>)> {
        thread::spawn(move || {
            let store = self.store();
            let done = (0..connections).map(|_| link.serve(self.listener.accept().unwrap().0, &store, now(), |_| answer)).collect();
            (self, done)
        })
    }
}

fn folders(core: &Core) -> Vec<String> {
    let all = made(core, json!({"op": "folder_list"}));
    all["folders"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap().to_owned()).collect()
}

fn code(failure: Result<impl Sized, Failure>) -> String {
    code_of(failure.err().expect("it must fail"))
}

#[test]
fn a_phone_is_paired_exchanges_again_undoes_and_forgets() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let phone = Core::open(text(here.path()), new_key()).unwrap();
    let computer = open(there.path(), KEY);
    made(&phone, json!({"op": "folder_create", "name": "From the phone"}));
    made(&computer, json!({"op": "folder_create", "name": "From the computer"}));

    let desk = Desk::new(there.path());
    // The first address leads nowhere, as after a move to another network.
    let (link, text) = desk.invite(vec!["127.0.0.1:1".into(), "no-such-name.invalid:9".into(), desk.address.clone()]);
    let serving = desk.serve(link, 1, Answer::Remove);
    let first = phone.pair(format!(" {text}\n"), "Pocket".into()).unwrap();
    assert_eq!((first.name.as_str(), first.added, first.removed), ("Desk", 1, 0));
    let (desk, done) = serving.join().unwrap();
    assert_eq!(done[0].as_ref().unwrap().name, "Pocket");
    let both = ["From the computer", "From the phone"].map(String::from);
    for core in [&phone, &computer] {
        let mut names = folders(core);
        names.sort();
        assert_eq!(names, both);
    }
    let known = phone.computers().unwrap();
    assert_eq!((known.len(), known[0].name.as_str(), &known[0].id), (1, "Desk", &first.computer));
    assert!(known[0].seen > 0);

    // Later the computer listens for the phones that it knows.
    made(&computer, json!({"op": "folder_create", "name": "Later"}));
    let serving = desk.serve(Link::listen("Desk"), 1, Answer::Remove);
    assert_eq!(phone.exchange(first.computer.clone()).unwrap().added, 1);
    serving.join().unwrap();
    assert!(folders(&phone).contains(&"Later".into()));

    assert_eq!(phone.undo_exchange().unwrap().removed, 1);
    assert!(!folders(&phone).contains(&"Later".into()));
    assert!(folders(&computer).contains(&"Later".into()), "undoing is only for the phone");

    phone.forget_computer(first.computer.clone()).unwrap();
    assert!(phone.computers().unwrap().is_empty());
    assert_eq!(code(phone.exchange(first.computer)), "not_found");
}

#[test]
fn a_connection_that_breaks_is_tried_again() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let phone = Core::open(text(here.path()), new_key()).unwrap();
    made(&open(there.path(), KEY), json!({"op": "folder_create", "name": "A"}));
    let desk = Desk::new(there.path());
    let (link, text) = desk.invite(vec![desk.address.clone()]);
    let serving = thread::spawn(move || {
        // It hears the first bytes and hangs up.
        let (mut stream, _) = desk.listener.accept().unwrap();
        stream.read_exact(&mut [0; 8]).unwrap();
        drop(stream);
        desk.serve(link, 1, Answer::Remove).join().unwrap()
    });
    assert_eq!(phone.pair(text, "Pocket".into()).unwrap().added, 1);
    serving.join().unwrap();
}

#[test]
fn what_goes_wrong_has_a_code_and_changes_nothing() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let phone = Core::open(text(here.path()), new_key()).unwrap();
    let computer = open(there.path(), KEY);
    made(&computer, json!({"op": "folder_create", "name": "A"}));

    assert_eq!(code(phone.pair("https://example.com/".into(), "Pocket".into())), "meet_bad_code");
    let desk = Desk::new(there.path());
    let (_, text) = desk.invite(vec!["127.0.0.1:1".into()]);
    assert_eq!(code(phone.pair(text, "Pocket".into())), "meet_unreachable");
    // The computer has shown a new code meanwhile, so this one is worth nothing.
    let (_, old) = desk.invite(vec![desk.address.clone()]);
    let (link, _) = desk.invite(vec![desk.address.clone()]);
    let serving = desk.serve(link, 3, Answer::Remove);
    assert_eq!(code(phone.pair(old, "Pocket".into())), "meet_broken");
    assert!(serving.join().unwrap().1.iter().all(|r| matches!(r, Err(Error::Stranger))));
    assert!(folders(&phone).is_empty());
    assert!(phone.computers().unwrap().is_empty());
    assert_eq!(code(phone.undo_exchange()), "not_found");
}

#[test]
fn an_exchange_can_be_broken_off_and_only_one_runs() {
    let (here, there) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let phone = Core::open(text(here.path()), new_key()).unwrap();
    open(there.path(), KEY);
    let desk = Desk::new(there.path());
    let (_, text) = desk.invite(vec![desk.address.clone()]);
    let silent: JoinHandle<TcpStream> = thread::spawn(move || desk.listener.accept().unwrap().0);
    let started = Instant::now();
    thread::scope(|s| {
        let pairing = s.spawn(|| phone.pair(text.clone(), "Pocket".into()));
        // The computer has the connection and says nothing, as when its person is thinking.
        let _held = silent.join().unwrap();
        assert_eq!(code(phone.pair(text.clone(), "Pocket".into())), "meet_busy");
        made(&phone, json!({"op": "folder_create", "name": "Meanwhile"}));
        thread::sleep(Duration::from_millis(50));
        phone.stop_exchange();
        assert_eq!(code(pairing.join().unwrap()), "meet_broken_off");
    });
    assert!(started.elapsed() < Duration::from_secs(20));
    assert_eq!(folders(&phone), ["Meanwhile"]);
}

#[test]
fn a_phone_that_began_with_a_backup_also_learns_what_was_removed_since() {
    let dir = tempfile::tempdir().unwrap();
    let at = |name: &str| dir.path().join(name);
    for name in ["computer", "work"] {
        std::fs::create_dir(at(name)).unwrap();
    }
    let computer = open(&at("computer"), KEY);
    let old = made(&computer, json!({"op": "folder_create", "name": "Old"}));
    made(&computer, json!({"op": "folder_create", "name": "Both"}));
    let desk = Desk::new(&at("computer"));
    let code = new_recovery().unwrap().0.to_string();
    let public = recovery_public(&code).unwrap();
    fnq_meet::before_backup(&desk.store()).unwrap();
    let order = Order { public: &public, source: "a1b2c3", key: &KEY.into(), vault: None, settings: &Value::Null, now: now() };
    let copy = backup::make(&desk.store(), &at("work"), &order).unwrap();
    made(&computer, json!({"op": "folder_delete", "id": old["id"]}));

    let key = take_copy(text(&copy.file), text(&at("work")), code, text(&at("phone"))).unwrap().key;
    let phone = Core::open(text(&at("phone")), key).unwrap();
    assert_eq!(folders(&phone).len(), 2);
    let (link, code) = desk.invite(vec![desk.address.clone()]);
    let serving = desk.serve(link, 1, Answer::Remove);
    let report = phone.pair(code, "Pocket".into()).unwrap();
    serving.join().unwrap();
    assert_eq!((report.added, report.removed), (0, 1));
    assert_eq!(folders(&phone), ["Both"]);
}
