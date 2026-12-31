use std::ffi::OsStr;
use std::fs::File;
use std::io;
use std::path::Path;
use std::sync::Arc;

pub type Input = File;
pub type Output = File;

/// Ends together with whoever holds it.
pub struct Shut {
    process: fnq_windows::Process,
    ender: Ender,
}

impl Shut {
    pub fn ender(&self) -> Ender {
        self.ender.clone()
    }

    pub fn kill(&mut self) {
        self.ender.kill();
    }

    /// Whether it has ended by itself because it could not be shut in.
    pub fn refused(&mut self) -> bool {
        self.process.wait(2000) == Some(super::NOT_SHUT.into())
    }
}

impl Drop for Shut {
    fn drop(&mut self) {
        self.ender.kill();
        self.process.wait(5000);
    }
}

/// Can end the program from another thread.
#[derive(Clone)]
pub struct Ender(Arc<dyn Fn() + Send + Sync>);

impl Ender {
    pub fn kill(&self) {
        (self.0)();
    }

    /// Nobody has to look here: Windows itself refuses more memory than was allowed.
    pub fn memory_kb(&self) -> u64 {
        0
    }
}

pub fn start(program: &Path, words: &[&str], most_kb: u64) -> io::Result<(Shut, Input, Output)> {
    let name = program.file_stem().and_then(OsStr::to_str).ok_or(io::ErrorKind::InvalidInput)?.replace('-', ".");
    let words: Vec<&OsStr> = words.iter().map(OsStr::new).collect();
    let fnq_windows::Shut { input, output, process } = fnq_windows::start(&name, program, &words, most_kb)?;
    let ender = Ender(Arc::new(process.killer()));
    Ok((Shut { process, ender }, input, output))
}
