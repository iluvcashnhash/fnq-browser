//! Turns text into speech. It holds one model, gets lines of JSON on standard
//! input and answers with sound, so it needs neither files nor the network
//! apart from the model itself.

#[cfg(feature = "qwen")]
mod qwen;
#[cfg(feature = "fake")]
mod tone;

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};

use serde::Deserialize;

/// How many sentences the engine makes at once.
pub const WIDTH: usize = 2;
/// Samples in a second.
pub const RATE: usize = 24_000;

// The tones for tests do not care about language and voice.
#[cfg_attr(not(feature = "qwen"), allow(dead_code))]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Say {
    id: u32,
    text: String,
    lang: String,
    voice: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Order {
    Say(Say),
    Stop(u32),
}

pub trait Engine: Send + Sync {
    /// Calls `sound` for each piece until everything is said, or until it or `stop` ends the work.
    fn say(&self, say: &Say, stop: &AtomicBool, sound: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<(), String>;
}

enum Kind {
    Sound = 0,
    End = 1,
    Failed = 2,
    Ready = 3,
}
type Frame = (u32, Kind, Vec<u8>);

fn open(_talker: &str, _codec: &str) -> Result<Arc<dyn Engine>, String> {
    #[cfg(feature = "fake")]
    return Ok(Arc::new(tone::Tone));
    #[cfg(all(feature = "qwen", not(feature = "fake")))]
    return Ok(Arc::new(qwen::Qwen::open(_talker, _codec)?));
    #[cfg(not(any(feature = "qwen", feature = "fake")))]
    Err("this program was built without a voice; build it with --features fnq-voice/qwen".into())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        // Lets the installer tell a program with a voice from one without.
        ["check"] if cfg!(any(feature = "qwen", feature = "fake")) => return ExitCode::SUCCESS,
        ["check"] => return ExitCode::FAILURE,
        [talker, codec] => open(talker, codec),
        _ => Err("usage: fnq-voice <model> <codec>".into()),
    };
    match result {
        Ok(engine) => {
            serve(engine);
            // The engine may still be busy with a sentence that nobody waits for.
            std::process::exit(0)
        }
        Err(e) => {
            eprintln!("fnq-voice: {e}");
            ExitCode::FAILURE
        }
    }
}

fn serve(engine: Arc<dyn Engine>) {
    // Writing happens on its own thread, because the engine must not wait for a slow reader.
    let (out, frames) = channel::<Frame>();
    std::thread::spawn(move || {
        let mut stdout = io::stdout().lock();
        for (id, kind, bytes) in frames {
            let written = stdout
                .write_all(&id.to_le_bytes())
                .and_then(|()| stdout.write_all(&[kind as u8]))
                .and_then(|()| stdout.write_all(&(bytes.len() as u32).to_le_bytes()))
                .and_then(|()| stdout.write_all(&bytes))
                .and_then(|()| stdout.flush());
            if written.is_err() {
                std::process::exit(0); // nobody listens any more
            }
        }
    });
    let _ = out.send((0, Kind::Ready, Vec::new()));
    let running: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>> = Arc::default();
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        match serde_json::from_str(&line) {
            Ok(Order::Say(say)) => {
                let stop = Arc::new(AtomicBool::new(false));
                running.lock().expect("no panics under this lock").insert(say.id, Arc::clone(&stop));
                let (engine, out, running) = (Arc::clone(&engine), out.clone(), Arc::clone(&running));
                std::thread::spawn(move || {
                    let id = say.id;
                    speak(&*engine, &say, &stop, &out);
                    running.lock().expect("no panics under this lock").remove(&id);
                });
            }
            Ok(Order::Stop(id)) => {
                if let Some(stop) = running.lock().expect("no panics under this lock").get(&id) {
                    stop.store(true, Ordering::Relaxed);
                }
            }
            // Never quotes the line: it may hold the person's text.
            Err(_) => drop(out.send((0, Kind::Failed, b"not an order".to_vec()))),
        }
    }
}

fn speak(engine: &dyn Engine, say: &Say, stop: &AtomicBool, out: &Sender<Frame>) {
    let result = engine.say(say, stop, &mut |samples| {
        let bytes = samples.iter().flat_map(|s| ((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect();
        out.send((say.id, Kind::Sound, bytes)).is_ok()
    });
    let _ = out.send(match result {
        Ok(()) => (say.id, Kind::End, Vec::new()),
        Err(e) => (say.id, Kind::Failed, e.into_bytes()),
    });
}
