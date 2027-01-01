//! Bridge between the browser and fnq's local data.
//!
//! The browser starts this program and talks to it over standard input and output.

#[cfg(all(feature = "trial-data", feature = "insecure-test-key"))]
compile_error!("a trial by hand needs the real key");

#[cfg(target_os = "macos")]
mod agent;
#[cfg(target_os = "macos")]
mod agent_setup;
#[cfg(target_os = "macos")]
mod antivirus;
mod backup;
mod books;
#[cfg(target_os = "macos")]
mod calendar;
#[cfg(target_os = "macos")]
mod clean;
mod desktop;
mod drive;
#[cfg(target_os = "macos")]
mod flash;
#[cfg_attr(not(target_os = "macos"), path = "install_beside.rs")]
mod install;
mod key;
mod lock;
#[cfg(target_os = "macos")]
mod mcp;
#[cfg(target_os = "macos")]
mod media;
mod memory;
#[cfg(target_os = "macos")]
mod models;
mod obsidian;
mod places;
mod restore;
mod system;
#[cfg(target_os = "macos")]
mod translate;
#[cfg(target_os = "macos")]
mod tunnel;
mod vault;
#[cfg(target_os = "macos")]
mod viewer;
#[cfg(target_os = "macos")]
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

#[derive(Debug)]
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
        #[cfg(target_os = "macos")]
        ["agent"] => mcp::run(),
        #[cfg(not(target_os = "macos"))]
        ["copy"] => system::clipboard::run(),
        ["install"] => install::install(None),
        ["install", "--profile", dir] => install::install(Some(dir.into())),
        ["bundle", app] => install::bundle(app.as_ref()),
        #[cfg(target_os = "macos")]
        ["check-tunnel"] => tunnel::check(),
        ["uninstall"] => install::uninstall(None),
        ["uninstall", "--profile", dir] => install::uninstall(Some(dir.into())),
        [origin, ..] if origin == format!("chrome-extension://{EXTENSION_ID}/") => serve(),
        _ => Err(io::Error::other(
            "usage: fnq-host install | uninstall [--profile <browser data folder>] | bundle <folder of the browser>",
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
    Ok(system::data_home()?.join(NAME))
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
    #[cfg(target_os = "macos")]
    if let Err(e) = install::put_permitted() {
        eprintln!("fnq-host: {e}");
    }
    // Before anything is open: a restored backup may wait for its place. Held to the end, so that no other fnq swaps the data meanwhile.
    let _open = restore::finish(&dir, &key::keys(&dir))?;
    // Opened on first use and again after a failure, so a denied Keychain
    // prompt can be retried without restarting the browser.
    let mut store: Option<Store> = None;
    let services = Services::start(&out)?;
    while let Some(message) = wire::read(&mut input)? {
        // One bad message must not end the program: the vault would lock and running checks would stop.
        let (id, failure) = match message {
            wire::Message::TooLarge { id } => (id, Failure { code: "too_large", message: "the message is too large".into() }),
            wire::Message::Whole(bytes) => match serde_json::from_slice(&bytes) {
                Ok(Envelope { id, request }) => {
                    dispatch(&out, &services, &mut store, id, request)?;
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

/// Whoever answers requests in threads of their own.
struct Services {
    vault: vault::Service,
    books: books::Service,
    backup: backup::Service,
    memory: memory::Service,
    #[cfg(target_os = "macos")]
    antivirus: antivirus::Service,
    #[cfg(target_os = "macos")]
    clean: clean::Service,
    #[cfg(target_os = "macos")]
    agents: agent::Service,
    #[cfg(target_os = "macos")]
    voice: voice::Service,
    #[cfg(target_os = "macos")]
    flash: flash::Service,
    #[cfg(target_os = "macos")]
    calendar: calendar::Service,
    #[cfg(target_os = "macos")]
    media: media::Service,
    #[cfg(target_os = "macos")]
    tunnels: tunnel::Service,
}

impl Services {
    fn start(out: &Output) -> io::Result<Self> {
        let out = || Arc::clone(out);
        Ok(Services {
            vault: vault::Service::start(out())?,
            #[cfg(target_os = "macos")]
            antivirus: antivirus::Service::new(out()),
            #[cfg(target_os = "macos")]
            clean: clean::Service::new(out()),
            #[cfg(target_os = "macos")]
            agents: agent::Service::new(out()),
            #[cfg(target_os = "macos")]
            voice: voice::Service::new(out()),
            books: books::Service::new(out()),
            #[cfg(target_os = "macos")]
            flash: flash::Service::new(out()),
            #[cfg(target_os = "macos")]
            calendar: calendar::Service::new(out()),
            backup: backup::Service::new(out()),
            #[cfg(target_os = "macos")]
            media: media::Service::new(out()),
            #[cfg(target_os = "macos")]
            tunnels: tunnel::Service::new(out()),
            memory: memory::Service::new(out()),
        })
    }
}

/// What only the Mac has so far. Asking for it elsewhere gets a clear answer.
const ONLY_ON_MAC: [&str; 10] = ["av_", "clean_", "agent_", "voice_", "mac_", "translate_", "media_", "flash_", "pdf_", "tunnel_"];

/// Why nobody understood a request.
fn unknown(op: &str, e: &serde_json::Error) -> Failure {
    if cfg!(not(target_os = "macos")) && ONLY_ON_MAC.iter().any(|p| op.starts_with(p)) && e.to_string().starts_with("unknown variant") {
        return fnq_core::Error::NotHere.into();
    }
    Failure { code: "invalid", message: e.to_string() }
}

fn dispatch(out: &Output, services: &Services, store: &mut Option<Store>, id: u64, request: Value) -> io::Result<()> {
    let op = request["op"].as_str().unwrap_or_default();
    match op {
        op if op.starts_with("vault_") => services.vault.handle(id, request),
        op if books::handles(op) => services.books.handle(id, request),
        op if op.starts_with("backup_") => services.backup.handle(id, request),
        op if op.starts_with("memory_") => services.memory.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("av_") => services.antivirus.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("clean_") => services.clean.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("agent_") => services.agents.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("voice_") => services.voice.handle(id, request),
        #[cfg(target_os = "macos")]
        op if flash::handles(op) => services.flash.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("mac_") => services.calendar.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("translate_") => translate::handle(out, id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("tunnel_") => services.tunnels.handle(id, request),
        #[cfg(target_os = "macos")]
        op if op.starts_with("pdf_") => viewer::handle(out, id, request),
        #[cfg(target_os = "macos")]
        op if media::handles(op) => services.media.handle(id, request),
        _ => return core(out, store, id, request),
    }
    Ok(())
}

fn core(out: &Output, store: &mut Option<Store>, id: u64, request: Value) -> io::Result<()> {
    let op = request["op"].as_str().unwrap_or_default().to_owned();
    let request: Request = match serde_json::from_value(request) {
        Ok(r) => r,
        Err(e) => return reply(out, id, Err(unknown(&op, &e))),
    };
    // Once something has been opened, it must shut again when the person leaves.
    if matches!(request, Request::LockOpen { .. }) {
        lock::watch(out);
    }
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
    matches!(request, Request::ItemPickApp { .. } | Request::ItemPickFile { .. } | Request::Export {} | Request::BookFind { .. } | Request::LockOpen { .. } | Request::LockSet { on: false, .. })
}

fn run(store: &Store, request: Request) -> Result<Value, Failure> {
    Ok(handle(store, request, &desktop::System)?)
}

pub(crate) fn open_store() -> Result<Store, Failure> {
    let dir = data_dir().map_err(storage)?;
    install::private_dir(&dir).map_err(storage)?;
    let file = dir.join("data.fnq");
    let key = key::load(&dir, &file)?;
    let mut store = Store::open(&file, key)?;
    store.share(lock::opened());
    Ok(store)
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
    fn what_is_missing_here_is_told_from_what_nobody_knows() {
        let code = |request: serde_json::Value| {
            let op = request["op"].as_str().unwrap().to_owned();
            super::unknown(&op, &serde_json::from_value::<fnq_core::api::Request>(request).err().unwrap()).code
        };
        let missing = if cfg!(target_os = "macos") { "invalid" } else { "not_here" };
        assert_eq!(code(serde_json::json!({ "op": "voice_state" })), missing);
        assert_eq!(code(serde_json::json!({ "op": "flash_make" })), missing);
        assert_eq!(code(serde_json::json!({ "op": "nonsense" })), "invalid");
        // The cards themselves are there, and only this request is wrong.
        assert_eq!(code(serde_json::json!({ "op": "flash_grade", "id": 5 })), "invalid");
    }

    #[test]
    fn a_trial_has_its_own_data() {
        let name = if cfg!(feature = "trial-data") { "fnq-trial" } else { "fnq" };
        assert!(super::data_dir().unwrap().ends_with(name));
    }
}
