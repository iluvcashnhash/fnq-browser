//! Locked folders in the host: which are open, who is asked, and when all shut again.

use std::sync::{Arc, LazyLock, Once};

use fnq_core::lock::Opened;

use crate::{Output, announce};

/// One for the whole program, so that every store knows of the same open folders.
static OPENED: LazyLock<Arc<Opened>> = LazyLock::new(Arc::default);

pub fn opened() -> Arc<Opened> {
    Arc::clone(&OPENED)
}

/// Shuts every folder when the screen locks or the computer goes to sleep.
pub fn watch(out: &Output) {
    static WATCHING: Once = Once::new();
    WATCHING.call_once(|| {
        let out = Arc::clone(out);
        std::thread::spawn(move || {
            crate::system::watch(move || {
                OPENED.shut_all();
                let _ = announce(&out, "folders");
            });
        });
    });
}

/// `false` means that the person did not say who they are.
#[cfg(all(target_os = "macos", not(feature = "insecure-test-key")))]
pub fn ask_person() -> fnq_core::Result<bool> {
    helper("confirm")
}

/// Whether there is a way to ask at all: a Mac without a password has none.
#[cfg(all(target_os = "macos", not(feature = "insecure-test-key")))]
pub fn can_ask() -> fnq_core::Result<bool> {
    helper("can-confirm")
}

/// A "no" of the helper is the same code as a person who cancels.
#[cfg(all(target_os = "macos", not(feature = "insecure-test-key")))]
fn helper(command: &str) -> fnq_core::Result<bool> {
    const NO: i32 = 2;
    let failed = |e: String| fnq_core::Error::Desktop(e);
    let out = std::process::Command::new(crate::install::helper_path().map_err(|e| failed(e.to_string()))?)
        .arg(command)
        .output()
        .map_err(|e| failed(e.to_string()))?;
    match out.status.code() {
        Some(0) => Ok(true),
        Some(NO) => Ok(false),
        _ => Err(failed(String::from_utf8_lossy(&out.stderr).trim().to_owned())),
    }
}

/// No test can touch Touch ID: the answer is read from a file of the test, and is yes without one.
#[cfg(all(target_os = "macos", feature = "insecure-test-key"))]
pub fn ask_person() -> fnq_core::Result<bool> {
    let answer = crate::data_dir().ok().and_then(|d| std::fs::read_to_string(d.join("confirm")).ok());
    Ok(answer.is_none_or(|a| a.trim() != "no"))
}

#[cfg(all(target_os = "macos", feature = "insecure-test-key"))]
pub fn can_ask() -> fnq_core::Result<bool> {
    Ok(true)
}
