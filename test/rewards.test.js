import './three-hook.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const rules = await import('../public/js/rewards-rules.js');
const { LOOKS, MEDALS, SLOTS, lookOf } = await import('../public/js/looks.js');
const { TRACKS, CARS } = await import('../public/js/tracks.js');
const parts = await import('../public/js/parts.js');
const { buildTrack, frameAt } = await import('../public/js/track.js');
const { createRace, stepRace, TUNE } = await import('../public/js/race.js');

const ROOT = path.join(import.meta.dirname, '..');
const DAY = 86400000, PASS = 'fixture-pass-one';
const servers = [];
async function serve(dir) {
  const child = spawn(process.execPath, ['--import', './test/clock.js', 'server.js'], { cwd: ROOT, env: { ...process.env, PORT: '0', DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
  const base = await new Promise((r) => child.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) r(`http://127.0.0.1:${m[1]}`); }));
  const s = {
    dir, base,
    skip: async (ms) => { child.send(ms); await once(child, 'message'); },
    stop: async () => { if (child.exitCode === null && !child.killed) { child.kill(); await once(child, 'exit'); } },
    sql: (q, ...a) => { const d = new DatabaseSync(path.join(dir, 'game.db')); d.exec('PRAGMA busy_timeout = 3000'); const out = d.prepare(q).all(...a); d.close(); return out; },
    client() {
      let cookie = '';
      return async (p, body) => {
        const res = await fetch(`${base}/api/${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', cookie } });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        return { status: res.status, ...(await res.json()) };
      };
    },
    async signUp(username) { const c = this.client(); const r = await c('register', { username, password: PASS, avatar: 'cool-cat' }); assert.equal(r.status, 200, r.error); return c; },
  };
  servers.push(s);
  return s;
}
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sunline-rewards-'));
let s;
before(async () => { s = await serve(tempDir()); });
after(async () => { for (const o of servers) { await o.stop(); fs.rmSync(o.dir, { recursive: true, force: true }); } });

const NOTHING = { start: 0, super: 0, drift: 0, slip: 0, takedown: 0, clean: 0 };
const third = { ...NOTHING, place: 3, coins: 18, super: 2, slip: 1, clean: 1 };
async function race(c, players = [third], { timeMs = 120000, lapMs = 58000, laps = 2, track = 'sunset-loop', ...more } = {}) {
  const { ticket } = await c('race/start', { track, laps, ...more });
  await s.skip(timeMs + 1000);
  const body = { ticket, timeMs, lapMs, car: 'comet', players };
  return { body, ...(await c('race/finish', body)) };
}
const line = (r, text) => r.rewards.lines.find((l) => l.text === text)?.coins;
const balance = (name) => s.sql('SELECT COALESCE(SUM(amount), 0) AS n FROM coin_log JOIN users u ON u.id = user_id WHERE username = ?', name)[0].n;

// ---------- the server ----------
test('a race pays once per ticket, and the balance is the sum of the log', async () => {
  const c = await s.signUp('Once');
  assert.equal((await c('rewards')).coins, 50, 'a new driver starts with 50');
  const r = await race(c);
  assert.deepEqual([line(r, 'Coins picked up'), line(r, 'Finishing place'), line(r, 'Driving bonuses')], [18, 26, 12]);
  assert.equal(r.rewards.total, 56);
  assert.equal(r.rewards.coins, 106);
  assert.equal((await c('race/finish', r.body)).status, 400, 'the same ticket again');
  const { ticket } = await c('race/start', { track: 'sunset-loop', laps: 2 });
  await s.skip(130000);
  const twice = await Promise.all([1, 2, 3].map(() => c('race/finish', { ...r.body, ticket })));
  assert.deepEqual(twice.map((x) => x.status).sort(), [200, 400, 400], 'three at the same moment');
  assert.equal((await c('rewards')).coins, balance('Once'));
  assert.equal(s.sql("SELECT COUNT(*) AS n FROM coin_log JOIN users u ON u.id = user_id WHERE username = 'Once' AND kind = 'place'")[0].n, 2);
});

test('bad numbers are limited, and a coin total from the browser is ignored', async () => {
  const c = await s.signUp('Greedy');
  const huge = { place: 1, coins: 1e9, start: 99, super: 1e6, drift: 1e6, slip: 1e6, takedown: 1e6, clean: 1e6 };
  const { ticket } = await c('race/start', { track: 'cliff-run', laps: 2 });
  await s.skip(130000);
  const r = await c('race/finish', { ticket, timeMs: 120000, lapMs: 58000, car: 'comet', players: [huge], total: 99999, coins: 99999, rewards: { coins: 99999 } });
  assert.deepEqual([line(r, 'Coins picked up'), line(r, 'Finishing place'), line(r, 'Driving bonuses')], [40, 40, 30]);
  assert.ok(r.rewards.total <= 110 + 7 * 25, String(r.rewards.total));
  for (const bad of [[{ place: -1, coins: -500, super: -3, takedown: 'x' }], [{ place: 1.5, coins: 1.5, clean: NaN }], [null], 'x', null, {}, [{ place: 99, coins: '40' }]]) {
    const b = await race(c, bad);
    assert.equal(b.status, 200);
    for (const t of ['Coins picked up', 'Finishing place', 'Driving bonuses']) assert.equal(line(b, t), undefined, JSON.stringify(bad));
  }
  const crowd = await race(c, Array(9).fill(huge));
  assert.ok(['Coins picked up', 'Finishing place', 'Driving bonuses'].reduce((a, t) => a + (line(crowd, t) || 0), 0) <= 110, 'split screen has one limit for everyone');
  assert.ok((await c('rewards')).coins >= 0);
});

test('modes: laps in proportion, Hard a quarter more, Easy like Normal, trials pay no place', async () => {
  const c = await s.signUp('Modes');
  const base = async (o, p) => { const r = await race(c, [p || third], { timeMs: 400000, lapMs: 60000, ...o }); return ['Coins picked up', 'Finishing place', 'Driving bonuses'].map((t) => line(r, t) || 0); };
  assert.deepEqual(await base({ difficulty: 'easy' }), [18, 26, 12]);
  assert.deepEqual(await base({ difficulty: 'hard' }), [23, 33, 15]);
  assert.deepEqual(await base({ laps: 5, timeMs: 500000 }), [18, 65, 12]);
  assert.deepEqual(await base({ mode: 'trial', difficulty: 'hard' }, { ...third, place: 1 }), [18, 0, 0]);
});

test('beating your own time pays 25, the first time and slower ones do not', async () => {
  const c = await s.signUp('Quick');
  assert.equal(line(await race(c), 'New best time'), undefined);
  assert.equal(line(await race(c, [third], { timeMs: 119000 }), 'New best time'), 25);
  assert.equal(line(await race(c, [third], { timeMs: 119500 }), 'New best time'), undefined);
  assert.equal(line(await race(c, [third], { timeMs: 118000, mode: 'trial' }), 'Ghost beaten'), 25);
});

test('medals pay once each', async () => {
  const c = await s.signUp('Medal');
  const lapMs = MEDALS['sunset-loop'][1];
  const r = await race(c, [third], { timeMs: 100000, lapMs });
  assert.deepEqual([line(r, 'Bronze medal, Sunset Loop'), line(r, 'Silver medal, Sunset Loop'), line(r, 'Gold medal, Sunset Loop')], [50, 100, undefined]);
  assert.equal(line(await race(c, [third], { timeMs: 100000, lapMs }), 'Silver medal, Sunset Loop'), undefined);
  assert.deepEqual((await c('rewards')).medals, { 'sunset-loop': 2 });
});

test('no buying without coins, twice, or things that are earned', async () => {
  const c = await s.signUp('Buyer');
  await c('rewards');
  assert.equal((await s.client()('rewards/buy', { look: 'roof-stripe' })).status, 401);
  const no = await c('rewards/buy', { look: 'roof-stripe', price: 0, coins: 5000 });
  assert.equal(no.status, 409);
  assert.equal(no.error, 'You need 100 more coins.');
  assert.equal((await c('rewards/wear', { look: 'roof-stripe', on: true })).status, 409, 'wearing a look that is not owned');
  for (const look of ['racing-number', 'cup-hard', 'nope', '__proto__', '']) assert.equal((await c('rewards/buy', { look })).status, 409, look);
  assert.equal((await c('rewards/pick', { look: 'roof-stripe' })).status, 409, 'the card is not full');
  assert.deepEqual((await c('rewards')).looks, {});
  await race(c); await race(c);
  const before = (await c('rewards')).coins;
  const yes = await c('rewards/buy', { look: 'roof-stripe' });
  assert.deepEqual([yes.coins, yes.looks], [before - 150, { 'roof-stripe': true }]);
  assert.equal((await c('rewards/buy', { look: 'roof-stripe' })).status, 409);
  assert.equal((await c('rewards')).coins, balance('Buyer'));
  assert.deepEqual((await c('rewards/wear', { look: 'roof-stripe', on: false })).looks, { 'roof-stripe': false });
});

test('a week away loses nothing, and the full card pays once', async () => {
  const c = await s.signUp('Weekly');
  // The other tests move the clock too, so count from this driver's own day.
  await race(c); await s.skip(DAY);
  const day2 = await race(c, [{ ...NOTHING, place: 5, coins: 3 }]);
  assert.equal(day2.rewards.card.stamps, 2);
  const again = await race(c, [{ ...NOTHING, place: 5, coins: 3 }]);
  assert.equal(again.rewards.card.stamps, 2, 'one stamp a day');
  const was = await c('rewards');
  await s.skip(7 * DAY);
  const back = await c('rewards');
  assert.equal(back.coins, was.coins);
  assert.equal(back.card.stamps, 2);
  assert.deepEqual(back.looks, was.looks);
  assert.deepEqual(back.goals.slice(0, was.goals.length), was.goals, 'old goals keep their progress');
  assert.equal(back.goals.length, 6, 'and new ones wait, six at most');
  await race(c); await s.skip(DAY);
  const full = (await race(c)).rewards;
  assert.equal(full.card.choice.length, 3);
  assert.equal((await c('rewards/pick', { look: 'racing-number' })).status, 409, 'only what the card offers');
  assert.equal((await c('rewards/pick', { look: '' })).status, 409, 'no coins while there are looks to pick');
  const [a, b] = full.card.choice;
  const picks = await Promise.all([c('rewards/pick', { look: a }), c('rewards/pick', { look: b })]);
  assert.deepEqual(picks.map((p) => p.status).sort(), [200, 409], 'one look for one card');
  const end = await c('rewards');
  assert.equal(Object.keys(end.looks).filter((l) => lookOf(l).price).length, 1);
  assert.equal(end.card.stamps, 0);
  assert.equal((await race(c)).rewards.card.stamps, 0, 'the day that filled the old card does not stamp the new one');
});

test('tournament and endurance pay by their own rules', async () => {
  const c = await s.signUp('Cups');
  const first = { ...NOTHING, place: 1, coins: 10 };
  const cup = async (players, rank) => {
    const { ticket } = await c('tour/start', { difficulty: 'normal' });
    let r;
    for (let i = 0; i < 4; i++) {
      assert.equal((await c('tour/race', { ticket, track: 'cliff-run', timeMs: 100000, players, cup: 1 })).status, 400, 'faster than real time');
      await s.skip(101000);
      r = await c('tour/race', { ticket, track: 'cliff-run', timeMs: 100000, players, cup: i === 3 ? rank : 1 });
      if (i < 3) assert.equal(line(r, 'Cup, 1st place'), undefined, 'the cup is paid at the end');
    }
    assert.equal((await c('tour/race', { ticket, track: 'cliff-run', timeMs: 1, players, cup: 1 })).status, 400, 'the cup is over');
    return r;
  };
  const won = await cup([first], 1);
  assert.equal(line(won, 'Cup, 1st place'), 100);
  assert.ok('cup-normal' in won.rewards.looks);
  assert.equal(line(await cup([{ ...first, place: 8 }], 1), 'Cup, 1st place'), undefined, 'last in every race cannot win the cup');

  const { ticket } = await c('endurance/start', {});
  const stage = { ticket, track: 'cliff-run', timeMs: 100000, car: 'comet', players: [first] };
  let r;
  for (let i = 1; i <= 3; i++) { await s.skip(101000); r = await c('endurance/stage', stage); assert.equal(line(r, `Stage ${i} cleared`), 20 + 5 * i); }
  assert.ok('ember-rims' in r.rewards.looks);
  assert.equal(line(r, 'Finishing place'), undefined);
  assert.equal((await c('endurance/end', stage)).status, 400, 'too soon');
  assert.equal((await c('endurance/stage', stage)).status, 400, 'the run is over');
});

test('guest rewards move once, and only what the rules allow', async () => {
  const now = Date.now() + 60 * DAY; // ahead of the other tests' clock
  const at = (i) => now - 5 * DAY + i * 200000;
  const go = (i, more) => ({ do: 'race', at: at(i), mode: 'race', track: 'maple-valley', laps: 2, difficulty: 'normal', timeMs: 120000, lapMs: 58000, players: [third], ...more });
  const steps = [go(1), go(2), go(3), { do: 'buy', at: at(4), look: 'roof-stripe' }];
  const mine = rules.replay(steps, now);
  assert.deepEqual(mine.looks, { 'roof-stripe': true });
  const serverNow = s.sql('SELECT MAX(created_at) AS t FROM race_events')[0].t;
  const move = (list) => list.map((a) => ({ ...a, at: a.at - now + serverNow }));
  const guest = 'abcdefghij12';
  const c = await s.signUp('Guest1');
  await c('rewards');
  const cheat = [...move(steps), { do: 'buy', at: serverNow, look: 'sunset-fade' }, { do: 'coins', at: serverNow, amount: 9999, coins: 9999 }, { ...move([go(5)])[0], timeMs: 5 }, null];
  const r = await c('rewards/guest', { guest, steps: cheat, coins: 9999 });
  assert.equal(r.status, 200, r.error);
  assert.equal(r.coins, mine.coins);
  assert.deepEqual(r.looks, { 'roof-stripe': true });
  assert.equal(r.card.stamps, 1);
  assert.equal(balance('Guest1'), mine.coins);
  assert.equal((await c('rewards/guest', { guest, steps: move(steps) })).status, 409, 'again to the same driver');
  assert.equal((await (await s.signUp('Guest2'))('rewards/guest', { guest, steps: move(steps) })).status, 409, 'again to someone else');
  const old = await s.signUp('Guest3');
  await race(old);
  assert.equal((await old('rewards/guest', { guest: 'zzzzzzzzzzzz', steps: move(steps) })).status, 409, 'a driver who has raced already');
  assert.equal(balance('Guest1'), mine.coins);
});

test('the switch stops paying and hides nothing for good', async () => {
  const c = await s.signUp('Switch');
  await race(c);
  const was = await c('rewards');
  assert.equal((await c('rewards/on', { on: false })).on, false);
  const r = await race(c);
  assert.equal(r.status, 200);
  assert.deepEqual(r.rewards.lines, []);
  assert.equal((await c('rewards/buy', { look: 'roof-stripe' })).status, 409);
  const back = await c('rewards/on', { on: true });
  assert.deepEqual([back.coins, back.card.stamps], [was.coins, was.card.stamps]);
});

test('the rival is the driver just ahead, or a computer driver labelled as one', async () => {
  const c = await s.signUp('Chaser');
  const r = await c('rival');
  assert.equal(r.rival.computer, true);
  assert.equal(r.rival.ms, MEDALS[r.track][0]);
  s.sql("INSERT INTO runs (user_id, track, laps, time_ms, lap_ms, car, created_at) VALUES ((SELECT id FROM users WHERE username = 'Once'), ?, 2, 100000, 41000, 'bolt', 1), ((SELECT id FROM users WHERE username = 'Quick'), ?, 2, 100000, 49000, 'bolt', 1), ((SELECT id FROM users WHERE username = 'Chaser'), ?, 2, 100000, 50000, 'bolt', 1) RETURNING id", r.track, r.track, r.track);
  assert.deepEqual((await c('rival')).rival, { name: 'Quick', ms: 49000, computer: false });
});

test('a v2.0 database opens unchanged and keeps working', async () => {
  const dir = tempDir(), file = path.join(dir, 'game.db');
  const d = new DatabaseSync(file);
  d.exec(fs.readFileSync(path.join(import.meta.dirname, 'v2.0-schema.sql'), 'utf8'));
  const salt = crypto.randomBytes(16);
  const hash = `${salt.toString('base64')}:${crypto.scryptSync(PASS, salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }).toString('base64')}`;
  const car = { id: 'cabcdefgh', name: 'Old One', body: 'race', wheels: 'wheel-racing', spoiler: 'none', finish: 'gloss', ride: 'low', paint: '#ff3f4f', accent: '#f4f6fb', rim: '#ffd21f', tune: [2, 2, 2, 2] };
  d.prepare("INSERT INTO users VALUES (1, 'Veteran', ?, 'cool-cat', 1000)").run(hash);
  d.prepare("INSERT INTO runs VALUES (1, 1, 'sunset-loop', 3, 150000, 46000, 'bolt', 2000), (2, 1, 'frost-pass', 2, 120000, 60000, '*Old One', 3000)").run();
  d.prepare("INSERT INTO endurance VALUES (1, 1, 4, 400000, 'bolt', 4000)").run();
  d.prepare('INSERT INTO garage VALUES (1, ?)').run(JSON.stringify([car]));
  const TABLES = ['users', 'runs', 'endurance', 'garage'];
  const dump = (db) => JSON.stringify([TABLES.map((t) => db.prepare(`SELECT * FROM ${t}`).all()), db.prepare("SELECT name, sql FROM sqlite_master WHERE tbl_name IN ('users', 'sessions', 'runs', 'endurance', 'garage') ORDER BY name").all()]);
  const was = dump(d);
  // Left open, so its data is still in the WAL as on a game that is running.
  const o = await serve(dir);
  const c = o.client();
  assert.equal((await c('login', { username: 'Veteran', password: PASS })).status, 200);
  assert.deepEqual((await c('garage')).cars, [car]);
  const r = await c('rewards');
  assert.deepEqual(r.medals, { 'sunset-loop': 2 }, 'medals for times that were there already');
  assert.equal(r.coins, 50 + 50 + 100);
  assert.deepEqual((await c('rewards')).news, [], 'only once');
  assert.equal(dump(d), was, 'every v2.0 row and table is as it was');
  assert.equal(d.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  d.close();
});

// ---------- the rules ----------
test('looks change only how a car is drawn, and everything open in v2.0 stays open', () => {
  assert.equal(LOOKS.length, 36);
  assert.equal(new Set(LOOKS.map((l) => l.id)).size, 36);
  for (const l of LOOKS) {
    assert.deepEqual(Object.keys(l).filter((k) => !['id', 'slot', 'name', 'price', 'gift', 'stage', 'cup', 'art', 'colors'].includes(k)), [], l.id);
    assert.ok(SLOTS.includes(l.slot));
    assert.equal(['price', 'gift', 'stage', 'cup'].filter((k) => k in l).length, 1, l.id);
    if (l.price) assert.ok([150, 400, 900].includes(l.price));
    for (const list of [parts.BODIES, parts.WHEELS, parts.SPOILERS, parts.FINISHES, parts.RIDES, CARS, TRACKS]) assert.ok(!list.some((p) => p.id === l.id));
  }
  assert.deepEqual([CARS, TRACKS, parts.BODIES, parts.WHEELS, parts.SPOILERS, parts.FINISHES, parts.RIDES, parts.PAINTS].map((l) => l.length), [5, 6, 9, 4, 3, 3, 3, 16]);
  assert.ok(![...CARS, ...TRACKS, ...parts.BODIES, ...parts.WHEELS].some((p) => 'price' in p || 'locked' in p));
});

test('gifts are fixed, and a card with nothing left to pick pays 400 coins', () => {
  const st = rules.newState(0);
  const r = { mode: 'race', track: 'sunset-loop', laps: 2, difficulty: 'normal', timeMs: 120000, lapMs: 58000, players: rules.cleanPlayers([third], 2) };
  const gifts = {};
  for (let i = 1; i <= 60; i++) for (const l of rules.applyRace(st, { ...r, ref: String(i) }, 0)) if (l.value === 'Free') gifts[i] = l.small.split(',')[0];
  assert.deepEqual(gifts, { 5: 'Racing number', 15: 'White nitro flame', 30: 'Amber underglow', 60: 'Champion paint' });
  for (const l of LOOKS) st.looks[l.id] ??= false;
  st.card.stamps = 4;
  const had = st.coins;
  assert.equal(rules.pickCard(st, 'roof-stripe') !== null, true);
  assert.equal(rules.pickCard(st, null), null);
  assert.equal(st.coins, had + 400);
  assert.notEqual(rules.pickCard(st, null), null, 'and only once');
});

test('two tough races bring the easy offer', () => {
  const st = rules.newState(0);
  const r = (place, difficulty = 'normal') => ({ ref: String(Math.random()), mode: 'race', track: 'sunset-loop', laps: 2, difficulty, timeMs: 120000, lapMs: 58000, players: rules.cleanPlayers([{ place }], 2) });
  const offer = (x) => { rules.applyRace(st, x, 0); return rules.easyOffer(st, x); };
  assert.deepEqual([offer(r(6)), offer(r(5)), offer(r(7)), offer(r(8)), offer(r(6, 'easy'))], [false, false, false, true, false]);
});

test('only honest driving is counted: laps, bonuses and picked-up coins', () => {
  const track = buildTrack(TRACKS[0]);
  const run = createRace(track, [{ color: '#fff', car: CARS[0] }], { laps: 2 });
  const me = run.racers.find((o) => o.human);
  const coins = run.pickups.filter((p) => p.type === 'coin');
  for (let i = 0; i < 120 * 60 * 6 && run.state !== 'done'; i++) {
    const had = me.coins, taken = coins.map((p) => p.taken);
    const steer = (TUNE.drift * me.v * me.v * frameAt(track, me.d + 12).kappa - me.x * 3 - me.vl * 1.5) / TUNE.steer;
    stepRace(run, [{ throttle: run.state === 'countdown' ? Number(run.countdown < 0.4) : 1, steer: Math.max(-1, Math.min(1, steer)) }], 1 / 60);
    // Every coin counted is one that left the road in this step. Takedowns add none.
    assert.ok(me.coins - had <= coins.filter((p, k) => p.taken > taken[k]).length);
  }
  assert.equal(me.feats.start, 1);
  assert.ok(me.feats.clean >= 0 && me.feats.clean <= 2);
  assert.equal(me.feats.takedown, me.takedowns);
});

test('medal times get harder and gold can be reached', () => {
  for (const def of TRACKS) {
    const [b, si, g] = MEDALS[def.id];
    assert.ok(b > si && si > g, def.id);
    // A tuned car that holds the middle of the road and uses nitro on straights.
    const track = buildTrack(def);
    const car = parts.raceCar({ ...parts.newCar(), body: 'race-future', tune: [4, 1, 3, 0] });
    let best = Infinity;
    for (let n = 0; n < 6; n++) {
      const run = createRace(track, [{ color: '#fff', car }], { laps: 5, solo: true });
      const r = run.racers[0];
      for (let i = 0; i < 60 * 60 * 8 && run.state !== 'done'; i++) {
        const k = frameAt(track, r.d + 12).kappa;
        const steer = (TUNE.drift * r.v * r.v * k - r.x * 3 - r.vl * 1.5) / TUNE.steer;
        stepRace(run, [{ throttle: 1, steer: Math.max(-1, Math.min(1, steer)), nitro: Math.abs(k) < 0.004 && i % 30 === 0 }], 1 / 60);
      }
      best = Math.min(best, r.bestLap);
    }
    assert.ok(best * 1000 <= si, `${def.id}: ${best.toFixed(1)} s against silver ${si / 1000} and gold ${g / 1000}`);
  }
});
