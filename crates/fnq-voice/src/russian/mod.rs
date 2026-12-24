//! Silero v5.6: from a Russian sentence to sound. The files come from `tools/silero/convert.py`.

mod letters;
mod stress;
mod tokens;

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tract_onnx::prelude::*;

use crate::{Engine, RATE, Say};
use letters::{kinds, letters, pieces};
use stress::Stress;

type Net = Arc<TypedRunnableModel>;

pub struct Russian {
    stress: Stress,
    /// How long and how high every letter is.
    plan: Net,
    sound: Net,
}

/// Longer than anything that a piece of text needs. The net knows no more places.
const FRAMES: usize = 4900;

impl Russian {
    pub fn open(folder: &Path) -> Result<Self, String> {
        let load = |name: &str| net(&folder.join(name));
        std::thread::scope(|s| {
            let (plan, sound) = (s.spawn(|| load("russian-plan.onnx")), s.spawn(|| load("russian-sound.onnx")));
            let stress = Stress::open(folder)?;
            let done = |t: std::thread::ScopedJoinHandle<Result<Net, String>>| t.join().map_err(|_| "the model did not load".to_string())?;
            Ok(Russian { stress, plan: done(plan)?, sound: done(sound)? })
        })
    }

    /// The sound of a piece, or nothing when it has none or `stop` came. One net runs for a second at most.
    fn piece(&self, text: &str, speaker: i64, stop: &AtomicBool) -> Result<Vec<f32>, String> {
        let marked = letters(&self.stress.mark(text)?);
        if stop.load(Ordering::Relaxed) {
            return Ok(Vec::new());
        }
        let Some(kinds) = kinds(&marked) else { return Ok(Vec::new()) };
        let (ids, speaker) = (row(marked), tensor1(&[speaker]));
        let plan = run(&self.plan, [ids.clone(), speaker.clone(), row(kinds)])?;
        let (long, high) = (numbers(&plan[0])?, numbers(&plan[1])?);
        let long = lengths(&long);
        if long.iter().fold(0, |sum: usize, n| sum.saturating_add(*n)) > FRAMES {
            return Err("the sentence is too long".into());
        }
        if stop.load(Ordering::Relaxed) {
            return Ok(Vec::new());
        }
        let frames: Vec<i64> = long.iter().zip(0..).flat_map(|(&n, letter)| std::iter::repeat_n(letter, n)).collect();
        let silent = |id: i64| matches!(id, 3 | 5..=10 | 44 | 45);
        let letters = ids.to_plain_array_view::<i64>().map_err(failed)?;
        let high = high.iter().zip(letters.iter()).map(|(&h, &id)| if h.abs() < 0.001 || silent(id) { 0.0 } else { h }).collect();
        let sound = run(&self.sound, [ids.clone(), speaker, row(high), tensor1(&frames)])?;
        let mut sound = numbers(&sound[0])?;
        if sound.iter().any(|s| s.abs() > 1.0) {
            sound.iter_mut().for_each(|s| *s = s.tanh());
        }
        Ok(sound)
    }
}

/// Frames of 12.5 ms for every letter. The limits at both ends are the original's.
fn lengths(log: &[f32]) -> Vec<usize> {
    let n = log.len();
    let mut long: Vec<usize> = log.iter().map(|x| (x.exp() - 1.0).max(0.0).round_ties_even() as usize).collect();
    long[0] = long[0].min(5);
    long[n - 1] = long[n - 1].min(7);
    long[n - 2] = 13;
    long[n - 3] = long[n - 3].min(13);
    long
}

impl Engine for Russian {
    fn say(&self, say: &Say, stop: &AtomicBool, sound: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<(), String> {
        let speaker = ["aidar", "baya", "kseniya", "eugene", "xenia"].iter().position(|v| *v == say.voice).ok_or("no such voice")?;
        for piece in pieces(&say.text) {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            for part in self.piece(piece, speaker as i64, stop)?.chunks(RATE) {
                if stop.load(Ordering::Relaxed) || !sound(part) {
                    return Ok(());
                }
            }
        }
        Ok(())
    }
}

fn net(path: &Path) -> Result<Net, String> {
    tract_onnx::onnx().model_for_path(path).and_then(|m| m.into_optimized()).and_then(|m| m.into_runnable()).map_err(|_| format!("{} did not load", path.display()))
}

fn run<const N: usize>(net: &Net, input: [Tensor; N]) -> Result<TVec<TValue>, String> {
    net.run(input.into_iter().map(TValue::from).collect()).map_err(failed)
}

/// Errors of the engine could describe the input, so they stay general.
fn failed(_: TractError) -> String {
    "the engine failed".into()
}

fn numbers(value: &TValue) -> Result<Vec<f32>, String> {
    Ok(value.to_plain_array_view::<f32>().map_err(failed)?.iter().copied().collect())
}

fn row<T: Datum>(list: Vec<T>) -> Tensor {
    tract_ndarray::Array1::from(list).insert_axis(tract_ndarray::Axis(0)).into_dyn().into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The folder that `convert.py` wrote. It is large, so it is not in the repository.
    pub fn folder() -> Option<std::path::PathBuf> {
        std::env::var_os("FNQ_RUSSIAN").map(Into::into)
    }

    fn say(voice: &Russian, text: &str, name: &str) -> Result<Vec<f32>, String> {
        let mut got = Vec::new();
        let order = Say { id: 1, text: text.into(), lang: "russian".into(), voice: name.into() };
        voice.say(&order, &AtomicBool::new(false), &mut |s| { got.extend_from_slice(s); true }).map(|()| got)
    }

    #[test]
    fn it_sounds_like_the_original() {
        let Some(folder) = folder() else { return eprintln!("skipped: FNQ_RUSSIAN is not set") };
        let check: serde_json::Value = serde_json::from_slice(&std::fs::read(folder.join("check/marks.json")).unwrap()).unwrap();
        let want: Vec<f32> = std::fs::read(folder.join("check/sound.f32")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
        let voice = Russian::open(&folder).unwrap();
        let from = std::time::Instant::now();
        let got = say(&voice, check["text"].as_str().unwrap(), "eugene").unwrap();
        eprintln!("{:.1} times faster than it sounds", got.len() as f32 / RATE as f32 / from.elapsed().as_secs_f32());
        assert_eq!(got.len(), want.len());
        let worst = got.iter().zip(&want).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(worst < 0.01, "{worst}");
    }

    #[test]
    fn strange_texts_do_not_end_the_program() {
        let Some(folder) = folder() else { return eprintln!("skipped: FNQ_RUSSIAN is not set") };
        let voice = Russian::open(&folder).unwrap();
        // Nothing to say is no failure.
        assert!(say(&voice, "12345 GitHub", "eugene").unwrap().is_empty());
        for text in ["А.", "я", "!!!", "ъ", "а-а-а-а", "«+»", "—", "е\u{301}ж", &"ы".repeat(450), &"слово ".repeat(80)] {
            say(&voice, text, "aidar").unwrap();
        }
        assert!(say(&voice, "Привет.", "serena").is_err());
    }
}
