# Read aloud implementation plan

> **For agentic workers:** use superpowers:executing-plans to implement this plan task by task.

**Goal:** selected text is read aloud by Qwen3-TTS on the device, at up to 2.5×, with a choice of model that follows the speed of the Mac.
**Architecture:** `fnq-voice` holds one model and turns lines of text into sound. `fnq-host` downloads models and runs at most one voice program per model. The hidden page splits text, keeps the queue, picks the model and plays.
**Tech stack:** Rust, qwentts.cpp (C++17, ggml, Metal), an MV3 extension with an AudioWorklet.
**Spec:** [design](../specs/2026-12-22-read-aloud-design.md)

## Global constraints

- Speeds: 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5. At most 100,000 characters.
- Voices at first: Serena for Russian, Ryan for English.
- Text and sound never go to disk or a log. The model download is the only network request.
- Without the feature `qwen` everything builds and is tested without CMake.
- Native replies stay under 1 MB. English and Russian text for everything on screen.
- Heavy commands run under the shared lock: `lockf -k ~/fnq-browser-backups/heavy.lock sh -c '…'`.

## Review focus

- The selection has no sentence ends or one very long one: it is cut at commas or spaces, and nothing is lost.
- The voice program dies in the middle of a sentence: reading stops with an explanation and can start again.
- A new text starts while the old one is still being made: no sound of the old one is heard.
- The download is cut off or damaged: it continues, and a wrong file is never used.
- The speed changes while the queue is empty and nothing has been heard yet.

## Tasks

- [x] **1. `fnq-voice`.** Files: `crates/fnq-voice/{Cargo.toml,build.rs,src/main.rs,src/qwen.rs,src/tone.rs}`, `.gitmodules`.
  - Start: `fnq-voice <talker.gguf> <codec.gguf>`. Input, one JSON line each: `{"say":{"id":u32,"text":str,"lang":"russian"|"english"|"auto","voice":str}}` or `{"stop":u32}`.
  - Output frames, little-endian: `u32 id, u8 kind, u32 length, bytes`. Kinds: 0 sound (mono s16 at 24 kHz), 1 end, 2 failed (text), 3 ready (id 0).
  - Trait `Engine { fn say(&self, say: &Say, stop: &AtomicBool, sound: &mut dyn FnMut(&[f32]) -> bool) -> Result<(), String> }`, with `Qwen` behind the feature `qwen` and `Tone` behind `fake` for tests. Two sentences run at once.
  - Tests with `Tone`: two sentences finish with their own ids; a stopped one ends early; a bad line gives a failure and not an exit; the end of input ends the program.
- [x] **2. Models.** File: `crates/fnq-host/src/models.rs`. `status(dir)`, `Download::run(dir, files, stop, progress)`, `remove(dir)`. A file is `Model { name, size, sha256, url }`.
  - Tests against a local file server or `file:` copies: a wrong checksum is refused and removed; a cut download continues; a complete set reports installed.
- [x] **3. Voices in the host.** File: `crates/fnq-host/src/voice.rs`. Requests `voice_status`, `voice_download`, `voice_download_stop`, `voice_remove`, `voice_say {ticket, model, text, lang, voice}`, `voice_stop {}`. Events `{"event":"voice_sound","ticket","pcm"}` with base64 and `{"event":"voice_models"}`. `voice_say` answers when the sentence is done.
  - The program runs under `sandbox-exec` with Metal and without network, and ends after 5 idle minutes.
  - Tests: a crash fails its sentences with `voice_crashed`, and the next one starts a new program; stopping ends all sentences.
- [x] **4. Text and choice.** File: `extension/lib/speech.js`: `sentences(text) -> [{text, lang}]`, `class Router { choose({need, remaining, buffered, starting, now}); measured(model, speech, work); reset() }`.
  - Tests in `tests/e2e/speech.test.mjs`: nothing is lost; abbreviations and decimals do not split; a slow Mac moves to the fast model and does not flicker; short text keeps the good model at 2.5×.
- [x] **5. Speed without a change of pitch.** File: `extension/lib/stretch.js`: `class Stretch { speed; push(Float32Array); end(); read(Float32Array) -> number; clear() }`, wrapped by `extension/stretch-worklet.js`.
  - Tests: a 200 Hz tone stays at 200 Hz at 0.75× and 2.5×; the length follows the speed; 1× gives back the input.
- [x] **6. Reader and player.** Files: `extension/lib/reader.js`, `extension/reader.js` (hidden page), `extension/player.js`, `extension/player.css`; changes in `background.js`, `lib/host.js`, `offscreen.html`, `panel.html`, `manifest.json`, icons, locales, `install.rs`.
  - Tests in Chromium with `Tone`: the menu reads a selection to the end; pause, back, next and stop work; 2.5× skips nothing; a new text silences the old one; the first use asks for the download.
- [x] **7. The real thing.** Build with `qwen`, run in Helium with the models, measure, update README and this plan.
