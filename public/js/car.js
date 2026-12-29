// Builds a stylized sports car out of Three.js geometry. Local forward is +z.
import * as THREE from 'three';

const shared = {};

function sharedGeo() {
  if (shared.body) return shared;
  // Side profile of the body, x = length (front at -x), y = height.
  const s = new THREE.Shape();
  s.moveTo(-2.15, 0.32);
  s.lineTo(-2.28, 0.52);
  s.quadraticCurveTo(-2.25, 0.74, -1.85, 0.8);
  s.lineTo(-0.75, 0.94);
  s.lineTo(1.55, 0.98);
  s.quadraticCurveTo(2.2, 1.0, 2.28, 0.82);
  s.lineTo(2.3, 0.5);
  s.quadraticCurveTo(2.28, 0.3, 2.0, 0.28);
  s.lineTo(-2.15, 0.32);
  const width = 1.86;
  const body = new THREE.ExtrudeGeometry(s, { depth: width - 0.24, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 4, steps: 1, curveSegments: 10 });
  body.translate(0, 0, -(width - 0.24) / 2);
  body.rotateY(Math.PI / 2); // shape x -> local z (front ends up at +z)
  body.computeVertexNormals();

  const c = new THREE.Shape();
  c.moveTo(-0.8, 0.9);
  c.quadraticCurveTo(-0.35, 1.38, 0.05, 1.42);
  c.lineTo(0.95, 1.42);
  c.quadraticCurveTo(1.5, 1.36, 1.85, 0.96);
  c.lineTo(-0.8, 0.9);
  const cw = 1.42;
  const cabin = new THREE.ExtrudeGeometry(c, { depth: cw - 0.2, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3, curveSegments: 8 });
  cabin.translate(0, 0, -(cw - 0.2) / 2);
  cabin.rotateY(Math.PI / 2);

  const roof = new THREE.BoxGeometry(1.2, 0.05, 0.95);
  const tire = new THREE.CylinderGeometry(0.37, 0.37, 0.32, 20);
  tire.rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(0.25, 0.25, 0.34, 10);
  rim.rotateZ(Math.PI / 2);
  const tail = new THREE.BoxGeometry(1.5, 0.08, 0.05);
  const head = new THREE.BoxGeometry(0.42, 0.08, 0.05);
  const wing = new THREE.BoxGeometry(1.95, 0.06, 0.42);
  const strut = new THREE.BoxGeometry(0.06, 0.26, 0.16);
  const diff = new THREE.BoxGeometry(1.4, 0.14, 0.3);
  const flame = new THREE.ConeGeometry(0.13, 1.1, 10, 1, true);
  flame.rotateX(-Math.PI / 2);
  flame.translate(0, 0, -0.55);
  const glow = new THREE.PlaneGeometry(3.4, 6.2);
  glow.rotateX(-Math.PI / 2);
  Object.assign(shared, { body, cabin, roof, tire, rim, tail, head, wing, strut, diff, flame, glow });

  shared.tireMat = new THREE.MeshStandardMaterial({ color: '#111116', roughness: 0.9 });
  shared.rimMat = new THREE.MeshStandardMaterial({ color: '#c9ced8', metalness: 1, roughness: 0.25 });
  shared.glassMat = new THREE.MeshPhysicalMaterial({ color: '#0d1222', metalness: 0.3, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02 });
  shared.darkMat = new THREE.MeshStandardMaterial({ color: '#15131c', roughness: 0.6, metalness: 0.4 });
  shared.tailMat = new THREE.MeshStandardMaterial({ color: '#ff2850', emissive: '#ff2050', emissiveIntensity: 4 });
  shared.headMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#eaf4ff', emissiveIntensity: 3 });
  shared.flameMat = new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  return shared;
}

// A soft round light pool for the underglow (a plain plane read as a flat box).
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(cv);
  return glowTex;
}

// Shape tweaks for each car in the garage.
const MODELS = {
  gt: { scale: [1, 1, 1], wing: 1 },
  bolt: { scale: [0.93, 0.9, 0.9], wing: 0.7 },
  brute: { scale: [1.1, 1.1, 1.06], wing: 0 },
  drift: { scale: [1.06, 0.94, 1.0], wing: 1.35 },
};

export function makeCar(paint, { glowColor = null, model = 'gt' } = {}) {
  if (model === 'tuk') return makeTuk(paint, { glowColor });
  const m = MODELS[model] || MODELS.gt;
  const g = sharedGeo();
  const car = new THREE.Group();
  const tilt = new THREE.Group(); // body roll and pitch live here
  car.add(tilt);
  const paintMat = new THREE.MeshPhysicalMaterial({ color: paint, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 });

  const body = new THREE.Mesh(g.body, paintMat);
  body.castShadow = true;
  tilt.add(body);
  const cabin = new THREE.Mesh(g.cabin, g.glassMat);
  cabin.castShadow = true;
  tilt.add(cabin);
  const roof = new THREE.Mesh(g.roof, paintMat);
  roof.position.set(0, 1.5, -0.45);
  tilt.add(roof);

  const tail = new THREE.Mesh(g.tail, g.tailMat);
  tail.position.set(0, 0.78, -2.44);
  tilt.add(tail);
  for (const x of [-0.6, 0.6]) {
    const h = new THREE.Mesh(g.head, g.headMat);
    h.position.set(x, 0.62, 2.41);
    tilt.add(h);
  }
  const wing = new THREE.Mesh(g.wing, g.darkMat);
  wing.position.set(0, 1.28, -1.95);
  wing.castShadow = true;
  if (m.wing) {
    wing.scale.set(1, 1, m.wing);
    tilt.add(wing);
    for (const x of [-0.6, 0.6]) {
      const st = new THREE.Mesh(g.strut, g.darkMat);
      st.position.set(x, 1.12, -1.95);
      tilt.add(st);
    }
  }
  const diff = new THREE.Mesh(g.diff, g.darkMat);
  diff.position.set(0, 0.36, -2.3);
  tilt.add(diff);

  const wheels = [];
  for (const [x, z] of [[-0.86, 1.42], [0.86, 1.42], [-0.86, -1.38], [0.86, -1.38]]) {
    const w = new THREE.Group();
    w.position.set(x, 0.37, z);
    const t = new THREE.Mesh(g.tire, g.tireMat);
    t.castShadow = true;
    const r = new THREE.Mesh(g.rim, g.rimMat);
    w.add(t, r);
    tilt.add(w);
    wheels.push(w);
  }

  const flames = [];
  for (const x of [-0.42, 0.42]) {
    const f = new THREE.Mesh(g.flame, g.flameMat);
    f.position.set(x, 0.38, -2.42);
    f.visible = false;
    tilt.add(f);
    flames.push(f);
  }

  addGlow(tilt, g, glowColor);
  tilt.scale.set(...m.scale);
  car.userData = { tilt, wheels, flames, paintMat };
  return car;
}

function addGlow(tilt, g, glowColor) {
  if (!glowColor) return;
  const gm = new THREE.MeshBasicMaterial({ color: glowColor, map: glowTexture(), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const gl = new THREE.Mesh(g.glow, gm);
  gl.position.y = 0.08;
  gl.renderOrder = 3;
  tilt.add(gl);
}

// Tuk Turbo: a three-wheeled auto-rickshaw with a rocket kit.
function makeTuk(paint, { glowColor }) {
  const g = sharedGeo();
  const car = new THREE.Group();
  const tilt = new THREE.Group();
  car.add(tilt);
  const paintMat = new THREE.MeshPhysicalMaterial({ color: paint, metalness: 0.3, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: '#ffd21f', roughness: 0.5, side: THREE.DoubleSide });
  const blackMat = new THREE.MeshStandardMaterial({ color: '#17161d', roughness: 0.6 });
  const chromeMat = g.rimMat;
  const add = (geo, mat, x, y, z, cast = true) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = cast; tilt.add(o); return o; };

  // Lower tub, tapering to the nose.
  const tub = new THREE.Shape();
  tub.moveTo(-1.7, 0.35); tub.lineTo(1.2, 0.35); tub.quadraticCurveTo(1.85, 0.4, 1.9, 0.95);
  tub.lineTo(1.7, 1.05); tub.lineTo(-1.7, 1.05); tub.lineTo(-1.7, 0.35);
  const tubGeo = new THREE.ExtrudeGeometry(tub, { depth: 1.3, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3 });
  tubGeo.translate(0, 0, -0.65);
  tubGeo.rotateY(-Math.PI / 2); // nose toward +z
  add(tubGeo, paintMat, 0, 0, 0);
  // Rounded canopy roof.
  const roofGeo = new THREE.CylinderGeometry(0.85, 0.85, 3.0, 16, 1, false, -Math.PI / 2, Math.PI);
  roofGeo.rotateX(-Math.PI / 2); // axis along the car, curved side up
  roofGeo.scale(1, 0.55, 1);
  add(roofGeo, canopyMat, 0, 2.0, -0.15);
  // Windscreen and pillars.
  add(new THREE.BoxGeometry(1.3, 0.85, 0.06), g.glassMat, 0, 1.55, 1.35);
  for (const x of [-0.72, 0.72]) for (const z of [1.3, -1.55]) add(new THREE.BoxGeometry(0.08, 1.0, 0.08), blackMat, x, 1.55, z);
  add(new THREE.BoxGeometry(1.5, 0.08, 0.5), blackMat, 0, 1.05, -0.6); // seat back
  // Headlight on the nose and tail lights.
  add(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 14).rotateX(Math.PI / 2), g.headMat, 0, 1.0, 1.95, false);
  for (const x of [-0.6, 0.6]) add(new THREE.BoxGeometry(0.28, 0.1, 0.05), g.tailMat, x, 0.7, -1.82, false);
  // Twin rocket exhausts.
  for (const x of [-0.35, 0.35]) add(new THREE.CylinderGeometry(0.13, 0.16, 0.6, 12).rotateX(Math.PI / 2), chromeMat, x, 0.45, -1.9);

  const wheels = [];
  for (const [x, z] of [[0, 1.45], [-0.78, -1.15], [0.78, -1.15]]) {
    const w = new THREE.Group();
    w.position.set(x, 0.33, z);
    const t = new THREE.Mesh(g.tire, g.tireMat);
    t.scale.set(0.8, 0.9, 0.9);
    t.castShadow = true;
    const r = new THREE.Mesh(g.rim, g.rimMat);
    r.scale.set(0.8, 0.9, 0.9);
    w.add(t, r);
    tilt.add(w);
    wheels.push(w);
  }
  // Only the front wheel steers; keep the list shape the animator expects.
  const ghost = new THREE.Group();
  const steerWheels = [wheels[0], ghost, wheels[1], wheels[2]];

  const flames = [];
  for (const x of [-0.35, 0.35]) {
    const f = new THREE.Mesh(g.flame, g.flameMat);
    f.position.set(x, 0.45, -2.2);
    f.visible = false;
    tilt.add(f);
    flames.push(f);
  }
  addGlow(tilt, g, glowColor);
  car.userData = { tilt, wheels: steerWheels, flames, paintMat };
  return car;
}

// Spin wheels, show nitro flames and lean the body. dt in seconds.
export function animateCar(car, { speed, steer, boost, roll, pitch, t, dt }) {
  const u = car.userData;
  for (const w of u.wheels) w.rotation.x += speed * dt / 0.37;
  u.wheels[0].rotation.y = u.wheels[1].rotation.y = steer * 0.35;
  u.tilt.rotation.z = roll;
  u.tilt.rotation.x = pitch;
  for (const f of u.flames) {
    f.visible = boost > 0.01;
    const k = 0.8 + Math.sin(t * 60 + f.position.x * 9) * 0.25;
    f.scale.set(1, 1, boost * k * 1.4);
  }
}
