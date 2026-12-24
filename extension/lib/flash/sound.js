/** Short sounds for answers, and quiet music that is made here note by note. There are no sound files. */
export const TRACKS = ["rain", "waves", "chords", "beat"];

let context;
function speakers() {
  context ??= new AudioContext();
  if (context.state === "suspended") context.resume();
  return context;
}

/** One soft note. */
function note(audio, to, { at, pitch, length, volume, shape = "sine" }) {
  const [tone, level] = [new OscillatorNode(audio, { frequency: pitch, type: shape }), new GainNode(audio, { gain: 0 })];
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(volume, at + Math.min(0.02, length / 4));
  level.gain.exponentialRampToValueAtTime(0.0001, at + length);
  tone.connect(level).connect(to);
  tone.start(at);
  tone.stop(at + length);
}

const EFFECTS = {
  right: [[660, 0, 0.16], [990, 0.09, 0.28]],
  wrong: [[230, 0, 0.22], [174, 0.12, 0.32]],
  round: [[523, 0, 0.3], [659, 0.11, 0.3], [784, 0.22, 0.3], [1047, 0.33, 0.6]],
};
export function effect(name) {
  const audio = speakers();
  for (const [pitch, wait, length] of EFFECTS[name]) note(audio, audio.destination, { at: audio.currentTime + 0.01 + wait, pitch, length, volume: name === "wrong" ? 0.13 : 0.1, shape: name === "wrong" ? "triangle" : "sine" });
}

/** Six seconds of noise that repeat. `soft` makes it deep, like the sea. */
function noise(audio, soft) {
  const buffer = audio.createBuffer(1, audio.sampleRate * 6, audio.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    last = soft ? (last + 0.02 * white) / 1.02 : white;
    data[i] = soft ? last * 3.5 : white;
  }
  // The end runs into the beginning, or every turn would click.
  const blend = audio.sampleRate / 4;
  for (let i = 0; i < blend; i++) { const share = i / blend; data[data.length - blend + i] = data[data.length - blend + i] * (1 - share) + data[i] * share; }
  const source = new AudioBufferSourceNode(audio, { buffer, loop: true, loopStart: 0.25 });
  source.start();
  return source;
}

const pitch = (key) => 440 * 2 ** ((key - 69) / 12);
const CHORDS = [[45, 60, 64, 67, 71], [41, 57, 60, 64, 67], [48, 55, 60, 64, 71], [43, 59, 62, 65, 69]];

/** Every track connects itself to `out`, and answers what stops it. */
const PLAY = {
  rain(audio, out) {
    const source = noise(audio, false);
    source.connect(new BiquadFilterNode(audio, { type: "highpass", frequency: 500 })).connect(new BiquadFilterNode(audio, { type: "lowpass", frequency: 5200 })).connect(new GainNode(audio, { gain: 0.16 })).connect(out);
    return () => source.stop();
  },
  waves(audio, out) {
    const source = noise(audio, true);
    const [level, tide, depth] = [new GainNode(audio, { gain: 0.45 }), new OscillatorNode(audio, { frequency: 0.09 }), new GainNode(audio, { gain: 0.3 })];
    source.connect(new BiquadFilterNode(audio, { type: "lowpass", frequency: 900 })).connect(level).connect(out);
    tide.connect(depth).connect(level.gain);
    tide.start();
    return () => { source.stop(); tide.stop(); };
  },
  chords: (audio, out) => bars(audio, 8, (at, bar) => {
    for (const [i, key] of CHORDS[bar % 4].entries()) swell(audio, out, { at: at + i * 0.12, pitch: pitch(key), length: 9, volume: i ? 0.05 : 0.09 });
  }),
  beat(audio, out) {
    const beat = 60 / 74;
    const hiss = noise(audio, false);
    const brush = new GainNode(audio, { gain: 0 });
    hiss.connect(new BiquadFilterNode(audio, { type: "highpass", frequency: 6500 })).connect(brush).connect(out);
    const warm = new BiquadFilterNode(audio, { type: "lowpass", frequency: 1100 });
    warm.connect(out);
    const stop = bars(audio, beat * 4, (at, bar) => {
      for (const [i, key] of CHORDS[bar % 4].entries()) note(audio, warm, { at: at + i * 0.015, pitch: pitch(key), length: beat * 3.6, volume: 0.09, shape: "triangle" });
      for (const step of [0, 2.5]) note(audio, out, { at: at + step * beat, pitch: 58, length: 0.24, volume: 0.32 });
      for (let i = 0; i < 8; i++) {
        const when = at + (i / 2 + (i % 2 ? 0.08 : 0)) * beat;
        brush.gain.setValueAtTime(i % 4 === 2 ? 0.16 : 0.045, when);
        brush.gain.exponentialRampToValueAtTime(0.0001, when + (i % 4 === 2 ? 0.16 : 0.05));
      }
    });
    return () => { stop(); hiss.stop(); };
  },
};
function swell(audio, out, { at, pitch: frequency, length, volume }) {
  const [tone, level] = [new OscillatorNode(audio, { frequency, type: "triangle" }), new GainNode(audio, { gain: 0 })];
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(volume, at + length * 0.35);
  level.gain.linearRampToValueAtTime(0, at + length);
  tone.connect(new BiquadFilterNode(audio, { type: "lowpass", frequency: 850 })).connect(level).connect(out);
  tone.start(at);
  tone.stop(at + length);
}
/** Writes the bars down ahead of time, because a page in the background wakes up only once a second. */
function bars(audio, length, write) {
  let [next, bar] = [audio.currentTime + 0.1, 0];
  const ahead = () => {
    // After a sleep of the Mac the missed bars are left out.
    if (next < audio.currentTime) next = audio.currentTime + 0.1;
    while (next < audio.currentTime + Math.max(4, length)) { write(next, bar++); next += length; }
  };
  ahead();
  const timer = setInterval(ahead, 1000);
  return () => clearInterval(timer);
}

let playing = null; // { track, stop, out }
let quiet = 1; // smaller while something is said
const level = (volume) => volume * volume * quiet;
/** Plays a track, or nothing for an empty name. The same track goes on. */
export function music(track, volume) {
  if (playing && playing.track !== track) {
    const { stop, out } = playing;
    out.gain.setTargetAtTime(0, context.currentTime, 0.15);
    setTimeout(() => { stop(); out.disconnect(); }, 800);
    playing = null;
  }
  if (!TRACKS.includes(track)) return;
  const audio = speakers();
  if (!playing) {
    const out = new GainNode(audio, { gain: 0 });
    out.connect(audio.destination);
    playing = { track, out, stop: PLAY[track](audio, out) };
  }
  playing.volume = volume;
  playing.out.gain.setTargetAtTime(level(volume), audio.currentTime, 0.3);
}
export function hush(on) {
  quiet = on ? 0.3 : 1;
  playing?.out.gain.setTargetAtTime(level(playing.volume), context.currentTime, 0.2);
}
export const heard = () => ({ track: playing?.track ?? "", state: context?.state ?? "none" });
