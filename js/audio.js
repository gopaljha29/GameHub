// Small synthesized sound kit, so the game needs no audio files.
let ctx = null, master = null, enabled = true, noiseBuf = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.55 : 0;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    decodePending();
  } catch (e) { ctx = null; }
}

export function setSound(on) {
  enabled = on;
  if (master) master.gain.setTargetAtTime(on ? 0.55 : 0, ctx.currentTime, 0.05);
}

function env(g, t0, a, peak, dec) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dec);
}

export function beep(freq = 660, dur = 0.18, type = 'square', vol = 0.18) {
  if (!ctx || !enabled) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  env(g, t, 0.005, vol, dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

export function coin() {
  if (!ctx || !enabled) return;
  beep(1320, 0.08, 'triangle', 0.12);
  setTimeout(() => beep(1760, 0.12, 'triangle', 0.1), 60);
}

function noiseBurst({ dur = 0.5, freq = 800, q = 0.8, vol = 0.3, type = 'bandpass', sweep = 0 }) {
  if (!ctx || !enabled) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * sweep), t + dur);
  const g = ctx.createGain();
  env(g, t, 0.01, vol, dur);
  src.connect(f).connect(g).connect(master);
  src.start(t); src.stop(t + dur + 0.1);
}

export function whoosh() { noiseBurst({ dur: 0.9, freq: 500, q: 1.2, vol: 0.35, sweep: 5 }); }
export function crash() {
  noiseBurst({ dur: 0.6, freq: 420, q: 0.5, vol: 0.55, type: 'lowpass', sweep: 0.3 });
  beep(90, 0.3, 'sawtooth', 0.2);
}
export function bump() { noiseBurst({ dur: 0.18, freq: 300, q: 0.7, vol: 0.3, type: 'lowpass' }); }

// One engine voice per local player.
export function makeEngine(pan = 0) {
  if (!ctx) return null;
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.type = 'sawtooth'; o2.type = 'square';
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 600; f.Q.value = 3;
  const g = ctx.createGain(); g.gain.value = 0;
  let out = g;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
  o1.connect(f); o2.connect(f); f.connect(g); out.connect(master);
  o1.start(); o2.start();
  return {
    update(speed01, throttle, boost, vol = 1) {
      const t = ctx.currentTime;
      const gear = speed01 * 5;
      const inGear = gear - Math.floor(gear);
      const rpm = 0.35 + inGear * 0.55 + speed01 * 0.25;
      const base = 55 + rpm * 120 + boost * 40;
      o1.frequency.setTargetAtTime(base, t, 0.04);
      o2.frequency.setTargetAtTime(base * 0.5, t, 0.04);
      f.frequency.setTargetAtTime(500 + throttle * 1400 + boost * 1200, t, 0.06);
      g.gain.setTargetAtTime((0.05 + throttle * 0.06 + speed01 * 0.04) * vol, t, 0.08);
    },
    stop() {
      try { g.gain.setTargetAtTime(0, ctx.currentTime, 0.05); o1.stop(ctx.currentTime + 0.3); o2.stop(ctx.currentTime + 0.3); } catch (e) {}
    },
  };
}


// ---------- horns ----------
// Ordinary cars get a two-tone horn. Tuk Turbo plays meme-style jingles that are
// synthesized here (original tunes, no copied clips), plus any sounds the player adds.
function tone(t, freq, dur, { type = 'square', vol = 0.16, cut = 2400, glideTo = 0, vib = 0 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  if (vib) {
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = 6; lg.gain.value = vib;
    l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + dur + 0.05);
  }
  f.type = 'lowpass'; f.frequency.value = cut;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.setValueAtTime(vol, t + Math.max(0.02, dur - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}
function drum(t, { freq = 90, end = 45, dur = 0.35, vol = 0.6, click = 0.25 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(end, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.05);
  if (click) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1800;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(click, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    src.connect(f).connect(ng).connect(master); src.start(t); src.stop(t + 0.1);
  }
}
function swell(t, dur, vol = 0.25) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.5;
  f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3000, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.03);
  src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + dur + 0.1);
}
const N = (semi) => 293.66 * Math.pow(2, semi / 12); // around D

export const MEMES = [
  { id: 'drama', name: 'Serial drama zoom', play(t) {
    // Three big dramatic hits, each with a rushing build-up, like a TV twist reveal.
    [0, 0.55, 1.1].forEach((d, i) => {
      swell(t + d, 0.22, 0.2);
      drum(t + d + 0.22, { freq: 110 - i * 10, end: 38, dur: 0.5, vol: 0.75, click: 0.4 });
      tone(t + d + 0.22, N(-12 + i * 3), 0.4, { type: 'sawtooth', vol: 0.09, cut: 900 });
    });
  } },
  { id: 'baraat', name: 'Baraat band', play(t) {
    // Wedding brass band: a bouncy original tune over a dhol groove.
    const mel = [7, 8, 11, 12, 11, 8, 7, 8, 7, 5, 4, 5, 7, 7];
    const beat = 0.13;
    mel.forEach((m, i) => tone(t + i * beat, N(m), beat * (i === mel.length - 1 ? 3 : 0.95), { type: 'sawtooth', vol: 0.11, cut: 2600, vib: i === mel.length - 1 ? 8 : 0 }));
    for (let i = 0; i < 16; i++) drum(t + i * beat, { freq: i % 4 === 0 ? 120 : 220, end: i % 4 === 0 ? 55 : 140, dur: 0.12, vol: i % 4 === 0 ? 0.55 : 0.25, click: 0.12 });
  } },
  { id: 'truck', name: 'Truck tune horn', play(t) {
    // The singing horn of a painted highway truck: pa-pa, pa-pa, paaa.
    const seq = [[0, 0.16], [4, 0.16], [0, 0.16], [4, 0.16], [7, 0.16], [5, 0.16], [4, 0.5]];
    let d = 0;
    for (const [m, len] of seq) {
      tone(t + d, N(m + 5), len, { type: 'square', vol: 0.12, cut: 1800 });
      tone(t + d, N(m + 9), len, { type: 'square', vol: 0.08, cut: 1800 });
      d += len + 0.03;
    }
  } },
  { id: 'fail', name: 'Sad trombone', play(t) {
    // Four sliding notes down, the last one wobbles. For when the plan does not work.
    [[3, 0.32], [2, 0.32], [1, 0.32], [0, 0.9]].forEach(([m, len], i) => {
      const st = t + i * 0.36;
      tone(st, N(m - 5), len, { type: 'sawtooth', vol: 0.14, cut: 1100, glideTo: N(m - 5.6), vib: i === 3 ? 7 : 0 });
    });
  } },
  { id: 'dhol', name: 'Dhol drop', play(t) {
    // A fast dhol roll that lands on a big hit.
    const pat = [1, 0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1];
    pat.forEach((p, i) => { if (p) drum(t + i * 0.09, { freq: i % 2 ? 230 : 110, end: i % 2 ? 160 : 50, dur: 0.15, vol: 0.4 + i * 0.02, click: 0.15 }); });
    drum(t + 1.2, { freq: 140, end: 35, dur: 0.8, vol: 0.9, click: 0.5 });
    tone(t + 1.2, N(12), 0.6, { type: 'sawtooth', vol: 0.1, cut: 3000, vib: 10 });
  } },
];

export function playMeme(id) {
  if (!ctx || !enabled) return null;
  const m = MEMES.find((x) => x.id === id) || MEMES[0];
  m.play(ctx.currentTime + 0.02);
  return m.name;
}

export function normalHorn() {
  if (!ctx || !enabled) return;
  const t = ctx.currentTime;
  tone(t, 392, 0.38, { type: 'square', vol: 0.12, cut: 1500 });
  tone(t, 494, 0.38, { type: 'square', vol: 0.1, cut: 1500 });
}

// Player-added sounds for the Tuk Turbo horn, kept in this browser.
const custom = []; // { name, raw, buffer }
let hornIdx = 0;
let activeSrc = null;

function decodePending() {
  if (!ctx) return;
  for (const c of custom) {
    if (c.buffer || c.decoding) continue;
    c.decoding = true;
    ctx.decodeAudioData(c.raw.slice(0)).then((b) => { c.buffer = b; }).catch(() => { c.bad = true; });
  }
}

export function memeHorn() {
  if (!ctx || !enabled) return null;
  const list = [...custom.filter((c) => c.buffer).map((c) => ({ custom: c })), ...MEMES.map((m) => ({ meme: m }))];
  const pick = list[hornIdx % list.length];
  hornIdx++;
  if (activeSrc) { try { activeSrc.stop(); } catch (e) {} activeSrc = null; }
  if (pick.custom) {
    const src = ctx.createBufferSource();
    src.buffer = pick.custom.buffer;
    const g = ctx.createGain(); g.gain.value = 0.9;
    src.connect(g).connect(master);
    src.start();
    activeSrc = src;
    setTimeout(() => { try { src.stop(); } catch (e) {} }, 8000); // keep a horn short
    return pick.custom.name;
  }
  pick.meme.play(ctx.currentTime + 0.02);
  return pick.meme.name;
}

const DB = 'sunline-rush', STORE = 'horns';
function openDb() {
  return new Promise((res, rej) => {
    try {
      const r = globalThis.indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
export async function loadCustomHorns() {
  try {
    const db = await openDb();
    const rows = await new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).getAll();
      q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error);
    });
    custom.length = 0;
    for (const r of rows) custom.push({ name: r.name, raw: r.data });
    decodePending();
  } catch (e) { /* storage blocked: sounds last for this visit only */ }
  return customHornNames();
}
export async function addCustomHorn(file) {
  if (custom.length >= 6) throw new Error('You can keep up to 6 sounds.');
  if (file.size > 3 * 1024 * 1024) throw new Error('That file is over 3 MB.');
  const raw = await file.arrayBuffer();
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40);
  const entry = { name, raw };
  custom.push(entry);
  decodePending();
  let saved = false;
  try {
    const db = await openDb();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).add({ name, data: raw });
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    saved = true;
  } catch (e) { saved = false; }
  return saved;
}
export async function clearCustomHorns() {
  custom.length = 0;
  hornIdx = 0;
  try {
    const db = await openDb();
    await new Promise((res) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); tx.oncomplete = res; tx.onerror = res; });
  } catch (e) {}
}
export function customHornNames() { return custom.map((c) => (c.bad ? c.name + " (can't play)" : c.name)); }
