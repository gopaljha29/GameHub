// Keyboard and gamepad input. A "device" is one way to drive:
// { type: 'kb', scheme: 'wasd' | 'arrows' | 'all' } or { type: 'pad', index }.

export const keys = new Set();
const pressedOnce = new Set();
const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  if (!keys.has(e.code)) pressedOnce.add(e.code);
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => { keys.delete(e.code); });
window.addEventListener('blur', () => keys.clear());

const SCHEMES = {
  wasd: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], nitro: ['Space', 'ShiftLeft'], horn: ['KeyE', 'KeyH'] },
  arrows: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], nitro: ['ShiftRight', 'Enter', 'Slash', 'Numpad0'], horn: ['Period', 'Numpad1', 'ControlRight'] },
};
SCHEMES.all = {
  up: [...SCHEMES.wasd.up, ...SCHEMES.arrows.up],
  down: [...SCHEMES.wasd.down, ...SCHEMES.arrows.down],
  left: [...SCHEMES.wasd.left, ...SCHEMES.arrows.left],
  right: [...SCHEMES.wasd.right, ...SCHEMES.arrows.right],
  nitro: [...SCHEMES.wasd.nitro, ...SCHEMES.arrows.nitro],
  horn: [...SCHEMES.wasd.horn, ...SCHEMES.arrows.horn],
};

const anyKey = (list) => list.some((k) => keys.has(k));
const anyOnce = (list) => list.some((k) => pressedOnce.has(k));

// ---- gamepads ----
let pads = [];
const prevButtons = new Map();
let padsAllowed = true;

export function pollPads() {
  let raw = [];
  if (padsAllowed) {
    try { raw = navigator.getGamepads ? Array.from(navigator.getGamepads()) : []; }
    catch (e) { padsAllowed = false; raw = []; }
  }
  pads = [];
  for (const gp of raw) {
    if (!gp || !gp.connected) continue;
    const prev = prevButtons.get(gp.index) || [];
    const now = gp.buttons.map((b) => (typeof b === 'object' ? b.pressed || b.value > 0.5 : b > 0.5));
    const values = gp.buttons.map((b) => (typeof b === 'object' ? b.value : b));
    const just = now.map((p, i) => p && !prev[i]);
    // Stick as d-pad for menus, with an edge too.
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    const prevStick = prevButtons.get('s' + gp.index) || { x: 0, y: 0 };
    const sx = ax > 0.6 ? 1 : ax < -0.6 ? -1 : 0;
    const sy = ay > 0.6 ? 1 : ay < -0.6 ? -1 : 0;
    pads.push({
      index: gp.index, id: gp.id, buttons: now, values, just, axes: gp.axes,
      stickJust: { x: sx !== prevStick.x ? sx : 0, y: sy !== prevStick.y ? sy : 0 },
    });
    prevButtons.set(gp.index, now);
    prevButtons.set('s' + gp.index, { x: sx, y: sy });
  }
  return pads;
}

export function getPads() { return pads; }
export function padsBlocked() { return !padsAllowed; }

function padByIndex(i) { return pads.find((p) => p.index === i); }

// Call once per frame after reading, so "pressed once" works for one frame.
export function endFrame() { pressedOnce.clear(); }

export function readDriver(device) {
  if (!device) return { throttle: 0, brake: 0, steer: 0, nitro: false, pause: false };
  if (device.type === 'touch') return readTouch();
  if (device.type === 'kb') {
    const s = SCHEMES[device.scheme] || SCHEMES.all;
    const left = anyKey(s.left), right = anyKey(s.right);
    return {
      throttle: anyKey(s.up) ? 1 : 0,
      brake: anyKey(s.down) ? 1 : 0,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      nitro: anyOnce(s.nitro),
      horn: anyOnce(s.horn),
      pause: pressedOnce.has('Escape') || pressedOnce.has('KeyP'),
    };
  }
  const p = padByIndex(device.index);
  if (!p) return { throttle: 0, brake: 0, steer: 0, nitro: false, pause: false, missing: true };
  let steer = p.axes[0] || 0;
  if (Math.abs(steer) < 0.14) steer = 0;
  else steer = Math.sign(steer) * ((Math.abs(steer) - 0.14) / 0.86);
  if (p.buttons[14]) steer = -1;
  if (p.buttons[15]) steer = 1;
  const rt = p.values[7] || 0, lt = p.values[6] || 0;
  return {
    throttle: Math.max(rt, p.buttons[0] ? 1 : 0, p.buttons[12] ? 1 : 0),
    brake: Math.max(lt, p.buttons[2] ? 1 : 0, p.buttons[13] ? 1 : 0),
    steer,
    nitro: !!(p.just[1] || p.just[5] || p.just[4]),
    horn: !!p.just[3],
    pause: !!p.just[9],
  };
}

// Menu actions from every gamepad: up/down/left/right/ok/back/start.
export function padMenuActions() {
  const out = [];
  for (const p of pads) {
    if (p.just[12] || p.stickJust.y < 0) out.push({ a: 'up', pad: p.index });
    if (p.just[13] || p.stickJust.y > 0) out.push({ a: 'down', pad: p.index });
    if (p.just[14] || p.stickJust.x < 0) out.push({ a: 'left', pad: p.index });
    if (p.just[15] || p.stickJust.x > 0) out.push({ a: 'right', pad: p.index });
    if (p.just[0]) out.push({ a: 'ok', pad: p.index });
    if (p.just[1]) out.push({ a: 'back', pad: p.index });
    if (p.just[9]) out.push({ a: 'start', pad: p.index });
  }
  return out;
}

export function keyOnce(code) { return pressedOnce.has(code); }

export function deviceLabel(d) {
  if (!d) return '';
  if (d.type === 'touch') return 'Touch';
  if (d.type === 'pad') return 'Controller';
  if (d.scheme === 'wasd') return 'Keyboard WASD';
  if (d.scheme === 'arrows') return 'Keyboard arrows';
  return 'Keyboard';
}

export function deviceHint(d) {
  if (!d) return '';
  if (d.type === 'touch') return 'Auto drive · hold left or right to steer · add Brake to drift';
  if (d.type === 'pad') return 'RT drive · LT brake · B nitro · Y horn';
  if (d.scheme === 'wasd') return 'W drive · S brake · A/D steer · Space nitro · E horn';
  if (d.scheme === 'arrows') return '↑ drive · ↓ brake · ←/→ steer · Right Shift nitro · . horn';
  return 'W/↑ drive · S/↓ brake · Space nitro · E horn';
}

// ---- touch (phones and tablets) ----
// The car drives itself; hold the left or right half of the screen to steer.
export const isTouch = (() => {
  try { return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window; } catch (e) { return false; }
})();
const touch = { left: new Set(), right: new Set(), brake: new Set(), nitroOnce: false, pauseOnce: false, hornOnce: false, any: 0 };

export function bindTouch(root) {
  const zone = (el, set) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      set.add(e.pointerId);
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      el.classList.add('on');
    });
    const up = (e) => {
      set.delete(e.pointerId);
      if (!set.size) el.classList.remove('on');
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  };
  zone(root.querySelector('.tz-left'), touch.left);
  zone(root.querySelector('.tz-right'), touch.right);
  zone(root.querySelector('.tb-brake'), touch.brake);
  const tap = (el, key) => el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    touch[key] = true;
    el.classList.add('on');
    setTimeout(() => el.classList.remove('on'), 160);
  });
  tap(root.querySelector('.tb-nitro'), 'nitroOnce');
  tap(root.querySelector('.tb-pause'), 'pauseOnce');
  tap(root.querySelector('.tb-horn'), 'hornOnce');
}

export function endTouchFrame() { touch.nitroOnce = false; touch.pauseOnce = false; touch.hornOnce = false; }

function readTouch() {
  const l = touch.left.size > 0, r = touch.right.size > 0;
  const braking = touch.brake.size > 0;
  return {
    auto: true,
    hold: l || r || braking,
    throttle: braking ? 0 : 1,
    brake: braking ? 1 : 0,
    steer: (r ? 1 : 0) - (l ? 1 : 0),
    nitro: touch.nitroOnce,
    horn: touch.hornOnce,
    pause: touch.pauseOnce,
  };
}
