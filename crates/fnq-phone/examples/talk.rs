//! Answers requests from the standard input with a real core, one in a line. The tests of the pages talk to it.

use std::io::{BufRead, Write, stdin, stdout};

use fnq_phone::{Core, new_key};

fn main() {
    let dir = std::env::args().nth(1).expect("a folder for made-up data");
    let core = Core::open(dir, new_key()).expect("the data opens");
    for line in stdin().lock().lines() {
        let mut out = stdout().lock();
        writeln!(out, "{}", core.ask(line.unwrap())).unwrap();
        out.flush().unwrap();
    }
}
