import './three-hook.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { TRACKS, CARS } = await import('../public/js/tracks.js');
const { buildTrack, frameAt } = await import('../public/js/track.js');
const { createRace, stepRace, TUNE } = await import('../public/js/race.js');
const { newRun, nextRace, finishStage, cutFor, POINTS } = await import('../public/js/modes.js');
const { cleanCar, newCar, raceCar } = await import('../public/js/parts.js');

const tracks = TRACKS.map(buildTrack);
// Steers toward the middle of the road and lifts for sharp bends.
function drive(race, brain = {}) {
  const r = race.racers.find((o) => o.human);
  for (let i = 0; i < 120 * 60 * 12 && race.state !== 'done'; i++) {
    const k = frameAt(race.track, r.d + 12).kappa;
    const need = (TUNE.drift * r.v * r.v * k - r.x * 3 - r.vl * 1.5) / 34;
    stepRace(race, [{ throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, need)), nitro: false, ...brain.input?.(r, k) }], 1 / 60);
    brain.each?.(r);
  }
  return r;
}
const human = () => [{ color: '#fff', car: CARS[0] }];

test('every track can be finished, at a sensible pace', () => {
  for (const track of tracks) {
    const race = createRace(track, human(), { laps: 2 });
    const r = drive(race);
    assert.ok(r.finished && !r.out, track.def.id);
    const pace = (track.length * 2) / r.finishTime;
    assert.ok(pace > 45 && pace < 80, `${track.def.id} ${pace}`);
    assert.ok(race.racers.every((o) => Number.isFinite(o.d) && Math.abs(o.x) < 20));
  }
});

test('on touch, the car stays on the road by itself', () => {
  for (const track of tracks) {
    const race = createRace(track, human(), { laps: 2, solo: true });
    let off = 0;
    const r = drive(race, { input: () => ({ auto: true, steer: 0 }), each: (o) => { if (o.offroad) off++; } });
    assert.ok(r.finished && off < 60, `${track.def.id}: ${off} steps off the road`);
  }
});

test('fuel: cans are needed, and an empty tank ends the race', () => {
  const dry = createRace(tracks[0], human(), { laps: 5, fuel: true });
  dry.pickups.length = 0;
  const r = drive(dry);
  assert.equal(r.out, true);
  assert.equal(r.place, 8);
  assert.ok(r.d > TUNE.tank * 0.9 && r.d < TUNE.tank * 1.6, String(r.d));
  const race = createRace(tracks[0], human(), { laps: 2, fuel: true });
  const cans = race.pickups.filter((p) => p.type === 'fuel');
  assert.ok(cans.length >= 3);
  for (const p of cans) p.x = 0;
  assert.equal(drive(race).out, false);
});

test('a held drift gives a boost', () => {
  const race = createRace(tracks[0], human(), { laps: 2, solo: true });
  let best = 0, boosts = 0, was = 0;
  drive(race, {
    input: (r, k) => (Math.abs(k) > 0.004 && r.v > 40 && Math.abs(r.x) < 5 ? { brake: 1, steer: Math.sign(k) } : null),
    each: (r) => { best = Math.max(best, r.driftLevel); if (r.boostT > was) boosts++; was = r.boostT; },
  });
  assert.ok(best >= 1 && boosts >= 1, `level ${best}, boosts ${boosts}`);
});

const result = (names) => names.map((name, i) => ({ name, human: name === 'Me', place: i + 1, finishTime: 100 + i, out: false }));
test('tournament adds up points over four different tracks', () => {
  const run = newRun('tour');
  assert.equal(new Set(run.tracks).size, 4);
  for (let i = 0; i < 4; i++) { assert.equal(run.over, false); finishStage(run, result(i ? ['Me', 'Nova'] : ['Nova', 'Me'])); }
  assert.equal(run.over, true);
  assert.deepEqual(run.points, { Me: POINTS[1] + 30, Nova: POINTS[0] + 24 });
});

test('a driver named like a rival keeps their own points', () => {
  assert.ok(!newRun('tour', { driver: 'Nova' }).rivals.some((r) => r.name === 'Nova'));
});

test('endurance goes on until the cut is missed, and gets harder', () => {
  const run = newRun('endurance');
  const first = nextRace(run).opts.skill;
  for (let i = 0; i < 5; i++) finishStage(run, result(['Nova', 'Me']));
  assert.equal(run.cleared, 5);
  assert.equal(run.time, 505);
  assert.ok(nextRace(run).opts.skill > first && nextRace(run).opts.fuel);
  assert.equal(cutFor(run.stage), 4);
  finishStage(run, result(['a', 'b', 'c', 'd', 'Me']));
  assert.ok(run.over);
  assert.equal(run.cleared, 5);
});

test('custom cars are checked', () => {
  const car = newCar();
  assert.deepEqual(cleanCar({ ...car, extra: 1 }), car);
  assert.equal(raceCar(car).top, 1);
  for (const bad of [{ tune: [4, 4, 4, 0] }, { tune: [5, 0, 0, 0] }, { tune: [2, 2, 2] }, { name: '<img>' }, { body: 'x' }, { paint: 'red' }, { id: '../a' }]) assert.equal(cleanCar({ ...car, ...bad }), null, JSON.stringify(bad));
  assert.equal(cleanCar(null), null);
});
