//! Which program the Mac opens PDF files with. With the owner's yes that is FnQ, and then a PDF that has just been
//! downloaded is shown at once.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Failure, Output, reply, storage};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    /// Whether this host belongs to an app that can show a PDF. `sure` also asks macOS which program it uses now.
    PdfState {
        #[serde(default)]
        sure: bool,
    },
    /// Makes FnQ the program for PDF files, and tells which one it was before.
    PdfTake {},
    /// Gives them back to the program from before, or to Preview if that one is gone.
    PdfGiveBack { to: Option<PathBuf> },
    PdfOpen { path: PathBuf },
}

pub fn handle(out: &Output, id: u64, request: Value) {
    let out = Arc::clone(out);
    // macOS may ask the person first, and nobody else has to wait for that.
    std::thread::spawn(move || {
        let _ = reply(&out, id, answer(request));
    });
}

fn answer(request: Value) -> Result<Value, Failure> {
    let request = serde_json::from_value(request).map_err(|e| Failure { code: "invalid", message: e.to_string() })?;
    let own = own_app();
    if let Request::PdfState { sure } = request {
        let mine = match &own {
            Some(own) if sure => Some(same(&system::viewer()?, own)),
            _ => None,
        };
        return Ok(json!({ "here": own.is_some(), "mine": mine }));
    }
    let own = own.ok_or(Failure { code: "pdf_no_app", message: "fnq runs outside of FnQ".into() })?;
    match request {
        Request::PdfState { .. } => unreachable!("answered above"),
        Request::PdfTake {} => {
            let before = system::viewer()?;
            system::set_viewer(&own)?;
            // The person may have said no to macOS.
            if !same(&system::viewer()?, &own) {
                return Err(Failure { code: "pdf_refused", message: "macOS kept the other program".into() });
            }
            Ok(json!({ "before": (!same(&before, &own) && !before.as_os_str().is_empty()).then_some(before) }))
        }
        Request::PdfGiveBack { to } => {
            // Chosen anew in the meantime, it stays as it is.
            if same(&system::viewer()?, &own) {
                let to = to.filter(|p| is_app(p) && p.is_dir()).unwrap_or_else(|| "/System/Applications/Preview.app".into());
                system::set_viewer(&to)?;
            }
            Ok(json!({}))
        }
        Request::PdfOpen { path } => {
            if !is_pdf(&path) {
                return Err(Failure { code: "pdf_not_one", message: "this is no PDF".into() });
            }
            system::open(&own, &path)?;
            Ok(json!({}))
        }
    }
}

fn is_app(path: &Path) -> bool {
    path.is_absolute() && path.extension().is_some_and(|e| e == "app")
}

fn same(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    real(a) == real(b)
}

/// The app around this program. Next to another browser there is none.
#[cfg(any(test, not(feature = "insecure-test-key")))]
fn app_of(program: &Path) -> Option<PathBuf> {
    program.ancestors().filter(|p| is_app(p)).last().map(Into::into)
}

/// Readers look for the mark in the first kilobyte, so some files have other bytes before it.
fn is_pdf(path: &Path) -> bool {
    let mut start = Vec::new();
    path.is_absolute()
        && File::open(path).and_then(|f| f.take(1024).read_to_end(&mut start)).is_ok()
        && start.windows(5).any(|w| w == b"%PDF-")
}

#[cfg(not(feature = "insecure-test-key"))]
fn own_app() -> Option<PathBuf> {
    app_of(&std::env::current_exe().ok()?.canonicalize().ok()?)
}

#[cfg(not(feature = "insecure-test-key"))]
mod system {
    use super::*;
    use std::process::Command;

    fn run(command: &mut Command) -> Result<String, Failure> {
        let out = command.output().map_err(storage)?;
        if !out.status.success() {
            return Err(Failure { code: "pdf_refused", message: String::from_utf8_lossy(&out.stderr).trim().into() });
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').into())
    }

    /// Empty if there is none.
    pub fn viewer() -> Result<PathBuf, Failure> {
        run(Command::new(crate::install::helper_path().map_err(storage)?).arg("viewer")).map(Into::into)
    }
    pub fn set_viewer(app: &Path) -> Result<(), Failure> {
        run(Command::new(crate::install::helper_path().map_err(storage)?).arg("set-viewer").arg(app)).map(drop)
    }
    pub fn open(app: &Path, file: &Path) -> Result<(), Failure> {
        run(Command::new("/usr/bin/open").arg("-a").arg(app).arg(file)).map(drop)
    }
}

/// A test must never change which programs the person uses. Here a folder of the test plays the Mac.
#[cfg(feature = "insecure-test-key")]
fn own_app() -> Option<PathBuf> {
    let app = crate::data_dir().ok()?.join("Test.app");
    app.is_dir().then_some(app)
}

#[cfg(feature = "insecure-test-key")]
mod system {
    use super::*;
    use std::fs;

    fn note(name: &str) -> Result<PathBuf, Failure> {
        Ok(crate::data_dir().map_err(storage)?.join(name))
    }
    pub fn viewer() -> Result<PathBuf, Failure> {
        Ok(fs::read_to_string(note("pdf-viewer")?).unwrap_or_default().into())
    }
    pub fn set_viewer(app: &Path) -> Result<(), Failure> {
        // The person says no.
        if note("pdf-no")?.exists() {
            return Ok(());
        }
        fs::write(note("pdf-viewer")?, app.to_string_lossy().as_bytes()).map_err(storage)
    }
    pub fn open(_: &Path, file: &Path) -> Result<(), Failure> {
        let name = note("pdf-opened")?;
        let before = fs::read_to_string(&name).unwrap_or_default();
        fs::write(name, format!("{before}{}\n", file.display())).map_err(storage)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_is_the_outermost_one() {
        let program = Path::new("/Applications/FnQ.app/Contents/Helpers/fnq Helper.app/Contents/MacOS/fnq-host");
        assert_eq!(app_of(program), Some("/Applications/FnQ.app".into()));
        assert_eq!(app_of(Path::new("/Users/me/Library/Application Support/fnq/bin/fnq-host")), None);
    }

    #[test]
    fn only_a_pdf_is_one() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str, bytes: &[u8]| {
            let path = dir.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        };
        assert!(is_pdf(&file("a", b"%PDF-1.7\n")));
        assert!(is_pdf(&file("b", b"\xef\xbb\xbf\n%PDF-1.4\n")));
        assert!(!is_pdf(&file("c.pdf", b"#!/bin/sh\n")));
        assert!(!is_pdf(&dir.path().join("none.pdf")));
        assert!(!is_pdf(Path::new("relative.pdf")));
    }
}
