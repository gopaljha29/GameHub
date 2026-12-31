// Loads the CC0 Kenney models and prepares them for fast drawing.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODIES, WHEELS, SPOILERS } from './parts.js';

export const CAR_SCALE = 1.75;
// Each car vertex belongs to one part class; a car's material looks its color up by class.
export const PART = { paint: 0, accent: 1, trim: 2, dark: 3, glass: 4, head: 5, tail: 6, rim: 7 };
const PARTS = 8;

const NATURE = ['tree_palmDetailedTall', 'tree_palmBend', 'tree_palmTall', 'tree_pineRoundA', 'tree_pineTallA_detailed', 'tree_pineDefaultB',
  'tree_oak', 'tree_detailed', 'rock_largeA', 'rock_largeC', 'rock_tallB', 'rock_tallH', 'plant_bushLarge', 'plant_bushDetailed',
  'grass_large', 'flower_redA', 'flower_yellowA', 'flower_purpleA', 'cactus_tall', 'cactus_short', 'stump_round'];
const CITY = ['building-skyscraper-a', 'building-skyscraper-b', 'building-skyscraper-c', 'building-skyscraper-d', 'building-skyscraper-e',
  'building-a', 'building-c', 'building-h', 'low-detail-building-a', 'low-detail-building-d', 'low-detail-building-g', 'low-detail-building-k', 'low-detail-building-wide-a'];
const RACING = ['grandStandCovered', 'flagCheckers', 'flagRed', 'tentLong', 'billboard', 'pitsGarage'];

const kit = { bodies: {}, wheels: {}, spoilers: {}, props: {} };

// Meshes of a loaded file with their transforms applied.
function meshesOf(gltf) {
  const out = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    let g = o.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    out.push({ name: o.name, parent: o.parent?.name || '', object: o, geometry: g, material: o.material });
  });
  return out;
}

// The kits color everything from a 16 x 4 grid of swatches.
const swatch = (uv, i) => [Math.min(15, Math.floor(uv.getX(i) * 16)), Math.min(3, Math.floor(uv.getY(i) * 4))];
function partOf(col, row, wheel) {
  if (row === 1) return wheel ? PART.rim : PART.paint;
  if (row === 3) return col <= 1 ? PART.glass : col <= 3 ? PART.head : PART.tail;
  if (col >= 12) return wheel ? PART.rim : PART.accent;
  if (col === 7 || col === 6) return wheel ? PART.rim : PART.dark;
  return PART.trim;
}

// Marks a geometry's vertices with a part class, plus soft shading toward the ground.
function setParts(geo, pick, shade = () => 1) {
  const n = geo.attributes.position.count;
  const uv = new Float32Array(n * 2), color = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) {
    const part = pick(i);
    for (let k = i; k < i + 3; k++) {
      uv[k * 2] = (part + 0.5) / PARTS; uv[k * 2 + 1] = 0.5;
      color.fill(shade(geo.attributes.position.getY(k)), k * 3, k * 3 + 3);
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geo;
}
export function tagGeometry(geo, part) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  return setParts(g, () => part);
}
function carGeometry(geo, wheel, shade) {
  const uv = geo.attributes.uv;
  const mid = { getX: (i) => (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3, getY: (i) => (uv.getY(i) + uv.getY(i + 1) + uv.getY(i + 2)) / 3 };
  const picks = [];
  for (let i = 0; i < uv.count; i += 3) picks[i] = partOf(...swatch(mid, i), wheel);
  return setParts(geo, (i) => picks[i], shade);
}

function addBody(id, gltf) {
  const parts = [], wheels = [];
  for (const m of meshesOf(gltf)) {
    const p = m.object.getWorldPosition(new THREE.Vector3()).multiplyScalar(CAR_SCALE);
    if (m.name.startsWith('wheel')) { wheels.push(p); continue; }
    if (m.name.startsWith('spoiler')) continue; // spoilers are fitted from the parts list
    m.geometry.applyMatrix4(m.object.matrixWorld).scale(CAR_SCALE, CAR_SCALE, CAR_SCALE);
    parts.push(m.geometry);
  }
  const geometry = carGeometry(mergeGeometries(parts), false, (y) => 0.55 + 0.45 * Math.min(1, Math.max(0, (y - 0.25) / 0.9)));
  // front-left, front-right, back-left, back-right
  wheels.sort((a, b) => b.z - a.z || b.x - a.x);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  // The deck is the highest point near the tail: that is where a spoiler sits.
  const pos = geometry.attributes.position;
  let deck = 0;
  for (let i = 0; i < pos.count; i++) if (pos.getZ(i) < min.z + 0.7) deck = Math.max(deck, pos.getY(i));
  kit.bodies[id] = { geometry, wheels, length: max.z - min.z, width: max.x - min.x, tail: min.z, nose: max.z, deck, height: max.y };
}

function addProp(id, gltf, city) {
  const list = [];
  for (const m of meshesOf(gltf)) {
    const g = m.geometry.applyMatrix4(m.object.matrixWorld);
    const n = g.attributes.position.count;
    const color = new Float32Array(n * 3);
    // City models: windows and glass are kept apart so they can glow at night.
    if (city) {
      const uv = g.attributes.uv;
      for (let i = 0; i < n; i++) {
        const [col, row] = swatch(uv, i);
        const c = row === 1 && col >= 8 ? [0.16, 0.42, 0.72] : col <= 1 || row === 3 ? [0.13, 0.16, 0.27] : col <= 3 ? [0.13, 0.13, 0.16] : [0.82, 0.84, 0.92];
        color.set(c, i * 3);
      }
    } else if (m.material.map) { // a printed banner keeps its picture
      g.userData.shared = m.material.userData.shared = m.material.map.userData.shared = true;
      list.push({ geometry: g, material: m.material, name: 'print' });
      continue;
    } else {
      const c = m.material.color;
      for (let i = 0; i < n; i++) color.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.deleteAttribute('uv');
    list.push({ geometry: g, name: m.material.name });
  }
  const box = new THREE.Box3();
  for (const p of list) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
  const c = box.getCenter(new THREE.Vector3());
  for (const p of list) p.geometry.translate(-c.x, -box.min.y, -c.z);
  kit.props[id] = { list, size: box.getSize(new THREE.Vector3()) };
}

let loading = null;
export function loadModels(onProgress = () => {}) {
  if (loading) return loading;
  const loader = new GLTFLoader();
  const jobs = [
    ...BODIES.filter((b) => b.id !== 'tuk').map((b) => [`cars/${b.id}.glb`, (g) => addBody(b.id, g)]),
    ...WHEELS.map((w) => [`cars/${w.id}.glb`, (g) => {
      const geo = mergeGeometries(meshesOf(g).map((m) => m.geometry.applyMatrix4(m.object.matrixWorld)));
      kit.wheels[w.id] = carGeometry(geo.scale(CAR_SCALE, CAR_SCALE, CAR_SCALE), true);
    }]),
    ...SPOILERS.filter((s) => s.id !== 'none').map((s) => [`cars/${s.id}.glb`, (g) => {
      const geo = mergeGeometries(meshesOf(g).map((m) => m.geometry.applyMatrix4(m.object.matrixWorld)));
      kit.spoilers[s.id] = carGeometry(geo.scale(CAR_SCALE, CAR_SCALE, CAR_SCALE), false);
    }]),
    ...NATURE.map((n) => [`nature/${n}.glb`, (g) => addProp(n, g)]),
    ...CITY.map((n) => [`city/${n}.glb`, (g) => addProp(n, g, true)]),
    ...RACING.map((n) => [`racing/${n}.gltf`, (g) => addProp(n, g)]),
  ];
  let done = 0;
  loading = Promise.all(jobs.map(async ([url, use]) => { use(await loader.loadAsync('models/' + url)); onProgress(++done / jobs.length); })).then(() => kit);
  return loading;
}

export const carKit = () => kit;

// One geometry for a prop, recolored by material name, ready for instancing.
const propCache = new Map();
export function propGeometry(id, palette = {}) {
  const key = id + JSON.stringify(palette);
  if (propCache.has(key)) return propCache.get(key);
  const c = new THREE.Color();
  const geos = kit.props[id].list.filter((p) => p.name !== 'print').map((p) => {
    const g = p.geometry.clone();
    if (palette[p.name]) {
      c.set(palette[p.name]);
      const a = g.attributes.color;
      for (let i = 0; i < a.count; i++) a.setXYZ(i, c.r, c.g, c.b);
    }
    return g;
  });
  const g = mergeGeometries(geos);
  g.userData.shared = true;
  propCache.set(key, g);
  return g;
}
export const propPrints = (id) => kit.props[id].list.filter((p) => p.name === 'print');
export const propSize = (id) => kit.props[id].size;
