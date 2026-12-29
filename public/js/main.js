// Couch Arcade hub and the Sunline Rush racer: screens, rendering and the game loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TRACKS, CAR_COLORS, CARS } from './tracks.js';
import { buildTrack, frameAt } from './track.js';
import { makeCar, animateCar } from './car.js';
import { buildWorld } from './world.js';
import { createRace, stepRace, ordinal, formatTime } from './race.js';
import * as input from './input.js';
import * as sfx from './audio.js';
import { initAccount, screens as accountScreens, currentPlayer, startTicket, finishRace, openBoard } from './account.js';
import { createHud, layoutHud, updateHud, makeMiniMap } from './hud.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- settings ----------
const SETTINGS_KEY = 'sunline-rush.settings';
let settings = { quality: input.isTouch ? 'medium' : 'high', sound: true, laps: 3 };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) {}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

// ---------- renderer ----------
const canvas = $('#game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('#nogl').hidden = false;
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setScissorTest(true);

let prScale = 1;
function basePixelRatio(views) {
  const dpr = window.devicePixelRatio || 1;
  if (settings.quality === 'high') return Math.min(dpr, views > 1 ? 1.25 : input.isTouch ? 1.5 : 2);
  if (settings.quality === 'medium') return Math.min(dpr, input.isTouch ? 1.25 : 1);
  return 0.8;
}

// ---------- app state ----------
const app = {
  screen: 'home',
  players: [], // { device, color, label, index }
  trackIndex: 0,
  session: null,
  paused: false,
  time: 0,
};
const PLAYER_COLORS = [CAR_COLORS[0].paint, CAR_COLORS[1].paint, CAR_COLORS[3].paint, CAR_COLORS[4].paint];

// ---------- session: one 3D scene with a race in it ----------
function makeView(kind, player) {
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 9000);
  const v = { kind, player, camera, yaw: 0, camY: 0, shake: 0, init: false, rect: null, composer: null, attractIdx: 0, attractT: 0 };
  return v;
}

function makeComposer(scene, camera, w, h) {
  if (settings.quality === 'low') return null;
  try {
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: settings.quality === 'high' ? 4 : 0 });
    const comp = new EffectComposer(renderer, rt);
    comp.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.55, 0.55, 0.92);
    comp.addPass(bloom);
    comp.addPass(new OutputPass());
    return comp;
  } catch (e) {
    console.warn('Effects off:', e);
    return null;
  }
}

function buildSession(trackIndex, humans, attract) {
  const def = TRACKS[trackIndex];
  const track = buildTrack(def);
  renderer.shadowMap.enabled = settings.quality !== 'low';
  const world = buildWorld(def, track, renderer, settings.quality);
  renderer.toneMappingExposure = def.sky.stars ? 1.15 : def.id === 'cliff-run' ? 0.95 : 1.0;
  const race = createRace(track, humans.map((p) => ({ name: p.label, car: p.car || CARS[0] })), { laps: attract ? 99 : settings.laps });
  // Players' cars take their join colors.
  for (const r of race.racers) if (r.human) r.color = humans[r.playerIndex].color;
  // The signed-in driver is always player 1.
  const driver = !attract && currentPlayer();
  if (driver) race.racers.find((r) => r.playerIndex === 0).name = driver.username;
  world.setPickups(race.pickups);
  const cars = race.racers.map((r) => {
    const car = makeCar(r.color, { glowColor: r.human ? r.color : null, model: r.car ? r.car.model : 'gt' });
    world.scene.add(car);
    return car;
  });
  const views = [];
  if (attract) views.push(makeView('attract', null));
  else {
    humans.forEach((p) => views.push(makeView('player', p)));
    if (humans.length === 3) views.push(makeView('spectator', null));
  }
  const mini = makeMiniMap(track);
  const s = { def, track, world, race, cars, views, mini, attract, acc: 0, lastCount: 99, engines: [] };
  if (!attract) {
    const root = $('#hudroot');
    for (const v of views) {
      if (v.kind !== 'player') continue;
      v.hud = createHud(root, mini, { color: v.player.color, label: v.player.label, index: v.player.index });
    }
    if (humans.length === 3) {
      const tag = document.createElement('div');
      tag.className = 'spectator-tag';
      tag.textContent = 'Race leader';
      root.appendChild(tag);
      s.spectatorTag = tag;
    }
    sfx.initAudio();
    humans.forEach((p, i) => {
      const pan = humans.length === 1 ? 0 : (i % 2 === 0 ? -0.5 : 0.5);
      s.engines[i] = sfx.makeEngine(pan);
    });
  }
  // Warm up: compile shaders now so the first frame does not stall.
  try { renderer.compile(world.scene, views[0].camera); } catch (e) {}
  return s;
}

function disposeSession() {
  const s = app.session;
  if (!s) return;
  s.world.dispose();
  for (const v of s.views) if (v.composer) {
    for (const p of v.composer.passes) if (p.dispose) p.dispose();
    v.composer.dispose();
  }
  for (const e of s.engines) e && e.stop();
  $('#hudroot').innerHTML = '';
  app.session = null;
}

// ---------- layout ----------
function viewRects(n, W, H) {
  if (n <= 1) return [{ x: 0, y: 0, w: W, h: H }];
  if (n === 2) return [{ x: 0, y: 0, w: Math.floor(W / 2), h: H }, { x: Math.floor(W / 2), y: 0, w: W - Math.floor(W / 2), h: H }];
  const w2 = Math.floor(W / 2), h2 = Math.floor(H / 2);
  return [
    { x: 0, y: 0, w: w2, h: h2 }, { x: w2, y: 0, w: W - w2, h: h2 },
    { x: 0, y: h2, w: w2, h: H - h2 }, { x: w2, y: h2, w: W - w2, h: H - h2 },
  ];
}

function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  const s = app.session;
  const n = s ? s.views.length : 1;
  const pr = basePixelRatio(n) * prScale;
  renderer.setPixelRatio(pr);
  renderer.setSize(W, H, false);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  if (!s) return;
  const rects = viewRects(n, W, H);
  s.views.forEach((v, i) => {
    v.rect = rects[i];
    v.camera.aspect = v.rect.w / v.rect.h;
    v.camera.updateProjectionMatrix();
    if (!v.composer) v.composer = makeComposer(s.world.scene, v.camera, v.rect.w * pr, v.rect.h * pr);
    if (v.composer) {
      v.composer.setPixelRatio(pr);
      v.composer.setSize(v.rect.w, v.rect.h);
    }
    if (v.hud) layoutHud(v.hud, v.rect, n > 1);
  });
  if (s.spectatorTag && rects[3]) {
    s.spectatorTag.style.left = rects[3].x + 16 + 'px';
    s.spectatorTag.style.top = rects[3].y + 14 + 'px';
  }
}
window.addEventListener('resize', layout);

// ---------- placing cars and cameras ----------
const _fr = {};
const _v = new THREE.Vector3();
function placeCars(s, dt) {
  const { race, track, cars } = s;
  race.racers.forEach((r, i) => {
    const car = cars[i];
    const fr = frameAt(track, r.d, _fr);
    const pos = (r._pos = r._pos || new THREE.Vector3());
    pos.copy(fr.pos).addScaledVector(fr.right, r.x);
    const slip = Math.atan2(r.vl, Math.max(r.v, 6)) * 0.85;
    r._yaw = fr.heading - slip - r.steer * 0.04;
    const pitch = -Math.asin(Math.max(-0.5, Math.min(0.5, fr.tan.y)));
    let lift = 0;
    if (r.wipe) {
      const w = r.wipe;
      lift = 0.9 * Math.min(1, w.t * 5) * (1 - Math.max(0, (w.t - w.dur + 0.4) / 0.4));
    }
    car.position.copy(pos);
    car.position.y += r.y + lift;
    car.rotation.set(pitch + r.rot.x, r._yaw + r.rot.y, r.rot.z, 'YXZ');
    const vfrac = Math.min(1, r.v / 70);
    animateCar(car, {
      speed: r.v, steer: r.steer, boost: r.boost,
      roll: r.wipe ? 0 : -r.steer * 0.055 * vfrac,
      pitch: r.wipe ? 0 : -r.boost * 0.03,
      t: app.time, dt,
    });
    car.visible = r.ghost > 0 ? Math.sin(app.time * 30) > -0.3 : true;
  });
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function updateCamera(s, v, dt) {
  const cam = v.camera;
  const race = s.race;
  if (v.kind === 'player') {
    const r = race.racers.find((o) => o.human && o.playerIndex === v.player.index);
    const k = 1 - Math.exp(-dt * 7);
    if (!v.init) { v.yaw = r._yaw; v.camY = r._pos.y + 2.8; v.init = true; }
    v.yaw = lerpAngle(v.yaw, r._yaw, k);
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const portrait = Math.max(0, 1 - cam.aspect); // a tall screen needs a wider view
    const back = 7.4 + Math.min(1, r.v / 70) * 1.2 - r.boost * 0.6 + portrait * 2.5;
    const yTarget = r._pos.y + 2.75 + portrait * 0.8;
    v.camY += (yTarget - v.camY) * (1 - Math.exp(-dt * 6));
    cam.position.set(r._pos.x - fx * back, v.camY, r._pos.z - fz * back);
    if (r.wipe) v.shake = Math.max(v.shake, 0.35);
    v.shake = Math.max(0, v.shake - dt * 0.8);
    const sh = (reduceMotion ? 0 : 1) * (v.shake + r.boost * 0.06 + (r.scrape ? 0.08 : 0));
    if (sh > 0) cam.position.add(_v.set((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh));
    cam.lookAt(r._pos.x + fx * 8, r._pos.y + 1.25, r._pos.z + fz * 8);
    const fov = 60 + portrait * 26 + Math.min(1, r.v / 70) * 9 + r.boost * 11;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 5)); cam.updateProjectionMatrix(); }
    return r._pos;
  }
  if (v.kind === 'spectator') {
    const r = race.standings ? race.standings[0] : race.racers[0];
    const k = 1 - Math.exp(-dt * 3);
    if (!v.init) { v.yaw = r._yaw; v.init = true; }
    v.yaw = lerpAngle(v.yaw, r._yaw, k);
    cam.position.set(r._pos.x - Math.sin(v.yaw) * 24, r._pos.y + 13, r._pos.z - Math.cos(v.yaw) * 24);
    cam.lookAt(r._pos.x, r._pos.y + 1, r._pos.z);
    return r._pos;
  }
  // Attract: slow orbiting shots that move between cars.
  v.attractT -= dt;
  if (v.attractT <= 0) { v.attractIdx = (v.attractIdx + 1 + Math.floor(Math.random() * 3)) % race.racers.length; v.attractT = 7; v.init = false; }
  const r = race.racers[v.attractIdx];
  if (!r._pos) return new THREE.Vector3();
  if (!v.init) { v.yaw = r._yaw; v.init = true; v.orbit = Math.random() * Math.PI * 2; }
  v.yaw = lerpAngle(v.yaw, r._yaw, 1 - Math.exp(-dt * 4));
  v.orbit += dt * 0.18;
  const a = v.yaw + Math.PI + Math.sin(v.orbit) * 1.1;
  const dist = 10.5;
  cam.position.set(r._pos.x + Math.sin(a) * dist, r._pos.y + 2.6 + Math.sin(v.orbit * 0.7) * 0.8, r._pos.z + Math.cos(a) * dist);
  cam.lookAt(r._pos.x, r._pos.y + 1.0, r._pos.z);
  if (cam.fov !== 50) { cam.fov = 50; cam.updateProjectionMatrix(); }
  return r._pos;
}

function renderViews(s, dt) {
  const H = window.innerHeight;
  for (const v of s.views) {
    if (!v.rect) continue;
    const target = updateCamera(s, v, dt);
    s.world.focus(target);
    const r = v.rect;
    renderer.setViewport(r.x, H - r.y - r.h, r.w, r.h);
    renderer.setScissor(r.x, H - r.y - r.h, r.w, r.h);
    if (v.composer) {
      try { v.composer.render(dt); }
      catch (e) { console.warn(e); v.composer = null; renderer.render(s.world.scene, v.camera); }
    } else renderer.render(s.world.scene, v.camera);
  }
}

// ---------- screens ----------
const MENU_SCREENS = new Set(['auth', 'account', 'board', 'home', 'cars', 'tracks', 'online', 'settings', 'pause', 'results']);
function show(screen) {
  app.screen = screen;
  $$('.screen').forEach((e) => e.classList.toggle('active', e.id === 's-' + screen));
  document.body.dataset.screen = screen;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  // On the join screen, Enter and Space join players, so nothing is focused there.
  const first = screen === 'join' ? null : $(`#s-${screen} [data-nav].default`) || $(`#s-${screen} [data-nav]`);
  if (first) setTimeout(() => first.focus({ preventScroll: true }), 30);
  if (screen === 'join') renderJoin();
  if (screen === 'tracks') renderTracks();
  if (screen === 'cars') renderCars();
  if (screen === 'settings') renderSettings();
  if (accountScreens[screen]) accountScreens[screen]();
}

function navMove(dir) {
  const items = $$(`#s-${app.screen} [data-nav]`).filter((e) => !e.disabled && e.offsetParent !== null);
  if (!items.length) return;
  let i = items.indexOf(document.activeElement);
  if (i < 0) i = 0;
  else i = (i + dir + items.length) % items.length;
  items[i].focus({ preventScroll: true });
  sfx.beep(520, 0.04, 'triangle', 0.06);
}
function navOk() {
  const a = document.activeElement;
  if (a && a.matches(`#s-${app.screen} [data-nav]`)) a.click();
}
function navBack() {
  const b = $(`#s-${app.screen} [data-back]`);
  if (b) b.click();
}

window.addEventListener('keydown', (e) => {
  sfx.initAudio();
  if (app.screen === 'join') { joinKey(e); return; }
  if (app.screen === 'race') return;
  if (!MENU_SCREENS.has(app.screen)) return;
  if (e.target.tagName === 'INPUT' && e.code !== 'Escape') return; // typing in a form
  if (['ArrowUp', 'ArrowLeft'].includes(e.code)) { e.preventDefault(); navMove(-1); }
  else if (['ArrowDown', 'ArrowRight', 'Tab'].includes(e.code)) { e.preventDefault(); navMove(e.shiftKey && e.code === 'Tab' ? -1 : 1); }
  else if (e.code === 'Escape' || e.code === 'Backspace') { e.preventDefault(); navBack(); }
  else if (e.code === 'Enter' || e.code === 'Space') {
    // Buttons already react to Enter and Space themselves when focused.
    if (!document.activeElement || !document.activeElement.matches('[data-nav]')) { e.preventDefault(); navOk(); }
  }
});
document.addEventListener('pointerdown', () => sfx.initAudio(), { once: false });

// ----- join -----
function hasDevice(d) {
  return app.players.some((p) => p.device.type === d.type && (d.type === 'pad' ? p.device.index === d.index : p.device.scheme === d.scheme));
}
function addPlayer(device) {
  if (app.players.length >= 4 || hasDevice(device)) return false;
  const index = app.players.length;
  app.players.push({ device, index, color: PLAYER_COLORS[index], label: `P${index + 1}` });
  sfx.beep(660 + index * 110, 0.12, 'triangle', 0.12);
  renderJoin();
  return true;
}
function removeLast() {
  app.players.pop();
  app.players.forEach((p, i) => { p.index = i; p.color = PLAYER_COLORS[i]; p.label = `P${i + 1}`; });
  renderJoin();
}
function joinDone() {
  if (!app.players.length) addPlayer({ type: 'kb', scheme: 'all' });
  const kbs = app.players.filter((p) => p.device.type === 'kb');
  if (kbs.length === 1) kbs[0].device = { type: 'kb', scheme: 'all' };
  startGarage();
}
function joinKey(e) {
  const c = e.code;
  if (c === 'KeyW' || c === 'Space') {
    e.preventDefault();
    if (!hasDevice({ type: 'kb', scheme: 'wasd' }) && !hasDevice({ type: 'kb', scheme: 'all' })) addPlayer({ type: 'kb', scheme: 'wasd' });
    else if (c === 'Space') joinDone();
  } else if (c === 'ArrowUp' || c === 'Enter') {
    e.preventDefault();
    if (!hasDevice({ type: 'kb', scheme: 'arrows' }) && !hasDevice({ type: 'kb', scheme: 'all' })) addPlayer({ type: 'kb', scheme: 'arrows' });
    else if (c === 'Enter') joinDone();
  } else if (c === 'Escape' || c === 'Backspace') {
    e.preventDefault();
    if (app.players.length) removeLast(); else show('home');
  }
}
function joinPads() {
  for (const a of input.padMenuActions()) {
    const d = { type: 'pad', index: a.pad };
    if (a.a === 'ok') { if (!hasDevice(d)) addPlayer(d); else joinDone(); }
    else if (a.a === 'start') { if (!hasDevice(d)) addPlayer(d); joinDone(); }
    else if (a.a === 'back') {
      const i = app.players.findIndex((p) => p.device.type === 'pad' && p.device.index === a.pad);
      if (i >= 0) { app.players.splice(i, 1); app.players.forEach((p, k) => { p.index = k; p.color = PLAYER_COLORS[k]; p.label = `P${k + 1}`; }); renderJoin(); }
      else if (!app.players.length) show('home');
    }
  }
}
function renderJoin() {
  const slots = $('#join-slots');
  slots.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const p = app.players[i];
    const d = document.createElement('div');
    d.className = 'slot' + (p ? ' joined' : '');
    d.style.setProperty('--pc', p ? p.color : 'rgba(255,255,255,0.25)');
    d.innerHTML = p
      ? `<div class="slot-top"><span class="pchip">P${i + 1}</span><span class="dev">${input.deviceLabel(p.device)}</span></div>
         <div class="slot-car"><svg viewBox="0 0 120 50"><path d="M8 36 L18 22 Q30 12 56 12 L78 12 Q92 14 104 24 L114 30 L114 38 L8 38 Z" fill="${p.color}"/><path d="M40 16 L56 15 L74 15 L86 24 L34 24 Z" fill="#0d1222" opacity=".85"/><circle cx="30" cy="38" r="8" fill="#14121c"/><circle cx="92" cy="38" r="8" fill="#14121c"/></svg></div>
         <div class="hint">${input.deviceHint(p.device)}</div>`
      : `<div class="slot-top"><span class="pchip">P${i + 1}</span><span class="dev">Open</span></div>
         <div class="slot-wait">Press to join</div>
         <div class="hint">${i === 0 ? 'W or Space · ↑ or Enter · A on a controller' : 'Another keyboard side or a controller'}</div>`;
    slots.appendChild(d);
  }
  $('#join-start').textContent = app.players.length ? `Choose cars (${app.players.length} player${app.players.length > 1 ? 's' : ''})` : 'Play solo on keyboard';
  $('#pad-note').hidden = !input.padsBlocked();
  const pads = input.getPads().length;
  $('#pad-count').textContent = input.padsBlocked() ? '' : pads ? `${pads} controller${pads > 1 ? 's' : ''} found` : 'No controller found yet. Press a button on it to wake it.';
}

// ----- track select -----
function renderTracks() {
  const wrap = $('#track-cards');
  wrap.innerHTML = '';
  TRACKS.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'track-card' + (i === app.trackIndex ? ' sel default' : '');
    b.dataset.nav = '';
    b.style.setProperty('--sky1', t.sky.top);
    b.style.setProperty('--sky2', t.sky.mid);
    b.style.setProperty('--sky3', t.sky.horizon);
    b.style.setProperty('--sun', t.sky.sun);
    b.style.setProperty('--neon', t.neon);
    b.style.setProperty('--land', t.ground.mid);
    b.style.setProperty('--sea', t.sea.color);
    const tod = t.sky.stars ? 'Night' : t.id === 'cliff-run' ? 'Morning' : 'Sunset';
    b.innerHTML = `<div class="tc-art"><i class="sun"></i><i class="hill"></i><i class="sea"></i><i class="road"></i></div>
      <div class="tc-body"><div class="tc-name">${t.name}</div><div class="tc-blurb">${t.blurb}</div>
      <div class="tc-tags"><span>${tod}</span><span>${Math.round(buildTrackLength(t))} m</span></div></div>`;
    b.addEventListener('click', () => { app.trackIndex = i; startRace(); });
    b.addEventListener('focus', () => { app.trackIndex = i; $$('.track-card').forEach((c, k) => c.classList.toggle('sel', k === i)); });
    wrap.appendChild(b);
  });
  $$('#laps-chips button').forEach((c) => c.classList.toggle('on', Number(c.dataset.laps) === settings.laps));
  $('#tracks-players').textContent = app.players.map((p) => `${p.label} ${input.deviceLabel(p.device)}`).join(' · ');
}
const lengthCache = {};
function buildTrackLength(t) {
  if (!lengthCache[t.id]) lengthCache[t.id] = buildTrack(t).length;
  return lengthCache[t.id];
}

// ----- garage -----
const CAR_SVG = {
  gt: (c) => `<path d="M8 40 L20 27 Q34 17 58 16 L82 16 Q98 18 110 28 L118 33 L118 42 L8 42 Z" fill="${c}"/><path d="M40 21 L58 19 L78 19 L90 28 L34 28 Z" fill="#0d1222" opacity=".85"/><path d="M4 26 L22 26 L22 29 L4 29 Z" fill="#14121c"/>`,
  bolt: (c) => `<path d="M16 40 L24 26 Q34 16 54 15 L74 15 Q90 17 100 30 L106 34 L106 42 L16 42 Z" fill="${c}"/><path d="M38 20 L54 18 L72 18 L84 29 L32 29 Z" fill="#0d1222" opacity=".85"/>`,
  brute: (c) => `<path d="M6 42 L10 26 Q16 18 40 17 L84 17 Q104 18 114 26 L118 30 L118 42 Z" fill="${c}"/><path d="M36 20 L60 19 L80 19 L92 27 L30 27 Z" fill="#0d1222" opacity=".85"/><rect x="50" y="12" width="16" height="6" rx="2" fill="#14121c"/>`,
  drift: (c) => `<path d="M6 40 L18 30 Q34 22 58 21 L84 21 Q102 22 112 30 L118 34 L118 42 L6 42 Z" fill="${c}"/><path d="M42 25 L58 23 L78 23 L90 30 L36 30 Z" fill="#0d1222" opacity=".85"/><path d="M2 20 L26 20 L26 23 L2 23 Z M10 23 L13 31 L16 31 L18 23 Z" fill="#14121c"/>`,
  tuk: (c) => `<path d="M20 42 L20 30 Q22 22 34 22 L92 22 Q104 24 106 34 L106 42 Z" fill="${c}"/><path d="M26 22 Q30 6 62 6 Q96 6 100 22 Z" fill="#ffd21f"/><path d="M84 22 L100 22 L104 34 L84 34 Z" fill="#0d1222" opacity=".8"/><circle cx="104" cy="31" r="3" fill="#fff6c8"/>`,
};
function carSvg(model, color) {
  const wheels = model === 'tuk'
    ? '<circle cx="34" cy="42" r="7" fill="#14121c"/><circle cx="96" cy="42" r="6" fill="#14121c"/>'
    : '<circle cx="32" cy="42" r="8" fill="#14121c"/><circle cx="94" cy="42" r="8" fill="#14121c"/>';
  return `<svg viewBox="0 0 122 52">${(CAR_SVG[model] || CAR_SVG.gt)(color)}${wheels}</svg>`;
}
const bar = (v, lo, hi) => Math.round(Math.max(0.08, Math.min(1, (v - lo) / (hi - lo))) * 100);

function startGarage() {
  app.pick = 0;
  app.players.forEach((p) => { if (!p.car) p.car = CARS[0]; });
  show('cars');
}
function pickingPlayer() { return app.players[app.pick] || app.players[0]; }
function renderCars() {
  const p = pickingPlayer();
  if (!p) return;
  const multi = app.players.length > 1;
  $('#cars-who').textContent = multi ? `${p.label} · ${input.deviceLabel(p.device)}` : 'Garage';
  $('#cars-go').textContent = app.pick < app.players.length - 1 ? `Next: P${app.pick + 2}` : 'Choose track';
  const chips = $('#paint-chips');
  chips.innerHTML = '';
  CAR_COLORS.forEach((c) => {
    const b = document.createElement('button');
    b.dataset.nav = '';
    b.style.setProperty('--c', c.paint);
    b.setAttribute('aria-label', 'Paint ' + (c.name || c.paint));
    b.classList.toggle('on', c.paint === p.color);
    b.addEventListener('click', () => { p.color = c.paint; p.paintPicked = true; renderCars(); });
    chips.appendChild(b);
  });
  const wrap = $('#car-cards');
  wrap.innerHTML = '';
  CARS.forEach((c) => {
    const b = document.createElement('button');
    const sel = p.car && p.car.id === c.id;
    b.className = 'car-card' + (sel ? ' sel default' : '') + (c.special ? ' special' : '');
    b.dataset.nav = '';
    b.innerHTML = `${c.special ? '<span class="cc-badge">Meme horn</span>' : ''}
      <div class="cc-art">${carSvg(c.model, sel ? p.color : c.paint || p.color)}</div>
      <div class="cc-body"><div class="cc-name">${c.name}</div><div class="cc-blurb">${c.blurb}</div>
      <div class="stat">Speed<i><b style="width:${bar(c.top, 0.92, 1.06)}%"></b></i></div>
      <div class="stat">Accel<i><b style="width:${bar(c.acc, 0.8, 1.25)}%"></b></i></div>
      <div class="stat">Grip<i><b style="width:${bar(c.grip, 0.86, 1.2)}%"></b></i></div>
      <div class="stat">Weight<i><b style="width:${bar(c.mass, 0.7, 1.45)}%"></b></i></div></div>`;
    b.addEventListener('click', () => {
      if (p.car && p.car.id === c.id) { carsNext(); return; } // a second tap confirms
      p.car = c;
      if (!p.paintPicked) p.color = c.paint || PLAYER_COLORS[p.index];
      honk(c);
      renderCars();
      const again = $('#car-cards .car-card.sel');
      if (again) again.focus({ preventScroll: true });
    });
    wrap.appendChild(b);
  });
}
function carsNext() {
  if (app.pick < app.players.length - 1) {
    app.pick++;
    renderCars();
    const d = $('#car-cards .car-card.sel');
    if (d) d.focus({ preventScroll: true });
  } else show('tracks');
}
function carsBack() {
  if (app.pick > 0) { app.pick--; renderCars(); return; }
  if (app.players.some((p) => p.device.type === 'touch')) { app.players = []; show('home'); }
  else show('join');
}
function honk(car) {
  if (car && car.special) return sfx.memeHorn();
  sfx.normalHorn();
  return null;
}

// ----- settings -----
function renderSettings() {
  $$('#q-chips button').forEach((c) => c.classList.toggle('on', c.dataset.q === settings.quality));
  $('#sound-toggle').textContent = settings.sound ? 'Sound: on' : 'Sound: off';
  const names = sfx.customHornNames();
  $('#horn-clear').hidden = !names.length;
  $('#horn-note').textContent = names.length
    ? `Your sounds play first, then the game's jingles: ${names.join(', ')}.`
    : 'The Tuk Turbo horn plays five original meme-style jingles made in the game. You can add your own short sound files too, up to 6. They stay in this browser.';
}

// ---------- race flow ----------
function loading(on, text = 'Building the track') {
  $('#loading').hidden = !on;
  $('#loading-text').textContent = text;
}

function startAttract() {
  $('#touch').classList.remove('active');
  disposeSession();
  app.session = buildSession(0, [], true);
  prScale = 1;
  layout();
}

function startRace() {
  loading(true, `Building ${TRACKS[app.trackIndex].name}`);
  show('none');
  setTimeout(() => {
    disposeSession();
    app.session = buildSession(app.trackIndex, app.players, false);
    app.session.ticket = currentPlayer() ? startTicket(TRACKS[app.trackIndex].id, app.session.race.laps) : null;
    app.paused = false;
    prScale = 1;
    layout();
    loading(false);
    app.screen = 'race';
    document.body.dataset.screen = 'race';
    $('#touch').classList.toggle('active', app.players.some((p) => p.device.type === 'touch'));
  }, 60);
}

function quitToHub() {
  app.paused = false;
  loading(true, 'Back to the hub');
  setTimeout(() => { startAttract(); loading(false); show('home'); }, 40);
}

function pause(on) {
  if (app.justToggled) return;
  app.justToggled = true;
  app.paused = on;
  if (on) show('pause');
  else { show('none'); app.screen = 'race'; document.body.dataset.screen = 'race'; }
}

function showResults() {
  const s = app.session;
  const list = s.race.standings;
  const winner = list[0];
  const best = list.filter((r) => r.human).sort((a, b) => a.place - b.place)[0];
  $('#res-title').textContent = best ? (best.place === 1 ? `${best.name} wins!` : `${best.name} finished ${ordinal(best.place)}`) : `${winner.name} wins`;
  $('#res-sub').textContent = `${s.def.name} · ${s.race.laps} laps`;
  $('#res-table tbody').innerHTML = list.map((r) => `
    <tr class="${r.human ? 'me' : ''}">
      <td class="pl">${r.place}</td>
      <td><i class="dot" style="background:${r.color}"></i>${r.name}</td>
      <td>${r.finished ? formatTime(r.finishTime) : 'Racing'}</td>
      <td>${isFinite(r.bestLap) ? formatTime(r.bestLap) : '--'}</td>
      <td>${r.coins}</td>
      <td>${r.takedowns}</td>
    </tr>`).join('');
  finishRace(s.ticket, s.race.racers.find((r) => r.playerIndex === 0), s);
  show('results');
}

// ---------- wiring buttons ----------
function on(sel, fn) { const e = $(sel); if (e) e.addEventListener('click', (ev) => { sfx.initAudio(); fn(ev); }); }
function touchOnly() { return input.isTouch && !input.getPads().length; }
on('#btn-play', () => {
  app.players = [];
  if (touchOnly()) {
    app.players.push({ device: { type: 'touch' }, index: 0, color: PLAYER_COLORS[0], label: 'P1' });
    startGarage();
  } else show('join');
});
on('#btn-online', () => show('online'));
on('#btn-settings', () => show('settings'));
on('#online-back', () => show('home'));
on('#settings-back', () => show('home'));
on('#join-back', () => { app.players = []; show('home'); });
on('#join-start', () => joinDone());
on('#tracks-back', () => { app.pick = app.players.length - 1; show('cars'); });
on('#cars-back', () => carsBack());
on('#cars-go', () => carsNext());
on('#cars-horn', () => {
  const p = pickingPlayer();
  const name = honk(p && p.car);
  if (!name) return;
  $('#cars-who').textContent = `Horn: ${name}`;
  setTimeout(() => { if (app.screen === 'cars') renderCars(); }, 1600);
});
on('#horn-add', () => $('#horn-file').click());
on('#horn-try', () => {
  const name = sfx.memeHorn();
  if (name) $('#horn-note').textContent = `Playing: ${name}. Press Try again for the next one.`;
});
on('#horn-clear', async () => { await sfx.clearCustomHorns(); renderSettings(); });
$('#horn-file').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  let msg = '', kept = true;
  for (const f of files) {
    try { const saved = await sfx.addCustomHorn(f); if (!saved) kept = false; }
    catch (err) { msg = err.message; break; }
  }
  renderSettings();
  if (msg) $('#horn-note').textContent = msg;
  else if (!kept) $('#horn-note').textContent = 'Added for this visit. This browser would not keep them for next time.';
});

on('#tracks-go', () => startRace());
on('#pause-resume', () => pause(false));
on('#pause-restart', () => startRace());
on('#pause-quit', () => quitToHub());
on('#res-again', () => startRace());
on('#res-tracks', () => { app.paused = false; disposeSession(); startAttract(); show('tracks'); });
on('#res-hub', () => quitToHub());
on('#res-board', () => {
  const { def, race } = app.session;
  app.paused = false; disposeSession(); startAttract(); openBoard(def.id, race.laps);
});
on('#sound-toggle', () => { settings.sound = !settings.sound; sfx.setSound(settings.sound); saveSettings(); renderSettings(); });
on('#fullscreen', () => {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  } catch (e) {}
});
$$('#q-chips button').forEach((b) => b.addEventListener('click', () => {
  settings.quality = b.dataset.q; saveSettings(); renderSettings();
  loading(true, 'Applying quality');
  setTimeout(() => { startAttract(); loading(false); }, 40);
}));
$$('#laps-chips button').forEach((b) => b.addEventListener('click', (e) => {
  e.stopPropagation();
  settings.laps = Number(b.dataset.laps); saveSettings(); renderTracks();
}));
$$('.game-card.soon').forEach((b) => b.addEventListener('click', () => {
  const t = $('#hub-toast');
  t.textContent = `${b.dataset.name} is coming in a later version.`;
  t.classList.add('on');
  setTimeout(() => t.classList.remove('on'), 2200);
}));
sfx.setSound(settings.sound);

// ---------- frame loop ----------
let last = performance.now();
let perfT = 0, perfN = 0, perfSum = 0;
const STEP = 1 / 120;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  app.time += dt;
  input.pollPads();

  // Menus with a controller.
  if (app.screen === 'join') joinPads();
  else if (MENU_SCREENS.has(app.screen)) {
    for (const a of input.padMenuActions()) {
      if (a.a === 'up' || a.a === 'left') navMove(-1);
      else if (a.a === 'down' || a.a === 'right') navMove(1);
      else if (a.a === 'ok') navOk();
      else if (a.a === 'back') navBack();
      else if (a.a === 'start' && app.screen === 'pause') pause(false);
    }
  }

  const s = app.session;
  if (s) {
    let inputs = [];
    if (!s.attract && app.screen === 'race' && !app.paused) {
      inputs = app.players.map((p) => input.readDriver(p.device));
      if (inputs.some((i) => i.pause) && !app.justToggled) pause(true);
      inputs.forEach((inp, i) => {
        if (!inp.horn) return;
        const r = s.race.racers.find((o) => o.human && o.playerIndex === i);
        if (!r || r.wipe || app.time - (r._hornAt || -9) < 0.35) return;
        r._hornAt = app.time;
        const name = honk(r.car);
        if (name) r.events.push({ text: name, kind: 'cool', t: 0 });
      });
    } else if (!s.attract && app.screen === 'pause') {
      if (input.keyOnce('Escape') || input.keyOnce('KeyP')) pause(false);
    }
    const running = s.attract || (!app.paused && (app.screen === 'race' || app.screen === 'results'));
    if (running) {
      s.acc += dt;
      let steps = 0;
      while (s.acc >= STEP && steps < 8) {
        stepRace(s.race, inputs, STEP);
        // Nitro presses only count on the first sub-step.
        for (const i of inputs) i.nitro = false;
        s.acc -= STEP; steps++;
      }
      if (steps === 8) s.acc = 0;
    }
    placeCars(s, running ? dt : 0);
    s.world.updatePickups(app.time);

    if (!s.attract) {
      // Countdown beeps.
      if (s.race.state === 'countdown') {
        const c = Math.ceil(s.race.countdown - 0.6);
        if (c !== s.lastCount) { s.lastCount = c; if (c > 0 && c <= 3) sfx.beep(440, 0.16); else if (c <= 0) sfx.beep(880, 0.4); }
      }
      for (const v of s.views) {
        if (!v.hud) continue;
        const r = s.race.racers.find((o) => o.human && o.playerIndex === v.player.index);
        if (r._coins !== undefined && r.coins > r._coins && !r.wipe) sfx.coin();
        r._coins = r.coins;
        updateHud(v.hud, s.race, r, s.mini, dt, { onEvent: (e) => soundFor(e, r) });
        const eng = s.engines[v.player.index];
        if (eng) {
          const inp = inputs[v.player.index] || {};
          eng.update(Math.min(1, r.v / 88), app.paused ? 0 : inp.throttle || 0, r.boost, app.paused ? 0 : 1);
        }
      }
      document.body.classList.toggle('show-touch-hint', s.race.state === 'countdown');
      if (s.race.state === 'done' && app.screen === 'race') showResults();
    }
    renderViews(s, dt);
  }

  // Dynamic resolution keeps the frame rate smooth on slower machines.
  perfT += dt; perfN++; perfSum += dt;
  if (perfT > 2.5) {
    const avg = perfSum / perfN;
    perfT = 0; perfN = 0; perfSum = 0;
    if (avg > 1 / 42 && prScale > 0.55) { prScale = Math.max(0.55, prScale - 0.15); layout(); }
    else if (avg < 1 / 58 && prScale < 1) { prScale = Math.min(1, prScale + 0.1); layout(); }
  }
  input.endFrame();
  input.endTouchFrame();
  app.justToggled = false;
}

function soundFor(e, r) {
  const t = e.text;
  // The Tuk Turbo celebrates its takedowns with the drama zoom.
  if (t.startsWith('Takedown') && r && r.car && r.car.special) { sfx.crash(); sfx.playMeme('drama'); }
  else if (t.startsWith('Takedown') || t.startsWith('Wrecked')) sfx.crash();
  else if (t === 'Nitro!' || t === 'Perfect start!') sfx.whoosh();
  else if (t === 'Bump!' || t === 'Trade paint!') sfx.bump();
  else if (t.startsWith('+1')) sfx.coin();
  else if (t.startsWith('Finished')) { sfx.beep(660, 0.15, 'triangle'); setTimeout(() => sfx.beep(990, 0.3, 'triangle'), 150); }
  else if (t.startsWith('Lap') || t === 'Final lap') sfx.beep(740, 0.12, 'triangle', 0.1);
}

// ---------- boot ----------
input.bindTouch($('#touch'));
sfx.loadCustomHorns().then(() => { if (app.screen === 'settings') renderSettings(); });
if (input.isTouch) document.body.classList.add('touch');

function start(data) {
  if (data && data.settings) Object.assign(settings, data.settings);
  try { window.claude?.hot?.snapshot(() => ({ settings })); } catch (e) {}
  startAttract();
  initAccount(show);
  show('home');
  if (touchOnly()) $('#btn-play').textContent = 'Play';
  requestAnimationFrame((t) => { last = t; frame(t); });
}

window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
