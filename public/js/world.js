// Builds the 3D world around a track: sky, light, terrain, sea, road, barriers,
// props and pickups. Everything is generated in code, no downloaded art.
import * as THREE from 'three';
import { frameAt, pointAt } from './track.js';

const C = (c) => new THREE.Color(c);

// ---------- small noise helpers ----------
function hash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; }
  return s;
}
function smooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function mulberry(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Spatial lookup: nearest road sample to a point on the ground plane.
function makeNearest(track) {
  const cell = 40;
  const grid = new Map();
  track.samples.forEach((sm, i) => {
    const k = `${Math.floor(sm.pos.x / cell)},${Math.floor(sm.pos.z / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  return function nearest(x, z, reach = 2) {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    let best = Infinity, bi = -1;
    for (let dx = -reach; dx <= reach; dx++) for (let dz = -reach; dz <= reach; dz++) {
      const list = grid.get(`${cx + dx},${cz + dz}`);
      if (!list) continue;
      for (const i of list) {
        const p = track.samples[i].pos;
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < best) { best = d; bi = i; }
      }
    }
    return { dist: Math.sqrt(best), i: bi };
  };
}

// ---------- textures drawn on canvas ----------
function canvasTex(w, h, draw, { repeat = true, srgb = true } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function roadTexture(def) {
  return canvasTex(512, 1024, (g, w, h) => {
    g.fillStyle = def.road.base;
    g.fillRect(0, 0, w, h);
    const r = mulberry(7);
    for (let i = 0; i < 26000; i++) {
      const v = r();
      g.fillStyle = v > 0.5 ? `rgba(255,255,255,${0.03 + r() * 0.05})` : `rgba(0,0,0,${0.05 + r() * 0.08})`;
      g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
    // tyre wear lanes
    for (const x of [0.3, 0.7]) {
      const grd = g.createLinearGradient(w * (x - 0.08), 0, w * (x + 0.08), 0);
      grd.addColorStop(0, 'rgba(0,0,0,0)');
      grd.addColorStop(0.5, 'rgba(0,0,0,0.16)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(w * (x - 0.08), 0, w * 0.16, h);
    }
    g.fillStyle = def.road.line;
    g.fillRect(w * 0.035, 0, w * 0.018, h);
    g.fillRect(w * 0.947, 0, w * 0.018, h);
    for (let y = 0; y < h; y += 256) g.fillRect(w * 0.494, y, w * 0.012, 128);
    g.globalAlpha = 0.5;
    for (const x of [0.33, 0.67]) for (let y = 128; y < h; y += 256) g.fillRect(w * x - 2, y, 4, 60);
  });
}

function curbTexture() {
  return canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#f5f3ff'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e8304c'; g.fillRect(0, 0, w, h / 2);
  });
}

function chevronTexture(color) {
  return canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#10101a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = color; g.lineWidth = 18; g.lineJoin = 'miter';
    for (let i = 0; i < 3; i++) {
      const x = 50 + i * 70;
      g.beginPath(); g.moveTo(x, 18); g.lineTo(x + 40, h / 2); g.lineTo(x, h - 18); g.stroke();
    }
  }, { repeat: false });
}

function windowsTexture(night) {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = night ? '#000' : '#222';
    g.fillRect(0, 0, w, h);
    const r = mulberry(3);
    for (let y = 6; y < h - 4; y += 10) for (let x = 6; x < w - 4; x += 12) {
      if (r() < (night ? 0.42 : 0.15)) {
        const c = r();
        g.fillStyle = c < 0.6 ? '#ffd9a0' : c < 0.85 ? '#a8e6ff' : '#ff9ad0';
        g.fillRect(x, y, 7, 5);
      }
    }
  });
}

function glowTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  }, { repeat: false });
}

function checkerTexture() {
  return canvasTex(256, 64, (g, w, h) => {
    const n = 16, m = 4;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4';
      g.fillRect(i * w / n, j * h / m, w / n, h / m);
    }
  }, { repeat: false });
}

// ---------- sky ----------
function makeSky(def) {
  const s = def.sky;
  const sunDir = new THREE.Vector3(...s.sunDir).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: C(s.top) }, mid: { value: C(s.mid) }, hor: { value: C(s.horizon) },
      sunC: { value: C(s.sun) }, sunDir: { value: sunDir }, glow: { value: s.sunGlow },
      stars: { value: s.stars ? 1 : 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `
      uniform vec3 top, mid, hor, sunC, sunDir; uniform float glow, stars; varying vec3 vDir;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 c = y > 0.18 ? mix(mid, top, smoothstep(0.18, 0.75, y)) : mix(hor, mid, smoothstep(-0.02, 0.18, y));
        if (y < -0.02) c = mix(hor, hor*0.55, smoothstep(-0.02, -0.3, y));
        float sd = max(dot(d, sunDir), 0.);
        c += sunC * (pow(sd, 900.)*8. + pow(sd, 60.)*0.9*glow + pow(sd, 6.)*0.35*glow);
        if (stars > 0.5 && y > 0.05) {
          vec3 q = floor(d*420.);
          float s = h(q);
          c += vec3(step(0.9965, s)) * (0.6 + 0.4*h(q+1.)) * smoothstep(0.05, 0.35, y);
        }
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------- props ----------
function palmParts() {
  const trunk = new THREE.CylinderGeometry(0.22, 0.4, 9, 6, 4);
  trunk.translate(0, 4.5, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); pos.setX(i, pos.getX(i) + (y / 9) ** 2 * 1.4); }
  trunk.computeVertexNormals();
  const fronds = [];
  for (let i = 0; i < 7; i++) {
    const f = new THREE.ConeGeometry(0.7, 5, 4, 1);
    f.translate(0, 2.5, 0);
    f.rotateZ(-1.15 - (i % 2) * 0.2);
    f.scale(1, 1, 0.35);
    f.rotateY((i / 7) * Math.PI * 2);
    f.translate(1.4, 9, 0);
    fronds.push(f);
  }
  return { trunk, fronds: mergeGeos(fronds) };
}

function mergeGeos(list) {
  // Minimal merge for non-indexed copies of simple geometries.
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of geos) {
    g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

function instanced(geo, mat, count, { cast = true, receive = false } = {}) {
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.castShadow = cast; m.receiveShadow = receive;
  m.count = 0;
  return m;
}

function push(im, matrix, color) {
  if (im.count >= im.instanceMatrix.count) return;
  im.setMatrixAt(im.count, matrix);
  if (color) im.setColorAt(im.count, color);
  im.count++;
}

// ---------- the build ----------
export function buildWorld(def, track, renderer, quality = 'high') {
  const scene = new THREE.Scene();
  const rnd = mulberry(def.id.length * 977 + 13);
  const hw = track.halfWidth;
  const nearest = makeNearest(track);
  const night = !!def.sky.stars;

  // Sky and image-based light.
  const sky = makeSky(def);
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(makeSky(def));
  const env = pmrem.fromScene(envScene, 0.04, 1, 5000).texture;
  scene.environment = env;
  pmrem.dispose();

  scene.fog = new THREE.Fog(def.fog.color, def.fog.near, def.fog.far);

  const sunDir = new THREE.Vector3(...def.sky.sunDir).normalize();
  const lightDir = sunDir.clone();
  lightDir.y = Math.max(lightDir.y, 0.35);
  lightDir.normalize();
  const sun = new THREE.DirectionalLight(def.light.sun, def.light.sunI);
  sun.castShadow = quality !== 'low';
  const sm = quality === 'high' ? 2048 : 1024;
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera;
  sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 400;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(def.light.hemiSky, def.light.hemiGround, def.light.hemiI);
  scene.add(hemi);

  // ---- terrain ----
  const size = 3200, seg = quality === 'high' ? 220 : 150;
  const tg = new THREE.PlaneGeometry(size, size, seg, seg);
  tg.rotateX(-Math.PI / 2);
  const center = new THREE.Vector3();
  for (const sm2 of track.samples) center.add(sm2.pos);
  center.divideScalar(track.n);
  tg.translate(center.x, 0, center.z);
  const seaDir = new THREE.Vector3(...def.sea.dir).setY(0).normalize();
  const seaLevel = -1.2;
  const tp = tg.attributes.position;
  const colors = new Float32Array(tp.count * 3);
  const cLow = C(def.ground.low), cMid = C(def.ground.mid), cHigh = C(def.ground.high), cRock = C(def.ground.rock);
  const cShoulder = C(def.road.base).lerp(cMid, 0.35);
  const tmp = new THREE.Color();
  const heights = new Float32Array(tp.count);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i);
    const { dist, i: si } = nearest(x, z, 3);
    const roadY = si >= 0 ? track.samples[si].pos.y : 0;
    let n = fbm(x / 260, z / 260);
    let hill = (n - 0.35) * def.hills * 2.2 + fbm(x / 60 + 9, z / 60) * 4;
    const along = x * seaDir.x + z * seaDir.z - (center.x * seaDir.x + center.z * seaDir.z);
    const seaT = smooth(def.sea.dist - 140, def.sea.dist + 60, along);
    hill = hill * (1 - seaT) + (seaLevel - 6) * seaT;
    const near = smooth(hw + 5, hw + 70, isFinite(dist) ? dist : 999);
    let y = (roadY - 0.35) * (1 - near) + hill * near;
    if (dist < hw + 6) y = roadY - 0.35;
    // Keep the ground a little under the road out to where grid triangles can reach,
    // so a hillside never pokes through the tarmac.
    if (dist < hw + 30) y = Math.min(y, roadY - 0.6 - 0.04 * Math.max(0, dist - hw));
    heights[i] = y;
    tp.setY(i, y);
  }
  tg.computeVertexNormals();
  const tn = tg.attributes.normal;
  for (let i = 0; i < tp.count; i++) {
    const y = heights[i];
    const slope = 1 - tn.getY(i);
    const x = tp.getX(i), z = tp.getZ(i);
    const { dist } = nearest(x, z, 1);
    if (y < seaLevel + 2.5) tmp.copy(cLow);
    else tmp.copy(cMid).lerp(cHigh, smooth(10, 50, y));
    tmp.lerp(cRock, smooth(0.18, 0.4, slope));
    if (isFinite(dist)) tmp.lerp(cShoulder, 1 - smooth(hw + 2, hw + 10, dist));
    const j = 0.92 + hash(x * 0.7, z * 0.7) * 0.16;
    colors[i * 3] = tmp.r * j; colors[i * 3 + 1] = tmp.g * j; colors[i * 3 + 2] = tmp.b * j;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const terrain = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  // ---- sea ----
  const seaNormal = canvasTex(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const e = 0.6;
      const hx = fbm((x + e) / 18, y / 18) - fbm((x - e) / 18, y / 18);
      const hy = fbm(x / 18, (y + e) / 18) - fbm(x / 18, (y - e) / 18);
      const k = (y * w + x) * 4;
      img.data[k] = 128 + hx * 400; img.data[k + 1] = 128 + hy * 400; img.data[k + 2] = 255; img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  seaNormal.repeat.set(60, 60);
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
    new THREE.MeshPhysicalMaterial({ color: def.sea.color, roughness: 0.06, metalness: 0.1, normalMap: seaNormal, normalScale: new THREE.Vector2(0.35, 0.35), clearcoat: 0.6 })
  );
  sea.position.set(center.x, seaLevel, center.z);
  sea.receiveShadow = true;
  scene.add(sea);

  // ---- road ribbon, curbs, barriers ----
  const n = track.n;
  function ribbon(x0, x1, y0, y1, vScale, mat, { cast = false, sides = false } = {}) {
    const pos = new Float32Array((n + 1) * 2 * 3);
    const uv = new Float32Array((n + 1) * 2 * 2);
    const idx = [];
    const p = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      const sm2 = track.samples[i % n];
      const s = i * track.step;
      p.copy(sm2.pos).addScaledVector(sm2.right, x0); p.y += y0;
      pos.set([p.x, p.y, p.z], i * 6);
      p.copy(sm2.pos).addScaledVector(sm2.right, x1); p.y += y1;
      pos.set([p.x, p.y, p.z], i * 6 + 3);
      uv.set([0, s / vScale, 1, s / vScale], i * 4);
      if (i < n) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.castShadow = cast;
    if (sides) mat.side = THREE.DoubleSide;
    return m;
  }

  const rt = roadTexture(def);
  rt.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const roadMat = new THREE.MeshStandardMaterial({ map: rt, roughness: def.road.rough, metalness: 0.05, envMapIntensity: def.road.rough < 0.4 ? 1.6 : 0.6 });
  scene.add(ribbon(-hw, hw, 0.02, 0.02, 32, roadMat));

  const ct = curbTexture();
  ct.anisotropy = 8;
  const curbMat = new THREE.MeshStandardMaterial({ map: ct, roughness: 0.6 });
  scene.add(ribbon(-hw - 1.3, -hw, 0.06, 0.1, 4, curbMat));
  scene.add(ribbon(hw, hw + 1.3, 0.1, 0.06, 4, curbMat));

  const wall = hw + 5;
  const barrierMat = new THREE.MeshStandardMaterial({ color: night ? '#2b2f45' : '#dfe3ea', roughness: 0.35, metalness: 0.6 });
  const neonMat = new THREE.MeshStandardMaterial({ color: def.neon, emissive: def.neon, emissiveIntensity: night ? 3.2 : 1.8, roughness: 0.4 });
  for (const sgn of [-1, 1]) {
    const face = ribbon(sgn * wall, sgn * wall, 0, 0.95, 8, barrierMat.clone(), { cast: true, sides: true });
    // rotate the ribbon into a vertical wall: second edge raised instead of offset
    scene.add(face);
    const strip = ribbon(sgn * wall, sgn * wall, 0.95, 1.12, 8, neonMat, { sides: true });
    scene.add(strip);
  }

  // Start line and gantry.
  const st = frameAt(track, 0);
  const startLine = new THREE.Mesh(new THREE.PlaneGeometry(track.def.width, 3), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 }));
  startLine.rotation.set(-Math.PI / 2, 0, 0);
  const startHolder = new THREE.Group();
  startHolder.position.copy(st.pos).add(new THREE.Vector3(0, 0.04, 0));
  startHolder.rotation.y = st.heading;
  startLine.rotation.z = 0;
  startHolder.add(startLine);
  const postMat = new THREE.MeshStandardMaterial({ color: '#20222e', roughness: 0.4, metalness: 0.7 });
  for (const sgn of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 9, 0.8), postMat);
    post.position.set(sgn * (hw + 2.5), 4.5, 0);
    post.castShadow = true;
    startHolder.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(track.def.width + 6, 1.6, 1), postMat);
  beam.position.set(0, 8.6, 0);
  startHolder.add(beam);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(track.def.width + 4, 1.1), new THREE.MeshStandardMaterial({ color: '#fff', emissive: def.neon, emissiveIntensity: 2.4 }));
  banner.position.set(0, 8.6, -0.52);
  banner.rotation.y = Math.PI;
  startHolder.add(banner);
  const banner2 = banner.clone();
  banner2.position.z = 0.52; banner2.rotation.y = 0;
  startHolder.add(banner2);
  scene.add(startHolder);

  // ---- props ----
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sv = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  function groundAt(x, z) {
    // sample the terrain height by bilinear lookup on the grid
    const gx = ((x - (center.x - size / 2)) / size) * seg;
    const gz = ((z - (center.z - size / 2)) / size) * seg;
    const ix = Math.max(0, Math.min(seg - 1, Math.floor(gx)));
    const iz = Math.max(0, Math.min(seg - 1, Math.floor(gz)));
    const fx = gx - ix, fz = gz - iz;
    const row = seg + 1;
    const h00 = heights[iz * row + ix], h10 = heights[iz * row + ix + 1];
    const h01 = heights[(iz + 1) * row + ix], h11 = heights[(iz + 1) * row + ix + 1];
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  }
  function freeSpot(minD, maxD, tries = 12) {
    for (let k = 0; k < tries; k++) {
      const s = rnd() * track.length;
      const side = rnd() < 0.5 ? -1 : 1;
      const off = side * (minD + rnd() * (maxD - minD));
      pointAt(track, s, off, pv);
      const { dist } = nearest(pv.x, pv.z, 2);
      if (dist < minD - 1) continue;
      const y = groundAt(pv.x, pv.z);
      if (y < seaLevel + 0.6) continue;
      return { x: pv.x, y, z: pv.z, s, side };
    }
    return null;
  }

  const scaleQ = quality === 'high' ? 1 : 0.6;
  // Palms
  if (def.props.palms) {
    const { trunk, fronds } = palmParts();
    const count = Math.round(def.props.palms * scaleQ);
    const tm = instanced(trunk, new THREE.MeshStandardMaterial({ color: '#8a6446', roughness: 0.9, flatShading: true }), count);
    const fm = instanced(fronds, new THREE.MeshStandardMaterial({ color: night ? '#1f5a4c' : '#2f9a5c', roughness: 0.7, flatShading: true, side: THREE.DoubleSide }), count);
    for (let i = 0; i < count; i++) {
      const sp = freeSpot(hw + 9, hw + 60);
      if (!sp) continue;
      const k = 0.8 + rnd() * 0.5;
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      mtx.compose(sv.set(sp.x, sp.y - 0.2, sp.z), q, new THREE.Vector3(k, k, k));
      push(tm, mtx); push(fm, mtx);
    }
    scene.add(tm, fm);
  }
  // Pines
  if (def.props.pines) {
    const count = Math.round(def.props.pines * scaleQ);
    const cone = mergeGeos([
      new THREE.ConeGeometry(2.6, 5, 7).translate(0, 4.5, 0),
      new THREE.ConeGeometry(2.0, 4.2, 7).translate(0, 7, 0),
      new THREE.ConeGeometry(1.3, 3.4, 7).translate(0, 9.2, 0),
    ]);
    const trunk = new THREE.CylinderGeometry(0.25, 0.4, 3, 5).translate(0, 1.5, 0);
    const pm = instanced(cone, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, flatShading: true }), count);
    const ptm = instanced(trunk, new THREE.MeshStandardMaterial({ color: '#5b4030', roughness: 0.9 }), count);
    const greens = ['#2f6b3c', '#3d7d45', '#27583a', '#4b8a4a'].map(C);
    for (let i = 0; i < count; i++) {
      const sp = freeSpot(hw + 9, hw + 110);
      if (!sp) continue;
      const k = 0.7 + rnd() * 0.8;
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      mtx.compose(sv.set(sp.x, sp.y - 0.2, sp.z), q, new THREE.Vector3(k, k * (0.9 + rnd() * 0.4), k));
      push(pm, mtx, greens[i % greens.length]); push(ptm, mtx);
    }
    if (pm.instanceColor) pm.instanceColor.needsUpdate = true;
    scene.add(pm, ptm);
  }
  // Street lamps, with soft pools of light on the road at night.
  if (def.props.lamps) {
    const count = Math.round(def.props.lamps * (quality === 'low' ? 0.6 : 1));
    const pole = new THREE.CylinderGeometry(0.12, 0.18, 8, 6).translate(0, 4, 0);
    const arm = new THREE.BoxGeometry(2.4, 0.18, 0.25).translate(-1.1, 8, 0);
    const head = new THREE.BoxGeometry(1.1, 0.25, 0.5).translate(-2.1, 7.85, 0);
    const polesM = instanced(mergeGeos([pole, arm]), new THREE.MeshStandardMaterial({ color: '#3a3d4c', roughness: 0.5, metalness: 0.7 }), count);
    const headM = instanced(head, new THREE.MeshStandardMaterial({ color: '#fff', emissive: night ? '#ffd9a0' : '#fff2d8', emissiveIntensity: night ? 6 : 1.2 }), count, { cast: false });
    const poolM = night ? instanced(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#ffcf8a', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }), count, { cast: false }) : null;
    const gap = track.length / count;
    for (let i = 0; i < count; i++) {
      const s = i * gap;
      const side = i % 2 ? 1 : -1;
      const fr = frameAt(track, s);
      pointAt(track, s, side * (hw + 6.5), pv);
      q.setFromAxisAngle(up, fr.heading + (side > 0 ? Math.PI : 0));
      mtx.compose(sv.set(pv.x, fr.pos.y, pv.z), q, new THREE.Vector3(1, 1, 1));
      push(polesM, mtx); push(headM, mtx);
      if (poolM) {
        pointAt(track, s, side * (hw - 2), pv);
        q.identity();
        mtx.compose(sv.set(pv.x, fr.pos.y + 0.06, pv.z), q, new THREE.Vector3(1, 1, 1));
        push(poolM, mtx);
      }
    }
    scene.add(polesM, headM);
    if (poolM) { poolM.renderOrder = 2; scene.add(poolM); }
  }
  // City blocks with lit windows.
  if (def.props.city) {
    const count = Math.round(def.props.city * scaleQ);
    const wt = windowsTexture(night);
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const bm = instanced(box, new THREE.MeshStandardMaterial({ color: '#ffffff', map: wt, emissiveMap: wt, emissive: '#ffffff', emissiveIntensity: night ? 1.6 : 0.2, roughness: 0.4, metalness: 0.5 }), count, { cast: true, receive: true });
    const tints = ['#3b4370', '#2d3557', '#504870', '#3a5a7a', '#25304a'].map(C);
    for (let i = 0; i < count; i++) {
      const sp = freeSpot(hw + 16, hw + 190);
      if (!sp) continue;
      const w = 12 + rnd() * 18, d = 12 + rnd() * 18;
      const h = 18 + rnd() ** 2 * 110;
      const { dist } = nearest(sp.x, sp.z, 2);
      if (dist < hw + 8 + Math.max(w, d) * 0.7) continue;
      q.setFromAxisAngle(up, rnd() * Math.PI);
      mtx.compose(sv.set(sp.x, sp.y - 0.5, sp.z), q, new THREE.Vector3(w, h, d));
      push(bm, mtx, tints[i % tints.length]);
    }
    if (bm.instanceColor) bm.instanceColor.needsUpdate = true;
    // Let window texture repeat with building size: approximate with a fixed repeat.
    wt.repeat.set(3, 6);
    scene.add(bm);
  }
  // Chevrons on the outside of sharp bends.
  {
    const chev = chevronTexture(def.neon);
    const cm = instanced(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshStandardMaterial({ map: chev, emissiveMap: chev, emissive: '#ffffff', emissiveIntensity: night ? 2.2 : 1.0, side: THREE.DoubleSide }), 400, { cast: false });
    const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.4, 4).translate(0, 0.7, 0);
    const cp = instanced(postGeo, postMat, 400, { cast: false });
    for (let s = 0; s < track.length; s += 14) {
      const fr = frameAt(track, s);
      if (Math.abs(fr.kappa) < 0.0065) continue;
      const side = fr.kappa > 0 ? -1 : 1; // outside of the bend
      pointAt(track, s, side * (wall + 0.8), pv);
      q.setFromAxisAngle(up, fr.heading + Math.PI);
      const flip = new THREE.Quaternion().setFromAxisAngle(up, side > 0 ? 0 : Math.PI);
      // face the arrows toward oncoming cars and point them into the turn
      mtx.compose(sv.set(pv.x, fr.pos.y + 1.9, pv.z), q, new THREE.Vector3(side > 0 ? -1 : 1, 1, 1));
      push(cm, mtx);
      mtx.compose(sv.set(pv.x, fr.pos.y, pv.z), q, new THREE.Vector3(1, 1, 1));
      push(cp, mtx);
      void flip;
    }
    scene.add(cm, cp);
  }

  // Distant mountain ring, drawn without fog so it frames the horizon.
  {
    const segs = 160, R = 2600;
    const pos = [], col = [];
    const fogC = C(def.fog.color), baseC = C(def.ground.high).lerp(fogC, 0.55), topC = C(def.ground.rock).lerp(fogC, 0.45);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const dirx = Math.cos(a), dirz = Math.sin(a);
      const seaness = smooth(0.2, 0.7, dirx * seaDir.x + dirz * seaDir.z);
      const h = (60 + fbm(i * 0.11, 3.3) * 260) * (1 - seaness * 0.92);
      pos.push(center.x + dirx * R, -10, center.z + dirz * R, center.x + dirx * R * 0.97, h, center.z + dirz * R * 0.97);
      col.push(baseC.r, baseC.g, baseC.b, topC.r, topC.g, topC.b);
    }
    const idx = [];
    for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const mtn = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    scene.add(mtn);
  }

  // ---- pickups ----
  const coinGeo = new THREE.CylinderGeometry(0.75, 0.75, 0.16, 20).rotateX(Math.PI / 2);
  const coinMat = new THREE.MeshStandardMaterial({ color: '#ffd24a', metalness: 1, roughness: 0.25, emissive: '#ff9d00', emissiveIntensity: 0.6 });
  const nitroGeo = mergeGeos([new THREE.CylinderGeometry(0.55, 0.55, 1.5, 14), new THREE.SphereGeometry(0.55, 14, 8).translate(0, 0.75, 0), new THREE.SphereGeometry(0.55, 14, 8).translate(0, -0.75, 0)]);
  const nitroMat = new THREE.MeshStandardMaterial({ color: '#3fd8ff', emissive: '#19b8ff', emissiveIntensity: 2.4, metalness: 0.4, roughness: 0.2 });
  const ringGeo = new THREE.TorusGeometry(1.25, 0.08, 6, 24).rotateX(Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  let coinMesh = null, nitroMesh = null, ringMesh = null, pickupList = [];
  function setPickups(list) {
    pickupList = list;
    const nc = list.filter((p) => p.type === 'coin').length;
    const nn = list.length - nc;
    for (const m of [coinMesh, nitroMesh, ringMesh]) if (m) { scene.remove(m); }
    coinMesh = new THREE.InstancedMesh(coinGeo, coinMat, Math.max(1, nc));
    nitroMesh = new THREE.InstancedMesh(nitroGeo, nitroMat, Math.max(1, nn));
    ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, Math.max(1, nn));
    coinMesh.castShadow = nitroMesh.castShadow = true;
    coinMesh.frustumCulled = nitroMesh.frustumCulled = ringMesh.frustumCulled = false;
    for (const p of list) {
      const fr = frameAt(track, p.s);
      p.pos = fr.pos.clone().addScaledVector(fr.right, p.x);
    }
    scene.add(coinMesh, nitroMesh, ringMesh);
  }
  const hiddenM = new THREE.Matrix4().makeScale(0, 0, 0);
  function updatePickups(t) {
    let ci = 0, ni = 0;
    for (const p of pickupList) {
      const hidden = p.taken > 0;
      if (p.type === 'coin') {
        if (hidden) coinMesh.setMatrixAt(ci++, hiddenM);
        else {
          q.setFromAxisAngle(up, t * 3 + p.s * 0.1);
          mtx.compose(sv.set(p.pos.x, p.pos.y + 1.3 + Math.sin(t * 3 + p.s) * 0.15, p.pos.z), q, new THREE.Vector3(1, 1, 1));
          coinMesh.setMatrixAt(ci++, mtx);
        }
      } else {
        if (hidden) { nitroMesh.setMatrixAt(ni, hiddenM); ringMesh.setMatrixAt(ni++, hiddenM); }
        else {
          q.setFromAxisAngle(new THREE.Vector3(0.4, 1, 0).normalize(), t * 2 + p.s);
          mtx.compose(sv.set(p.pos.x, p.pos.y + 1.5 + Math.sin(t * 2.5 + p.s) * 0.2, p.pos.z), q, new THREE.Vector3(1, 1, 1));
          nitroMesh.setMatrixAt(ni, mtx);
          const k = 1 + ((t * 0.8 + p.s * 0.01) % 1) * 0.8;
          q.identity();
          mtx.compose(sv.set(p.pos.x, p.pos.y + 0.15, p.pos.z), q, new THREE.Vector3(k, 1, k));
          ringMesh.setMatrixAt(ni++, mtx);
        }
      }
    }
    if (coinMesh) { coinMesh.instanceMatrix.needsUpdate = true; nitroMesh.instanceMatrix.needsUpdate = true; ringMesh.instanceMatrix.needsUpdate = true; }
    if (seaNormal) seaNormal.offset.set(t * 0.004, t * 0.006);
  }

  // Move the shadow-casting sun with whoever is being drawn.
  function focus(target) {
    sun.target.position.copy(target);
    sun.position.copy(target).addScaledVector(lightDir, 160);
    sky.position.copy(target);
  }

  function dispose() {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); }
      }
    });
    env.dispose();
  }

  return { scene, sun, focus, setPickups, updatePickups, dispose, groundAt, center };
}
