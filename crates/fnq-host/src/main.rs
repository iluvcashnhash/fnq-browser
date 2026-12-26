//! Bridge between the browser and fnq's local data.
//!
//! The browser starts this program and talks to it over standard input and output.

#[cfg(all(feature = "trial-data", feature = "insecure-test-key"))]
compile_error!("a trial by hand needs the real key");

mod agent;
mod agent_setup;
mod antivirus;
mod backup;
mod books;
mod calendar;
mod clean;
mod desktop;
mod drive;
mod flash;
mod install;
mod key;
mod mcp;
mod media;
mod memory;
mod models;
mod obsidian;
mod places;
mod restore;
mod translate;
mod vault;
mod voice;
mod wire;

use std::io;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use fnq_core::api::{Request, handle};
use fnq_core::store::Store;
use serde::Deserialize;
use serde_json::{Value, json};

/// Derived from the public `key` in `extension/manifest.json`.
pub const EXTENSION_ID: &str = "ingainpadcimlnhjclcblcfhojochglh";

#[derive(Deserialize)]
struct Envelope {
    id: u64,
    request: Value,
}

pub(crate) struct Failure {
    code: &'static str,
    message: String,
}

impl From<fnq_core::Error> for Failure {
    fn from(e: fnq_core::Error) -> Self {
        Failure { code: e.code(), message: e.to_string() }
    }
}

pub(crate) type Output = Arc<Mutex<io::Stdout>>;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["agent"] => mcp::run(),
        ["install"] => install::install(None),
        ["install", "--profile", dir] => install::install(Some(dir.into())),
        ["bundle", app] => install::bundle(app.as_ref()),
        ["uninstall"] => install::uninstall(None),
        ["uninstall", "--profile", dir] => install::uninstall(Some(dir.into())),
        [origin, ..] if origin == format!("chrome-extension://{EXTENSION_ID}/") => serve(),
        _ => Err(io::Error::other(
            "usage: fnq-host install | uninstall [--profile <browser data folder>] | bundle <app> | agent",
        )),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("fnq-host: {e}");
            ExitCode::FAILURE
        }
    }
}

/// The name of the data folder. A trial must never reach the owner's real data.
const NAME: &str = if cfg!(feature = "trial-data") { "fnq-trial" } else { "fnq" };

/// Where fnq keeps its own data, apart from any browser profile.
pub fn data_dir() -> io::Result<PathBuf> {
    #[cfg(feature = "insecure-test-key")]
    if let Some(dir) = std::env::var_os("FNQ_TEST_DIR") {
        return Ok(dir.into());
    }
    Ok(home()?.join("Library/Application Support").join(NAME))
}

pub fn home() -> io::Result<PathBuf> {
    std::env::home_dir().ok_or_else(|| io::Error::other("no home folder"))
}

fn serve() -> io::Result<()> {
    let out: Output = Arc::new(Mutex::new(io::stdout()));
    let mut input = io::stdin().lock();
    let dir = data_dir()?;
    install::private_dir(&dir)?;
    // Without these two only the calendar and copies to iCloud Drive are missing.
    if let Err(e) = install::put_permitted() {
        eprintln!("fnq-host: {e}");
    }
    // Before anything is open: a restored backup may wait for its place. Held to the end, so that no other fnq swaps the data meanwhile.
    let _open = restore::finish(&dir, &key::keys(&dir))?;
    // Opened on first use and again after a failure, so a denied Keychain
    // prompt can be retried without restarting the browser.
    let mut store: Option<Store> = None;
    let vault = vault::Service::start(Arc::clone(&out))?;
    let antivirus = antivirus::Service::new(Arc::clone(&out));
    let clean = clean::Service::new(Arc::clone(&out));
    let agents = agent::Service::new(Arc::clone(&out));
    let voice = voice::Service::new(Arc::clone(&out));
    let books = books::Service::new(Arc::clone(&out));
    let flash = flash::Service::new(Arc::clone(&out));
    let calendar = calendar::Service::new(Arc::clone(&out));
    let backup = backup::Service::new(Arc::clone(&out));
    let media = media::Service::new(Arc::clone(&out));
    let memory = memory::Service::new(Arc::clone(&out));
    while let Some(message) = wire::read(&mut input)? {
        // One bad message must not end the program: the vault would lock and running checks would stop.
        let (id, failure) = match message {
            wire::Message::TooLarge { id } => (id, Failure { code: "too_large", message: "the message is too large".into() }),
            wire::Message::Whole(bytes) => match serde_json::from_slice(&bytes) {
                Ok(Envelope { id, request }) => {
                    dispatch(&out, &vault, &antivirus, &clean, &agents, &voice, &books, &flash, &calendar, &backup, &media, &memory, &mut store, id, request)?;
                    continue;
                }
                Err(e) => (wire::id_of(&bytes[..]), Failure { code: "invalid", message: e.to_string() }),
            },
        };
        match id {
            Some(id) => reply(&out, id, Err(failure))?,
            None => eprintln!("fnq-host: skipped a message: {}", failure.message),
        }
    }
    Ok(())
}

fn dispatch(
    out: &Output,
    vault: &vault::Service,
    antivirus: &antivirus::Service,
    clean: &clean::Service,
    agents: &agent::Service,
    voice: &voice::Service,
    books: &books::Service,
    flash: &flash::Service,
    calendar: &calendar::Service,
    backup: &backup::Service,
    media: &media::Service,
    memory: &memory::Service,
    store: &mut Option<Store>,
    id: u64,
    request: Value,
) -> io::Result<()> {
    if request["op"].as_str().is_some_and(|op| op.starts_with("vault_")) {
        vault.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("av_")) {
        antivirus.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("clean_")) {
        clean.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("agent_")) {
        agents.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("voice_")) {
        voice.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(books::handles) {
        books.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(flash::handles) {
        flash.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("mac_")) {
        calendar.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("translate_")) {
        translate::handle(out, id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("backup_")) {
        backup.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(media::handles) {
        media.handle(id, request);
        return Ok(());
    }
    if request["op"].as_str().is_some_and(|op| op.starts_with("memory_")) {
        memory.handle(id, request);
        return Ok(());
    }
    let request: Request = match serde_json::from_value(request) {
        Ok(r) => r,
        Err(e) => {
            reply(out, id, Err(Failure { code: "invalid", message: e.to_string() }))?;
            return Ok(());
        }
    };
    if takes_long(&request) {
        // A picker can stay open for minutes, and a search reads a whole book. Other requests must not wait for them.
        let out = Arc::clone(out);
        std::thread::spawn(move || {
            let result = open_store().and_then(|s| run(&s, request));
            let _ = reply(&out, id, result);
        });
        return Ok(());
    }
    let result = match &*store {
        Some(s) => run(s, request),
        None => open_store().and_then(|s| run(store.insert(s), request)),
    };
    reply(out, id, result)
}

fn takes_long(request: &Request) -> bool {
    matches!(request, Request::ItemPickApp { .. } | Request::ItemPickFile { .. } | Request::Export {} | Request::BookFind { .. })
}

fn run(store: &Store, request: Request) -> Result<Value, Failure> {
    Ok(handle(store, request, &desktop::Mac)?)
}

pub(crate) fn open_store() -> Result<Store, Failure> {
    let dir = data_dir().map_err(storage)?;
    install::private_dir(&dir).map_err(storage)?;
    let file = dir.join("data.fnq");
    let key = key::load(&dir, &file)?;
    Ok(Store::open(&file, key)?)
}

pub(crate) fn storage(e: io::Error) -> Failure {
    Failure { code: "storage", message: e.to_string() }
}

pub(crate) fn reply(out: &Output, id: u64, result: Result<Value, Failure>) -> io::Result<()> {
    let error = |code: &str, message: &str| json!({ "id": id, "error": { "code": code, "message": message } });
    let mut bytes = match result {
        Ok(value) => json!({ "id": id, "ok": value }),
        Err(f) => error(f.code, &f.message),
    }
    .to_string()
    .into_bytes();
    if bytes.len() > wire::MAX_OUT {
        bytes = error("too_large", "the reply is too large").to_string().into_bytes();
    }
    send(out, &bytes)
}

/// Tells the browser about something it did not ask for.
pub(crate) fn announce(out: &Output, event: &str) -> io::Result<()> {
    notice(out, &json!({ "event": event }))
}

/// The same, with more to tell than a name.
pub(crate) fn notice(out: &Output, event: &Value) -> io::Result<()> {
    send(out, event.to_string().as_bytes())
}

fn send(out: &Output, bytes: &[u8]) -> io::Result<()> {
    let mut out = out.lock().map_err(|_| io::Error::other("output lock"))?;
    wire::write(&mut *out, bytes)
}

#[cfg(all(test, not(feature = "insecure-test-key")))]
mod tests {
    #[test]
    fn a_trial_has_its_own_data() {
        let name = if cfg!(feature = "trial-data") { "fnq-trial" } else { "fnq" };
        assert!(super::data_dir().unwrap().ends_with(name));
    }
}
