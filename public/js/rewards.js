// Coins, looks, medals and goals on screen. Signed-in drivers get everything from the
// server; for guests the same rules run here on a list of what they did.
import { TRACKS } from './tracks.js';
import { LOOKS, MEDALS, MEDAL_NAMES, lookOf, medalCount } from './looks.js';
import * as rules from './rewards-rules.js';
import { formatTime } from './race.js';
import { call, currentPlayer } from './account.js';

const $ = (s) => document.querySelector(s);
const GUEST_KEY = 'sunline-rush.guest', MOVE_KEY = 'sunline-rush.guest-move';
const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const coin = '<span class="coin" aria-hidden="true"></span>';
const bar = (a, b) => `<span class="bar"><i style="width:${Math.min(100, Math.round((100 * a) / b))}%"></i></span>`;

let app = {}; // what main.js lets these screens do: show, play, previewLook, picture, toast
let now = null; // the driver's rewards, or null when they are not known
let guest = null;

export const rewardsOn = () => !!now?.on;
export const wornNow = () => (now?.on ? Object.keys(now.looks).filter((id) => now.looks[id]) : []);

// ---------- guests ----------
function readGuest() {
  try { guest = JSON.parse(localStorage.getItem(GUEST_KEY)); } catch (e) {}
  if (!guest || !/^[a-z0-9]{12}$/.test(guest.id) || !Array.isArray(guest.steps)) guest = newGuest();
}
const newGuest = () => ({ id: Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join(''), steps: [] });
function writeGuest() { try { localStorage.setItem(GUEST_KEY, JSON.stringify(guest)); } catch (e) {} }
const guestView = (s) => ({ ...rules.view(s, rules.dayOf(Date.now())), best: s.best });
// Adds a step and works everything out again. Returns the state after it.
function guestStep(step) {
  guest.steps.push({ at: Date.now(), ...step });
  writeGuest();
  const s = rules.replay(guest.steps, Date.now());
  now = guestView(s);
  return s;
}
// Counts guests' races and visits. Never holds the game up.
export function guestEvent(event, data = {}) {
  if (!currentPlayer() && guest) call('event', { guest: guest.id, event, on: rewardsOn(), ...data }).catch(() => {});
}

// ---------- loading and changing ----------
// Called at the start and whenever someone signs in or out.
export const willMoveGuest = (username) => { try { localStorage.setItem(MOVE_KEY, username); } catch (e) {} };
let request = 0;
export async function loadRewards() {
  const mine = ++request, me = currentPlayer();
  if (!guest) readGuest();
  let next = null;
  if (!me) next = guestView(rules.replay(guest.steps, Date.now()));
  else {
    await moveGuest(me.username);
    try { next = await call('rewards'); } catch (e) {}
  }
  if (mine !== request) return;
  now = next;
  drawAll();
  if (next?.news?.length) app.toast(`${next.news.length === 1 ? next.news[0].text : `${next.news.length} medals`} for times you already set: +${next.news.reduce((a, l) => a + l.coins, 0)} coins`);
}
async function moveGuest(username) {
  let waiting = null;
  try { waiting = localStorage.getItem(MOVE_KEY); } catch (e) {}
  if (waiting !== username) return;
  if (guest.steps.length) {
    try { await call('rewards/guest', { guest: guest.id, steps: guest.steps }); }
    catch (e) { if (e.message.startsWith("Can't reach")) return; } // tried again next time
  }
  guest = newGuest(); // moved, so this browser starts clean
  writeGuest();
  try { localStorage.removeItem(MOVE_KEY); } catch (e) {}
}
async function change(what, body, step) {
  if (currentPlayer()) now = { ...now, ...(await call(`rewards/${what}`, body)) };
  else { guestStep(step); if (what === 'buy' || (what === 'wear' && body.on)) guestEvent(what, { ref: body.look }); }
  drawAll();
}
export async function switchRewards() {
  await change('on', { on: !now?.on }, { do: 'on', on: !now?.on });
}

// ---------- after a race ----------
export const playersOf = (race) => race.racers.filter((r) => r.human).sort((a, b) => a.playerIndex - b.playerIndex)
  .map((r) => ({ place: r.out ? 8 : r.place, coins: r.coins, ...r.feats }));
// Books a guest's race and returns the same answer the server gives a signed-in driver.
export function guestRace(r) {
  const s = guestStep({ do: 'race', ...r });
  guestEvent('finish', { mode: r.mode, track: r.track, goals: s.goals.length });
  return { ...now, ...s.last };
}
export function setRewards(r) { if (r) { now = { ...now, ...r }; drawAll(); } }

// Shows what the race paid. r is null while waiting, or { error } when it could not be paid.
export function showEarned(r) {
  const on = rewardsOn();
  $('#res-lines').hidden = $('#res-total').hidden = !on || !r || !!r.error;
  $('#res-wait').hidden = !on || (r && !r.error);
  $('#res-wait').textContent = r?.error || 'Counting your coins…';
  $('#res-easy').hidden = !r?.easy;
  if (!on || !r || r.error) return;
  $('#res-lines').innerHTML = r.lines.map((l, i) => `<li class="${l.special ? 'sp' : ''}" style="animation-delay:${calm ? 0 : i * 0.14}s"><span>${l.text}${l.small ? `<small>${l.small}</small>` : ''}</span><b>${l.coins ? `+${l.coins}` : l.value}</b></li>`).join('');
  $('#res-total').innerHTML = `<span>Earned</span><span>${coin}${r.total}</span>`;
  // After two hard races, look at the driver's own time instead of the place.
  if (r.easy) $('#res-easy').innerHTML = `<b>Two tough races.</b> Try this one on Easy? It pays the same.${r.bestMs ? `<small>Your own time to beat here: ${formatTime(r.bestMs / 1000)}</small>` : ''}`;
}

// After about an hour of racing, say once that nothing runs away.
export function raced(seconds) {
  const KEY = 'sunline-rush.raced';
  let v = null;
  try { v = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) {}
  if (!v || Date.now() - v.at > 30 * 60000) v = { sum: 0, said: false };
  v.sum += Number.isFinite(seconds) ? seconds : 60; v.at = Date.now();
  const say = v.sum > 3600 && !v.said;
  if (say) v.said = true;
  try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
  $('#res-stop').hidden = !say || !rewardsOn();
}

// ---------- screens ----------
function nextLook() {
  const l = now && rules.nextLook(now);
  return l ? `<span class="r"><span>${now.coins >= l.price ? 'You can afford' : 'Next look'}: ${l.name}</span><span>${Math.min(now.coins, l.price)} of ${l.price}</span></span>${bar(now.coins, l.price)}`
    : '<span class="r"><span>Every look for sale is yours</span></span>';
}
function drawAll() {
  document.body.classList.toggle('no-rewards', !rewardsOn());
  $('#rewards-toggle').textContent = rewardsOn() ? 'Rewards: on' : 'Rewards: off';
  $('#rewards-toggle').disabled = !now;
  if (!now) return;
  for (const p of document.querySelectorAll('.coin-pill')) { p.innerHTML = coin + now.coins; p.setAttribute('aria-label', `${now.coins} coins`); }
  for (const n of document.querySelectorAll('.next')) n.innerHTML = nextLook();
  const badge = now.card.choice ? '!' : now.goals.length || '';
  $('#btn-goals').innerHTML = `Goals${badge ? `<span class="badge">${badge}</span>` : ''}`;
  $('#btn-medals').textContent = `Medals ${medalCount(now.medals)} of 18`;
}

let sel = null, trying = true, back = 'home';
const openLook = () => sel || rules.nextLook(now)?.id || LOOKS[0].id;
export function openLooks(from, id) {
  back = from; trying = true;
  sel = id || rules.nextLook(now)?.id || Object.keys(now.looks)[0];
  app.show('looks');
  $('#look-tiles .sel')?.scrollIntoView({ block: 'nearest' });
}
// The look being tried on, over what the car already wears.
export function lookPreview() {
  const l = lookOf(openLook()), worn = wornNow();
  if (!trying) return worn;
  return [...worn.filter((id) => lookOf(id).slot !== l.slot), l.id];
}
const HOW = (l) => (l.gift ? 'A gift, not for sale' : l.stage ? `Clear endurance stage ${l.stage}` : `Win a cup on ${l.cup[0].toUpperCase() + l.cup.slice(1)}`);
let pictures = 0;
function renderLooks() {
  if (!now) return;
  const k = openLook(), l = lookOf(k), own = k in now.looks, on = own && now.looks[k];
  $('#look-name').textContent = l.name;
  const act = $('#look-act');
  act.className = 'btn' + (own || (l.price && now.coins >= l.price) ? ' primary' : '');
  act.disabled = !own && (!l.price || now.coins < l.price);
  act.textContent = own ? (on ? 'Take it off' : 'Put it on') : !l.price ? HOW(l) : now.coins >= l.price ? `Buy for ${l.price}` : `${l.price - now.coins} more coins`;
  const list = [...LOOKS].sort((a, b) => (a.price || 1e4) - (b.price || 1e4));
  const root = $('#look-tiles');
  if (root.children.length !== list.length) {
    root.replaceChildren(...list.map((x) => {
      const b = document.createElement('button');
      b.className = 'tile'; b.dataset.nav = ''; b.dataset.look = x.id;
      b.innerHTML = `<img alt=""><b>${x.name}</b><em></em>`;
      return b;
    }));
  }
  for (const b of root.children) {
    const x = lookOf(b.dataset.look), mine = x.id in now.looks;
    b.classList.toggle('sel', x.id === k);
    b.classList.toggle('default', x.id === k);
    b.setAttribute('aria-pressed', x.id === k);
    b.lastChild.className = mine ? 'own' : '';
    b.lastChild.innerHTML = mine ? (now.looks[x.id] ? 'On your car' : 'Yours') : x.price ? coin + x.price : x.gift ? 'Gift' : x.stage ? `Stage ${x.stage}` : 'Cup';
  }
  // Pictures are drawn a few at a time, so opening the garage does not stall a phone.
  const run = ++pictures, todo = [...root.children];
  const some = () => {
    if (run !== pictures) return;
    for (const b of todo.splice(0, 2)) b.firstChild.src = app.picture([b.dataset.look]);
    if (todo.length) requestAnimationFrame(some);
  };
  some();
}
async function act() {
  const k = openLook(), own = k in now.looks;
  $('#look-act').disabled = true;
  try {
    if (own) { trying = !now.looks[k]; await change('wear', { look: k, on: !now.looks[k] }, { do: 'wear', look: k, on: !now.looks[k] }); }
    else await change('buy', { look: k }, { do: 'buy', look: k });
    renderLooks();
  } catch (e) { renderLooks(); $('#look-name').textContent = e.message; }
}

let medalTrack = 0;
function renderMedals() {
  if (!now) return;
  $('#medals-title').textContent = `${medalCount(now.medals)} of 18 won`;
  $('#medals-list').innerHTML = TRACKS.map((t) => {
    const n = now.medals[t.id] || 0, lap = now.laps[t.id];
    return `<div class="trk"><img src="img/${t.id}.webp" alt=""><div><b>${t.name}</b><small>${lap ? `Best lap ${formatTime(lap / 1000)}` : 'Not raced yet'}</small>${n < 3 ? `<small>${MEDAL_NAMES[n]} at ${formatTime(MEDALS[t.id][n] / 1000)}</small>` : ''}</div>
      <div class="med" role="img" aria-label="${['No medal yet', 'Bronze', 'Bronze and silver', 'All three medals'][n]}"><i class="${n > 0 ? 'b' : ''}"></i><i class="${n > 1 ? 's' : ''}"></i><i class="${n > 2 ? 'o' : ''}"></i></div></div>`;
  }).join('');
  medalTrack = Math.max(0, TRACKS.findIndex((t) => (now.medals[t.id] || 0) < 3));
  $('#medals-race').textContent = `Race ${TRACKS[medalTrack].name}`;
}

async function renderGoals() {
  if (!now) return;
  const { stamps, today, choice } = now.card, left = rules.CARD_DAYS - stamps;
  $('#goals-title').textContent = choice ? 'Your card is full' : `Day ${now.day}`;
  $('#goals-list').innerHTML = `<div class="card"><b>Weekly card</b><div class="stamps" role="img" aria-label="${stamps + 1} of 5 boxes filled">${[0, 1, 2, 3, 4].map((i) => `<i class="${i === 0 ? 'free' : i <= stamps ? 'on' : ''}">${i === 0 ? 'Free' : i <= stamps ? 'Done' : i}</i>`).join('')}</div>
    ${!choice ? `<p>${today ? 'Today is stamped.' : 'Race today for a stamp.'} ${left} more race ${left === 1 ? 'day' : 'days'} to pick a look. Miss a day and nothing is lost.</p>`
    : choice.length ? `<p>Pick any one of these.</p><div class="pick">${choice.map((id) => `<button class="btn" data-nav data-pick="${id}">${lookOf(id).name}</button>`).join('')}</div>`
      : `<p>You own every look, so this card pays ${rules.FULL_CARD_PAY} coins.</p><div class="pick"><button class="btn primary" data-nav data-pick="">Take the coins</button></div>`}</div>`
    + (now.goals.length ? now.goals.map((g) => `<div class="goal-row"><div class="r"><b>${g.text}</b><span>${coin}${rules.GOAL_PAY}</span></div>${bar(g.have, g.need)}</div>`).join('')
      : '<p class="note">All done. Three more arrive tomorrow, and racing still pays.</p>')
    + '<button class="rival" id="rival" data-nav hidden></button>';
  // Someone to catch: the track of the week.
  let r;
  const week = TRACKS[Math.floor((rules.dayOf(Date.now()) + 3) / 7) % TRACKS.length].id;
  try { r = await call(`rival?lap=${now.laps[week] || ''}`); } catch (e) { return; }
  const b = $('#rival');
  if (!b || app.screen() !== 'goals') return;
  b.hidden = false;
  b.dataset.track = TRACKS.findIndex((t) => t.id === r.track);
  b.innerHTML = `<b>Track of the week: ${esc(r.name)}</b><small>${r.rival ? `Just ahead of you: ${esc(r.rival.name)}${r.rival.computer ? ' (computer driver)' : ''}, best lap ${formatTime(r.rival.ms / 1000)}` : 'Nobody is ahead of you.'}</small>`;
}
async function pick(id) {
  try {
    await change('pick', { look: id }, { do: 'pick', look: id });
    if (id) openLooks('goals', id); else renderGoals();
  } catch (e) { app.toast(e.message); renderGoals(); }
}

export const screens = { looks: renderLooks, medals: renderMedals, goals: renderGoals, home: () => drawAll() };

export function initRewards(hooks) {
  app = hooks;
  readGuest();
  const on = (sel, fn) => $(sel).addEventListener('click', fn);
  on('#btn-next', () => openLooks('home'));
  on('#res-next', () => openLooks('results'));
  on('#btn-goals', () => app.show('goals'));
  on('#btn-medals', () => app.show('medals'));
  on('#looks-back', () => { pictures++; app.show(back); });
  on('#look-act', act);
  on('#look-tiles', (e) => {
    const b = e.target.closest('[data-look]');
    if (b) { sel = b.dataset.look; trying = true; renderLooks(); }
  });
  on('#goals-list', (e) => {
    const b = e.target.closest('button');
    if (b?.id === 'rival') app.play(Number(b.dataset.track));
    else if (b) { b.disabled = true; pick(b.dataset.pick); }
  });
  on('#medals-back', () => app.show('home'));
  on('#goals-back', () => app.show('home'));
  on('#medals-race', () => app.play(medalTrack));
  on('#goals-race', () => app.play());
}

