// Everything a car can be built from. Plain data, shared by the game and the server.
// Stats are multipliers: top speed, acceleration, grip, and weight in a shove.
export const BODIES = [
  { id: 'sedan-sports', name: 'Street', top: 1.0, acc: 1.0, grip: 1.0, mass: 1.0 },
  { id: 'hatchback-sports', name: 'Hatch', top: 0.99, acc: 1.0, grip: 1.12, mass: 0.95 },
  { id: 'race', name: 'Formula', top: 0.99, acc: 1.16, grip: 1.06, mass: 0.8 },
  { id: 'race-future', name: 'Prototype', top: 1.03, acc: 1.02, grip: 1.0, mass: 0.85 },
  { id: 'sedan', name: 'Classic', top: 1.0, acc: 1.04, grip: 0.98, mass: 1.05 },
  { id: 'suv-luxury', name: 'Tourer', top: 1.03, acc: 0.92, grip: 0.95, mass: 1.3 },
  { id: 'truck', name: 'Pickup', top: 1.02, acc: 0.94, grip: 0.95, mass: 1.35 },
  { id: 'van', name: 'Van', top: 0.98, acc: 0.98, grip: 1.0, mass: 1.45 },
  { id: 'tuk', name: 'Tuk', top: 0.98, acc: 1.1, grip: 1.05, mass: 1.1 },
];
export const WHEELS = [
  { id: 'wheel-default', name: 'Classic' }, { id: 'wheel-dark', name: 'Stealth' },
  { id: 'wheel-racing', name: 'Racing' }, { id: 'wheel-truck', name: 'Off-road' },
];
export const SPOILERS = [
  { id: 'none', name: 'None' }, { id: 'debris-spoiler-a', name: 'Ducktail' }, { id: 'debris-spoiler-b', name: 'GT wing' },
];
export const FINISHES = [{ id: 'gloss', name: 'Gloss' }, { id: 'metal', name: 'Metallic' }, { id: 'matte', name: 'Matte' }];
export const RIDES = [{ id: 'low', name: 'Low' }, { id: 'normal', name: 'Normal' }, { id: 'high', name: 'High' }];
export const PAINTS = [
  '#ff6a2b', '#ff3f4f', '#ff3f86', '#c04bff', '#7c4dff', '#2563eb', '#1ea7ff', '#16c7b3',
  '#1fa356', '#7bd63a', '#ffd21f', '#ffa31a', '#f4f6fb', '#9aa3b5', '#3a3f52', '#14151f',
];

// Tuning: 8 points over 4 stats, at most 4 each. Two points is neutral.
export const TUNES = [
  { id: 'top', name: 'Speed', step: 0.011 }, { id: 'acc', name: 'Acceleration', step: 0.05 },
  { id: 'grip', name: 'Grip', step: 0.04 }, { id: 'mass', name: 'Weight', step: 0.1 },
];
export const TUNE_POINTS = 8;
export const TUNE_MAX = 4;
export const MAX_CUSTOM_CARS = 6;
export const CAR_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,15}$/;

export const newCar = () => ({
  id: 'c' + Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name: 'My car', body: 'sedan-sports', wheels: 'wheel-racing',
  spoiler: 'debris-spoiler-b', finish: 'gloss', ride: 'normal', paint: '#ff3f4f', accent: '#f4f6fb', rim: '#ffd21f', tune: [2, 2, 2, 2],
});

// Returns a clean copy with only known fields, or null if anything is off.
export function cleanCar(c) {
  const has = (list, id) => list.some((p) => p.id === id);
  if (!c || typeof c !== 'object') return null;
  const ok = /^c[a-z0-9]{8}$/.test(c.id) && typeof c.name === 'string' && CAR_NAME.test(c.name)
    && has(BODIES, c.body) && has(WHEELS, c.wheels) && has(SPOILERS, c.spoiler) && has(FINISHES, c.finish) && has(RIDES, c.ride)
    && [c.paint, c.accent, c.rim].every((p) => PAINTS.includes(p))
    && Array.isArray(c.tune) && c.tune.length === TUNES.length
    && c.tune.every((n) => Number.isInteger(n) && n >= 0 && n <= TUNE_MAX) && c.tune.reduce((a, b) => a + b, 0) <= TUNE_POINTS;
  if (!ok) return null;
  const { id, name, body, wheels, spoiler, finish, ride, paint, accent, rim, tune } = c;
  return { id, name, body, wheels, spoiler, finish, ride, paint, accent, rim, tune: [...tune] };
}

// A garage car with its stats worked out, in the same shape as the ready-made CARS.
export function raceCar(c) {
  const body = BODIES.find((b) => b.id === c.body);
  const stats = Object.fromEntries(TUNES.map((t, i) => [t.id, body[t.id] + (c.tune[i] - 2) * t.step]));
  return { ...c, ...stats, custom: true, special: c.body === 'tuk', blurb: `Your own ${body.name.toLowerCase()} build` };
}
export const MAX_TOP = Math.max(...BODIES.map((b) => b.top)) + (TUNE_MAX - 2) * TUNES[0].step;
