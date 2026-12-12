/* ============================================================================
   js/game/levels.js — level maths + the world MAP (path, nodes, and the
   overgrown forest that hides everything you have not unlocked yet).
   ========================================================================== */

import { rng, roundRect, rgba, clamp } from '../core/util.js';
import { PAL, meadowStrip, nodeArt, canopyArt, iconArt } from '../gfx/sprites.js';

export const COLS = 8;
export const ROWS = 9;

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

  return {
    n,
    target,
    moves,
    types,
    blocks: blocks.map(([r, c]) => ({ r, c, hp })),
    star2: Math.round(target * 1.15),
    star3: Math.round(target * 1.42),
    reward: 40 + n * 10,
    note: n === 1
      ? 'Match 3 or more petals to reach the target.'
      : blocks.length
        ? 'Break the mossy stones by matching next to them.'
        : 'Chain cascades for bonus points — every star pays out.',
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
export function drawMap(ctx, w, h, scroll, progress, total, time) {
  if (!meadow || meadow.__w !== Math.round(w)) {
    meadow = meadowStrip(Math.round(w), MEADOW_H, 7);
    meadow.__w = Math.round(w);
  }

  // ── background: tiled meadow with gentle parallax ──────────────────────
  const off = ((scroll * 0.55) % MEADOW_H + MEADOW_H) % MEADOW_H;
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

    const art = nodeArt(size, state);
    if (state === 'current') {
      const pulse = 1 + Math.sin(time * 3) * 0.05;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.scale(pulse, pulse); ctx.translate(-p.x, -p.y);
      ctx.globalAlpha = .35 + Math.sin(time * 3) * .12;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(p.x, p.y, size * .72, 0, 7); ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(art, p.x - size / 2, p.y - size / 2, size, size);

    // level number
    ctx.fillStyle = state === 'current' ? '#ffffff' : PAL.ink;
    ctx.font = `900 ${Math.round(size * .38)}px ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), p.x, p.y + size * .03);

    // stars earned under the node
    const earned = Math.min(3, starLookup(n));
    for (let s = 0; s < 3; s++) {
      const sx = p.x + (s - 1) * 17, sy = p.y + size * .62;
      ctx.globalAlpha = s < earned ? 1 : .35;
      ctx.drawImage(iconArt('star', 18), sx - 8, sy - 8, 16, 16);
    }
    ctx.globalAlpha = 1;
  }

  // ── the overgrown forest hiding future levels ──────────────────────────
  drawForest(ctx, w, h, scroll, progress, total, first, last, time);

  ctx.restore();

  // ── soft vignette so UI chrome reads on top ────────────────────────────
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(253,247,239,.85)');
  g.addColorStop(.14, 'rgba(253,247,239,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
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

  ctx.strokeStyle = rgba(PAL.pathEdge, .95);
  ctx.lineWidth = 34;
  strokePolyline(ctx, pts);
  ctx.strokeStyle = rgba(PAL.path, 1);
  ctx.lineWidth = 24;
  strokePolyline(ctx, pts);
  // dashed centre line
  ctx.strokeStyle = 'rgba(255,255,255,.7)';
  ctx.lineWidth = 4;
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

/** Dense, overgrown forest: a solid mass below the frontier + canopy on top
 *  of every locked node. Clicking it tells you which level clears the way. */
function drawForest(ctx, w, h, scroll, progress, total, first, last, time) {
  const frontier = nodePos(Math.min(progress - 1, total - 1), w);
  const topY = frontier.y + 52;
  if (topY > scroll + h) return;

  const massTop = Math.max(topY, scroll - 400);
  const massBottom = scroll + h + 400;
  if (massBottom <= massTop) return;

  const r = rng(1337);
  const greens = [PAL.forestDark, PAL.forestDeep, '#456b55', '#33513f'];

  // solid canopy mass
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, massTop, w, massBottom - massTop);
  ctx.clip();

  ctx.fillStyle = PAL.forestDark;
  ctx.fillRect(0, massTop, w, massBottom - massTop);

  for (let i = 0; i < 260; i++) {
    const x = r() * (w + 80) - 40;
    const y = massTop + r() * (massBottom - massTop);
    const rr = 34 + r() * 62;
    ctx.fillStyle = greens[(r() * greens.length) | 0];
    ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
  }
  // leafy highlights
  ctx.strokeStyle = 'rgba(196,231,205,.35)'; ctx.lineWidth = 3;
  for (let i = 0; i < 160; i++) {
    const x = r() * w, y = massTop + r() * (massBottom - massTop);
    ctx.save(); ctx.translate(x, y); ctx.rotate(r() * 6.28);
    ctx.beginPath(); ctx.ellipse(0, 0, 16, 7, 0, 0, 7); ctx.stroke();
    ctx.restore();
  }
  // berries for colour
  for (let i = 0; i < 46; i++) {
    const x = r() * w, y = massTop + r() * (massBottom - massTop);
    ctx.fillStyle = ['#f2a3b8', '#f7c873', '#c9e6ff'][(r() * 3) | 0];
    ctx.beginPath(); ctx.arc(x, y, 3 + r() * 4, 0, 7); ctx.fill();
  }

  // ragged top edge (so the forest line looks grown, not cropped)
  ctx.fillStyle = PAL.forestDark;
  ctx.beginPath();
  ctx.moveTo(0, massTop + 60);
  for (let x = 0; x <= w; x += 26) {
    ctx.lineTo(x, massTop + Math.sin(x * .05) * 22 + Math.cos(x * .017) * 16);
  }
  ctx.lineTo(w, massTop + 60); ctx.closePath(); ctx.fill();
  ctx.restore();

  // canopy sitting on each locked node (the "cloud" that blocks the path)
  for (let i = first; i <= last; i++) {
    const n = i + 1;
    if (n <= progress) continue;
    const p = nodePos(i, w);
    const art = canopyArt(190, i + 1);
    ctx.drawImage(art, p.x - 95, p.y - 95, 190, 190);
    // a locked hint icon peeking through
    ctx.globalAlpha = .9;
    ctx.drawImage(iconArt('lock', 34), p.x - 17, p.y - 17, 34, 34);
    ctx.globalAlpha = 1;
  }
}
