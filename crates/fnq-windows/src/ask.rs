//! The window of Windows that lets a person choose files.

use std::num::NonZeroIsize;
use std::path::PathBuf;

use raw_window_handle::{DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle};
use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

/// What may be chosen.
pub struct Ask<'a> {
    pub folder: bool,
    pub many: bool,
    /// A name for the kinds of files, and their endings. Without it every file can be chosen.
    pub kinds: Option<(&'a str, &'a [&'a str])>,
    /// Where to begin.
    pub from: Option<PathBuf>,
}

/// The window that the person has just clicked in. Without it the question could open behind the browser.
struct Front(NonZeroIsize);

impl HasWindowHandle for Front {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        // SAFETY: it is only the number of a window. If the window has gone meanwhile, Windows refuses it.
        Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(self.0))) })
    }
}

impl HasDisplayHandle for Front {
    fn display_handle(&self) -> Result<DisplayHandle<'_>, HandleError> {
        Ok(DisplayHandle::windows())
    }
}

/// Empty means that the person cancelled.
pub fn ask(what: &Ask) -> Vec<PathBuf> {
    let mut window = rfd::FileDialog::new();
    // SAFETY: takes nothing and answers a number.
    if let Some(front) = NonZeroIsize::new(unsafe { GetForegroundWindow() } as isize) {
        window = window.set_parent(&Front(front));
    }
    if let Some((name, endings)) = what.kinds {
        window = window.add_filter(name, endings);
    }
    if let Some(from) = &what.from {
        window = window.set_directory(from);
    }
    match (what.folder, what.many) {
        (true, _) => window.pick_folder().into_iter().collect(),
        (_, true) => window.pick_files().unwrap_or_default(),
        _ => window.pick_file().into_iter().collect(),
    }
}
