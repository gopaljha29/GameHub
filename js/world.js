// Builds the 3D world around a track: sky, light, terrain, sea, road, scenery and pickups.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { frameAt, pointAt } from './track.js';
import { propGeometry, propPrints, propSize } from './models.js';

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
    // Two calm tones in wide bands: they rush past and make speed easy to read.
    g.fillStyle = def.road.base; g.fillRect(0, 0, w, h);
    g.fillStyle = def.road.band; g.fillRect(0, 0, w, h / 2);
    const r = mulberry(7);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      g.fillRect(r() * w, r() * h, 1 + r() * 2, 2 + r() * 5);
    }
    for (const x of [0.3, 0.7]) { // tyre wear
      const grd = g.createLinearGradient(w * (x - 0.09), 0, w * (x + 0.09), 0);
      grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(0,0,0,0.13)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(w * (x - 0.09), 0, w * 0.18, h);
    }
    g.fillStyle = def.road.line;
    g.fillRect(w * 0.03, 0, w * 0.022, h); g.fillRect(w * 0.948, 0, w * 0.022, h);
    for (const x of [0.34, 0.66]) for (let y = 0; y < h; y += 256) g.fillRect(w * x - 4, y + 40, 8, 130);
  });
}

function curbTexture() {
  return canvasTex(32, 128, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.fillStyle = '#f0344f'; g.fillRect(0, 0, w, h / 2); });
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
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
    uniforms: {
      top: { value: C(s.top) }, mid: { value: C(s.mid) }, hor: { value: C(s.horizon) }, sunC: { value: C(s.sun) },
      cloudA: { value: C(s.cloud) }, cloudB: { value: C(s.cloudDark) }, amount: { value: s.clouds },
      sunDir: { value: new THREE.Vector3(...s.sunDir).normalize() }, glow: { value: s.sunGlow }, stars: { value: s.stars ? 1 : 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `
      uniform vec3 top, mid, hor, sunC, sunDir, cloudA, cloudB; uniform float glow, stars, amount; varying vec3 vDir;
      float h3(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
      float h2(vec2 p){ p = fract(p*vec2(123.34, 345.45)); p += dot(p, p+34.345); return fract(p.x*p.y); }
      float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.07+7.3; a*=.42; } return s; }
      void main(){
        vec3 d = normalize(vDir); float y = d.y;
        vec3 c = y > 0.22 ? mix(mid, top, smoothstep(0.22, 0.85, y)) : mix(hor, mid, smoothstep(-0.02, 0.22, y));
        if (y < -0.02) c = mix(hor, hor*0.6, smoothstep(-0.02, -0.3, y));
        float sd = max(dot(d, sunDir), 0.);
        vec3 light = sunC * (pow(sd, 60.)*0.55*glow + pow(sd, 7.)*0.3*glow);
        if (stars > 0.5 && y > 0.03) { vec3 q = floor(d*620.); float s = h3(q); c += vec3(step(0.9985, s)) * 1.4 * (0.5+0.5*h3(q+1.)) * smoothstep(0.03, 0.3, y); }
        c += light + sunC * smoothstep(0.9982, 0.9988, sd) * 6.;
        // Rounded cloud banks, lit from the side of the sun.
        if (y > 0.015) {
          vec2 p = d.xz / (y + 0.3) * vec2(1.5, 1.1);
          float n = fbm(p*1.6), lit = fbm(p*1.6 + normalize(sunDir.xz + 1e-3)*0.16);
          float k = smoothstep(0.98 - amount, 1.12 - amount, n + 0.16);
          vec3 cc = mix(mix(cloudB, cloudA, .35), cloudA, smoothstep(-0.05, 0.07, n - lit + 0.02)) + light*0.8;
          c = mix(c, cc, k * smoothstep(0.015, 0.14, y) * 0.9);
        }
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), mat);
}

// The sky is drawn once into a cube map, then used as background and as the light for reflections.
function bakeSky(def, renderer, size) {
  const holder = new THREE.Scene();
  const sky = makeSky(def);
  holder.add(sky);
  const cube = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const auto = renderer.autoClear;
  renderer.autoClear = true;
  new THREE.CubeCamera(1, 200, cube).update(renderer, holder);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromCubemap(cube.texture);
  renderer.autoClear = auto;
  pmrem.dispose();
  sky.geometry.dispose(); sky.material.dispose();
  return { background: cube.texture, env: env.texture, dispose() { cube.dispose(); env.dispose(); } };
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
  const own = []; // things to free that are not in the scene

  const sky = bakeSky(def, renderer, quality === 'high' ? 1536 : 768);
  own.push(sky);
  scene.background = sky.background;
  scene.environment = sky.env;
  scene.environmentIntensity = night ? 1.2 : 0.7;
  scene.fog = new THREE.Fog(def.fog.color, def.fog.near, def.fog.far);

  const lightDir = new THREE.Vector3(...def.sky.sunDir).normalize();
  lightDir.y = Math.max(lightDir.y, 0.42);
  lightDir.normalize();
  const sun = new THREE.DirectionalLight(def.light.sun, def.light.sunI);
  sun.castShadow = quality !== 'low';
  const reach = quality === 'high' ? 85 : 60;
  sun.shadow.mapSize.setScalar(quality === 'high' ? 2048 : 1024);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 420 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(def.light.hemiSky, def.light.hemiGround, def.light.hemiI));

  // ---- terrain ----
  const size = 3200, seg = quality === 'high' ? 220 : 150;
  const tg = new THREE.PlaneGeometry(size, size, seg, seg);
  tg.rotateX(-Math.PI / 2);
  const center = new THREE.Vector3();
  for (const sm2 of track.samples) center.add(sm2.pos);
  center.divideScalar(track.n);
  tg.translate(center.x, 0, center.z);
  const seaDir = new THREE.Vector3(...(def.sea ? def.sea.dir : [1, 0, 0])).setY(0).normalize();
  const seaLevel = def.sea ? -1.2 : -1000; // inland tracks have none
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
    const seaT = def.sea ? smooth(def.sea.dist - 140, def.sea.dist + 60, along) : 0;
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
  let seaNormal = null;
  if (def.sea) {
    seaNormal = canvasTex(256, 256, (g, w, h) => {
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
      new THREE.MeshStandardMaterial({ color: def.sea.color, roughness: 0.12, metalness: 0.25, normalMap: seaNormal, normalScale: new THREE.Vector2(0.4, 0.4) }),
    );
    sea.position.set(center.x, seaLevel, center.z);
    scene.add(sea);
  }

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
        idx.push(a, b, c, b, d, c);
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
  rt.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // A whole number of bands per lap, so the pattern has no seam at the start line.
  const bandLen = track.length / Math.round(track.length / 36);
  scene.add(ribbon(-hw, hw, 0.02, 0.02, bandLen, new THREE.MeshStandardMaterial({ map: rt, roughness: def.road.rough, metalness: 0.05, envMapIntensity: def.road.rough < 0.5 ? 1.5 : 0.5 })));
  const ct = curbTexture();
  ct.anisotropy = 4;
  const curbMat = new THREE.MeshStandardMaterial({ map: ct, roughness: 0.6 });
  const curbLen = track.length / Math.round(track.length / 5);
  scene.add(ribbon(-hw - 1.4, -hw, 0.1, 0.06, curbLen, curbMat), ribbon(hw, hw + 1.4, 0.06, 0.1, curbLen, curbMat));

  const wall = hw + 5;
  const railMat = new THREE.MeshStandardMaterial({ color: night ? '#3a4070' : '#ffffff', roughness: 0.4, metalness: 0.3 });
  const neonMat = new THREE.MeshStandardMaterial({ color: def.neon, emissive: def.neon, emissiveIntensity: night ? 3 : 0.9, roughness: 0.4 });
  for (const sgn of [-1, 1]) {
    scene.add(ribbon(sgn * wall, sgn * wall, 0.45, 0.95, 8, railMat, { cast: true, sides: true }));
    scene.add(ribbon(sgn * wall, sgn * wall, 0.95, 1.12, 8, neonMat, { sides: true }));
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


  // ---- scenery ----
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


  // Copies of one model are drawn together, split into map cells so off-screen cells are skipped.
  const CELL = 420;
  const batches = new Map();
  function place(key, geo, mat, x, y, z, turn, scale, options = {}) {
    const k = `${key}|${Math.floor(x / CELL)}|${Math.floor(z / CELL)}`;
    if (!batches.has(k)) batches.set(k, { geo, mat, options, list: [] });
    batches.get(k).list.push(new THREE.Matrix4().compose(sv.set(x, y, z), q.setFromAxisAngle(up, turn), new THREE.Vector3(scale, scale, scale)));
  }
  function flushBatches() {
    for (const { geo, mat, options, list } of batches.values()) {
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((x, i) => m.setMatrixAt(i, x));
      m.castShadow = !options.small; m.receiveShadow = !options.small;
      m.computeBoundingSphere();
      scene.add(m);
    }
  }
  const flat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, envMapIntensity: 0.6 });
  const cityMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: night ? '#5a5a94' : '#ffffff', roughness: 0.45, metalness: 0.15 });
  if (night) {
    // Bluish glass becomes lit windows, warm or cool by position.
    cityMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position * vec3(5., 7., 5.) + floor(instanceMatrix[3].xyz);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <emissivemap_fragment>', `
          vec3 cellId = floor(vW + 0.01); float lamp = fract(sin(dot(cellId, vec3(12.9, 78.2, 37.7))) * 43758.5);
          float glass = step(vColor.r * 1.6, vColor.b);
          totalEmissiveRadiance += glass * step(0.5, lamp) * mix(vec3(.95, .5, .2), vec3(.2, .5, 1.), step(.8, lamp)) * (lamp * 1.3 - .3);`);
    };
  }

  const variants = (() => {
    // A tint can list several colors: each becomes its own variant of the model.
    const n = Math.max(...Object.values(def.tint).map((t) => (Array.isArray(t) ? t.length : 1)));
    return Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(def.tint).map(([k, t]) => [k, Array.isArray(t) ? t[i % t.length] : t])));
  })();
  const density = quality === 'high' ? 1 : quality === 'medium' ? 0.65 : 0.4;
  const taken = []; // keeps buildings from overlapping
  function put(id, x, y, z, turn, scale, o) {
    const v = o.city ? 0 : Math.floor(rnd() * variants.length);
    place(id + v, propGeometry(id, o.city ? {} : variants[v]), o.city ? cityMat : flat, x, y, z, turn, scale, o);
  }
  for (const o of def.scenery) {
    const [lo, hi] = o.scale;
    if (o.row) {
      for (let s = 20, i = 0; s < track.length - 20; s += o.every, i++) for (const side of [-1, 1]) {
        pointAt(track, s, side * (hw + o.offset), pv);
        if (nearest(pv.x, pv.z, 2).dist < hw + o.offset - 1.5) continue;
        put(o.row[i % o.row.length], pv.x, groundAt(pv.x, pv.z) - 0.15, pv.z, rnd() * 6.28, lo + rnd() * (hi - lo), o);
      }
      continue;
    }
    const count = Math.round(o.n * (o.small ? density : Math.max(0.6, density)));
    for (let i = 0; i < count; i++) {
      const sp = freeSpot(hw + o.min, hw + o.max);
      if (!sp) continue;
      const id = o.ids[Math.floor(rnd() * o.ids.length)], scale = lo + rnd() * (hi - lo);
      const radius = Math.max(propSize(id).x, propSize(id).z) * scale * 0.55;
      if (nearest(sp.x, sp.z, 3).dist < hw + 5.6 + radius) continue;
      if (o.city) {
        if (taken.some((t) => Math.hypot(t[0] - sp.x, t[1] - sp.z) < t[2] + radius)) continue;
        taken.push([sp.x, sp.z, radius]);
      }
      put(id, sp.x, sp.y - (o.small ? 0.05 : 0.02 * scale), sp.z, o.city ? Math.round(rnd() * 4) * Math.PI / 2 + frameAt(track, sp.s).heading : rnd() * 6.28, scale, o);
    }
  }
  // Grandstands, pit tents and flags around the start, billboards along the lap.
  function trackside(id, s, side, offset, scale, face) {
    const fr = frameAt(track, s);
    pointAt(track, s, side * (hw + offset), pv);
    if (nearest(pv.x, pv.z, 3).dist < hw + offset - 2) return;
    const y = Math.max(groundAt(pv.x, pv.z), fr.pos.y - 0.6), turn = fr.heading + face * side;
    place(id, propGeometry(id, { red: def.neon }), flat, pv.x, y, pv.z, turn, scale);
    propPrints(id).forEach((p, i) => place(id + 'print' + i, p.geometry, p.material, pv.x, y, pv.z, turn, scale));
  }
  for (const s of [-34, -17, 0, 17, 34]) trackside('grandStandCovered', s, 1, 15, 16, -Math.PI / 2);
  for (const s of [-30, -8, 14]) trackside('pitsGarage', s, -1, 15, 15, -Math.PI / 2);
  for (const s of [46, 62]) trackside('tentLong', s, -1, 14, 7, Math.PI / 2);
  for (let i = -3; i <= 3; i++) for (const side of [-1, 1]) trackside(i % 2 ? 'flagRed' : 'flagCheckers', i * 9, side, 6.2, 5.5, 0);
  for (let s = 240; s < track.length - 100; s += 330) trackside('billboard', s, s % 660 < 330 ? 1 : -1, 12, 8, -Math.PI / 2 + 0.5);
  flushBatches();

  // Street lamps, with soft pools of light on the road at night.
  if (def.lamps) {
    const count = Math.round(def.lamps * (quality === 'low' ? 0.6 : 1));
    const pole = mergeGeometries([new THREE.CylinderGeometry(0.12, 0.18, 8, 6).translate(0, 4, 0), new THREE.BoxGeometry(2.4, 0.18, 0.25).translate(-1.1, 8, 0)].map((g) => g.toNonIndexed()));
    const polesM = instanced(pole, new THREE.MeshStandardMaterial({ color: night ? '#4a4f7a' : '#6a6480', roughness: 0.5, metalness: 0.4 }), count);
    const headM = instanced(new THREE.BoxGeometry(1.1, 0.25, 0.5).translate(-2.1, 7.85, 0), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffd9a0', emissiveIntensity: night ? 6 : 1.2 }), count, { cast: false });
    const poolM = night ? instanced(new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#ffcf8a', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }), count, { cast: false }) : null;
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < count; i++) {
      const s = (i * track.length) / count, side = i % 2 ? 1 : -1, fr = frameAt(track, s);
      pointAt(track, s, side * (hw + 6.5), pv);
      mtx.compose(sv.set(pv.x, fr.pos.y, pv.z), q.setFromAxisAngle(up, fr.heading + (side > 0 ? Math.PI : 0)), one);
      push(polesM, mtx); push(headM, mtx);
      if (poolM) { pointAt(track, s, side * (hw - 2), pv); mtx.compose(sv.set(pv.x, fr.pos.y + 0.07, pv.z), q.identity(), one); push(poolM, mtx); }
    }
    scene.add(polesM, headM);
    if (poolM) { poolM.renderOrder = 2; scene.add(poolM); }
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
      // face the arrows toward oncoming cars and point them into the turn
      mtx.compose(sv.set(pv.x, fr.pos.y + 1.9, pv.z), q, new THREE.Vector3(side > 0 ? -1 : 1, 1, 1));
      push(cm, mtx);
      mtx.compose(sv.set(pv.x, fr.pos.y, pv.z), q, new THREE.Vector3(1, 1, 1));
      push(cp, mtx);
    }
    scene.add(cm, cp);
  }


  // Faceted mountains on the horizon, already tinted by the haze.
  {
    const segs = 110, rows = [[1, 0], [0.96, 0.45], [0.9, 1], [0.97, 0.5], [1.06, 0]], R = 2500;
    const at = (i, j) => {
      const k = i % segs, a = ((k + (j % 2) * 0.5) / segs) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      const inSea = def.sea ? smooth(0.2, 0.7, dx * seaDir.x + dz * seaDir.z) : 0;
      const h = (90 + fbm(k * 0.21 + 5, 3.3) * 420 * (0.6 + hash(k, 2) * 0.7)) * (1 - inSea);
      return [center.x + dx * R * (2 - rows[j][0]), -20 + h * rows[j][1], center.z + dz * R * (2 - rows[j][0])];
    };
    const pos = [], col = [], fogC = C(def.fog.color), low = C(def.ground.mid).lerp(fogC, 0.72), high = C(def.ground.rock).lerp(fogC, 0.5), c = new THREE.Color();
    for (let i = 0; i < segs; i++) for (let j = 0; j < 2; j++) for (const tri of [[[i, j], [i, j + 1], [i + 1, j]], [[i + 1, j], [i, j + 1], [i + 1, j + 1]]]) {
      const shade = 0.88 + hash(i * 3 + j, tri[1][0] * 7) * 0.2;
      for (const [a, b] of tri) { pos.push(...at(a, b)); c.copy(low).lerp(high, rows[b][1]).multiplyScalar(shade); col.push(c.r, c.g, c.b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide })));
  }

  // ---- pickups ----
  const coinGeo = new THREE.CylinderGeometry(0.75, 0.75, 0.16, 20).rotateX(Math.PI / 2);
  const coinMat = new THREE.MeshStandardMaterial({ color: '#ffd24a', metalness: 1, roughness: 0.25, emissive: '#ff9d00', emissiveIntensity: 0.6 });
  const nitroGeo = mergeGeometries([new THREE.CylinderGeometry(0.55, 0.55, 1.5, 14), new THREE.SphereGeometry(0.55, 14, 8).translate(0, 0.75, 0), new THREE.SphereGeometry(0.55, 14, 8).translate(0, -0.75, 0)]);
  const nitroMat = new THREE.MeshStandardMaterial({ color: '#3fd8ff', emissive: '#19b8ff', emissiveIntensity: 2.4, metalness: 0.4, roughness: 0.2 });
  const ringGeo = new THREE.TorusGeometry(1.25, 0.08, 6, 24).rotateX(Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  const fuelGeo = mergeGeometries([new THREE.BoxGeometry(1.15, 1.35, 0.6), new THREE.BoxGeometry(0.7, 0.14, 0.2).translate(-0.1, 0.92, 0), new THREE.BoxGeometry(0.14, 0.28, 0.2).translate(-0.38, 0.78, 0), new THREE.BoxGeometry(0.14, 0.28, 0.2).translate(0.18, 0.78, 0), new THREE.CylinderGeometry(0.12, 0.12, 0.4, 8).rotateZ(-0.7).translate(0.55, 0.82, 0)]);
  const fuelMat = new THREE.MeshStandardMaterial({ color: '#34d06a', emissive: '#12a84a', emissiveIntensity: 1.1, roughness: 0.35 });
  let fuelMesh = null, coinMesh = null, nitroMesh = null, ringMesh = null, pickupList = [];
  function setPickups(list) {
    pickupList = list;
    const nc = list.filter((p) => p.type === 'coin').length;
    const nf = list.filter((p) => p.type === 'fuel').length;
    const nn = list.length - nc; // fuel cans get a ring too
    fuelMesh = new THREE.InstancedMesh(fuelGeo, fuelMat, Math.max(1, nf));
    fuelMesh.count = nf; fuelMesh.castShadow = true; fuelMesh.frustumCulled = false;
    scene.add(fuelMesh);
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
  const tiltAxis = new THREE.Vector3(0.4, 1, 0).normalize();
  const hiddenM = new THREE.Matrix4().makeScale(0, 0, 0);
  function updatePickups(t) {
    let ci = 0, ni = 0, ri = 0, fi = 0;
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
        const fuel = p.type === 'fuel';
        const mesh = fuel ? fuelMesh : nitroMesh, at = fuel ? fi++ : ni++;
        if (hidden) { mesh.setMatrixAt(at, hiddenM); ringMesh.setMatrixAt(ri++, hiddenM); }
        else {
          q.setFromAxisAngle(fuel ? up : tiltAxis, t * 2 + p.s);
          mtx.compose(sv.set(p.pos.x, p.pos.y + 1.5 + Math.sin(t * 2.5 + p.s) * 0.2, p.pos.z), q, new THREE.Vector3(1, 1, 1));
          mesh.setMatrixAt(at, mtx);
          const k = 1 + ((t * 0.8 + p.s * 0.01) % 1) * 0.8;
          q.identity();
          mtx.compose(sv.set(p.pos.x, p.pos.y + 0.15, p.pos.z), q, new THREE.Vector3(k, 1, k));
          ringMesh.setMatrixAt(ri++, mtx);
        }
      }
    }
    if (coinMesh) { nitroMesh.count = ni; fuelMesh.instanceMatrix.needsUpdate = true; coinMesh.instanceMatrix.needsUpdate = true; nitroMesh.instanceMatrix.needsUpdate = true; ringMesh.instanceMatrix.needsUpdate = true; }
    if (seaNormal) seaNormal.offset.set(t * 0.004, t * 0.006);
  }

  // Move the shadow-casting sun with whoever is being drawn. Whole-texel steps stop shadow shimmer.
  const texel = (reach * 2) / sun.shadow.mapSize.x * 8;
  function focus(target) {
    sun.target.position.set(Math.round(target.x / texel) * texel, target.y, Math.round(target.z / texel) * texel);
    sun.position.copy(sun.target.position).addScaledVector(lightDir, 180);
  }

  function dispose() {
    scene.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      for (const m of o.material ? [o.material].flat() : []) {
        if (m.userData.shared) continue;
        for (const k in m) if (m[k] && m[k].isTexture && !m[k].userData.shared) m[k].dispose();
        m.dispose();
      }
    });
    sun.dispose();
    for (const o of own) o.dispose();
  }

  return { scene, focus, setPickups, updatePickups, dispose, groundAt };
}
