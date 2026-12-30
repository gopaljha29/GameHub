// Sunline Rush server: the game's files, player accounts and the leaderboard.
// Run: node server.js   (PORT changes the port, DATA_DIR the database folder)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from './db.js';
import {
  HttpError, hashPassword, verifyPassword, checkPassword,
  startSession, endSession, currentUser, limit, clearLimit,
} from './auth.js';
import { TRACKS, CARS, SERIES_LAPS } from './public/js/tracks.js';
import { MAX_TOP, MAX_CUSTOM_CARS, cleanCar } from './public/js/parts.js';
import { cleanPlayers, cupPlace, POINTS } from './public/js/rewards-rules.js';
import { paidRace, rewardsOf, change, moveGuest, setOn, rivalOf, event, visit } from './rewards.js';

const PORT = process.env.PORT === undefined ? 8080 : Number(process.env.PORT);
const ROOT = path.join(import.meta.dirname, 'public');
const AVATARS = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'avatars', 'avatars.json'), 'utf8')).map((a) => a.id));
const LAPS = [2, 3, 5];
const MIN = 60000;

// ---------- who may connect ----------
const local = new net.BlockList();
for (const [ip, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]]) local.addSubnet(ip, bits);
const clientIp = (req) => (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
const isLocal = (ip) => net.isIPv4(ip) && local.check(ip);

// ---------- races ----------
// A race gets a ticket at the start. A finish needs that ticket, and its time
// cannot be shorter than the real time since then or than the cars' top speed allows.
const TOP_SPEED = 88 * Math.max(MAX_TOP, ...CARS.map((c) => c.top)) + 5; // nitro plus slipstream, m/s
const minLapMs = Object.fromEntries(TRACKS.map((t) => {
  const len = t.points.reduce((sum, p, i) => {
    const q = t.points[(i + 1) % t.points.length];
    return sum + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }, 0);
  return [t.id, (len / TOP_SPEED) * 1000];
}));
const tickets = new Map();
const TICKET_MS = 2 * 60 * MIN;

function newTicket(userId, info) {
  const now = Date.now();
  const mine = [];
  for (const [id, t] of tickets) {
    if (now - t.at > TICKET_MS) tickets.delete(id);
    else if (t.userId === userId) mine.push(id);
  }
  if (mine.length >= 10) tickets.delete(mine[0]);
  const id = crypto.randomUUID();
  tickets.set(id, { userId, ...info, at: now });
  return id;
}

// Each player's best run, ranked. board is a lap count, or 'lap' for best lap.
function ranking(track, board) {
  const lap = board === 'lap';
  const metric = lap ? 'lap_ms' : 'time_ms';
  return db.prepare(`
    WITH best AS (
      SELECT *, ${metric} AS ms, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY ${metric}, id) AS n
      FROM runs WHERE track = ? ${lap ? '' : 'AND laps = ?'}
    )
    SELECT RANK() OVER (ORDER BY ms) AS rank, u.id AS userId, u.username, u.avatar, b.car, b.ms, b.created_at AS at
    FROM best b JOIN users u ON u.id = b.user_id WHERE n = 1 ORDER BY ms, b.id
  `).all(...(lap ? [track] : [track, Number(board)]));
}

// Best endurance run of each player: most stages, then least time.
function enduranceRanking() {
  return db.prepare(`
    WITH best AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY stages DESC, time_ms, id) AS n FROM endurance)
    SELECT RANK() OVER (ORDER BY stages DESC, time_ms) AS rank, u.id AS userId, u.username, u.avatar, b.car, b.stages, b.time_ms AS ms, b.created_at AS at
    FROM best b JOIN users u ON u.id = b.user_id WHERE n = 1 ORDER BY b.stages DESC, b.time_ms, b.id
  `).all();
}

const garageOf = (userId) => JSON.parse(db.prepare('SELECT cars FROM garage WHERE user_id = ?').get(userId)?.cars || '[]');
// The name to store with a result: a ready-made car's id, or '*' and the name of a home-built one.
function carLabel(id, userId) {
  if (CARS.some((c) => c.id === id)) return id;
  const own = garageOf(userId).find((c) => c.id === id);
  return own ? `*${own.name}` : null;
}
function myTicket(id, user, kind) {
  const t = tickets.get(id);
  if (!t || t.userId !== user.id || t.kind !== kind) throw new HttpError(400, 'This race is no longer open, so its time was not saved.');
  return t;
}
const BAD_TIME = 'That time does not look right, so it was not saved.';

// ---------- api ----------
const publicUser = (u) => u && { username: u.username, avatar: u.avatar };
function need(user) { if (!user) throw new HttpError(401, 'Sign in first.'); return user; }
function needAvatar(id) { if (!AVATARS.has(id)) throw new HttpError(400, 'Pick one of the profile pictures.'); return id; }
function needTrack(id) { if (!TRACKS.some((t) => t.id === id)) throw new HttpError(400, 'Unknown track.'); return id; }
const text = (v) => (typeof v === 'string' ? v : '');
const oneOf = (list, v, other) => (list.includes(v) ? v : other);
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const TOUR_RACES = 4;

const routes = {
  'GET /api/me': ({ user }) => { if (user) visit(user.id); return { user: publicUser(user) }; },

  'POST /api/register': async ({ body, ip, res }) => {
    const username = text(body.username).trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw new HttpError(400, 'Use 3 to 16 letters, numbers or underscores for your driver name.');
    checkPassword(body.password, username);
    needAvatar(body.avatar);
    limit(`register|${ip}`, 10, 60 * MIN);
    const hash = await hashPassword(body.password);
    const row = db.prepare(`INSERT INTO users (username, password, avatar, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT DO NOTHING RETURNING *`).get(username, hash, body.avatar, Date.now());
    if (!row) throw new HttpError(409, 'That driver name is taken.');
    startSession(res, row.id);
    return { user: publicUser(row) };
  },

  'POST /api/login': async ({ body, ip, res }) => {
    const username = text(body.username).trim().slice(0, 32);
    const password = text(body.password).slice(0, 129);
    const key = `login|${ip}|${username.toLowerCase()}`;
    limit(`login|${ip}`, 30, 15 * MIN);
    limit(key, 6, 15 * MIN);
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!(await verifyPassword(password, row?.password))) throw new HttpError(401, 'Wrong driver name or password.');
    clearLimit(key);
    startSession(res, row.id);
    return { user: publicUser(row) };
  },

  'POST /api/logout': ({ req, res }) => { endSession(req, res); return { user: null }; },

  'POST /api/avatar': ({ body, user }) => {
    need(user);
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(needAvatar(body.avatar), user.id);
    return { user: { username: user.username, avatar: body.avatar } };
  },

  'POST /api/password': async ({ body, user, res }) => {
    need(user);
    limit(`password|${user.id}`, 6, 15 * MIN);
    if (!(await verifyPassword(text(body.current).slice(0, 129), user.password))) throw new HttpError(403, 'Your current password is wrong.');
    checkPassword(body.next, user.username);
    const hash = await hashPassword(body.next);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id); // signs out every other device
    startSession(res, user.id);
    return { ok: true };
  },

  'POST /api/race/start': ({ body, user }) => {
    need(user);
    if (!LAPS.includes(body.laps)) throw new HttpError(400, 'Unknown lap count.');
    const info = { kind: 'race', track: needTrack(body.track), laps: body.laps, mode: oneOf(['race', 'trial'], body.mode, 'race'), difficulty: oneOf(DIFFICULTIES, body.difficulty, 'normal') };
    const ticket = newTicket(user.id, info);
    event(user.id, 'start', ticket, info);
    return { ticket };
  },

  'POST /api/race/finish': ({ body, user }) => {
    need(user);
    const t = myTicket(body.ticket, user, 'race');
    tickets.delete(body.ticket); // one finish per race
    const { timeMs, lapMs } = body, car = carLabel(body.car, user.id);
    const elapsed = Date.now() - t.at;
    const valid = Number.isInteger(timeMs) && Number.isInteger(lapMs) && car
      && elapsed <= TICKET_MS && timeMs <= elapsed
      && lapMs >= minLapMs[t.track] && lapMs * t.laps <= timeMs + t.laps;
    if (!valid) throw new HttpError(400, BAD_TIME);
    const old = db.prepare('SELECT MIN(time_ms) AS ms FROM runs WHERE user_id = ? AND track = ? AND laps = ?').get(user.id, t.track, t.laps).ms;
    db.prepare('INSERT INTO runs (user_id, track, laps, time_ms, lap_ms, car, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(user.id, t.track, t.laps, timeMs, lapMs, car, Date.now());
    const rows = ranking(t.track, t.laps);
    return {
      best: old === null || timeMs < old, rank: rows.find((r) => r.userId === user.id).rank, of: rows.length,
      rewards: paidRace(user.id, { ...t, ref: body.ticket, players: cleanPlayers(body.players, t.laps), timeMs, lapMs, old }),
    };
  },

  // The ticket of a tournament or endurance run covers each of its races. The next one starts here.
  'POST /api/race/next': ({ body, user }) => {
    need(user);
    const t = tickets.get(body.ticket);
    if (!t || t.userId !== user.id || t.kind === 'race') throw new HttpError(400, 'This run is no longer open.');
    event(user.id, 'start', `${body.ticket}.${t.races + 1}`, { mode: t.kind });
    return { ok: true };
  },

  'POST /api/tour/start': ({ body, user }) => {
    need(user);
    const ticket = newTicket(user.id, { kind: 'tour', difficulty: oneOf(DIFFICULTIES, body.difficulty, 'normal'), races: 0, points: [0, 0, 0, 0] });
    event(user.id, 'start', `${ticket}.1`, { mode: 'tour' });
    return { ticket };
  },
  // Tournament times are not kept, but they must be possible before the race pays.
  'POST /api/tour/race': ({ body, user }) => {
    need(user);
    const t = myTicket(body.ticket, user, 'tour');
    const { timeMs } = body, track = needTrack(body.track), elapsed = Date.now() - t.at;
    if (!Number.isInteger(timeMs) || elapsed > TICKET_MS || timeMs > elapsed || timeMs < minLapMs[track] * SERIES_LAPS) throw new HttpError(400, 'That time does not look right, so this race did not pay.');
    const players = cleanPlayers(body.players, SERIES_LAPS);
    t.at = Date.now(); t.races++;
    players.forEach((p, i) => { t.points[i] += POINTS[p.place - 1] || 0; });
    const over = t.races >= TOUR_RACES;
    if (over) tickets.delete(body.ticket);
    return { rewards: paidRace(user.id, { ref: `${body.ticket}.${t.races}`, mode: 'tour', track, laps: SERIES_LAPS, difficulty: t.difficulty, players, timeMs, cup: over ? cupPlace(body.cup, Math.max(...t.points)) : 0 }) };
  },

  // One ticket covers a whole endurance run. Each cleared stage is checked against
  // the real time since the stage before it, then added to the run's row.
  // A run on a split screen pays coins, but only a run by one driver goes on the leaderboard.
  'POST /api/endurance/start': ({ body, user }) => {
    need(user);
    const ticket = newTicket(user.id, { kind: 'endurance', stages: 0, races: 0, timeMs: 0, row: null, split: body.split === true });
    event(user.id, 'start', `${ticket}.1`, { mode: 'endurance' });
    return { ticket };
  },

  'POST /api/endurance/stage': ({ body, user }) => {
    need(user);
    const t = myTicket(body.ticket, user, 'endurance');
    const { timeMs } = body, car = carLabel(body.car, user.id), elapsed = Date.now() - t.at;
    if (!Number.isInteger(timeMs) || !car || elapsed > TICKET_MS || timeMs > elapsed || timeMs < minLapMs[needTrack(body.track)] * SERIES_LAPS) throw new HttpError(400, BAD_TIME);
    t.at = Date.now(); t.stages++; t.races++; t.timeMs += timeMs;
    const rewards = paidRace(user.id, { ref: `${body.ticket}.${t.races}`, mode: 'endurance', track: body.track, laps: SERIES_LAPS, players: cleanPlayers(body.players, SERIES_LAPS), timeMs, stage: t.stages, cleared: true });
    if (t.split) return { stages: t.stages, rewards };
    if (t.row) db.prepare('UPDATE endurance SET stages = ?, time_ms = ? WHERE id = ?').run(t.stages, t.timeMs, t.row);
    else t.row = db.prepare('INSERT INTO endurance (user_id, stages, time_ms, car, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id').get(user.id, t.stages, t.timeMs, car, t.at).id;
    const rows = enduranceRanking();
    return { stages: t.stages, rank: rows.find((r) => r.userId === user.id).rank, of: rows.length, rewards };
  },
  // The race that ends a run: out of fuel or outside the cut. What was picked up still pays.
  'POST /api/endurance/end': ({ body, user }) => {
    need(user);
    const t = myTicket(body.ticket, user, 'endurance'), track = needTrack(body.track), elapsed = Date.now() - t.at;
    tickets.delete(body.ticket);
    if (elapsed > TICKET_MS || elapsed < 20000) throw new HttpError(400, 'That race was too short to pay.');
    return { rewards: paidRace(user.id, { ref: `${body.ticket}.${t.races + 1}`, mode: 'endurance', track, laps: SERIES_LAPS, players: cleanPlayers(body.players, SERIES_LAPS), timeMs: elapsed, cleared: false }) };
  },

  // ---------- rewards ----------
  // The browser only ever says what it wants. Prices, coins and what is owned come from here.
  'GET /api/rewards': ({ user }) => rewardsOf(need(user).id),
  'POST /api/rewards/buy': ({ body, user }) => change(need(user).id, 'buy', text(body.look)),
  'POST /api/rewards/wear': ({ body, user }) => change(need(user).id, 'wear', text(body.look), body.on === true),
  'POST /api/rewards/pick': ({ body, user }) => change(need(user).id, 'pick', text(body.look)),
  'POST /api/rewards/on': ({ body, user }) => setOn(need(user).id, body.on === true),
  'POST /api/rewards/guest': ({ body, user }) => moveGuest(need(user), text(body.guest), body.steps, (r) => r.timeMs >= minLapMs[r.track] * (r.cleared || r.mode !== 'endurance' ? r.laps : 0) && (r.lapMs >= minLapMs[r.track] || r.mode === 'endurance')),
  'GET /api/rival': ({ url, user }) => rivalOf(user?.id, Number(url.searchParams.get('lap')) || null),
  // Guests only: counts visits and races for tools/measures.js, and pays nothing.
  'POST /api/event': ({ body, ip }) => {
    limit(`event|${ip}`, 600, 60 * MIN);
    if (!/^[a-z0-9]{12}$/.test(body.guest) || !['visit', 'start', 'finish', 'buy', 'wear'].includes(body.event)) throw new HttpError(400, 'Bad request.');
    if (body.event === 'visit') visit(body.guest);
    else event(body.guest, body.event, text(body.ref).slice(0, 40), { mode: oneOf(['race', 'trial', 'tour', 'endurance'], body.mode, null), track: TRACKS.some((t) => t.id === body.track) ? body.track : null, goals: Number.isInteger(body.goals) ? body.goals : null, on: body.on !== false });
    return { ok: true };
  },

  'GET /api/garage': ({ user }) => ({ cars: garageOf(need(user).id) }),
  'POST /api/garage': ({ body, user }) => {
    need(user);
    const cars = Array.isArray(body.cars) && body.cars.length <= MAX_CUSTOM_CARS ? body.cars.map(cleanCar) : [null];
    if (cars.includes(null) || new Set(cars.map((c) => c.id)).size !== cars.length) throw new HttpError(400, 'That car cannot be saved.');
    db.prepare('INSERT INTO garage (user_id, cars) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET cars = excluded.cars').run(user.id, JSON.stringify(cars));
    return { cars };
  },

  'GET /api/leaderboard': ({ url, user }) => {
    const board = url.searchParams.get('board');
    const track = board === 'endurance' ? null : needTrack(url.searchParams.get('track'));
    if (track && board !== 'lap' && !LAPS.includes(Number(board))) throw new HttpError(400, 'Unknown board.');
    const all = (track ? ranking(track, board) : enduranceRanking()).map(({ userId, ...r }) => ({ ...r, me: userId === user?.id }));
    return { rows: all.slice(0, 20), me: all.find((r) => r.me) || null, players: all.length };
  },
};

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new HttpError(413, 'Too much data.')); req.pause(); } else chunks.push(c);
    });
    req.on('error', reject);
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw 0;
        resolve(body);
      } catch { reject(new HttpError(400, 'Bad request.')); }
    });
  });
}

async function api(req, res, url) {
  const send = (status, data) => {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (status === 413) headers.Connection = 'close';
    res.writeHead(status, headers);
    res.end(JSON.stringify(data));
  };
  try {
    const route = Object.hasOwn(routes, `${req.method} ${url.pathname}`) && routes[`${req.method} ${url.pathname}`];
    if (!route) throw new HttpError(404, 'Not found.');
    let body = {};
    if (req.method === 'POST') {
      // Other websites cannot post here: they fail the origin check, and JSON needs a CORS preflight.
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) throw new HttpError(403, 'Wrong origin.');
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON.');
      body = await readBody(req, url.pathname === '/api/rewards/guest' ? 512 * 1024 : 4096);
    }
    send(200, await route({ req, res, url, body, ip: clientIp(req), user: currentUser(req) }));
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    send(err.status || 500, { error: err instanceof HttpError ? err.message : 'Something went wrong on the server.' });
  }
}

// ---------- files ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.gif': 'image/gif',
  '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
};

// Scripts may come only from this server (the libraries are in public/vendor).
// The inline import map is allowed by its hash.
function csp(html) {
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html.replace(/\r\n?/g, '\n'))[1];
  const hash = crypto.createHash('sha256').update(map).digest('base64');
  return [
    "default-src 'none'", `script-src 'self' 'sha256-${hash}'`,
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self' blob: data:",
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

function file(req, res, url) {
  const fail = (code) => { res.writeHead(code); res.end(http.STATUS_CODES[code]); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  let name;
  try { name = decodeURIComponent(url.pathname); } catch { return fail(400); }
  if (name.includes('\0')) return fail(400);
  if (name.endsWith('/')) name += 'index.html';
  const full = path.join(ROOT, name);
  if (!full.startsWith(ROOT + path.sep)) return fail(403);
  fs.stat(full, (err, stat) => {
    if (err || !stat.isFile()) return fail(404);
    // Browsers keep a copy and ask if it is still current, which saves phones the download.
    const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
    res.setHeader('ETag', etag);
    sendFile(req, res, full, fail);
  });
}

function sendFile(req, res, full, fail) {
  fs.readFile(full, (err, data) => {
    if (err) return fail(404);
    const ext = path.extname(full);
    if (ext === '.html') res.setHeader('Content-Security-Policy', csp(data.toString('utf8')));
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!isLocal(clientIp(req))) { res.writeHead(403); return res.end('Local network only'); }
  let url;
  try { url = new URL(req.url, 'http://local'); } catch { res.writeHead(400); return res.end(); }
  if (url.pathname.startsWith('/api/')) api(req, res, url);
  else file(req, res, url);
});

server.on('error', (err) => { console.error(err.message); process.exit(1); });
server.listen(PORT, '0.0.0.0', () => {
  const { port } = server.address();
  console.log(`This PC: http://localhost:${port}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list)
      if (a.family === 'IPv4' && !a.internal) console.log(`Network: http://${a.address}:${port}`);
});
