//! Encrypted local storage and rules for fnq folders and the board.

pub mod api;
pub mod backup;
pub mod books;
mod browsers;
pub mod media;
pub mod model;
pub mod events;
pub mod files;
pub mod flash;
pub mod lock;
pub mod memory;
mod otp;
mod picture;
pub mod quarantine;
pub mod replay;
pub mod reshape;
pub mod routes;
pub mod search;
pub mod servers;
pub mod shelf;
pub mod stats;
pub mod store;
pub mod tables;
pub mod vault;
pub mod vault_api;
mod vault_hold;
pub mod vault_item;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("not found")]
    NotFound,
    #[error("this card was changed elsewhere")]
    Conflict,
    #[error("invalid input: {0}")]
    Invalid(&'static str),
    #[error("the data cannot be decrypted with this key")]
    Decrypt,
    #[error("the system action failed: {0}")]
    Desktop(String),
    #[error("storage error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("data format error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("no secure random source")]
    Random,
    #[error("the vault is locked")]
    Locked,
    #[error("the folder is locked")]
    Shut,
    #[error("the vault already exists")]
    Exists,
    #[error("the recovery code has a typing mistake")]
    BadCode,
    #[error("this is not the vault's recovery code")]
    WrongCode,
    #[error("the vault must keep a recovery code")]
    LastRecovery,
    #[error("a folder cannot be moved from another disk")]
    OtherDisk,
    #[error("the name is taken")]
    NameTaken,
    #[error("not a key for one-time codes")]
    BadSetup,
    #[error("the login belongs to another site")]
    WrongSite,
    #[error("a newer fnq has made this file")]
    Newer,
    #[error("the Keychain was not allowed to give out the key of the other browser")]
    BrowserKeyDenied,
    #[error("the other browser has no key in the Keychain")]
    BrowserKeyMissing,
    #[error("the files of the other browser cannot be read")]
    BrowserFiles,
    #[error("this system does not have it")]
    NotHere,
    #[error("the system has no store for keys")]
    NoKeyStore,
    #[error("this is not the vault's password")]
    WrongPassword,
    #[error("the password is too easy to guess")]
    WeakPassword,
    #[error("the vault's password belongs to another computer")]
    OtherComputer,
}

impl Error {
    /// Stable identifier used by the interface to pick a translated message.
    pub fn code(&self) -> &'static str {
        match self {
            Error::NotFound => "not_found",
            Error::Conflict => "conflict",
            Error::Invalid(_) => "invalid",
            Error::Decrypt => "decrypt",
            Error::Desktop(_) => "desktop",
            Error::Locked => "vault_locked",
            Error::Shut => "folder_locked",
            Error::Exists => "vault_exists",
            Error::BadCode => "bad_code",
            Error::WrongCode => "wrong_code",
            Error::LastRecovery => "last_recovery",
            Error::OtherDisk => "other_disk",
            Error::NameTaken => "name_taken",
            Error::BadSetup => "bad_setup",
            Error::WrongSite => "wrong_site",
            Error::Newer => "newer",
            Error::BrowserKeyDenied => "browser_key_denied",
            Error::BrowserKeyMissing => "browser_key_missing",
            Error::BrowserFiles => "browser_files",
            Error::NotHere => "not_here",
            Error::NoKeyStore => "keychain_missing",
            Error::WrongPassword => "wrong_password",
            Error::WeakPassword => "weak_password",
            Error::OtherComputer => "other_computer",
            Error::Sqlite(_) | Error::Json(_) | Error::Random => "storage",
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

pub(crate) fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| Error::Random)?;
    Ok(bytes)
}

/// A random 128-bit identifier in hex.
pub fn new_id() -> Result<String> {
    let bytes: [u8; 16] = random()?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
