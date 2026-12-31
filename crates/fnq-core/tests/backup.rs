use std::fs;
use std::path::{Path, PathBuf};

use fnq_core::api::{Desktop, Pick, Request, handle};
use fnq_core::backup::{self, Keep, Made, Opened, Order, Part, Settings};
use fnq_core::books::{Facts, Import, Original};
use fnq_core::files::{self, Writer};
use fnq_core::store::Store;
use fnq_core::vault::{Vault, has_code, new_recovery, recovery_public};
use fnq_core::{Error, Result};
use serde_json::{Value, json};
use tempfile::TempDir;

const KEY: [u8; 32] = [7; 32];
const DAY: i64 = 86_400_000;

struct Nobody;

impl Desktop for Nobody {
    fn pick(&self, _: Pick) -> Result<Option<PathBuf>> {
        Ok(None)
    }
    fn open(&self, _: &Path) -> Result<()> {
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        500
    }
}

struct Env {
    dir: TempDir,
    store: Store,
    code: String,
}

impl Env {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for name in ["work", "parts", "back"] {
            fs::create_dir(dir.path().join(name)).unwrap();
        }
        let store = Store::open(&dir.path().join("t.fnq"), KEY.into()).unwrap();
        Env { dir, store, code: new_recovery().unwrap().0.to_string() }
    }
    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }
    fn call(&self, v: Value) -> Value {
        call(&self.store, v)
    }
    fn make(&self, vault: Option<&Path>) -> Made {
        let public = recovery_public(&self.code).unwrap();
        let order = Order { public: &public, source: "a1b2c3", key: &KEY.into(), vault, settings: &json!({"readGoal": 5}), now: 90 * DAY };
        backup::make(&self.store, &self.path("work"), &order).unwrap()
    }
    fn part(&self, part: &Part) -> PathBuf {
        let to = self.path("parts").join(&part.name);
        match backup::part_file(&self.store, &part.name).unwrap() {
            Some(from) => drop(fs::copy(from, &to).unwrap()),
            None => backup::write_book(&self.store, &part.name, &to).unwrap(),
        }
        to
    }
    fn open(&self, made: &Made) -> Result<Opened> {
        backup::open(&made.file, &self.code, &self.path("back"))
    }
    /// A folder with a site, a card with a picture, a book and a flashcard.
    fn fill(&self) -> String {
        let folder = self.call(json!({"op": "folder_create", "name": "SECRETFOLDER"}))["id"].as_str().unwrap().to_owned();
        let mut file = Writer::new(&self.store).unwrap();
        file.push(&vec![9; 700_000]).unwrap();
        let file = file.finish().unwrap();
        self.call(json!({"op": "card_create", "folder": folder, "title": "SECRETCARD", "body": "", "x": 0.0, "y": 0.0, "art": {"kind": "media", "file": file, "name": "a.png", "mime": "image/png", "bytes": 700000}}));
        let mut original = Writer::new(&self.store).unwrap();
        original.push(b"the book").unwrap();
        let original = Original { name: "a.epub".into(), bytes: 8, file: original.finish().unwrap(), hash: "h".into() };
        let mut import = Import::new(&self.store).unwrap();
        for text in ["one SECRETPAGE", "two"] {
            import.part(&json!([["p", {"o": 0}, text]]).to_string(), text, None, false).unwrap();
        }
        import.finish(Facts { format: "EPUB".into(), title: "SECRETBOOK".into(), ..Facts::default() }, vec![], original, 1).unwrap();
        self.call(json!({"op": "flash_add", "board": null, "cards": [{"card": null, "front": "f", "back": "b"}], "seen": []}));
        file
    }
}

fn call(store: &Store, v: Value) -> Value {
    handle(store, serde_json::from_value::<Request>(v).unwrap(), &Nobody).unwrap()
}

#[test]
fn everything_that_goes_in_comes_out() {
    let env = Env::new();
    let file = env.fill();
    let film = fnq_core::media::put(&env.store, Path::new(if cfg!(windows) { "C:/films/a.mkv" } else { "/films/a.mkv" }), fnq_core::media::Kind::Video, 1).unwrap().id;
    fnq_core::media::learn(&env.store, &film, None, Some(("image/jpeg", b"cover"))).unwrap();
    let db = rusqlite::Connection::open(env.path("t.fnq")).unwrap();
    db.execute_batch("CREATE TABLE later (id TEXT PRIMARY KEY, x) WITHOUT ROWID; INSERT INTO later VALUES ('new', 5)").unwrap();
    let made = env.make(None);
    assert_eq!(made.name, "fnq 1970-04-01 00-00-00 a1b2c3.fnqbackup");
    assert_eq!(made.head.parts.len(), 3, "the picture, the original of the book and its contents. An older fnq knows no other parts");
    let bytes = fs::read(&made.file).unwrap();
    assert_eq!(backup::head(&bytes[..backup::head_size(&bytes).unwrap()]).unwrap().parts, made.head.parts);
    assert!(!bytes.windows(6).any(|w| w == b"SECRET"));
    assert_eq!(fs::read_dir(env.path("work")).unwrap().count(), 1, "nothing is left but the snapshot");

    let opened = env.open(&made).unwrap();
    assert_eq!(opened.summary, json!({"folders": 1, "boards": 0, "books": 1, "cards": 1, "flashes": 1, "vault": false}));
    assert_eq!(opened.settings, json!({"readGoal": 5}));
    assert_eq!(*opened.key, KEY);
    assert!(matches!(backup::complete(&opened), Err(Error::NotFound)), "the parts are missing yet");
    for part in &made.head.parts {
        backup::put_part(&opened, part, &env.part(part)).unwrap();
    }
    backup::complete(&opened).unwrap();
    assert_eq!(*files::get(&opened.store, &file, 1).unwrap(), vec![9; 700_000 - files::PART]);
    assert_eq!(call(&opened.store, json!({"op": "media_cover", "id": film})), json!({"mime": "image/jpeg", "data": "Y292ZXI="}));
    let book = call(&opened.store, json!({"op": "book_list", "offset": 0}))["books"][0]["id"].clone();
    let found = call(&opened.store, json!({"op": "book_find", "id": book, "query": "SECRETPAGE"}));
    assert_eq!(found, env.call(json!({"op": "book_find", "id": book, "query": "SECRETPAGE"})));
    assert!(found.to_string().contains("SECRETPAGE"));
    let db = rusqlite::Connection::open(env.path("back/data.fnq")).unwrap();
    assert_eq!(db.query_row("SELECT x FROM later WHERE id = 'new'", [], |r| r.get::<_, i64>(0)).unwrap(), 5, "a table of a newer fnq comes along");
}

#[test]
fn only_the_code_opens_it_and_every_change_is_noticed() {
    let env = Env::new();
    env.fill();
    let made = env.make(None);
    let into = |name: &str| { let dir = env.path(name); fs::create_dir(&dir).unwrap(); dir };
    let other = new_recovery().unwrap().0;
    assert!(matches!(backup::open(&made.file, &other, &into("x")), Err(Error::WrongCode)));
    assert!(matches!(backup::open(&made.file, "nonsense", &into("y")), Err(Error::BadCode)));
    let good = fs::read(&made.file).unwrap();
    let head = backup::head_size(&good).unwrap();
    let broken = |name: &str, bytes: &[u8]| {
        fs::write(env.path("broken"), bytes).unwrap();
        assert!(matches!(backup::open(&env.path("broken"), &env.code, &into(name)), Err(Error::Decrypt)), "{name}");
    };
    broken("cut", &good[..good.len() - 1]);
    broken("cut after a chunk", &good[..head]);
    broken("longer", &[good.as_slice(), &[0]].concat());
    broken("empty", b"");
    let changed = |at: usize| { let mut b = good.clone(); b[at] ^= 1; b };
    broken("changed in the middle", &changed(head + 100));
    broken("changed at the end", &changed(good.len() - 1));
    // The names of the parts can be read by anybody, but not changed.
    let at = good.windows(4).position(|w| w == b"\"f-\"" || w == b"\"b-0" || w[..3] == *b"\"b-").unwrap() + 3;
    let mut b = good.clone();
    b[at] = if b[at] == b'0' { b'1' } else { b'0' };
    broken("another part", &b);
}

#[test]
fn a_broken_part_is_refused() {
    let env = Env::new();
    env.fill();
    let made = env.make(None);
    let opened = env.open(&made).unwrap();
    for part in &made.head.parts {
        let file = env.part(part);
        let good = fs::read(&file).unwrap();
        for bytes in [&good[..good.len() - 1], &{ let mut b = good.clone(); let last = b.len() - 1; b[last] ^= 1; b }] {
            fs::write(&file, bytes).unwrap();
            assert!(matches!(backup::put_part(&opened, part, &file), Err(Error::Decrypt)), "{}", part.name);
        }
        assert!(backup::complete(&opened).is_err());
        fs::write(&file, &good).unwrap();
        backup::put_part(&opened, part, &file).unwrap();
    }
    backup::complete(&opened).unwrap();
    for name in ["f-../../x.fnqpart", "f-.fnqpart", "x-1.fnqpart", "f-1", "b-1/2.fnqpart"] {
        assert!(!backup::is_part(name), "{name}");
    }
}

#[test]
fn the_vault_goes_along_only_when_it_is_wanted_and_a_sign_in_never() {
    let env = Env::new();
    let (code, method) = new_recovery().unwrap();
    let vault = env.path("vault.fnq");
    drop(Vault::create(&vault, vec![method]).unwrap());
    assert!(has_code(&vault, &recovery_public(&code).unwrap()).unwrap());
    assert!(!has_code(&vault, &recovery_public(&env.code).unwrap()).unwrap());
    let login = json!({"refresh": "SECRETTOKEN"});
    backup::keep_login(&env.store, Some(&login)).unwrap();
    let kept = Settings::change(&env.store, |s| { s.on = true; Ok(()) }).unwrap();
    assert_eq!(kept.source.len(), 6);
    assert_eq!(Settings::load(&env.store).unwrap(), kept);

    let without = env.open(&env.make(None)).unwrap();
    assert!(!env.path("back/vault.fnq").exists());
    assert_eq!(backup::login(&without.store).unwrap(), None);
    assert_eq!(Settings::load(&without.store).unwrap(), kept);
    drop(without);
    fs::remove_dir_all(env.path("back")).unwrap();
    fs::create_dir(env.path("back")).unwrap();
    let with = env.open(&env.make(Some(&vault))).unwrap();
    assert_eq!(with.summary["vault"], true);
    Vault::unlock_with_code(&env.path("back/vault.fnq"), &code).unwrap();
    assert_eq!(backup::login(&env.store).unwrap(), Some(login));
    backup::keep_login(&env.store, None).unwrap();
    assert_eq!(backup::login(&env.store).unwrap(), None);
}

#[test]
fn names_carry_the_time() {
    // Leap days, ends of years and the present, against known dates.
    for (made, day) in [(951_782_400_000, "2000-02-29"), (1_798_675_200_000, "2026-12-31"), (4_107_542_400_000, "2100-03-01"), (1_798_070_399_000, "2026-12-23")] {
        let name = backup::name(made, "00ff00");
        assert!(name.starts_with(&format!("fnq {day} ")), "{name}");
        assert_eq!(backup::when(&name), Some((made, "00ff00")));
    }
    for name in ["fnq 2026-12-24 09-12-33.fnqbackup", "fnq 2026-12-24 09-12 a.fnqbackup", "fnq 2026-13-24 09-12-33 a.fnqbackup", "notes.txt", "fnq 2026-12-24 09-12-33 a.fnqbackup.tmp", "fnq 2026-12-24 09-12-33 a (1).fnqbackup"] {
        assert_eq!(backup::when(name), None, "{name}");
    }
}

#[test]
fn times_of_google_are_read() {
    assert_eq!(backup::moment("2026-12-23T23:59:59.123Z"), Some(1_798_070_399_000));
    for bad in ["", "2026-12-23", "2026-12-23T23:59:59+03:00", "not a time at all.Z"] {
        assert_eq!(backup::moment(bad), None, "{bad}");
    }
}

#[test]
fn old_backups_thin_out() {
    let rule = Keep { days: 7, weeks: 4, months: 12 };
    let now = 1_798_070_400_000; // 2026-12-24
    // Two a day for two years.
    let made: Vec<i64> = (0..1460).map(|i| now - i * DAY / 2).collect();
    let kept: Vec<i64> = made.iter().zip(backup::keep(&made, rule)).filter(|(_, stays)| *stays).map(|(t, _)| *t).collect();
    assert!(kept.contains(&now));
    let age = |t: &i64| (now - t) / DAY;
    assert_eq!(kept.iter().filter(|t| age(t) < 7).count(), 7);
    assert!((18..=21).contains(&kept.len()), "{}", kept.len());
    assert!(kept.iter().any(|t| (300..366).contains(&age(t))) && kept.iter().all(|t| age(t) < 366));
    assert_eq!(backup::keep(&[5, 9, 7], Keep { days: 0, weeks: 0, months: 0 }), [false, true, false], "the last one always stays");
    assert_eq!(backup::keep(&[], rule), [] as [bool; 0]);
}
