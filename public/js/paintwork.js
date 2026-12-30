// Draws the looks on a car: patterns and stickers are mixed into the car's own material,
// so they fit every body and home-built car without extra models.
import * as THREE from 'three';
import { lookOf } from './looks.js';

const decals = new Map();
function decal(look) {
  if (decals.has(look.id)) return decals.get(look.id);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d'), main = look.colors?.[0];
  g.translate(128, 128);
  g.fillStyle = look.art === 'cup' ? '#1a1636' : '#ffffff';
  g.beginPath(); g.arc(0, 0, 120, 0, Math.PI * 2); g.fill();
  g.lineWidth = 10; g.strokeStyle = look.art === 'cup' ? main : '#14102e'; g.beginPath(); g.arc(0, 0, 113, 0, Math.PI * 2); g.stroke();
  g.fillStyle = main || '#14102e';
  if (look.art === 'star') {
    g.beginPath();
    for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 38 : 92; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    g.closePath(); g.fill(); g.lineWidth = 8; g.strokeStyle = '#14102e'; g.stroke();
  } else if (look.art === 'cup') {
    g.beginPath(); g.moveTo(-48, -70); g.lineTo(48, -70); g.quadraticCurveTo(46, 14, 10, 24); g.lineTo(10, 48); g.lineTo(38, 48); g.lineTo(38, 68); g.lineTo(-38, 68); g.lineTo(-38, 48); g.lineTo(-10, 48); g.lineTo(-10, 24); g.quadraticCurveTo(-46, 14, -48, -70); g.fill();
    g.lineWidth = 11; g.strokeStyle = main;
    for (const x of [-1, 1]) { g.beginPath(); g.ellipse(x * 50, -36, 26, 26, 0, x > 0 ? -1.6 : 1.5, x > 0 ? 1.6 : 4.8); g.stroke(); }
  } else {
    g.font = `900 ${look.art.length > 1 ? 138 : 176}px Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(look.art, 0, 10);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData = { shared: true };
  decals.set(look.id, t);
  return t;
}

const COMMON = `
varying vec3 vCarP; varying vec3 vCarN;`;
const PATTERN = `
uniform int uPaint, uStripe; uniform vec3 uPaintC[3], uStripeC[3], uRim; uniform vec4 uBox; uniform float uDecal; uniform sampler2D uDecalMap; uniform vec2 uSide;
float carHash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.85); }
float carNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(carHash(i), carHash(i + vec2(1, 0)), f.x), mix(carHash(i + vec2(0, 1)), carHash(i + vec2(1, 1)), f.x), f.y); }
vec3 carLook(vec3 base, float part){
  vec3 c = base, P = vCarP, N = normalize(vCarN);
  bool top = N.y > .35, side = abs(N.x) > .55, paint = part < 1.;
  if (paint && uPaint > 0) {
    float z = clamp((P.z - uBox.x) / (uBox.y - uBox.x), 0., 1.);
    if (uPaint == 1) c = z < .5 ? mix(uPaintC[2], uPaintC[1], z * 2.) : mix(uPaintC[1], uPaintC[0], z * 2. - 1.);
    else if (uPaint == 2) c = P.x > 0. ? uPaintC[0] : uPaintC[1];
    else if (uPaint == 3) { vec2 w = (side ? P.zy : P.xz) * 9.; c = mix(uPaintC[0], uPaintC[1], step(.5, fract((floor(w.x) + floor(w.y)) * .5)) * (.6 + .4 * fract(w.x))); }
    else if (uPaint == 4) { vec2 w = (side ? P.zy : P.zx) * 2.2; float n = carNoise(w + 7.), m = carNoise(w * 1.3 + 31.); c = n > .62 ? uPaintC[1] : m > .66 ? uPaintC[2] : uPaintC[0]; }
    else if (uPaint == 5) { vec2 w = floor((side ? P.zy : P.zx) * 3.4 + 50.); float k = mod(w.x + w.y, 2.); c = mix(uPaintC[0], uPaintC[1], k * step(z, .62)); }
    else { c = mix(uPaintC[1], uPaintC[0], smoothstep(.0, .7, z)); vec2 w = (side ? P.zy : P.zx) * 7.; vec2 i = floor(w); float r = carHash(i);
      c = mix(c, uPaintC[2], step(.8, r) * smoothstep(.2, .1, length(fract(w) - .5))); }
  }
  if (paint && uStripe > 0) {
    float x = abs(P.x), y = P.y, m = 0.; vec3 s = uStripeC[0];
    if (uStripe == 1) m = float(top && x < .24);
    else if (uStripe == 2) m = float(top && abs(x - .25) < .12);
    else if (uStripe == 3) m = float(side && abs(y - uSide.y) < .06);
    else if (uStripe == 4) m = float(top && ((P.x < -.2 && P.x > -.5) || (P.x < -.57 && P.x > -.63)));
    else if (uStripe == 5) { m = float(top && x < .36); vec2 w = floor(vec2(P.x + 9., P.z + 9.) / .18); s = mod(w.x + w.y, 2.) < 1. ? uStripeC[0] : uStripeC[1]; }
    else if (uStripe == 6) m = float(side && abs(y - uSide.y - (abs(fract(P.z * 1.4) - .5) - .25) * .5) < .055);
    else { m = float(top && x < .33); s = P.x > .11 ? uStripeC[0] : P.x > -.11 ? uStripeC[1] : uStripeC[2]; }
    c = mix(c, s, m);
  }
  if (uDecal > .5 && part < 2.) { // on both doors, and on the roof for the driver behind
    vec2 u = vec2(-9.);
    if (side) u = vec2((uSide.x - P.z) * sign(N.x), P.y - uSide.y) / .62 + .5;
    else if (N.y > .75 && P.y > uBox.w - .22) u = vec2(-P.x, P.z - uBox.z) / .95 + .5;
    if (u.x > 0. && u.x < 1. && u.y > 0. && u.y < 1.) { vec4 t = texture2D(uDecalMap, u); c = mix(c, t.rgb, t.a); }
  }
  return c;
}`;

const NONE = [];
export const wornLooks = (ids = NONE) => Object.fromEntries(ids.map(lookOf).filter(Boolean).map((l) => [l.slot, l]));
const colors = (look) => Array.from({ length: 3 }, (_, i) => new THREE.Color(look?.colors?.[i] || look?.colors?.[0] || '#fff'));

// Adds the patterns to a car's material. body tells where its doors and roof are.
export function dress(mat, worn, body) {
  const { paint, stripe, sticker, rims } = worn;
  if (!paint && !stripe && !sticker && !rims?.colors[1]) return;
  const uniforms = {
    uPaint: { value: paint?.art || 0 }, uPaintC: { value: colors(paint) }, uStripe: { value: stripe?.art || 0 }, uStripeC: { value: colors(stripe) },
    uRim: { value: new THREE.Color(rims?.colors[1] || '#000') }, uDecal: { value: sticker ? 1 : 0 }, uDecalMap: { value: sticker ? decal(sticker) : null },
    uBox: { value: new THREE.Vector4(body.tail, body.nose, body.roof.z, body.roof.y) }, uSide: { value: new THREE.Vector2(body.door.z, body.door.y) },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', () => '#include <common>' + COMMON).replace('#include <begin_vertex>', () => '#include <begin_vertex>\nvCarP = position; vCarN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', () => '#include <common>' + COMMON + PATTERN)
      .replace('#include <map_fragment>', () => '#include <map_fragment>\nfloat carPart = vMapUv.x * 8.; diffuseColor.rgb = carLook(diffuseColor.rgb, carPart);')
      .replace('#include <emissivemap_fragment>', () => '#include <emissivemap_fragment>\nif (carPart > 7.) totalEmissiveRadiance += uRim * 1.6;');
  };
  mat.customProgramCacheKey = () => 'car-look';
}
