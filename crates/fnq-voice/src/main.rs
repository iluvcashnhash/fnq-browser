//! The voice of Qwen3-TTS.

use std::process::ExitCode;
use std::sync::Arc;

use fnq_voice::{Engine, run};

fn open(_talker: &str, _codec: &str) -> Result<Arc<dyn Engine>, String> {
    #[cfg(feature = "fake")]
    return Ok(Arc::new(fnq_voice::tone::Tone));
    #[cfg(all(feature = "qwen", not(feature = "fake")))]
    return Ok(Arc::new(fnq_voice::qwen::Qwen::open(_talker, _codec)?));
    #[cfg(not(any(feature = "qwen", feature = "fake")))]
    Err("this program was built without a voice; build it with --features fnq-voice/qwen".into())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    run(match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        // Lets the installer tell a program with a voice from one without.
        ["check"] if cfg!(any(feature = "qwen", feature = "fake")) => return ExitCode::SUCCESS,
        ["check"] => return ExitCode::FAILURE,
        [talker, codec] => open(talker, codec),
        _ => Err("usage: fnq-voice <model> <codec>".into()),
    })
}
