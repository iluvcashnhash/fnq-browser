//! A made-up computer, or a made-up phone, for the tests of the iPhone app. Only programs on this computer reach it.
//!
//! `desk <folder> <port>` keeps its data in the folder. Each connection to the port brings one line and gets one back:
//!
//! | Line | |
//! |---|---|
//! | `{"op":…}` | a request to the data, as in an app |
//! | `code`, `old`, `nowhere` | a code for pairing; one that is no longer good; one of a computer that is not there |
//! | `remove`, `keep`, `stop` | what the person answers from now on before much is removed |
//! | `hold`, `close`, `open` | takes calls and says nothing; takes none; answers as usual |
//! | `reports` | how each call has ended |
//! | `pair <name> <code>`, `exchange <id>`, `break`, `computers`, `forget <id>`, `undo` | what a phone does |

use std::error::Error;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fnq_core::store::Store;
use fnq_meet::{Answer, Link};
use fnq_phone::{Core, Exchanged, Failure};
use serde_json::{Value, json};

/// The data is made up, and so is its key.
const KEY: [u8; 32] = [7; 32];

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

#[derive(Clone, Copy, PartialEq)]
enum Door {
    Open,
    Silent,
    Closed,
}

struct Desk {
    core: Arc<Core>,
    store: Mutex<Store>,
    address: String,
    link: Mutex<Link>,
    door: Mutex<Door>,
    answer: Mutex<Answer>,
    reports: Mutex<Vec<Value>>,
}

impl Desk {
    /// Answers calls one after another. A closed door has no listener, so nobody can even connect.
    fn listen(&self, first: TcpListener) {
        let (mut listener, mut held) = (Some(first), Vec::new());
        loop {
            let door = *self.door.lock().unwrap();
            if door == Door::Closed {
                listener = None;
            } else if listener.is_none() {
                listener = TcpListener::bind(&self.address).ok();
            }
            if door != Door::Silent {
                held.clear();
            }
            if let Some(Ok((stream, _))) = listener.as_ref().map(|l| l.set_nonblocking(true).and_then(|()| l.accept())) {
                if door == Door::Silent { held.push(stream) } else { self.serve(stream) }
            } else {
                thread::sleep(Duration::from_millis(20));
            }
        }
    }

    fn serve(&self, stream: TcpStream) {
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        let done = self.link.lock().unwrap().serve(stream, &self.store.lock().unwrap(), now(), |_| *self.answer.lock().unwrap());
        self.reports.lock().unwrap().push(match done {
            Ok(report) => json!(report),
            Err(e) => json!({ "error": e.code() }),
        });
    }

    fn invite(&self, address: &str) -> Result<String, Box<dyn Error>> {
        let (link, code) = Link::invite(&self.store.lock().unwrap(), "Desk", vec![address.into()], now())?;
        *self.link.lock().unwrap() = link;
        Ok(code)
    }

    fn set_door(&self, door: Door) -> Value {
        *self.door.lock().unwrap() = door;
        // The listener looks at it many times a second.
        thread::sleep(Duration::from_millis(100));
        Value::Null
    }

    fn set_answer(&self, answer: Answer) -> Value {
        *self.answer.lock().unwrap() = answer;
        Value::Null
    }

    fn does(&self, line: &str) -> Result<Value, Box<dyn Error>> {
        let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
        Ok(match word {
            "code" => json!(self.invite(&self.address)?),
            "old" => {
                let old = self.invite(&self.address)?;
                self.invite(&self.address)?;
                json!(old)
            }
            "nowhere" => json!(self.invite("127.0.0.1:1")?),
            "remove" => self.set_answer(Answer::Remove),
            "keep" => self.set_answer(Answer::Keep),
            "stop" => self.set_answer(Answer::Stop),
            "hold" => self.set_door(Door::Silent),
            "close" => self.set_door(Door::Closed),
            "open" => self.set_door(Door::Open),
            "reports" => json!(*self.reports.lock().unwrap()),
            "pair" => {
                let (name, code) = rest.rsplit_once(' ').ok_or("a name and a code")?;
                told(self.core.pair(code.into(), name.into()))
            }
            "exchange" => told(self.core.exchange(rest.into())),
            "undo" => told(self.core.undo_exchange()),
            "break" => {
                self.core.stop_exchange();
                Value::Null
            }
            "computers" => match self.core.computers() {
                Ok(all) => all.into_iter().map(|c| json!({ "id": c.id, "name": c.name, "seen": c.seen })).collect(),
                Err(e) => failed(e),
            },
            "forget" => self.core.forget_computer(rest.into()).map_or_else(failed, |()| Value::Null),
            _ => return Err("an unknown word".into()),
        })
    }
}

fn failed(Failure::Failed { code, reason }: Failure) -> Value {
    json!({ "error": { "code": code, "message": reason } })
}

fn told(done: Result<Exchanged, Failure>) -> Value {
    done.map_or_else(failed, |e| {
        json!({
            "computer": e.computer, "name": e.name, "added": e.added, "changed": e.changed, "removed": e.removed,
            "keptBoth": e.kept_both, "leftAlone": e.left_alone, "missingFiles": e.missing_files,
        })
    })
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().collect();
    let [_, dir, port] = &args[..] else { return Err("desk <folder> <port>".into()) };
    let core = Core::open(dir.into(), KEY.to_vec())?;
    let store = Store::open(&Path::new(dir).join("data.fnq"), KEY.into())?;
    let calls = TcpListener::bind("127.0.0.1:0")?;
    let desk = Arc::new(Desk {
        core,
        store: Mutex::new(store),
        address: calls.local_addr()?.to_string(),
        link: Mutex::new(Link::listen("Desk")),
        door: Mutex::new(Door::Open),
        answer: Mutex::new(Answer::Remove),
        reports: Mutex::default(),
    });
    let control = TcpListener::bind(("127.0.0.1", port.parse()?))?;
    println!("listens on {} and takes orders on {}", desk.address, control.local_addr()?);
    println!("{}", desk.invite(&desk.address)?);

    let hears = desk.clone();
    thread::spawn(move || hears.listen(calls));
    for stream in control.incoming() {
        let (mut stream, desk) = (stream?, desk.clone());
        thread::spawn(move || {
            let mut line = String::new();
            if BufReader::new(&stream).read_line(&mut line).is_ok() {
                let line = line.trim_end();
                let answer = if line.starts_with('{') { desk.core.ask(line.into()) } else { desk.does(line).unwrap_or_else(|e| json!({ "error": { "code": "invalid", "message": e.to_string() } })).to_string() };
                let _ = writeln!(stream, "{answer}");
            }
        });
    }
    Ok(())
}
