/**
 * Draws the solar system: the sun, the planets, the moon and their orbits, and a camera that flies from one to another.
 * Has the same methods as the dome, and like it knows nothing of time, of texts or of the page.
 *
 * The camera stands at the origin and everything else moves, or planets would tremble far from the sun. Depth is
 * logarithmic, so that a moon close by and an orbit far away fit into one picture also at the true scale.
 */
import * as THREE from "../three/three.module.js";
import { changing, everywhere, flatMaterial, MILK, milkyMap, RAYS, starPoints } from "./backdrop.js";
import { channels, COLORS } from "./screen.js";
import { ALL, FACTS, layout, long, orbit, path, RINGS, sizeOf, stretch, world } from "./system.js";

const RAD = Math.PI / 180;
const OPEN = Math.tan(22.5 * RAD); // half of the picture's height, seen from 1 away
const EDGE = 30.4; // AU: how far Neptune may be from the sun
const POINTS = 400; // of an orbit
const DOTS = { Sun: 4.5, Jupiter: 2.9, Saturn: 2.9, Uranus: 2.6, Neptune: 2.6, Earth: 2.5, Venus: 2.5, Mars: 2.3, Mercury: 2.2, Moon: 1.7 }; // least radius in pixels
const HALF_TURN = 0.5; // turns in a second of ours, above which a planet would flicker

const DEEP = "varying float deep; void place(vec4 at) { gl_Position = projectionMatrix * at; deep = gl_Position.w; gl_Position.z = gl_Position.w - 2e-6; }";
const DEPTH = "varying float deep; void depth() { gl_FragDepth = log2(max(deep, 1e-6) / 1e-6) / 33.; }";
const BALL = `
  varying vec3 n, w, own; varying vec2 on; uniform float flat_; ${DEEP}
  void main() {
    own = vec3(position.x, position.y * flat_, position.z); on = uv;
    vec4 at = modelMatrix * vec4(own, 1.); w = at.xyz;
    n = mat3(modelMatrix) * vec3(position.x, position.y / flat_, position.z);
    place(viewMatrix * at);
  }`;
const PLANET = `
  uniform sampler2D map, night, clouds, rings; uniform float ready, earth, ringed; uniform vec3 tint, light, ownLight;
  varying vec3 n, w, own; varying vec2 on; ${DEPTH}
  void main() {
    depth();
    vec3 N = normalize(n);
    float day = dot(N, light), front = max(dot(N, -normalize(w)), 0.);
    vec3 color = mix(tint * .8, texture2D(map, on).rgb, ready);
    float lit = pow(max(day + .03, 0.) / 1.03, .72) * mix(.62, 1., pow(front, .45));
    vec3 dark = vec3(0.);
    if (earth > .5) {
      float cover = texture2D(clouds, on).r;
      dark = texture2D(night, on).rgb * vec3(1.7, 1.45, 1.) * (1. - smoothstep(-.12, .08, day)) * (1. - cover * .8);
      color = mix(color, vec3(1.), cover * .85 * ready);
      color = mix(color, vec3(.48, .70, 1.), .75 * pow(1. - front, 2.6));
    }
    if (ringed > .5 && own.y * ownLight.y < 0.) {
      vec3 q = own - ownLight * (own.y / ownLight.y);
      color *= 1. - .78 * texture2D(rings, vec2((length(q.xz) - ${RINGS[0]}) / ${(RINGS[1] - RINGS[0]).toFixed(4)}, .5)).a * step(length(q.xz), ${RINGS[1]}) * step(${RINGS[0]}, length(q.xz));
    }
    gl_FragColor = vec4(color * lit * 1.08 + color * vec3(.030, .036, .060) + dark, 1.);
  }`;
const SUN = `
  uniform sampler2D map; uniform float ready; varying vec3 n, w, own; varying vec2 on; ${DEPTH}
  void main() {
    depth();
    float front = max(dot(normalize(n), -normalize(w)), 0.);
    vec3 color = mix(vec3(1., .80, .45), texture2D(map, on).rgb, ready);
    gl_FragColor = vec4(mix(color * vec3(1.05, .9, .7), vec3(1., .95, .80), .30 + .35 * front), 1.);
  }`;
const RING = `
  uniform sampler2D rings; uniform float ready; uniform vec3 ownLight, ownEye; varying vec3 n, w, own; varying vec2 on; ${DEPTH}
  void main() {
    depth();
    vec4 color = texture2D(rings, vec2((length(own.xz) - ${RINGS[0]}) / ${(RINGS[1] - RINGS[0]).toFixed(4)}, .5));
    float along = dot(own, ownLight);
    float shade = along < 0. ? smoothstep(.96, 1.02, length(own - along * ownLight)) : 1.;
    float side = ownLight.y * ownEye.y > 0. ? 1. : .42;
    gl_FragColor = vec4(min(color.rgb * vec3(1.85, 1.75, 1.55), 1.) * side * mix(.07, 1., shade), color.a * ready);
  }`;
const GLOW = {
  vertexShader: `uniform vec3 at; uniform float radius; varying vec2 p; ${DEEP} void main() { p = position.xy; vec4 v = viewMatrix * vec4(at, 1.); v.xy += p * radius; place(v); }`,
  fragmentShader: `
    uniform float edge; varying vec2 p; ${DEPTH}
    void main() {
      depth();
      float r = length(p), out_ = max(r - edge, 0.) / (1. - edge);
      gl_FragColor = vec4(mix(vec3(1., .62, .25), vec3(1., .88, .62), exp(-out_ * 7.)), (.55 * exp(-out_ * 9.) + .22 * exp(-out_ * 3.2)) * (1. - smoothstep(.6, 1., r)));
    }`,
};
/** An orbit is brighter behind its planet than before it. That shows which way it goes. */
const LINE = {
  vertexShader: `attribute float along; varying float behind; ${DEEP} void main() { behind = along; place(modelViewMatrix * vec4(position, 1.)); }`,
  fragmentShader: `uniform vec3 tint; uniform float strong; varying float behind; ${DEPTH} void main() { depth(); gl_FragColor = vec4(tint, strong * mix(.30, 1., behind * behind)); }`,
};
const SPACE = `
  uniform mat3 toStars; varying vec3 ray; ${MILK}
  void main() { gl_FragColor = vec4(vec3(.014, .018, .042) + milk(toStars * normalize(ray), .62), 1.); }`;

const add = (a, b, by = 1) => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The shortest way from one direction to another one, in degrees. */
const turnTo = (from, to) => ((((to - from + 180) % 360) + 360) % 360) - 180;
const smooth = (x) => x * x * (3 - 2 * x);

/** `bodies` are the objects with their names. `calm()` tells whether the camera jumps instead of flying. */
export function flight({ screen, bodies, catalog, calm, milkyWay, pictures }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000);
  const objects = Object.fromEntries(bodies.map((b) => [b.id, b]));
  const view = { body: "Sun", azimuth: 20, height: 28, distance: 120 };
  const look = { orbits: true, names: true };
  let system = null, places = null, fold = 0, selected = null, resting = false, frames = 0, begun = false;
  let clear = Infinity; // how far the closest body is, in its own radii
  let journey = null; // on the way to another body
  let folding = null; // on the way to another scale

  /* ---------- what is there ---------- */

  function put(object, order) { object.frustumCulled = false; object.renderOrder = order; scene.add(object); return object; }
  const space = flatMaterial({ vertexShader: RAYS, fragmentShader: SPACE }, { unproject: { value: camera.projectionMatrixInverse }, toWorld: { value: new THREE.Matrix3() }, toStars: { value: new THREE.Matrix3().set(...world(1, 0, 0), ...world(0, 1, 0), ...world(0, 0, 1)) }, milky: { value: milkyMap(milkyWay, () => ask()) } }, { transparent: false });
  put(new THREE.Mesh(everywhere(), space), 0);
  const stars = put(starPoints(catalog, 0), 1);
  for (let i = 0; i < catalog.count; i++) stars.geometry.attributes.position.array.set(world(...catalog.vectors.stars.subarray(i * 3, i * 3 + 3)), i * 3);
  stars.material.uniforms.seen.value = 0.7;
  stars.material.transparent = false; // they shine all the same, and are drawn before the planets and not over them

  const ball = new THREE.SphereGeometry(1, 128, 72);
  const none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  none.needsUpdate = true;
  const map = () => ({ value: none });
  const ringMap = map();
  const solid = (vertexShader, fragmentShader, uniforms, more) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, ...more });
  const meshes = {}, lines = {};
  for (const id of ALL) {
    const flat = { value: 1 - FACTS[id].flat };
    const uniforms = id === "Sun" ? { flat_: flat, map: map(), ready: { value: 0 } } : {
      flat_: flat, map: map(), night: map(), clouds: map(), rings: ringMap, ready: { value: 0 }, earth: { value: Number(id === "Earth") }, ringed: { value: Number(id === "Saturn") },
      tint: { value: new THREE.Vector3(...channels(COLORS[id])) }, light: { value: new THREE.Vector3() }, ownLight: { value: new THREE.Vector3() },
    };
    meshes[id] = put(new THREE.Mesh(ball, solid(BALL, id === "Sun" ? SUN : PLANET, uniforms)), 2);
    meshes[id].matrixAutoUpdate = false;
    if (id === "Sun") continue;
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", changing(new Float32Array(POINTS * 3), 3));
    shape.setAttribute("along", new THREE.BufferAttribute(Float32Array.from({ length: POINTS }, (_, i) => i / (POINTS - 1)), 1));
    lines[id] = put(new THREE.Line(shape, new THREE.ShaderMaterial({ ...LINE, uniforms: { tint: { value: new THREE.Vector3(...channels(COLORS[id])) }, strong: { value: 0.5 } }, transparent: true, depthWrite: false })), 3);
  }
  const glow = put(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ ...GLOW, uniforms: { at: { value: new THREE.Vector3() }, radius: { value: 1 }, edge: { value: 0.2 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })), 4);
  const ringShape = new THREE.RingGeometry(...RINGS, 192, 1).rotateX(-Math.PI / 2);
  const rings = put(new THREE.Mesh(ringShape, solid(BALL, RING, { flat_: { value: 1 }, rings: ringMap, ready: { value: 0 }, ownLight: meshes.Saturn.material.uniforms.ownLight, ownEye: { value: new THREE.Vector3() } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide })), 5);
  rings.matrixAutoUpdate = false;

  /** Pictures come when their body is big enough to show them, and until then it has a plain color. */
  const loading = new Set();
  function picture(file, uniform, done = () => {}) {
    if (loading.has(file)) return;
    loading.add(file);
    new THREE.TextureLoader().load(pictures + file, (texture) => {
      texture.anisotropy = 4;
      if (!file.includes("rings")) texture.wrapS = THREE.RepeatWrapping;
      uniform.value = texture;
      done();
      ask();
    }, undefined, () => console.warn("fnq: no picture", file));
  }
  function dress(id) {
    const u = meshes[id].material.uniforms;
    picture(`${id}.webp`, u.map, () => { u.ready.value = 1; });
    if (id === "Earth") { picture("Earth-night.webp", u.night); picture("Earth-clouds.webp", u.clouds); }
    if (id === "Saturn") picture("Saturn-rings.png", ringMap, () => { rings.material.uniforms.ready.value = 1; });
  }

  /* ---------- where the camera is ---------- */

  let asked = 0;
  function ask() { asked ||= requestAnimationFrame(draw); }
  const shape = () => screen.wide / screen.high || 1;
  const size = (id, at = fold) => sizeOf(id, at);
  const least = (id) => size(id) * 1.12;
  /** From how far all of the system fits into the picture. */
  const whole = (at = fold) => EDGE * stretch("Neptune", EDGE, at) / (OPEN * Math.min(1.25, shape())) * 1.28;
  function settle() {
    view.azimuth = (view.azimuth + 360) % 360;
    view.height = Math.max(-89, Math.min(89, view.height));
    view.distance = Math.max(least(view.body), Math.min(whole() * 2.5, view.distance));
  }
  /** What the camera looks at. */
  function middle() {
    if (!journey) return places[view.body];
    const from = journey.place ?? places[journey.from.body];
    return add(from, add(places[view.body], from, -1), journey.gone);
  }
  /** Out of whatever the camera would be in, on the way or when it goes around a neighbour. */
  function outside(eye) {
    for (const id of ALL) {
      const from = add(eye, places[id], -1);
      const far = long(from);
      if (far && far < least(id)) eye = add(places[id], from, least(id) / far);
    }
    return eye;
  }
  const away = () => [Math.cos(view.height * RAD) * Math.sin(view.azimuth * RAD), Math.sin(view.height * RAD), Math.cos(view.height * RAD) * Math.cos(view.azimuth * RAD)];
  /** A new way begins at the scale to which the last one was going. */
  function finish() {
    if (!folding) return;
    const { to, end, by } = folding;
    view.distance = end * by;
    folding = null;
    fold = to;
    arrange();
  }
  function go(to) {
    begun = true;
    to.azimuth = view.azimuth + turnTo(view.azimuth, to.azimuth);
    if (calm() || !places) { Object.assign(view, to); journey = null; settle(); return ask(); }
    const place = journey ? middle() : null; // the last journey was not over yet
    const from = { ...view };
    const way = path(from.distance, to.distance, long(add(place ?? places[from.body], places[to.body], -1)));
    view.body = to.body;
    journey = { from, to, place, way, gone: 0, by: 1, time: Math.min(2800, 700 + way.length * 230) };
    ask();
  }
  /** Close to a body, on the side where the sun shines, but not from straight behind the sun. */
  function closeTo(id) {
    const narrow = 1 / Math.min(1, shape());
    const distance = size(id) * (id === "Saturn" ? 8 : id === "Sun" ? 6 : id === "Moon" ? 3.5 : 4.8) * narrow;
    if (id === "Sun") return { body: id, azimuth: view.azimuth, height: Math.max(8, Math.min(30, view.height)), distance };
    const [x, , z] = system[id].at;
    const sun = Math.atan2(-x, -z) / RAD;
    const side = turnTo(sun, view.azimuth) < 0 ? -38 : 38;
    // Between the moon and the earth there is not much room.
    const room = id === "Moon" ? long(add(places.Moon, places.Earth, -1)) * 0.6 : Infinity;
    return { body: id, azimuth: sun + side, height: 14, distance: Math.min(distance, room) };
  }

  /* ---------- the picture ---------- */

  /** Puts everything where it is at this scale. */
  function arrange() {
    places = layout(system, fold);
    for (const id of ALL.slice(1)) {
      const { from, line } = system[id];
      const by = stretch(id, long(from), fold);
      const to = lines[id].geometry.attributes.position;
      for (let i = 0; i < line.length; i += 3) {
        const k = stretch(id, Math.hypot(line[i], line[i + 1], line[i + 2]), fold);
        for (let j = 0; j < 3; j++) to.array[i + j] = line[i + j] * k - from[j] * by;
      }
      to.needsUpdate = true;
    }
  }
  /** Goes on with what is under way. */
  function move(now) {
    if (folding) {
      const share = Math.min(1, (now - (folding.since ??= now)) / 1100);
      fold = folding.from + (folding.to - folding.from) * smooth(share);
      view.distance = folding.start * (folding.end / folding.start) ** smooth(share) * folding.by;
      arrange();
      if (share === 1) folding = null;
      settle();
    }
    if (journey) {
      const share = Math.min(1, (now - (journey.since ??= now)) / journey.time);
      const { from, to } = journey;
      const eased = smooth(share);
      const { gone, wide } = journey.way.at(eased);
      journey.gone = gone;
      view.distance = wide * journey.by;
      for (const key of ["azimuth", "height"]) view[key] = from[key] + (to[key] - from[key]) * eased;
      if (share === 1) { journey = null; settle(); }
    }
    if (folding || journey) ask();
  }
  const matrix = new THREE.Matrix4();
  function draw(now) {
    asked = 0;
    if (resting || !system || !screen.wide || !screen.high) return;
    if (!begun) { begun = true; view.distance = whole(); settle(); }
    move(now);
    frames++;
    const eye = outside(add(middle(), away(), view.distance));
    const rel = Object.fromEntries(ALL.map((id) => [id, add(places[id], eye, -1)]));
    camera.aspect = shape();
    camera.updateProjectionMatrix();
    camera.lookAt(...away().map((v) => -v));
    camera.updateMatrixWorld();
    space.uniforms.toWorld.value.setFromMatrix4(camera.matrixWorld);
    stars.material.uniforms.scale.value = screen.renderer.getPixelRatio() * 0.8;
    clear = Math.min(...ALL.map((id) => long(rel[id]) / size(id)));
    const pixels = (length, far) => length / far * screen.high / 2 / OPEN;

    const seen = {};
    for (const id of ALL) {
      const { north, prime, at } = system[id];
      const far = long(rel[id]), r = size(id);
      const reach = far > r ? pixels(r, Math.sqrt(far * far - r * r)) : screen.high;
      seen[id] = { far, reach };
      if (reach > 1.5) dress(id);
      const east = cross(prime, north);
      const basis = [prime, north, east];
      matrix.set(...[0, 1, 2].flatMap((k) => [...basis.map((v) => v[k] * r), rel[id][k]]), 0, 0, 0, 1);
      meshes[id].matrix.copy(matrix);
      meshes[id].matrixWorldNeedsUpdate = true;
      if (id === "Sun") continue;
      const light = at.map((v) => -v / long(at));
      const u = meshes[id].material.uniforms;
      u.light.value.set(...light);
      u.ownLight.value.set(...basis.map((v) => dot(v, light)));
      if (id === "Saturn") {
        rings.matrix.copy(matrix);
        rings.matrixWorldNeedsUpdate = true;
        rings.material.uniforms.ownEye.value.set(...basis.map((v) => -dot(v, rel[id])));
      }
      lines[id].position.set(...rel[id]);
      lines[id].visible = look.orbits;
      lines[id].material.uniforms.strong.value = selected?.id === id ? 0.95 : id === "Moon" ? 0.35 : 0.5;
    }
    const wide = Math.max(size("Sun") * 5, 34 / pixels(1, seen.Sun.far));
    glow.material.uniforms.at.value.set(...rel.Sun);
    glow.material.uniforms.radius.value = wide;
    glow.material.uniforms.edge.value = size("Sun") / wide;
    screen.renderer.render(scene, camera);
    write(rel, seen);
  }

  const ahead = new THREE.Vector3();
  function write(rel, seen) {
    screen.clear();
    const { pen, wide, high } = screen;
    const chosen = (id) => selected?.id === id;
    const spots = {};
    for (const id of ALL) {
      ahead.set(...rel[id]).applyMatrix4(camera.matrixWorldInverse);
      if (ahead.z >= 0) continue;
      const scale = high / 2 / OPEN / -ahead.z;
      spots[id] = { x: wide / 2 + ahead.x * scale, y: high / 2 - ahead.y * scale };
    }
    const shown = ALL.filter((id) => {
      const p = spots[id];
      if (!p || p.x < -60 || p.x > wide + 60 || p.y < -40 || p.y > high + 40) return false;
      // The moon is one with the earth from afar.
      if (id === "Moon" && !chosen(id) && spots.Earth && Math.hypot(p.x - spots.Earth.x, p.y - spots.Earth.y) < Math.max(12, seen.Earth.reach)) return false;
      const { far } = seen[id];
      return !ALL.some((other) => seen[other].far < far && long(add(rel[id].map((v) => v / far), rel[other], -1 / seen[other].far)) < size(other) / seen[other].far);
    });
    for (const id of shown) {
      const reach = Math.max(seen[id].reach, DOTS[id]);
      if (seen[id].reach < DOTS[id]) {
        pen.beginPath();
        pen.arc(spots[id].x, spots[id].y, reach, 0, 7);
        pen.fillStyle = COLORS[id];
        pen.fill();
      }
      screen.spot({ object: objects[id], ...spots[id], reach });
    }
    // What is chosen gets its name first.
    for (const id of shown.toSorted((a, b) => chosen(b) - chosen(a))) {
      if (!look.names && !chosen(id)) continue;
      const reach = Math.max(seen[id].reach, DOTS[id]) * (id === "Saturn" ? 2.1 : 1);
      screen.nameNear(objects[id].name, spots[id], Math.min(reach, high / 2) + (chosen(id) ? 14 : 7), { color: COLORS[id], weight: 500 }, chosen(id));
    }
    if (selected && seen[selected.id].reach < 30) screen.ring(selected.id);
  }

  return {
    get frames() { return frames; },
    get view() { return { ...view, fold, clear, busy: Boolean(journey || folding) }; },
    /** Takes a new system from `systemAt`. `pace` tells how many seconds go by in one of ours. */
    set(next, pace = 1) {
      for (const id of ALL.slice(1)) next[id].line = orbit(id, next[id], POINTS);
      for (const id of ALL) {
        const { day } = FACTS[id];
        if (system && day && Math.abs(pace) / (day * 3600) > HALF_TURN) Object.assign(next[id], { north: system[id].north, prime: system[id].prime });
      }
      system = next;
      arrange();
      ask();
    },
    /** What is shown: `orbits` and `names`. */
    show(next) { Object.assign(look, next); ask(); },
    select(object) { selected = object && objects[object.id] ? object : null; ask(); },
    /** Flies to a body. */
    fly(object) { finish(); go(closeTo(object.id)); },
    /** Shows all of the system. */
    whole() { finish(); go({ body: "Sun", azimuth: view.azimuth, height: 28, distance: whole() }); },
    /** Stands close to a body at once. */
    stand(id) { finish(); begun = true; journey = null; Object.assign(view, closeTo(id)); settle(); ask(); },
    /** Sizes and distances as they are, or compressed. */
    scale(real) {
      const to = Number(real);
      if (journey) { Object.assign(view, journey.to); journey = null; }
      const close = view.distance < size(view.body) * 60;
      const start = view.distance;
      const end = start * (close ? size(view.body, to) / size(view.body) : whole(to) / whole());
      if (calm()) { fold = to; view.distance = end; arrange(); settle(); } else folding = { from: fold, to, start, end, by: 1 };
      ask();
    },
    /** Goes around the body with the pointer, by pixels. */
    turn(x, y) {
      view.azimuth -= x * 0.3;
      view.height += y * 0.3;
      settle();
      if (journey) for (const key of ["azimuth", "height"]) journey.from[key] = journey.to[key] = view[key];
      ask();
    },
    /** More than 1 comes closer. */
    zoom(by) {
      const under = journey ?? folding;
      if (under) under.by /= by;
      else { const r = size(view.body); view.distance = r + (view.distance - r) / by; settle(); }
      ask();
    },
    rest(yes) { resting = yes; if (!yes) ask(); },
    resize: ask,
    at: screen.at,
    /** Where a body is in the picture. */
    find: screen.find,
  };
}
