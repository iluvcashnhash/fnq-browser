//! Turns text into speech. Each of the two programs holds one voice, gets lines of JSON on standard
//! input and answers with sound, so it needs neither files nor the network
//! apart from the model itself.

#[cfg(feature = "qwen")]
pub mod qwen;
pub mod russian;
#[cfg(feature = "fake")]
pub mod tone;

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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Say {
    pub id: u32,
    pub text: String,
    pub lang: String,
    pub voice: String,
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

/// Speaks until the input ends.
pub fn run(engine: Result<Arc<dyn Engine>, String>) -> ExitCode {
    match engine {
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
    // Whoever waits for this sentence must hear of its end, also when the engine breaks down.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        engine.say(say, stop, &mut |samples| {
            let bytes = samples.iter().flat_map(|s| ((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect();
            out.send((say.id, Kind::Sound, bytes)).is_ok()
        })
    }))
    .unwrap_or_else(|_| Err("the engine broke down".into()));
    let _ = out.send(match result {
        Ok(()) => (say.id, Kind::End, Vec::new()),
        Err(e) => (say.id, Kind::Failed, e.into_bytes()),
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Broken;
    impl Engine for Broken {
        fn say(&self, _: &Say, _: &AtomicBool, _: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<(), String> {
            panic!("on purpose")
        }
    }

    #[test]
    fn a_broken_engine_is_reported() {
        let (out, frames) = channel();
        let say = Say { id: 7, text: "а".into(), lang: "russian".into(), voice: "eugene".into() };
        speak(&Broken, &say, &AtomicBool::new(false), &out);
        assert!(matches!(frames.try_recv(), Ok((7, Kind::Failed, _))));
    }
}
