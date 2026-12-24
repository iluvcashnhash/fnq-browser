/**
 * Draws the sky over a place: a camera in the middle of a sphere. Knows nothing of time, of texts or of the page.
 * It draws only when something has changed.
 */
import * as THREE from "../three/three.module.js";
import { PLAINS, RADIUS } from "./moon-face.js";
import { changing, everywhere, FAINT, flatMaterial as material, MILK, milkyMap, points, RAYS, starPoints, width } from "./backdrop.js";
import { anglesOf, direction } from "./objects.js";
import { channels, COLORS } from "./screen.js";

const RAD = Math.PI / 180;
const WIDEST = 100, CLOSEST = 1; // degrees from the lower to the upper edge
export const USUAL = 70;
const LEAST = { Sun: 15, Moon: 13 }; // radius in pixels, or they would be too small to see their shape

/** Rays of the picture for the sky itself, which covers all of it. */
const SKY = {
  vertexShader: RAYS,
  fragmentShader: `
    uniform mat3 toStars; uniform vec3 sun; uniform float glow; varying vec3 ray; ${MILK}
    const float PI = 3.141592653589793;
    void main() {
      vec3 d = normalize(ray);
      float height = asin(sun.y) / PI * 180.;
      float up = max(d.y, 0.);
      vec3 night = mix(vec3(.075, .095, .19), vec3(.022, .03, .075), pow(up, .45));
      vec3 day = mix(vec3(.40, .56, .76), vec3(.11, .24, .47), pow(up, .5));
      float light = smoothstep(-14., 6., height);
      vec3 color = mix(night, day, light);
      // Dusk and dawn, where the sun is.
      float near = max(dot(d, sun), 0.);
      float dusk = smoothstep(-16., -3., height) * (1. - smoothstep(2., 14., height));
      color = mix(color, vec3(.95, .52, .30), dusk * exp(-up * 6.5) * (.12 + .6 * pow(max(dot(normalize(vec3(d.x, 0., d.z) + 1e-5), normalize(vec3(sun.x, 0., sun.z) + 1e-5)), 0.), 3.)));
      color += vec3(1., .88, .66) * (pow(near, 900.) * .35 + pow(near, 40.) * .10) * smoothstep(-3., 3., height);
      color += milk(toStars * d, glow);
      // The ground lets the sky below shimmer through.
      float edge = fwidth(d.y);
      vec3 ground = mix(vec3(.030, .036, .070), vec3(.075, .095, .135), light);
      color = mix(color, mix(ground, color, .22), smoothstep(edge, -edge, d.y));
      color = mix(color, mix(vec3(.36, .42, .68), vec3(.75, .84, .95), light), .75 * (1. - smoothstep(edge * .6, edge * 1.8, abs(d.y))));
      gl_FragColor = vec4(color, 1.);
    }`,
};
const LINES = {
  vertexShader: `
    attribute float chosen; uniform float seen; varying vec4 tint; // chosen: 1 for the one that was clicked, −1 for what is hidden
     ${FAINT}
    void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); tint = vec4(mix(vec3(.46, .54, .88), vec3(.76, .82, 1.), max(chosen, 0.)), seen * faint(position.y) * (chosen < 0. ? 0. : mix(.42, .95, chosen))); }`,
  fragmentShader: "varying vec4 tint; void main() { gl_FragColor = tint; }",
};
/** The sun and the moon always turn their face to the camera. */
const DISK = `
  uniform vec3 at; uniform float radius, spread; varying vec2 p; varying float shown; ${FAINT}
  void main() { p = position.xy * spread; shown = faint(at.y); vec4 v = modelViewMatrix * vec4(at, 1.); v.xy += p * radius; gl_Position = projectionMatrix * v; }`;
const SUN = `
  varying vec2 p; varying float shown;
  void main() { float r = length(p), e = fwidth(r); gl_FragColor = vec4(mix(vec3(1., .80, .46), vec3(1., .97, .86), 1. - smoothstep(.9 - e, 1. + e, r)), shown * max(1. - smoothstep(1. - e, 1. + e, r), .5 * exp(-(r - 1.) * 2.6) * (1. - smoothstep(2., 3., r)))); }`;
const MOON = `
  uniform sampler2D face; uniform vec3 light; uniform vec2 north; uniform float day; varying vec2 p; varying float shown;
  void main() {
    float r = length(p), e = fwidth(r);
    if (r > 1. + e) discard;
    vec3 n = vec3(p, sqrt(max(0., 1. - r * r)));
    vec2 on = vec2(dot(p, vec2(north.y, -north.x)), dot(p, north));
    vec3 color = texture2D(face, on * .5 + .5).rgb;
    float lit = smoothstep(-.04, .10, dot(n, light));
    gl_FragColor = vec4(mix(color * vec3(.13, .15, .24), color * (.80 + .2 * n.z), lit), mix(mix(.96, .10, day), 1., lit) * max(shown, .45) * (1. - smoothstep(1. - e, 1. + e, r)));
  }`;

/**
 * Directions as seen by somebody who looks straight at a body: to the right, up, and towards the eye. The middle of the
 * picture is not enough for that, or the moon would change its phase while the camera turns.
 */
export function facing(at, toCamera) {
  const eye = new THREE.Vector3(...at).transformDirection(toCamera).negate();
  const right = new THREE.Vector3(0, 1, 0).cross(eye).normalize();
  const up = eye.clone().cross(right);
  return (direction) => { const v = new THREE.Vector3(...direction).transformDirection(toCamera); return [v.dot(right), v.dot(up), v.dot(eye)]; };
}

function moonFace() {
  const canvas = new OffscreenCanvas(256, 256);
  const c = canvas.getContext("2d");
  c.fillStyle = COLORS.Moon;
  c.fillRect(0, 0, 256, 256);
  c.setTransform(128 / RADIUS, 0, 0, 128 / RADIUS, 128, 128);
  c.filter = "blur(3px)";
  c.fillStyle = "#b9b09c";
  for (const [x, y, rx, ry] of PLAINS) { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 7); c.fill(); }
  return new THREE.CanvasTexture(canvas);
}

/**
 * `calm()` tells whether the camera jumps instead of flying. `compass` are the names of the eight directions.
 */
export function dome({ screen, catalog, compass, calm, milkyWay }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(USUAL, 1, 0.01, 10);
  const view = { azimuth: 180, altitude: 28, fov: USUAL };
  const look = { stars: true, lines: true, names: true };
  let sky = null, selected = null, seen = 1, resting = false, frames = 0;

  function add(object, order) { object.frustumCulled = false; object.renderOrder = order; scene.add(object); return object; }

  const air = material(SKY, { unproject: { value: camera.projectionMatrixInverse }, toWorld: { value: new THREE.Matrix3() }, toStars: { value: new THREE.Matrix3() }, milky: { value: milkyMap(milkyWay, () => ask()) }, sun: { value: new THREE.Vector3() }, glow: { value: 1 } }, { transparent: false });
  add(new THREE.Mesh(everywhere(), air), 0);

  const lineShape = new THREE.BufferGeometry();
  lineShape.setAttribute("position", changing(new Float32Array(catalog.vectors.lines.length), 3));
  lineShape.setAttribute("chosen", changing(new Float32Array(catalog.lineOf.length), 1));
  const lines = add(new THREE.LineSegments(lineShape, material(LINES, { seen: { value: 1 }, ground: { value: 1 } })), 1);

  const stars = add(starPoints(catalog), 2);
  const PLANETS = catalog.bodies.filter((b) => b.kind === "planet");
  const planets = add(points(Float32Array.from(PLANETS.flatMap((p) => channels(COLORS[p.body]))), new Float32Array(PLANETS.length)), 3);

  const disk = (fragmentShader, spread, more = {}) => material({ vertexShader: DISK, fragmentShader }, { at: { value: new THREE.Vector3(0, 1, 0) }, radius: { value: 0.01 }, spread: { value: spread }, ground: { value: 1 }, ...more });
  const square = new THREE.PlaneGeometry(2, 2);
  const sun = add(new THREE.Mesh(square, disk(SUN, 3)), 4);
  const moon = add(new THREE.Mesh(square, disk(MOON, 1.1, { face: { value: moonFace() }, light: { value: new THREE.Vector3() }, north: { value: new THREE.Vector2(0, 1) }, day: { value: 0 } })), 5);

  /* ---------- the camera ---------- */

  let asked = 0, flight = null;
  function ask() { asked ||= requestAnimationFrame(draw); }
  function aim() {
    camera.fov = view.fov;
    camera.aspect = screen.wide / screen.high;
    camera.updateProjectionMatrix();
    camera.lookAt(...direction(view));
    camera.updateMatrixWorld();
  }
  function settle() {
    view.azimuth = (view.azimuth + 360) % 360;
    view.altitude = Math.max(-89, Math.min(89, view.altitude));
    view.fov = Math.max(CLOSEST, Math.min(WIDEST, view.fov));
  }
  /** Pixels from the middle of a direction to its place in the picture, or nothing when it is behind the camera. */
  const ahead = new THREE.Vector3();
  function spot(list, i = 0) {
    ahead.set(list[i], list[i + 1], list[i + 2]).applyMatrix4(camera.matrixWorldInverse);
    if (ahead.z > -0.02) return null;
    const { wide, high } = screen;
    const scale = high / 2 / Math.tan(view.fov * RAD / 2) / -ahead.z;
    const at = { x: wide / 2 + ahead.x * scale, y: high / 2 - ahead.y * scale };
    return at.x > -60 && at.x < wide + 60 && at.y > -40 && at.y < high + 40 ? at : null;
  }
  /** The angle that one pixel covers in the middle of the picture. */
  const pixel = () => 2 * Math.tan(view.fov * RAD / 2) / screen.high;
  const radius = (body) => Math.max(body === "Sun" ? sky.sunSize : sky.moonSize, LEAST[body] * pixel());

  /* ---------- the picture ---------- */

  function draw(now) {
    asked = 0;
    if (resting) return;
    if (flight) {
      const share = Math.min(1, (now - (flight.since ??= now)) / flight.time);
      const eased = 1 - (1 - share) ** 3;
      for (const key of ["azimuth", "altitude", "fov"]) view[key] = flight.from[key] + (flight.to[key] - flight.from[key]) * eased;
      settle();
      if (share < 1) ask(); else flight = null;
    }
    if (!sky || !screen.wide || !screen.high) return;
    frames++;
    aim();
    air.uniforms.toWorld.value.setFromMatrix4(camera.matrixWorld);
    const scale = screen.renderer.getPixelRatio() * (1 + 0.35 * Math.log2(Math.max(1, USUAL / view.fov)));
    stars.material.uniforms.scale.value = planets.material.uniforms.scale.value = scale;
    sun.material.uniforms.radius.value = radius("Sun");
    const u = moon.material.uniforms;
    u.radius.value = radius("Moon");
    const face = facing(sky.bodies.find((b) => b.object.id === "Moon").at, camera.matrixWorldInverse);
    u.light.value.set(...face(sky.moonLight));
    const [right, up] = face(sky.moonNorth);
    u.north.value.set(right, up).normalize();
    screen.renderer.render(scene, camera);
    write();
  }

  function write() {
    screen.clear();
    const { letter } = screen;
    const name = screen.name.bind(screen);
    // What can be clicked is found again from these places.
    const chosen = (object) => selected?.id === object.id;
    for (const { object, at, magnitude } of sky.bodies) {
      const big = object.kind !== "planet";
      if (!big && !seen) continue;
      const p = spot(at);
      if (!p) continue;
      const reach = big ? radius(object.body) / pixel() : Math.max(4, width(magnitude));
      screen.spot({ object, ...p, reach });
      if (!look.names && !chosen(object)) continue;
      const gap = Math.min(reach, screen.high / 2) + (chosen(object) ? 14 : 7);
      screen.nameNear(object.name, p, gap, { color: COLORS[object.body], weight: 500, low: at[1] < 0 }, chosen(object));
    }
    for (let i = 0; i < 8; i++) {
      const azimuth = i * 45;
      const p = spot(direction({ azimuth, altitude: 0 }));
      if (p) name(compass[i], { x: p.x, y: p.y + letter * 1.2 }, { color: i % 2 ? "#a7afd6" : "#eef0ff", size: i % 2 ? 0.92 : 1.15, weight: 600 });
    }
    const closer = Math.log2(USUAL / view.fov);
    if (seen) for (const object of catalog.all) {
      if (object.kind !== "star") continue;
      const p = spot(sky.stars, object.star * 3);
      if (!p) continue;
      screen.spot({ object, ...p, reach: 3 });
      if (chosen(object) || (look.names && object.magnitude < 1.7 + closer * 1.3)) name(object.name, p, { beside: chosen(object) ? 17 : 8, color: "#d5dbf7", low: sky.stars[object.star * 3 + 1] < 0, always: chosen(object), size: 0.94 });
    }
    if (seen && (look.lines || selected?.kind === "constellation")) for (const [i, object] of catalog.constellations.entries()) {
      if (!chosen(object) && !(look.lines && look.names && object.rank < 2.6 + closer)) continue;
      const p = spot(sky.centers, i * 3);
      const box = p && name(object.name, p, { color: chosen(object) ? "#dfe4ff" : "#8f9ada", low: sky.centers[i * 3 + 1] < 0, always: chosen(object), spaced: 0.6 });
      if (box) screen.spot({ object, ...p, box });
    }
    if (selected && selected.kind !== "constellation") screen.ring(selected.id);
  }

  function update(attribute, values) { attribute.array.set(values); attribute.needsUpdate = true; }
  function paint() {
    const height = anglesOf(sky.bodies[0].at).altitude;
    // Without stars by day they come out as it gets dark.
    const dark = 1 - Math.max(0, Math.min(1, (height + 11) / 8));
    seen = look.stars ? Math.max(dark, 0.8) : dark;
    stars.material.uniforms.seen.value = planets.material.uniforms.seen.value = seen;
    lines.material.uniforms.seen.value = seen;
    lines.visible = look.lines || selected?.kind === "constellation";
    air.uniforms.glow.value = dark;
    moon.material.uniforms.day.value = 1 - dark;
    const only = !look.lines;
    update(lineShape.attributes.chosen, catalog.lineOf.map((id) => (id === selected?.id ? 1 : only ? -1 : 0)));
    ask();
  }

  return {
    get frames() { return frames; },
    get view() { return { ...view }; },
    get selected() { return selected; },
    /** Takes a new sky from `skyAt`. */
    set(next) {
      sky = next;
      update(stars.geometry.attributes.position, sky.stars);
      update(lineShape.attributes.position, sky.lines);
      const seenPlanets = sky.bodies.filter((b) => b.object.kind === "planet");
      update(planets.geometry.attributes.position, seenPlanets.flatMap((b) => b.at));
      update(planets.geometry.attributes.size, seenPlanets.map((b) => Math.max(3, width(b.magnitude))));
      const body = (id) => sky.bodies.find((b) => b.object.id === id).at;
      sun.material.uniforms.at.value.set(...body("Sun"));
      moon.material.uniforms.at.value.set(...body("Moon"));
      air.uniforms.sun.value.set(...body("Sun"));
      const [a, b, c, d, e, f, g, h, i] = sky.turn;
      air.uniforms.toStars.value.set(a, d, g, b, e, h, c, f, i); // the way back
      paint();
    },
    /** What is shown: `stars` by day, `lines` and `names`. */
    show(next) { Object.assign(look, next); if (sky) paint(); },
    select(object) { selected = object; if (sky) paint(); },
    /** Turns the camera to a direction. */
    look(at, fov = view.fov) {
      const to = { ...at, fov };
      to.azimuth = view.azimuth + ((to.azimuth - view.azimuth + 540) % 360) - 180; // the short way round
      if (calm()) { Object.assign(view, to); settle(); flight = null; } else flight = { from: { ...view }, to, time: 700 };
      ask();
    },
    /** Moves the sky with the pointer, by pixels. */
    turn(x, y) {
      flight = null;
      const by = pixel() / RAD;
      view.azimuth -= x * by / Math.max(0.15, Math.cos(view.altitude * RAD));
      view.altitude += y * by;
      settle();
      ask();
    },
    /** More than 1 comes closer. */
    zoom(by) { flight = null; view.fov /= by; settle(); ask(); },
    /** Leaves the screen to another picture, or draws on it again. */
    rest(yes) { resting = yes; if (!yes) ask(); },
    resize: ask,
    at: screen.at,
    /** Where an object is in the picture. */
    find: screen.find,
  };
}
