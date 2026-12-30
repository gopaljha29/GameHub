// The rules of coins, goals, the weekly card, medals and gifts. No drawing, no storage.
// The server runs this for signed-in drivers and the browser runs it for guests, on the same
// state object. A race comes in as a report of what happened, never as a number of coins.
import { TRACKS } from './tracks.js';
import { LOOKS, MEDALS, MEDAL_NAMES, lookOf } from './looks.js';

export const PLACE_PAY = [40, 32, 26, 22, 18, 15, 15, 15];
export const SKILLS = { start: [2, 'perfect start'], super: [3, 'super drift'], drift: [1, 'drift boost'], slip: [1, 'slipstream'], takedown: [3, 'takedown'], clean: [5, 'clean lap'] };
export const MAX_PICKED = 40, MAX_SKILL = 30; // per two-lap race
export const SPLIT_MAX = 110; // split screen, per two-lap race: twice a usual race of 55
export const BEST_PAY = 25, GOAL_PAY = 25, MEDAL_PAY = [50, 100, 200], CUP_PAY = [100, 60, 40];
export const START_COINS = 50, FULL_CARD_PAY = 400, HARD = 1.25;
export const MAX_GOALS = 6, NEW_GOALS = 3, CARD_DAYS = 4;
export const stagePay = (stage) => 25 + 5 * (stage - 1);
export const SKILL_MODES = ['race', 'tour']; // where finishing place and driving bonuses pay

// [what it counts, text, how many]
export const GOALS = [
  ['races', 'Finish 2 races', 2], ['super', 'Land 3 super drifts', 3], ['best', 'Beat one of your own times', 1],
  ['takedown', 'Take down 2 rivals', 2], ['coins', 'Pick up 30 coins', 30], ['clean', 'Drive 2 clean laps', 2],
  ['slip', 'Catch 5 slipstreams', 5],
];
const goalOf = (kind) => GOALS.find((g) => g[0] === kind);

// Days are counted in local time, so a new day starts at midnight where the game runs.
export const dayOf = (ms) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60000) / 86400000);

export function newState(day) {
  const s = {
    on: true, coins: 0, looks: {}, medals: {}, best: {}, laps: {}, log: [],
    since: day, races: 0, tough: 0, goals: [], goalSeq: 0, goalsDay: null,
    card: { no: 1, stamps: 0, day: null },
  };
  pay(s, 'welcome', '', START_COINS);
  return s;
}
// Every change of the balance goes through here. The log is what gets stored.
function pay(s, kind, ref, amount) { s.coins += amount; s.log.push({ kind, ref: String(ref), amount }); }

// Three new goals for each new day, with at most six waiting. Nothing is ever taken away.
export function refresh(s, day) {
  if (!s.on || (s.goalsDay !== null && day <= s.goalsDay)) return;
  let n = s.goalsDay === null ? NEW_GOALS : (day - s.goalsDay) * NEW_GOALS;
  s.goalsDay = day;
  while (n-- > 0 && s.goals.length < MAX_GOALS) {
    let kind;
    do kind = GOALS[s.goalSeq++ % GOALS.length][0]; while (s.goals.some((g) => g.kind === kind));
    s.goals.push({ id: s.goalSeq, kind, have: 0 });
  }
}

// ---------- reports ----------
const count = (v, max) => (Number.isSafeInteger(v) && v > 0 ? Math.min(v, max) : 0);
// Keeps what a race can honestly contain. Anything odd counts as nothing.
export function cleanPlayers(list, laps) {
  const places = new Set();
  return (Array.isArray(list) ? list.slice(0, 4) : []).map((p) => {
    p = p && typeof p === 'object' ? p : {};
    const place = Number.isInteger(p.place) && p.place >= 1 && p.place <= 8 && !places.has(p.place) ? p.place : 0;
    places.add(place);
    const max = 15 * laps;
    return {
      place, coins: count(p.coins, MAX_PICKED * laps / 2), start: count(p.start, 1), clean: count(p.clean, laps),
      super: count(p.super, max), drift: count(p.drift, max), slip: count(p.slip, max), takedown: count(p.takedown, max),
    };
  });
}
// A cup place needs enough points: 20, 17 and 14 are the least that can take the top three.
export const cupPlace = (rank, points) => ([1, 2, 3].includes(rank) && points >= [20, 17, 14][rank - 1] ? rank : 0);
export const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];

// ---------- a finished race ----------
// r: { ref, mode, track, laps, difficulty, players, timeMs, lapMs, stage, cleared, cup }
// Returns the lines for the results screen: { text, small, coins } or { text, small, value }.
export function applyRace(s, r, day) {
  const lines = [], key = `${r.track}.${r.laps}`;
  const timed = r.mode === 'race' || r.mode === 'trial';
  const old = s.best[key];
  const beaten = timed && old !== undefined && r.timeMs < old;
  if (timed) {
    s.best[key] = Math.min(old ?? Infinity, r.timeMs);
    s.laps[r.track] = Math.min(s.laps[r.track] ?? Infinity, r.lapMs);
  }
  if (!s.on) return lines;
  refresh(s, day);
  s.races++;
  const add = (kind, ref, coins, text, small) => { if (coins > 0) { pay(s, kind, ref, coins); lines.push({ text, small, coins, special: !['picked', 'place', 'skill'].includes(kind) }); } };

  // Coins for driving. Longer races pay in proportion, Hard a quarter more.
  const rivals = SKILL_MODES.includes(r.mode);
  const size = r.laps / 2, extra = rivals && r.difficulty === 'hard' ? HARD : 1;
  const sum = (k) => r.players.reduce((a, p) => a + p[k], 0);
  const skillOf = (p) => Math.min(MAX_SKILL * size, Object.keys(SKILLS).reduce((a, k) => a + SKILLS[k][0] * p[k], 0));
  let parts = [
    sum('coins') * extra,
    rivals ? r.players.reduce((a, p) => a + (PLACE_PAY[p.place - 1] || 0), 0) * size * extra : 0,
    rivals ? r.players.reduce((a, p) => a + skillOf(p), 0) * extra : 0,
  ];
  const max = SPLIT_MAX * size * extra, total = parts.reduce((a, b) => a + b, 0);
  const capped = r.players.length > 1 && total > max;
  if (capped) parts = parts.map((n) => Math.floor((n * max) / total));
  const named = Object.keys(SKILLS).filter((k) => sum(k)).map((k) => SKILLS[k][1] + (sum(k) > 1 ? ` x${sum(k)}` : '')).join(', ');
  add('picked', r.ref, Math.round(parts[0]), 'Coins picked up', capped ? 'Split screen pays up to twice a usual race' : '');
  add('place', r.ref, Math.round(parts[1]), 'Finishing place');
  add('skill', r.ref, Math.round(parts[2]), 'Driving bonuses', named && named[0].toUpperCase() + named.slice(1));

  if (r.mode === 'endurance' && r.cleared) {
    add('stage', r.ref, stagePay(r.stage), `Stage ${r.stage} cleared`);
    for (const l of LOOKS) if (l.stage && l.stage <= r.stage) give(s, l, lines, `Cleared stage ${l.stage}`);
  }
  if (r.cup) {
    add('cup', r.ref, CUP_PAY[r.cup - 1], `Cup, ${['1st', '2nd', '3rd'][r.cup - 1]} place`);
    if (r.cup === 1) give(s, LOOKS.find((l) => l.cup === r.difficulty), lines, 'First cup win');
  }
  if (beaten) add('best', r.ref, BEST_PAY, r.mode === 'trial' ? 'Ghost beaten' : 'New best time');
  if (timed) lines.push(...medals(s, r.track, r.lapMs));

  // Goals, the weekly card and gifts.
  const did = { races: 1, best: beaten ? 1 : 0, coins: sum('coins') };
  for (const k of ['super', 'takedown', 'clean', 'slip']) did[k] = sum(k);
  for (const g of s.goals) g.have += did[g.kind] || 0;
  for (const g of s.goals.filter((o) => o.have >= goalOf(o.kind)[2])) add('goal', g.id, GOAL_PAY, 'Goal done', goalOf(g.kind)[1]);
  s.goals = s.goals.filter((g) => g.have < goalOf(g.kind)[2]);
  if (s.card.stamps < CARD_DAYS && s.card.day !== day) {
    s.card.stamps++; s.card.day = day;
    lines.push({ text: 'Weekly card stamped', small: s.card.stamps < CARD_DAYS ? `${s.card.stamps + 1} of 5 boxes` : 'Card full. Pick a look on the Goals screen', value: '', special: true });
  }
  for (const l of LOOKS) if (l.gift && l.gift <= s.races) give(s, l, lines, `A gift for your ${l.gift}th race`);

  if (r.mode === 'race') s.tough = r.players.length && Math.min(...r.players.map((p) => p.place || 8)) >= 6 ? s.tough + 1 : 0;
  return lines;
}
export const easyOffer = (s, r) => s.on && r.mode === 'race' && r.difficulty !== 'easy' && s.tough >= 2;

// Medals this best lap has earned and the driver does not have yet.
export function medals(s, track, lapMs) {
  const lines = [], name = TRACKS.find((t) => t.id === track).name;
  for (let i = s.medals[track] || 0; i < 3 && lapMs <= MEDALS[track][i]; i++) {
    s.medals[track] = i + 1;
    pay(s, 'medal', `${track}.${i}`, MEDAL_PAY[i]);
    lines.push({ text: `${MEDAL_NAMES[i]} medal, ${name}`, coins: MEDAL_PAY[i], special: true });
  }
  return lines;
}

// ---------- looks ----------
function own(s, look) {
  const free = !Object.keys(s.looks).some((id) => s.looks[id] && lookOf(id).slot === look.slot);
  s.looks[look.id] = free;
  return free;
}
function give(s, look, lines, why) {
  if (look.id in s.looks) return;
  const on = own(s, look);
  lines.push({ text: why, small: `${look.name}, ${on ? 'now on your car' : 'in your garage'}`, value: 'Free', special: true });
}
export function wear(s, id, on) {
  if (!(id in s.looks)) return 'You do not own that look yet.';
  if (on) for (const o of Object.keys(s.looks)) if (lookOf(o).slot === lookOf(id).slot) s.looks[o] = false;
  s.looks[id] = !!on;
  return null;
}
export function buy(s, id) {
  const look = lookOf(id);
  if (!look?.price) return 'That look is not for sale.';
  if (id in s.looks) return 'You already own that look.';
  if (s.coins < look.price) return `You need ${look.price - s.coins} more coins.`;
  pay(s, 'look', id, -look.price);
  s.looks[id] = false;
  return wear(s, id, true);
}
export const forSale = (s) => LOOKS.filter((l) => l.price && !(l.id in s.looks)).sort((a, b) => a.price - b.price);
export const nextLook = (s) => forSale(s)[0] || null;

// A full card gives one look of the player's choice: the next one of each price.
export function cardChoice(s) {
  const left = forSale(s), first = [150, 400, 900].map((p) => left.find((l) => l.price === p)).filter(Boolean);
  return [...first, ...left.filter((l) => !first.includes(l))].slice(0, 3).map((l) => l.id);
}
export function pickCard(s, id) {
  if (s.card.stamps < CARD_DAYS) return 'Your card is not full yet.';
  const choice = cardChoice(s);
  if (choice.length ? !choice.includes(id) : id) return 'Pick one of the looks on your card.';
  if (id) { s.looks[id] = false; wear(s, id, true); } else pay(s, 'card', s.card.no, FULL_CARD_PAY);
  s.card = { no: s.card.no + 1, stamps: 0, day: s.card.day }; // one stamp a day, also across cards
  return null;
}

// ---------- guests ----------
// A guest's browser keeps a list of what they did. Their rewards are always worked out from
// that list, here in the browser and once more on the server when they sign up.
export const MAX_GUEST_STEPS = 1500;
export function replay(steps, now, validTime = () => true) {
  const list = (Array.isArray(steps) ? steps.slice(0, MAX_GUEST_STEPS) : []).filter((a) => a && typeof a === 'object' && Number.isSafeInteger(a.at));
  const s = newState(dayOf(Math.min(now, list[0]?.at ?? now)));
  let last = 0, stage = 0, cup = [];
  list.forEach((a, i) => {
    if (a.at < last) return; // time only runs forward
    const day = dayOf(Math.min(a.at, now));
    if (a.do === 'race') {
      const r = cleanGuestRace(a, `guest.${i}`);
      if (!r || !validTime(r) || a.at - last < r.timeMs - 2000) return; // no time to drive it
      if (r.mode === 'endurance') { stage = r.stage = r.cleared && a.stage === stage + 1 ? a.stage : r.cleared ? 1 : 0; }
      if (r.mode === 'tour') {
        cup.push(POINTS[Math.min(...r.players.map((p) => p.place || 8)) - 1]);
        r.cup = cup.length >= 4 ? cupPlace(a.cup, cup.slice(-4).reduce((x, y) => x + y, 0)) : 0;
        if (r.cup) cup = [];
      }
      const lines = applyRace(s, r, day);
      s.last = { lines, total: lines.reduce((x, l) => x + (l.coins || 0), 0), easy: easyOffer(s, r), bestMs: s.best[`${r.track}.${r.laps}`] };
    } else if (a.do === 'buy') buy(s, a.look);
    else if (a.do === 'wear') wear(s, a.look, a.on);
    else if (a.do === 'pick') pickCard(s, a.look || null);
    else if (a.do === 'on') s.on = !!a.on;
    last = a.at;
  });
  refresh(s, dayOf(now));
  return s;
}
function cleanGuestRace(a, ref) {
  const laps = [2, 3, 5].includes(a.laps) ? a.laps : 0;
  if (!laps || !TRACKS.some((t) => t.id === a.track) || !['race', 'trial', 'tour', 'endurance'].includes(a.mode)) return null;
  if (![a.timeMs, a.lapMs].every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  if (!['race', 'trial'].includes(a.mode) && laps !== 2) return null;
  const difficulty = ['easy', 'normal', 'hard'].includes(a.difficulty) ? a.difficulty : 'normal';
  return { ref, mode: a.mode, track: a.track, laps, difficulty, players: cleanPlayers(a.players, laps), timeMs: a.timeMs, lapMs: a.lapMs, cleared: a.cleared === true };
}

// What the screens need, without the inner workings.
export function view(s, day) {
  return {
    on: s.on, coins: s.coins, looks: s.looks, medals: s.medals, laps: s.laps, day: day - s.since + 1,
    goals: s.goals.map((g) => ({ text: goalOf(g.kind)[1], have: g.have, need: goalOf(g.kind)[2] })),
    card: { stamps: s.card.stamps, today: s.card.day === day, choice: s.card.stamps >= CARD_DAYS ? cardChoice(s) : null },
  };
}
