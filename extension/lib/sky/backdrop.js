/** Stars and the Milky Way, as the sky and the flight draw them. */
import * as THREE from "../three/three.module.js";

/** Below the horizon everything is faint. In the flight there is no horizon, and `ground` is 0. */
export const FAINT = "uniform float ground; float faint(float y) { return mix(1., mix(.28, 1., smoothstep(-.004, .004, y)), ground); }";
const POINTS = {
  vertexShader: `
    attribute float size; attribute vec3 color; uniform float scale, seen; varying vec4 tint; ${FAINT}
    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      float wide = size * scale;
      gl_PointSize = max(wide, 2.) * 2.4;
      tint = vec4(color, seen * faint(position.y) * min(1., wide * wide / 3.4));
    }`,
  fragmentShader: `
    varying vec4 tint;
    void main() {
      float r = length(gl_PointCoord - .5) * 2.4;
      float shine = 1. - smoothstep(.32, .62, r) + .22 * exp(-r * r * 5.);
      gl_FragColor = vec4(mix(tint.rgb, vec3(1.), .35 * (1. - smoothstep(0., .4, r))), tint.a * min(shine, 1.));
    }`,
};
/** `milk(s)` is the light of the Milky Way in a direction of the year 2000. The outlines are smooth, clouds of stars make it look like itself. */
export const MILK = `
  uniform sampler2D milky;
  float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float cloud(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  vec3 milk(vec3 s, float glow) {
    float light = texture2D(milky, vec2(atan(s.y, s.x) / 6.283185307179586, .5 + asin(clamp(s.z, -1., 1.)) / 3.141592653589793)).r;
    if (light * glow <= .003) return vec3(0.);
    float clouds = cloud(s * 9. + 4.) * .5 + cloud(s * 21.) * .3 + cloud(s * 47.) * .2;
    return mix(vec3(.46, .56, .88), vec3(.86, .78, .80), light) * light * (.1 + 1.05 * clouds * clouds * 1.6) * .72 * glow;
  }`;
/** For a triangle that covers the picture: `ray` is the direction in which every pixel looks. */
export const RAYS = `
  uniform mat4 unproject; uniform mat3 toWorld; varying vec3 ray;
  void main() { vec4 p = unproject * vec4(position.xy, 1., 1.); ray = toWorld * (p.xyz / p.w); gl_Position = vec4(position.xy, 1., 1.); }`;
export const everywhere = () => new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

/** The map of the Milky Way. `ready` runs when it has come. */
export function milkyMap(address, ready) {
  const map = new THREE.TextureLoader().load(address, ready);
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return map;
}

export const flatMaterial = (shaders, uniforms, more) => new THREE.ShaderMaterial({ ...shaders, uniforms, transparent: true, depthTest: false, depthWrite: false, ...more });
export function changing(array, size) { const a = new THREE.BufferAttribute(array, size); a.setUsage(THREE.DynamicDrawUsage); return a; }

export function points(colors, sizes, ground = 1) {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", changing(new Float32Array(sizes.length * 3), 3));
  shape.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  shape.setAttribute("size", changing(sizes, 1));
  return new THREE.Points(shape, flatMaterial(POINTS, { scale: { value: 1 }, seen: { value: 1 }, ground: { value: ground } }, { blending: THREE.AdditiveBlending }));
}
/** Color of a star from its B−V: blue ones are hot, red ones are cool. */
function starColor(bv, to) {
  const stops = [[-0.3, 0.66, 0.77, 1], [0, 0.82, 0.88, 1], [0.4, 1, 0.98, 0.95], [0.8, 1, 0.92, 0.78], [1.4, 1, 0.8, 0.58], [2, 1, 0.66, 0.42]];
  const v = Math.max(-0.3, Math.min(2, bv));
  const i = Math.max(1, stops.findIndex((s) => v <= s[0]));
  const share = (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
  for (let k = 0; k < 3; k++) to[k] = stops[i - 1][k + 1] + (stops[i][k + 1] - stops[i - 1][k + 1]) * share;
}
/** How wide a star is drawn, in pixels. */
export const width = (magnitude) => 1.35 + 6.2 * Math.pow(Math.max(0, 6.2 - magnitude) / 7.6, 1.7);
/** All stars of the catalog. Where they stand is for the picture to say. */
export function starPoints(catalog, ground) {
  const colors = new Float32Array(catalog.count * 3);
  for (let i = 0; i < catalog.count; i++) starColor(catalog.colors[i], colors.subarray(i * 3, i * 3 + 3));
  return points(colors, Float32Array.from(catalog.magnitudes, width), ground);
}
