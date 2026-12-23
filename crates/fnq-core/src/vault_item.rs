use std::fmt;

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

/// Text that is wiped from memory after use and never shows up in logs.
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(Zeroizing<String>);

impl Secret {
    pub fn new(text: impl Into<String>) -> Self {
        Secret(Zeroizing::new(text.into()))
    }
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[hidden]")
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VaultItem {
    pub id: String,
    pub title: String,
    pub note: Secret,
    pub trashed: bool,
    pub created: i64,
    pub updated: i64,
    pub data: VaultData,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum VaultData {
    Login {
        /// Origins such as `https://example.com`. Only these are ever filled.
        sites: Vec<String>,
        username: String,
        password: Secret,
        /// Earlier passwords, newest first.
        #[serde(default)]
        old: Vec<Secret>,
        /// The key for one-time codes, as the site gave it. Empty without two-step sign-in.
        #[serde(default)]
        otp: Secret,
    },
    /// The security code is deliberately not a field.
    Card { holder: String, number: Secret, month: String, year: String },
    Address {
        name: String,
        street: String,
        city: String,
        region: String,
        postcode: String,
        country: String,
        phone: String,
        email: String,
    },
}
