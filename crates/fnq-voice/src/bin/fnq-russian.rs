//! The Russian voice. It runs on the processor and is small enough to stay next to the other one.

use std::path::Path;
use std::process::ExitCode;
use std::sync::Arc;

use fnq_voice::{Engine, run};

fn open(_folder: &Path) -> Result<Arc<dyn Engine>, String> {
    #[cfg(feature = "fake")]
    return Ok(Arc::new(fnq_voice::tone::Tone));
    #[cfg(not(feature = "fake"))]
    Ok(Arc::new(fnq_voice::russian::Russian::open(_folder)?))
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    run(match &args[..] {
        [folder] => open(Path::new(folder)),
        _ => Err("usage: fnq-russian <folder with the models>".into()),
    })
}
