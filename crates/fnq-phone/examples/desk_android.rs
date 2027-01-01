//! A made-up computer for trying the Android app: `desk_android [port] [port for orders]`.
//!
//! It makes up data, shows a code on the standard output and waits for the phone. An emulator reaches it as 10.0.2.2.
//! Orders come over the second port, one JSON in a line, and each gets a line back. What begins with `desk_` is meant for
//! this program, and everything else is asked of the computer's data, as in `core.ask`:
//!
//! - `{"op":"desk_new"}`: another computer with new data that nobody is paired with.
//! - `{"op":"desk_invite","addresses":["10.0.2.2:9"],"answer":"keep"}`: a new code. The answer is for the question before
//!   much gets removed: `remove` (if nothing is said), `keep` or `stop`.
//! - `{"op":"desk_listen","answer":"stop"}`: only for phones that are paired already.
//! - `{"op":"desk_silent"}`: takes connections and says nothing, like a computer whose person is thinking.
//! - `{"op":"desk_ends"}`: how every connection since the last order has ended, and how many questions there were.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fnq_core::store::Store;
use fnq_meet::{Answer, Link};
use fnq_phone::{Core, new_key};
use serde_json::{Value, json};
use tempfile::TempDir;

const NAME: &str = "Made-up desk";

struct Desk {
    dir: TempDir,
    key: [u8; 32],
    core: Arc<Core>,
    /// Nobody gets an answer without it.
    link: Option<Link>,
    answer: Answer,
    ends: Vec<Value>,
    /// Connections that hear nothing.
    held: Vec<TcpStream>,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

fn ask(core: &Core, request: Value) -> Value {
    let mut answer: Value = serde_json::from_str(&core.ask(request.to_string())).unwrap();
    assert!(answer.get("error").is_none(), "{request}: {answer}");
    answer["ok"].take()
}

impl Desk {
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let key: [u8; 32] = new_key().try_into().unwrap();
        let core = Core::open(dir.path().to_str().unwrap().into(), key.to_vec()).unwrap();
        let folder = ask(&core, json!({"op": "folder_create", "name": "Созвездия", "parent": null}));
        ask(&core, json!({"op": "item_add_site", "folder": folder["id"], "title": "Карта неба", "url": "https://sky.example/"}));
        for (n, title) in ["Денеб", "Вега", "Альтаир", "Садр", "Альбирео", "Таразед", "Шелиак", "Сулафат"].iter().enumerate() {
            ask(&core, json!({
                "op": "card_create", "folder": folder["id"], "parent": null, "title": title, "body": "С компьютера", "source": null,
                "x": 0, "y": n * 210, "color": null, "w": null, "h": null, "art": null,
            }));
        }
        Desk { dir, key, core, link: None, answer: Answer::Remove, ends: vec![], held: vec![] }
    }

    fn store(&self) -> Store {
        Store::open(&self.dir.path().join("data.fnq"), self.key.into()).unwrap()
    }

    fn order(&mut self, request: &str, port: u16) -> Result<Value, String> {
        let order: Value = serde_json::from_str(request).map_err(|e| e.to_string())?;
        let op = order["op"].as_str().ok_or("no op")?;
        if !op.starts_with("desk_") {
            return serde_json::from_str(&self.core.ask(request.into())).map_err(|e| e.to_string());
        }
        if op == "desk_ends" {
            return Ok(json!({ "ok": self.ends }));
        }
        (self.link, self.answer) = (None, match order["answer"].as_str() {
            Some("keep") => Answer::Keep,
            Some("stop") => Answer::Stop,
            _ => Answer::Remove,
        });
        self.held.clear();
        self.ends.clear();
        Ok(json!({ "ok": match op {
            "desk_new" => {
                *self = Desk::new();
                Value::Null
            }
            "desk_invite" => {
                let addresses = match order["addresses"].as_array() {
                    Some(all) => all.iter().filter_map(|a| a.as_str().map(String::from)).collect(),
                    None => vec![format!("10.0.2.2:{port}")],
                };
                let (link, code) = Link::invite(&self.store(), NAME, addresses, now()).map_err(|e| e.to_string())?;
                self.link = Some(link);
                code.into()
            }
            "desk_listen" => {
                self.link = Some(Link::listen(NAME));
                Value::Null
            }
            "desk_silent" => Value::Null,
            _ => return Err(format!("{op} is unknown")),
        } }))
    }

    fn serve(&mut self, stream: TcpStream) {
        let store = self.store();
        let Some(link) = &mut self.link else { return self.held.push(stream) };
        for set in [TcpStream::set_read_timeout, TcpStream::set_write_timeout] {
            set(&stream, Some(Duration::from_secs(20))).unwrap();
        }
        let mut questions = 0;
        let end = link.serve(stream, &store, now(), |_| {
            questions += 1;
            self.answer
        });
        self.ends.push(match end {
            Ok(report) => json!({ "report": report, "questions": questions }),
            Err(e) => json!({ "error": e.code(), "questions": questions }),
        });
        println!("{}", self.ends.last().unwrap());
    }
}

fn main() {
    let mut ports = std::env::args().skip(1).map(|p| p.parse::<u16>().expect("a port"));
    let (port, orders) = (ports.next().unwrap_or(47123), ports.next().unwrap_or(47124));
    let desk = Arc::new(Mutex::new(Desk::new()));
    // Only programs of this computer reach both, and the emulator is one.
    let phones = TcpListener::bind(("127.0.0.1", port)).unwrap();
    let orders = TcpListener::bind(("127.0.0.1", orders)).unwrap();
    println!("{}", desk.lock().unwrap().order(r#"{"op":"desk_invite"}"#, port).unwrap()["ok"].as_str().unwrap());

    let told = desk.clone();
    thread::spawn(move || {
        for stream in orders.incoming().flatten() {
            let desk = told.clone();
            thread::spawn(move || {
                let mut out = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    let answer = desk.lock().unwrap().order(&line, port).unwrap_or_else(|e| json!({"error": {"code": "invalid", "message": e}}));
                    if writeln!(out, "{answer}").is_err() {
                        break;
                    }
                }
            });
        }
    });
    for stream in phones.incoming().flatten() {
        desk.lock().unwrap().serve(stream);
    }
}
