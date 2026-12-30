// Glass heads-up display for each player's part of the screen.
import { ordinal, formatTime, TUNE } from './race.js';
import { SKILLS } from './rewards-rules.js';

const ARC = 251; // length of the gauge arc path

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

export function makeMiniMap(track) {
  // Pre-draw the track outline once.
  const pts = track.samples.map((s) => s.pos);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const size = 220, pad = 18;
  const sc = (size - pad * 2) / Math.max(maxX - minX, maxZ - minZ);
  const ox = (size - (maxX - minX) * sc) / 2, oz = (size - (maxZ - minZ) * sc) / 2;
  const map = (p) => [ox + (p.x - minX) * sc, oz + (p.z - minZ) * sc];
  const base = document.createElement('canvas');
  base.width = base.height = size;
  const g = base.getContext('2d');
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath();
  pts.forEach((p, i) => { const [x, y] = map(p); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.closePath();
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 11; g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 5; g.stroke();
  const [sx, sy] = map(pts[0]);
  g.fillStyle = '#fff'; g.fillRect(sx - 5, sy - 5, 10, 10);
  return { base, size, map };
}

export function createHud(root, mini, player) {
  const wrap = el('div', 'hud');
  wrap.innerHTML = `
    <div class="speedlines"></div>
    <div class="vignette"></div>
    <div class="hud-top">
      <div class="glass pos"><span class="pos-n">1</span><span class="pos-s">st</span><span class="pos-of">/ 8</span></div>
      <div class="glass lap"><div class="lbl">LAP</div><div class="val lap-v">1/3</div><div class="lbl t">TIME</div><div class="val time-v">0:00.00</div></div>
      <div class="glass coins"><span class="coin-dot"></span><span class="coins-v">0</span></div>
    </div>
    <div class="player-tag" style="--pc:${player.color}">${player.label}</div>
    <canvas class="mini" width="${mini.size}" height="${mini.size}"></canvas>
    <div class="board glass"></div>
    <div class="gauge glass">
      <svg viewBox="0 0 200 130" class="gsvg">
        <defs><linearGradient id="gg${player.index}" x1="0" x2="1"><stop offset="0" stop-color="#3ee8ff"/><stop offset="0.7" stop-color="#7c6cff"/><stop offset="1" stop-color="#ff4fa3"/></linearGradient></defs>
        <path d="M20 110 A80 80 0 0 1 180 110" class="g-bg"/>
        <path d="M20 110 A80 80 0 0 1 180 110" class="g-fg" stroke="url(#gg${player.index})" stroke-dasharray="${ARC}" stroke-dashoffset="${ARC}"/>
      </svg>
      <div class="spd"><span class="spd-v">0</span><span class="spd-u">km/h</span></div>
      <div class="nitro"></div>
      <div class="fuel" hidden><span>FUEL</span><i><b></b></i></div>
    </div>
    <div class="drift"><i></i></div>
    <div class="goal"></div>
    <div class="toasts"></div>
    <div class="center-msg"></div>
  `;
  root.appendChild(wrap);
  const q = (s) => wrap.querySelector(s);
  const refs = {
    wrap, posN: q('.pos-n'), posS: q('.pos-s'), posOf: q('.pos-of'), lap: q('.lap-v'), time: q('.time-v'),
    coins: q('.coins-v'), coinBox: q('.coins'), gauge: q('.g-fg'), spd: q('.spd-v'), nitro: q('.nitro'),
    toasts: q('.toasts'), center: q('.center-msg'), lines: q('.speedlines'), mini: q('.mini'), board: q('.board'),
    vignette: q('.vignette'), fuel: q('.fuel'), fuelBar: q('.fuel b'), drift: q('.drift'), driftBar: q('.drift i'), goal: q('.goal'),
  };
  refs.ctx = refs.mini.getContext('2d');
  for (let i = 0; i < TUNE.nitroMax; i++) refs.nitro.appendChild(el('span', 'cell'));
  refs.cells = Array.from(refs.nitro.children);
  refs.shownEvents = new WeakSet();
  refs.last = {};
  return refs;
}

export function layoutHud(h, rect, small) {
  const s = h.wrap.style;
  s.left = rect.x + 'px'; s.top = rect.y + 'px'; s.width = rect.w + 'px'; s.height = rect.h + 'px';
  h.wrap.classList.toggle('small', small);
}

function setText(h, key, node, v) {
  if (h.last[key] !== v) { node.textContent = v; h.last[key] = v; }
}

export function updateHud(h, race, r, mini, dt, extra) {
  const total = race.racers.length;
  setText(h, 'pn', h.posN, String(r.place));
  setText(h, 'ps', h.posS, ordinal(r.place).replace(/\d+/, ''));
  setText(h, 'po', h.posOf, `/ ${total}`);
  setText(h, 'lap', h.lap, `${Math.min(r.lap, race.laps)}/${race.laps}`);
  const t = race.state === 'countdown' ? 0 : r.finished ? r.finishTime : race.t;
  setText(h, 'time', h.time, formatTime(t));
  setText(h, 'coins', h.coins, String(r.coins));
  h.coinBox.classList.toggle('flash', !!r.coinFlash);
  const kmh = Math.round(r.v * 3.6);
  setText(h, 'spd', h.spd, String(kmh));
  const frac = Math.min(1, r.v / 92);
  h.gauge.setAttribute('stroke-dashoffset', String(ARC * (1 - frac)));
  h.cells.forEach((c, i) => c.classList.toggle('on', i < r.nitro));
  h.nitro.classList.toggle('burn', r.boost > 0.05);

  if (r.fuel !== null) {
    h.fuel.hidden = false;
    h.fuelBar.style.width = `${r.fuel * 100}%`;
    h.fuel.classList.toggle('low', r.fuel < 0.25);
  }
  h.drift.className = `drift l${r.driftLevel}${r.drift ? ' on' : ''}`;
  h.driftBar.style.width = `${Math.min(1, r.driftT / TUNE.driftBig) * 100}%`;
  setText(h, 'goal', h.goal, extra?.goal || '');

  // Speed lines and boost tint.
  const sp = Math.max(0, (r.v - 40) / 50);
  h.lines.style.opacity = String(Math.min(0.85, sp * 0.6 + r.boost * 0.5));
  h.wrap.classList.toggle('boosting', r.boost > 0.2);
  h.vignette.style.opacity = String(0.35 + r.boost * 0.4 + (r.wipe ? 0.4 : 0));

  // Toasts from race events.
  for (const e of r.events) {
    if (h.shownEvents.has(e)) continue;
    h.shownEvents.add(e);
    const n = el('div', `toast ${e.kind}`, e.text);
    const paid = extra?.pays && e.feat && SKILLS[e.feat][0];
    if (paid) n.append(el('div', 'toast-coins', `<span class="coin-dot"></span>+${paid}`));
    h.toasts.appendChild(n);
    setTimeout(() => n.remove(), 2000);
    while (h.toasts.children.length > 3) h.toasts.firstChild.remove();
    if (extra && extra.onEvent) extra.onEvent(e);
  }

  // Countdown / finish text.
  let msg = '';
  let cls = '';
  if (race.state === 'countdown') {
    const c = Math.ceil(race.countdown - 0.6);
    msg = c > 0 ? String(c) : 'GO!';
    cls = c > 0 ? 'count' : 'go';
  } else if (race.t < 1 && race.state === 'racing') { msg = 'GO!'; cls = 'go'; }
  else if (r.out) { msg = 'Out of fuel'; cls = 'done'; }
  else if (r.finished) { msg = `${ordinal(r.place)} place`; cls = 'done'; }
  if (h.last.msg !== msg + cls) {
    h.center.textContent = msg;
    h.center.className = 'center-msg ' + cls;
    h.last.msg = msg + cls;
  }

  // Mini map.
  const g = h.ctx;
  g.clearRect(0, 0, mini.size, mini.size);
  g.drawImage(mini.base, 0, 0);
  for (const o of race.racers) {
    const p = o._pos;
    if (!p) continue;
    const [x, y] = mini.map(p);
    const me = o === r;
    g.beginPath();
    g.arc(x, y, me ? 8 : o.human ? 6.5 : 5, 0, Math.PI * 2);
    g.fillStyle = o.color;
    g.fill();
    g.lineWidth = me ? 3 : 1.5;
    g.strokeStyle = me ? '#fff' : 'rgba(0,0,0,0.6)';
    g.stroke();
  }

  // Small standings board (top 4 + you).
  if (!h._boardT || (h._boardT -= dt) <= 0) {
    h._boardT = 0.25;
    const list = race.standings || race.racers;
    const rows = [];
    list.slice(0, 4).forEach((o) => rows.push(o));
    if (!rows.includes(r)) rows.push(r);
    h.board.innerHTML = rows.map((o) => `<div class="row${o === r ? ' me' : ''}"><b>${o.place}</b><i style="background:${o.color}"></i><span>${o.name}</span></div>`).join('');
  }
}
