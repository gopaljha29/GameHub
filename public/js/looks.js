// Looks for the garage and the medal times. Plain data, shared by the game and the server.
// A look only changes how a car is drawn: nothing here may touch speed, grip or weight.
// One look of each slot can be on the car at a time.
//   price: what it costs. Without a price it is earned: gift = after that many races,
//   stage = clearing that endurance stage, cup = first tournament win at that difficulty.
export const SLOTS = ['stripe', 'sticker', 'rims', 'glow', 'flame', 'paint'];
export const LOOKS = [
  // stripes: art picks the pattern in car.js
  { id: 'roof-stripe', slot: 'stripe', name: 'Roof stripe', price: 150, art: 1, colors: ['#ffffff'] },
  { id: 'twin-stripes', slot: 'stripe', name: 'Twin stripes', price: 150, art: 2, colors: ['#ffffff'] },
  { id: 'side-line', slot: 'stripe', name: 'Side line', price: 150, art: 3, colors: ['#ffffff'] },
  { id: 'offset-stripe', slot: 'stripe', name: 'Offset stripe', price: 150, art: 4, colors: ['#14151f'] },
  { id: 'checker-band', slot: 'stripe', name: 'Checker band', price: 400, art: 5, colors: ['#ffffff', '#14151f'] },
  { id: 'zigzag', slot: 'stripe', name: 'Zigzag sides', price: 400, art: 6, colors: ['#ffd23f'] },
  { id: 'dusk-stripes', slot: 'stripe', name: 'Dusk stripes', stage: 6, art: 7, colors: ['#ff4fa3', '#ffb347', '#7c6cff'] },
  // numbers and stickers: art is the text or badge
  { id: 'racing-number', slot: 'sticker', name: 'Racing number', gift: 5, art: '7' },
  { id: 'number-23', slot: 'sticker', name: 'Number 23', price: 150, art: '23' },
  { id: 'number-88', slot: 'sticker', name: 'Number 88', price: 150, art: '88' },
  { id: 'star-badge', slot: 'sticker', name: 'Star badge', price: 400, art: 'star', colors: ['#ffd23f'] },
  { id: 'cup-easy', slot: 'sticker', name: 'Easy cup sticker', cup: 'easy', art: 'cup', colors: ['#cd7f4a'] },
  { id: 'cup-normal', slot: 'sticker', name: 'Normal cup sticker', cup: 'normal', art: 'cup', colors: ['#c3cbdb'] },
  { id: 'cup-hard', slot: 'sticker', name: 'Hard cup sticker', cup: 'hard', art: 'cup', colors: ['#ffc21a'] },
  // rims: the second color is how much they shine by themselves
  { id: 'rose-rims', slot: 'rims', name: 'Rose rims', price: 150, colors: ['#ff8fb8'] },
  { id: 'mint-rims', slot: 'rims', name: 'Mint rims', price: 150, colors: ['#7dffc4'] },
  { id: 'ice-rims', slot: 'rims', name: 'Ice rims', price: 400, colors: ['#d9fbff', '#2f9fc0'] },
  { id: 'neon-rims', slot: 'rims', name: 'Neon rims', price: 400, colors: ['#ff4fa3', '#ff2f90'] },
  { id: 'ember-rims', slot: 'rims', name: 'Ember rims', stage: 3, colors: ['#ff8a3d', '#ff4a10'] },
  // light under the car
  { id: 'cyan-glow', slot: 'glow', name: 'Cyan underglow', price: 400, colors: ['#23e0ff'] },
  { id: 'pink-glow', slot: 'glow', name: 'Pink underglow', price: 400, colors: ['#ff3fa0'] },
  { id: 'lime-glow', slot: 'glow', name: 'Lime underglow', price: 400, colors: ['#8dff3a'] },
  { id: 'violet-glow', slot: 'glow', name: 'Violet underglow', price: 400, colors: ['#8a5cff'] },
  { id: 'amber-glow', slot: 'glow', name: 'Amber underglow', gift: 30, colors: ['#ffa21f'] },
  // nitro flames
  { id: 'pink-flame', slot: 'flame', name: 'Pink nitro flame', price: 150, colors: ['#ff3fa0'] },
  { id: 'green-flame', slot: 'flame', name: 'Green nitro flame', price: 150, colors: ['#4dff6a'] },
  { id: 'gold-flame', slot: 'flame', name: 'Gold nitro flame', price: 400, colors: ['#ffc21a'] },
  { id: 'white-flame', slot: 'flame', name: 'White nitro flame', gift: 15, colors: ['#ffffff'] },
  // paint: art picks the pattern in car.js
  { id: 'sunset-fade', slot: 'paint', name: 'Sunset fade paint', price: 900, art: 1, colors: ['#ff3f9e', '#7c4dff', '#18c8ff'] },
  { id: 'ocean-fade', slot: 'paint', name: 'Ocean fade paint', price: 900, art: 1, colors: ['#0b3fb8', '#12b5c9', '#c8fff0'] },
  { id: 'aurora-fade', slot: 'paint', name: 'Aurora paint', price: 900, art: 1, colors: ['#2a1a78', '#1fd6a0', '#c8ff5a'] },
  { id: 'candy-split', slot: 'paint', name: 'Candy split paint', price: 900, art: 2, colors: ['#ff4f8f', '#4fd8ff'] },
  { id: 'carbon', slot: 'paint', name: 'Carbon weave paint', price: 900, art: 3, colors: ['#2a2d38', '#0c0d13'] },
  { id: 'camo', slot: 'paint', name: 'Neon camo paint', price: 900, art: 4, colors: ['#2b2458', '#ff4fa3', '#3ee8ff'] },
  { id: 'night-drive', slot: 'paint', name: 'Night drive paint', stage: 10, art: 6, colors: ['#0d0a2e', '#3a1f86', '#ffffff'] },
  { id: 'champion', slot: 'paint', name: 'Champion paint', gift: 60, art: 5, colors: ['#f4f6fb', '#14151f'] },
];
export const lookOf = (id) => LOOKS.find((l) => l.id === id);

// Best lap for bronze, silver and gold, in ms. From tools/medal-times.js: close to the
// winner's best lap on Easy, Normal and Hard.
export const MEDALS = {
  'sunset-loop': [49700, 46900, 44800],
  'harbor-lights': [43300, 41100, 39600],
  'cliff-run': [46400, 44200, 42400],
  'canyon-dash': [43600, 41000, 39100],
  'maple-valley': [47500, 44500, 42600],
  'frost-pass': [50000, 47400, 45000],
};
export const MEDAL_NAMES = ['Bronze', 'Silver', 'Gold'];
export const medalCount = (medals) => Object.values(medals).reduce((a, n) => a + n, 0);
