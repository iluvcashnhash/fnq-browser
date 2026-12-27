//! What fnq asks of Windows itself: small safe functions around the calls that the standard library does not have.
//! On every other system this crate is empty.
#![cfg(windows)]

mod ask;
mod shut;

use std::ffi::OsStr;
use std::fs::File;
use std::io;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use std::ptr::{null, null_mut};

use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};
use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, GetDiskFreeSpaceExW, GetFileInformationByHandle};
use windows_sys::Win32::System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize};
use windows_sys::Win32::System::RemoteDesktop::{
    WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK, WTSFreeMemory, WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx,
};
use windows_sys::Win32::UI::Shell::{SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use zeroize::Zeroize;

pub use ask::{Ask, ask};
pub use shut::{Process, Shut, start};

/// Text as Windows wants it, with a 0 at the end. A 0 inside would cut it off, so it is refused.
fn wide(text: &OsStr) -> io::Result<Vec<u16>> {
    let mut out: Vec<u16> = text.encode_wide().collect();
    if out.contains(&0) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    out.push(0);
    Ok(out)
}

fn check(ok: i32) -> io::Result<()> {
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/* ---------- secrets ---------- */

fn blob(bytes: &[u8]) -> io::Result<CRYPT_INTEGER_BLOB> {
    // Windows only reads from it, although the type does not say so.
    Ok(CRYPT_INTEGER_BLOB { cbData: bytes.len().try_into().map_err(|_| io::ErrorKind::InvalidInput)?, pbData: bytes.as_ptr().cast_mut() })
}

/// Copies what Windows has answered and wipes its own copy.
fn take(ok: i32, out: CRYPT_INTEGER_BLOB) -> io::Result<Vec<u8>> {
    check(ok)?;
    if out.pbData.is_null() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    // SAFETY: Windows answered with a block of this size that belongs to us until `LocalFree`.
    unsafe {
        let theirs = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let ours = theirs.to_vec();
        theirs.zeroize();
        LocalFree(out.pbData.cast());
        Ok(ours)
    }
}

/// Seals a secret so that only this person on this computer can open it. `about` has to be the same again.
pub fn seal(secret: &[u8], about: &[u8]) -> io::Result<Vec<u8>> {
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let (secret, about) = (blob(secret)?, blob(about)?);
    // SAFETY: both blobs point to slices that outlive the call, and `out` is ours.
    let ok = unsafe { CryptProtectData(&secret, null(), &about, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    take(ok, out)
}

pub fn unseal(sealed: &[u8], about: &[u8]) -> io::Result<Vec<u8>> {
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let (sealed, about) = (blob(sealed)?, blob(about)?);
    // SAFETY: as above.
    let ok = unsafe { CryptUnprotectData(&sealed, null_mut(), &about, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
    take(ok, out)
}

/* ---------- disks ---------- */

/// Bytes that this person can still write to the disk of `path`.
pub fn free_space(path: &Path) -> Option<u64> {
    // Windows wants a folder here.
    let folder = if path.is_dir() { path } else { path.parent()? };
    let folder = wide(folder.as_os_str()).ok()?;
    let mut free = 0;
    // SAFETY: the text ends with a 0, `free` is ours, and the other answers are not wanted.
    let ok = unsafe { GetDiskFreeSpaceExW(folder.as_ptr(), &mut free, null_mut(), null_mut()) };
    (ok != 0).then_some(free)
}

/// The number of the disk that a file or folder lies on.
pub fn volume(path: &Path) -> io::Result<u32> {
    // Folders open only with this flag. No right to read is needed.
    let file = File::options().access_mode(0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(path)?;
    let mut about = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle is open and `about` is ours.
    check(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut about) })?;
    Ok(about.dwVolumeSerialNumber)
}

/* ---------- the person's session ---------- */

/// Whether the screen is locked. `None` if Windows does not tell.
pub fn is_locked() -> Option<bool> {
    let (mut buffer, mut size) = (null_mut(), 0);
    // SAFETY: a null server is this computer. `buffer` and `size` are ours.
    let ok = unsafe { WTSQuerySessionInformationW(null_mut(), WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut buffer, &mut size) };
    if ok == 0 || buffer.is_null() {
        return None;
    }
    // SAFETY: with this question the answer is a WTSINFOEXW, if it is long enough. It is freed once.
    let flags = unsafe {
        let flags = (size as usize >= size_of::<WTSINFOEXW>()).then(|| {
            let info = &*buffer.cast::<WTSINFOEXW>();
            (info.Level == 1).then(|| info.Data.WTSInfoExLevel1.SessionFlags)
        });
        WTSFreeMemory(buffer.cast());
        flags.flatten()?
    };
    // -1 stands for unknown.
    u32::try_from(flags).ok().map(|f| f == WTS_SESSIONSTATE_LOCK)
}

/* ---------- opening ---------- */

/// Lets this thread talk to the shell, for as long as the value lives.
struct Com(bool);

impl Com {
    fn new() -> Self {
        // SAFETY: undone on the same thread, because the value cannot leave the function that made it.
        Com(unsafe { CoInitializeEx(null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32) } >= 0)
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: only after a call that has worked.
            unsafe { CoUninitialize() };
        }
    }
}

/// Hands a file, a program or an address to whatever it belongs to.
pub fn open(what: &OsStr) -> io::Result<()> {
    let what = wide(what)?;
    let _com = Com::new();
    let mut order = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        // The thread may end right after this, and nobody would see a window with an error.
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpFile: what.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // SAFETY: the text ends with a 0 and outlives the call. Everything else is null.
    check(unsafe { ShellExecuteExW(&mut order) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_opens_only_with_the_same_words() {
        let sealed = seal(b"a key", b"fnq test").unwrap();
        assert!(!sealed.windows(5).any(|w| w == b"a key"));
        assert_eq!(unseal(&sealed, b"fnq test").unwrap(), b"a key");
        assert!(unseal(&sealed, b"another").is_err());
        let mut broken = sealed.clone();
        let last = broken.len() - 1;
        broken[last] ^= 1;
        assert!(unseal(&broken, b"fnq test").is_err());
    }

    #[test]
    fn knows_the_disk() {
        let dir = std::env::temp_dir();
        assert!(free_space(&dir).unwrap() > 0);
        assert_eq!(volume(&dir).unwrap(), volume(&dir.join("..")).unwrap());
        assert!(volume(&dir.join("not there")).is_err());
    }
}
