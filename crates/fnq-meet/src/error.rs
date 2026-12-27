#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Core(#[from] fnq_core::Error),
    #[error("the connection broke: {0}")]
    Broken(String),
    /// Whoever it was has got no answer.
    #[error("this device is not known here")]
    Stranger,
    #[error("this is not a code of fnq")]
    BadCode,
    #[error("the code is too old or was used by another phone")]
    OldCode,
    #[error("the computer with this code is another one")]
    OtherComputer,
    #[error("the person at the computer has stopped the exchange")]
    Stopped,
    #[error("the other device does not follow the rules: {0}")]
    Rules(&'static str),
    #[error("the other device needs a newer fnq")]
    TheyAreOld,
    #[error("the other device has a newer fnq")]
    WeAreOld,
}

impl Error {
    /// Stable identifier used by the interface to pick a translated message.
    pub fn code(&self) -> &'static str {
        match self {
            Error::Core(e) => e.code(),
            Error::Broken(_) => "meet_broken",
            Error::Stranger => "meet_stranger",
            Error::BadCode => "meet_bad_code",
            Error::OldCode => "meet_old_code",
            Error::OtherComputer => "meet_other_computer",
            Error::Stopped => "meet_stopped",
            Error::Rules(_) => "meet_rules",
            Error::TheyAreOld => "meet_they_are_old",
            Error::WeAreOld => "meet_we_are_old",
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Broken(e.to_string())
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Core(e.into())
    }
}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error::Core(e.into())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
