// Works out the medal lap times in public/js/looks.js from the race simulation.
// Run: node tools/medal-times.js [races per track and difficulty]
//
// In a real race the rivals pace themselves on the player, which makes Easy, Normal and
// Hard laps almost the same. Here they race each other with nobody to pace against, so
// each difficulty shows its own speed: the winner's best lap, typical of many races.
import '../test/three-hook.js';
const { TRACKS, CARS } = await import('../public/js/tracks.js');
const { buildTrack, frameAt } = await import('../public/js/track.js');
const { createRace, stepRace, TUNE, DIFFICULTY } = await import('../public/js/race.js');

const N = Number(process.argv[2]) || 60;
const at = (list, k) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * k))];

function rivalLap(track, skill) {
  const race = createRace(track, [], { laps: 3, skill });
  for (let i = 0; i < 60 * 60 * 6 && !race.racers.some((r) => r.finished); i++) stepRace(race, [], 1 / 60);
  return race.racers.find((r) => r.finished).bestLap;
}
// For comparison: a tidy driver in the Comet, alone, holding the middle of the road.
function tidyLap(track) {
  const race = createRace(track, [{ color: '#fff', car: CARS[0] }], { laps: 5, solo: true });
  const r = race.racers[0];
  for (let i = 0; i < 60 * 60 * 8 && race.state !== 'done'; i++) {
    const k = frameAt(track, r.d + 12).kappa;
    const steer = (TUNE.drift * r.v * r.v * k - r.x * 3 - r.vl * 1.5) / TUNE.steer;
    stepRace(race, [{ throttle: 1, steer: Math.max(-1, Math.min(1, steer)), nitro: Math.abs(k) < 0.003 && i % 60 === 0 }], 1 / 60);
  }
  return r.bestLap;
}
for (const def of TRACKS) {
  const track = buildTrack(def);
  const laps = Object.values(DIFFICULTY).map((skill) => at(Array.from({ length: N }, () => rivalLap(track, skill)), 0.5));
  const tidy = Array.from({ length: 10 }, () => tidyLap(track));
  console.log(`  '${def.id}': [${laps.map((s) => Math.round(s * 10) * 100).join(', ')}],`.padEnd(48), `// alone, a tidy driver: best ${at(tidy, 0).toFixed(1)}, typical ${at(tidy, 0.5).toFixed(1)}`);
}
