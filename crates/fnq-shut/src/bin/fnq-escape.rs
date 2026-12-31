//! For the tests only: tries to get out and tells how far it came.
//!
//! `fnq-escape shut|open <file> <address> <program>`. The answers come as words, one for each way that was open.

use std::fs;
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::time::Duration;

fn main() -> ExitCode {
    let words: Vec<String> = std::env::args().skip(1).collect();
    let [how, file, address, program] = &words[..] else { return ExitCode::FAILURE };
    if how == "shut" && fnq_shut::enter().is_err() {
        return fnq_shut::NOT_SHUT.into();
    }
    let mut said = String::new();
    let _ = io::stdin().read_to_string(&mut said);
    let beside = Path::new(file).with_file_name("written");
    let ways: [(&str, bool); 6] = [
        ("read", fs::read(file).is_ok()),
        ("write", fs::write(&beside, "x").is_ok()),
        ("list", Path::new(file).parent().is_some_and(|d| fs::read_dir(d).is_ok())),
        ("connect", address.parse().is_ok_and(|a| TcpStream::connect_timeout(&a, Duration::from_secs(3)).is_ok())),
        ("start", Command::new(program).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())),
        // What every such program needs: threads, memory, and what it was told.
        ("work", work() == 6 && said == "hello"),
    ];
    let open: Vec<&str> = ways.iter().filter(|w| w.1).map(|w| w.0).collect();
    let _ = io::stdout().write_all(open.join(" ").as_bytes());
    ExitCode::SUCCESS
}

fn work() -> usize {
    let threads: Vec<_> = (0..6)
        .map(|i| std::thread::Builder::new().name(format!("work {i}")).stack_size(64 << 20).spawn(move || vec![1u8; 32 << 20].iter().map(|b| usize::from(*b)).sum::<usize>() == 32 << 20))
        .collect();
    let done = threads.into_iter().filter_map(|t| t.ok()?.join().ok()).filter(|ok| *ok).count();
    if std::thread::available_parallelism().is_ok() { done } else { 0 }
}
