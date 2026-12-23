//! Checks bytes for known malware. It has no idea where they come from: the
//! host sends rules and files over standard input and reads findings back, so
//! this program can run without any access to files or the network.

mod engine;
mod layout;
mod unpack;

use std::io::{self, Read, Write};

pub use engine::Engine;
use fnq_wire::Finding;

/// Handles one conversation: rules first, then any number of files.
pub fn serve(input: &mut impl Read, output: &mut impl Write) -> io::Result<()> {
    let engine = Engine::new(&fnq_wire::read_rules(input)?);
    let mut report = |finding: Finding| -> io::Result<()> {
        serde_json::to_writer(&mut *output, &finding)?;
        output.write_all(b"\n")?;
        output.flush()
    };
    let mut walk = unpack::Walk::new(&engine, &mut report);
    while let Some(fnq_wire::Header { name, size, mounted }) = fnq_wire::read_header(input)? {
        let mut data = Vec::new();
        if input.by_ref().take(size).read_to_end(&mut data)? as u64 != size {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        walk.top(&name, &data, mounted)?;
    }
    let files = walk.files;
    report(Finding::Done { files, rules: engine.rules() })
}
