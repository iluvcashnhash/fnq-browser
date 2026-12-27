//! The vault file and the ways to open it.
//!
//! One random master key encrypts the records. Every unlock method is a slot:
//! a P-256 public key and a copy of the master key encrypted to it. Wrapping
//! needs only the public half, so the master key can be replaced without
//! having every method at hand.

use std::path::Path;

use chacha20poly1305::{KeyInit, XChaCha20Poly1305};
use hkdf::Hkdf;
use p256::elliptic_curve::sec1::ToEncodedPoint;
use p256::{PublicKey, SecretKey};
use rusqlite::{Connection, OpenFlags, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::store::{Record, Store, seal, unseal};
use crate::{Error, Result, new_id, random};

const METHODS_ID: &str = "methods";

pub type Key = Zeroizing<[u8; 32]>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SlotKind {
    Recovery,
    /// `blob` is a private key only this Mac's Secure Enclave can use.
    Enclave { blob: Vec<u8> },
}

impl SlotKind {
    fn tag(&self) -> &'static str {
        match self {
            SlotKind::Recovery => "recovery",
            SlotKind::Enclave { .. } => "enclave",
        }
    }
}

/// An unlock method before it holds a copy of the master key.
#[derive(Debug, Clone)]
pub struct Method {
    pub kind: SlotKind,
    /// Uncompressed SEC1 point.
    pub public: Vec<u8>,
}

/// The trusted copy of a slot's public part. Key changes wrap to this one: the
/// slots table is readable without a key, so it can also be tampered with.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Enrolled {
    id: String,
    #[serde(flatten)]
    kind: SlotKind,
    public: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Slot {
    pub id: String,
    #[serde(flatten)]
    pub kind: SlotKind,
    public: Vec<u8>,
    /// The other half of the key agreement. Send it to the unlock method.
    pub ephemeral: Vec<u8>,
    sealed: Vec<u8>,
}

impl Slot {
    fn wrap(id: String, method: Method, master: &Key) -> Result<Self> {
        let theirs = PublicKey::from_sec1_bytes(&method.public).map_err(|_| Error::Decrypt)?;
        let ours = random_secret()?;
        let mut slot = Slot {
            id,
            kind: method.kind,
            public: method.public,
            ephemeral: public_bytes(&ours),
            sealed: Vec::new(),
        };
        slot.sealed = seal(&slot.cipher(&agree(&ours, &theirs))?, &slot.aad(), &**master)?;
        Ok(slot)
    }

    fn unwrap(&self, shared: &Key) -> Result<Key> {
        let plain = unseal(&self.cipher(shared)?, &self.aad(), &self.sealed)?;
        Ok(Zeroizing::new(plain.as_slice().try_into().map_err(|_| Error::Decrypt)?))
    }

    fn cipher(&self, shared: &Key) -> Result<XChaCha20Poly1305> {
        let salt = [self.ephemeral.as_slice(), &self.public].concat();
        let mut key = Zeroizing::new([0u8; 32]);
        Hkdf::<Sha256>::new(Some(&salt), &**shared)
            .expand(b"fnq vault slot v1", &mut *key)
            .map_err(|_| Error::Decrypt)?;
        Ok(XChaCha20Poly1305::new((&*key).into()))
    }

    fn aad(&self) -> Vec<u8> {
        format!("{}:{}", self.kind.tag(), self.id).into_bytes()
    }
}

pub struct Vault {
    pub store: Store,
    master: Key,
}

impl Vault {
    /// Makes a new vault. It appears at `path` only once it is complete.
    pub fn create(path: &Path, methods: Vec<Method>) -> Result<Self> {
        if path.exists() {
            return Err(Error::Exists);
        }
        if !methods.iter().any(|m| m.kind == SlotKind::Recovery) {
            return Err(Error::LastRecovery);
        }
        let io = |e: std::io::Error| Error::Desktop(e.to_string());
        let draft = path.with_extension(format!("{}.new", new_id()?));
        let master: Key = Zeroizing::new(random()?);
        let fresh = methods.into_iter().map(|m| Slot::wrap(new_id()?, m, &master)).collect::<Result<Vec<_>>>()?;
        let store = Store::open(&draft, master.clone())?;
        store.write(|s| {
            s.db().execute("CREATE TABLE slots (id TEXT PRIMARY KEY, json TEXT NOT NULL)", [])?;
            save(s, &fresh)
        })?;
        drop(store); // closing folds the write-ahead log into the file
        // Unlike a rename, a link never replaces a vault that appeared meanwhile.
        let linked = std::fs::hard_link(&draft, path);
        std::fs::remove_file(&draft).map_err(io)?;
        linked.map_err(|e| if path.exists() { Error::Exists } else { io(e) })?;
        // Logs left by a vault file that is gone would be replayed into this one.
        for tail in ["-wal", "-shm"] {
            let with = |extra: &str| {
                let mut name = path.as_os_str().to_owned();
                name.push(extra);
                name
            };
            if Path::new(&with(tail)).exists() {
                std::fs::rename(with(tail), with(&format!("{tail}.{}.old", new_id()?))).map_err(io)?;
            }
        }
        Ok(Vault { store: Store::open(path, master.clone())?, master })
    }

    /// `shared` is the result of the slot's method agreeing with `slot.ephemeral`.
    pub fn unlock(path: &Path, slot: &Slot, shared: &Key) -> Result<Self> {
        let master = slot.unwrap(shared)?;
        Ok(Vault { store: Store::open(path, master.clone())?, master })
    }

    pub fn unlock_with_code(path: &Path, code: &str) -> Result<Self> {
        let secret = recovery_secret(code)?;
        for slot in slots(path)?.iter().filter(|s| s.kind == SlotKind::Recovery) {
            let theirs = PublicKey::from_sec1_bytes(&slot.ephemeral).map_err(|_| Error::Decrypt)?;
            match Vault::unlock(path, slot, &agree(&secret, &theirs)) {
                Err(Error::Decrypt) => {}
                other => return other,
            }
        }
        Err(Error::WrongCode)
    }

    /// Like [`Store::write`], but refuses if another browser profile has
    /// replaced the key: records sealed with the old one would be unreadable.
    pub fn write<T>(&self, f: impl FnOnce(&Store) -> Result<T>) -> Result<T> {
        self.store.write(|s| {
            s.check()?;
            f(s)
        })
    }

    /// Drops the slots `drop` picks, adds `add` and replaces the master key, so
    /// a removed method cannot open anything written from now on.
    pub fn replace(&mut self, drop: impl Fn(&SlotKind) -> bool, add: Vec<Method>) -> Result<()> {
        let Record::Methods { list } = self.store.get(METHODS_ID)? else { return Err(Error::Decrypt) };
        let master: Key = Zeroizing::new(random()?);
        let mut fresh = Vec::new();
        for slot in list.into_iter().filter(|s| !drop(&s.kind)) {
            let method = Method { kind: slot.kind, public: slot.public };
            fresh.push(Slot::wrap(slot.id, method, &master)?);
        }
        for method in add {
            fresh.push(Slot::wrap(new_id()?, method, &master)?);
        }
        if !fresh.iter().any(|s| s.kind == SlotKind::Recovery) {
            return Err(Error::LastRecovery);
        }
        self.store.rekey(&master, |s| {
            s.check()?;
            s.db().execute("DELETE FROM slots", [])?;
            save(s, &fresh)
        })?;
        self.master = master;
        Ok(())
    }
}

/// The public half of a recovery code. Whoever has it can lock something for the code, but open nothing.
pub fn recovery_public(code: &str) -> Result<Vec<u8>> {
    Ok(public_bytes(&recovery_secret(code)?))
}

/// Whether the vault still opens with the code that `public` belongs to.
pub fn has_code(path: &Path, public: &[u8]) -> Result<bool> {
    Ok(slots(path)?.iter().any(|s| s.kind == SlotKind::Recovery && s.public == public))
}

/// A fresh key, and a slot from which only the code gets it back.
pub(crate) fn key_for_code(public: &[u8]) -> Result<(Key, Slot)> {
    let key: Key = Zeroizing::new(random()?);
    let slot = Slot::wrap(new_id()?, Method { kind: SlotKind::Recovery, public: public.to_vec() }, &key)?;
    Ok((key, slot))
}

pub(crate) fn key_with_code(slot: &Slot, code: &str) -> Result<Key> {
    let secret = recovery_secret(code)?;
    let theirs = PublicKey::from_sec1_bytes(&slot.ephemeral).map_err(|_| Error::Decrypt)?;
    slot.unwrap(&agree(&secret, &theirs)).map_err(|_| Error::WrongCode)
}

/// The unlock methods of a vault. Works while it is locked.
pub fn slots(path: &Path) -> Result<Vec<Slot>> {
    if !path.exists() {
        return Err(Error::NotFound);
    }
    list(&Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?)
}

fn list(db: &Connection) -> Result<Vec<Slot>> {
    let mut query = db.prepare("SELECT json FROM slots ORDER BY id")?;
    let rows = query.query_map([], |r| r.get::<_, String>(0))?;
    rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
}

fn save(store: &Store, slots: &[Slot]) -> Result<()> {
    for slot in slots {
        store.db().execute(
            "INSERT INTO slots (id, json) VALUES (?1, ?2)",
            params![slot.id, serde_json::to_string(slot)?],
        )?;
    }
    let list = slots
        .iter()
        .map(|s| Enrolled { id: s.id.clone(), kind: s.kind.clone(), public: s.public.clone() })
        .collect();
    store.put(METHODS_ID, &Record::Methods { list })
}

fn agree(ours: &SecretKey, theirs: &PublicKey) -> Key {
    let shared = p256::ecdh::diffie_hellman(ours.to_nonzero_scalar(), theirs.as_affine());
    Zeroizing::new((*shared.raw_secret_bytes()).into())
}

fn random_secret() -> Result<SecretKey> {
    loop {
        // Almost every 256-bit number is a valid key. Try again for the rest.
        if let Ok(key) = SecretKey::from_slice(&*Zeroizing::new(random::<32>()?)) {
            return Ok(key);
        }
    }
}

fn public_bytes(key: &SecretKey) -> Vec<u8> {
    key.public_key().to_encoded_point(false).as_bytes().to_vec()
}

/* ---------- a password of the person's own ---------- */

/// A slot that opens with a password has the same shape as one of the Secure Enclave: a private key that only
/// this computer can use. An older fnq, or a Mac, then treats it like the slot of another computer.
const PASSWORD: &[u8] = b"fnq password 1";
const SALT: usize = 16;
const COMPUTER: usize = 8;
const MEMORY_KB: u32 = 64 * 1024;
const ROUNDS: u32 = 3;

pub fn is_password(kind: &SlotKind) -> bool {
    matches!(kind, SlotKind::Enclave { blob } if blob.starts_with(PASSWORD))
}

/// `computer` is a secret that never leaves this one, so a copied vault cannot be opened by guessing.
pub fn password_method(password: &str, computer: &[u8]) -> Result<Method> {
    let salt: [u8; SALT] = random()?;
    let blob = [PASSWORD, &salt, &mark(computer)].concat();
    Ok(Method { kind: SlotKind::Enclave { blob }, public: public_bytes(&password_secret(password, computer, &salt)?) })
}

/// What the password and the slot agree on. Whether it was the right one shows when the slot is opened.
pub fn password_agree(slot: &Slot, password: &str, computer: &[u8]) -> Result<Key> {
    let SlotKind::Enclave { blob } = &slot.kind else { return Err(Error::NotFound) };
    let (salt, theirs) = blob.strip_prefix(PASSWORD).and_then(|b| b.split_at_checked(SALT)).ok_or(Error::NotFound)?;
    if theirs != mark(computer) {
        return Err(Error::OtherComputer);
    }
    let ephemeral = PublicKey::from_sec1_bytes(&slot.ephemeral).map_err(|_| Error::Decrypt)?;
    Ok(agree(&password_secret(password, computer, salt)?, &ephemeral))
}

/// Tells two computers apart. It says nothing about the secret, which is as random as a key.
fn mark(computer: &[u8]) -> [u8; COMPUTER] {
    let hash: [u8; 32] = Sha256::new().chain_update(b"fnq computer v1").chain_update(computer).finalize().into();
    std::array::from_fn(|i| hash[i])
}

fn password_secret(password: &str, computer: &[u8], salt: &[u8]) -> Result<SecretKey> {
    use argon2::{Algorithm, Argon2, Params, Version};
    let params = Params::new(MEMORY_KB, ROUNDS, 1, Some(32)).map_err(|_| Error::Decrypt)?;
    let argon = Argon2::new_with_secret(computer, Algorithm::Argon2id, Version::V0x13, params).map_err(|_| Error::Decrypt)?;
    let mut slow = Zeroizing::new([0u8; 32]);
    argon.hash_password_into(password.as_bytes(), salt, &mut *slow).map_err(|_| Error::Decrypt)?;
    secret_from(&Hkdf::<Sha256>::new(None, &*slow), b"fnq password v1")
}

/// Almost every 256-bit number is a valid key. The next round is for the rest.
fn secret_from(kdf: &Hkdf<Sha256>, name: &[u8]) -> Result<SecretKey> {
    let mut bytes = Zeroizing::new([0u8; 32]);
    for round in 0u8..=255 {
        kdf.expand(&[name, &[round]].concat(), &mut *bytes).map_err(|_| Error::Decrypt)?;
        if let Ok(key) = SecretKey::from_slice(&*bytes) {
            return Ok(key);
        }
    }
    Err(Error::Random)
}

/* ---------- recovery code ---------- */

/// Crockford's alphabet: no I, L, O or U, so letters are hard to misread.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RANDOM_LEN: usize = 30; // 150 bits
const CODE_LEN: usize = RANDOM_LEN + 2;

/// A new code in groups of four, and the method it unlocks.
pub fn new_recovery() -> Result<(Zeroizing<String>, Method)> {
    let bytes = Zeroizing::new(random::<RANDOM_LEN>()?);
    let mut code: Zeroizing<Vec<u8>> =
        Zeroizing::new(bytes.iter().map(|b| ALPHABET[(b & 31) as usize]).collect());
    let check = checksum(&code);
    code.extend(check);
    let mut text = Zeroizing::new(String::with_capacity(CODE_LEN + CODE_LEN / 4));
    for (i, c) in code.iter().enumerate() {
        if i > 0 && i % 4 == 0 {
            text.push('-');
        }
        text.push(char::from(*c));
    }
    let method = Method { kind: SlotKind::Recovery, public: public_bytes(&recovery_secret(&text)?) };
    Ok((text, method))
}

fn checksum(code: &[u8]) -> [u8; 2] {
    let hash = Sha256::digest(code);
    [hash[0], hash[1]].map(|b| ALPHABET[(b & 31) as usize])
}

/// Accepts lower case, any spacing, and the usual mix-ups of O/0 and I/L/1.
fn recovery_secret(typed: &str) -> Result<SecretKey> {
    let mut code = Zeroizing::new(Vec::with_capacity(CODE_LEN));
    for c in typed.chars().filter(|c| c.is_alphanumeric()) {
        let c = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        match u8::try_from(c) {
            Ok(b) if ALPHABET.contains(&b) && code.len() < CODE_LEN => code.push(b),
            _ => return Err(Error::BadCode),
        }
    }
    if code.len() != CODE_LEN || checksum(&code[..RANDOM_LEN]) != code[RANDOM_LEN..] {
        return Err(Error::BadCode);
    }
    // The code is random, not chosen by a person, so it needs no slow hashing.
    secret_from(&Hkdf::<Sha256>::new(None, &code), b"fnq recovery v1")
}

/// A strong password without look-alike characters.
pub fn new_password() -> Result<Zeroizing<String>> {
    const SETS: [&[u8]; 4] = [
        b"ABCDEFGHJKMNPQRSTUVWXYZ",
        b"abcdefghijkmnpqrstuvwxyz",
        b"23456789",
        b"-_!?*@#",
    ];
    const LEN: usize = 20;
    let all = SETS.concat();
    loop {
        let mut text = Zeroizing::new(String::with_capacity(LEN));
        while text.len() < LEN {
            let [byte] = random::<1>()?;
            // Values past the last full round would favor early characters.
            if usize::from(byte) < 256 - 256 % all.len() {
                text.push(char::from(all[usize::from(byte) % all.len()]));
            }
        }
        // Sites often insist on one of each kind.
        if SETS.iter().all(|set| text.bytes().any(|b| set.contains(&b))) {
            return Ok(text);
        }
    }
}

/// Stands in for the Secure Enclave in automated tests.
#[doc(hidden)]
pub mod testing {
    use super::*;

    pub fn software_method() -> Method {
        let key = random_secret().unwrap();
        Method { kind: SlotKind::Enclave { blob: key.to_bytes().to_vec() }, public: public_bytes(&key) }
    }
    pub fn software_agree(blob: &[u8], ephemeral: &[u8]) -> Key {
        agree(&SecretKey::from_slice(blob).unwrap(), &PublicKey::from_sec1_bytes(ephemeral).unwrap())
    }
}
