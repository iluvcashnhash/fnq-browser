# Read aloud design

Status: approved by the owner on 2026-12-22, together with both voices heard from the chosen engine.

## Why

The owner wants to select text on a page and hear it in a natural voice, in Russian and English, instead of the robotic system voice. Long texts should be comfortable to listen to, also at high speed.

## Decisions made by the owner

- Built in, for selected text, with state-of-the-art voices.
- Qwen3-TTS 1.7B, chosen by ear from samples, for both languages.
- Playback speed goes up to 2.5×. Speed matters more than quality when both do not fit.
- Routing: the good Qwen reads when it is fast enough, and something simpler reads when it is not.
- The simpler model is Qwen3-TTS 0.6B, approved by ear.

Everything below is the builder's proposal.

## What the person sees

- **Start.** "Read aloud" in the context menu of selected text, and a command. Chromium lets an extension suggest four shortcuts and fnq already suggests four, so this one is set by hand at `chrome://extensions/shortcuts`.
- **Player.** A dark strip at the bottom of the side panel: the current sentence, pause, one sentence back and forward, speed, voice, stop. Speeds are 0.75, 1, 1.25, 1.5, 1.75, 2 and 2.5. The pitch stays natural. A new speed applies at once.
- **Reading goes on** when the person changes tabs or closes the panel. Starting another text replaces the current one.
- **Voices.** One voice is remembered for Russian and one for English. The first choice is Serena for Russian and Ryan for English.
- **Quality.** "Automatic" by default, with "Always best" and "Always fast" beside it. A small mark shows when the fast model is reading.
- **First use.** fnq shows the size of the download and waits for a click. Without the models it does not fall back to the system voice in silence.

## Routing

The speed of a Mac changes with its load, so fnq measures it and has no fixed table.

- `rate` is seconds of speech made per second of work, measured over the last four sentences. `need` is the playback speed.
- Only the model that reads is measured. The other one is estimated from it, because load slows both alike: the good model has about 0.68 of the fast one's rate. This avoids loading a second model just to measure it.
- The good model reads when `rate` is at least `need` × 1.15, or when the rest of the text can be prepared with a wait of at most 2 seconds. Short selections therefore keep the good voice even at 2.5×.
- Otherwise the fast model reads. It has the same named voices, so the speaker stays recognisable.
- A switch happens only between sentences. Going back to the good model needs a `rate` of `need` × 1.4 and at least 30 seconds since the last switch, so the voice does not flicker. A new speed chosen by the person starts the choice afresh.
- If even the fast model is too slow, fnq prepares speech ahead and shows that it is preparing. It never skips text.
- One model is in memory at a time, except while the old one finishes its last sentences.
- Two sentences are voiced at once, which raises the rate by about 40 percent.

## How it works

```
selected text -> service worker -> hidden fnq page (sentences, queue, sound)
                                        | through the service worker
                                    fnq-host -> fnq-voice (one model each, no network)
```

- **Text.** Taken from the selection only when the person asks. It is split into sentences, and each one gets its language from its letters. At most 100,000 characters.
- **`fnq-voice`** is a separate program that gets text and returns sound in pieces. It runs under `sandbox-exec` and can read only the model files. It has no network. If it crashes, folders and the vault are not affected. It ends after 5 idle minutes and frees its memory.
- **Sound** plays in the hidden page that already exists for copying, because Chromium allows only one. It gets a second reason, `AUDIO_PLAYBACK`. Pieces of sound arrive while a sentence is still being made, so they go to an audio worklet, which changes the speed without changing the pitch (WSOLA). Media elements would leave gaps between the pieces.
- **Models** are downloaded by `fnq-host` with the `curl` of macOS from fixed addresses at a fixed revision, checked against SHA-256 sums that are part of the program, and only then moved into `voices/` in fnq's data folder. A broken download continues later. The person can remove them.
- **Privacy.** The model download is the only network request. Text and sound are never written to disk or to a log.

## Approaches

| Engine | Gain | Cost |
|---|---|---|
| **[qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp) (chosen)** | MIT; a C interface for Rust, streaming, cancelling, both sizes; needs no Python and no Xcode | Needs CMake to build and models in its own format, 3.3 GB for both |
| [mlx-audio](https://github.com/Blaizzy/mlx-audio) with Python | Already works on this Mac with the downloaded models | Ships a whole Python of about 420 MB, with many foreign packages |
| Swift with MLX | Native and fast on Apple silicon | Building it needs full Xcode, which fnq does not ask for |

Measured on an Apple silicon Mac that other work kept partly busy. The numbers are seconds of work for 10 seconds of speech.

| Model and engine | One sentence at a time | Two at once | First sound |
|---|---|---|---|
| 1.7B, qwentts.cpp | 8.3 to 8.7 | 5.8 to 6.1 | 0.11 to 0.16 s |
| 0.6B, qwentts.cpp | 6.0 to 6.8 | 4.1 to 4.2 | 0.06 to 0.10 s |
| 1.7B, mlx-audio | 9.5 to 12.9 | 14.2 to 14.6 | 0.5 to 0.8 s |
| 0.6B, mlx-audio | 6.5 to 8.7 | 7.3 to 7.4 | 0.3 to 0.45 s |

At 2.5× speech has to be made in 4 seconds per 10, so the fast model just misses it on a busy Mac, and long texts then start after a short preparation.

The engine is compiled only with the feature `qwen` of `fnq-voice`, so work on other parts of fnq needs neither CMake nor the engine's source.

## Tests

- Routing, sentence splitting and language choice are plain functions with unit tests, including a Mac that slows down in the middle of a text.
- `fnq-host` is tested against a fake voice program that is slow, crashes or sends nonsense, and against a download with a wrong checksum.
- The browser test selects text, reads it through the fake voice, changes the speed to 2.5× and checks that nothing is skipped.

## Limits

- Apple silicon only. On an Intel Mac the menu item is not shown.
- Qwen has no native Russian speaker, so a slight accent and wrong stresses are possible.

## Not in the first version

Whole pages without a selection, voice cloning, saving to a file, highlighting words on the page, other languages in the settings.
