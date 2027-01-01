//! The computer's side with made-up phones, on this computer only.

use std::sync::atomic::AtomicI64;

use fnq_meet::{Error, peers};
use tempfile::TempDir;

use super::*;

const KEY: [u8; 32] = [3; 32];
const START: i64 = 1_800_000_000_000;

/// A computer with made-up data, which listens on this one only.
struct Computer {
    desk: Arc<Desk>,
    dir: Arc<TempDir>,
    later: Arc<AtomicI64>,
    told: Arc<Mutex<Vec<Value>>>,
}

fn open_at(dir: &Path) -> Store {
    Store::open(&dir.join("data.fnq"), KEY.into()).unwrap()
}

fn api(store: &Store, request: Value) -> Value {
    fnq_core::api::handle(store, serde_json::from_value(request).unwrap(), &crate::desktop::System).unwrap()
}

fn folders(store: &Store) -> Vec<String> {
    let mut all: Vec<String> = api(store, json!({ "op": "folder_list" }))["folders"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap().into()).collect();
    all.sort();
    all
}

fn until(what: &str, check: impl Fn() -> bool) {
    for _ in 0..1200 {
        if check() {
            return;
        }
        thread::sleep(Duration::from_millis(25));
    }
    panic!("timed out: {what}");
}

const QUICK: Patience = Patience { greeting: Duration::from_secs(60), proof: Duration::from_secs(60), step: Duration::from_secs(60), person: Duration::from_secs(600) };

impl Computer {
    fn new(patience: Patience) -> Self {
        Self::at(Arc::new(tempfile::tempdir().unwrap()), patience)
    }

    /// The same data once more, as with another browser or after a restart.
    fn at(dir: Arc<TempDir>, patience: Patience) -> Self {
        let (told, later) = (Arc::new(Mutex::new(Vec::new())), Arc::new(AtomicI64::new(0)));
        let (path, tell, clock) = (dir.path().to_owned(), Arc::clone(&told), Arc::clone(&later));
        let desk = Desk::new(World {
            dir: path.clone(),
            open: Box::new(move || Ok(open_at(&path))),
            tell: Box::new(move |event| {
                let told = event["ask"]["name"].clone();
                lock(&tell).push(event);
                assert_ne!(told, "Crash", "made up");
            }),
            name: || "Desk".into(),
            hosts: || vec!["127.0.0.1".into()],
            ip: Ipv4Addr::LOCALHOST,
            port: 0,
            now: Box::new(move || START + clock.fetch_add(1, Ordering::SeqCst)),
            patience,
        });
        Computer { desk, dir, later, told }
    }

    fn ask(&self, request: Value) -> Result<Value, &'static str> {
        self.desk.run(serde_json::from_value(request).unwrap()).map_err(|e| e.code)
    }

    fn state(&self) -> Value {
        self.ask(json!({ "op": "phone_state" })).unwrap()
    }

    fn invite(&self) -> String {
        self.ask(json!({ "op": "phone_invite" })).unwrap()["code"].as_str().unwrap().into()
    }

    fn store(&self) -> Store {
        open_at(self.dir.path())
    }

    fn port(&self) -> u16 {
        self.state()["port"].as_u64().unwrap() as u16
    }

    fn call(&self) -> TcpStream {
        TcpStream::connect((Ipv4Addr::LOCALHOST, self.port())).unwrap()
    }

    fn idle(&self) {
        until("the exchange is over", || lock(&self.desk.now).talk.is_none());
    }
}

impl Drop for Computer {
    fn drop(&mut self) {
        self.desk.shut();
    }
}

struct Phone {
    store: Store,
    dir: TempDir,
}

impl Phone {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        Phone { store: open_at(dir.path()), dir }
    }

    fn go(&self, mut link: Link) -> fnq_meet::Result<Report> {
        let stream = TcpStream::connect(&link.addresses()[0]).map_err(Error::from)?;
        stream.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
        link.exchange(stream, &self.store, START)
    }

    fn pair(&self, code: &str) -> fnq_meet::Result<Report> {
        self.go(Link::accept(&self.store, code, "Pocket", START)?)
    }

    fn known(&self) -> Link {
        Link::known(&self.store, &peers(&self.store).unwrap()[0].id).unwrap()
    }

    fn exchange(&self) -> fnq_meet::Result<Report> {
        self.go(self.known())
    }
}

/// Reads to the end, and answers what has come.
fn heard(mut stream: TcpStream) -> Vec<u8> {
    // macOS refuses this once the other side has hung up, and then nothing has to wait.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let mut all = Vec::new();
    // A connection that is cut with unread bytes in it ends with an error.
    let end = stream.read_to_end(&mut all);
    assert!(end.as_ref().err().is_none_or(|e| !matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut)), "nobody hung up: {end:?}");
    all
}

#[test]
fn the_port_is_open_only_while_there_is_a_reason() {
    let pc = Computer::new(QUICK);
    let state = pc.state();
    assert_eq!((&state["port"], &state["on"], &state["phones"]), (&Value::Null, &json!(true), &json!([])));
    assert!(!pc.dir.path().join("meet.fnq").exists(), "looking makes no keys");

    // A code opens it, and giving the code up shuts it.
    pc.invite();
    let port = pc.port();
    pc.ask(json!({ "op": "phone_uninvite" })).unwrap();
    assert_eq!(pc.state()["port"], Value::Null);
    assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
    // So does its end.
    pc.invite();
    pc.later.fetch_add(fnq_meet::CODE_MS, Ordering::SeqCst);
    pc.desk.arrange(&mut lock(&pc.desk.store));
    let state = pc.state();
    assert_eq!((&state["port"], &state["until"]), (&Value::Null, &Value::Null));

    // A paired phone keeps it open, also after a restart, and at the same place.
    let phone = Phone::new();
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    let state = pc.state();
    assert_eq!((&state["until"], &state["phones"][0]["name"]), (&Value::Null, &json!("Pocket")));
    let port = pc.port();
    let dir = Arc::clone(&pc.dir);
    drop(pc);
    let pc = Computer::at(dir, QUICK);
    assert_eq!(pc.port(), port);
    phone.exchange().unwrap();

    // Turned off it is shut, and a new code turns it on again.
    assert_eq!(pc.ask(json!({ "op": "phone_turn", "on": false })).unwrap()["port"], Value::Null);
    assert!(phone.exchange().is_err());
    pc.invite();
    assert_eq!((&pc.state()["on"], pc.port()), (&json!(true), port));
    pc.ask(json!({ "op": "phone_uninvite" })).unwrap();
    phone.exchange().unwrap();
    pc.idle();

    // Nobody is left.
    let id = pc.state()["phones"][0]["id"].clone();
    assert_eq!(pc.ask(json!({ "op": "phone_forget", "id": id })).unwrap()["port"], Value::Null);
    assert!(phone.exchange().is_err());
}

#[test]
fn both_sides_have_everything_and_the_last_exchange_can_be_undone() {
    let (pc, phone) = (Computer::new(QUICK), Phone::new());
    assert_eq!(pc.ask(json!({ "op": "phone_undo" })), Err("phone_nothing"));
    api(&pc.store(), json!({ "op": "folder_create", "name": "From the computer" }));
    api(&phone.store, json!({ "op": "folder_create", "name": "From the phone" }));
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    for store in [&pc.store(), &phone.store] {
        assert_eq!(folders(store), ["From the computer", "From the phone"]);
    }
    let last = pc.state()["last"].clone();
    assert_eq!((&last["name"], &last["added"], &last["finished"]), (&json!("Pocket"), &json!(1), &json!(true)));
    assert!(lock(&pc.told).iter().any(|e| e["changed"] == true), "the pages read their lists again");

    lock(&pc.told).clear();
    let state = pc.ask(json!({ "op": "phone_undo" })).unwrap();
    assert_eq!((&state["last"]["undone"], &state["last"]["removed"]), (&json!(true), &json!(1)));
    assert_eq!(folders(&pc.store()), ["From the computer"]);
    assert!(lock(&pc.told).iter().any(|e| e["changed"] == true));
    assert_eq!(pc.ask(json!({ "op": "phone_undo" })), Err("phone_nothing"));
}

#[test]
fn files_go_both_ways() {
    let (pc, phone) = (Computer::new(QUICK), Phone::new());
    let put = |store: &Store, name: &str, byte: u8| {
        let mut file = fnq_core::files::Writer::new(store).unwrap();
        for _ in 0..3 {
            file.push(&vec![byte; 1_000_000]).unwrap();
        }
        let id = file.finish().unwrap();
        let art = json!({ "kind": "media", "file": id, "name": name, "mime": "image/png", "bytes": 1 });
        api(store, json!({ "op": "card_create", "folder": null, "title": name, "body": "", "x": 0.0, "y": 0.0, "art": art }));
        id
    };
    let ids = [put(&pc.store(), "a.png", 1), put(&phone.store, "b.png", 2)];
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    for store in [&pc.store(), &phone.store] {
        for id in &ids {
            assert_eq!(fnq_core::files::size(store, id).unwrap(), 3_000_000);
        }
    }
    assert_eq!(pc.state()["last"]["missing_files"], 0);
}

#[test]
fn a_code_is_a_picture_for_one_phone_and_a_new_one_ends_the_last() {
    let pc = Computer::new(QUICK);
    let old = pc.invite();
    let new = pc.ask(json!({ "op": "phone_invite" })).unwrap();
    let (code, dots) = (new["code"].as_str().unwrap(), new["dots"].as_array().unwrap());
    assert!(dots.len() >= 21 && dots.iter().all(|row| row.as_str().unwrap().len() == dots.len()));
    assert!(dots[0].as_str().unwrap().starts_with("11111110") && dots[1].as_str().unwrap().starts_with("10000010"), "the corner that a camera looks for");
    assert!(!pc.state().to_string().contains(code), "only whoever has asked for it gets it");
    assert!(!lock(&pc.told).iter().any(|e| e.to_string().contains(code)));
    assert!(!pc.desk.run(serde_json::from_value(json!({ "op": "phone_forget", "id": code })).unwrap()).is_err_and(|e| e.message.contains(code)));

    assert!(matches!(Phone::new().pair(&old), Err(Error::Broken(_))));
    Phone::new().pair(code).unwrap();
    pc.idle();
    assert!(matches!(Phone::new().pair(code), Err(Error::Broken(_))), "it was for one phone");
    assert_eq!(pc.state()["phones"].as_array().unwrap().len(), 1);
}

#[test]
fn another_fnq_with_the_same_data_waits_until_the_first_has_gone() {
    let first = Computer::new(QUICK);
    let second = Computer::at(Arc::clone(&first.dir), QUICK);
    let phone = Phone::new();
    phone.pair(&first.invite()).unwrap();
    first.idle();
    let state = second.state();
    assert_eq!((&state["port"], &state["trouble"], &state["phones"][0]["name"]), (&Value::Null, &json!("phone_elsewhere"), &json!("Pocket")));
    assert_eq!(second.ask(json!({ "op": "phone_invite" })), Err("phone_elsewhere"));
    // What the second one forgets is a stranger for the first.
    let port = first.port();
    drop(first);
    assert_eq!(second.port(), port);
    assert_eq!(second.state()["trouble"], Value::Null);
    phone.exchange().unwrap();
}

#[test]
fn a_busy_port_is_told_and_a_new_code_takes_another() {
    let (pc, phone) = (Computer::new(QUICK), Phone::new());
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    let port = pc.port();
    let dir = Arc::clone(&pc.dir);
    drop(pc);
    let other = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
    let pc = Computer::at(dir, QUICK);
    let state = pc.state();
    assert_eq!((&state["port"], &state["trouble"]), (&Value::Null, &json!("phone_port")));
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    let now = pc.port();
    assert_ne!(now, port);
    drop(other);
    let dir = Arc::clone(&pc.dir);
    drop(pc);
    assert_eq!(Computer::at(dir, QUICK).port(), now, "the one that the phone knows");
}

#[test]
fn strangers_hear_nothing_and_keep_nobody_out() {
    let pc = Computer::new(Patience { greeting: Duration::from_secs(600), ..QUICK });
    let phone = Phone::new();
    phone.pair(&pc.invite()).unwrap();
    pc.invite();
    for noise in [&b"GET / HTTP/1.1\r\nHost: x\r\n\r\n"[..], &[1, 0, 0], &[2, 1, 1], &[9, 0, 1, 0]] {
        let mut stream = pc.call();
        stream.write_all(noise).unwrap();
        assert_eq!(heard(stream), b"", "{noise:?}");
    }
    // A whole message that means nothing.
    for kind in [BY_CODE, KNOWN] {
        let mut stream = pc.call();
        stream.write_all(&[&[kind, 0, 48][..], &[7; 48]].concat()).unwrap();
        assert_eq!(heard(stream), b"");
    }
    // Many say nothing, or only the beginning.
    let silent: Vec<TcpStream> = (0..3 * WAITING).map(|n| { let mut s = pc.call(); if n % 2 == 0 { s.write_all(&[KNOWN, 0, 48, 1]).unwrap(); } s }).collect();
    phone.exchange().unwrap();
    pc.idle();
    assert!(lock(&pc.desk.now).waiting.len() <= WAITING);
    drop(silent);
    assert!(pc.state()["last"]["error"].is_null(), "strangers are no news");
}

#[test]
fn whoever_is_slow_is_cut() {
    let pc = Computer::new(Patience { greeting: Duration::from_millis(300), ..QUICK });
    pc.invite();
    let mut slow = pc.call();
    let writer = slow.try_clone().unwrap();
    slow.write_all(&[KNOWN, 1, 0]).unwrap();
    // Every byte comes in time, and all of them together do not.
    let drip = thread::spawn(move || (0..256).take_while(|_| { thread::sleep(Duration::from_millis(50)); (&writer).write_all(&[1]).is_ok() }).count());
    assert_eq!(heard(slow), b"");
    assert!(drip.join().unwrap() < 256, "it was cut before its message was whole");
}

/// Between both: writes down what the phone says first, and passes everything on.
struct Spy<'a>(TcpStream, &'a Mutex<Vec<u8>>);
impl Read for Spy<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.0.read(buf)
    }
}
impl Write for Spy<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.0.write(buf)?;
        lock(self.1).extend_from_slice(&buf[..n]);
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

#[test]
fn a_recorded_phone_gets_no_second_answer_and_no_time() {
    let pc = Computer::new(Patience { proof: Duration::from_millis(400), step: Duration::from_secs(600), ..QUICK });
    let phone = Phone::new();
    phone.pair(&pc.invite()).unwrap();
    let said = Mutex::new(Vec::new());
    phone.known().exchange(Spy(pc.call(), &said), &phone.store, START).unwrap();
    let first = lock(&said)[..51].to_vec();
    assert_eq!(first[..3], [KNOWN, 0, 48], "what this file says about the first message");
    let again = |pc: &Computer| {
        let mut stream = pc.call();
        stream.write_all(&first).unwrap();
        heard(stream).len()
    };
    assert_eq!(again(&pc), 0);
    // After a restart nobody remembers it. It gets an answer that nobody can read, and is cut although it could go on for ten minutes.
    let dir = Arc::clone(&pc.dir);
    drop(pc);
    let pc = Computer::at(dir, Patience { proof: Duration::from_millis(400), step: Duration::from_secs(600), ..QUICK });
    assert_eq!(again(&pc), 50);
    assert_eq!(again(&pc), 0);
    phone.exchange().unwrap();
}

/// The same phone in a thread of its own.
fn exchange(dir: &Path) -> fnq_meet::Result<Report> {
    let store = open_at(dir);
    let mut link = Link::known(&store, &peers(&store)?[0].id)?;
    let stream = TcpStream::connect(&link.addresses()[0])?;
    link.exchange(stream, &store, START)
}

/// A phone that has thrown away 30 of 40 notes, all of which the computer still has.
fn many_gone(patience: Patience) -> (Computer, Phone) {
    let (pc, phone) = (Computer::new(patience), Phone::new());
    let folder = api(&pc.store(), json!({ "op": "folder_create", "name": "Full" }))["id"].clone();
    for n in 0..40 {
        api(&pc.store(), json!({ "op": "item_add_sites", "folder": folder, "sites": [{ "title": format!("Site {n}"), "url": format!("https://example.org/{n}") }] }));
    }
    phone.pair(&pc.invite()).unwrap();
    pc.idle();
    let items = api(&phone.store, json!({ "op": "folder_list" }))["folders"][0]["items"].clone();
    for item in items.as_array().unwrap().iter().take(30) {
        api(&phone.store, json!({ "op": "item_remove", "folder": folder, "item": item["id"] }));
    }
    (pc, phone)
}

fn sites(store: &Store) -> usize {
    api(store, json!({ "op": "folder_list" }))["folders"][0]["items"].as_array().unwrap().len()
}

#[test]
fn the_person_decides_about_large_removals() {
    for (answer, here, there) in [("remove", 10, 10), ("keep", 40, 40), ("stop", 40, 10)] {
        let (pc, phone) = many_gone(QUICK);
        thread::scope(|s| {
            let dir = phone.dir.path();
            let done = s.spawn(move || exchange(dir));
            until("a question", || !pc.state()["question"].is_null());
            let question = pc.state()["question"].clone();
            assert_eq!((&question["name"], &question["here"]["count"], &question["there"]["count"]), (&json!("Pocket"), &json!(30), &json!(0)));
            assert_eq!(question["here"]["folders"], json!([{ "name": "Full", "gone": 30, "all": 40 }]));
            let names = question["here"]["names"].as_array().unwrap();
            assert!(names.len() == NAMED && names[0].as_str().unwrap().starts_with("Site "));
            assert!(lock(&pc.told).iter().any(|e| e["ask"]["name"] == "Pocket"));
            assert_eq!(pc.ask(json!({ "op": "phone_answer", "id": 999, "answer": "remove" })), Err("not_found"));
            pc.ask(json!({ "op": "phone_answer", "id": question["id"], "answer": answer })).unwrap();
            assert_eq!(done.join().unwrap().is_ok(), answer != "stop");
        });
        pc.idle();
        assert_eq!((sites(&pc.store()), sites(&phone.store)), (here, there), "{answer}");
        assert_eq!(pc.state()["question"], Value::Null);
    }
}

#[test]
fn nobody_there_means_stop() {
    // The page has gone.
    let (pc, phone) = many_gone(QUICK);
    thread::scope(|s| {
        let dir = phone.dir.path();
        let done = s.spawn(move || exchange(dir));
        until("a question", || !pc.state()["question"].is_null());
        pc.ask(json!({ "op": "phone_leave" })).unwrap();
        assert!(matches!(done.join().unwrap(), Err(Error::Stopped)));
    });
    // The phone has gone.
    pc.idle();
    let mut link = phone.known();
    let stream = TcpStream::connect(&link.addresses()[0]).unwrap();
    let handle = stream.try_clone().unwrap();
    thread::scope(|s| {
        let store = open_at(phone.dir.path());
        s.spawn(move || assert!(link.exchange(stream, &store, START).is_err()));
        until("a question", || !pc.state()["question"].is_null());
        handle.shutdown(Shutdown::Both).unwrap();
        until("no question any more", || pc.state()["question"].is_null());
    });
    assert_eq!(sites(&pc.store()), 40);
    // Nobody answers.
    let (pc, phone) = many_gone(Patience { person: Duration::from_millis(10), ..QUICK });
    assert!(matches!(phone.exchange(), Err(Error::Stopped)));
    pc.idle();
    assert_eq!(pc.state()["last"]["error"], "meet_stopped");
    assert_eq!(sites(&pc.store()), 40);
}

#[test]
fn a_crash_does_not_keep_other_phones_out() {
    let (pc, phone) = many_gone(QUICK);
    // Under this name the phone makes the next question crash.
    phone.go(Link::accept(&phone.store, &pc.invite(), "Crash", START).unwrap()).unwrap_err();
    pc.idle();
    assert!(lock(&pc.told).iter().any(|e| e["ask"]["name"] == "Crash"));
    assert_eq!(sites(&pc.store()), 40);
    Phone::new().pair(&pc.invite()).unwrap();
}

#[test]
fn turning_it_off_breaks_off_what_goes_on() {
    let (pc, phone) = many_gone(QUICK);
    thread::scope(|s| {
        let dir = phone.dir.path();
        let done = s.spawn(move || exchange(dir));
        until("a question", || !pc.state()["question"].is_null());
        let other = pc.port();
        assert_eq!(pc.ask(json!({ "op": "phone_turn", "on": false })).unwrap()["port"], Value::Null);
        assert!(done.join().unwrap().is_err());
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, other)).is_err());
    });
    pc.idle();
    assert_eq!(sites(&pc.store()), 40);

    // The same with a phone that is forgotten while it waits, and the port stays open for another one.
    let id = pc.state()["phones"][0]["id"].clone();
    Phone::new().pair(&pc.invite()).unwrap();
    pc.idle();
    thread::scope(|s| {
        let dir = phone.dir.path();
        let done = s.spawn(move || exchange(dir));
        until("a question", || !pc.state()["question"].is_null());
        assert!(pc.ask(json!({ "op": "phone_forget", "id": id })).unwrap()["port"].is_u64());
        assert!(done.join().unwrap().is_err());
        until("no question any more", || pc.state()["question"].is_null());
    });
    assert_eq!(sites(&pc.store()), 40);
}

#[test]
fn a_phone_in_the_same_network_finds_the_computer() {
    let ip = |text: &str| text.parse::<Ipv4Addr>().unwrap();
    let text = |all: Vec<Ipv4Addr>| all.iter().map(Ipv4Addr::to_string).collect::<Vec<_>>();
    // Each row: a network, and the address of this computer in it. The last one is the way to everywhere else.
    let routes = |rows: &[(&str, &str)], many: &str| {
        let rows: Vec<_> = rows.iter().map(|(net, own)| (ip(net).octets(), ip(own))).collect();
        let many = ip(many);
        near(move |to| {
            if to.is_multicast() {
                return Some(many);
            }
            rows.iter().find(|(net, _)| *net == [0; 4] || net[..3] == to.octets()[..3]).map(|r| r.1)
        })
    };
    assert_eq!(text(routes(&[("192.168.1.0", "192.168.1.5"), ("0.0.0.0", "192.168.1.5")], "192.168.1.5")), ["192.168.1.5"]);
    // The address of a VPN is no use to a phone at home.
    assert_eq!(text(routes(&[("192.168.178.0", "192.168.178.9"), ("0.0.0.0", "10.8.0.2")], "10.8.0.2")), ["192.168.178.9", "10.8.0.2"]);
    // Cable and Wi-Fi, and virtual machines, whose router is this computer.
    assert_eq!(text(routes(&[("192.168.1.0", "192.168.1.5"), ("10.0.0.0", "10.0.0.7"), ("192.168.64.0", "192.168.64.1"), ("0.0.0.0", "10.0.0.7")], "10.0.0.7")), ["192.168.1.5", "10.0.0.7", "192.168.64.1"]);
    assert_eq!(text(routes(&[("172.20.10.0", "172.20.10.3"), ("0.0.0.0", "172.20.10.3")], "172.20.10.3")), ["172.20.10.3"]);
    assert_eq!(near(|_| None), [Ipv4Addr::UNSPECIFIED; 0]);
    // Whatever network this computer is in. Nothing is sent for that.
    assert!(near(way).iter().all(Ipv4Addr::is_private));

    for (name, local) in [("Made-Up", Some("Made-Up.local")), ("made-up.local\n", Some("made-up.local")), ("localhost", None), ("", None), ("a b", None)] {
        assert_eq!(local_name(name).as_deref(), local);
    }
    let near = ["192.168.1.9", "10.1.2.3", "172.16.0.1", "169.254.3.4", "127.0.0.1"];
    assert!(near.iter().all(|a| is_near(a.parse().unwrap())));
    assert!(!["8.8.8.8", "172.32.0.1", "::1"].iter().any(|a| is_near(a.parse().unwrap())));
}
