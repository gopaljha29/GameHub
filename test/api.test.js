import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunline-'));
let child, base;
before(async () => {
  child = spawn(process.execPath, ['server.js'], { cwd: path.join(import.meta.dirname, '..'), env: { ...process.env, PORT: '0', DATA_DIR: dir } });
  child.stderr.pipe(process.stderr);
  base = await new Promise((r) => child.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) r(`http://127.0.0.1:${m[1]}`); }));
});
after(async () => {
  child.kill();
  await new Promise((r) => child.once('exit', r));
  fs.rmSync(dir, { recursive: true, force: true });
});

function client() {
  let cookie = '';
  return async (p, body, headers = {}) => {
    const res = await fetch(`${base}/api/${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', cookie, ...headers } });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, set, cookie, ...(await res.json()) };
  };
}
const PASS = 'fixture-pass-one', NEXT = 'fixture-pass-two';
const signUp = async (username) => { const c = client(); const r = await c('register', { username, password: PASS, avatar: 'cool-cat' }); assert.equal(r.status, 200, r.error); return c; };

test('register, sign out, sign in', async () => {
  const c = client();
  const r = await c('register', { username: 'Ana', password: PASS, avatar: 'cool-cat' });
  assert.deepEqual(r.user, { username: 'Ana', avatar: 'cool-cat' });
  assert.match(r.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await c('me')).user.username, 'Ana');
  const old = r.cookie;
  await c('logout', {});
  assert.equal((await client()('me', undefined, { cookie: old })).user, null, 'old cookie is dead');
  assert.equal((await c('login', { username: 'ana', password: 'wrong-pass' })).status, 401);
  assert.equal((await c('login', { username: 'ana', password: PASS })).status, 200);
  const raw = fs.readFileSync(path.join(dir, 'game.db')).toString('latin1') + fs.readFileSync(path.join(dir, 'game.db-wal')).toString('latin1');
  assert.ok(!raw.includes(PASS) && !raw.includes(old.split('=')[1]), 'no plain password or token on disk');
});

test('rejects bad profiles', async () => {
  const c = client();
  for (const [username, password, avatar, status] of [
    ['ANA', PASS, 'cool-cat', 409], ['<b>x</b>', PASS, 'cool-cat', 400], ['ab', PASS, 'cool-cat', 400],
    ['bob', 'short', 'cool-cat', 400], ['bob', 'password123', 'cool-cat', 400], ['bob', PASS, '../../x', 400],
  ]) assert.equal((await c('register', { username, password, avatar })).status, status, username);
});

test('password change signs out other devices', async () => {
  const a = await signUp('Pia'), b = client();
  await b('login', { username: 'Pia', password: PASS });
  assert.equal((await a('password', { current: 'nope-nope', next: NEXT })).status, 403);
  assert.equal((await a('password', { current: PASS, next: NEXT })).status, 200);
  assert.equal((await a('me')).user.username, 'Pia');
  assert.equal((await b('me')).user, null);
  assert.equal((await a('avatar', { avatar: 'space-cow' })).user.avatar, 'space-cow');
});

test('blocks other origins, non-JSON and big bodies', async () => {
  const c = client();
  assert.equal((await c('logout', {}, { origin: 'http://evil.test' })).status, 403);
  assert.equal((await c('logout', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await c('login', { username: 'x'.repeat(9000) })).status, 413);
});

test('files outside public are not served', async () => {
  for (const p of ['/..%5cdata%5cgame.db', '/%2e%2e/server.js', '/data/game.db', '/server.js']) assert.notEqual((await fetch(base + p)).status, 200, p);
});

test('race times need a real, plausible race', async () => {
  const c = await signUp('Rex');
  assert.equal((await client()('race/start', { track: 'sunset-loop', laps: 2 })).status, 401);
  const start = async () => (await c('race/start', { track: 'sunset-loop', laps: 2 })).ticket;
  const run = { timeMs: 100000, lapMs: 45000, car: 'tuk' };
  assert.equal((await c('race/finish', { ...run, ticket: 'made-up' })).status, 400);
  assert.equal((await c('race/finish', { ...run, ticket: await start() })).status, 400, 'faster than real time');
  assert.equal((await c('race/finish', { ...run, timeMs: 10, lapMs: 5, ticket: await start() })).status, 400, 'faster than the cars');
  const other = await signUp('Max2');
  assert.equal((await other('race/finish', { ...run, ticket: await start() })).status, 400, "someone else's ticket");
});

test('leaderboard keeps the best run per driver', async () => {
  const d = new DatabaseSync(path.join(dir, 'game.db'));
  d.exec('PRAGMA busy_timeout = 3000');
  const id = (n) => d.prepare('SELECT id FROM users WHERE username = ?').get(n).id;
  const add = d.prepare("INSERT INTO runs (user_id, track, laps, time_ms, lap_ms, car, created_at) VALUES (?, 'cliff-run', ?, ?, ?, 'bolt', 1)");
  add.run(id('Rex'), 3, 200000, 60000); add.run(id('Rex'), 3, 180000, 59000); add.run(id('Pia'), 3, 190000, 50000); add.run(id('Ana'), 2, 90000, 44000);
  d.close();
  const c = client();
  await c('login', { username: 'Pia', password: NEXT });
  const three = await c('leaderboard?track=cliff-run&board=3');
  assert.deepEqual(three.rows.map((r) => [r.rank, r.username, r.ms]), [[1, 'Rex', 180000], [2, 'Pia', 190000]]);
  assert.equal(three.me.rank, 2);
  assert.ok(!JSON.stringify(three).includes('userId'));
  assert.deepEqual((await c('leaderboard?track=cliff-run&board=lap')).rows.map((r) => r.username), ['Ana', 'Pia', 'Rex']);
  assert.equal((await c('leaderboard?track=nope&board=3')).status, 400);
});

test('repeated wrong passwords are blocked', async () => {
  const c = client();
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await c('login', { username: 'Max2', password: 'wrong-guess' })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 401, 429]);
});

test('garage: cars are checked, saved per driver, and can set times', async () => {
  const c = await signUp('Gus');
  const car = { id: 'cabcdefgh', name: 'Red One', body: 'race', wheels: 'wheel-racing', spoiler: 'none', finish: 'gloss', ride: 'low', paint: '#ff3f4f', accent: '#f4f6fb', rim: '#ffd21f', tune: [2, 2, 2, 2] };
  assert.equal((await client()('garage')).status, 401);
  assert.deepEqual((await c('garage')).cars, []);
  assert.deepEqual((await c('garage', { cars: [{ ...car, admin: true }] })).cars, [car]);
  assert.deepEqual((await c('garage')).cars, [car]);
  for (const cars of [[{ ...car, tune: [4, 4, 4, 4] }], [{ ...car, name: '<b>' }], [car, car], Array(7).fill(car), 'x']) assert.equal((await c('garage', { cars })).status, 400);
  assert.deepEqual((await (await signUp('Hal'))('garage')).cars, []);
});

test('endurance stages need real time to pass', async () => {
  const c = await signUp('Ida');
  const { ticket } = await c('endurance/start', {});
  const stage = { ticket, track: 'sunset-loop', car: 'comet', timeMs: 100000 };
  assert.equal((await c('endurance/stage', stage)).status, 400, 'faster than real time');
  assert.equal((await c('endurance/stage', { ...stage, timeMs: 5 })).status, 400, 'faster than the cars');
  assert.equal((await c('race/finish', { ticket, timeMs: 1, lapMs: 1, car: 'comet' })).status, 400, 'wrong kind of ticket');
  const d = new DatabaseSync(path.join(dir, 'game.db'));
  d.exec('PRAGMA busy_timeout = 3000');
  const add = d.prepare('INSERT INTO endurance (user_id, stages, time_ms, car, created_at) VALUES ((SELECT id FROM users WHERE username = ?), ?, ?, ?, 1)');
  add.run('Ida', 3, 300000, '*Red One'); add.run('Ida', 5, 520000, 'comet'); add.run('Gus', 5, 500000, 'bolt');
  d.close();
  const b = await c('leaderboard?board=endurance');
  assert.deepEqual(b.rows.map((r) => [r.rank, r.username, r.stages]), [[1, 'Gus', 5], [2, 'Ida', 5]]);
});

test('unchanged files are not sent again', async () => {
  const a = await fetch(base + '/models/cars/race.glb');
  assert.equal(a.headers.get('content-type'), 'model/gltf-binary');
  assert.equal((await fetch(base + '/models/cars/race.glb', { headers: { 'If-None-Match': a.headers.get('etag') } })).status, 304);
});
