// Player profiles and the leaderboard: talks to the server's /api and draws those screens.
import { TRACKS, CARS } from './tracks.js';
import { ordinal, formatTime } from './race.js';
import { willMoveGuest } from './rewards.js';

const $ = (s) => document.querySelector(s);
let me = null;
let avatars = [];
let show = () => {};
let mode = 'login';
let picked = null;
const board = { track: TRACKS[0].id, kind: '3' };

export const currentPlayer = () => me;
let userChanged = () => {};
export const onUser = (fn) => { userChanged = fn; };

export async function call(path, body) {
  let res, data;
  try {
    res = await fetch('/api/' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    data = await res.json();
  } catch (e) { throw new Error("Can't reach the game server."); }
  if (!res.ok) {
    if (res.status === 401 && me) setMe(null); // the session ended
    throw new Error(data.error);
  }
  return data;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function avatarImg(id, className = 'avatar') {
  const img = el('img', className);
  img.src = `avatars/${encodeURIComponent(id)}.gif`;
  img.alt = '';
  return img;
}

function setMe(user) {
  if (me?.username !== user?.username) { me = user; userChanged(); }
  me = user;
  const b = $('#btn-user');
  b.replaceChildren(...(me ? [avatarImg(me.avatar), el('span', '', me.username)] : [el('span', '', 'Sign in')]));
}

function avatarGrid(root, current, onPick) {
  root.replaceChildren(...avatars.map((a) => {
    const b = el('button', 'avatar-pick' + (a.id === current ? ' on' : ''));
    b.type = 'button';
    b.dataset.nav = '';
    b.title = a.name;
    b.setAttribute('aria-label', a.name);
    b.setAttribute('aria-pressed', a.id === current);
    b.append(avatarImg(a.id));
    b.addEventListener('click', () => {
      for (const o of root.children) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', o === b); }
      onPick(a.id);
    });
    return b;
  }));
}

function message(sel, text, good = false) {
  $(sel).textContent = text;
  $(sel).classList.toggle('good', good);
}

// Runs a form's request with its button disabled, and shows any error.
function onSubmit(form, msg, fn) {
  $(form).addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $(form).querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    message(msg, '');
    try { await fn(); } catch (err) { message(msg, err.message); }
    button.disabled = false;
  });
}

// ---------- sign in and create profile ----------
function renderAuth() {
  const create = mode === 'register';
  $('#auth-title').textContent = create ? 'Create your profile' : 'Welcome back';
  $('#auth-submit').textContent = create ? 'Create profile' : 'Sign in';
  $('#auth-switch').textContent = create ? 'I have a profile' : 'Create a profile';
  $('#auth-create').hidden = !create;
  $('#auth-pass').autocomplete = create ? 'new-password' : 'current-password';
  message('#auth-msg', '');
  if (create && avatars.length) {
    picked = picked || avatars[Math.floor(Math.random() * avatars.length)].id;
    avatarGrid($('#auth-avatars'), picked, (id) => { picked = id; });
  }
}

function renderAccount() {
  if (!me) return;
  $('#acc-name').textContent = me.username;
  $('#acc-avatar').replaceChildren(avatarImg(me.avatar, 'avatar big'));
  message('#acc-msg', '');
  $('#pass-form').reset();
  avatarGrid($('#acc-avatars'), me.avatar, async (id) => {
    try {
      setMe((await call('avatar', { avatar: id })).user);
      $('#acc-avatar').replaceChildren(avatarImg(id, 'avatar big'));
      message('#acc-msg', 'Profile picture saved.', true);
    } catch (e) { message('#acc-msg', e.message); }
  });
}

// ---------- leaderboard ----------
// Home-built cars are stored by name, with a star in front.
const carName = (car) => (car.startsWith('*') ? `★ ${car.slice(1)}` : CARS.find((c) => c.id === car)?.name || '');
let boardRequest = 0;
async function renderBoard() {
  const request = ++boardRequest;
  document.querySelectorAll('#board-tracks button').forEach((b) => b.classList.toggle('on', b.dataset.track === board.track));
  const endurance = board.kind === 'endurance';
  $('#board-tracks').hidden = endurance;
  $('#board-metric').textContent = endurance ? 'Stages' : 'Time';
  $('#board-gap').textContent = endurance ? 'Time' : 'Gap';
  document.querySelectorAll('#board-kinds button').forEach((b) => b.classList.toggle('on', b.dataset.kind === board.kind));
  const body = $('#board-table tbody');
  let data;
  try { data = await call(`leaderboard?track=${board.track}&board=${board.kind}`); }
  catch (e) {
    if (request === boardRequest) { body.replaceChildren(); message('#board-note', e.message); }
    return;
  }
  if (request !== boardRequest) return; // a newer tab was picked meanwhile
  const rows = data.me && !data.rows.some((r) => r.me) ? [...data.rows, data.me] : data.rows;
  const lead = data.rows[0]?.ms;
  body.replaceChildren(...rows.map((r) => {
    const tr = el('tr', r.me ? 'me' : '');
    const who = el('td');
    const wrap = el('div', 'who');
    wrap.append(avatarImg(r.avatar), el('span', '', r.username));
    who.append(wrap);
    tr.append(
      el('td', 'pl', ['🥇', '🥈', '🥉'][r.rank - 1] || String(r.rank)), who,
      el('td', '', endurance ? String(r.stages) : formatTime(r.ms / 1000)),
      el('td', 'opt', endurance ? formatTime(r.ms / 1000) : r.ms === lead ? 'Leader' : `+${((r.ms - lead) / 1000).toFixed(2)}`),
      el('td', 'opt', carName(r.car)),
      el('td', 'opt', new Date(r.at).toLocaleDateString()),
    );
    return tr;
  }));
  $('#board-table').hidden = !rows.length;
  message('#board-note', !rows.length ? 'No times here yet. Be the first.'
    : me ? '' : 'Sign in before a race to put your own times here.');
}
export function openBoard(track, laps) {
  if (track) board.track = track;
  if (laps) board.kind = String(laps);
  show('board');
}

export const screens = { auth: renderAuth, account: renderAccount, board: renderBoard };

// ---------- races ----------
// Asks for a ticket when a race starts. Resolves to null when the time cannot count.
export function startTicket(track, laps, mode, difficulty) {
  if (!me) return Promise.resolve(null);
  return call('race/start', { track, laps, mode, difficulty }).then((r) => r.ticket, () => null);
}

// Returns the server's answer, with what the race paid, or null.
export async function finishRace(ticket, racer, s, players) {
  const out = $('#res-rank');
  const say = (text) => { if (out.dataset.race === key) out.textContent = text; };
  const key = (out.dataset.race = String(Math.random()));
  if (!ticket) { say('Sign in before a race to put your time on the leaderboard.'); return null; }
  say('Saving your time…');
  const id = await ticket;
  if (!id) { say(me ? 'This time was not saved: the server could not be reached at the start.' : 'Sign in before a race to put your time on the leaderboard.'); return null; }
  try {
    const r = await call('race/finish', {
      ticket: id, car: racer.car.id, players,
      timeMs: Math.round(racer.finishTime * 1000), lapMs: Math.round(racer.bestLap * 1000),
    });
    const place = `${ordinal(r.rank)} of ${r.of} on the leaderboard`;
    say(r.best ? `New personal best! You're ${place} for ${s.def.name}, ${s.race.laps} laps.`
      : `Time saved. Your best still stands: ${place} for ${s.def.name}, ${s.race.laps} laps.`);
    return r;
  } catch (e) { say(e.message); return null; }
}

// Endurance: one ticket for the whole run, and every cleared stage is saved as it happens.
export function startEndurance(split) {
  return me ? call('endurance/start', { split }).then((r) => r.ticket, () => null) : Promise.resolve(null);
}
export function startTour(difficulty) {
  return me ? call('tour/start', { difficulty }).then((r) => r.ticket, () => null) : Promise.resolve(null);
}
export async function saveStage(ticket, track, racer, players) {
  const out = $('#res-rank');
  const key = (out.dataset.race = String(Math.random()));
  const say = (text) => { if (out.dataset.race === key) out.textContent = text; };
  const id = await ticket;
  if (!id) { say(me ? 'This run is not being saved: the server could not be reached at the start.' : 'Sign in before a run to put it on the endurance leaderboard.'); return null; }
  try {
    const r = await call('endurance/stage', { ticket: id, track, car: racer.car.id, players, timeMs: Math.round(racer.finishTime * 1000) });
    if (r.rank) say(`${r.stages} stage${r.stages === 1 ? '' : 's'} saved. Your best run is ${ordinal(r.rank)} of ${r.of} on the leaderboard.`);
    return r;
  } catch (e) { say(e.message); return null; }
}

// ---------- boot ----------
export async function initAccount(showScreen) {
  show = showScreen;
  const chip = (root, key, items, set) => $(root).append(...items.map(([value, label]) => {
    const b = el('button', '', label);
    b.dataset.nav = '';
    b.dataset[key] = value;
    b.addEventListener('click', () => { set(value); renderBoard(); });
    return b;
  }));
  chip('#board-tracks', 'track', TRACKS.map((t) => [t.id, t.name]), (v) => { board.track = v; });
  chip('#board-kinds', 'kind', [['2', '2 laps'], ['3', '3 laps'], ['5', '5 laps'], ['lap', 'Best lap'], ['endurance', 'Endurance']], (v) => { board.kind = v; });

  $('#btn-user').addEventListener('click', () => { mode = 'login'; show(me ? 'account' : 'auth'); });
  $('#btn-board').addEventListener('click', () => openBoard());
  $('#auth-switch').addEventListener('click', () => { mode = mode === 'login' ? 'register' : 'login'; renderAuth(); });
  for (const id of ['#auth-back', '#acc-back', '#board-back']) $(id).addEventListener('click', () => show('home'));

  onSubmit('#auth-form', '#auth-msg', async () => {
    const body = { username: $('#auth-name').value, password: $('#auth-pass').value };
    if (mode === 'register') body.avatar = picked;
    const { user } = await call(mode, body);
    if (mode === 'register') willMoveGuest(user.username); // what a guest earned comes along
    setMe(user);
    $('#auth-form').reset();
    show('home');
  });
  onSubmit('#pass-form', '#acc-msg', async () => {
    await call('password', { current: $('#pass-current').value, next: $('#pass-next').value });
    $('#pass-form').reset();
    message('#acc-msg', 'Password changed. Your other devices are signed out.', true);
  });
  $('#acc-out').addEventListener('click', async () => {
    try { await call('logout', {}); setMe(null); show('home'); } catch (e) { message('#acc-msg', e.message); }
  });

  setMe(null);
  try { avatars = await (await fetch('avatars/avatars.json')).json(); } catch (e) {}
  try { setMe((await call('me')).user); } catch (e) {}
}
