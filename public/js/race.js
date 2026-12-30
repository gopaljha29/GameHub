// Race rules and arcade driving model. Cars live in track space:
// d = distance driven along the centre line (can exceed one lap), x = lateral offset.
import { frameAt, maxKappaAhead, wrapS } from './track.js';
import { CAR_COLORS, RIVAL_NAMES, CARS } from './tracks.js';

export const TUNE = {
  vmax: 68, vboost: 88, acc: 26, boostAcc: 40, brake: 40, drag: 5,
  offVmax: 32, steer: 34, drift: 0.5, latDamp: 4,
  boostTime: 2.6, nitroMax: 4, nitroStart: 2,
  carLen: 4.6, carWid: 2.1,
  // Drifting: brake into a bend while steering. A longer drift gives a bigger boost.
  driftMinV: 30, driftTurn: 1.35, driftSmall: 0.7, driftBig: 1.6,
  // Endurance: a full tank at full throttle lasts this many meters, a can refills part of it.
  tank: 4300, can: 0.4,
};
export const DIFFICULTY = { easy: 0.99, normal: 1.05, hard: 1.1 };
const LAPS = 3;

function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function createRace(track, humans, opts = {}) {
  const laps = opts.laps || LAPS;
  const total = opts.solo ? humans.length : 8;
  const racers = [];
  const rivals = opts.rivals || makeRivals(humans.length); // a series keeps the same rivals
  // Grid order: a few rivals ahead of the players, the rest behind.
  const order = [];
  const ahead = Math.min(3, total - humans.length);
  for (let i = 0; i < ahead; i++) order.push({ ai: true });
  humans.forEach((h, i) => order.push({ ai: false, h, i }));
  while (order.length < total) order.push({ ai: true });

  let ai = 0;
  order.forEach((o, slot) => {
    const row = Math.floor(slot / 2);
    const r = {
      id: slot,
      human: !o.ai,
      playerIndex: o.ai ? -1 : o.i,
      name: o.ai ? rivals[ai].name : `P${o.i + 1}`,
      color: o.ai ? rivals[ai].color : o.h.color,
      d: -10 - row * 9,
      x: slot % 2 === 0 ? -3.6 : 3.6,
      v: 0, vl: 0, steer: 0, boost: 0, boostT: 0,
      nitro: TUNE.nitroStart, coins: 0, takedowns: 0, // coins: picked up on the road
      feats: { start: 0, super: 0, drift: 0, slip: 0, takedown: 0, clean: 0 }, dirty: false,
      skill: o.ai ? (rand(0.95, 1.02) - ai * 0.005) * (opts.skill || 1) : 1,
      laneT: o.ai ? rand(-4, 4) : 0, laneTimer: rand(2, 6),
      wipe: null, ghost: 0, draft: 0, offroad: false, scrape: 0,
      lap: 1, lapStart: 0, bestLap: Infinity, lastLap: 0,
      finished: false, finishTime: 0, place: slot + 1,
      fuel: opts.fuel && !o.ai ? 1 : null, out: false, drift: 0, driftT: 0, driftLevel: 0, driftAngle: 0,
      drifts: 0, events: [], throttleAt: -1, y: 0, rot: { x: 0, y: 0, z: 0 },
    };
    r.car = o.ai ? rivals[ai].car : o.h.car || CARS[0];
    if (o.ai) ai++;
    racers.push(r);
  });

  const pickups = [];
  const L = track.length;
  for (let s = 160; s < L - 60; s += 230) {
    const lane = [-4, 0, 4][Math.floor(Math.random() * 3)];
    for (let k = 0; k < 5; k++) pickups.push({ type: 'coin', s: s + k * 7, x: lane, taken: 0 });
  }
  for (let s = 380; s < L - 100; s += 520) {
    pickups.push({ type: 'nitro', s, x: rand(-5, 5), taken: 0 });
  }

  if (opts.fuel) for (let s = 260, i = 0; s < L - 100; s += L / (opts.cans || 4), i++) pickups.push({ type: 'fuel', s, x: [-4.5, 0, 4.5][Math.floor(Math.random() * 3)], taken: 0 });

  return {
    track, racers, laps, pickups,
    state: 'countdown', t: 0, countdown: 3.6, finishOrder: [], endTimer: 0,
    toasts: [],
  };
}

export function makeRivals(humans = 1, driver = '') {
  const pool = CARS.filter((c) => !c.special);
  return RIVAL_NAMES.slice(0, 8 - humans).map((name, i) => ({ name: name === driver ? name + ' II' : name, color: CAR_COLORS[(i + 1) % CAR_COLORS.length].paint, car: pool[(i * 3 + 1) % pool.length] }));
}

// feat names a driving bonus (see rewards-rules.js), which is counted for the results.
function toast(race, r, text, kind = 'good', feat = null) {
  if (feat) r.feats[feat]++;
  if (r.human) r.events.push({ text, kind, feat, t: 0 });
}

function startWipe(race, victim, attacker, side) {
  if (victim.wipe || victim.ghost > 0 || race.t < 3) return;
  const hard = Math.min(1.4, 0.7 + Math.abs(attacker.v - victim.v) / 30 + (attacker.boost > 0 ? 0.35 : 0));
  victim.wipe = {
    t: 0, dur: 2.4,
    vy: 6 + hard * 5,
    wx: side ? rand(5, 9) * Math.sign(victim.x - attacker.x || 1) : rand(-2, 2) * hard,
    wy: rand(-5, 5),
    wz: side ? rand(6, 10) * Math.sign(attacker.x - victim.x || 1) : rand(-3, 3),
    slide: side ? Math.sign(victim.x - attacker.x || 1) * rand(4, 8) : rand(-3, 3),
  };
  victim.dirty = true;
  victim.boost = victim.drift = victim.driftT = 0;
  attacker.takedowns++;
  attacker.nitro = Math.min(TUNE.nitroMax, attacker.nitro + 1);
  toast(race, attacker, `Takedown! +1 nitro`, 'hot', 'takedown');
  toast(race, victim, `Wrecked by ${attacker.name}`, 'bad');
}

function updateWipe(r, dt, track) {
  const w = r.wipe;
  w.t += dt;
  r.v *= Math.exp(-1.1 * dt);
  r.x += w.slide * dt;
  w.slide *= Math.exp(-1.5 * dt);
  r.y += w.vy * dt;
  w.vy -= 24 * dt;
  if (r.y < 0) {
    r.y = 0;
    w.vy = Math.abs(w.vy) > 3 ? -w.vy * 0.38 : 0;
    w.wx *= 0.6; w.wz *= 0.6; w.wy *= 0.7;
  }
  r.rot.x += w.wx * dt;
  r.rot.y += w.wy * dt;
  r.rot.z += w.wz * dt;
  const lim = track.halfWidth + 4;
  r.x = clamp(r.x, -lim, lim);
  if (w.t >= w.dur) {
    r.wipe = null;
    r.y = 0;
    r.rot.x = r.rot.y = r.rot.z = 0;
    r.x = clamp(r.x, -track.halfWidth + 2, track.halfWidth - 2);
    r.v = Math.max(r.v, 20);
    r.vl = 0;
    r.ghost = 1.6;
  }
}

function aiInput(race, r, dt) {
  const track = race.track;
  const s = r.d;
  const k = maxKappaAhead(track, s, 15, 95);
  const grip = 58 * (r.car ? r.car.grip : 1);
  // Keep the pack close to the players: a little slower when far ahead, faster when far behind.
  const humans = race.racers.filter((o) => o.human && !o.finished);
  r.rubber = 1;
  if (humans.length) {
    const lead = Math.max(...humans.map((h) => h.d));
    const tail = Math.min(...humans.map((h) => h.d));
    const gap = r.d - (lead + tail) / 2;
    r.rubber = clamp(1 - gap / 1600, 0.9, 1.08);
  }
  let vt = Math.min(TUNE.vmax * (r.car ? r.car.top : 1) * r.skill * r.rubber, Math.sqrt(grip / Math.max(k, 1e-4)));
  r.laneTimer -= dt;
  if (r.laneTimer < 0) { r.laneT = rand(-4.5, 4.5); r.laneTimer = rand(3, 7); }
  // Steer round a car in front.
  for (const o of race.racers) {
    if (o === r || o.wipe) continue;
    const ds = o.d - r.d;
    if (ds > 0 && ds < 22 && Math.abs(o.x - r.x) < 2.4) {
      r.laneT = o.x > 0 ? o.x - 3.2 : o.x + 3.2;
      if (ds < 10) vt = Math.min(vt, o.v + 2);
    }
  }
  r.laneT = clamp(r.laneT, -track.halfWidth + 2, track.halfWidth - 2);
  const wantNitro = r.nitro > 0 && r.boost <= 0 && k < 0.004 && Math.random() < dt * (r.rubber > 1.04 ? 0.6 : 0.2);
  return {
    throttle: r.v < vt ? 1 : 0,
    brake: r.v > vt + 6 ? 1 : 0,
    steerAI: clamp((r.laneT - r.x) * 1.8, -8, 8),
    nitro: wantNitro,
  };
}

export function stepRace(race, inputs, dt) {
  const track = race.track;
  const L = track.length;
  race.t += dt;
  for (const r of race.racers) for (const e of r.events) e.t += dt;
  for (const r of race.racers) r.events = r.events.filter((e) => e.t < 2.2);

  if (race.state === 'countdown') {
    race.countdown -= dt;
    for (const r of race.racers) {
      if (!r.human) continue;
      const inp = inputs[r.playerIndex] || {};
      // With auto-drive, putting a finger down counts as pressing the pedal.
      const pedal = inp.auto ? inp.hold : inp.throttle > 0.5;
      if (pedal) { if (r.throttleAt < 0) r.throttleAt = race.countdown; } else r.throttleAt = -1;
    }
    if (race.countdown <= 0) {
      race.state = 'racing';
      race.t = 0;
      for (const r of race.racers) {
        r.lapStart = 0;
        if (r.human && r.throttleAt >= 0 && r.throttleAt < 0.55) {
          r.boost = 1; r.boostT = 1.3; r.v = 22;
          toast(race, r, 'Perfect start!', 'hot', 'start');
        } else if (!r.human && Math.random() < 0.4) {
          r.boost = 1; r.boostT = 0.8;
        }
      }
    }
    return;
  }

  for (const r of race.racers) {
    if (r.finished && r.human) { r.v *= Math.exp(-0.8 * dt); r.drift = 0; }
    r.ghost = Math.max(0, r.ghost - dt);
    if (r.wipe) { updateWipe(r, dt, track); r.d += r.v * dt; continue; }

    let inp;
    if (r.human && !r.finished) inp = inputs[r.playerIndex] || {};
    else if (r.human) inp = { throttle: 0.3, steer: 0 };
    else inp = aiInput(race, r, dt);

    const fr = frameAt(track, r.d);
    const hw = track.halfWidth;
    r.offroad = Math.abs(r.x) > hw + 0.6;
    if (r.offroad) r.dirty = true;

    if (r.fuel !== null && !r.finished) useFuel(race, r, inp, dt);
    if (r.human) drift(race, r, inp, dt);

    if (inp.nitro && r.nitro > 0 && r.boostT <= 0 && r.fuel !== 0) {
      r.nitro--; r.boostT = TUNE.boostTime;
      toast(race, r, 'Nitro!', 'cool');
    }
    if (r.boostT > 0) { r.boostT -= dt; r.boost = Math.min(1, r.boost + dt * 4); } else r.boost = Math.max(0, r.boost - dt * 2);

    // Slipstream: tuck in behind a car to build a little extra speed.
    let drafting = false;
    for (const o of race.racers) {
      if (o === r || o.wipe) continue;
      const ds = wrapDiff(o.d - r.d, L);
      if (ds > 5 && ds < 26 && Math.abs(o.x - r.x) < 2.2 && o.v > 30) { drafting = true; break; }
    }
    const was = r.draft;
    r.draft = drafting ? Math.min(2, r.draft + dt) : Math.max(0, r.draft - dt * 2);
    if (r.draft >= 1 && was < 1) toast(race, r, 'Slipstream', 'cool', r.finished ? null : 'slip');

    const st = r.car || CARS[0];
    let vmax = (r.boost > 0 ? TUNE.vboost : TUNE.vmax) * st.top;
    if (r.draft >= 1) vmax += 5;
    if (!r.human) vmax *= r.skill * (r.rubber || 1);
    if (r.offroad) vmax = Math.min(vmax, TUNE.offVmax);
    // Touch auto-drive eases off just enough to make each bend with full steering.
    if (inp.auto) {
      const k = Math.max(Math.abs(fr.kappa), maxKappaAhead(track, r.d, 10, 40));
      if (k > 1e-4) vmax = Math.min(vmax, Math.sqrt((TUNE.steer * st.grip * 0.8) / (TUNE.drift * k)));
    }
    const acc = (r.boost > 0 ? TUNE.boostAcc : TUNE.acc) * st.acc;
    const th = r.fuel === 0 ? 0 : r.drift ? 1 : inp.throttle || 0;
    if (th > 0 && r.v < vmax) r.v += acc * th * (1 - r.v / (vmax + 8)) * dt;
    if (r.v > vmax) r.v -= (r.offroad ? 40 : 12) * dt;
    r.braking = r.drift ? 0 : inp.brake || 0;
    r.v -= r.braking * TUNE.brake * dt;
    r.v -= TUNE.drag * (th > 0 ? 0 : 1) * dt;
    r.v -= fr.grade * 9 * dt; // hills
    r.v = Math.max(0, r.v);

    // Lateral motion: steering against the push of the bend.
    if (r.human) {
      // On touch, a car left alone follows the bend and drifts back onto the road.
      const hold = inp.auto && !inp.steer && !r.finished;
      const back = Math.max(0, Math.abs(r.x) - hw + 2.5) * Math.sign(r.x);
      const want = clamp(hold ? (TUNE.drift * r.v * r.v * fr.kappa - back * 5 - r.vl * 2) / (TUNE.steer * st.grip) : inp.steer || 0, -1, 1);
      r.steer += (want - r.steer) * Math.min(1, dt * 10);
      const auth = Math.min(1, 0.35 + r.v / 30) * (r.drift ? TUNE.driftTurn : 1);
      r.vl += (r.steer * TUNE.steer * st.grip * auth - TUNE.drift * r.v * r.v * fr.kappa - TUNE.latDamp * r.vl) * dt;
    } else {
      r.vl += (inp.steerAI - r.vl) * Math.min(1, dt * 4);
      r.steer = clamp(r.vl / 8, -1, 1);
    }
    r.x += r.vl * dt;
    const wall = hw + 3.8; // keeps the car's side off the barrier
    if (Math.abs(r.x) > wall) {
      r.x = Math.sign(r.x) * wall;
      if (Math.abs(r.vl) > 2) { r.v *= 0.9; r.scrape = 0.4; r.dirty = true; }
      r.vl = -r.vl * 0.3;
    }
    r.scrape = Math.max(0, r.scrape - dt);

    const prevLap = Math.floor(r.d / L);
    r.d += r.v * dt;
    const lapIdx = Math.floor(r.d / L);
    if (lapIdx > prevLap && lapIdx >= 1 && !r.finished) {
      const lapTime = race.t - r.lapStart;
      r.lastLap = lapTime;
      if (lapTime < r.bestLap) r.bestLap = lapTime;
      r.lapStart = race.t;
      // A clean lap: on the road all the way, no wall and no wreck.
      if (!r.dirty) toast(race, r, 'Clean lap!', 'good', 'clean');
      r.dirty = false;
      if (lapIdx >= race.laps) {
        r.finished = true;
        r.finishTime = race.t;
        race.finishOrder.push(r);
        toast(race, r, `Finished ${ordinal(race.finishOrder.length)}!`, 'hot');
      } else {
        r.lap = lapIdx + 1;
        toast(race, r, lapIdx + 1 === race.laps ? 'Final lap' : `Lap ${lapIdx + 1}`, 'cool');
      }
    }
  }

  collide(race);
  takePickups(race, dt);
  placeRacers(race);

  const humans = race.racers.filter((r) => r.human);
  if (race.state === 'racing' && humans.length && humans.every((h) => h.finished)) {
    race.state = 'finishing';
    race.endTimer = 3;
  }
  if (race.state === 'finishing') {
    race.endTimer -= dt;
    if (race.endTimer <= 0) race.state = 'done';
  }
}

// Fuel burns with speed, and faster on nitro. An empty car rolls to a stop and is out.
function useFuel(race, r, inp, dt) {
  if (r.fuel > 0) {
    const pedal = r.drift ? 1 : inp.throttle || 0;
    const was = r.fuel;
    r.fuel = Math.max(0, r.fuel - (r.v * dt * (0.25 + 0.75 * pedal) * (r.boostT > 0 ? 1.6 : 1)) / TUNE.tank);
    if (was > 0.25 && r.fuel <= 0.25) toast(race, r, 'Low fuel!', 'bad');
    if (r.fuel === 0) { r.boostT = 0; toast(race, r, 'Out of fuel!', 'bad'); }
  } else if (r.v < 1.5) {
    r.out = r.finished = true;
    r.finishTime = Infinity;
  }
}

function drift(race, r, inp, dt) {
  const steer = inp.steer || 0;
  if (!r.drift) {
    if ((inp.brake || 0) > 0.5 && Math.abs(steer) > 0.5 && r.v > TUNE.driftMinV && !r.offroad && !r.finished) {
      r.drift = Math.sign(steer); r.driftT = 0; r.driftLevel = 0;
    }
  } else if (r.offroad || r.finished || r.v < TUNE.driftMinV * 0.7) {
    r.drift = 0; r.driftLevel = 0;
  } else if (steer * r.drift < 0.2) { // let go of the wheel to cash in
    if (r.driftLevel) {
      r.boostT = Math.max(r.boostT, r.driftLevel === 2 ? 1.5 : 0.75);
      toast(race, r, r.driftLevel === 2 ? 'Super drift!' : 'Drift boost!', r.driftLevel === 2 ? 'hot' : 'cool', r.driftLevel === 2 ? 'super' : 'drift');
      if (r.driftLevel === 2 && r.nitro < TUNE.nitroMax && ++r.drifts % 3 === 0) { r.nitro++; toast(race, r, '+1 nitro', 'cool'); }
    }
    r.drift = 0; r.driftLevel = 0;
  } else {
    r.driftT += dt;
    r.driftLevel = r.driftT > TUNE.driftBig ? 2 : r.driftT > TUNE.driftSmall ? 1 : 0;
  }
  r.driftAngle += (r.drift * 0.42 - r.driftAngle) * Math.min(1, dt * 7);
}

function wrapDiff(ds, L) {
  ds = ((ds % L) + L) % L;
  return ds > L / 2 ? ds - L : ds;
}

function collide(race) {
  const rs = race.racers;
  const L = race.track.length;
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j];
      if (a.wipe || b.wipe || a.ghost > 0 || b.ghost > 0) continue;
      const ds = wrapDiff(b.d - a.d, L);
      const dx = b.x - a.x;
      if (Math.abs(ds) >= TUNE.carLen || Math.abs(dx) >= TUNE.carWid) continue;
      const ox = TUNE.carWid - Math.abs(dx);
      const os = TUNE.carLen - Math.abs(ds);
      if (Math.abs(dx) < 1.1 || os < ox * 0.6) {
        // Nose to tail.
        const front = ds > 0 ? b : a;
        const rear = ds > 0 ? a : b;
        const rv = rear.v - front.v;
        rear.d -= os * 0.6;
        front.d += os * 0.4;
        const mr = mass(rear) / mass(front);
        if (rv > 0) { front.v += rv * 0.55 * Math.min(1.4, mr); rear.v -= rv * 0.65 / Math.max(0.7, mr); }
        const can = rear.boost > 0 ? rv * mr > 6 : rv * mr > 14 && !front.human;
        if (can) startWipe(race, front, rear, false);
        else if (rv > 3) { toast(race, rear, 'Bump!', 'cool'); }
      } else {
        // Side by side: push apart, and a hard shove can flip the other car.
        const dir = Math.sign(dx) || 1;
        a.x -= dir * ox / 2;
        b.x += dir * ox / 2;
        const relA = a.vl * dir; // a moving toward b
        const relB = -b.vl * dir;
        const attacker = relA > relB ? a : b;
        const victim = attacker === a ? b : a;
        const push = Math.max(relA, relB);
        const avl = attacker.vl, vvl = victim.vl;
        attacker.vl = vvl * 0.4 - dir * (attacker === a ? 1 : -1) * 0.8;
        victim.vl = avl * 0.9;
        const mr = mass(attacker) / mass(victim);
        const strong = attacker.boost > 0 ? push * mr > 3 : push * mr > 6.5 && attacker.v > 35;
        if (strong && !(victim.human && attacker.boost <= 0)) startWipe(race, victim, attacker, true);
        else if (push > 2) toast(race, attacker, 'Trade paint!', 'cool');
      }
    }
  }
}

function mass(r) { return r.car ? r.car.mass : 1; }

function takePickups(race, dt) {
  const L = race.track.length;
  for (const p of race.pickups) {
    if (p.taken > 0) { p.taken -= dt; continue; }
    for (const r of race.racers) {
      if (r.wipe) continue;
      const ds = wrapDiff(p.s - r.d, L);
      if (Math.abs(ds) < 2.6 && Math.abs(p.x - r.x) < 1.8) {
        if (p.type === 'fuel' && !r.human) continue;
        p.taken = p.type === 'coin' ? 8 : p.type === 'fuel' ? 6 : 12;
        if (p.type === 'coin') { if (!r.finished) r.coins++; if (r.human) r.coinFlash = 0.3; }
        else if (p.type === 'fuel') { r.fuel = Math.min(1, r.fuel + TUNE.can); toast(race, r, 'Fuel up!', 'good'); }
        else if (r.nitro < TUNE.nitroMax) { r.nitro++; toast(race, r, '+1 nitro', 'cool'); }
        break;
      }
    }
  }
  for (const r of race.racers) if (r.coinFlash) r.coinFlash = Math.max(0, r.coinFlash - dt);
}

function placeRacers(race) {
  const sorted = race.racers.slice().sort((a, b) => {
    if (a.out !== b.out) return a.out ? 1 : -1; // out of fuel counts as last
    if (a.out) return b.d - a.d;
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.d - a.d;
  });
  sorted.forEach((r, i) => { r.place = i + 1; });
  race.standings = sorted;
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function formatTime(t) {
  if (!isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

export { wrapS, LAPS };
