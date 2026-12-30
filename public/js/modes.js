// Game modes: what a race is part of, and what happens after it. No drawing here.
import { TRACKS, SERIES_LAPS } from './tracks.js';
import { DIFFICULTY, makeRivals } from './race.js';
import { POINTS } from './rewards-rules.js';

export const MODES = [
  { id: 'race', name: 'Quick race', blurb: 'One track, seven rivals. Your time goes on the leaderboard.', pick: true },
  { id: 'tour', name: 'Tournament', blurb: 'Four races, points for every finish. The highest total takes the cup.' },
  { id: 'endurance', name: 'Endurance', blurb: 'Race after race on limited fuel. Miss the cut or run dry and it ends.' },
  { id: 'trial', name: 'Time trial', blurb: 'Just you, the clock and the ghost of your best run.', pick: true },
];
export { POINTS };
const TOUR_RACES = 4;

// Worst place that still goes through to the next endurance stage (stages count from 1).
export const cutFor = (stage) => (stage <= 3 ? 5 : stage <= 7 ? 4 : stage <= 12 ? 3 : 2);

function shuffled(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function newRun(mode, { track = 0, laps = 3, difficulty = 'normal', humans = 1, driver = '', random = Math.random } = {}) {
  const run = { mode, difficulty, laps, stage: 1, cleared: 0, time: 0, over: false, tracks: [track], points: {}, rivals: makeRivals(humans, driver), random };
  if (mode === 'tour') run.tracks = shuffled(TRACKS.keys(), random).slice(0, TOUR_RACES);
  if (mode === 'endurance') run.tracks = shuffled(TRACKS.keys(), random);
  if (mode === 'endurance') run.difficulty = 'normal'; // same rules for everyone on that leaderboard
  if (mode === 'tour' || mode === 'endurance') run.laps = SERIES_LAPS;
  return run;
}

// The track and rules for the race that is up next.
export function nextRace(run) {
  let skill = DIFFICULTY[run.difficulty];
  if (run.mode === 'endurance') skill = Math.min(1.16, skill * (0.94 + run.stage * 0.01));
  return {
    track: run.tracks[(run.stage - 1) % run.tracks.length],
    opts: { laps: run.laps, skill, fuel: run.mode === 'endurance', cans: run.stage > 8 ? 5 : 6, solo: run.mode === 'trial', rivals: run.rivals },
  };
}

// Books a finished race. Returns what the results screen should say.
export function finishStage(run, standings) {
  const humans = standings.filter((r) => r.human);
  const best = humans[0]; // standings are in finishing order
  if (run.mode === 'tour') {
    standings.forEach((r, i) => { run.points[r.name] = (run.points[r.name] || 0) + (r.out ? 0 : POINTS[i] || 0); });
    run.over = run.stage >= run.tracks.length;
    if (!run.over) run.stage++;
    const table = Object.entries(run.points).sort((a, b) => b[1] - a[1]);
    const rank = Math.min(...humans.map((h) => table.findIndex(([n]) => n === h.name))) + 1;
    return { title: run.over ? (rank === 1 ? `${table[0][0]} wins the cup!` : `Cup finished in place ${rank}`) : `Race ${run.stage - 1} of ${run.tracks.length} done`, table, rank: run.over ? rank : 0 };
  }
  if (run.mode === 'endurance') {
    const cut = cutFor(run.stage);
    if (best.out || best.place > cut) {
      run.over = true;
      return { title: best.out ? 'Out of fuel' : `Missed the cut: top ${cut} needed`, note: `You cleared ${run.cleared} stage${run.cleared === 1 ? '' : 's'}.` };
    }
    run.cleared++;
    run.time += best.finishTime;
    run.stage++;
    return { title: `Stage ${run.cleared} cleared!`, note: `Next: ${TRACKS[nextRace(run).track].name}. Finish in the top ${cutFor(run.stage)}.` };
  }
  run.over = true;
  return {};
}
