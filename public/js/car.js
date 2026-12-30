// Builds a car from its parts: body, wheels, spoiler, paint. Local forward is +z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carKit, tagGeometry, PART } from './models.js';
import { wornLooks, dress } from './paintwork.js';

const FINISH = { gloss: [0.32, 0.15, 1], metal: [0.24, 0.85, 1], matte: [0.75, 0, 0] }; // roughness, metalness, clearcoat
const RIDE = { low: -0.1, normal: 0, high: 0.16 };

const strip = (rows, srgb) => {
  const t = new THREE.DataTexture(new Uint8Array(rows.flat()), rows.length, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};
const hex = (c) => { const v = parseInt(c.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255, 255]; };
const surfaces = {};
let lights = null;

function carMaterial({ paint, accent, rim, finish }) {
  const [rough, metal, coat] = FINISH[finish];
  // Columns follow PART: paint, accent, trim, dark, glass, head, tail, rim.
  if (!surfaces[finish]) {
    const s = [[rough, metal], [rough, metal], [0.8, 0.1], [0.65, 0.2], [0.08, 0.2], [0.3, 0], [0.3, 0], [0.25, 0.8]];
    surfaces[finish] = strip(s.map(([r, m]) => [0, r * 255, m * 255, 255]));
    surfaces[finish].userData = { shared: true };
  }
  if (!lights) {
    const off = [0, 0, 0, 255];
    lights = strip([off, off, off, off, off, [255, 240, 205, 255], [255, 8, 20, 255], off], true);
    lights.userData = { shared: true };
  }
  const map = strip([hex(paint), hex(accent), [30, 31, 40, 255], [52, 55, 70, 255], [28, 42, 66, 255], [255, 240, 205, 255], [200, 20, 40, 255], hex(rim)], true);
  return new THREE.MeshPhysicalMaterial({
    map, vertexColors: true, roughness: 1, metalness: 1, roughnessMap: surfaces[finish], metalnessMap: surfaces[finish],
    emissive: '#ffffff', emissiveMap: lights, emissiveIntensity: 1.1, clearcoat: coat, clearcoatRoughness: 0.08, envMapIntensity: 1.1,
  });
}

let tuk = null;
function tukBody() {
  if (tuk) return tuk;
  const at = (g, x, y, z, part) => tagGeometry(g.translate(x, y, z), part);
  const tub = new THREE.Shape();
  tub.moveTo(-1.7, 0.35); tub.lineTo(1.2, 0.35); tub.quadraticCurveTo(1.85, 0.4, 1.9, 0.95);
  tub.lineTo(1.7, 1.05); tub.lineTo(-1.7, 1.05); tub.lineTo(-1.7, 0.35);
  const tubGeo = new THREE.ExtrudeGeometry(tub, { depth: 1.3, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3 });
  tubGeo.translate(0, 0, -0.65).rotateY(-Math.PI / 2);
  const roof = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.95, 0.5, 1.75);
  const parts = [
    at(tubGeo, 0, 0, 0, PART.paint), at(roof, 0, 1.95, -0.1, PART.accent),
    at(new THREE.CylinderGeometry(1, 1, 0.08, 20).scale(0.95, 1, 1.75), 0, 1.95, -0.1, PART.dark),
    at(new THREE.BoxGeometry(1.3, 0.85, 0.06), 0, 1.5, 1.35, PART.glass), at(new THREE.BoxGeometry(1.4, 0.5, 0.5), 0, 1.2, -0.7, PART.trim),
    at(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 14).rotateX(Math.PI / 2), 0, 0.95, 1.98, PART.head),
  ];
  for (const x of [-0.72, 0.72]) for (const z of [1.3, -1.5]) parts.push(at(new THREE.BoxGeometry(0.08, 1.0, 0.08), x, 1.5, z, PART.dark));
  for (const x of [-0.6, 0.6]) parts.push(at(new THREE.BoxGeometry(0.28, 0.14, 0.06), x, 0.7, -1.83, PART.tail));
  for (const x of [-0.35, 0.35]) parts.push(at(new THREE.CylinderGeometry(0.13, 0.17, 0.6, 12).rotateX(Math.PI / 2), x, 0.45, -1.9, PART.rim));
  tuk = {
    geometry: mergeGeometries(parts), nose: 2, tail: -2.1, deck: 2.4, length: 4.1, width: 1.6, height: 2.45,
    wheels: [new THREE.Vector3(0, 0.45, 1.45), null, new THREE.Vector3(0.72, 0.45, -1.15), new THREE.Vector3(-0.72, 0.45, -1.15)], wheelSize: 0.86,
  };
  return tuk;
}

function softTexture(stops) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, a] of stops) grd.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.userData = { shared: true };
  return t;
}
let shared = null;
function sharedParts() {
  if (shared) return shared;
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const flame = new THREE.ConeGeometry(0.16, 1.2, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.6);
  plane.userData.shared = flame.userData.shared = true;
  shared = {
    plane, flame,
    shadow: new THREE.MeshBasicMaterial({ color: '#000', map: softTexture([[0, 0.75], [0.55, 0.55], [1, 0]]), transparent: true, opacity: 0.6, depthWrite: false }),
    flameMat: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.2, 3), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    glowTex: softTexture([[0, 0.9], [0.45, 0.35], [1, 0]]),
  };
  shared.shadow.userData.shared = shared.flameMat.userData.shared = true;
  return shared;
}

// Where the roof and doors are, for the stickers. Worked out once from the shape.
function places(body) {
  if (body.door) return;
  const p = body.geometry.attributes.position, n = body.geometry.attributes.normal;
  const roof = [0, 0, 0], height = body.height ?? 1.4;
  for (let i = 0; i < p.count; i++) if (n.getY(i) > 0.9 && p.getY(i) > height - 0.2 && Math.abs(p.getX(i)) < 0.9) { roof[0]++; roof[1] += p.getY(i); roof[2] += p.getZ(i); }
  body.roof = { y: roof[0] ? roof[1] / roof[0] : height, z: roof[0] ? roof[2] / roof[0] : 0 };
  // The middle of the painted side between the wheels.
  const wz = body.wheels.filter(Boolean).map((w) => w.z), from = Math.min(...wz) + 0.35, to = Math.max(...wz) - 0.35;
  const uv = body.geometry.attributes.uv, ix = body.geometry.index, v = [0, 1, 2].map(() => new THREE.Vector3());
  let area = 0, y = 0, z = 0;
  for (let i = 0; i < (ix ? ix.count : p.count); i += 3) {
    const at = [0, 1, 2].map((k) => (ix ? ix.getX(i + k) : i + k));
    if (uv.getX(at[0]) >= 0.125 || Math.abs(n.getX(at[0])) < 0.55) continue;
    at.forEach((k, j) => v[j].fromBufferAttribute(p, k));
    const my = (v[0].y + v[1].y + v[2].y) / 3, mz = (v[0].z + v[1].z + v[2].z) / 3;
    if (mz < from || mz > to || Math.abs(v[0].x) < body.width * 0.25) continue;
    const A = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).length();
    area += A; y += A * my; z += A * mz;
  }
  body.door = area ? { y: y / area, z: z / area } : { y: 0.7, z: (from + to) / 2 };
}
// worn: ids from looks.js. They change only how the car is drawn.
export function makeCar(look, { glow = null, worn } = {}) {
  const kit = carKit(), g = sharedParts();
  const isTuk = look.body === 'tuk';
  const body = isTuk ? tukBody() : kit.bodies[look.body];
  const car = new THREE.Group();
  const tilt = new THREE.Group(); // body roll and pitch live here
  car.add(tilt);
  const style = wornLooks(worn);
  places(body);
  const mat = carMaterial(style.rims ? { ...look, rim: style.rims.colors[0] } : look);
  dress(mat, style, body);
  if (style.glow) glow = style.glow.colors[0];
  const ride = RIDE[look.ride] || 0;

  const shell = new THREE.Mesh(body.geometry, mat);
  shell.position.y = ride;
  shell.castShadow = true;
  tilt.add(shell);
  if (look.spoiler !== 'none') {
    const sp = new THREE.Mesh(kit.spoilers[look.spoiler], mat);
    sp.position.set(0, body.deck + ride - 0.06, body.tail + 0.38);
    sp.castShadow = true;
    tilt.add(sp);
  }
  const wheels = body.wheels.map((p) => {
    const w = new THREE.Group();
    w.rotation.order = 'YXZ'; // steer first, then roll
    if (!p) return w;
    const m = new THREE.Mesh(kit.wheels[look.wheels], mat);
    if (p.x < 0) m.rotation.y = Math.PI; // rims face outward
    if (body.wheelSize) m.scale.setScalar(body.wheelSize);
    m.castShadow = true;
    w.add(m);
    w.position.copy(p);
    tilt.add(w);
    return w;
  });

  let flameMat = g.flameMat;
  if (style.flame) {
    flameMat = g.flameMat.clone();
    flameMat.userData = {};
    flameMat.color.set(style.flame.colors[0]).multiplyScalar(1.5);
  }
  const flames = [-0.35, 0.35].map((x) => {
    const f = new THREE.Mesh(g.flame, flameMat);
    f.position.set(x, 0.5 + ride, body.tail - 0.05);
    f.visible = false;
    tilt.add(f);
    return f;
  });
  // A soft contact shadow keeps the car planted, also where real shadows are off.
  const shadow = new THREE.Mesh(g.plane, g.shadow);
  shadow.scale.set(body.width * 1.5, 1, body.length * 1.3);
  shadow.position.y = 0.06;
  shadow.renderOrder = 2;
  car.add(shadow);
  if (glow) {
    const gl = new THREE.Mesh(g.plane, new THREE.MeshBasicMaterial({ color: glow, map: g.glowTex, transparent: true, opacity: style.glow ? 0.95 : 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    gl.scale.set(4.4, 1, 7.4);
    gl.position.y = 0.08;
    gl.renderOrder = 3;
    car.add(gl);
  }
  car.userData = { tilt, wheels, flames, shadow, mat, tail: body.tail };
  return car;
}

export function disposeCar(car) {
  car.traverse((o) => {
    if (!o.material || o.material.userData.shared) return;
    if (o.material.map && !o.material.map.userData.shared) o.material.map.dispose();
    o.material.dispose();
  });
}

// Spin wheels, show nitro flames and lean the body. dt in seconds.
export function animateCar(car, { speed, steer, boost, brake = 0, roll, pitch, lift = 0, t, dt }) {
  const u = car.userData;
  for (const w of u.wheels) w.rotation.x = (w.rotation.x + speed * dt / 0.525) % (Math.PI * 2);
  u.wheels[0].rotation.y = u.wheels[1].rotation.y = -steer * 0.4;
  u.tilt.rotation.z = roll;
  u.tilt.rotation.x = pitch;
  u.mat.emissiveIntensity = brake > 0.1 ? 3.5 : 1.1;
  u.shadow.visible = lift < 2;
  for (const f of u.flames) {
    f.visible = boost > 0.01;
    const k = 0.8 + Math.sin(t * 60 + f.position.x * 9) * 0.25;
    f.scale.set(1, 1, boost * k * 1.5);
  }
}
