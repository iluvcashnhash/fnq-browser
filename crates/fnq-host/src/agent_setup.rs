//! Tells Codex and Claude Code about fnq, through their own commands and only on a click.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::install::programs;
use crate::{Failure, home, storage};

const NAME: &str = "fnq";

#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum App {
    Codex,
    Claude,
}

impl App {
    fn program(self) -> &'static str {
        match self {
            App::Codex => "codex",
            App::Claude => "claude",
        }
    }

    fn add(self, host: &str) -> Vec<String> {
        let words: &[&str] = match self {
            App::Codex => &["mcp", "add", NAME, "--", host, "agent"],
            App::Claude => &["mcp", "add", "--scope", "user", NAME, "--", host, "agent"],
        };
        words.iter().map(|w| w.to_string()).collect()
    }

    fn remove(self) -> &'static [&'static str] {
        match self {
            App::Codex => &["mcp", "remove", NAME],
            App::Claude => &["mcp", "remove", "--scope", "user", NAME],
        }
    }

    /// Where the program keeps its own things.
    pub(crate) fn own_folder(self) -> Result<PathBuf, Failure> {
        let (name, usual) = match self {
            App::Codex => ("CODEX_HOME", ".codex"),
            App::Claude => ("CLAUDE_CONFIG_DIR", ".claude"),
        };
        std::env::var_os(name).map_or_else(|| home().map(|h| h.join(usual)).map_err(storage), |dir| Ok(dir.into()))
    }

    /// A command that is a script needs its interpreter, which usually lies next to it.
    pub(crate) fn surround(self, command: &mut Command, program: &Path) {
        let beside = program.parent().unwrap_or(Path::new("/")).display().to_string();
        command.env("PATH", format!("{beside}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"));
    }

    pub(crate) fn command(self, program: &Path) -> Command {
        let mut command = Command::new(program);
        self.surround(&mut command, program);
        command
    }

    /// For the owner to paste into a terminal.
    pub(crate) fn shown_login(self, program: &Path) -> String {
        let words: &[&str] = match self {
            App::Codex => &["login"],
            App::Claude => &["auth", "login"],
        };
        let all: Vec<String> = words.iter().map(|w| w.to_string()).collect();
        // The full path, because these programs often are not where a shell looks.
        shown(&quoted(&program.display().to_string()), &all)
    }

    /// Only looks for fnq's own entry. Nothing else from the file is kept or passed on.
    fn connected(self) -> bool {
        let Ok(home) = home() else { return false };
        let folder = |name: &str, usual: PathBuf| std::env::var_os(name).map_or(usual, PathBuf::from);
        match self {
            App::Codex => std::fs::read_to_string(folder("CODEX_HOME", home.join(".codex")).join("config.toml"))
                .is_ok_and(|text| text.lines().any(|l| l.trim() == format!("[mcp_servers.{NAME}]"))),
            App::Claude => std::fs::read(folder("CLAUDE_CONFIG_DIR", home).join(".claude.json"))
                .ok()
                .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
                .is_some_and(|all| all["mcpServers"][NAME].is_object()),
        }
    }

    /// The browser starts without the owner's shell settings, so the usual places are tried.
    pub(crate) fn find(self) -> Option<PathBuf> {
        #[cfg(feature = "insecure-test-key")]
        if let Some(dir) = std::env::var_os("FNQ_TEST_DIR") {
            return Some(Path::new(&dir).join("agents").join(self.program())).filter(|p| p.is_file());
        }
        let home = home().ok()?;
        let mut places: Vec<PathBuf> = [".local/bin", ".claude/local", ".bun/bin", ".npm-global/bin"].iter().map(|p| home.join(p)).collect();
        places.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
        // Both desktop apps bring the command along.
        match self {
            App::Codex => places.push("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin".into()),
            App::Claude => places.extend(newest(&home.join("Library/Application Support/Claude/claude-code"))),
        }
        places.iter().map(|p| p.join(self.program())).find(|p| p.is_file())
    }
}

fn newest(versions: &Path) -> Option<PathBuf> {
    let number = |p: &Path| -> Option<Vec<u32>> { p.file_name()?.to_str()?.split('.').map(|n| n.parse().ok()).collect() };
    let all = std::fs::read_dir(versions).ok()?.flatten().filter_map(|e| Some((number(&e.path())?, e.path())));
    let (_, folder) = all.max()?;
    // Inside lies an app, one folder deeper in newer versions.
    let inside = |f: &Path| Some(f.join("claude.app/Contents/MacOS")).filter(|p| p.is_dir());
    let deeper = || std::fs::read_dir(&folder).ok()?.flatten().find_map(|e| inside(&e.path()));
    inside(&folder).or_else(deeper).or(Some(folder.clone()))
}

fn host() -> Result<String, Failure> {
    let path = programs().map_err(storage)?.join("fnq-host");
    path.to_str().map(str::to_owned).ok_or(Failure { code: "invalid", message: "unsupported folder name".into() })
}

fn quoted(word: &str) -> String {
    let plain = word.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b));
    if plain { word.to_owned() } else { format!("'{}'", word.replace('\'', "'\\''")) }
}

/// For the owner to read, or to paste into a terminal.
fn shown(program: &str, words: &[String]) -> String {
    std::iter::once(program.to_owned()).chain(words.iter().map(|w| quoted(w))).collect::<Vec<_>>().join(" ")
}

pub fn apps() -> Result<Value, Failure> {
    let host = host()?;
    Ok(json!([App::Codex, App::Claude].map(|app| json!({
        "app": app, "found": app.find().is_some(), "connected": app.connected(), "command": shown(app.program(), &app.add(&host)),
    }))))
}

pub fn connect(app: App) -> Result<Value, Failure> {
    if !app.connected() {
        run(app, &app.add(&host()?))?;
    }
    apps()
}

pub fn disconnect(app: App) -> Result<Value, Failure> {
    if app.connected() {
        run(app, &app.remove().iter().map(|w| w.to_string()).collect::<Vec<_>>())?;
    }
    apps()
}

fn run(app: App, words: &[String]) -> Result<(), Failure> {
    let failed = |message: String| Failure { code: "agent_setup", message };
    let program = app.find().ok_or_else(|| failed(format!("{} was not found", app.program())))?;
    let out = app
        .command(&program)
        .args(words)
        .current_dir("/")
        .output()
        .map_err(|e| failed(e.to_string()))?;
    if out.status.success() {
        return Ok(());
    }
    let said = if out.stderr.is_empty() { out.stdout } else { out.stderr };
    Err(failed(String::from_utf8_lossy(&said).trim().chars().take(300).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_a_command_that_can_be_pasted() {
        let host = "/a b/it's/fnq-host";
        assert_eq!(shown("codex", &App::Codex.add(host)), r"codex mcp add fnq -- '/a b/it'\''s/fnq-host' agent");
        assert_eq!(shown("claude", &App::Claude.add("/x/fnq-host")), "claude mcp add --scope user fnq -- /x/fnq-host agent");
    }

    #[test]
    fn takes_the_newest_version() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["2.1.9", "2.1.354", "predownload-version"] {
            std::fs::create_dir(dir.path().join(name)).unwrap();
        }
        assert_eq!(newest(dir.path()).unwrap(), dir.path().join("2.1.354"));
        let app = dir.path().join("2.1.354/abc/claude.app/Contents/MacOS");
        std::fs::create_dir_all(&app).unwrap();
        assert_eq!(newest(dir.path()).unwrap(), app);
    }
}
