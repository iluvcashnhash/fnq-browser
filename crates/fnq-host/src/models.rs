//! The voice models: where they come from, and whether they are here.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::Failure;

pub struct Model {
    pub name: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// A fixed revision, so what is downloaded can never change unnoticed.
#[cfg(not(feature = "insecure-test-key"))]
const SOURCE: &str = "https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/b7ee2e8c7459c3bea99da23e3d178125a7d1713c";

pub const CODEC: Model = Model {
    name: "qwen-tokenizer-12hz-Q8_0.gguf",
    size: 291_150_624,
    sha256: "1883beeed99348fc35e23dd225e9082f93f6f8c109330a33d935baa8acdbfd94",
};
pub const GOOD: Model = Model {
    name: "qwen-talker-1.7b-customvoice-Q8_0.gguf",
    size: 2_042_834_304,
    sha256: "cab2cff67a0a557310febe558dc83076b28ed790e491867eb2751759f4cd89fa",
};
pub const FAST: Model = Model {
    name: "qwen-talker-0.6b-customvoice-Q8_0.gguf",
    size: 968_588_544,
    sha256: "4eb38675c736ed6ac72012846ac8d6ef80e5af8bc05726870f0b3a6569588519",
};

/// The Russian voice, made by `tools/silero/convert.py`. The weights are Silero's and not for commercial use.
#[cfg(not(feature = "insecure-test-key"))]
const RUSSIAN_SOURCE: &str = "https://github.com/iluvcashnhash/fnq-browser/releases/download/russian-voice-1";

pub const RUSSIAN: [Model; 6] = [
    Model {
        name: "russian-plan.onnx",
        size: 4_859_010,
        sha256: "6fa7ddcd0b0524a293eb0469a18de744dc2f2cead8e3c7732bb83a174661bebb",
    },
    Model {
        name: "russian-words.json",
        size: 7_251_797,
        sha256: "6bc91071147a879f80934ec6232d3f1578429625772982f4a1da4b3a4bba6ac9",
    },
    Model {
        name: "russian-accent.onnx",
        size: 8_270_341,
        sha256: "411a244fe7ff77ccc2a01b2b43708ca83ace1045e4debd4a9959efd3683d7a6d",
    },
    Model {
        name: "russian-yo.onnx",
        size: 31_323_742,
        sha256: "a7c6424ac4bae740ce4c52b6d804457e81de9be753feffed6e2bc1832e40cf57",
    },
    Model {
        name: "russian-homographs.onnx",
        size: 90_207_095,
        sha256: "ddfb7f292cab650f43698cd101c89ddd27debf1dd3423a7e2f42fc4eee342e0a",
    },
    Model {
        name: "russian-sound.onnx",
        size: 107_474_286,
        sha256: "578d60a7194f845c380583dc51571e3942f8f9e395d925afebf0441f584ec3c3",
    },
];

/// What is downloaded, and from where: Qwen for all languages first, so that a missing Russian file does not hold it up,
/// then the Russian voice.
fn wanted() -> Vec<(String, Vec<Model>)> {
    #[cfg(feature = "insecure-test-key")]
    {
        // Each file holds its own name and a line end. FNQ_TEST_MODELS is the address of the folder.
        let source = std::env::var("FNQ_TEST_MODELS").unwrap_or_else(|_| "file:///nowhere".into());
        let file = |m: Model, sha256| Model { size: m.name.len() as u64 + 1, sha256, ..m };
        let files = vec![
            file(CODEC, "401803255bed3caeed06a8e6a2b850e74b2c60a959bcf0e7dce3eaeef0d60cde"),
            file(FAST, "055c7bb1440c28aba60001d04bbd3d9edd7878e49af33c84d5daec6d3bc9c54a"),
            file(GOOD, "912805d2a2e5705d39a6faacf28e313a872cb6034e294baec575c9168760ba35"),
        ];
        let russian = RUSSIAN.into_iter().zip([
                "8ecc03eb5af8868e7b0a8cca16302d57b11aaaa18bf83909ee55302c029d3988",
                "d09e92a1468f8ab5ad6647df8ed52c465061801ecd937d98436468afa63ac52c",
                "89e1420e5df824739f3486c881fa7c6c67d7a6f60ed6f69c8928fb5fb4efc0b4",
                "32aa3a452587cd20425c8f08ae69c1ddc8f64aa8ea44883209e299bbae60dff1",
                "716f608ed15fb2017eeb0d47208c72d5e0cf745f1d1358f8c60e72775bd4a6c0",
                "d841fb204c3daf7d3b606699b8b750678fac367a0e5619cb6cc51d924481a909",
        ]);
        vec![(source.clone(), files), (source, russian.map(|(m, sha256)| file(m, sha256)).collect())]
    }
    #[cfg(not(feature = "insecure-test-key"))]
    vec![(SOURCE.into(), vec![CODEC, FAST, GOOD]), (RUSSIAN_SOURCE.into(), RUSSIAN.into())]
}

/// Bytes that are here and bytes that are needed.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Amount {
    pub done: u64,
    pub total: u64,
}

pub fn amount(dir: &Path) -> Amount {
    let files: Vec<Model> = wanted().into_iter().flat_map(|w| w.1).collect();
    Amount { done: files.iter().map(|m| here(dir, m)).sum(), total: files.iter().map(|m| m.size).sum() }
}

fn here(dir: &Path, model: &Model) -> u64 {
    if whole(dir, model) { model.size } else { size(&part(dir, model)).min(model.size.saturating_sub(1)) }
}

/// A file gets its final name only after its checksum was right.
fn whole(dir: &Path, model: &Model) -> bool {
    size(&dir.join(model.name)) == model.size
}

/// Whether all files of the Russian voice are here, or all files of the other one. Each works without the other.
pub fn installed(dir: &Path, russian: bool) -> bool {
    wanted()[usize::from(russian)].1.iter().all(|m| whole(dir, m))
}

fn part(dir: &Path, model: &Model) -> std::path::PathBuf {
    dir.join(format!("{}.part", model.name))
}

fn size(path: &Path) -> u64 {
    fs::metadata(path).map_or(0, |m| m.len())
}

pub fn download(dir: &Path, stop: &dyn Fn() -> bool, progress: &dyn Fn()) -> Result<(), Failure> {
    fetch_all(dir, &wanted(), stop, progress)
}

fn fetch_all(dir: &Path, wanted: &[(String, Vec<Model>)], stop: &dyn Fn() -> bool, progress: &dyn Fn()) -> Result<(), Failure> {
    crate::install::private_dir(dir).map_err(crate::storage)?;
    // Another browser profile may be downloading the same files.
    let lock = File::create(dir.join(".lock")).map_err(crate::storage)?;
    lock.try_lock().map_err(|_| fail("models_busy", "another window is downloading the voices"))?;
    for (source, files) in wanted {
        for model in files.iter().filter(|m| !whole(dir, m)) {
            fetch(dir, source, model, &lock, stop, progress)?;
        }
    }
    Ok(())
}

fn fail(code: &'static str, message: &str) -> Failure {
    Failure { code, message: message.into() }
}

fn fetch(dir: &Path, source: &str, model: &Model, lock: &File, stop: &dyn Fn() -> bool, progress: &dyn Fn()) -> Result<(), Failure> {
    let part = part(dir, model);
    if size(&part) > model.size {
        fs::remove_file(&part).map_err(crate::storage)?;
    }
    if size(&part) < model.size {
        let mut curl = Command::new("/usr/bin/curl")
            // -q leaves out the person's own settings for curl, which could send more than fnq means to.
            .args(["-q", "--fail", "--silent", "--location", "--continue-at", "-", "--connect-timeout", "20"])
            .args(["--speed-limit", "1000", "--speed-time", "60", "--retry", "3"])
            .args(["--proto", if cfg!(feature = "insecure-test-key") { "=https,file" } else { "=https" }])
            .args(["--proto-redir", "=https", "--output"])
            .arg(&part)
            .arg(format!("{source}/{}", model.name))
            .env_clear()
            // curl reads nothing from here. It holds the lock, so that nobody else writes to the
            // same file even if fnq is killed and curl goes on.
            .stdin(lock.try_clone().map_err(crate::storage)?)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(crate::storage)?;
        let status = loop {
            if let Some(status) = curl.try_wait().map_err(crate::storage)? {
                break status;
            }
            if stop() {
                let _ = curl.kill();
                let _ = curl.wait();
                return Err(fail("models_stopped", "the download was stopped"));
            }
            progress();
            std::thread::sleep(Duration::from_millis(300));
        };
        match status.code() {
            Some(0) => {}
            Some(23) => return Err(fail("disk_full", "the file could not be written")),
            _ => return Err(fail("models_offline", "the download did not finish")),
        }
    }
    progress();
    let sum = checksum(&part, stop).map_err(crate::storage)?.ok_or_else(|| fail("models_stopped", "the download was stopped"))?;
    if sum != model.sha256 {
        fs::remove_file(&part).map_err(crate::storage)?;
        return Err(fail("models_damaged", "a downloaded file is not the expected one"));
    }
    fs::rename(&part, dir.join(model.name)).map_err(crate::storage)?;
    progress();
    Ok(())
}

/// Returns nothing when it was stopped.
fn checksum(path: &Path, stop: &dyn Fn() -> bool) -> io::Result<Option<String>> {
    let (mut file, mut hash, mut buffer) = (File::open(path)?, Sha256::new(), vec![0; 1 << 20]);
    loop {
        if stop() {
            return Ok(None);
        }
        match file.read(&mut buffer)? {
            0 => return Ok(Some(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())),
            n => hash.update(&buffer[..n]),
        }
    }
}

/// Only fnq's own files go. Anything else in the folder stays.
pub fn remove(dir: &Path) -> Result<(), Failure> {
    for model in [CODEC, FAST, GOOD].into_iter().chain(RUSSIAN) {
        for path in [dir.join(model.name), part(dir, &model)] {
            match fs::remove_file(path) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(crate::storage(e)),
                _ => {}
            }
        }
    }
    Ok(())
}

#[cfg(all(test, feature = "insecure-test-key"))]
mod tests {
    use super::*;

    const HELLO: Model = Model { name: "hello", size: 5, sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824" };

    fn get(dir: &Path, source: &Path) -> Result<(), &'static str> {
        // A program that another test starts holds a copy of every open lock for a moment.
        static ALONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _alone = ALONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        fetch_all(dir, &[(format!("file://{}", source.display()), vec![HELLO])], &|| false, &|| {}).map_err(|e| e.code)
    }

    #[test]
    fn a_wrong_file_is_refused_and_a_cut_one_continues() {
        let (dir, source) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (dir, source) = (dir.path(), source.path());
        assert_eq!(get(dir, source), Err("models_offline"));

        fs::write(source.join("hello"), "jello").unwrap();
        assert_eq!(get(dir, source), Err("models_damaged"));
        assert!(!whole(dir, &HELLO) && here(dir, &HELLO) == 0);

        fs::write(source.join("hello"), "hello").unwrap();
        fs::write(dir.join("hello.part"), "hel").unwrap();
        assert_eq!(here(dir, &HELLO), 3);
        assert_eq!(get(dir, source), Ok(()));
        assert_eq!(fs::read(dir.join("hello")).unwrap(), b"hello");
        assert!(whole(dir, &HELLO) && !dir.join("hello.part").exists());
    }

    #[test]
    fn a_whole_but_unchecked_part_is_still_checked() {
        let (dir, source) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::write(source.path().join("hello"), "hello").unwrap();
        fs::write(dir.path().join("hello.part"), "jello").unwrap();
        assert_eq!(get(dir.path(), source.path()), Err("models_damaged"));
        assert_eq!(get(dir.path(), source.path()), Ok(()));
    }

    #[test]
    fn each_voice_is_installed_by_itself() {
        let dir = tempfile::tempdir().unwrap();
        let put = |list: &[Model]| list.iter().for_each(|m| fs::write(dir.path().join(m.name), format!("{}\n", m.name)).unwrap());
        assert!(!installed(dir.path(), false) && !installed(dir.path(), true));
        put(&[CODEC, FAST, GOOD]);
        assert!(installed(dir.path(), false) && !installed(dir.path(), true));
        put(&RUSSIAN);
        assert!(installed(dir.path(), true));
    }
}
