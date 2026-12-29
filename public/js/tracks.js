// Track data for Sunline Rush, region 1: Coral Coast.
// points are [x, z, height] control points of a closed loop, in meters.
export const REGION = { name: 'Coral Coast', id: 'coral' };

export const TRACKS = [
  {
    id: 'sunset-loop',
    name: 'Sunset Loop',
    blurb: 'Fast sweepers along the beach as the sun goes down.',
    width: 16,
    points: [
      [0, 0, 2], [320, -30, 4], [600, 60, 8], [760, 300, 12], [680, 580, 10], [420, 700, 6],
      [180, 620, 4], [-40, 720, 8], [-320, 700, 14], [-520, 500, 10], [-480, 250, 6], [-260, 120, 3],
    ],
    sky: { top: '#1a1050', mid: '#c2407e', horizon: '#ff9a62', sun: '#ffd28a', sunDir: [0.2, 0.06, -1], sunGlow: 1.0 },
    fog: { color: '#e9826e', near: 220, far: 1700 },
    light: { sun: '#ffb27a', sunI: 2.6, hemiSky: '#ffb3a0', hemiGround: '#2a1a40', hemiI: 0.9 },
    ground: { low: '#e6b98a', mid: '#3e8f6a', high: '#2b5e55', rock: '#6b5a74' },
    sea: { dir: [1, 0, 0.3], dist: 900, color: '#3a3f8f' },
    road: { base: '#3b3550', rough: 0.72, line: '#f4f1ff' },
    neon: '#ff8a3d',
    props: { palms: 160, lamps: 60, city: 0, pines: 0 },
    hills: 26,
  },
  {
    id: 'harbor-lights',
    name: 'Harbor Lights',
    blurb: 'Tight city corners on a wet night by the docks.',
    width: 15,
    points: [
      [0, 0, 1], [420, 0, 1], [560, 140, 2], [560, 440, 3], [400, 560, 2], [220, 470, 1],
      [60, 560, 2], [-140, 660, 4], [-380, 590, 3], [-460, 320, 2], [-330, 130, 1], [-150, 60, 1],
    ],
    sky: { top: '#03040f', mid: '#141a52', horizon: '#3a2d8a', sun: '#dfe8ff', sunDir: [-0.4, 0.35, -1], sunGlow: 0.35, stars: true },
    fog: { color: '#1b1f55', near: 160, far: 1300 },
    light: { sun: '#9fb6ff', sunI: 1.1, hemiSky: '#5a5fd0', hemiGround: '#0a0a1a', hemiI: 0.7 },
    ground: { low: '#2a2f4a', mid: '#1d3a46', high: '#18283a', rock: '#2c2a44' },
    sea: { dir: [-0.2, 0, -1], dist: 520, color: '#0c1440' },
    road: { base: '#24273d', rough: 0.28, line: '#dff8ff' },
    neon: '#23e0ff',
    props: { palms: 50, lamps: 90, city: 220, pines: 0 },
    hills: 10,
  },
  {
    id: 'cliff-run',
    name: 'Cliff Run',
    blurb: 'Morning climb over the headland, with big drops and long views.',
    width: 15,
    points: [
      [0, 0, 2], [260, -90, 14], [540, -40, 34], [720, 190, 46], [650, 440, 30], [430, 540, 14],
      [260, 400, 8], [70, 450, 18], [-170, 580, 34], [-400, 460, 22], [-440, 190, 10], [-250, 40, 3],
    ],
    sky: { top: '#3d7fd6', mid: '#8fc3f0', horizon: '#f6e3c8', sun: '#fff4d6', sunDir: [-0.6, 0.45, 0.4], sunGlow: 0.7 },
    fog: { color: '#cfe2ef', near: 260, far: 2000 },
    light: { sun: '#fff1dc', sunI: 3.0, hemiSky: '#bcdcff', hemiGround: '#4a5a3a', hemiI: 1.0 },
    ground: { low: '#e9d2a2', mid: '#6aa84f', high: '#4f7f3f', rock: '#8c8478' },
    sea: { dir: [0, 0, 1], dist: 900, color: '#1f6fa8' },
    road: { base: '#4a4a55', rough: 0.8, line: '#ffffff' },
    neon: '#ffd23f',
    props: { palms: 40, lamps: 0, city: 0, pines: 260 },
    hills: 60,
  },
];

export const CAR_COLORS = [
  { name: 'Ember', paint: '#ff6a2b' },
  { name: 'Lagoon', paint: '#16c7b3' },
  { name: 'Violet', paint: '#7c4dff' },
  { name: 'Rose', paint: '#ff3f86' },
  { name: 'Sun', paint: '#ffc21a' },
  { name: 'Frost', paint: '#e8eef8' },
  { name: 'Cobalt', paint: '#2563eb' },
  { name: 'Lime', paint: '#7bd63a' },
];

export const RIVAL_NAMES = ['Nova', 'Kite', 'Rook', 'Juno', 'Vega', 'Orca', 'Blaze', 'Moss'];

// The garage. Stats are multipliers: top speed, acceleration, grip, weight in a shove.
export const CARS = [
  { id: 'comet', name: 'Comet GT', blurb: 'Balanced all-rounder', model: 'gt', top: 1.0, acc: 1.0, grip: 1.0, mass: 1.0 },
  { id: 'bolt', name: 'Bolt', blurb: 'Light and quick off the line', model: 'bolt', top: 0.97, acc: 1.22, grip: 1.08, mass: 0.8 },
  { id: 'brute', name: 'Brute', blurb: 'Heavy and fast on straights. Wins every shove', model: 'brute', top: 1.04, acc: 0.88, grip: 0.92, mass: 1.4 },
  { id: 'drifter', name: 'Drifter', blurb: 'Sticks to the road in tight bends', model: 'drift', top: 0.99, acc: 1.0, grip: 1.18, mass: 0.95 },
  { id: 'tuk', name: 'Tuk Turbo', blurb: 'Rocket auto-rickshaw with a desi meme horn', model: 'tuk', top: 0.98, acc: 1.12, grip: 1.06, mass: 1.15, special: true, paint: '#1fa356' },
];
