//! Google Drive by its API, with the owner's own key from Google Cloud.
//!
//! fnq asks for `drive.file` only: it sees the files that it has made itself and no others. The `curl` of macOS
//! does the talking. Everything secret reaches it through standard input, never as an argument that others could read.

// The first previews for Linux and Windows do without it and only keep its settings.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::cell::RefCell;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use base64::prelude::{BASE64_URL_SAFE_NO_PAD, Engine};
use fnq_core::backup::moment;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::Failure;
use crate::places::{FOLDER, Place, Thing, fail, ours, trouble};

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const FOLDER_TYPE: &str = "application/vnd.google-apps.folder";
/// How long a sign-in may take a person.
const PATIENCE: Duration = Duration::from_secs(600);
const TRIES: u32 = 5;

/// The owner's key and sign-in, as fnq keeps them sealed.
#[derive(Clone, Serialize, Deserialize)]
pub struct Login {
    pub id: String,
    pub secret: String,
    pub refresh: Option<String>,
    pub account: Option<String>,
}

/// Where Google answers. In tests a stand-in on this computer does.
struct Google {
    auth: String,
    token: String,
    revoke: String,
    api: String,
    upload: String,
}

fn google() -> Google {
    #[cfg(feature = "insecure-test-key")]
    if let Ok(base) = std::env::var("FNQ_TEST_GOOGLE") {
        return Google { auth: format!("{base}/auth"), token: format!("{base}/token"), revoke: format!("{base}/revoke"), api: format!("{base}/drive/v3"), upload: format!("{base}/upload/drive/v3") };
    }
    Google {
        auth: "https://accounts.google.com/o/oauth2/v2/auth".into(),
        token: "https://oauth2.googleapis.com/token".into(),
        revoke: "https://oauth2.googleapis.com/revoke".into(),
        api: "https://www.googleapis.com/drive/v3".into(),
        upload: "https://www.googleapis.com/upload/drive/v3".into(),
    }
}

/// Reads the file that Google Cloud offers after a key for a desktop app has been made.
pub fn read_client(path: &Path) -> Result<Login, Failure> {
    let wrong = |_: serde_json::Error| fail("backup_client", "not a key of Google for a desktop app");
    let mut text = String::new();
    File::open(path).map_err(trouble)?.take(64 * 1024).read_to_string(&mut text).map_err(|_| fail("backup_client", "not text"))?;
    let all: Value = serde_json::from_str(&text).map_err(wrong)?;
    #[derive(Deserialize)]
    struct Client {
        client_id: String,
        client_secret: String,
    }
    // A key for a web site stands under "web" and does not allow the way back to this Mac.
    let Client { client_id: id, client_secret: secret } = serde_json::from_value(all["installed"].clone()).map_err(wrong)?;
    if id.is_empty() || secret.is_empty() || !id.bytes().chain(secret.bytes()).all(|b| b.is_ascii_graphic()) {
        return Err(fail("backup_client", "the key is not complete"));
    }
    Ok(Login { id, secret, refresh: None, account: None })
}

/* ---------- requests ---------- */

struct Answer {
    status: u16,
    location: String,
    /// The last byte that Google has of an upload.
    range: String,
    body: Vec<u8>,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_default()
    }

    /// Turns what Google refuses into something that can be told.
    fn good(self) -> Result<Self, Failure> {
        if matches!(self.status, 200..300) {
            return Ok(self);
        }
        let error = &self.json()["error"];
        let reason = format!("{} {}", error["errors"][0]["reason"].as_str().unwrap_or_default(), error["status"].as_str().unwrap_or_default());
        let message = error["message"].as_str().unwrap_or("no answer").chars().take(300).collect::<String>();
        let code = match self.status {
            _ if reason.contains("storageQuotaExceeded") => "backup_full",
            _ if reason.contains("accessNotConfigured") || message.contains("has not been used in project") => "backup_api_off",
            401 => "backup_signin",
            404 => "backup_missing",
            0 | 429 | 500.. => "backup_network",
            403 if reason.to_lowercase().contains("ratelimit") => "backup_network",
            _ => "backup_google",
        };
        Err(fail(code, format!("{}: {message}", self.status)))
    }
}

/// One line of curl's own settings. Quotes and backslashes are the only signs with a meaning there.
fn line(name: &str, value: &str) -> String {
    let value: String = value.chars().filter(|c| !c.is_control()).collect();
    format!("{name} = \"{}\"\n", value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn curl(url: &str, lines: &[String]) -> Result<Answer, Failure> {
    let mut child = Command::new("/usr/bin/curl")
        // -q leaves out the person's own settings for curl.
        .args(["-q", "-K", "-"])
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(trouble)?;
    let mut text = line("url", url) + &lines.concat();
    text += "silent\ngloboff\nconnect-timeout = 30\nspeed-limit = 200\nspeed-time = 90\n";
    text += &line("proto", if cfg!(feature = "insecure-test-key") { "=https,http" } else { "=https" });
    // Without this header curl would wait a second before every upload.
    text += &line("header", "Expect:");
    text += &line("write-out", "%{stderr}%{http_code}\\n%header{location}\\n%header{range}").replace("\\\\n", "\\n");
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(text.as_bytes()).map_err(trouble)?;
    }
    let out = child.wait_with_output().map_err(trouble)?;
    let told = String::from_utf8_lossy(&out.stderr).into_owned();
    let mut told = told.lines();
    let mut next = || told.next().unwrap_or_default().trim().to_owned();
    let (status, location, range) = (next(), next(), next());
    // A transfer that broke off may have had a good status before.
    let status = if out.status.success() { status.parse().unwrap_or(0) } else { 0 };
    Ok(Answer { status, location, range, body: out.stdout })
}

fn encoded(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}

fn form(fields: &[(&str, &str)]) -> String {
    fields.iter().map(|(k, v)| format!("{k}={}", encoded(v))).collect::<Vec<_>>().join("&")
}

/// Asks for tokens. `Err` with `backup_signin` means that the sign-in is over for good.
fn tokens(login: &Login, fields: &[(&str, &str)]) -> Result<Value, Failure> {
    let mut all = vec![("client_id", login.id.as_str()), ("client_secret", login.secret.as_str())];
    all.extend(fields);
    let answer = curl(&google().token, &[line("data-raw", &form(&all))])?;
    match answer.status {
        200 => Ok(answer.json()),
        400 | 401 => Err(fail("backup_signin", answer.json()["error"].as_str().unwrap_or("refused"))),
        _ => answer.good().map(|a| a.json()),
    }
}

pub struct Drive {
    login: Login,
    token: RefCell<Option<(String, Instant)>>,
    folder: RefCell<Option<String>>,
    /// The ids behind the names, from the last list.
    ids: RefCell<HashMap<String, (String, Option<u64>)>>,
}

impl Drive {
    pub fn new(login: Login) -> Self {
        Drive { login, token: RefCell::default(), folder: RefCell::default(), ids: RefCell::default() }
    }

    fn token(&self) -> Result<String, Failure> {
        if let Some((token, until)) = &*self.token.borrow()
            && Instant::now() < *until
        {
            return Ok(token.clone());
        }
        let refresh = self.login.refresh.as_deref().ok_or_else(|| fail("backup_signin", "not signed in"))?;
        let answer = tokens(&self.login, &[("grant_type", "refresh_token"), ("refresh_token", refresh)])?;
        self.take_token(&answer)
    }

    fn take_token(&self, answer: &Value) -> Result<String, Failure> {
        let token = answer["access_token"].as_str().ok_or_else(|| fail("backup_signin", "no token"))?.to_owned();
        let seconds = answer["expires_in"].as_u64().unwrap_or(600).saturating_sub(120);
        *self.token.borrow_mut() = Some((token.clone(), Instant::now() + Duration::from_secs(seconds)));
        Ok(token)
    }

    fn ask(&self, url: &str, lines: &[String]) -> Result<Answer, Failure> {
        let once = || -> Result<Answer, Failure> { curl(url, &[lines, &[line("header", &format!("Authorization: Bearer {}", self.token()?))]].concat()) };
        let answer = once()?;
        if answer.status != 401 {
            return Ok(answer);
        }
        // The token may have ended earlier than it said.
        *self.token.borrow_mut() = None;
        once()
    }

    fn account(&self) -> Option<String> {
        let answer = self.ask(&format!("{}/about?fields=user(emailAddress)", google().api), &[]).ok()?;
        answer.json()["user"]["emailAddress"].as_str().map(str::to_owned)
    }

    /// The folder of the backups, if there is one.
    fn found(&self) -> Result<Option<String>, Failure> {
        if self.folder.borrow().is_none() {
            let query = format!("name = '{FOLDER}' and mimeType = '{FOLDER_TYPE}' and trashed = false");
            let url = format!("{}/files?q={}&orderBy=createdTime&fields=files(id)", google().api, encoded(&query));
            let answer = self.ask(&url, &[])?.good()?.json();
            *self.folder.borrow_mut() = answer["files"][0]["id"].as_str().map(str::to_owned);
        }
        Ok(self.folder.borrow().clone())
    }

    fn folder(&self) -> Result<String, Failure> {
        if let Some(id) = self.found()? {
            return Ok(id);
        }
        let body = json!({ "name": FOLDER, "mimeType": FOLDER_TYPE }).to_string();
        let answer = self.ask(&format!("{}/files?fields=id", google().api), &[line("header", "Content-Type: application/json"), line("data-raw", &body)])?.good()?.json();
        let id = answer["id"].as_str().ok_or_else(|| fail("backup_google", "no folder"))?.to_owned();
        *self.folder.borrow_mut() = Some(id.clone());
        Ok(id)
    }

    fn id(&self, name: &str) -> Result<String, Failure> {
        if !self.ids.borrow().contains_key(name) {
            self.list()?;
        }
        self.ids.borrow().get(name).map(|(id, _)| id.clone()).ok_or_else(|| fail("backup_missing", "no such file"))
    }

    fn drop_file(&self, id: &str) -> Result<(), Failure> {
        self.ask(&format!("{}/files/{}", google().api, encoded(id)), &[line("request", "DELETE")])?.good().map(drop)
    }

    /// Sends the file and goes on where it broke off.
    fn send(&self, name: &str, from: &Path, size: u64) -> Result<Value, Failure> {
        let path = from.to_str().ok_or_else(|| fail("backup_failed", "unsupported file name"))?;
        let mut last = fail("backup_network", "no answer");
        let mut session: Option<String> = None;
        for attempt in 0..TRIES {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(if cfg!(feature = "insecure-test-key") { 10 } else { 1000 << attempt }));
            }
            let mut start = 0;
            if let Some(url) = &session {
                let asked = self.ask(url, &[line("request", "PUT"), line("header", &format!("Content-Range: bytes */{size}")), line("data-raw", "")])?;
                match asked.status {
                    200 | 201 => return Ok(asked.json()),
                    // "bytes=0-41" means that 42 bytes are there. No range means none.
                    308 => start = asked.range.rsplit('-').next().and_then(|n| n.parse::<u64>().ok()).map_or(0, |n| n + 1),
                    404 | 410 => session = None,
                    _ => {
                        last = asked.good().err().unwrap_or(last);
                        continue;
                    }
                }
            }
            let url = match &session {
                Some(url) => url.clone(),
                None => {
                    let body = json!({ "name": name, "parents": [self.folder()?] }).to_string();
                    let begun = self.ask(
                        &format!("{}/files?uploadType=resumable&fields=id,size,sha256Checksum", google().upload),
                        &[line("header", "Content-Type: application/json; charset=UTF-8"), line("header", &format!("X-Upload-Content-Length: {size}")), line("data-raw", &body)],
                    )?;
                    match begun.good() {
                        Ok(a) if !a.location.is_empty() => session.insert(a.location).clone(),
                        Ok(_) => return Err(fail("backup_google", "no address for the upload")),
                        Err(e) if e.code == "backup_network" => {
                            last = e;
                            continue;
                        }
                        Err(e) => return Err(e),
                    }
                }
            };
            let mut lines = vec![line("upload-file", path), line("header", "Content-Type: application/octet-stream")];
            if start > 0 {
                lines.push(format!("continue-at = {start}\n"));
            }
            let answer = self.ask(&url, &lines)?;
            if answer.status == 308 {
                continue;
            }
            match answer.good() {
                Ok(done) => return Ok(done.json()),
                Err(e) if matches!(e.code, "backup_network" | "backup_missing") => last = e,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }
}

fn sum(path: &Path) -> io::Result<String> {
    let mut sum = Sha256::new();
    io::copy(&mut File::open(path)?, &mut sum)?;
    Ok(sum.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

impl Place for Drive {
    fn list(&self) -> Result<Vec<Thing>, Failure> {
        self.ids.borrow_mut().clear();
        let Some(folder) = self.found()? else { return Ok(Vec::new()) };
        let query = encoded(&format!("'{folder}' in parents and trashed = false"));
        let (mut out, mut page) = (Vec::new(), String::new());
        loop {
            let url = format!("{}/files?q={query}&orderBy=modifiedTime%20desc&pageSize=1000&fields=nextPageToken,files(id,name,size,modifiedTime){page}", google().api);
            let answer = self.ask(&url, &[])?.good()?.json();
            for file in answer["files"].as_array().into_iter().flatten() {
                let (Some(id), Some(name)) = (file["id"].as_str(), file["name"].as_str().filter(|n| ours(n))) else { continue };
                let size = file["size"].as_str().and_then(|s| s.parse().ok());
                // Drive allows the same name twice. The latest one counts.
                if self.ids.borrow().contains_key(name) {
                    continue;
                }
                self.ids.borrow_mut().insert(name.into(), (id.into(), size));
                out.push(Thing { name: name.into(), size, written: file["modifiedTime"].as_str().and_then(moment).unwrap_or(0) });
            }
            match answer["nextPageToken"].as_str() {
                Some(next) => page = format!("&pageToken={}", encoded(next)),
                None => return Ok(out),
            }
        }
    }

    fn put(&self, name: &str, from: &Path) -> Result<(), Failure> {
        let size = fs::metadata(from).map_err(trouble)?.len();
        let old = self.ids.borrow().get(name).map(|(id, _)| id.clone());
        let done = self.send(name, from, size)?;
        let id = done["id"].as_str().ok_or_else(|| fail("backup_google", "no id"))?.to_owned();
        if done["sha256Checksum"].as_str() != Some(sum(from).map_err(trouble)?.as_str()) {
            let _ = self.drop_file(&id);
            return Err(fail("backup_altered", "Google has other bytes than were sent"));
        }
        self.ids.borrow_mut().insert(name.into(), (id, Some(size)));
        if let Some(old) = old {
            let _ = self.drop_file(&old);
        }
        Ok(())
    }

    fn read(&self, name: &str, from: u64, length: usize) -> Result<Vec<u8>, Failure> {
        let url = format!("{}/files/{}?alt=media", google().api, encoded(&self.id(name)?));
        let answer = self.ask(&url, &[line("range", &format!("{from}-{}", from + length as u64 - 1))])?;
        // Asked for something behind the end.
        if answer.status == 416 { Ok(Vec::new()) } else { answer.good().map(|a| a.body) }
    }

    fn get(&self, name: &str, to: &Path) -> Result<(), Failure> {
        let url = format!("{}/files/{}?alt=media", google().api, encoded(&self.id(name)?));
        let path = to.to_str().ok_or_else(|| fail("backup_failed", "unsupported file name"))?;
        let mut last = fail("backup_network", "no answer");
        for _ in 0..3 {
            let answer = self.ask(&url, &[line("output", path)])?;
            match answer.good() {
                Ok(_) => return Ok(()),
                Err(e) if e.code == "backup_network" => last = e,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }

    fn remove(&self, name: &str) -> Result<(), Failure> {
        self.drop_file(&self.id(name)?)?;
        self.ids.borrow_mut().remove(name);
        Ok(())
    }
}

/* ---------- signing in ---------- */

/// A sign-in that waits for Google to send the person back to this Mac.
pub struct Signin {
    pub url: String,
    login: Login,
    listener: TcpListener,
    back: String,
    verifier: String,
    state: String,
}

fn secret() -> Result<String, Failure> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| fail("backup_failed", e))?;
    Ok(BASE64_URL_SAFE_NO_PAD.encode(bytes))
}

pub fn sign_in(login: Login) -> Result<Signin, Failure> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(trouble)?;
    let back = format!("http://127.0.0.1:{}", listener.local_addr().map_err(trouble)?.port());
    let (verifier, state) = (secret()?, secret()?);
    let fields = [
        ("client_id", login.id.as_str()),
        ("redirect_uri", &back),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("code_challenge", &BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier))),
        ("code_challenge_method", "S256"),
        ("state", &state),
        ("access_type", "offline"),
        // Otherwise Google gives a lasting sign-in only the first time.
        ("prompt", "consent"),
    ];
    let url = format!("{}?{}", google().auth, form(&fields));
    Ok(Signin { url, login, listener, back, verifier, state })
}

impl Signin {
    /// Waits for the answer. `words` are shown to the person afterwards. `over` tells that nobody waits any more.
    pub fn wait(self, words: &str, over: &dyn Fn() -> bool) -> Result<Login, Failure> {
        self.listener.set_nonblocking(true).map_err(trouble)?;
        let until = Instant::now() + PATIENCE;
        loop {
            if over() || Instant::now() > until {
                return Err(fail("backup_signin", "nobody signed in"));
            }
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if let Some(code) = self.answer(stream, words) {
                        return self.finish(&code?);
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => return Err(trouble(e)),
            }
        }
    }

    /// Whoever comes without the right `state` is not Google's answer and gets nothing.
    fn answer(&self, mut stream: TcpStream, words: &str) -> Option<Result<String, Failure>> {
        stream.set_nonblocking(false).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
        let mut first = String::new();
        BufReader::new(&stream).take(16 * 1024).read_line(&mut first).ok()?;
        let query = first.strip_prefix("GET /?").and_then(|r| r.split(' ').next()).unwrap_or_default();
        let field = |name: &str| query.split('&').filter_map(|p| p.split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| decoded(v));
        let good = field("state").is_some_and(|s| s == self.state);
        let (status, text) = if good { ("200 OK", words) } else { ("404 Not Found", "") };
        let text = text.replace('&', "&amp;").replace('<', "&lt;");
        let page = format!("<!doctype html><meta charset=utf-8><title>fnq</title><body style=\"font:16px system-ui;background:#0b1020;color:#e8ecf8;display:grid;place-items:center;height:90vh\">{text}");
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
        good.then(|| field("code").filter(|c| !c.is_empty()).ok_or_else(|| fail("backup_signin", field("error").unwrap_or_default())))
    }

    fn finish(self, code: &str) -> Result<Login, Failure> {
        let fields = [("grant_type", "authorization_code"), ("code", code), ("code_verifier", &self.verifier), ("redirect_uri", &self.back)];
        let answer = tokens(&self.login, &fields)?;
        // Somebody can take the tick off in Google's window.
        if !answer["scope"].as_str().unwrap_or(SCOPE).split(' ').any(|s| s == SCOPE) {
            return Err(fail("backup_scope", "the access to files was not given"));
        }
        let refresh = answer["refresh_token"].as_str().ok_or_else(|| fail("backup_signin", "no lasting sign-in"))?.to_owned();
        let drive = Drive::new(Login { refresh: Some(refresh), ..self.login });
        drive.take_token(&answer)?;
        let account = drive.account();
        Ok(Login { account, ..drive.login })
    }
}

fn decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(if bytes[i] == b'+' { b' ' } else { bytes[i] }));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Tells Google that this sign-in is over. Without the network it only ends here.
pub fn sign_out(login: &Login) {
    if let Some(token) = &login.refresh {
        let _ = curl(&google().revoke, &[line("data-raw", &form(&[("token", token)]))]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_breaks_out_of_a_line_for_curl() {
        assert_eq!(line("header", "a\"\nurl = \"b\\"), "header = \"a\\\"url = \\\"b\\\\\"\n");
        assert_eq!(form(&[("a", "x y&z=ё")]), "a=x%20y%26z%3D%D1%91");
        assert_eq!(decoded("x%20y%26+%D1%91%"), "x y& ё%");
    }

    #[test]
    fn only_a_key_for_a_desktop_app_is_taken() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("key.json");
        let read = |text: &str| { fs::write(&file, text).unwrap(); read_client(&file) };
        let login = read(r#"{"installed":{"client_id":"1.apps.googleusercontent.com","client_secret":"test","redirect_uris":["http://localhost"]}}"#).ok().unwrap();
        assert_eq!((login.id.as_str(), login.secret.as_str()), ("1.apps.googleusercontent.com", "test"));
        for bad in ["", "{}", "[]", r#"{"web":{"client_id":"1","client_secret":"x"}}"#, r#"{"installed":{"client_id":"a\nb","client_secret":"x"}}"#, r#"{"installed":{"client_id":"","client_secret":"x"}}"#] {
            assert_eq!(read(bad).err().unwrap().code, "backup_client", "{bad}");
        }
    }
}
