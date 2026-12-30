// Rewards of signed-in drivers: loads a driver's state, runs the shared rules on it and
// stores what changed, all in one transaction.
import { db } from './db.js';
import { HttpError } from './auth.js';
import { TRACKS, RIVAL_NAMES } from './public/js/tracks.js';
import { MEDALS, lookOf } from './public/js/looks.js';
import * as rules from './public/js/rewards-rules.js';

const q = (sql) => db.prepare(sql);
const today = () => rules.dayOf(Date.now());
const who = (userId) => (typeof userId === 'number' ? `u${userId}` : `g${userId}`);

function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------- measures ----------
export function event(userId, name, ref, { mode = null, track = null, place = null, goals = null, on = null } = {}) {
  q('INSERT INTO race_events (who, event, ref, mode, track, place, goals_open, rewards_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(who(userId), name, ref, mode, track, place, goals, on === null ? null : Number(on), Date.now());
}
// A visit starts after half an hour of quiet.
export function visit(userId) {
  const last = q('SELECT MAX(created_at) AS at FROM race_events WHERE who = ?').get(who(userId)).at;
  if (!last || Date.now() - last > 30 * 60000) event(userId, 'visit', '');
}

// ---------- storage ----------
function load(userId) {
  const row = q('SELECT * FROM reward_state WHERE user_id = ?').get(userId);
  const s = rules.newState(today());
  if (row) {
    Object.assign(s, { on: !!row.is_on, since: row.since, races: row.races, tough: row.tough, goalSeq: row.goal_seq, goalsDay: row.goals_day, log: [] });
    s.coins = q('SELECT COALESCE(SUM(amount), 0) AS n FROM coin_log WHERE user_id = ?').get(userId).n;
    for (const l of q('SELECT look, worn FROM looks_owned WHERE user_id = ?').all(userId)) if (lookOf(l.look)) s.looks[l.look] = !!l.worn;
    for (const m of q('SELECT * FROM medals WHERE user_id = ?').all(userId)) { s.medals[m.track] = m.level; if (m.lap_ms) s.laps[m.track] = m.lap_ms; }
    s.goals = q('SELECT id, kind, have FROM goals WHERE user_id = ? ORDER BY id').all(userId).map((g) => ({ ...g }));
    const c = q('SELECT no, stamps, day FROM week_card WHERE user_id = ?').get(userId);
    if (c) s.card = { ...c };
  }
  for (const r of q('SELECT track, laps, MIN(time_ms) AS ms, MIN(lap_ms) AS lap FROM runs WHERE user_id = ? GROUP BY track, laps').all(userId)) {
    s.best[`${r.track}.${r.laps}`] = r.ms;
    s.laps[r.track] = Math.min(s.laps[r.track] ?? Infinity, r.lap);
  }
  rules.refresh(s, today());
  return s;
}

function save(userId, s, guestId = null) {
  const now = Date.now();
  q(`INSERT INTO reward_state (user_id, is_on, since, races, tough, goal_seq, goals_day, guest_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET is_on = excluded.is_on, since = excluded.since, races = excluded.races, tough = excluded.tough,
    goal_seq = excluded.goal_seq, goals_day = excluded.goals_day, guest_id = COALESCE(excluded.guest_id, guest_id)`)
    .run(userId, Number(s.on), s.since, s.races, s.tough, s.goalSeq, s.goalsDay, guestId);
  // No "OR IGNORE" here: a second payment for the same thing is an error and undoes the whole change.
  for (const p of s.log) q('INSERT INTO coin_log (user_id, kind, ref, amount, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, p.kind, p.ref, p.amount, now);
  s.log = [];
  for (const [look, worn] of Object.entries(s.looks)) {
    q('INSERT INTO looks_owned VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET worn = excluded.worn').run(userId, look, Number(worn), now);
  }
  for (const [track, level] of Object.entries(s.medals)) {
    q('INSERT INTO medals VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET level = excluded.level, lap_ms = excluded.lap_ms').run(userId, track, level, s.laps[track] ?? null);
  }
  q('DELETE FROM goals WHERE user_id = ?').run(userId);
  for (const g of s.goals) q('INSERT INTO goals VALUES (?, ?, ?, ?)').run(userId, g.id, g.kind, g.have);
  q(`INSERT INTO week_card VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET no = excluded.no, stamps = excluded.stamps, day = excluded.day`)
    .run(userId, s.card.no, s.card.stamps, s.card.day);
}

// ---------- what the routes use ----------
export function rewardsOf(userId) {
  return transaction(() => {
    const s = load(userId), news = [];
    // Medals for times that were on the leaderboard already.
    if (s.on) for (const t of TRACKS) if (s.laps[t.id]) news.push(...rules.medals(s, t.id, s.laps[t.id]));
    save(userId, s);
    return { ...rules.view(s, today()), news };
  });
}

// Pays a finished race. The caller has used up its ticket or stage, and ref is unique to it.
export function paidRace(userId, r) {
  return transaction(() => {
    const s = load(userId), key = `${r.track}.${r.laps}`;
    // The run is stored by now, so put back the best time from before it.
    if (r.old === null) delete s.best[key]; else if (r.old !== undefined) s.best[key] = r.old;
    const lines = rules.applyRace(s, r, today());
    save(userId, s);
    event(userId, 'finish', r.ref, { mode: r.mode, track: r.track, place: r.players[0]?.place || null, goals: s.goals.length, on: s.on });
    return { lines, total: lines.reduce((a, l) => a + (l.coins || 0), 0), easy: rules.easyOffer(s, r), bestMs: s.best[key], ...rules.view(s, today()) };
  });
}

export function change(userId, what, look, on) {
  return transaction(() => {
    const s = load(userId);
    if (!s.on) throw new HttpError(409, 'Rewards are turned off in Settings.');
    const problem = what === 'buy' ? rules.buy(s, look) : what === 'wear' ? rules.wear(s, look, on) : rules.pickCard(s, look || null);
    if (problem) throw new HttpError(409, problem);
    save(userId, s);
    if (what !== 'wear' || on) event(userId, what, look, { on: true });
    return rules.view(s, today());
  });
}

export function setOn(userId, on) {
  return transaction(() => {
    const s = load(userId);
    if (s.on !== on) event(userId, on ? 'rewards-on' : 'rewards-off', '');
    s.on = on;
    rules.refresh(s, today());
    save(userId, s);
    return rules.view(s, today());
  });
}

// A guest's rewards move to a new profile once. The browser sends what the guest did, and the
// server works out the coins from that with the same limits as any other race.
export function moveGuest(user, guestId, steps, validTime) {
  if (!/^[a-z0-9]{12}$/.test(guestId) || !Array.isArray(steps)) throw new HttpError(400, 'Bad request.');
  return transaction(() => {
    const row = q('SELECT * FROM reward_state WHERE user_id = ?').get(user.id);
    const used = row && (row.guest_id || row.races || q("SELECT 1 FROM coin_log WHERE user_id = ? AND kind <> 'welcome'").get(user.id));
    if (used || Date.now() - user.created_at > 24 * 3600000 || q('SELECT 1 FROM reward_state WHERE guest_id = ?').get(guestId)) {
      throw new HttpError(409, 'These guest rewards were moved already, or this profile has its own.');
    }
    for (const t of ['reward_state', 'coin_log', 'looks_owned', 'medals', 'goals', 'week_card']) q(`DELETE FROM ${t} WHERE user_id = ?`).run(user.id);
    const s = rules.replay(steps, Date.now(), validTime);
    save(user.id, s, guestId);
    event(user.id, 'guest-moved', guestId);
    return rules.view(s, today());
  });
}

// Track of the week: only the driver just ahead. With nobody there, a computer driver stands in.
export function rivalOf(userId, guestLap) {
  const track = TRACKS[Math.floor((today() + 3) / 7) % TRACKS.length]; // weeks start on Monday
  const rows = q('SELECT user_id AS id, u.username AS name, MIN(lap_ms) AS ms FROM runs JOIN users u ON u.id = user_id WHERE track = ? GROUP BY user_id ORDER BY ms').all(track.id);
  const mine = userId ? rows.find((r) => r.id === userId)?.ms ?? null : guestLap;
  const others = rows.filter((r) => r.id !== userId);
  const ahead = others.filter((r) => mine === null || r.ms < mine).at(-1);
  const out = { track: track.id, name: track.name, mine };
  if (ahead) return { ...out, rival: { name: ahead.name, ms: ahead.ms, computer: false } };
  const level = MEDALS[track.id].findIndex((ms) => mine === null || ms < mine);
  return { ...out, rival: others.length || level < 0 ? null : { name: RIVAL_NAMES[level], ms: MEDALS[track.id][level], computer: true } };
}
