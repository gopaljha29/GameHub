// Dust, drift sparks and tyre marks. Fixed-size pools, so nothing is created while racing.
import * as THREE from 'three';
import { frameAt } from './track.js';

export function createFx(scene, max = 420) {
  const pos = new Float32Array(max * 3), color = new Float32Array(max * 4), size = new Float32Array(max);
  const live = Array.from({ length: max }, () => ({ t: 1, life: 1, v: new THREE.Vector3(), a: 0, s0: 0, s1: 0, g: 0 }));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('tint', new THREE.BufferAttribute(color, 4));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { px: { value: 800 } },
    vertexShader: 'attribute vec4 tint; attribute float size; uniform float px; varying vec4 vT; void main(){ vT = tint; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; gl_PointSize = min(size * px / max(.5, -p.z), px * .4); }',
    fragmentShader: 'varying vec4 vT; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = vT.a * smoothstep(1., .35, d); if (a < .01) discard; gl_FragColor = vec4(vT.rgb, a); }',
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  scene.add(points);

  const MARKS = 360;
  const marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#0c0b14', transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), MARKS);
  marks.count = 0; marks.frustumCulled = false; marks.renderOrder = 1;
  scene.add(marks);
  let nextP = 0, nextM = 0;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color(), at = new THREE.Vector3(), fr = {};

  function emit(p, hex, { life = 0.6, size: s0 = 0.5, grow = 1.5, alpha = 0.5, spread = 1.5, rise = 1.5, gravity = 0, bright = 1, drag } = {}) {
    const i = nextP = (nextP + 1) % max, o = live[i];
    o.t = 0; o.life = life * (0.7 + Math.random() * 0.6); o.a = alpha; o.s0 = s0; o.s1 = s0 + grow; o.g = gravity;
    o.v.set((Math.random() - 0.5) * spread, Math.random() * rise, (Math.random() - 0.5) * spread);
    if (drag) o.v.add(drag);
    c.set(hex).multiplyScalar(bright);
    pos.set([p.x, p.y, p.z], i * 3);
    color.set([c.r, c.g, c.b, alpha], i * 4);
  }

  const vel = new THREE.Vector3();
  // Called once per step for each car that is being drawn.
  function car(r, group, track, dustColor, dt) {
    if (r.v < 6 || r.y > 0.3) return;
    const sin = Math.sin(r._yaw), cos = Math.cos(r._yaw);
    vel.set(sin, 0, cos).multiplyScalar(r.v * 0.35);
    const wheel = (side, back) => at.set(group.position.x + cos * side - sin * back, group.position.y + 0.2, group.position.z - sin * side - cos * back);
    const chance = (perSecond) => Math.random() < perSecond * dt;
    for (const side of [-0.8, 0.8]) {
      if (r.offroad && chance(45)) emit(wheel(side, 1.5), dustColor, { life: 0.8, size: 0.7, grow: 2.6, alpha: 0.5, rise: 3, drag: vel });
      if (r.drift) {
        if (chance(40)) emit(wheel(side, 1.5), '#ffffff', { life: 0.7, size: 0.5, grow: 2.2, alpha: 0.3, rise: 1.5, drag: vel });
        if (r.driftLevel && chance(70)) emit(wheel(side, 1.7), r.driftLevel === 2 ? '#ff8a1f' : '#4fd8ff', { life: 0.35, size: 0.22, grow: -0.1, alpha: 1, spread: 5, rise: 6, gravity: 16, bright: 4, drag: vel });
      }
      if (r.scrape > 0 && chance(60)) emit(wheel(Math.sign(r.x) * -0.9, 0), '#ffd27a', { life: 0.35, size: 0.16, grow: -0.1, alpha: 1, spread: 6, rise: 5, gravity: 16, bright: 4, drag: vel });
    }
    if (r.wipe && chance(40)) emit(wheel(0, 0), '#77707f', { life: 1, size: 1, grow: 3, alpha: 0.45, rise: 3, drag: vel });
    if ((r.drift || r.braking > 0.6) && r.v > 14 && !r.offroad) {
      r._mark = (r._mark || 0) + r.v * dt;
      if (r._mark > 1.1) {
        const len = r._mark + 0.25;
        r._mark = 0;
        frameAt(track, r.d, fr);
        for (const side of [-0.75, 0.75]) {
          wheel(side, 1.3).y = fr.pos.y + 0.045;
          marks.setMatrixAt(nextM, m.compose(at, q.setFromAxisAngle(up, fr.heading), one.set(0.28, 1, len)));
          nextM = (nextM + 1) % MARKS;
          marks.count = Math.max(marks.count, nextM || MARKS);
        }
        marks.instanceMatrix.needsUpdate = true;
      }
    }
  }

  function update(dt) {
    for (let i = 0; i < max; i++) {
      const o = live[i];
      if (o.t >= o.life) { size[i] = 0; continue; }
      o.t += dt;
      const k = Math.min(1, o.t / o.life);
      o.v.y -= o.g * dt;
      pos[i * 3] += o.v.x * dt; pos[i * 3 + 1] += o.v.y * dt; pos[i * 3 + 2] += o.v.z * dt;
      color[i * 4 + 3] = o.a * (1 - k);
      size[i] = Math.max(0.02, o.s0 + (o.s1 - o.s0) * k);
    }
    for (const a of Object.values(geo.attributes)) a.needsUpdate = true;
  }
  return { emit, car, update, setPixels: (h, fov) => { mat.uniforms.px.value = h / (2 * Math.tan((fov * Math.PI) / 360)); } };
}
