import { Stretch } from "./lib/stretch.js";

registerProcessor("stretch", class extends AudioWorkletProcessor {
  #stretch = new Stretch();
  #playing = false;
  #round = 0;
  #blocks = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data.clear !== undefined) { this.#stretch.clear(); this.#round = data.clear; }
      if (data.push) this.#stretch.push(data.push);
      if (data.end) this.#stretch.end();
      if (data.speed) this.#stretch.speed = data.speed;
      if (data.play !== undefined) this.#playing = data.play;
    };
  }

  process(_, [[out]]) {
    if (!this.#playing || !out) return true;
    const count = this.#stretch.read(out);
    // About ten times a second is enough to follow along.
    if (this.#blocks++ % 16 === 0 || count < out.length) {
      const over = this.#stretch.finished;
      const starved = count < out.length && !over;
      this.port.postMessage({ round: this.#round, position: this.#stretch.position, starved, over });
      if (over || starved) this.#playing = false;
    }
    return true;
  }
});
