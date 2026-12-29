// Password hashing, sessions and rate limits.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';

const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 30 * 24 * 3600 * 1000;
const COOKIE = 'sunline_session';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Each hash uses about 32 MB, so only a few run at once and the queue is short.
let active = 0;
const waiting = [];
async function derive(password, salt) {
  if (active >= 2) {
    if (waiting.length >= 20) throw new HttpError(503, 'The server is busy. Try again in a moment.');
    await new Promise((resolve) => waiting.push(resolve)); // the slot is handed over
  } else active++;
  try { return await scrypt(password.normalize('NFKC'), salt, 32, COST); }
  finally { const next = waiting.shift(); if (next) next(); else active--; }
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

// With no stored hash this does the same work and fails, so response time
// does not reveal whether a username exists.
export async function verifyPassword(password, stored) {
  const [salt, hash] = (stored || `${'A'.repeat(22)}==:${'A'.repeat(43)}=`).split(':').map((s) => Buffer.from(s, 'base64'));
  const ok = crypto.timingSafeEqual(await derive(password, salt), hash);
  return ok && !!stored;
}

const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwertyui', 'qwerty123', 'iloveyou', '11111111', '00000000', 'abcd1234', 'sunlinerush']);

export function checkPassword(password, username) {
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Use a password with at least 8 characters.');
  if (password.length > 128) throw new HttpError(400, 'Use a password with at most 128 characters.');
  const p = password.toLowerCase();
  if (COMMON.has(p) || p === username.toLowerCase()) throw new HttpError(400, 'That password is too easy to guess. Pick another one.');
}

// ---------- sessions ----------
// The browser holds a random token; the database holds only its hash.
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function readToken(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE && /^[\w-]{43}$/.test(v || '')) return v;
  }
  return null;
}

const setCookie = (res, value, maxAge) =>
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`);

export function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + SESSION_MS);
  setCookie(res, token, SESSION_MS / 1000);
}

export function endSession(req, res) {
  const token = readToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  setCookie(res, '', 0);
}

export function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  return db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) || null;
}

// ---------- rate limits ----------
const hits = new Map();
export function limit(key, max, windowMs) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset <= now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
  if (++h.n > max) {
    const min = Math.ceil((h.reset - now) / 60000);
    throw new HttpError(429, `Too many tries. Wait ${min} minute${min === 1 ? '' : 's'} and try again.`);
  }
}
export const clearLimit = (key) => hits.delete(key);
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.reset <= now) hits.delete(k); }, 60000).unref();
