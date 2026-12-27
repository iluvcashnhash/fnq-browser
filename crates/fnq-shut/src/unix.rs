use std::io;
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

pub type Input = ChildStdin;
pub type Output = ChildStdout;

#[cfg(target_os = "macos")]
const SANDBOX: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "PROGRAM")))
(allow file-read* (literal (param "PROGRAM")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library")
  (literal "/dev/random") (literal "/dev/urandom"))
(allow sysctl-read)
"#;

/// Ends together with whoever holds it.
pub struct Shut(Child);

impl Shut {
    pub fn ender(&self) -> Ender {
        Ender(self.0.id())
    }

    pub fn kill(&mut self) {
        let _ = self.0.kill();
    }

    /// Whether it has ended by itself because it could not be shut in.
    pub fn refused(&mut self) -> bool {
        let until = Instant::now() + Duration::from_secs(2);
        loop {
            match self.0.try_wait() {
                Ok(Some(status)) => return status.code() == Some(super::NOT_SHUT.into()),
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                _ => return false,
            }
        }
    }
}

impl Drop for Shut {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Can end the program from another thread, but only while its [`Shut`] is there: later the number may be another's.
#[derive(Clone)]
pub struct Ender(u32);

impl Ender {
    pub fn kill(&self) {
        if let Some(pid) = i32::try_from(self.0).ok().and_then(rustix::process::Pid::from_raw) {
            let _ = rustix::process::kill_process(pid, rustix::process::Signal::KILL);
        }
    }

    /// What it holds in memory just now. 0 if nobody can tell.
    pub fn memory_kb(&self) -> u64 {
        memory_kb(self.0)
    }
}

/// What a program holds in memory just now. 0 if nobody can tell.
#[cfg(target_os = "macos")]
pub fn memory_kb(pid: u32) -> u64 {
    Command::new("/bin/ps")
        .args(["-o", "rss=", "-p", &pid.to_string()])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok())
        .unwrap_or(0)
}

#[cfg(target_os = "linux")]
fn memory_kb(pid: u32) -> u64 {
    let pages = std::fs::read_to_string(format!("/proc/{pid}/statm")).ok().and_then(|t| t.split_whitespace().nth(1)?.parse::<u64>().ok());
    pages.unwrap_or(0).saturating_mul(rustix::param::page_size() as u64 / 1024)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn memory_kb(_: u32) -> u64 {
    0
}

#[cfg(target_os = "macos")]
fn command(program: &Path) -> Command {
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command.arg("-D").arg(format!("PROGRAM={}", program.display())).args(["-p", SANDBOX]).arg(program);
    command
}

/// The program calls [`super::enter`] itself, which refuses where there is no way to shut it in.
#[cfg(not(target_os = "macos"))]
fn command(program: &Path) -> Command {
    Command::new(program)
}

pub fn start(program: &Path, words: &[&str], _most_kb: u64) -> io::Result<(Shut, Input, Output)> {
    let mut child = command(&program.canonicalize()?)
        .args(words)
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let (input, output) = (child.stdin.take(), child.stdout.take());
    let shut = Shut(child);
    match (input, output) {
        (Some(input), Some(output)) => Ok((shut, input, output)),
        _ => Err(io::Error::other("no pipes")),
    }
}
