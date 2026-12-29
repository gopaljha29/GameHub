// Draws the animated GIF profile pictures in public/avatars. Run: npm run avatars
import fs from 'node:fs';
import path from 'node:path';

const S = 96, SS = 3, W = S * SS, FRAMES = 16, DELAY = 7; // DELAY in 1/100 s
const OUT = path.join(import.meta.dirname, '..', 'public', 'avatars');
const TAU = Math.PI * 2;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// ---------- a tiny painter: everything becomes a filled polygon ----------
let buf, M;
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
function at(x, y, rot, sx, sy, fn) {
  const old = M, c = Math.cos(rot), s = Math.sin(rot);
  M = mul(M, [c * sx, s * sx, -s * sy, c * sy, x, y]);
  fn();
  M = old;
}
function poly(pts, color) {
  const c = rgb(color);
  const p = pts.map(([x, y]) => [(M[0] * x + M[2] * y + M[4]) * SS, (M[1] * x + M[3] * y + M[5]) * SS]);
  const ys = p.map((q) => q[1]);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(W - 1, Math.max(...ys)); y++) {
    const xs = [];
    for (let i = 0; i < p.length; i++) {
      const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
      if ((y1 <= y + 0.5) !== (y2 <= y + 0.5)) xs.push(x1 + ((y + 0.5 - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.round(xs[k])); x < Math.min(W, Math.round(xs[k + 1])); x++) buf.set(c, (y * W + x) * 3);
  }
}
const ell = (x, y, rx, ry, color, rot = 0) => {
  const c = Math.cos(rot), s = Math.sin(rot);
  poly(Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * TAU, u = Math.cos(a) * rx, v = Math.sin(a) * ry;
    return [x + u * c - v * s, y + u * s + v * c];
  }), color);
};
const box = (x, y, w, h, color) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color);
function line(pts, w, color) {
  pts.forEach(([x, y], i) => {
    ell(x, y, w / 2, w / 2, color);
    if (!i) return;
    const [a, b] = pts[i - 1], l = Math.hypot(x - a, y - b) || 1, nx = (-(y - b) / l) * w / 2, ny = ((x - a) / l) * w / 2;
    poly([[a + nx, b + ny], [x + nx, y + ny], [x - nx, y - ny], [a - nx, b - ny]], color);
  });
}
const arc = (x, y, r, a0, a1, w, color) => line(Array.from({ length: 13 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / 12; return [x + Math.cos(a) * r, y + Math.sin(a) * r];
}), w, color);
const eye = (x, y, r, px = 0, py = 0) => { ell(x, y, r, r, '#ffffff'); ell(x + px, y + py, r * 0.5, r * 0.5, '#15122b'); };
const INK = '#15122b';

// ---------- the cast. t runs 0..1 over the loop ----------
const wave = (t, n = 1, p = 0) => Math.sin((t * n + p) * TAU);
const CAST = [
  ['disco-chicken', 'Disco Chicken', (t, f) => {
    box(0, 0, 96, 96, ['#7c3aed', '#2563eb', '#db2777', '#ea580c'][Math.floor(f / 4)]);
    for (let i = 0; i < 6; i++) { const a = (i / 6 + t / 6) * TAU; poly([[48, 48], [48 + Math.cos(a) * 90, 48 + Math.sin(a) * 90], [48 + Math.cos(a + 0.4) * 90, 48 + Math.sin(a + 0.4) * 90]], ['#f472b6', '#60a5fa', '#fde047', '#f9a8d4'][Math.floor(f / 4)]); }
    at(48 + wave(t, 2) * 9, 56 + wave(t, 4) * 3, wave(t, 2) * 0.22, 1, 1, () => {
      ell(0, 34, 32, 28, '#f8f4e8');
      ell(-8, -34, 6, 8, '#e11d48'); ell(1, -38, 7, 9, '#e11d48'); ell(10, -33, 6, 8, '#e11d48');
      ell(0, -4, 24, 28, '#fffdf5');
      poly([[-8, 0], [8, 0], [0, 13]], '#f59e0b'); ell(0, 16, 4, 7, '#e11d48');
      box(-22, -16, 20, 11, INK); box(2, -16, 20, 11, INK); box(-4, -15, 8, 3, INK);
      line([[-18, -13], [-13, -8]], 2, '#67e8f9'); line([[6, -13], [11, -8]], 2, '#67e8f9');
    });
  }],
  ['cool-cat', 'Cool Cat', (t) => {
    box(0, 0, 96, 96, '#0e7490'); ell(48, 100, 58, 44, '#155e75');
    const drop = Math.min(1, t * 2.2), nod = t > 0.5 ? Math.sin((t - 0.5) * 4 * TAU) * 2 : 0;
    at(48, 54 + nod, 0, 1, 1, () => {
      poly([[-32, -8], [-28, -40], [-6, -22]], '#f59e0b'); poly([[32, -8], [28, -40], [6, -22]], '#f59e0b');
      poly([[-26, -14], [-25, -31], [-13, -21]], '#fda4af'); poly([[26, -14], [25, -31], [13, -21]], '#fda4af');
      ell(0, 4, 34, 30, '#fbbf24');
      for (const x of [-9, 0, 9]) line([[x, -25], [x, -16]], 3.5, '#d97706');
      ell(-12, -2, 6, 7, INK); ell(12, -2, 6, 7, INK);
      ell(-7, 15, 9, 7, '#fff7e0'); ell(7, 15, 9, 7, '#fff7e0'); poly([[-4, 8], [4, 8], [0, 12]], '#e11d48');
      for (const s of [-1, 1]) { line([[s * 16, 14], [s * 38, 10]], 1.4, '#ffffff'); line([[s * 16, 17], [s * 38, 20]], 1.4, '#ffffff'); }
      const y = -70 + drop * 60;
      box(-27, y, 24, 14, INK); box(3, y, 24, 14, INK); box(-32, y, 64, 4, INK);
      if (drop === 1) { line([[-22, y + 5], [-16, y + 11]], 2.5, '#a5f3fc'); line([[8, y + 5], [14, y + 11]], 2.5, '#a5f3fc'); }
    });
  }],
  ['dizzy-frog', 'Dizzy Frog', (t) => {
    box(0, 0, 96, 96, '#fde68a');
    at(48, 58, wave(t) * 0.1, 1, 1, () => {
      ell(0, 12, 38, 28, '#22c55e'); ell(0, 24, 28, 15, '#bbf7d0');
      for (const s of [-1, 1]) {
        ell(s * 19, -18, 17, 17, '#22c55e'); ell(s * 19, -18, 13, 13, '#ffffff');
        line(Array.from({ length: 26 }, (_, i) => { const a = i * 0.5 + s * t * TAU, r = i * 0.45; return [s * 19 + Math.cos(a) * r, -18 + Math.sin(a) * r]; }), 2.4, INK);
      }
      line(Array.from({ length: 13 }, (_, i) => [-20 + i * 3.4, 12 + Math.sin(i * 1.1 + t * TAU) * 3]), 3.5, '#14532d');
      ell(9, 21 + wave(t) * 1.5, 6, 9, '#fb7185');
    });
    for (let i = 0; i < 3; i++) { const a = (t + i / 3) * TAU; at(48 + Math.cos(a) * 34, 14 + Math.sin(a) * 6, a, 1, 1, () => poly(Array.from({ length: 10 }, (_, k) => { const r = k % 2 ? 3 : 7, b = (k / 10) * TAU; return [Math.cos(b) * r, Math.sin(b) * r]; }), '#f97316')); }
  }],
  ['panic-toast', 'Panic Toast', (t) => {
    box(0, 0, 96, 96, '#f9a8d4');
    const up = t < 0.75 ? Math.sin((t / 0.75) * Math.PI) : 0;
    at(48, 62 - up * 34, up * wave(t, 3) * 0.16, 1, 1, () => {
      ell(-12, -18, 13, 11, '#92400e'); ell(12, -18, 13, 11, '#92400e'); box(-22, -18, 44, 42, '#92400e');
      ell(-11, -16, 10, 8, '#fcd9a0'); ell(11, -16, 10, 8, '#fcd9a0'); box(-18, -16, 36, 37, '#fcd9a0');
      const w = up * 2; eye(-9, -7, 6 + w); eye(9, -7, 6 + w); ell(0, 9, 4 + up * 3, 2 + up * 7, '#7f1d1d');
      if (up > 0.3) { line([[-21, 2], [-32, -10 + wave(t, 5) * 6]], 3, INK); line([[21, 2], [32, -10 - wave(t, 5) * 6]], 3, INK); }
    });
    const shake = up === 0 ? wave(t, 8) * 1.2 : 0;
    at(48 + shake, 0, 0, 1, 1, () => {
      box(-36, 62, 72, 28, '#94a3b8'); ell(-36, 76, 6, 14, '#94a3b8'); ell(36, 76, 6, 14, '#94a3b8');
      box(-30, 62, 60, 5, '#475569'); box(-28, 88, 12, 5, INK); box(16, 88, 12, 5, INK); ell(26, 78, 4, 4, '#ef4444'); box(-32, 71, 40, 3, '#e2e8f0');
    });
  }],
  ['boogie-cactus', 'Boogie Cactus', (t) => {
    box(0, 0, 96, 96, '#fdba74'); ell(76, 20, 12, 12, '#fef08a'); box(0, 78, 96, 18, '#d97706');
    const b = wave(t, 2);
    at(48, 78, b * 0.14, 1, 1, () => {
      line([[-10, -30], [-28, -28], [-29, -46 - b * 9]], 12, '#16a34a'); line([[10, -24], [28, -22], [29, -40 + b * 9]], 12, '#16a34a');
      line([[0, -4], [0, -50]], 30, '#22c55e');
      for (const x of [-8, 0, 8]) line([[x, -58], [x, -8]], 1.4, '#15803d');
      eye(-7, -44, 6, b * 2, 0); eye(7, -44, 6, b * 2, 0);
      line([[-13, -53], [-3, -50]], 3, INK); line([[13, -53], [3, -50]], 3, INK);
      line([[-12, -32], [-6, -35], [0, -33], [6, -35], [12, -32]], 4, INK);
      ell(0, -68, 6, 5, '#ec4899'); ell(-5, -65, 4, 4, '#f472b6'); ell(5, -65, 4, 4, '#f472b6');
    });
    poly([[28, 70], [68, 70], [63, 94], [33, 94]], '#b91c1c'); box(26, 68, 44, 7, '#ef4444');
  }],
  ['screaming-cone', 'Screaming Cone', (t, f) => {
    box(0, 0, 96, 96, '#475569'); box(0, 74, 96, 22, '#334155');
    for (let i = -1; i < 3; i++) box(i * 40 + 40 * t, 88, 22, 4, '#facc15');
    const y = 0.5 - 0.5 * Math.cos(t * TAU), sh = y > 0.5 ? (f % 2 ? 2 : -2) : 0;
    at(48 + sh, 80, 0, 1 - y * 0.06, 1 + y * 0.1, () => {
      box(-34, -6, 68, 11, '#c2410c'); poly([[-26, -6], [26, -6], [7, -68], [-7, -68]], '#f97316');
      poly([[-22, -18], [22, -18], [18, -31], [-18, -31]], '#ffffff'); poly([[-12, -51], [12, -51], [9.5, -59], [-9.5, -59]], '#ffffff');
      eye(-8, -42, 6, 0, -y * 2); eye(8, -42, 6, 0, -y * 2);
      ell(0, -21, 6 + y * 4, 2 + y * 11, '#450a0a'); if (y > 0.4) ell(0, -15 + y * 2, 5, 4, '#fb7185');
    });
    if (y > 0.5) for (const s of [-1, 1]) for (const a of [-0.5, 0, 0.5]) line([[48 + s * 30 * Math.cos(a), 44 + 30 * Math.sin(a)], [48 + s * 41 * Math.cos(a), 44 + 41 * Math.sin(a)]], 3, '#fde047');
  }],
  ['windy-dog', 'Windy Dog', (t) => {
    box(0, 0, 96, 96, '#38bdf8');
    for (let i = 0; i < 4; i++) { const x = 130 - ((t + i * 0.27) % 1) * 170; line([[x, 12 + i * 22], [x + 24, 12 + i * 22]], 2.5, '#e0f2fe'); }
    box(74, 0, 22, 96, '#e11d48'); box(70, 0, 6, 96, '#881337');
    at(54, 52, wave(t, 2) * 0.04, 1, 1, () => {
      const flap = (n, p, x, y, len, amp) => Array.from({ length: 7 }, (_, i) => [x + (i / 6) * len, y + Math.sin(i * 1.0 - t * TAU * n + p) * amp * (i / 6)]);
      line(flap(3, 1, 4, -22, 40, 9), 13, '#78350f');
      ell(8, 2, 30, 28, '#d6a266'); ell(-18, 10, 21, 15, '#f5deb3'); ell(-36, 3, 7, 6, INK);
      ell(-6, -10, 9, 10, '#ffffff'); ell(-9, -10, 4.5, 4.5, INK); line([[-15, -24], [-1, -23]], 3.5, '#78350f');
      line([[-30, 18], [-16, 22], [-3, 17]], 3, '#78350f');
      line(flap(3, 0, -10, 22, 42, 8), 10, '#fb7185');
      line(flap(3, 2.4, 12, -18, 36, 9), 14, '#92400e');
    });
  }],
  ['nervous-egg', 'Nervous Egg', (t, f) => {
    box(0, 0, 96, 96, '#c4b5fd'); ell(48, 88, 34, 6, '#a78bfa');
    at(48 + (f % 2 ? 1.6 : -1.6), 88, wave(t, 2) * 0.04, 1, 1, () => {
      poly(Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * TAU, s = Math.sin(a); return [Math.cos(a) * (29 - (s < 0 ? -s * 5 : 0)), -36 + s * (s < 0 ? 44 : 36)]; }), '#fff7ed');
      const look = t < 0.5 ? -3 : 3;
      eye(-11, -40, 9, look, 0); eye(11, -40, 9, look, 0);
      line([[-20, -52], [-8, -57]], 3, INK); line([[20, -52], [8, -57]], 3, INK);
      line(Array.from({ length: 9 }, (_, i) => [-12 + i * 3, -18 + (i % 2 ? 3 : -2)]), 2.6, INK);
      ell(-20, -26, 5, 3, '#fda4af'); ell(20, -26, 5, 3, '#fda4af');
      line([[4, -79], [9, -70], [3, -65], [9, -59]], 2, '#a16207');
    });
    for (const [x, p] of [[16, 0], [82, 0.5]]) { const q = (t + p) % 1, y = 24 + q * 46; ell(x, y, 4, 5, '#0ea5e9'); poly([[x - 3.6, y - 2], [x + 3.6, y - 2], [x, y - 11]], '#0ea5e9'); }
  }],
  ['puffer-fish', 'Puffy Pete', (t) => {
    box(0, 0, 96, 96, '#0284c7'); poly([[0, 84], [30, 78], [62, 86], [96, 80], [96, 96], [0, 96]], '#fcd34d');
    for (let i = 0; i < 4; i++) { const q = (t + i / 4) % 1; ell(12 + i * 24 + wave(q) * 3, 96 - q * 106, 3 + (i % 2), 3 + (i % 2), '#7dd3fc'); }
    const p = Math.pow(0.5 - 0.5 * Math.cos(t * TAU), 1.5), r = 18 + p * 15;
    at(48, 48 + wave(t) * 2, 0, 1, 1, () => {
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; poly([[Math.cos(a - 0.1) * r, Math.sin(a - 0.1) * r], [Math.cos(a) * (r + 2 + p * 9), Math.sin(a) * (r + 2 + p * 9)], [Math.cos(a + 0.1) * r, Math.sin(a + 0.1) * r]], '#b45309'); }
      const fin = wave(t, 4) * 5; poly([[r - 3, 0], [r + 13, -9 + fin], [r + 13, 9 + fin]], '#f59e0b');
      ell(0, 0, r, r, '#fbbf24'); ell(0, r * 0.4, r * 0.8, r * 0.55, '#fffbeb');
      const e = 5 + p * 4; eye(-r * 0.42, -r * 0.25, e); eye(r * 0.42, -r * 0.25, e);
      ell(0, r * 0.3, 4 + p * 1.5, 3 + p * 3, '#9f1239');
      if (p > 0.5) { ell(-r * 0.68, r * 0.22, 4, 3, '#fb7185'); ell(r * 0.68, r * 0.22, 4, 3, '#fb7185'); }
    });
  }],
  ['space-cow', 'Space Cow', (t) => {
    box(0, 0, 96, 96, '#1e1b4b'); [[10, 40], [84, 34], [18, 66], [88, 62], [6, 14], [90, 10]].forEach(([x, y], i) => ell(x, y, 1.2 + (wave(t, 1, i / 6) + 1) * 0.6, 1.2 + (wave(t, 1, i / 6) + 1) * 0.6, '#fef9c3'));
    ell(48, 104, 70, 20, '#166534'); poly([[34, 24], [62, 24], [84, 92], [12, 92]], '#a3e635'); ell(48, 91, 36, 6, '#d9f99d');
    at(48, 63 + wave(t) * 9, wave(t, 1, 0.2) * 0.35, 1, 1, () => {
      for (const [x, k] of [[-13, 0], [-6, 0.3], [7, 0.6], [14, 0.9]]) line([[x, 8], [x + wave(t, 2, k) * 4, 19]], 4.5, '#e7e5e4');
      ell(0, 0, 20, 13, '#ffffff'); ell(6, -4, 7, 5, INK); ell(-7, 5, 5, 4, INK);
      line([[19, -3], [27, 2 + wave(t, 3) * 5]], 2.5, '#e7e5e4');
      ell(-21, -8, 10, 10, '#ffffff'); ell(-25, -2, 8, 6, '#fda4af'); ell(-27, -2, 1.3, 1.8, INK); ell(-22, -2, 1.3, 1.8, INK);
      eye(-25, -12, 4); eye(-17, -12, 4); line([[-28, -17], [-31, -22]], 3, '#fcd34d'); line([[-15, -17], [-12, -22]], 3, '#fcd34d');
    });
    at(48 + wave(t) * 2, 17, 0, 1, 1, () => { ell(0, -5, 15, 11, '#67e8f9'); ell(0, 3, 34, 9, '#94a3b8'); for (let i = 0; i < 5; i++) ell(-24 + i * 12, 4, 2.8, 2.8, (Math.floor(t * 8) + i) % 2 ? '#f43f5e' : '#fde047'); });
  }],
  ['racer-duck', 'Racer Duck', (t) => {
    box(0, 0, 96, 96, '#a7f3d0');
    at(46, 58 + wave(t) * 3, wave(t, 1, 0.25) * 0.13, 1, 1, () => {
      poly([[20, 0], [42, -10], [34, 14]], '#eab308'); ell(4, 10, 32, 20, '#facc15'); ell(10, 8, 15, 9, '#eab308', -0.2 + wave(t, 2) * 0.25);
      const q = t > 0.5 && t < 0.75;
      ell(-12, -18, 19, 19, '#fde047');
      poly(Array.from({ length: 21 }, (_, i) => { const a = Math.PI + (i / 20) * Math.PI; return [-12 + Math.cos(a) * 22, -19 + Math.sin(a) * 22]; }), '#dc2626'); box(-15, -41, 6, 22, '#ffffff'); box(-34, -21, 44, 4, '#991b1b');
      ell(-18, -13, 5.5, 6, '#ffffff'); ell(-19.5, -13, 2.8, 3, INK);
      poly([[-28, -9], [-44, -8 - (q ? 5 : 0)], [-28, -3]], '#f97316'); poly([[-28, -4], [-42, -2 + (q ? 6 : 0)], [-26, 2]], '#ea580c');
      if (q) { line([[-44, -26], [-38, -20]], 3, '#ffffff'); line([[-34, -32], [-32, -26]], 0.1, '#ffffff'); }
    });
    poly([...Array.from({ length: 25 }, (_, i) => [i * 4, 76 + Math.sin(i * 0.52 + t * TAU) * 3]), [96, 96], [0, 96]], '#0ea5e9');
    poly([...Array.from({ length: 25 }, (_, i) => [i * 4, 85 + Math.sin(i * 0.52 - t * TAU + 1) * 2.5]), [96, 96], [0, 96]], '#0369a1');
  }],
  ['turbo-snail', 'Turbo Snail', (t, f) => {
    box(0, 0, 96, 96, '#312e81'); box(0, 76, 96, 20, '#4c1d95');
    for (let i = 0; i < 6; i++) { const q = (t * 2 + i / 6) % 1, x = q * 150 - 40; line([[x, 8 + i * 12], [x + 20, 8 + i * 12]], 2, i % 2 ? '#a78bfa' : '#f0abfc'); }
    for (let i = -1; i < 4; i++) box(i * 32 + t * 32, 86, 16, 3, '#fde047');
    at(48, 76 + (f % 2 ? -1 : 0.5), -0.04, 1, 1, () => {
      const l = 16 + (f % 4) * 4;
      poly([[26, -34], [26 + l, -26], [26, -18]], '#f97316'); poly([[26, -31], [26 + l * 0.6, -26], [26, -21]], '#fde047'); box(14, -33, 14, 14, '#94a3b8');
      line([[34, -4], [-24, -4]], 9, '#a3e635'); line([[-24, -5], [-30, -22]], 11, '#a3e635');
      ell(4, -26, 23, 23, '#fb7185');
      line(Array.from({ length: 30 }, (_, i) => { const a = i * 0.42 - t * TAU, r = i * 0.62; return [4 + Math.cos(a) * r, -26 + Math.sin(a) * r]; }), 3.4, '#9f1239');
      line([[-28, -26], [-25 + wave(t, 4), -42]], 3, '#a3e635'); line([[-33, -26], [-37 + wave(t, 4), -40]], 3, '#a3e635');
      eye(-25 + wave(t, 4), -43, 5.5, -2, 0); eye(-38 + wave(t, 4), -41, 5.5, -2, 0);
      arc(-33, -20, 5, 0.3, 2.4, 2.4, INK);
    });
  }],
];

// ---------- GIF encoding ----------
function render(draw, f) {
  buf = new Uint8Array(W * W * 3); M = [1, 0, 0, 1, 0, 0];
  draw(f / FRAMES, f);
  const px = new Uint16Array(S * S); // 5 bits per channel
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) sum += buf[((y * SS + j) * W + x * SS + i) * 3 + c];
      v = (v << 5) | Math.round((sum / (SS * SS) / 255) * 31);
    }
    px[y * S + x] = v;
  }
  return px;
}
function lzw(pixels) {
  const out = [];
  let bits = 0, n = 0, size = 9, dict = new Map(), next = 258;
  const put = (code) => { bits |= code << n; n += size; while (n >= 8) { out.push(bits & 255); bits >>>= 8; n -= 8; } };
  put(256);
  let cur = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const key = (cur << 8) | pixels[i];
    if (dict.has(key)) { cur = dict.get(key); continue; }
    put(cur);
    if (next < 4096) { dict.set(key, next); if (next++ === 1 << size) size++; }
    else { put(256); dict = new Map(); next = 258; size = 9; }
    cur = pixels[i];
  }
  put(cur); put(257);
  if (n) out.push(bits & 255);
  return out;
}
function gif(frames) {
  const count = new Map();
  for (const f of frames) for (const v of f) count.set(v, (count.get(v) || 0) + 1);
  const colors = [...count].sort((a, b) => b[1] - a[1]).slice(0, 256).map((e) => e[0]);
  const parts = (v) => [v >> 10, (v >> 5) & 31, v & 31];
  const index = new Map(colors.map((c, i) => [c, i]));
  for (const v of count.keys()) if (!index.has(v)) {
    const a = parts(v); let best = 0, bd = Infinity;
    colors.forEach((c, i) => { const b = parts(c), d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2; if (d < bd) { bd = d; best = i; } });
    index.set(v, best);
  }
  const bytes = [...Buffer.from('GIF89a'), S, 0, S, 0, 0xf7, 0, 0];
  for (let i = 0; i < 256; i++) bytes.push(...parts(colors[i] ?? 0).map((c) => Math.round((c * 255) / 31)));
  bytes.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  for (const f of frames) {
    bytes.push(0x21, 0xf9, 4, 4, DELAY, 0, 0, 0, 0x2c, 0, 0, 0, 0, S, 0, S, 0, 0, 8);
    const data = lzw(Array.from(f, (v) => index.get(v)));
    for (let i = 0; i < data.length; i += 255) { const part = data.slice(i, i + 255); bytes.push(part.length, ...part); }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Buffer.from(bytes);
}

fs.mkdirSync(OUT, { recursive: true });
for (const [id, , draw] of CAST) {
  const data = gif(Array.from({ length: FRAMES }, (_, f) => render(draw, f)));
  fs.writeFileSync(path.join(OUT, `${id}.gif`), data);
  console.log(id, `${Math.round(data.length / 1024)} KB`);
}
fs.writeFileSync(path.join(OUT, 'avatars.json'), JSON.stringify(CAST.map(([id, name]) => ({ id, name })), null, 2) + '\n');
