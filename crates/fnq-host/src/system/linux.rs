use std::collections::HashMap;
use std::ffi::OsStr;
use std::future::poll_fn;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::{fs, io};

use fnq_core::{Error, Result};
use zbus::export::futures_core::Stream;
use zbus::{Connection, MatchRule, Message, MessageStream, OwnedObjectPath, OwnedVariant, Proxy, Variant, block_on};

use super::Choose;

pub fn data_home() -> io::Result<PathBuf> {
    // The rule of the desktop: a path that does not begin at the root does not count.
    let set = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|p| p.is_absolute());
    set.map_or_else(|| Ok(crate::home()?.join(".local/share")), Ok)
}

pub fn config_home() -> io::Result<PathBuf> {
    let set = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute());
    set.map_or_else(|| Ok(crate::home()?.join(".config")), Ok)
}

/// The name of this computer. Other devices find it under this with `.local` if Avahi or systemd-resolved runs.
pub fn computer() -> Option<String> {
    let name = fs::read_to_string("/proc/sys/kernel/hostname").ok()?;
    Some(name.trim().split('.').next()?.to_owned()).filter(|name| !name.is_empty())
}

async fn next<S: Stream + Unpin>(stream: &mut S) -> Option<S::Item> {
    poll_fn(|cx| Pin::new(&mut *stream).poll_next(cx)).await
}

/* ---------- keys ---------- */

/// The Secret Service of the desktop: GNOME Keyring, KWallet or KeePassXC. Without one there is no key, and never
/// a file with an open one instead.
#[cfg(not(feature = "insecure-test-key"))]
pub struct Keys(&'static str);

#[cfg(not(feature = "insecure-test-key"))]
mod keys {
    use std::collections::HashMap;
    use std::path::Path;

    use secret_service::blocking::{Collection, SecretService};
    use secret_service::{EncryptionType, Error};

    use super::Keys;
    use crate::Failure;
    use crate::key::KeyStore;

    /// Nobody answers, or somebody who has no store.
    fn failure(e: Error) -> Failure {
        let absent = match &e {
            Error::Unavailable => true,
            Error::Zbus(e) => is_absent(&e.to_string()),
            Error::ZbusFdo(e) => is_absent(&e.to_string()),
            _ => false,
        };
        Failure { code: if absent { "keychain_missing" } else { "keychain" }, message: e.to_string() }
    }

    fn is_absent(message: &str) -> bool {
        ["ServiceUnknown", "NameHasNoOwner", "was not provided by any .service files", "No such file or directory"].iter().any(|m| message.contains(m))
    }

    impl Keys {
        pub fn new(service: &'static str, _: &Path) -> Self {
            Keys(service)
        }

        fn names<'a>(&'a self, name: &'a str) -> HashMap<&'a str, &'a str> {
            HashMap::from([("application", self.0), ("name", name)])
        }

        fn with<T>(&self, work: impl FnOnce(&Collection) -> Result<T, Error>) -> Result<T, Failure> {
            // What goes over the bus is encrypted, so nobody can read the key by listening there.
            let service = SecretService::connect(EncryptionType::Dh).map_err(failure)?;
            let store = match service.get_default_collection() {
                // A new computer may have none yet. The desktop then asks for a password for it.
                Err(Error::NoResult) => service.create_collection("Login", "default"),
                other => other,
            }
            .map_err(failure)?;
            if store.is_locked().map_err(failure)? {
                store.unlock().map_err(failure)?;
            }
            work(&store).map_err(failure)
        }
    }

    impl KeyStore for Keys {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Failure> {
            self.with(|store| store.search_items(self.names(name))?.first().map(|item| item.get_secret()).transpose())
        }
        fn set(&self, name: &str, key: &[u8]) -> Result<(), Failure> {
            self.with(|store| store.create_item(&format!("{} {name}", self.0), self.names(name), key, true, "application/octet-stream").map(drop))
        }
        fn delete(&self, name: &str) -> Result<(), Failure> {
            self.with(|store| store.search_items(self.names(name))?.iter().try_for_each(|item| item.delete()))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn knows_when_there_is_no_store() {
            assert_eq!(failure(Error::Unavailable).code, "keychain_missing");
            assert_eq!(failure(Error::Prompt).code, "keychain");
            assert!(is_absent("org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.secrets was not provided by any .service files"));
        }
    }
}

/* ---------- picking and opening ---------- */

const PORTAL: &str = "org.freedesktop.portal.Desktop";

/// Shows the picker of the desktop. Empty means that the person cancelled.
pub fn choose(what: Choose) -> Result<Vec<PathBuf>> {
    let uris = block_on(portal(what)).map_err(|e| Error::Desktop(e.to_string()))?;
    let paths: Option<Vec<PathBuf>> = uris.iter().map(|u| from_uri(u)).collect();
    paths.ok_or(Error::Invalid("unsupported file name"))
}

async fn portal(what: Choose) -> zbus::Result<Vec<String>> {
    let bus = Connection::session().await?;
    // The answer comes to an address that is made of our own name and a word of our choice.
    let me = bus.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
    let token = format!("fnq{}", fnq_core::new_id().map_err(|e| zbus::Error::Failure(e.to_string()))?);
    let request = Proxy::new(&bus, PORTAL, format!("/org/freedesktop/portal/desktop/request/{me}/{token}"), "org.freedesktop.portal.Request").await?;
    let mut answers = request.receive_signal("Response").await?;

    let mut options: HashMap<&str, Variant> = HashMap::from([("handle_token", Variant::from(token.as_str()))]);
    match what {
        Choose::File => {}
        Choose::Files => drop(options.insert("multiple", true.into())),
        Choose::Folder => drop(options.insert("directory", true.into())),
        Choose::App => {
            options.insert("filters", vec![("*.desktop", vec![(0u32, "*.desktop")])].into());
            options.insert("current_folder", b"/usr/share/applications\0".to_vec().into());
        }
        Choose::Passwords => drop(options.insert("filters", vec![("CSV, JSON", vec![(0u32, "*.csv"), (0u32, "*.json")])].into())),
    }
    let files = Proxy::new(&bus, PORTAL, "/org/freedesktop/portal/desktop", "org.freedesktop.portal.FileChooser").await?;
    let _: OwnedObjectPath = files.call("OpenFile", &("", "FnQ", options)).await?;

    let gone = || zbus::Error::Failure("the desktop has not answered".into());
    let answer = next(&mut answers).await.ok_or_else(gone)?;
    let body = answer.body();
    let (code, mut results): (u32, HashMap<String, OwnedVariant>) = body.deserialize()?;
    match code {
        0 => results.remove("uris").and_then(|u| Vec::<String>::try_from(u).ok()).ok_or_else(gone),
        1 => Ok(Vec::new()),
        _ => Err(gone()),
    }
}

/// The path in `file:///home/ann/a%20b`.
fn from_uri(uri: &str) -> Option<PathBuf> {
    let mut rest = uri.strip_prefix("file://")?.as_bytes();
    let mut path = Vec::new();
    while let Some((first, more)) = rest.split_first() {
        rest = more;
        path.push(if *first == b'%' {
            let (digits, more) = rest.split_at_checked(2)?;
            rest = more;
            u8::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok()?
        } else {
            *first
        });
    }
    // Something between the slashes would be the name of another computer.
    path.starts_with(b"/").then(|| PathBuf::from(OsStr::from_bytes(&path)))
}

/// Hands a file or an address to the program that it belongs to. A program is started by its entry in the menu.
pub fn hand_over(what: &OsStr) -> Result<()> {
    let mut command = if Path::new(what).extension().is_some_and(|e| e == "desktop") {
        let mut gio = Command::new("gio");
        gio.arg("launch");
        gio
    } else {
        Command::new("xdg-open")
    };
    let out = command.arg(what).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    match out {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(Error::Desktop(format!("{status}"))),
        Err(e) => Err(Error::Desktop(e.to_string())),
    }
}

/// The list of vaults that Obsidian keeps for itself.
#[cfg(not(feature = "insecure-test-key"))]
pub fn obsidian() -> io::Result<PathBuf> {
    Ok(config_home()?.join("obsidian/obsidian.json"))
}

/* ---------- leaving ---------- */

/// Calls `left` whenever the screen is locked or the computer goes to sleep. Returns only if it cannot watch.
pub fn watch(left: impl Fn() + Send + Sync + 'static) {
    let left = Arc::new(left);
    let signals: [(bool, &str, &str, fn(&Message) -> bool); 5] = [
        (false, "org.freedesktop.ScreenSaver", "ActiveChanged", is_true),
        (false, "org.gnome.ScreenSaver", "ActiveChanged", is_true),
        (true, "org.freedesktop.login1.Manager", "PrepareForSleep", is_true),
        (true, "org.freedesktop.login1.Session", "Lock", |_| true),
        (true, "org.freedesktop.DBus.Properties", "PropertiesChanged", is_locked),
    ];
    let all = signals.map(|(system, interface, member, counts)| {
        let left = Arc::clone(&left);
        // Desktops differ in what they tell, and the others then just stay silent.
        std::thread::spawn(move || {
            if let Err(e) = block_on(listen(system, interface, member, counts, &*left)) {
                eprintln!("fnq-host: {interface}: {e}");
            }
        })
    });
    all.into_iter().for_each(|t| drop(t.join()));
}

async fn listen(system: bool, interface: &str, member: &str, counts: fn(&Message) -> bool, left: &(impl Fn() + Send + Sync)) -> zbus::Result<()> {
    let bus = if system { Connection::system().await? } else { Connection::session().await? };
    let mut rule = MatchRule::builder().msg_type(zbus::message::Type::Signal).interface(interface).member(member);
    if system {
        rule = rule.sender("org.freedesktop.login1");
    }
    let mut signals = MessageStream::for_match_rule(rule.build()?, &bus, None).await?;
    while let Some(message) = next(&mut signals).await {
        if counts(&message?) {
            left();
        }
    }
    Ok(())
}

fn is_true(message: &Message) -> bool {
    message.body().deserialize::<bool>().unwrap_or(false)
}

/// Some desktops only change this word of the session.
fn is_locked(message: &Message) -> bool {
    let body = message.body();
    let Ok((of, changed, _)) = body.deserialize::<(String, HashMap<String, OwnedVariant>, Vec<String>)>() else { return false };
    of == "org.freedesktop.login1.Session" && changed.get("LockedHint").is_some_and(|v| matches!(Variant::try_from(v), Ok(Variant::Bool(true))))
}

/* ---------- what a chosen folder is ---------- */

/// Folders that programs of clouds make in the home folder, and where the desktop shows accounts.
const CLOUDS: [&str; 8] = ["Dropbox", "OneDrive", "Google Drive", "GoogleDrive", "Nextcloud", "ownCloud", "pCloudDrive", "Yandex.Disk"];

/// Whether what lies there goes to somebody's cloud, as far as the name of the folder tells.
pub fn is_cloud(path: &Path, home: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    let (path, home) = (real(path), real(home));
    CLOUDS.iter().any(|c| path.starts_with(home.join(c))) || path.components().any(|c| c.as_os_str() == "gvfs")
}

/// Whether both lie on one disk. A backup there does not outlive the disk.
pub fn same_disk(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_come_from_the_answers_of_the_desktop() {
        assert_eq!(from_uri("file:///home/ann/a%20b/%D0%BC.pdf").unwrap(), Path::new("/home/ann/a b/м.pdf"));
        for bad in ["https://example.com/", "file://server/x", "file:///a%2", "file:///a%zz", ""] {
            assert!(from_uri(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn folders_of_clouds_are_recognized() {
        let home = tempfile::tempdir().unwrap();
        for dir in ["Dropbox/x", "Documents"] {
            fs::create_dir_all(home.path().join(dir)).unwrap();
        }
        std::os::unix::fs::symlink(home.path().join("Dropbox"), home.path().join("link")).unwrap();
        let cloud = |p: &str| is_cloud(&home.path().join(p), home.path());
        assert!(cloud("Dropbox/x") && cloud("link/x") && is_cloud(Path::new("/run/user/1000/gvfs/google-drive:x"), home.path()));
        assert!(!cloud("Documents"));
        assert!(same_disk(home.path(), &home.path().join("Documents")));
    }

    /// Needs a session bus of its own, or a real screen saver would be taken for the one here.
    #[test]
    #[ignore = "needs a session bus; run with --ignored under dbus-run-session"]
    fn hears_that_the_screen_is_locked() {
        let (tell, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || watch(move || { let _ = tell.send(()); }));
        let bus = block_on(Connection::session()).unwrap();
        let say = |on: bool| block_on(bus.emit_signal(None::<&str>, "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver", "ActiveChanged", &on)).unwrap();
        // The listener takes a moment to begin, and a screen that opens again is no reason.
        let locked = (0..100).any(|_| {
            say(false);
            assert!(heard.try_recv().is_err());
            say(true);
            heard.recv_timeout(std::time::Duration::from_millis(100)).is_ok()
        });
        assert!(locked);
    }
}
