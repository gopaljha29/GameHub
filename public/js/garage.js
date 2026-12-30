// The garage: saved cars, the 3D showroom behind the menus, car pictures and the car builder.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeCar, disposeCar, animateCar } from './car.js';
import { BODIES, WHEELS, SPOILERS, FINISHES, RIDES, PAINTS, TUNES, TUNE_POINTS, TUNE_MAX, MAX_CUSTOM_CARS, newCar, cleanCar, raceCar } from './parts.js';
import { lookOf } from './looks.js';
import { call, currentPlayer } from './account.js';

const $ = (s) => document.querySelector(s);
const KEY = 'sunline-rush.garage';

// ---------- saved cars ----------
// Guests keep their cars in this browser, signed-in drivers on the server.
export const garage = { cars: [] };
function guestCars() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]').map(cleanCar).filter(Boolean).slice(0, MAX_CUSTOM_CARS); } catch (e) { return []; }
}
export async function loadGarage() {
  if (!currentPlayer()) { garage.cars = guestCars(); return; }
  try {
    garage.cars = (await call('garage')).cars.map(cleanCar).filter(Boolean);
    // A new profile takes over the cars built before signing in.
    if (!garage.cars.length && guestCars().length) { garage.cars = guestCars(); await store(); }
  } catch (e) { garage.cars = []; }
}
async function store() {
  if (currentPlayer()) await call('garage', { cars: garage.cars });
  else localStorage.setItem(KEY, JSON.stringify(garage.cars));
}
async function change(cars) {
  const old = garage.cars;
  garage.cars = cars;
  try { await store(); } catch (e) { garage.cars = old; throw e; }
}

// ---------- showroom ----------
let room = null;
export function showroom(renderer) {
  if (room) return room;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#171233');
  scene.fog = new THREE.Fog('#171233', 16, 42);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.75;
  pm.dispose();
  const key = new THREE.DirectionalLight('#fff1dc', 2.6);
  key.position.set(5, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(1024);
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 25 });
  key.shadow.normalBias = 0.03;
  const rimA = new THREE.DirectionalLight('#ff5fb0', 2.2), rimB = new THREE.DirectionalLight('#3ec8ff', 2);
  rimA.position.set(-8, 4, -6); rimB.position.set(8, 3, -7);
  scene.add(key, rimA, rimB);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#2a2354', roughness: 0.42, metalness: 0.2 }));
  floor.receiveShadow = true;
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 4.1, 0.16, 64).translate(0, 0.08, 0), new THREE.MeshStandardMaterial({ color: '#3b3370', roughness: 0.35, metalness: 0.4 }));
  plate.receiveShadow = true;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(4.05, 0.045, 8, 96).rotateX(Math.PI / 2).translate(0, 0.17, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.7, 1.8) }));
  const table = new THREE.Group();
  table.position.y = 0.16;
  scene.add(floor, plate, ring, table);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  let car = null, shown = '', spin = 0.6, drag = null, t = 0;
  let boost = 0;
  function setCar(look, worn = []) {
    boost = worn.some((id) => lookOf(id)?.slot === 'flame') ? 1 : 0; // a flame needs the nitro on
    const k = JSON.stringify([look, worn]);
    if (k === shown) return;
    shown = k;
    if (car) { table.remove(car); disposeCar(car); }
    car = makeCar(look, { worn });
    table.add(car);
  }
  // The menu covers part of the screen, so the car is centered in what is left.
  function frame(W, H, cover) {
    camera.aspect = W / H;
    const freeW = W - (cover.right || 0), freeH = H - (cover.bottom || 0) - (cover.top || 0);
    const fit = Math.max(1, 1.45 / (freeW / freeH)) * (H / freeH);
    camera.position.set(0, 1.2 + 1.7 * fit, 11 * fit);
    camera.lookAt(0, 0.85, 0);
    camera.setViewOffset(W, H, (cover.right || 0) / 2, ((cover.bottom || 0) - (cover.top || 0)) / 2, W, H);
    camera.updateProjectionMatrix();
  }
  function update(dt) {
    t += dt;
    if (!drag) spin += dt * 0.35;
    table.rotation.y = plate.rotation.y = spin;
    if (car) animateCar(car, { speed: 0, steer: Math.sin(t * 0.8) * 0.6, boost, roll: 0, pitch: 0, t, dt });
  }
  const canvas = renderer.domElement;
  for (const el of [canvas, ...document.querySelectorAll('.turn-area')]) {
    el.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, spin }; el.setPointerCapture?.(e.pointerId); });
    el.addEventListener('pointermove', (e) => { if (drag) spin = drag.spin + (e.clientX - drag.x) * 0.012; });
    for (const up of ['pointerup', 'pointercancel']) el.addEventListener(up, () => { drag = null; });
  }
  room = { scene, camera, setCar, frame, update };
  return room;
}

// ---------- car pictures ----------
const pictures = new Map();
export function carPicture(renderer, look, worn = []) {
  const { body, wheels, spoiler, finish, ride, paint, accent, rim } = look;
  const k = [body, wheels, spoiler, finish, ride, paint, accent, rim, ...worn].join();
  if (pictures.has(k)) return pictures.get(k);
  const { scene } = showroom(renderer);
  const studio = new THREE.Scene();
  studio.environment = scene.environment;
  studio.environmentIntensity = 0.6;
  const sun = new THREE.DirectionalLight('#fff', 1.5);
  sun.position.set(4, 8, 5);
  const car = makeCar(look, { worn });
  // Flames are seen from behind.
  if (worn.some((id) => lookOf(id).slot === 'flame')) { car.rotation.y = 2.2; animateCar(car, { speed: 0, steer: 0, boost: 1, roll: 0, pitch: 0, t: 0, dt: 0 }); }
  else car.rotation.y = 0.75;
  studio.add(sun, car);
  if (car.rotation.y === 2.2) car.position.x = 0.7;
  // A look fills its small tile, seen a little from above.
  const cam = new THREE.PerspectiveCamera(worn.length ? 13.5 : 19, 16 / 9, 0.1, 60);
  cam.position.set(0, worn.length ? 6.5 : 4, 14); cam.lookAt(0, 0.95, 0);
  // Draw on the game canvas at picture size and copy it before the next frame.
  const w = 288, h = 162, pr = renderer.getPixelRatio(), size = renderer.getSize(new THREE.Vector2());
  const tone = renderer.toneMapping, clear = renderer.getClearColor(new THREE.Color());
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.setRenderTarget(null);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor('#2b2458');
  renderer.clear();
  renderer.render(studio, cam);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(renderer.domElement, 0, 0);
  renderer.toneMapping = tone;
  renderer.setClearColor(clear);
  renderer.setPixelRatio(pr);
  renderer.setSize(size.x, size.y, false);
  disposeCar(car);
  sun.dispose();
  const url = cv.toDataURL('image/webp', 0.85);
  pictures.set(k, url);
  return url;
}

// ---------- builder ----------
let draft = null, isNew = false, done = () => {}, gl = null;
export function openBuilder(renderer, car, onDone) {
  gl = renderer;
  done = onDone;
  isNew = !car;
  if (isNew && garage.cars.length >= MAX_CUSTOM_CARS) return false;
  draft = car ? cleanCar(car) : newCar();
  if (isNew) for (let n = 1; garage.cars.some((c) => c.name === draft.name); n++) draft.name = `My car ${n + 1}`;
  $('#build-name').value = draft.name;
  $('#build-msg').textContent = '';
  $('#build-delete').hidden = isNew;
  $('#build-delete').textContent = 'Delete';
  renderBuilder();
  return true;
}
export const draftCar = () => draft;

const percent = (v, lo, hi) => Math.round(Math.max(0.06, Math.min(1, (v - lo) / (hi - lo))) * 100);
export function statBars(car) {
  return [['Speed', car.top, 0.94, 1.06], ['Accel', car.acc, 0.8, 1.28], ['Grip', car.grip, 0.84, 1.22], ['Weight', car.mass, 0.6, 1.65]]
    .map(([n, v, lo, hi]) => `<div class="stat">${n}<i><b style="width:${percent(v, lo, hi)}%"></b></i></div>`).join('');
}

function renderBuilder() {
  const root = $('#build-parts');
  const at = document.activeElement?.dataset?.k;
  const picks = (title, field, list, picture) => `<div class="field">${title}</div><div class="${picture ? 'body-grid' : 'chips'}">` + list.map((o) =>
    `<button type="button" data-nav data-k="${field}:${o.id}" class="${draft[field] === o.id ? 'on' : ''}" aria-pressed="${draft[field] === o.id}">${picture ? `<img alt="" src="${carPicture(gl, { ...newCar(), spoiler: 'none', paint: '#1ea7ff', body: o.id })}">` : ''}${o.name}</button>`).join('') + '</div>';
  const colors = (title, field) => `<div class="field">${title}</div><div class="chips paints">` + PAINTS.map((c) =>
    `<button type="button" data-nav data-k="${field}:${c}" style="--c:${c}" aria-label="${title} ${c}" aria-pressed="${draft[field] === c}" class="${draft[field] === c ? 'on' : ''}"></button>`).join('') + '</div>';
  const left = TUNE_POINTS - draft.tune.reduce((a, b) => a + b, 0);
  root.innerHTML = picks('Body', 'body', BODIES, true) + colors('Paint', 'paint') + colors('Second color', 'accent') + picks('Finish', 'finish', FINISHES)
    + picks('Wheels', 'wheels', WHEELS) + colors('Rims', 'rim') + picks('Spoiler', 'spoiler', SPOILERS) + picks('Ride height', 'ride', RIDES)
    + `<div class="field">Tuning · ${left} point${left === 1 ? '' : 's'} left</div>`
    + TUNES.map((t, i) => `<div class="tune"><span>${t.name}</span><button type="button" data-nav data-k="tune:${i}:-1" aria-label="Less ${t.name}" ${draft.tune[i] <= 0 ? 'disabled' : ''}>−</button>
      <span class="pips">${Array.from({ length: TUNE_MAX }, (_, k) => `<i class="${k < draft.tune[i] ? 'on' : ''}"></i>`).join('')}</span>
      <button type="button" data-nav data-k="tune:${i}:1" aria-label="More ${t.name}" ${draft.tune[i] >= TUNE_MAX || !left ? 'disabled' : ''}>+</button></div>`).join('')
    + `<div class="build-stats">${statBars(raceCar(draft))}</div>`;
  if (at) root.querySelector(`[data-k="${at}"]`)?.focus({ preventScroll: true });
}

export function bindBuilder() {
  $('#build-parts').addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (!k) return;
    const [field, value, by] = k.split(':');
    if (field === 'tune') draft.tune[value] += Number(by); else draft[field] = value;
    renderBuilder();
  });
  $('#build-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    draft.name = $('#build-name').value.trim();
    const car = cleanCar(draft);
    if (!car) { $('#build-msg').textContent = 'Give your car a name: letters, numbers, spaces, - or _, up to 16.'; return; }
    try { await change(isNew ? [...garage.cars, car] : garage.cars.map((c) => (c.id === car.id ? car : c))); done(raceCar(car)); }
    catch (err) { $('#build-msg').textContent = err.message; }
  });
  $('#build-delete').addEventListener('click', async (e) => {
    if (e.target.textContent === 'Delete') { e.target.textContent = 'Really delete?'; return; }
    try { await change(garage.cars.filter((c) => c.id !== draft.id)); done(null); } catch (err) { $('#build-msg').textContent = err.message; }
  });
  $('#build-back').addEventListener('click', () => done());
}
