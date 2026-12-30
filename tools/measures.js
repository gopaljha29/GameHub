// Prints how drivers use the game, from the race_events table. Reads only.
// Run: node tools/measures.js
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { dayOf } from '../public/js/rewards-rules.js';

const db = new DatabaseSync(path.join(process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'), 'game.db'), { readOnly: true });
const rows = db.prepare('SELECT * FROM race_events ORDER BY created_at, id').all();
const people = Map.groupBy(rows, (r) => r.who);
const now = dayOf(Date.now());
const share = (a, b) => (b ? `${a} of ${b} (${Math.round((100 * a) / b)}%)` : 'nobody has had the time yet');

// Who came back, counted from each driver's first day. Only drivers whose window is over count.
const back = (from, to) => {
  const old = [...people.values()].filter((list) => now - dayOf(list[0].created_at) > to);
  return share(old.filter((list) => list.some((r) => { const d = dayOf(r.created_at) - dayOf(list[0].created_at); return d >= from && d <= to; })).length, old.length);
};
const of = (event, more = () => true) => rows.filter((r) => r.event === event && more(r));
const visits = of('visit').length, finished = of('finish');
const done = new Set(finished.map((r) => r.who + r.ref));
const HOUR = 3600000;
const quit = of('start', (r) => Date.now() - r.created_at > HOUR && !done.has(r.who + r.ref)).length;

console.log(`Drivers and guests seen: ${people.size}`);
console.log(`Back the next day:       ${back(1, 1)}`);
console.log(`Back within 7 days:      ${back(1, 7)}`);
console.log(`Back in week 4:          ${back(22, 28)}`);
console.log(`Races in each visit:     ${visits ? (finished.length / visits).toFixed(1) : '-'} (${finished.length} races, ${visits} visits)`);
console.log(`Started, not finished:   ${share(quit, of('start', (r) => Date.now() - r.created_at > HOUR).length)}`);
console.log('Races after all goals were done, by week:');
for (const [week, list] of Map.groupBy(of('finish', (r) => r.rewards_on), (r) => Math.floor((dayOf(r.created_at) + 3) / 7))) {
  // A race counts when an earlier race that day had already finished the last goal.
  let n = 0;
  const empty = new Set();
  for (const r of list) { const k = r.who + dayOf(r.created_at); if (empty.has(k)) n++; if (r.goals_open === 0) empty.add(k); }
  console.log(`  week of ${new Date((week * 7 - 3) * 86400000).toISOString().slice(0, 10)}: ${n} of ${list.length}`);
}
console.log(`Looks bought: ${of('buy').length}, picked from a card: ${of('pick', (r) => r.ref).length}, put on again: ${of('wear').length}`);
