// Turns a track's control points into a sampled centre line that the race
// logic and the world builder both use. No DOM here, so it also runs in Node.
import * as THREE from 'three';

export const STEP = 2; // meters between samples

export function buildTrack(def) {
  const pts = def.points.map(([x, z, y]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const length = curve.getLength();
  const n = Math.round(length / STEP);
  const step = length / n;
  const up = new THREE.Vector3(0, 1, 0);
  const samples = [];
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const pos = curve.getPointAt(u);
    const tan = curve.getTangentAt(u);
    const flat = new THREE.Vector3(tan.x, 0, tan.z).normalize();
    const right = new THREE.Vector3().crossVectors(flat, up).normalize();
    const heading = Math.atan2(flat.x, flat.z);
    samples.push({ pos, tan, right, heading, kappa: 0, grade: tan.y });
  }
  // Signed curvature: positive when the road bends toward +right.
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 3 + n) % n];
    const b = samples[(i + 3) % n];
    let dh = b.heading - a.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    // heading = atan2(x, z); turning toward right (x = flat x up cross) lowers heading.
    samples[i].kappa = -dh / (6 * step);
  }
  const halfWidth = def.width / 2;
  return { def, curve, length, n, step, samples, halfWidth };
}

export function wrapS(track, s) {
  const L = track.length;
  return ((s % L) + L) % L;
}

// Interpolated frame at distance s along the track.
const _p = new THREE.Vector3();
export function frameAt(track, s, out = {}) {
  const f = wrapS(track, s) / track.step;
  const i = Math.floor(f);
  const t = f - i;
  const a = track.samples[i % track.n];
  const b = track.samples[(i + 1) % track.n];
  out.pos = (out.pos || new THREE.Vector3()).lerpVectors(a.pos, b.pos, t);
  out.right = (out.right || new THREE.Vector3()).lerpVectors(a.right, b.right, t).normalize();
  out.tan = (out.tan || new THREE.Vector3()).lerpVectors(a.tan, b.tan, t).normalize();
  let dh = b.heading - a.heading;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  out.heading = a.heading + dh * t;
  out.kappa = a.kappa + (b.kappa - a.kappa) * t;
  out.grade = a.grade + (b.grade - a.grade) * t;
  return out;
}

// World position of a point at distance s and lateral offset x (meters, + right).
export function pointAt(track, s, x, out = new THREE.Vector3()) {
  const fr = frameAt(track, s, _frame);
  return out.copy(fr.pos).addScaledVector(fr.right, x);
}
const _frame = {};

// The largest curvature ahead within a window, used by the AI to brake.
export function maxKappaAhead(track, s, from, to) {
  let m = 0;
  for (let d = from; d <= to; d += 8) {
    const k = Math.abs(frameAt(track, s + d, _frame).kappa);
    if (k > m) m = k;
  }
  return m;
}
