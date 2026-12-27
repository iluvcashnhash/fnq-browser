//! A program that wants to get out, once shut in and once not. Without the second half the first would prove nothing.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Stdio};

const ESCAPE: &str = env!("CARGO_BIN_EXE_fnq-escape");
#[cfg(unix)]
const OTHER: &str = "/bin/ls";
#[cfg(windows)]
const OTHER: &str = r"C:\Windows\System32\whoami.exe";

struct Around {
    dir: tempfile::TempDir,
    listener: TcpListener,
}

impl Around {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("secret"), "mine").unwrap();
        Around { dir, listener: TcpListener::bind("127.0.0.1:0").unwrap() }
    }

    fn words(&self, how: &str) -> [String; 4] {
        [how.into(), self.dir.path().join("secret").to_str().unwrap().into(), self.listener.local_addr().unwrap().to_string(), OTHER.into()]
    }
}

#[test]
fn nothing_gets_out() {
    let around = Around::new();
    let words = around.words("shut");
    let (mut shut, mut input, mut output) = fnq_shut::start(Path::new(ESCAPE), &words.each_ref().map(String::as_str), 3 << 20).unwrap();
    input.write_all(b"hello").unwrap();
    drop(input);
    let mut said = String::new();
    output.read_to_string(&mut said).unwrap();
    assert_eq!(said, "work");
    assert!(!shut.refused());
    assert!(!around.dir.path().join("written").exists());
}

#[test]
fn the_same_program_gets_out_when_it_is_not_shut_in() {
    let around = Around::new();
    let mut child = Command::new(ESCAPE).args(around.words("open")).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"hello").unwrap();
    let said = child.wait_with_output().unwrap().stdout;
    assert_eq!(String::from_utf8(said).unwrap(), "read write list connect start work");
}

#[test]
fn it_ends_with_whoever_holds_it() {
    let words = Around::new().words("shut");
    let (shut, _input, mut output) = fnq_shut::start(Path::new(ESCAPE), &words.each_ref().map(String::as_str), 3 << 20).unwrap();
    let ender = shut.ender();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        ender.kill();
    });
    // It waits for the end of its input, which does not come.
    assert_eq!(output.read(&mut [0]).unwrap(), 0);
    drop(shut);
}
