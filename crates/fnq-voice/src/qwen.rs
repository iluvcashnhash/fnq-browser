//! Qwen3-TTS through qwentts.cpp.
#![allow(unsafe_code)]

use std::ffi::{CString, c_char, c_int, c_void};
use std::sync::atomic::{AtomicBool, Ordering};

use crate::{Engine, Say, WIDTH};

#[repr(C)]
struct Context {
    _private: [u8; 0],
}

type Sound = extern "C" fn(*const f32, c_int, *mut c_void) -> bool;

unsafe extern "C" {
    fn fnq_open(talker: *const c_char, codec: *const c_char, width: c_int) -> *mut Context;
    fn fnq_close(q: *mut Context);
    fn fnq_say(q: *mut Context, text: *const c_char, lang: *const c_char, voice: *const c_char, calm: bool, frames: c_int, sound: Sound, user: *mut c_void) -> c_int;
}

pub struct Qwen {
    context: *mut Context,
    /// Asks for an even narrator, so that the pace does not jump from sentence to sentence.
    calm: bool,
}

// SAFETY: the engine documents `qt_synthesize` as thread safe; it hands every request to its own worker.
unsafe impl Send for Qwen {}
unsafe impl Sync for Qwen {}

struct Listener<'a> {
    stop: &'a AtomicBool,
    sound: &'a mut (dyn FnMut(&[f32]) -> bool + Send),
}

extern "C" fn heard(samples: *const f32, count: c_int, user: *mut c_void) -> bool {
    // SAFETY: `user` is the listener that `say` keeps alive until the engine returns, and the
    // engine calls from one thread at a time. The samples are valid during this call.
    let (listener, samples) = unsafe {
        let count = usize::try_from(count).unwrap_or(0);
        let samples = if samples.is_null() { &[] } else { std::slice::from_raw_parts(samples, count) };
        (&mut *user.cast::<Listener>(), samples)
    };
    !listener.stop.load(Ordering::Relaxed) && (listener.sound)(samples)
}

impl Qwen {
    pub fn open(talker: &str, codec: &str) -> Result<Self, String> {
        // The small model does not follow such a wish.
        let calm = talker.contains("-1.7b-");
        let (talker, codec) = (text(talker)?, text(codec)?);
        // SAFETY: both strings outlive the call.
        let context = unsafe { fnq_open(talker.as_ptr(), codec.as_ptr(), WIDTH as c_int) };
        if context.is_null() { Err("the model did not load".into()) } else { Ok(Qwen { context, calm }) }
    }
}

impl Engine for Qwen {
    fn say(&self, say: &Say, stop: &AtomicBool, sound: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<(), String> {
        let (words, lang, voice) = (text(&say.text)?, text(&say.lang)?, text(&say.voice)?);
        // 12.5 frames make a second. Several times what the text needs, so only a model that rambles is cut.
        let frames = 60 + 4 * say.text.chars().count().min(5000) as c_int;
        let mut listener = Listener { stop, sound };
        // SAFETY: the context is open, and the strings and the listener outlive this blocking call.
        let result = unsafe {
            fnq_say(self.context, words.as_ptr(), lang.as_ptr(), voice.as_ptr(), self.calm, frames, heard, (&raw mut listener).cast())
        };
        if result == 0 { Ok(()) } else { Err(format!("the engine failed with {result}")) }
    }
}

impl Drop for Qwen {
    fn drop(&mut self) {
        // SAFETY: nobody uses the context any more.
        unsafe { fnq_close(self.context) }
    }
}

fn text(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| "text with a zero byte".into())
}
