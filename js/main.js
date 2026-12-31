// Couch Arcade hub and the Sunline Rush racer: screens, rendering and the game loop.
import * as THREE from 'three';
import { TRACKS, CAR_COLORS, CARS } from './tracks.js';
import { buildTrack, frameAt } from './track.js';
import { loadModels } from './models.js';
import { makeCar, animateCar } from './car.js';
import { buildWorld } from './world.js';
import { createRenderer } from './render.js';
import { createFx } from './fx.js';
import { createRace, stepRace, ordinal, formatTime } from './race.js';
import { track as analytics } from './analytics.js';
import { MODES, newRun, nextRace, finishStage, cutFor } from './modes.js';
import { raceCar } from './parts.js';
import { garage, loadGarage, showroom, carPicture, openBuilder, draftCar, bindBuilder, statBars } from './garage.js';
import * as input from './input.js';
import * as sfx from './audio.js';
import { initAccount, screens as accountScreens, currentPlayer, onUser, startTicket, finishRace, startEndurance, startTour, saveStage, openBoard, call } from './account.js';
import { initRewards, screens as rewardScreens, loadRewards, rewardsOn, wornNow, lookPreview, openLooks, drawTiles, playersOf, guestRace, guestEvent, setRewards, showEarned, raced, switchRewards } from './rewards.js';
import { SKILL_MODES } from './rewards-rules.js';
import { createHud, layoutHud, updateHud, makeMiniMap } from './hud.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- settings ----------
const SETTINGS_KEY = 'sunline-rush.settings';
let settings = { quality: input.isTouch ? 'medium' : 'high', sound: true, laps: 3, difficulty: 'normal', car: 'comet' };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) {}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

// ---------- renderer ----------
const canvas = $('#game');
let gfx;
try { gfx = createRenderer(canvas); } catch (e) {
  $('#nogl').hidden = false;
  throw e;
}
const { renderer } = gfx;
gfx.configure(settings.quality);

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
  mode: 'race',
  run: null, // the race series being played, see modes.js
  session: null,
  paused: false,
  time: 0,
};
const PLAYER_COLORS = [CAR_COLORS[0].paint, CAR_COLORS[1].paint, CAR_COLORS[3].paint, CAR_COLORS[4].paint];

// ---------- session: one 3D scene with a race in it ----------
function makeView(kind, player) {
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 9000);
  const v = { kind, player, camera, yaw: 0, camY: 0, shake: 0, init: false, rect: null, attractIdx: 0, attractT: 0 };
  return v;
}

function buildSession(trackIndex, humans, attract, opts = {}) {
  const def = TRACKS[trackIndex];
  const track = buildTrack(def);
  const world = buildWorld(def, track, renderer, settings.quality);
  renderer.toneMappingExposure = 1;
  const race = createRace(track, humans.map((p) => ({ name: p.label, car: p.car || CARS[0], color: p.color })), attract ? { laps: 99 } : opts);
  // The signed-in driver is always player 1.
  const driver = !attract && currentPlayer();
  if (driver) race.racers.find((r) => r.playerIndex === 0).name = driver.username;
  world.setPickups(race.pickups);
  const cars = race.racers.map((r) => {
    const car = makeCar({ ...r.car, paint: r.color }, { glow: r.human && def.sky.stars ? r.color : null, worn: !attract && r.playerIndex === 0 ? wornNow() : [] });
    world.scene.add(car);
    return car;
  });
  const fx = createFx(world.scene, settings.quality === 'low' ? 160 : 420);
  const views = [];
  if (attract) views.push(makeView('attract', null));
  else {
    humans.forEach((p) => views.push(makeView('player', p)));
    if (humans.length === 3) views.push(makeView('spectator', null));
  }
  const mini = makeMiniMap(track);
  const s = { def, track, world, race, cars, fx, views, mini, solo: !!opts.solo, attract, acc: 0, lastCount: 99, engines: [] };
  if (!attract) {
    const root = $('#hudroot');
    for (const v of views) {
      if (v.kind !== 'player') continue;
      v.hud = createHud(root, mini, { color: PLAYER_COLORS[v.player.index], label: v.player.label, index: v.player.index });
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
  if (s.solo) setupGhost(s);
  // Warm up: compile shaders now so the first frame does not stall.
  try { renderer.compile(world.scene, views[0].camera); } catch (e) {}
  return s;
}

function disposeSession() {
  const s = app.session;
  if (!s) return;
  s.world.dispose();
  for (const e of s.engines) e && e.stop();
  $('#hudroot').innerHTML = '';
  app.session = null;
}

// ---------- time trial ghost ----------
// A run is stored as pairs of distance and lateral position, ten per second.
const ghostKey = (s) => `sunline-rush.ghost.${s.def.id}.${s.race.laps}`;
function setupGhost(s) {
  s.trace = [];
  try { s.best = JSON.parse(localStorage.getItem(ghostKey(s))); } catch (e) {}
  if (!s.best) return;
  s.ghost = makeCar({ ...CARS[0], ...s.best.look });
  s.ghost.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  Object.assign(s.ghost.userData.mat, { transparent: true, opacity: 0.35, depthWrite: false });
  s.world.scene.add(s.ghost);
}
function stepGhost(s) {
  const { race } = s, me = race.racers[0], i = race.t * 10;
  if (race.state === 'racing' && !me.finished && i >= s.trace.length / 2) s.trace.push(Math.round(me.d * 10) / 10, Math.round(me.x * 100) / 100);
  if (!s.ghost) return;
  const g = s.best.trace, k = Math.min(Math.floor(i), g.length / 2 - 2), f = Math.min(1, i - k);
  const at = (o) => g[(k + 0) * 2 + o] + (g[(k + 1) * 2 + o] - g[k * 2 + o]) * f;
  const fr = frameAt(s.track, at(0), {});
  s.ghost.position.copy(fr.pos).addScaledVector(fr.right, at(1));
  s.ghost.rotation.set(-Math.asin(fr.tan.y), fr.heading, 0, 'YXZ');
  s.ghost.visible = race.state === 'racing' && s.ghost.position.distanceTo(me._pos) > 3;
}
function saveGhost(s) {
  const me = s.race.racers[0];
  if (s.best && s.best.time <= me.finishTime) return false;
  const { body, wheels, spoiler, finish, ride, accent, rim } = me.car;
  try { localStorage.setItem(ghostKey(s), JSON.stringify({ time: me.finishTime, look: { body, wheels, spoiler, finish, ride, accent, rim, paint: me.color }, trace: s.trace })); } catch (e) {}
  return true;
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
  gfx.setSize(W, H, pr);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  frameShowroom();
  if (!s) return;
  const rects = viewRects(n, W, H);
  s.views.forEach((v, i) => {
    v.rect = rects[i];
    v.camera.aspect = v.rect.w / v.rect.h;
    v.camera.updateProjectionMatrix();
    if (v.hud) layoutHud(v.hud, v.rect, n > 1);
  });
  if (s.spectatorTag && rects[3]) {
    s.spectatorTag.style.left = rects[3].x + 16 + 'px';
    s.spectatorTag.style.top = rects[3].y + 14 + 'px';
  }
}
window.addEventListener('resize', layout);

// Menus with the showroom behind them, and what they cover.
const SHOWROOM = { cars: '#cars-dock', build: '#build-form', looks: '#looks-dock' };
const roomView = { rect: null, camera: null, scene: null };
function frameShowroom() {
  const panel = SHOWROOM[app.screen];
  if (!panel) return;
  const W = window.innerWidth, H = window.innerHeight, b = $(panel).getBoundingClientRect();
  roomView.rect = { x: 0, y: 0, w: W, h: H };
  showroom(renderer).frame(W, H, b.width < W * 0.7 ? { right: W - b.left } : { bottom: H - b.top });
}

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
    r._aim = fr.heading - slip - r.steer * 0.04 - r.driftAngle * 0.35; // where the camera looks
    r._yaw = r._aim - r.driftAngle * 0.65;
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
      speed: r.v, steer: r.steer - r.drift * 1.6, boost: r.boost, brake: r.braking, lift: r.y + lift,
      roll: r.wipe ? 0 : -r.steer * 0.055 * vfrac,
      pitch: r.wipe ? 0 : -r.boost * 0.03,
      t: app.time, dt,
    });
    if (dt) s.fx.car(r, car, track, s.def.ground.low, dt);
    car.visible = r.ghost > 0 ? Math.sin(app.time * 30) > -0.3 : true;
  });
  if (dt) s.fx.update(dt);
  if (s.solo) stepGhost(s);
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
    if (!v.init) { v.yaw = r._aim; v.camY = r._pos.y + 2.8; v.init = true; }
    v.yaw = lerpAngle(v.yaw, r._aim, k);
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
  cam.position.set(r._pos.x + Math.sin(a) * dist, r._pos.y + 3 + Math.sin(v.orbit * 0.7) * 0.8, r._pos.z + Math.cos(a) * dist);
  cam.lookAt(r._pos.x, r._pos.y + 1.0, r._pos.z);
  for (const c of s.cars) c.visible = c.position.distanceTo(cam.position) > 6; // no driving through the camera
  if (cam.fov !== 50) { cam.fov = 50; cam.updateProjectionMatrix(); }
  return r._pos;
}

function renderViews(s, dt) {
  gfx.render(s.world.scene, s.views, dt, (v) => {
    s.world.focus(updateCamera(s, v, dt));
    s.fx.setPixels(v.rect.h * renderer.getPixelRatio(), v.camera.fov);
  });
}
function renderShowroom(dt) {
  const room = showroom(renderer), p = pickingPlayer();
  if (app.screen === 'looks') { drawTiles(); room.setCar(myCar(), lookPreview()); }
  else room.setCar(app.screen === 'build' ? draftCar() : { ...p.car, paint: p.color }, app.screen === 'cars' && p.index === 0 ? wornNow() : []);
  room.update(dt);
  Object.assign(roomView, { camera: room.camera, scene: room.scene });
  gfx.render(room.scene, [roomView], dt, () => {});
}

// ---------- screens ----------
const MENU_SCREENS = new Set(['auth', 'account', 'board', 'home', 'modes', 'build', 'cars', 'tracks', 'online', 'settings', 'pause', 'results', 'looks', 'medals', 'goals']);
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
  if (screen === 'modes') renderModes();
  if (screen === 'settings') renderSettings();
  frameShowroom();
  if (accountScreens[screen]) accountScreens[screen]();
  if (rewardScreens[screen]) rewardScreens[screen]();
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
  show('modes');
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
         <div class="slot-car"><img alt="" src="${carPicture(renderer, { ...CARS[0], paint: p.color })}"></div>
         <div class="hint">${input.deviceHint(p.device)}</div>`
      : `<div class="slot-top"><span class="pchip">P${i + 1}</span><span class="dev">Open</span></div>
         <div class="slot-wait">Press to join</div>
         <div class="hint">${i === 0 ? 'W or Space · ↑ or Enter · A on a controller' : 'Another keyboard side or a controller'}</div>`;
    slots.appendChild(d);
  }
  $('#join-start').textContent = app.players.length ? `Continue (${app.players.length} player${app.players.length > 1 ? 's' : ''})` : 'Play solo on keyboard';
  $('#pad-note').hidden = !input.padsBlocked();
  const pads = input.getPads().length;
  $('#pad-count').textContent = input.padsBlocked() ? '' : pads ? `${pads} controller${pads > 1 ? 's' : ''} found` : 'No controller found yet. Press a button on it to wake it.';
}

// ----- mode select -----
function renderModes() {
  $('#mode-cards').replaceChildren(...MODES.map((m) => {
    const b = document.createElement('button');
    b.className = `mode-card ${m.id}` + (m.id === app.mode ? ' default' : '');
    b.dataset.nav = '';
    b.innerHTML = `<div class="mc-name">${m.name}</div><div class="mc-blurb">${m.blurb}</div>`;
    b.addEventListener('click', () => { app.mode = m.id; startGarage(); });
    return b;
  }));
  $$('#diff-chips button').forEach((c) => c.classList.toggle('on', c.dataset.diff === settings.difficulty));
}
const modeOf = () => MODES.find((m) => m.id === app.mode);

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
    b.innerHTML = `<div class="tc-art"><img alt="" src="img/${t.id}.webp"></div>
      <div class="tc-body"><div class="tc-name">${t.name}</div><div class="tc-blurb">${t.blurb}</div>
      <div class="tc-tags"><span>${t.time}</span><span>${Math.round(buildTrackLength(t))} m</span></div></div>`;
    b.addEventListener('click', () => { app.trackIndex = i; startRun(); });
    b.addEventListener('focus', () => { app.trackIndex = i; $$('.track-card').forEach((c, k) => c.classList.toggle('sel', k === i)); });
    wrap.appendChild(b);
  });
  $('#tracks-mode').textContent = modeOf().name;
  $$('#laps-chips button').forEach((c) => c.classList.toggle('on', Number(c.dataset.laps) === settings.laps));
  $('#tracks-players').textContent = app.players.map((p) => `${p.label} ${input.deviceLabel(p.device)}`).join(' · ');
}
const lengthCache = {};
function buildTrackLength(t) {
  if (!lengthCache[t.id]) lengthCache[t.id] = buildTrack(t).length;
  return lengthCache[t.id];
}

// ----- garage -----
const allCars = () => [...CARS, ...garage.cars.map(raceCar)];
function setCar(p, car) {
  p.car = car;
  if (car.custom || !p.paintPicked) p.color = car.paint || PLAYER_COLORS[p.index];
  if (p.index === 0) { settings.car = car.id; saveSettings(); }
}
function startGarage() {
  app.pick = 0;
  app.players.forEach((p) => { if (!p.car) setCar(p, (p.index === 0 && allCars().find((c) => c.id === settings.car)) || CARS[p.index % 4]); });
  show('cars');
  focusCar();
}
function pickingPlayer() { return app.players[app.pick] || app.players[0]; }
// The first driver's car, also before anyone has joined.
function myCar() {
  const p = app.players[0], car = p?.car || allCars().find((c) => c.id === settings.car) || CARS[0];
  return { ...car, paint: car.custom ? car.paint : p?.color || car.paint || PLAYER_COLORS[0] };
}
function renderCars() {
  const p = pickingPlayer();
  if (!p) return;
  const multi = app.players.length > 1;
  $('#cars-who').textContent = multi ? `${p.label} · ${input.deviceLabel(p.device)}` : 'Garage';
  $('#cars-name').textContent = p.car.name;
  $('#cars-go').textContent = app.browsing ? 'Done' : app.pick < app.players.length - 1 ? `Next: P${app.pick + 2}` : modeOf().pick ? 'Choose track' : 'Start';
  $('#cars-edit').hidden = !p.car.custom;
  $('#cars-looks').hidden = p.index !== 0 || !rewardsOn(); // looks belong to the first driver
  $('#paint-row').hidden = !!p.car.custom; // home-built cars are painted in the builder
  $('#paint-chips').replaceChildren(...CAR_COLORS.map((c) => {
    const b = document.createElement('button');
    b.dataset.nav = '';
    b.style.setProperty('--c', c.paint);
    b.setAttribute('aria-label', 'Paint ' + (c.name || c.paint));
    b.classList.toggle('on', c.paint === p.color);
    b.addEventListener('click', () => { p.color = c.paint; p.paintPicked = true; renderCars(); });
    return b;
  }));
  const cards = allCars().map((c) => {
    const b = document.createElement('button');
    const sel = p.car.id === c.id;
    b.className = 'car-card' + (sel ? ' sel default' : '');
    b.dataset.nav = '';
    b.innerHTML = `<img alt="" src="${carPicture(renderer, { ...c, paint: c.paint || (sel ? p.color : PLAYER_COLORS[p.index]) })}">
      <div class="cc-body"><div class="cc-name">${c.name}</div><div class="cc-blurb">${c.blurb}</div>${statBars(c)}</div>`;
    b.addEventListener('click', () => {
      if (p.car.id === c.id) { carsNext(); return; } // a second tap confirms
      setCar(p, c);
      honk(c);
      renderCars();
      focusCar();
    });
    return b;
  });
  const add = document.createElement('button');
  add.className = 'car-card add';
  add.dataset.nav = '';
  add.innerHTML = '<div class="plus">+</div><div class="cc-name">Build a car</div>';
  add.addEventListener('click', () => build(null));
  $('#car-cards').replaceChildren(...cards, add);
}
function focusCar() {
  const c = $('#car-cards .car-card.sel');
  if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest', inline: 'center' }); }
}
function build(car) {
  const p = pickingPlayer();
  const ok = openBuilder(renderer, car, (built) => {
    if (built) for (const o of app.players) if (o === p || o.car.id === built.id) setCar(o, built);
    if (built === null) for (const o of app.players) if (o.car.id === car.id) setCar(o, CARS[0]); // deleted
    show('cars');
    focusCar();
  });
  if (ok) show('build');
  else { $('#cars-who').textContent = 'Your garage is full: delete a car first'; }
}
function carsNext() {
  if (app.browsing) { leaveGarage(); return; }
  if (app.pick < app.players.length - 1) { app.pick++; renderCars(); focusCar(); }
  else if (modeOf().pick) show('tracks');
  else startRun();
}
function leaveGarage() { app.browsing = false; app.players = []; show('home'); }
function carsBack() {
  if (app.browsing) leaveGarage();
  else if (app.pick > 0) { app.pick--; renderCars(); } else show('modes');
}
function honk(car) {
  if (car && car.special) return sfx.memeHorn();
  sfx.normalHorn();
  return null;
}

// ----- settings -----
function renderSettings() {
  $$('#q-chips button').forEach((c) => c.classList.toggle('on', c.dataset.q === settings.quality));
  rewardScreens.home();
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
  app.run = null;
  $('#touch').classList.remove('active');
  disposeSession();
  app.session = buildSession(app.trackIndex, [], true);
  prScale = 1;
  layout();
}

// Starts a new race, trial, tournament or endurance run.
function startRun(difficulty = settings.difficulty) {
  app.run = newRun(app.mode, { track: app.trackIndex, laps: settings.laps, difficulty, humans: app.players.length, driver: currentPlayer()?.username });
  // Endurance counts for the leaderboard when one person drives.
  if (app.mode === 'endurance') app.run.ticket = startEndurance(app.players.length > 1);
  if (app.mode === 'tour') app.run.ticket = startTour(app.run.difficulty);
  startRace();
}
function startRace() {
  const { track, opts } = nextRace(app.run);
  analytics('race_started', { track: TRACKS[track].id, mode: app.run.mode, players: app.players.length });
  loading(true, `Building ${TRACKS[track].name}`);
  show('none');
  setTimeout(() => {
    disposeSession();
    const s = app.session = buildSession(track, app.players, false, opts);
    const run = app.run;
    s.ticket = modeOf().pick ? startTicket(TRACKS[track].id, s.race.laps, run.mode, run.difficulty) : null;
    s.guest = !currentPlayer();
    s.pays = rewardsOn() && SKILL_MODES.includes(run.mode);
    if (s.guest) guestEvent('start', { mode: run.mode, track: TRACKS[track].id });
    else if (run.ticket && run.stage > 1) run.ticket.then((id) => id && call('race/next', { ticket: id })).catch(() => {});
    s.goal = run.mode === 'tour' ? `Race ${run.stage} of ${run.tracks.length}` : run.mode === 'endurance' ? `Stage ${run.stage} · finish top ${cutFor(run.stage)}`
      : run.mode === 'trial' && s.best ? `Best ${formatTime(s.best.time)}` : '';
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
  if (on) { $('#pause-restart').hidden = !modeOf().pick; show('pause'); }
  else { show('none'); app.screen = 'race'; document.body.dataset.screen = 'race'; }
}

function showResults() {
  const s = app.session, run = app.run, list = s.race.standings;
  const best = list.find((r) => r.human), one = s.race.racers.find((r) => r.playerIndex === 0);
  const stage = run.stage;
  const { title, note = '', table, rank } = finishStage(run, list);
  const cleared = run.mode === 'endurance' && run.cleared === stage;
  $('#res-title').textContent = title || (s.solo ? formatTime(best.finishTime) : best.place === 1 ? `${best.name} wins!` : app.players.length === 1 ? `${ordinal(best.place)} place, ${formatTime(best.finishTime)}` : `${best.name} finished ${ordinal(best.place)}`);
  $('#res-sub').textContent = [modeOf().name, run.mode === 'endurance' && `Stage ${stage}`, s.def.name, `${s.race.laps} laps`].filter(Boolean).join(', ');
  $('#res-note').textContent = s.solo ? (saveGhost(s) ? 'Your fastest run yet on this device. It is now the ghost to beat.' : `${(best.finishTime - s.best.time).toFixed(2)} s behind your ghost.`) : note;
  $('#res-last').textContent = table ? 'Points' : 'Takedowns';
  const rows = table ? table.map(([name, points], i) => ({ r: list.find((r) => r.name === name), n: i + 1, points })) : list.map((r) => ({ r, n: r.place }));
  $('#res-table tbody').replaceChildren(...rows.map(({ r, n, points }) => {
    const tr = document.createElement('tr');
    if (r.human) tr.className = 'me';
    const cells = [n, r.name, r.out ? 'No fuel' : r.finished ? formatTime(r.finishTime) : 'Racing', isFinite(r.bestLap) ? formatTime(r.bestLap) : '--', r.coins, points ?? r.takedowns];
    tr.append(...cells.map((c, i) => {
      const td = document.createElement('td');
      if (i === 0) td.className = 'pl';
      if (i === 1) { const dot = document.createElement('i'); dot.className = 'dot'; dot.style.background = r.color; td.append(dot); }
      td.append(String(c));
      return td;
    }));
    return tr;
  }));
  $('#res-rank').textContent = '';
  $('#res-all').open = !rewardsOn() || !!table || window.innerWidth > 700;
  raced(one.finishTime);
  analytics('race_finished', { track: s.def.id, mode: run.mode, place: one.place, seconds: Number.isFinite(one.finishTime) ? Math.round(one.finishTime) : null });
  payRace(s, run, one, { stage, cleared, cup: rank || 0 });
  $('#res-again').textContent = run.over ? (modeOf().pick ? 'Race again' : 'New run') : run.mode === 'endurance' ? 'Next stage' : 'Next race';
  $('#res-tracks').textContent = modeOf().pick ? 'Change track' : 'Change mode';
  $('#res-tracks').hidden = $('#res-board').hidden = !run.over;
  show('results');
}

// Reports a finished race and shows what it paid.
async function payRace(s, run, one, { stage, cleared, cup }) {
  const track = s.def.id, players = playersOf(s.race);
  const timeMs = Math.round((Number.isFinite(one.finishTime) ? one.finishTime : s.race.t) * 1000);
  const lapMs = Number.isFinite(one.bestLap) ? Math.round(one.bestLap * 1000) : timeMs;
  showEarned(null);
  let answer = null, error = 'This race could not be paid: the game server was not reached at the start.';
  if (modeOf().pick) answer = await finishRace(s.guest ? null : s.ticket, one, s, players);
  else if (cleared && (s.guest || app.players.length === 1)) answer = await saveStage(run.ticket, track, one, players);
  else if (!s.guest) {
    const id = await run.ticket;
    try {
      if (id && run.mode === 'tour') answer = await call('tour/race', { ticket: id, track, timeMs, players, cup });
      else if (id) answer = await call(cleared ? 'endurance/stage' : 'endurance/end', { ticket: id, track, timeMs, players, car: one.car.id });
    } catch (e) { error = e.message; }
  }
  let paid = answer?.rewards;
  if (s.guest) paid = guestRace({ mode: run.mode, track, laps: s.race.laps, difficulty: run.difficulty, players, timeMs, lapMs, stage, cleared, cup });
  setRewards(paid);
  if (app.session === s) showEarned(paid || { error });
}

// ---------- wiring buttons ----------
function on(sel, fn) { const e = $(sel); if (e) e.addEventListener('click', (ev) => { sfx.initAudio(); fn(ev); }); }
function touchOnly() { return input.isTouch && !input.getPads().length; }
function play() {
  app.players = [];
  if (touchOnly()) {
    app.players.push({ device: { type: 'touch' }, index: 0, color: PLAYER_COLORS[0], label: 'P1' });
    show('modes');
  } else show('join');
}
on('#btn-play', play);
on('#cars-looks', () => openLooks('cars'));
on('#res-garage', () => (rewardsOn() ? openLooks('results') : (quitToHub())));
on('#res-easy', () => startRun('easy'));
on('#rewards-toggle', () => switchRewards().catch((e) => { $('#rewards-note').textContent = e.message; }));
initRewards({
  show, screen: () => app.screen,
  play: (track) => { if (track >= 0) app.trackIndex = track; app.mode = 'race'; play(); },
  picture: (worn) => carPicture(renderer, myCar(), worn),
  toast: hubToast,
});
on('#btn-garage', () => {
  app.browsing = true;
  app.players = [{ device: { type: 'kb', scheme: 'all' }, index: 0, color: PLAYER_COLORS[0], label: 'P1' }];
  startGarage();
});
on('#modes-back', () => { if (touchOnly()) { app.players = []; show('home'); } else show('join'); });
on('#cars-edit', () => build(pickingPlayer().car));
$$('#diff-chips button').forEach((b) => b.addEventListener('click', () => { settings.difficulty = b.dataset.diff; saveSettings(); renderModes(); }));
bindBuilder();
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

on('#tracks-go', () => startRun());
on('#pause-resume', () => pause(false));
on('#pause-restart', () => startRun());
on('#pause-quit', () => { analytics('race_quit', { track: app.session?.def.id, mode: app.run?.mode, seconds: Math.round(app.session?.race.t || 0) }); quitToHub(); });
on('#res-again', () => { if (app.run.over) startRun(app.run.difficulty); else startRace(); });
on('#res-tracks', () => { app.paused = false; disposeSession(); startAttract(); show(modeOf().pick ? 'tracks' : 'modes'); });
on('#res-hub', () => quitToHub());
on('#res-board', () => {
  const { def, race } = app.session;
  app.paused = false; disposeSession(); startAttract(); openBoard(def.id, app.mode === 'endurance' ? 'endurance' : race.laps);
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
  setTimeout(() => { gfx.configure(settings.quality); startAttract(); loading(false); }, 40);
}));
$$('#laps-chips button').forEach((b) => b.addEventListener('click', (e) => {
  e.stopPropagation();
  settings.laps = Number(b.dataset.laps); saveSettings(); renderTracks();
}));
let hubToastTimer = 0;
function hubToast(text, ms = 5000) {
  const t = $('#hub-toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(hubToastTimer);
  hubToastTimer = setTimeout(() => t.classList.remove('on'), ms);
}
$$('.game-card.soon').forEach((b) => b.addEventListener('click', () => hubToast(`${b.dataset.name} is coming in a later version.`, 2200)));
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
  if (SHOWROOM[app.screen]) renderShowroom(dt);
  else if (s) {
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
        updateHud(v.hud, s.race, r, s.mini, dt, { onEvent: (e) => soundFor(e, r), goal: s.goal, pays: s.pays });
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
  else if (t === 'Fuel up!') sfx.coin();
  else if (t.startsWith('Out of fuel') || t === 'Low fuel!') sfx.beep(220, 0.3, 'sawtooth', 0.1);
  else if (t === 'Drift boost!' || t === 'Super drift!' || t === 'Nitro!' || t === 'Perfect start!') sfx.whoosh();
  else if (t === 'Bump!' || t === 'Trade paint!') sfx.bump();
  else if (t.startsWith('+1') || t === 'Clean lap!') sfx.coin();
  else if (t.startsWith('Finished')) { sfx.beep(660, 0.15, 'triangle'); setTimeout(() => sfx.beep(990, 0.3, 'triangle'), 150); }
  else if (t.startsWith('Lap') || t === 'Final lap') sfx.beep(740, 0.12, 'triangle', 0.1);
}

// ---------- boot ----------
input.bindTouch($('#touch'));
sfx.loadCustomHorns().then(() => { if (app.screen === 'settings') renderSettings(); });
if (input.isTouch) document.body.classList.add('touch');

async function start(data) {
  if (data && data.settings) Object.assign(settings, data.settings);
  try { window.claude?.hot?.snapshot(() => ({ settings })); } catch (e) {}
  gfx.configure(settings.quality);
  onUser(() => { loadGarage(); loadRewards(); });
  loadGarage();
  loadRewards();
  const account = initAccount(show).then(() => { if (!currentPlayer()) guestEvent('visit'); });
  try { await loadModels((k) => loading(true, `Loading the game ${Math.round(k * 100)}%`)); }
  catch (e) { $('#loading-text').textContent = 'Some game files could not be loaded. Reload the page to try again.'; throw e; }
  startAttract();
  loading(false);
  show('home');
  analytics('game_loaded', { seconds: Math.round(performance.now() / 1000) });
  if (touchOnly()) $('#btn-play').textContent = 'Play';
  requestAnimationFrame((t) => { last = t; frame(t); });
  await account;
}

window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
