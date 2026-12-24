//! Run with `--features fake`.
#![cfg(feature = "fake")]

use std::io::{Read, Write};
use std::process::{Command, Stdio};

/// Sends lines, closes the input after `ends` sentences are over, and returns all frames.
fn talk(lines: &[&str], ends: usize) -> Vec<(u32, u8, Vec<u8>)> {
    talk_to(env!("CARGO_BIN_EXE_fnq-voice"), &["m", "c"], lines, ends)
}

fn talk_to(program: &str, args: &[&str], lines: &[&str], ends: usize) -> Vec<(u32, u8, Vec<u8>)> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    for line in lines {
        writeln!(input, "{line}").unwrap();
    }
    let mut output = child.stdout.take().unwrap();
    let (mut frames, mut over) = (Vec::new(), 0);
    while over < ends {
        let mut head = [0; 9];
        output.read_exact(&mut head).unwrap();
        let mut bytes = vec![0; u32::from_le_bytes(head[5..].try_into().unwrap()) as usize];
        output.read_exact(&mut bytes).unwrap();
        over += usize::from(matches!(head[4], 1 | 2));
        frames.push((u32::from_le_bytes(head[..4].try_into().unwrap()), head[4], bytes));
    }
    drop(input);
    assert!(child.wait().unwrap().success(), "the end of the input ends the program");
    frames
}

fn say(id: u32, text: &str) -> String {
    format!(r#"{{"say":{{"id":{id},"text":"{text}","lang":"russian","voice":"serena"}}}}"#)
}

#[test]
fn sentences_run_side_by_side_and_keep_their_ids() {
    let frames = talk(&[&say(1, "десять бук"), &say(2, "четыре")], 2);
    assert_eq!(frames[0], (0, 3, vec![]));
    let sound = |id| frames.iter().filter(|f| f.0 == id && f.1 == 0).map(|f| f.2.len()).sum::<usize>();
    assert_eq!((sound(1), sound(2)), (5 * 4800, 3 * 4800));
}

#[test]
fn a_stopped_sentence_ends_early() {
    let frames = talk(&[&say(7, &"д".repeat(4000)), r#"{"stop":7}"#], 1);
    assert!(frames.len() < 1000);
    assert_eq!(frames.last().unwrap().1, 1);
}

#[test]
fn nonsense_and_failures_do_not_end_the_program() {
    let frames = talk(&["nonsense", &say(1, "FAIL"), &say(2, "да")], 3);
    assert!(frames.contains(&(0, 2, b"not an order".to_vec())));
    assert!(frames.contains(&(1, 2, b"asked to fail".to_vec())));
    assert!(frames.contains(&(2, 1, vec![])));
}

#[test]
fn the_russian_program_talks_in_the_same_way() {
    let frames = talk_to(env!("CARGO_BIN_EXE_fnq-russian"), &["folder"], &[&say(1, "десять бук")], 1);
    assert_eq!((frames[0].1, frames.last().unwrap()), (3, &(1, 1, vec![])));
}
