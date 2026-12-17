import { PORTRAIT } from './portraitData.js';

// Formation generator.
// Every formation is drawn onto an offscreen 2D canvas (text, hearts, a cake...), then
// sampled on a hexagonal grid. Each filled sample becomes one drone's target position,
// and the pixel colour under it becomes that drone's LED colour. This is the same idea
// real drone-show software uses: design a picture, rasterise it into N light positions.

const DRONE_FONT = '"Cinzel", "Times New Roman", serif';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Sample a canvas into ~target points on a hex grid.
 * Binary-searches the grid spacing so the count lands close to the target.
 */
function sampleCanvas(canvas, target) {
  const { width: W, height: H } = canvas;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;

  const sampleAt = (step) => {
    const pts = [];
    const rowH = step * 0.866; // hex grid row height
    let row = 0;
    for (let y = rowH * 0.5; y < H; y += rowH, row++) {
      const xOff = row % 2 ? step * 0.5 : 0;
      for (let x = xOff + step * 0.5; x < W; x += step) {
        const i = ((y | 0) * W + (x | 0)) * 4;
        if (data[i + 3] > 140) pts.push([x, y, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255]);
      }
    }
    return pts;
  };

  let lo = 1.5;
  let hi = 60;
  let best = sampleAt(hi);
  let bestStep = hi;
  for (let k = 0; k < 18; k++) {
    const mid = (lo + hi) / 2;
    const pts = sampleAt(mid);
    if (pts.length > target) lo = mid;
    else {
      hi = mid;
      best = pts;
      bestStep = mid;
    }
  }
  best.step = bestStep; // always <= target points
  return best;
}

/** Convert canvas-space samples into world-space Float32Arrays fitted into a box. */
function toWorld(samples, canvas, box) {
  const n = samples.length;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of samples) {
    if (s[0] < minX) minX = s[0];
    if (s[0] > maxX) maxX = s[0];
    if (s[1] < minY) minY = s[1];
    if (s[1] > maxY) maxY = s[1];
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const scale = Math.min(box.w / bw, box.h / bh);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  samples.forEach((s, i) => {
    positions[i * 3] = (s[0] - cx) * scale + box.x;
    positions[i * 3 + 1] = -(s[1] - cy) * scale + box.y;
    // Gentle depth curvature, like a show flown on a slightly curved plane.
    const nx = (s[0] - cx) / (bw / 2);
    positions[i * 3 + 2] = -nx * nx * 2.5 + (Math.random() - 0.5) * 0.4;
    colors[i * 3] = s[2];
    colors[i * 3 + 1] = s[3];
    colors[i * 3 + 2] = s[4];
  });
  return { positions, colors, count: n, spacing: (samples.step || 10) * scale };
}

/**
 * Lines of rich text. Each line is an array of segments:
 * { text, size (relative), rise (relative baseline shift), fill (css colour or (ctx,x0,x1)=>style) }
 */
function drawLines(lines, { lineGap = 0.18, weight = 900 } = {}) {
  const base = 220;
  const measure = makeCanvas(8, 8).getContext('2d');
  const tracking = 0.06; // letter spacing as a fraction of font size

  const lineInfo = lines.map((segs) => {
    let w = 0;
    let h = 0;
    for (const seg of segs) {
      const size = base * (seg.size ?? 1);
      measure.font = `${weight} ${size}px ${DRONE_FONT}`;
      seg._w = [...seg.text].reduce((a, ch) => a + measure.measureText(ch).width + size * tracking, 0);
      w += seg._w;
      h = Math.max(h, size);
    }
    return { segs, w, h };
  });

  const pad = 40;
  const W = Math.ceil(Math.max(...lineInfo.map((l) => l.w)) + pad * 2);
  const H = Math.ceil(lineInfo.reduce((a, l) => a + l.h * (1 + lineGap), 0) + pad * 2);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.textBaseline = 'alphabetic';

  let y = pad;
  for (const line of lineInfo) {
    y += line.h * 0.86;
    let x = (W - line.w) / 2;
    for (const seg of line.segs) {
      const size = base * (seg.size ?? 1);
      ctx.font = `${weight} ${size}px ${DRONE_FONT}`;
      ctx.fillStyle = typeof seg.fill === 'function' ? seg.fill(ctx, x, x + seg._w, y - size, y) : seg.fill;
      let cx = x;
      for (const ch of seg.text) {
        ctx.fillText(ch, cx, y - (seg.rise ?? 0) * base);
        cx += ctx.measureText(ch).width + size * tracking;
      }
      x += seg._w;
    }
    y += line.h * (0.14 + lineGap);
  }
  return canvas;
}

const gradient = (stops) => (ctx, x0, x1) => {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
};

// LED palette: saturated but bright, the way show drones look against a night sky.
const GOLD = ['#ffe9a8', '#ffc861', '#fff3d1', '#ffb347', '#ffe9a8'];
const ROSE = ['#ff8fc8', '#ffc2e2', '#ff6fae'];
const AURORA = ['#8fd8ff', '#c9b8ff', '#ff9ed6', '#ffd38a'];

export function nameFormation(box, target) {
  const canvas = drawLines([[{ text: 'SAMEERA', fill: gradient(GOLD) }]]);
  return toWorld(sampleCanvas(canvas, target), canvas, box);
}

export function birthdayFormation(box, target, portrait) {
  const happy = { text: 'HAPPY ', fill: gradient(ROSE) };
  const n23 = { text: '23', fill: gradient(['#ffd36b', '#fff1c4', '#ffd36b']) };
  const rd = { text: 'RD', size: 0.58, rise: 0.36, fill: '#ffe7a3' };
  const bday = { text: 'BIRTHDAY', fill: gradient(AURORA) };
  const name = { text: 'SAMEERA!', fill: gradient(GOLD) };
  const lines = portrait
    ? [[{ ...happy, text: 'HAPPY' }], [n23, rd], [bday], [name]]
    : [[happy, n23, rd], [bday], [name]];
  const canvas = drawLines(lines, { lineGap: 0.16 });
  return toWorld(sampleCanvas(canvas, target), canvas, box);
}

function heartPath(ctx, cx, cy, s) {
  ctx.beginPath();
  for (let i = 0; i <= 200; i++) {
    const t = (i / 200) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const px = cx + x * s;
    const py = cy - y * s;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
}

export function heartFormation(box, target) {
  const canvas = makeCanvas(900, 820);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(450, 330, 40, 450, 420, 460);
  g.addColorStop(0, '#ffd1e8');
  g.addColorStop(0.45, '#ff6fa8');
  g.addColorStop(1, '#d9306f');
  // Solid outline + softer, lower-density fill reads better than a uniformly filled blob.
  heartPath(ctx, 450, 400, 24);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  heartPath(ctx, 450, 405, 19.5);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  // inner "23"
  ctx.font = `900 230px ${DRONE_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe7a3';
  ctx.fillText('23', 450, 480);
  return toWorld(sampleCanvas(canvas, target), canvas, box);
}

export function cakeFormation(box, target) {
  const canvas = makeCanvas(900, 900);
  const ctx = canvas.getContext('2d');
  const rr = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  // plate
  ctx.fillStyle = '#cfe3ff';
  rr(110, 760, 680, 34, 17);
  // bottom tier
  ctx.fillStyle = '#ff8fc8';
  rr(170, 560, 560, 200, 26);
  // top tier
  ctx.fillStyle = '#c9b8ff';
  rr(260, 410, 380, 150, 22);
  // icing drips
  ctx.fillStyle = '#fff3e0';
  rr(160, 548, 580, 26, 13);
  rr(250, 398, 400, 24, 12);
  for (let i = 0; i < 9; i++) rr(180 + i * 62, 560, 22, 40 + (i % 3) * 18, 11);
  // candles "2" "3" as two candles + flames
  const candle = (x) => {
    ctx.fillStyle = '#fff1c4';
    rr(x - 14, 250, 28, 150, 8);
    const f = ctx.createRadialGradient(x, 205, 4, x, 215, 46);
    f.addColorStop(0, '#fffbe6');
    f.addColorStop(0.5, '#ffc04d');
    f.addColorStop(1, '#ff7a1a');
    ctx.fillStyle = f;
    ctx.beginPath();
    ctx.ellipse(x, 212, 24, 40, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  candle(390);
  candle(510);
  return toWorld(sampleCanvas(canvas, target), canvas, box);
}

// ─────────────────────────── portrait + globe ───────────────────────────

/**
 * Sameera's portrait, precomputed by scripts/make_portrait.py (positions + LED
 * colours only). Picks the densest tier that fits the available drone count.
 */
export function portraitFormation(box, target) {
  const tiers = Object.keys(PORTRAIT)
    .map(Number)
    .sort((a, b) => a - b);
  const tier = PORTRAIT[tiers.filter((t) => PORTRAIT[t].count <= target).pop() ?? tiers[0]];
  const n = Math.min(tier.count, target);
  const d = tier.data;
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, d[i * 6]);
    maxX = Math.max(maxX, d[i * 6]);
  }
  const wNorm = (maxX - minX) / 1000;
  const scale = Math.min(box.h, box.w / wNorm); // world units per portrait-height
  const cx = (minX + maxX) / 2000;
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const kinds = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = d[i * 6] / 1000 - cx;
    const y = d[i * 6 + 1] / 1000;
    positions[i * 3] = box.x + x * scale;
    positions[i * 3 + 1] = box.y + (0.5 - y) * scale;
    positions[i * 3 + 2] = -x * x * 3 + (Math.random() - 0.5) * 0.2;
    colors[i * 3] = d[i * 6 + 2] / 255;
    colors[i * 3 + 1] = d[i * 6 + 3] / 255;
    colors[i * 3 + 2] = d[i * 6 + 4] / 255;
    kinds[i] = d[i * 6 + 5];
  }
  return { positions, colors, kinds, count: n, spacing: tier.spacing * scale };
}

/** A Fibonacci sphere: N evenly spread points, coloured in soft latitude bands. */
export function globeFormation(box, target) {
  const n = target;
  const R = Math.min(box.w, box.h) / 2;
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const bands = [
    [1.0, 0.85, 0.55],
    [1.0, 0.6, 0.8],
    [0.7, 0.6, 1.0],
    [0.55, 0.85, 1.0],
  ];
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = golden * i;
    positions[i * 3] = box.x + Math.cos(th) * r * R;
    positions[i * 3 + 1] = box.y + y * R;
    positions[i * 3 + 2] = Math.sin(th) * r * R;
    const t = ((y + 1) / 2) * (bands.length - 1);
    const a = bands[Math.floor(t)];
    const b = bands[Math.min(bands.length - 1, Math.floor(t) + 1)];
    const f = t - Math.floor(t);
    for (let c = 0; c < 3; c++) colors[i * 3 + c] = a[c] + (b[c] - a[c]) * f;
  }
  return {
    positions,
    colors,
    count: n,
    spacing: (R * Math.sqrt((4 * Math.PI) / n)) * 0.9,
    spin: { cx: box.x, cy: box.y, cz: 0, R },
  };
}
