//! Stands in for the engine in automated tests: a tone as long as the text would take.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::{Engine, RATE, Say};

pub struct Tone;

impl Engine for Tone {
    fn say(&self, say: &Say, stop: &AtomicBool, sound: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<(), String> {
        if say.text.contains("FAIL") {
            return Err("asked to fail".into());
        }
        if say.text.contains("CRASH") {
            std::process::exit(3);
        }
        let step = RATE / 10;
        for part in 0..say.text.chars().count().div_ceil(2) {
            let wave = |i| (((part * step + i) as f32) * 220.0 * std::f32::consts::TAU / RATE as f32).sin() * 0.2;
            let samples: Vec<f32> = (0..step).map(wave).collect();
            if stop.load(Ordering::Relaxed) || !sound(&samples) {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        Ok(())
    }
}
