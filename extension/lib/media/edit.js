/** Light, color, crop and angle of a photo. The photo on the disk stays as it is: what comes out is a new file beside it. */
import { attempt, el, host, icon, t, toast } from "../ui.js";
import { put } from "../canvas/media.js";
import { stem } from "./files.js";
import { original } from "./photos.js";

export const LEVERS = [["exposure", -2, 2], ["contrast", -1, 1], ["highlights", -1, 1], ["shadows", -1, 1], ["warmth", -1, 1], ["tint", -1, 1], ["saturation", -1, 1], ["sharpness", 0, 1], ["vignette", -1, 1]];
const RATIOS = [["free", 0], ["same", -1], ["1:1", 1], ["3:2", 3 / 2], ["4:3", 4 / 3], ["16:9", 16 / 9], ["4:5", 4 / 5], ["9:16", 9 / 16]];
const MOST = 16_384; // dots of one side that the graphics chip can draw

const VERTEX = `#version 300 es
in vec2 at; out vec2 uv; uniform vec4 crop; uniform mat2 turn; uniform vec2 size; uniform vec2 full;
void main() {
  vec2 p = crop.xy + vec2(at.x, 1.0 - at.y) * crop.zw - 0.5;
  uv = turn * (p * full) / size + 0.5;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color; uniform sampler2D photo; uniform vec2 size;
uniform float exposure, contrast, highlights, shadows, warmth, tint, saturation, sharpness, vignette;
vec3 linear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 shown(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float light(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 here = texture(photo, uv);
  vec3 c = here.rgb;
  if (sharpness > 0.0) {
    vec2 d = 1.0 / size;
    vec3 around = texture(photo, uv + vec2(d.x, 0)).rgb + texture(photo, uv - vec2(d.x, 0)).rgb + texture(photo, uv + vec2(0, d.y)).rgb + texture(photo, uv - vec2(0, d.y)).rgb;
    c = clamp(c + (c - around / 4.0) * sharpness * 2.0, 0.0, 1.0);
  }
  c = linear(c) * exp2(exposure);
  c *= vec3(1.0 + 0.35 * warmth + 0.12 * tint, 1.0 - 0.18 * tint, 1.0 - 0.35 * warmth + 0.12 * tint);
  c = shown(clamp(c, 0.0, 4.0));
  float l = light(c);
  c += shadows * 0.45 * c * pow(1.0 - clamp(l, 0.0, 1.0), 2.5) * (1.0 + 1.5 * (1.0 - l));
  c += highlights * 0.4 * c * smoothstep(0.35, 1.0, l);
  c = (c - 0.5) * (contrast < 0.0 ? 1.0 + contrast * 0.7 : 1.0 + contrast) + 0.5;
  c = mix(vec3(light(c)), c, 1.0 + saturation);
  c *= 1.0 + vignette * 0.8 * smoothstep(0.35, 0.95, distance(uv, vec2(0.5)) * 1.3);
  color = vec4(clamp(c, 0.0, 1.0) * here.a, here.a);
}`;

const fresh = () => ({ ...Object.fromEntries(LEVERS.map(([name]) => [name, 0])), turned: 0, flip: false, angle: 0, crop: [0, 0, 1, 1] });

class Drawing {
  constructor(bitmap) {
    this.canvas = document.createElement("canvas");
    const gl = this.gl = this.canvas.getContext("webgl2", { preserveDrawingBuffer: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error("no webgl");
    const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const program = this.program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, "at");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    this.most = Math.min(MOST, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const scale = Math.min(1, this.most / Math.max(bitmap.width, bitmap.height));
    let image = bitmap;
    if (scale < 1) { image = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale)); image.getContext("2d").drawImage(bitmap, 0, 0, image.width, image.height); }
    [this.w, this.h] = [image.width, image.height];
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  /** The size of the photo as it stands, before the crop. */
  size({ turned }) { return turned % 180 ? [this.h, this.w] : [this.w, this.h]; }
  /** How much larger it has to be so that a slanted photo leaves no empty corners. */
  zoom({ angle, turned }) {
    const [w, h] = this.size({ turned });
    const a = Math.abs(angle) * Math.PI / 180;
    return Math.max((w * Math.cos(a) + h * Math.sin(a)) / w, (w * Math.sin(a) + h * Math.cos(a)) / h);
  }
  draw(state, most) {
    const { gl, program } = this;
    const [w, h] = this.size(state);
    const [cx, cy, cw, ch] = state.crop;
    const scale = Math.min(1, most / Math.max(w * cw, h * ch));
    this.canvas.width = Math.max(1, Math.round(w * cw * scale));
    this.canvas.height = Math.max(1, Math.round(h * ch * scale));
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const set = (name) => gl.getUniformLocation(program, name);
    for (const [name] of LEVERS) gl.uniform1f(set(name), state[name]);
    const angle = -(state.turned + state.angle) * Math.PI / 180;
    const z = 1 / this.zoom(state);
    const [cos, sin] = [Math.cos(angle) * z, Math.sin(angle) * z];
    const f = state.flip ? -1 : 1;
    gl.uniformMatrix2fv(set("turn"), false, [cos * f, sin, -sin * f, cos]);
    gl.uniform4f(set("crop"), cx, cy, cw, ch);
    gl.uniform2f(set("size"), this.w, this.h);
    gl.uniform2f(set("full"), w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  close() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}

/** Opens the workshop over the gallery. `done(name)` hears of a new file, or of null when nothing was saved. */
export async function editPhoto({ view, tools, id, name, done }) {
  const drawing = new Drawing(await original(id, name));
  let state = fresh();
  let past = [];
  let future = [];
  let ratio = 0;
  let cropping = false;
  let seeOld = false;

  const frame = el("div", { class: "crop", hidden: true }, ...["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((side) => el("i", { data: { side } })));
  const stage = el("div", { class: "editor" }, drawing.canvas, frame);
  view.append(stage);

  let drawn;
  const draw = () => { drawn ??= requestAnimationFrame(() => {
    drawn = null;
    const shown = seeOld ? { ...fresh(), turned: state.turned, flip: state.flip, angle: state.angle, crop: state.crop } : state;
    drawing.draw(cropping ? { ...shown, crop: [0, 0, 1, 1] } : shown, Math.max(view.clientWidth, view.clientHeight) * devicePixelRatio);
    const { width, height } = drawing.canvas;
    const scale = Math.min((view.clientWidth - 48) / width, (view.clientHeight - 48) / height, 1 / devicePixelRatio);
    Object.assign(drawing.canvas.style, { width: `${width * scale}px`, height: `${height * scale}px` });
    frame.hidden = !cropping;
    const [x, y, w, h] = state.crop.map((v) => `${v * 100}%`);
    const box = drawing.canvas.getBoundingClientRect();
    const around = stage.getBoundingClientRect();
    frame.style.setProperty("--w", `${box.width}px`);
    Object.assign(frame.style, { left: `calc(${box.left - around.left}px + ${x} * ${box.width} / ${around.width})`, top: `calc(${box.top - around.top}px + ${y} * ${box.height} / ${around.height})`, width: `calc(${w} * ${box.width} / ${around.width})`, height: `calc(${h} * ${box.height} / ${around.height})` });
    stage.dataset.drawn = String(Number(stage.dataset.drawn ?? 0) + 1);
  }); };
  /** Before a change, so that it can be taken back. */
  const mark = () => { past.push(structuredClone(state)); past = past.slice(-100); future = []; steps(); };
  const change = (part, own = true) => { if (own) mark(); Object.assign(state, part); sync(); draw(); };

  /** The largest crop of a shape, around the same middle. */
  const shape = (own = true) => {
    const [w, h] = drawing.size(state);
    const wanted = ratio < 0 ? w / h : ratio;
    if (!wanted) return;
    const [x, y, cw, ch] = state.crop;
    let [nw, nh] = [cw * w, ch * h];
    if (nw / nh > wanted) nw = nh * wanted; else nh = nw / wanted;
    const [mx, my] = [x + cw / 2, y + ch / 2];
    change({ crop: [Math.max(0, mx - nw / w / 2), Math.max(0, my - nh / h / 2), nw / w, nh / h] }, own);
  };

  const levers = LEVERS.map(([lever, min, max]) => {
    const input = el("input", { type: "range", min, max, step: 0.01, value: 0, "aria-label": t(`mediaEdit_${lever}`), data: { lever } });
    const value = el("output", {}, "0");
    let own = true;
    input.addEventListener("input", () => { change({ [lever]: Number(input.value) }, own); own = false; });
    input.addEventListener("change", () => { own = true; });
    const row = el("label", {}, el("span", {}, t(`mediaEdit_${lever}`)), value, input);
    row.addEventListener("dblclick", () => change({ [lever]: 0 }));
    return { lever, max, input, value, row };
  });
  const angle = el("input", { type: "range", min: -15, max: 15, step: 0.1, value: 0, "aria-label": t("mediaEditAngle"), data: { lever: "angle" } });
  const angleValue = el("output", {}, "0°");
  let ownAngle = true;
  angle.addEventListener("input", () => { change({ angle: Number(angle.value) }, ownAngle); ownAngle = false; });
  angle.addEventListener("change", () => { ownAngle = true; });

  const act = (picture, label, run) => el("button", { class: "square", title: t(label), "aria-label": t(label), data: { do: label }, onclick: run }, icon(picture));
  const quarter = (by) => {
    const [x, y, w, h] = state.crop;
    change({ turned: (state.turned + by + 360) % 360, crop: by > 0 ? [1 - y - h, x, h, w] : [y, 1 - x - w, h, w] });
  };
  const crop = act("crop", "mediaCrop", () => { cropping = !cropping; crop.ariaPressed = String(cropping); shapes.hidden = !cropping; draw(); });
  const shapes = el("div", { class: "shapes", hidden: true }, ...RATIOS.map(([label, value]) => el("button", { "aria-pressed": value === ratio, data: { ratio: label }, onclick: (e) => {
    ratio = value;
    for (const b of shapes.children) b.ariaPressed = String(b === e.currentTarget);
    if (!value) return;
    mark();
    state.crop = [0, 0, 1, 1];
    shape(false);
  } }, /^[a-z]/.test(label) ? t(`mediaRatio_${label}`) : label)));
  const back = act("undo", "undo", () => { if (past.length) { future.push(state); state = past.pop(); sync(); steps(); draw(); } });
  const again = act("redo", "mediaRedo", () => { if (future.length) { past.push(state); state = future.pop(); sync(); steps(); draw(); } });
  const steps = () => { back.disabled = !past.length; again.disabled = !future.length; };
  const compare = act("eye", "mediaBefore", () => {});
  compare.addEventListener("pointerdown", () => { seeOld = true; draw(); addEventListener("pointerup", () => { seeOld = false; draw(); }, { once: true }); });
  const save = el("button", { class: "button main", data: { do: "save" }, onclick: attempt(async () => {
    save.disabled = true;
    try {
      const png = /\.png$/i.test(name);
      drawing.draw(state, MOST);
      const blob = await new Promise((ok, no) => { drawing.canvas.toBlob((b) => (b ? ok(b) : no(new Error("too large"))), png ? "image/png" : "image/jpeg", 0.95); });
      const file = await put(new File([blob], "photo", { type: blob.type }));
      const made = await host("media_keep", { id, name, file, as: `${stem(name).slice(0, 150)} ${t("mediaEdited")}.${png ? "png" : "jpg"}` });
      close();
      toast(t("mediaKept", made.name));
      done(made.name);
    } finally { save.disabled = false; draw(); }
  }) }, t("mediaSaveCopy"));
  const leave = () => { close(); done(null); };

  tools.replaceChildren(el("h2", {}, t("mediaEdit")),
    el("div", { class: "row" }, crop, act("rotate-left", "mediaTurnLeft", () => quarter(-90)), act("rotate", "mediaTurnRight", () => quarter(90)), act("flip", "mediaFlip", () => { const [x, y, w, h] = state.crop; change({ flip: !state.flip, turned: (360 - state.turned) % 360, angle: -state.angle, crop: [1 - x - w, y, w, h] }); }), compare, el("span", { class: "space" }), back, again),
    shapes, el("label", { class: "lever" }, el("span", {}, t("mediaEditAngle")), angleValue, angle),
    ...levers.map((l) => { l.row.className = "lever"; return l.row; }),
    el("div", { class: "row end" }, el("button", { class: "button", data: { do: "cancel" }, onclick: leave }, t("cancel")), save), el("p", { class: "muted small" }, t("mediaCopyNote")));

  function sync() {
    for (const { lever, max, input, value } of levers) { input.value = String(state[lever]); value.textContent = String(Math.round(state[lever] / max * 100)); }
    angle.value = String(state.angle);
    angleValue.textContent = `${state.angle.toLocaleString(chrome.i18n.getUILanguage())}°`;
  }

  frame.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    mark();
    frame.setPointerCapture(e.pointerId);
    const side = e.target.dataset.side ?? "";
    const begin = [e.clientX, e.clientY];
    const [x, y, w, h] = state.crop;
    const box = drawing.canvas.getBoundingClientRect();
    const [fw, fh] = drawing.size(state);
    const wanted = (ratio < 0 ? fw / fh : ratio) * fh / fw; // of the parts, not of the dots
    const move = (m) => {
      const [dx, dy] = [(m.clientX - begin[0]) / box.width, (m.clientY - begin[1]) / box.height];
      const least = 0.03;
      const keep = (v, a, b) => Math.min(b, Math.max(a, v));
      if (!side) { state.crop = [keep(x + dx, 0, 1 - w), keep(y + dy, 0, 1 - h), w, h]; return draw(); }
      let [l, r, u, d] = [x, x + w, y, y + h];
      if (side.includes("w")) l = keep(l + dx, 0, r - least);
      if (side.includes("e")) r = keep(r + dx, l + least, 1);
      if (side.includes("n")) u = keep(u + dy, 0, d - least);
      if (side.includes("s")) d = keep(d + dy, u + least, 1);
      if (ratio) {
        let [nw, nh] = [r - l, d - u];
        if (side === "n" || side === "s") nw = nh * wanted; else nh = nw / wanted;
        const most = Math.min(1, (side.includes("w") ? r : 1 - l) / nw, (side.includes("n") ? d : 1 - u) / nh);
        [nw, nh] = [nw * most, nh * most];
        if (side.includes("w")) l = r - nw; else r = l + nw;
        if (side.includes("n")) u = d - nh; else d = u + nh;
      }
      state.crop = [l, u, r - l, d - u];
      draw();
    };
    frame.addEventListener("pointermove", move);
    frame.addEventListener("pointerup", () => frame.removeEventListener("pointermove", move), { once: true });
  });

  const watch = new ResizeObserver(draw);
  watch.observe(view);
  const keys = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (cropping) crop.click(); else leave(); }
    if ((e.metaKey || e.ctrlKey) && e.code === "KeyZ") { e.preventDefault(); e.stopImmediatePropagation(); (e.shiftKey ? again : back).click(); }
    if (e.key === "Enter" && cropping) { e.preventDefault(); crop.click(); }
  };
  document.addEventListener("keydown", keys, true);
  function close() {
    document.removeEventListener("keydown", keys, true);
    watch.disconnect();
    stage.remove();
    tools.replaceChildren();
    drawing.close();
  }
  steps();
  draw();
}
