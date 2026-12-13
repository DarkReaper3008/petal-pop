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

    if (state === 'current') {
      const pulse = 1 + Math.sin(time * 3) * 0.05;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.scale(pulse, pulse); ctx.translate(-p.x, -p.y);
      ctx.globalAlpha = .35 + Math.sin(time * 3) * .12;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(p.x, p.y, size * .72, 0, 7); ctx.fill();
      ctx.restore();
    }
    // disc + level number + stars baked into one sprite (text rendering is
    // expensive and this used to run for every visible node, every frame)
    ctx.drawImage(nodeSprite(n, state, size, Math.min(3, starLookup(n))), p.x - size / 2, p.y - size / 2);

    // bouncing guide arrow over the current node — "play the next level here"
    if (state === 'current') {
      const ay = p.y - size * 0.72 + Math.sin(time * 3.2) * 7;
      ctx.save();
      ctx.translate(p.x, ay);
      ctx.fillStyle = '#f7c873';
      ctx.strokeStyle = 'rgba(60,80,70,.55)'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 14); ctx.lineTo(-15, -8); ctx.lineTo(-6, -8);
      ctx.lineTo(-6, -18); ctx.lineTo(6, -18); ctx.lineTo(6, -8); ctx.lineTo(15, -8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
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
/** Node disc + level number + stars, baked once per (level, state, size, stars). */
function nodeSprite(n, state, size, earned) {
  const key = `${n}|${state}|${size}|${earned}`;
  let cv = nodeCache.get(key);
  if (cv) return cv;

  cv = document.createElement('canvas');
  cv.width = size;
  cv.height = Math.ceil(size * 1.12 + 10);      // stars hang below the disc
  const g = cv.getContext('2d');

  g.drawImage(nodeArt(size, state), 0, 0, size, size);

  g.fillStyle = state === 'current' ? '#ffffff' : PAL.ink;
  g.font = `900 ${Math.round(size * .38)}px ui-rounded, system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), size / 2, size * .53);

  for (let s = 0; s < 3; s++) {
    g.globalAlpha = s < earned ? 1 : .35;
    g.drawImage(iconArt('star', 18), size / 2 + (s - 1) * 17 - 8, size * 1.12 - 8, 16, 16);
  }
  g.globalAlpha = 1;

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
  const alphas = { back: 0.35, mid: 0.55, fore: 0.75 };

  for (const layer of FOREST_LAYERS) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w));
    cv.height = FOREST_H;
    const g = cv.getContext('2d');
    const r = rng(seeds[layer]);
    const greens = [PAL.forestDark, PAL.forestDeep, '#456b55', '#33513f'];
    const density = densities[layer];
    const scale = scales[layer];

    // Base dark mass
    g.fillStyle = PAL.forestDark;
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

    // Berries/flowers for color pops
    const berryCount = Math.round(46 * density);
    for (let i = 0; i < berryCount; i++) {
      const x = r() * cv.width, y = r() * FOREST_H, rr = (3 + r() * 4) * scale;
      const col = ['#f2a3b8', '#f7c873', '#c9e6ff', '#f0eaff'][(r() * 4) | 0];
      wrap(x, y, rr, (px, py) => {
        g.globalAlpha = alphas[layer];
        g.fillStyle = col;
        g.beginPath(); g.arc(px, py, rr, 0, 7); g.fill();
      });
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

  // Animated ragged top edge (moves with time for organic feel)
  ctx.fillStyle = PAL.forestDark;
  ctx.beginPath();
  ctx.moveTo(0, massTop + 60);
  for (let x = 0; x <= w; x += 26) {
    const wave = Math.sin(x * .05 + time * 0.8) * 22 +
                 Math.cos(x * .017 - time * 0.5) * 16;
    ctx.lineTo(x, massTop + wave);
  }
  ctx.lineTo(w, massTop + 60); ctx.closePath(); ctx.fill();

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

  // ══ CANDY CRUSH-STYLE CLOUD PROGRESSION ═══════════════════════════════
  // Each locked node gets an animated cloud that "clears" when unlocked
  for (let i = first; i <= last; i++) {
    const n = i + 1;
    if (n <= progress) continue;
    const p = nodePos(i, w);
    const isNext = n === progress + 1;

    // Cloud animation parameters
    const cloudPulse = 1 + Math.sin(time * 1.5 + i * 0.7) * 0.08;
    const cloudFloat = Math.sin(time * 0.8 + i * 1.2) * 6;
    const cloudAlpha = isNext ? 0.95 : 0.75;
    const cloudScale = isNext ? 1.05 : 1.0;

    ctx.save();
    ctx.globalAlpha = cloudAlpha;
    ctx.translate(p.x, p.y + cloudFloat);
    ctx.scale(cloudScale * cloudPulse, cloudScale * cloudPulse);

    // Draw the canopy cloud
    const art = canopyArt(190, i + 1);
    ctx.drawImage(art, -95, -95, 190, 190);

    // Lock icon with pulse animation
    const lockPulse = 1 + Math.sin(time * 2 + i) * 0.15;
    ctx.translate(0, 0);
    ctx.scale(lockPulse, lockPulse);
    ctx.drawImage(iconArt('lock', 34), -17, -17, 34, 34);
    ctx.restore();

    // "Level X" label below the cloud for the next unlockable
    if (isNext) {
      ctx.font = `700 14px ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(77,91,83,.9)';
      ctx.textAlign = 'center';
      ctx.fillText(`Level ${n} clears the path`, p.x, p.y + 115 + cloudFloat);
    }
  }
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

