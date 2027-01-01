/* ============================================================================
   js/game/levels.js — level maths + the world MAP (path, nodes, and the
   overgrown forest that hides everything you have not unlocked yet).
   ========================================================================== */

import { rng, roundRect, rgba, clamp, lerp } from '../core/util.js';
import { PAL, meadowStrip, nodeArt, canopyArt, iconArt } from '../gfx/sprites.js';

export const COLS = 8;
export const ROWS = 9;

/* ── chapters (one per ten levels) ────────────────────────────────────────
   Each chapter has its own mood palette and chapter card, inspired by the
   storybook stage-map and starlit star-path references from the OpenGame UI
   database (Pinfall Forecast, Dreamstar Quartet). */
export const ZONES = [
  { name: 'Dewdrop Dell',      blurb: 'Where every petal wakes with the sun.',  sky: '#e7f3ff', mid: '#f7fbef', ground: '#e4f2e0', canopy: '#3c6350' },
  { name: 'Blossom Brook',     blurb: 'Pink petals drift down the lazy stream.', sky: '#ffedf5', mid: '#fff7f3', ground: '#f0ebfa', canopy: '#48605f' },
  { name: 'Honey Hollow',      blurb: 'Golden afternoons hum with busy bees.', sky: '#fff5d8', mid: '#fffbea', ground: '#f2f4dc', canopy: '#4c6147' },
  { name: 'Mossy Glen',        blurb: 'Old stones sleep under velvet moss.',    sky: '#e4f4ea', mid: '#f2f9ee', ground: '#dcefe2', canopy: '#355c50' },
  { name: 'Firefly Glade',     blurb: 'A lilac dusk lit by drifting lanterns.', sky: '#ebe6ff', mid: '#f6efff', ground: '#e5e5fb', canopy: '#3f4f70' },
  { name: 'Starlit Grove',     blurb: 'The meadow touches the Milky Way.',       sky: '#dfe9ff', mid: '#eef0ff', ground: '#e8e4fa', canopy: '#354668' },
];

const LEVEL_NAMES = [
  'Morning Dew', 'Clover Path', 'Petal Pond', 'Bumblebee Bend', 'Buttercup Bank',
  'Willow Whisk', 'Daisy Drift', 'Sunbeam Steps', 'Mistdrop Mill', 'Meadow Gate',
  'Brookside Bloom', 'Cherry Crossing', 'Lily Lantern', 'Peachy Path', 'Tulip Trot',
  'Berry Bridge', 'Rosehip Row', 'Honeydew Hollow', 'Garden Swing', 'Petal Parade',
  'Honeycomb Hill', 'Beehive Bower', 'Clovercomb', 'Golden Grove', 'Nectar Nook',
  'Pollen Pointe', 'Honeysuckle Hill', 'Amber Arch', 'Sunflower Stroll', 'Comb Keep',
  'Fern Ferry', 'Mosslight Walk', 'Mushroom Mill', 'Spore Spring', 'Shade Stretch',
  'Toadstool Turn', 'Lichen Lane', 'Pebble Pass', 'Bramble Bend', 'Glen Gate',
  'Lantern Leaf', 'Glowberry Gully', 'Twilight Trail', 'Moonpetal Mill', 'Starlight Stream',
  'Glimmer Grove', 'Nightbloom Nook', 'Ember Blossom', 'Firefly Faire', 'Lullaby Lagoon',
  'Comet Clover', 'Moonvine Mews', 'Galaxy Garden', 'Silver Stem', 'Celestial Spring',
  'Aurora Arbor', 'Dreamdrop Dell', 'Wishwillow', 'Starfall Steps', 'Everbloom Summit',
];

export function levelName(n) {
  const i = Math.max(0, Math.min(LEVEL_NAMES.length - 1, (n | 0) - 1));
  return LEVEL_NAMES[i];
}

export function zoneFor(n) {
  const index = clamp(Math.floor((Math.max(1, n) - 1) / 10), 0, ZONES.length - 1);
  const z = ZONES[index];
  return { index, chapter: index + 1, start: index * 10 + 1, end: index * 10 + 10, ...z };
}

/* ── level definitions ──────────────────────────────────────────────────── */
/** Mossy-stone patterns, indexed by (level % 4). Empty for early levels. */
const BLOCK_PATTERNS = [
  [],
  [[3, 1], [3, 6], [5, 1], [5, 6]],
  [[2, 2], [2, 5], [6, 2], [6, 5], [4, 3], [4, 4]],
  [[4, 0], [4, 1], [4, 6], [4, 7], [1, 3], [1, 4]],
];

export function levelDef(n) {
  const moves = Math.max(15, 26 - Math.floor((n - 1) / 3));
  const types = n < 4 ? 5 : 6;
  const hasBlocks = n >= 6 && n % 2 === 0;
  const hp = n >= 14 ? 2 : 1;
  const blocks = hasBlocks ? BLOCK_PATTERNS[n % BLOCK_PATTERNS.length] : [];

  /* ── target ─────────────────────────────────────────────────────────────
     Fitted from test/tune.mjs, which plays whole levels with random legal
     moves and reports the score a mindless player reaches:

       F ≈ moves × perMove(n) × (tileValue(n) / 60)

     The target asks for `frac` of F, so the bar climbs with the level while
     random play clears roughly half the time and a human comfortably more. */
  const perMove = n < 4 ? 565 : Math.max(350, 430 - 4 * (n - 4));
  const frac = Math.min(0.9, 0.78 + 0.0015 * n);            // calibrated vs test/tune.mjs
  const expected = moves * perMove * (tileValue(n) / 60);
  const raw = Math.max(600, Math.round((expected * frac) / 10) * 10);
  // never ask for less than the level before it — the bar must never drop
  const target = n > 1 ? Math.max(raw, levelDef(n - 1).target) : raw;

  const NOTES = {
    1: 'Swap two neighbours to match 3 petals and fill the score bar.',
    2: 'Match 4 in a row or column to grow a line-clear bloom.',
    3: 'Match 5 in a line for a Rainbow Bloom — swap it with any petal!',
    4: 'Match an L or T shape to grow a Burst Bloom that pops a 3×3 patch.',
    5: 'Cascades multiply your score — set up a chain reaction!',
  };

  return {
    n,
    name: levelName(n),
    zone: zoneFor(n),
    target,
    moves,
    types,
    blocks: blocks.map(([r, c]) => ({ r, c, hp })),
    star2: Math.round(target * 1.15),
    star3: Math.round(target * 1.42),
    reward: 40 + n * 10,
    note: NOTES[n] || (blocks.length
      ? 'Break the mossy stones by matching petals next to them.'
      : 'Chain cascades for bonus points — every star pays out.'),
  };
}

/** Points per cleared petal — creeps up with level so scores (and targets)
 *  keep growing even though later boards are harder to chain. */
export function tileValue(n) { return 60 + 4 * Math.min(Math.max(1, n) - 1, 45); }

export function starsForScore(score, def) {
  if (score >= def.star3) return 3;
  if (score >= def.star2) return 2;
  if (score >= def.target) return 1;
  return 0;
}

/* ── map geometry ───────────────────────────────────────────────────────── */
export const NODE_GAP = 176;
export const MAP_TOP = 210;

/** Node centre in map-space for level index `i` (0-based). */
export function nodePos(i, w) {
  const amp = Math.min(140, w * 0.30);
  return {
    x: w / 2 + Math.sin(i * 0.86) * amp,
    y: MAP_TOP + i * NODE_GAP,
  };
}
export function mapHeight(count, w) { return MAP_TOP + (count - 1) * NODE_GAP + 260; }

/* ── map drawing ────────────────────────────────────────────────────────── */
let meadow = null;
const MEADOW_H = 1024;              // logical (CSS px) height of one strip

/**
 * @param ctx    canvas 2d context
 * @param {number} w,h     viewport size
 * @param {number} scroll  map-space y offset of the viewport top
 * @param {number} progress highest unlocked level (1-based)
 * @param {number} total   total levels
 * @param {number} time    seconds, for the current-node pulse
 */
/** Blend two #rrggbb colours. */
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(lerp((pa >> 16) & 255, (pb >> 16) & 255, t));
  const g = Math.round(lerp((pa >> 8) & 255, (pb >> 8) & 255, t));
  const bl = Math.round(lerp(pa & 255, pb & 255, t));
  return `rgb(${r},${g},${bl})`;
}

/** Which chapter palette sits around the middle of the viewport, with a soft
 *  blend into the next chapter as the player scrolls. */
function zonePalette(scroll, h) {
  const nodeIndex = Math.max(0, (scroll + h * 0.45 - MAP_TOP) / NODE_GAP);
  const zf = nodeIndex / 10;
  const zi = clamp(Math.floor(zf), 0, ZONES.length - 1);
  const zj = Math.min(ZONES.length - 1, zi + 1);
  const t = clamp(zf - zi, 0, 1);
  const a = ZONES[zi], b = ZONES[zj];
  return {
    sky: mixHex(a.sky, b.sky, t),
    mid: mixHex(a.mid, b.mid, t),
    ground: mixHex(a.ground, b.ground, t),
  };
}

export function drawMap(ctx, w, h, scroll, progress, total, time) {
  if (!meadow || meadow.__w !== Math.round(w)) {
    meadow = meadowStrip(Math.round(w), MEADOW_H, 7);
    meadow.__w = Math.round(w);
  }

  // ── background: chapter-tinted sky→meadow wash ─────────────────────────
  const pal = zonePalette(scroll, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, pal.sky);
  bg.addColorStop(0.42, pal.mid);
  bg.addColorStop(1, pal.ground);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // warm sun bloom in the upper-right corner
  const sun = ctx.createRadialGradient(w * 0.86, h * 0.12, 8, w * 0.86, h * 0.12, Math.max(w, h) * 0.55);
  sun.addColorStop(0, 'rgba(255,247,214,.72)');
  sun.addColorStop(0.45, 'rgba(255,244,214,.22)');
  sun.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);

  // ── seamless meadow decorations with gentle parallax ───────────────────
  const off = ((scroll * 0.72) % MEADOW_H + MEADOW_H) % MEADOW_H;
  for (let y = -MEADOW_H + off; y < h + MEADOW_H; y += MEADOW_H) {
    ctx.drawImage(meadow, 0, y, w, MEADOW_H);
  }

  ctx.save();
  ctx.translate(0, -scroll);

  const first = Math.max(0, Math.floor((scroll - MAP_TOP) / NODE_GAP) - 2);
  const last = Math.min(total - 1, Math.ceil((scroll + h - MAP_TOP) / NODE_GAP) + 2);

  // ── path ───────────────────────────────────────────────────────────────
  const cutIndex = progress - 1;                 // last unlocked node
  const cut = nodePos(Math.min(cutIndex, total - 1), w);
  drawPath(ctx, w, first, Math.min(last, cutIndex + 1), scroll, h);

  // ── nodes ──────────────────────────────────────────────────────────────
  for (let i = first; i <= last; i++) {
    const p = nodePos(i, w);
    const n = i + 1;
    const unlocked = n <= progress;
    const state = n === progress ? 'current' : unlocked ? 'open' : 'locked';
    const size = state === 'current' ? 92 : 78;

    if (state === 'locked') continue;           // drawn under the forest

    // gentle hovering / floating animation (current node floats slightly higher)
    const hover = Math.sin(time * (state === 'current' ? 2.6 : 1.7) + i * 0.85) * (state === 'current' ? 5 : 3);
    const ny = p.y + hover;

    // soft grounded shadow that subtly shrinks as the node hovers higher
    const shadowScale = 1 - hover * 0.015;
    ctx.save();
    ctx.fillStyle = 'rgba(58,82,68,.18)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + size * 0.44, size * 0.36 * shadowScale, size * 0.11 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (state === 'current') {
      // expanding golden-white beacon ripple ring
      const ripple = (time * 0.75) % 1;
      ctx.save();
      ctx.strokeStyle = rgba('#f7c873', (1 - ripple) * 0.75);
      ctx.lineWidth = 4 * (1 - ripple * 0.5);
      ctx.beginPath();
      ctx.arc(p.x, ny, size * (0.48 + ripple * 0.45), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const pulse = 1 + Math.sin(time * 3) * 0.05;
      ctx.save();
      ctx.translate(p.x, ny); ctx.scale(pulse, pulse); ctx.translate(-p.x, -ny);
      ctx.globalAlpha = .42 + Math.sin(time * 3) * .12;
      ctx.fillStyle = '#fff8e1';
      ctx.beginPath(); ctx.arc(p.x, ny, size * .68, 0, 7); ctx.fill();
      ctx.restore();
    }
    // disc + level number + stars + level name pill baked into one sprite
    // (text rendering is expensive and would otherwise run every frame)
    const spr = nodeSprite(n, state, size, Math.min(3, starLookup(n)));
    ctx.drawImage(spr, p.x - spr.width / 2, ny - size / 2);

    // bouncing guide arrow over the current node — "play the next level here"
    if (state === 'current') {
      const ay = ny - size * 0.74 + Math.sin(time * 3.4) * 6;
      ctx.save();
      ctx.translate(p.x, ay);
      ctx.fillStyle = '#f7c873';
      ctx.strokeStyle = 'rgba(60,80,70,.6)'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 14); ctx.lineTo(-15, -8); ctx.lineTo(-6, -8);
      ctx.lineTo(-6, -18); ctx.lineTo(6, -18); ctx.lineTo(6, -8); ctx.lineTo(15, -8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  // ── drifting sunlit petals across the open meadow ──────────────────────
  const petalColors = ['#ffd3e2', '#fff3d6', '#e9f7ec', '#ffffff'];
  for (let i = 0; i < 12; i++) {
    const px = ((w * 0.1 + i * 97 + Math.sin(time * 0.55 + i * 1.4) * 36) % (w + 40)) - 20;
    const py = scroll + ((i * 151 + time * (16 + (i % 4) * 5)) % (h + 60)) - 30;
    if (py > cut.y + 40) continue;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(time * (0.7 + (i % 3) * 0.35) + i);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = petalColors[i % petalColors.length];
    ctx.beginPath(); ctx.ellipse(0, 0, 5.5, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ── the overgrown forest hiding future levels ──────────────────────────
  drawForest(ctx, w, h, scroll, progress, total, first, last, time);

  ctx.restore();

  // ── soft vignette so UI chrome reads on top ────────────────────────────
  if (vignetteH !== h) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(253,247,239,.85)');
    g.addColorStop(.14, 'rgba(253,247,239,0)');
    vignette = g; vignetteH = h;
  }
  ctx.fillStyle = vignette; ctx.fillRect(0, 0, w, h);
}

let vignette = null, vignetteH = -1;

const nodeCache = new Map();
/** Node disc + level number + stars + name pill, baked once per
 *  (level, state, size, stars). */
function nodeSprite(n, state, size, earned) {
  const key = `${n}|${state}|${size}|${earned}`;
  let cv = nodeCache.get(key);
  if (cv) return cv;

  const NW = 148;
  cv = document.createElement('canvas');
  cv.width = NW;
  cv.height = Math.ceil(size + 48);             // stars + name pill hang below
  const g = cv.getContext('2d');
  const ox = (NW - size) / 2;

  g.drawImage(nodeArt(size, state), ox, 0, size, size);

  g.fillStyle = state === 'current' ? '#ffffff' : PAL.ink;
  g.font = `900 ${Math.round(size * .38)}px ui-rounded, system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), NW / 2, size * .53);

  // three little stars tucked under the disc
  for (let s = 0; s < 3; s++) {
    g.globalAlpha = s < earned ? 1 : .32;
    g.drawImage(iconArt('star', 18), NW / 2 + (s - 1) * 17 - 8, size * 1.04, 16, 16);
  }
  g.globalAlpha = 1;

  // compact name pill so the map reads like a storybook trail
  const name = levelName(n);
  g.font = `800 10.5px ui-rounded, system-ui, sans-serif`;
  const tw = Math.min(132, g.measureText(name).width + 18);
  const pillY = size * 1.04 + 15;
  g.fillStyle = state === 'current' ? 'rgba(255,255,255,.96)' : 'rgba(255,255,255,.82)';
  roundRect(g, NW / 2 - tw / 2, pillY, tw, 18, 9);
  g.fill();
  g.strokeStyle = state === 'current' ? 'rgba(95,155,115,.65)' : 'rgba(95,155,115,.28)';
  g.lineWidth = 1.2;
  g.stroke();
  g.fillStyle = state === 'current' ? PAL.forestDark : PAL.ink;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name, NW / 2, pillY + 9.5, tw - 10);

  nodeCache.set(key, cv);
  return cv;
}

let starLookup = () => 0;
/** Injected by main.js so the map can show the stars you actually earned. */
export function setMapStars(fn) { starLookup = fn || (() => 0); }

function drawPath(ctx, w, from, to, scroll, h) {
  if (to <= from) return;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const pts = [];
  for (let i = Math.max(0, from); i <= to; i++) pts.push(nodePos(i, w));
  if (pts.length < 2) return;

  // soft ribbon shadow
  ctx.save();
  ctx.translate(0, 4);
  ctx.strokeStyle = 'rgba(95,120,104,.16)';
  ctx.lineWidth = 38;
  strokePolyline(ctx, pts);
  ctx.restore();
  // warm storybook ribbon
  ctx.strokeStyle = rgba('#e8cfa9', .98);
  ctx.lineWidth = 36;
  strokePolyline(ctx, pts);
  ctx.strokeStyle = rgba('#fbf0da', 1);
  ctx.lineWidth = 27;
  strokePolyline(ctx, pts);
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = 7;
  ctx.save();
  ctx.translate(-2, -3);
  strokePolyline(ctx, pts);
  ctx.restore();
  // dashed centre trail
  ctx.strokeStyle = 'rgba(255,255,255,.9)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.setLineDash([2, 18]);
  strokePolyline(ctx, pts);
  ctx.setLineDash([]);
}

function strokePolyline(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const xc = (pts[i].x + pts[i + 1].x) / 2;
    const yc = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
  }
  const n = pts.length;
  ctx.quadraticCurveTo(pts[n - 1].x, pts[n - 1].y, pts[n - 1].x, pts[n - 1].y);
  ctx.stroke();
}

/* The canopy mass never changes between frames, so it is painted ONCE into a
   seamless strip and blitted — instead of re-running ~470 vector shapes with
   a clip on every single frame (this was the map's whole frame budget). */
// ══ MULTI-LAYER FOREST SYSTEM ═══════════════════════════════════════════
// Each layer scrolls at different speed for parallax depth
let forestStrips = { back: null, mid: null, fore: null };
const FOREST_H = 1024;
const FOREST_LAYERS = ['back', 'mid', 'fore'];

function buildForestStrips(w) {
  const strips = { back: null, mid: null, fore: null };
  const seeds = { back: 1337, mid: 2468, fore: 3579 };
  const densities = { back: 0.6, mid: 1.0, fore: 0.8 };
  const scales = { back: 0.7, mid: 1.0, fore: 1.3 };
  const alphas = { back: 0.45, mid: 0.66, fore: 0.84 };

  for (const layer of FOREST_LAYERS) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w));
    cv.height = FOREST_H;
    const g = cv.getContext('2d');
    const r = rng(seeds[layer]);
    const greens = ['#355f50', '#3f6f5c', '#4b7d68', '#598c76', '#437461'];
    const density = densities[layer];
    const scale = scales[layer];

    // Base forest mass — deep jade rather than flat black-green so the
    // pastel palette carries into the overgrown chapters.
    g.fillStyle = '#33594c';
    g.fillRect(0, 0, cv.width, FOREST_H);

    const wrap = (x, y, rr, fn) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const px = x + dx * cv.width, py = y + dy * FOREST_H;
        if (px + rr < 0 || px - rr > cv.width || py + rr < 0 || py - rr > FOREST_H) continue;
        fn(px, py);
      }
    };

    // Canopy blobs (more in mid/fore)
    const blobCount = Math.round(260 * density);
    for (let i = 0; i < blobCount; i++) {
      const x = r() * cv.width, y = r() * FOREST_H, rr = (34 + r() * 62) * scale;
      const col = greens[(r() * greens.length) | 0];
      wrap(x, y, rr, (px, py) => {
        g.globalAlpha = alphas[layer] * (0.7 + r() * 0.3);
        g.fillStyle = col;
        g.beginPath(); g.arc(px, py, rr, 0, 7); g.fill();
      });
    }

    // Leaf highlights (more in fore)
    g.strokeStyle = 'rgba(196,231,205,.35)'; g.lineWidth = 3 * scale;
    const leafCount = Math.round(160 * density * 1.2);
    for (let i = 0; i < leafCount; i++) {
      const x = r() * cv.width, y = r() * FOREST_H, rot = r() * 6.28;
      wrap(x, y, 22 * scale, (px, py) => {
        g.globalAlpha = alphas[layer] * 0.6;
        g.save(); g.translate(px, py); g.rotate(rot);
        g.beginPath(); g.ellipse(0, 0, 16 * scale, 7 * scale, 0, 0, 7); g.stroke();
        g.restore();
      });
    }

    // Berries / glowing blossom buds for colour pops
    const berryCount = Math.round(58 * density);
    for (let i = 0; i < berryCount; i++) {
      const x = r() * cv.width, y = r() * FOREST_H, rr = (3 + r() * 4.5) * scale;
      const col = ['#f7b3c6', '#ffd98a', '#c9e6ff', '#f0eaff', '#ffffff'][(r() * 5) | 0];
      wrap(x, y, rr * 2.5, (px, py) => {
        g.globalAlpha = alphas[layer] * 0.35;
        g.fillStyle = col;
        g.beginPath(); g.arc(px, py, rr * 2.3, 0, 7); g.fill();
        g.globalAlpha = alphas[layer];
        g.beginPath(); g.arc(px, py, rr, 0, 7); g.fill();
      });
    }

    // soft moonlit mist bands inside the canopy
    for (let i = 0; i < 9; i++) {
      const x = r() * cv.width, y = r() * FOREST_H, rx = 90 + r() * 110, ry = 34 + r() * 44;
      const mg = g.createRadialGradient(x, y, 4, x, y, rx);
      mg.addColorStop(0, `rgba(214,240,224,${0.10 * (layer === 'back' ? 1.4 : 1)})`);
      mg.addColorStop(1, 'rgba(214,240,224,0)');
      g.fillStyle = mg;
      g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill();
    }

    g.globalAlpha = 1;
    cv.__w = cv.width;
    strips[layer] = cv;
  }
  return strips;
}

/** Multi-layer forest with Candy Crush-style cloud progression.
 *  Three parallax layers (back/mid/fore) + per-node animated clouds.
 *  Clicking a locked cloud shows which level clears it. */
function drawForest(ctx, w, h, scroll, progress, total, first, last, time) {
  const frontier = nodePos(Math.min(progress - 1, total - 1), w);
  const topY = frontier.y + 52;
  if (topY > scroll + h) return;

  const massTop = Math.max(topY, scroll - 400);
  const massBottom = scroll + h + 400;
  if (massBottom <= massTop) return;

  // Build all three layers if needed
  if (!forestStrips.back || forestStrips.back.__w !== Math.round(w)) {
    forestStrips = buildForestStrips(w);
  }

  // Parallax factors: back scrolls slowest (0.3), mid at 0.55, fore at 0.85
  const parallax = { back: 0.3, mid: 0.55, fore: 0.85 };

  ctx.save();

  // Clip to forest mass area
  ctx.beginPath();
  ctx.rect(0, massTop, w, massBottom - massTop);
  ctx.clip();

  // Draw each layer with its own parallax. We are inside the -scroll
  // translated context, so a layer that should appear at
  // (layerY - scroll*factor) on screen must be drawn at
  // MapY = layerY + scroll*(1-factor): factor<1 layers lag behind the map.
  for (const layer of FOREST_LAYERS) {
    const strip = forestStrips[layer];
    const SH = strip.height;
    const shift = scroll * (1 - parallax[layer]);
    const startLayer = massTop - shift;
    const baseY = Math.floor(startLayer / SH) * SH;
    for (let ly = baseY; ly < massBottom - shift + SH; ly += SH) {
      ctx.drawImage(strip, 0, ly + shift, w, SH);
    }
  }

  // soft mist glow rising off the canopy edge
  const mist = ctx.createLinearGradient(0, massTop - 30, 0, massTop + 150);
  mist.addColorStop(0, 'rgba(214,242,222,0)');
  mist.addColorStop(0.35, 'rgba(214,242,222,.34)');
  mist.addColorStop(1, 'rgba(214,242,222,0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, massTop - 30, w, 190);

  // Animated ragged top edge (moves with time for organic feel)
  const edge = ctx.createLinearGradient(0, massTop, 0, massTop + 110);
  edge.addColorStop(0, '#3d6a5a');
  edge.addColorStop(1, '#33594c');
  ctx.fillStyle = edge;
  ctx.beginPath();
  ctx.moveTo(0, massTop + 72);
  for (let x = 0; x <= w; x += 26) {
    const wave = Math.sin(x * .05 + time * 0.8) * 22 +
                 Math.cos(x * .017 - time * 0.5) * 16;
    ctx.lineTo(x, massTop + wave);
  }
  ctx.lineTo(w, massTop + 72); ctx.closePath(); ctx.fill();

  // a few oversized foreground leaves poking out of the top edge
  ctx.fillStyle = 'rgba(98,150,124,.85)';
  for (let i = 0; i < 5; i++) {
    const lx = w * (0.08 + i * 0.22) + Math.sin(i * 3.1) * 18;
    const ly = massTop + 16 + Math.sin(time * 1.2 + i) * 5;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(-0.55 + i * 0.28 + Math.sin(time * 0.9 + i * 1.3) * 0.08);
    ctx.beginPath(); ctx.ellipse(0, 0, 20, 9, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  // fireflies drifting over the canopy (fixed slots, sin-driven wander)
  for (let i = 0; i < 14; i++) {
    const fx = w * (0.5 + 0.46 * Math.sin(i * 12.9898)) + Math.sin(time * 0.7 + i * 1.7) * 18;
    const fy = topY + 70 + ((i * 197) % 850) + Math.cos(time * 0.9 + i * 2.3) * 14;
    if (fy < scroll - 30 || fy > scroll + h + 30) continue;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(time * 1.6 + i * 2.1));
    ctx.globalAlpha = tw * 0.85;
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath(); ctx.arc(fx, fy, 3, 0, 7); ctx.fill();
    ctx.globalAlpha = tw * 0.25;
    ctx.beginPath(); ctx.arc(fx, fy, 8, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // ══ ANIMATED VINE BARRIER OVER LOCKED PATH & NODES ════════════════════
  // Swaying procedural vines physically stretch across the frontier and wrap
  // each locked node instead of a static blob image.
  if (progress < total) {
    const nextPos = nodePos(progress, w);
    const vx0 = frontier.x, vy0 = frontier.y + 18;
    const vx1 = nextPos.x, vy1 = nextPos.y - 18;
    drawVineStrand(ctx, vx0, vy0, vx1, vy1, time, 0, 1.0);
    drawVineStrand(ctx, 0, vy0 + 48, w, vy0 + 54, time, 1.7, 0.9);
  }

  for (let i = first; i <= last; i++) {
    const n = i + 1;
    if (n <= progress) continue;
    const p = nodePos(i, w);
    const isNext = n === progress + 1;
    const vineFloat = Math.sin(time * 1.1 + i * 1.1) * 4;

    ctx.save();
    ctx.translate(p.x, p.y + vineFloat);

    // soft mossy shadow pad behind the vine wreath
    ctx.fillStyle = 'rgba(42,68,52,.42)';
    ctx.beginPath(); ctx.arc(0, 4, isNext ? 54 : 46, 0, Math.PI * 2); ctx.fill();

    // woven animated vine wreath wrapping the locked node
    const strands = isNext ? 3 : 2;
    const radius = isNext ? 48 : 42;
    for (let s = 0; s < strands; s++) {
      const sway = Math.sin(time * 1.8 + i * 0.9 + s * 2.1) * 0.08;
      ctx.save();
      ctx.rotate(sway + s * 0.85);
      ctx.strokeStyle = s % 2 === 0 ? '#4e7c5f' : '#639a74';
      ctx.lineWidth = s === 0 ? 9 : 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let a = 0; a <= Math.PI * 2 + 0.2; a += 0.32) {
        const wobble = Math.sin(a * 3 + time * 2.1 + s) * 5;
        const rr = radius + wobble;
        const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
        if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // swaying leaves & tiny buds along the wreath
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + time * 0.12 * (s % 2 ? -1 : 1);
        const lx = Math.cos(a) * radius, ly = Math.sin(a) * radius;
        const leafSway = Math.sin(time * 2.6 + k + i) * 0.22;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(a + 0.6 + leafSway);
        ctx.fillStyle = (k + s) % 2 === 0 ? '#8fc79a' : '#5f9b73';
        ctx.beginPath(); ctx.ellipse(0, -8, 9, 4.5, 0, 0, Math.PI * 2); ctx.fill();
        if (k % 3 === 0 && isNext) {
          ctx.fillStyle = k === 0 ? '#f2a3b8' : '#ffe08a';
          ctx.beginPath(); ctx.arc(4, 2, 4, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    // crisp center lock badge
    const lockPulse = 1 + Math.sin(time * 2.4 + i) * 0.08;
    ctx.scale(lockPulse, lockPulse);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.beginPath(); ctx.arc(0, 0, isNext ? 22 : 18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(78,124,95,.65)'; ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.drawImage(iconArt('lock', 26), -13, -13, 26, 26);
    ctx.restore();

    // pill label for the next unlockable level
    if (isNext) {
      const labelY = p.y + 72 + vineFloat;
      const text = `Level ${n} clears the vines`;
      ctx.save();
      ctx.font = `800 13px ui-rounded, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width;
      const pw = tw + 22, ph = 26;
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      roundRect(ctx, p.x - pw / 2, labelY - ph / 2, pw, ph, 13);
      ctx.fill();
      ctx.strokeStyle = 'rgba(78,124,95,.45)'; ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = PAL.forestDark;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, p.x, labelY + 0.5);
      ctx.restore();
    }
  }
}

/** Draws a single living, swaying vine with leaves along the path between two points. */
function drawVineStrand(ctx, x0, y0, x1, y1, time, phase, scale = 1) {
  const segs = 12;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // vine shadow
  ctx.strokeStyle = 'rgba(34,56,43,.32)';
  ctx.lineWidth = 11 * scale;
  ctx.beginPath();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = lerp(x0, x1, t) + Math.sin(t * 5 + time * 1.4 + phase) * 8;
    const y = lerp(y0, y1, t) + Math.cos(t * 4 + time * 1.2 + phase) * 10 + 4;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // main stem
  ctx.strokeStyle = '#4e7c5f';
  ctx.lineWidth = 8 * scale;
  ctx.stroke();

  // lighter highlight tendril
  ctx.strokeStyle = '#8fc79a';
  ctx.lineWidth = 3 * scale;
  ctx.stroke();

  // swaying leaves attached along the vine
  for (let i = 1; i < segs; i += 2) {
    const t = i / segs;
    const x = lerp(x0, x1, t) + Math.sin(t * 5 + time * 1.4 + phase) * 8;
    const y = lerp(y0, y1, t) + Math.cos(t * 4 + time * 1.2 + phase) * 10;
    const sway = Math.sin(time * 2.2 + i + phase) * 0.25;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((i % 4 === 1 ? -0.9 : 0.9) + sway);
    ctx.fillStyle = i % 4 === 1 ? '#79ab86' : '#8fc79a';
    ctx.beginPath(); ctx.ellipse(0, -10 * scale, 10 * scale, 5 * scale, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// Cloud interaction state (set by main.js on tap)
let cloudTapTarget = null;
let cloudTapTime = 0;
export function getCloudTapTarget() { return cloudTapTarget; }
export function clearCloudTapTarget() { cloudTapTarget = null; }
export function setCloudTapTarget(n, time) { cloudTapTarget = n; cloudTapTime = time; }

// ══ UNLOCK CELEBRATION PARTICLES ════════════════════════════════════════
let unlockParticles = [];
let unlockCelebration = { active: false, level: 0, time: 0, centerX: 0, centerY: 0 };

/** Trigger a Candy Crush-style unlock celebration at the given map position. */
export function triggerUnlockCelebration(level, x, y) {
  unlockCelebration = { active: true, level, time: 0, centerX: x, centerY: y };
  unlockParticles = [];
  // Burst of petals/leaves
  for (let i = 0; i < 30; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 120;
    unlockParticles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 100,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 10,
      size: 6 + Math.random() * 10,
      life: 1.5 + Math.random() * 1.0,
      t: 0,
      color: [PAL.sun, PAL.leaf, PAL.berry, '#fff', '#9cc9f0'][(Math.random() * 5) | 0],
      round: Math.random() < 0.5
    });
  }
  // Golden sparkles
  for (let i = 0; i < 20; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 80;
    unlockParticles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 50,
      rot: 0, vr: 0,
      size: 3 + Math.random() * 5,
      life: 1.0 + Math.random() * 0.8,
      t: 0,
      color: '#f7c873',
      round: true,
      sparkle: true
    });
  }
}

/** Update and draw unlock celebration particles. */
export function updateUnlockCelebration(dt, time) {
  if (!unlockCelebration.active) return;
  unlockCelebration.time += dt;
  if (unlockCelebration.time > 2.5) {
    unlockCelebration.active = false;
    unlockParticles = [];
    return;
  }
  for (const p of unlockParticles) {
    p.t += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 150 * dt;  // gravity
    p.vx *= 0.98;
    p.rot += p.vr * dt;
  }
  unlockParticles = unlockParticles.filter(p => p.t < p.life);
}

export function drawUnlockCelebration(ctx, scroll) {
  if (!unlockCelebration.active) return;
  const elapsed = unlockCelebration.time;
  const alpha = Math.max(0, 1 - elapsed / 2.5);

  // Draw particles
  for (const p of unlockParticles) {
    const a = alpha * (1 - p.t / p.life);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(p.x, p.y - scroll);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.round || p.sparkle) {
      if (p.sparkle) {
        // 4-point star sparkle
        const s = p.size;
        ctx.beginPath();
        ctx.moveTo(0, -s); ctx.lineTo(s * 0.3, -s * 0.3);
        ctx.lineTo(s, 0); ctx.lineTo(s * 0.3, s * 0.3);
        ctx.lineTo(0, s); ctx.lineTo(-s * 0.3, s * 0.3);
        ctx.lineTo(-s, 0); ctx.lineTo(-s * 0.3, -s * 0.3);
        ctx.closePath(); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size / 2);
    }
    ctx.restore();
  }

  // "LEVEL UNLOCKED!" text with pop animation
  const popScale = 1 + Math.max(0, 0.5 - elapsed) * 2;
  const textAlpha = Math.min(1, elapsed * 3) * alpha;
  ctx.save();
  ctx.globalAlpha = textAlpha;
  ctx.translate(unlockCelebration.centerX, unlockCelebration.centerY - scroll - 40);
  ctx.scale(popScale, popScale);
  ctx.font = `900 28px ui-rounded, system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(60,80,70,.9)';
  ctx.strokeText('Level Unlocked!', 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillText('Level Unlocked!', 0, 0);
  ctx.restore();
}

/** Draw a highlighted cloud for the tapped locked node (extra emphasis). */
export function drawHighlightedCloud(ctx, w, h, scroll, progress, total, time) {
  const target = getCloudTapTarget();
  if (!target) return;
  // cloudTapTime is a performance.now() timestamp (set in main.js on tap);
  // `time` here is accumulated loop-seconds, a different clock — don't mix.
  const elapsed = (performance.now() - cloudTapTime) / 1000;
  if (elapsed > 2.5) { clearCloudTapTarget(); return; } // auto-clear after 2.5s

  const i = target - 1;
  const p = nodePos(i, w);
  if (p.y < scroll - 100 || p.y > scroll + h + 100) return; // off screen

  const pulse = 1 + Math.sin(time * 6) * 0.25;
  const glowAlpha = Math.max(0, 1 - elapsed / 2.5) * 0.6;

  ctx.save();
  // after drawMap's restore() we are in screen space: map y minus scroll
  ctx.translate(p.x, p.y - scroll);
  ctx.scale(pulse, pulse);

  // Outer glow ring
  ctx.globalAlpha = glowAlpha;
  ctx.strokeStyle = '#f7c873';
  ctx.lineWidth = 8;
  ctx.beginPath(); ctx.arc(0, 0, 100, 0, 7); ctx.stroke();

  // Inner pulse ring
  ctx.globalAlpha = glowAlpha * 0.8;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, 80, 0, 7); ctx.stroke();

  // Lock icon with extra emphasis
  ctx.globalAlpha = 1;
  ctx.drawImage(iconArt('lock', 42), -21, -21, 42, 42);

  ctx.restore();
}

