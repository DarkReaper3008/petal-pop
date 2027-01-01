/* ============================================================================
   js/gfx/sprites.js — EVERY visual asset in the game is drawn here, in code.
   No images, no fonts, no downloads: each sprite is an offscreen canvas
   rendered once and cached as a bitmap (this is what keeps the APK tiny and
   the first paint instant).
   ========================================================================== */

import { rng, roundRect, rgba, clamp } from '../core/util.js';

const DPR = Math.min(2, window.devicePixelRatio || 1);

/* ── palette ────────────────────────────────────────────────────────────── */
export const PAL = {
  cream:  '#fdf7ef',
  mint:   '#e6f5ea',
  blush:  '#ffe9f0',
  sky:    '#e9f1ff',
  butter: '#fff3d6',
  lilac:  '#f0eaff',

  leaf:      '#8fc79a',
  leafDeep:  '#5f9b73',
  berry:     '#f2a3b8',
  berryDeep: '#d97b95',
  sun:       '#f7c873',
  sunDeep:   '#dfa641',
  dew:       '#9cc9f0',
  dewDeep:   '#6ba7d8',
  ink:       '#4d5b53',
  inkSoft:   '#7d8c84',

  forest:    '#79ab86',
  forestDeep:'#4e7c5f',
  forestDark:'#3c6350',
  path:      '#f3e2c6',
  pathEdge:  '#e3caa4',
};

/* ── the six tile types ─────────────────────────────────────────────────── */
export const TILES = {
  leaf:     { base: '#bfe3c0', deep: '#63a577', light: '#e9f7ec', label: 'Leaf' },
  flower:   { base: '#ffd3e2', deep: '#e788ab', light: '#fff1f6', label: 'Blossom' },
  berry:    { base: '#ffc7b6', deep: '#e57f66', light: '#ffece6', label: 'Berry' },
  mushroom: { base: '#ffe7b8', deep: '#dfa954', light: '#fff8e8', label: 'Toadstool' },
  acorn:    { base: '#e3d3b6', deep: '#a9865f', light: '#f7f0e3', label: 'Acorn' },
  dew:      { base: '#c9e6ff', deep: '#6fb0e2', light: '#eef8ff', label: 'Dewdrop' },
};
export const TILE_KEYS = Object.keys(TILES);

/* ── sprite cache ───────────────────────────────────────────────────────── */
const cache = new Map();

function surface(w, h) {
  const c = document.createElement('canvas');
  c.width  = Math.max(1, Math.round(w * DPR));
  c.height = Math.max(1, Math.round(h * DPR));
  const ctx = c.getContext('2d');
  ctx.scale(DPR, DPR);
  return { c, ctx };
}

/** Memoised sprite factory: `sprite('tile:leaf@64', 64, paint)` */
function sprite(key, w, h, paint) {
  let hit = cache.get(key);
  if (hit) return hit;
  const { c, ctx } = surface(w, h);
  paint(ctx, w, h);
  cache.set(key, c);
  return c;
}

/* ══ TILE GLYPHS ═════════════════════════════════════════════════════════ */

function glyphLeaf(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.52);
  const w = s * 0.28, h = s * 0.35;
  // soft grounding shadow
  ctx.save(); ctx.translate(0, s * 0.035); ctx.globalAlpha = 0.22; ctx.fillStyle = '#2d4e39';
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.bezierCurveTo(w, -h * .45, w, h * .45, 0, h);
  ctx.bezierCurveTo(-w, h * .45, -w, -h * .45, 0, -h);
  ctx.fill(); ctx.restore();
  // leaf body gradient
  const lg = ctx.createLinearGradient(-w, -h, w, h);
  lg.addColorStop(0, '#78be8b');
  lg.addColorStop(0.5, deep);
  lg.addColorStop(1, '#447d57');
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.bezierCurveTo(w, -h * .45, w, h * .45, 0, h);
  ctx.bezierCurveTo(-w, h * .45, -w, -h * .45, 0, -h);
  ctx.fillStyle = lg; ctx.fill();
  // glossy half-sheen
  ctx.save(); ctx.clip();
  ctx.fillStyle = rgba('#ffffff', 0.16);
  ctx.beginPath(); ctx.ellipse(-w * 0.38, -h * 0.15, w * 0.45, h * 0.72, 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // crisp vein lines
  ctx.strokeStyle = rgba(light, 0.92); ctx.lineWidth = s * 0.032; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, -h * .80); ctx.lineTo(0, h * .76); ctx.stroke();
  ctx.lineWidth = s * 0.02;
  for (let i = -1; i <= 1; i++) {
    const y = i * h * 0.32;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w * .54 * (i ? 1 : 1.1), y - h * .18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(-w * .54, y - h * .18); ctx.stroke();
  }
  ctx.restore();
}

function glyphFlower(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy);
  // grounding shadow
  ctx.save(); ctx.translate(0, s * 0.035); ctx.globalAlpha = 0.20; ctx.fillStyle = '#6e344b';
  for (let i = 0; i < 5; i++) {
    ctx.save(); ctx.rotate((i / 5) * Math.PI * 2 - Math.PI / 2);
    ctx.beginPath(); ctx.ellipse(0, -s * 0.19, s * 0.118, s * 0.188, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  // layered petals with gradient
  for (let i = 0; i < 5; i++) {
    ctx.save(); ctx.rotate((i / 5) * Math.PI * 2 - Math.PI / 2);
    const pg = ctx.createLinearGradient(0, -s * 0.38, 0, -s * 0.02);
    pg.addColorStop(0, '#ffadc8');
    pg.addColorStop(0.55, deep);
    pg.addColorStop(1, '#c95e87');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.ellipse(0, -s * 0.195, s * 0.118, s * 0.188, 0, 0, Math.PI * 2); ctx.fill();
    // petal highlight
    ctx.fillStyle = rgba('#ffffff', 0.32);
    ctx.beginPath(); ctx.ellipse(-s * 0.028, -s * 0.24, s * 0.042, s * 0.08, -0.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // glowing center
  const cg = ctx.createRadialGradient(-s * 0.03, -s * 0.03, s * 0.01, 0, 0, s * 0.125);
  cg.addColorStop(0, '#fff9d6');
  cg.addColorStop(0.6, '#ffe08a');
  cg.addColorStop(1, '#e39e30');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.arc(0, 0, s * 0.118, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = rgba('#fff', 0.55);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.arc(Math.cos(a) * s * .055, Math.sin(a) * s * .055, s * .017, 0, 7); ctx.fill();
  }
  ctx.restore();
}

function glyphBerry(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy);
  const r = s * 0.152;
  const pts = [[-.135, .10], [.135, .10], [0, -.105]];
  // grounding shadow
  ctx.save(); ctx.translate(0, s * 0.038); ctx.globalAlpha = 0.22; ctx.fillStyle = '#6e2d22';
  for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x * s, y * s, r, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  // juicy spheres
  for (const [x, y] of pts) {
    const bx = x * s, by = y * s;
    const bg = ctx.createRadialGradient(bx - r * 0.35, by - r * 0.35, r * 0.1, bx, by, r * 1.1);
    bg.addColorStop(0, '#ffae99');
    bg.addColorStop(0.55, deep);
    bg.addColorStop(1, '#bf5741');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
    // crisp specular dot
    ctx.fillStyle = rgba('#ffffff', 0.72);
    ctx.beginPath(); ctx.ellipse(bx - r * 0.32, by - r * 0.34, r * 0.3, r * 0.22, -0.5, 0, Math.PI * 2); ctx.fill();
  }
  // twin leaves on top
  ctx.save(); ctx.translate(0, -s * .26);
  ctx.fillStyle = PAL.leafDeep;
  ctx.save(); ctx.rotate(-0.45); ctx.beginPath(); ctx.ellipse(-s * .05, 0, s * .09, s * .045, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.fillStyle = '#6fba82';
  ctx.save(); ctx.rotate(0.52); ctx.beginPath(); ctx.ellipse(s * .05, 0, s * .095, s * .048, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.restore();
  ctx.restore();
}

function glyphMushroom(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy);
  // grounding shadow
  ctx.save(); ctx.translate(0, s * 0.036); ctx.globalAlpha = 0.20; ctx.fillStyle = '#6e4e1c';
  roundRect(ctx, -s * .105, -s * .02, s * .21, s * .30, s * .075); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-s * .31, s * .02);
  ctx.bezierCurveTo(-s * .31, -s * .31, s * .31, -s * .31, s * .31, s * .02);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  // stem with shading
  const sg = ctx.createLinearGradient(-s * .1, 0, s * .1, 0);
  sg.addColorStop(0, '#fffaf0');
  sg.addColorStop(0.65, light);
  sg.addColorStop(1, '#e6d3ad');
  ctx.fillStyle = sg;
  roundRect(ctx, -s * .105, -s * .02, s * .21, s * .30, s * .075); ctx.fill();
  // cap with warm dome gradient
  const cg = ctx.createRadialGradient(-s * .08, -s * .16, s * .03, 0, -s * .06, s * .34);
  cg.addColorStop(0, '#ffd485');
  cg.addColorStop(0.55, deep);
  cg.addColorStop(1, '#be7e22');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.moveTo(-s * .31, s * .02);
  ctx.bezierCurveTo(-s * .31, -s * .31, s * .31, -s * .31, s * .31, s * .02);
  ctx.closePath(); ctx.fill();
  // soft spots
  ctx.fillStyle = rgba('#ffffff', 0.82);
  for (const [x, y, r] of [[-.15, -.08, .056], [.10, -.135, .048], [.175, -.02, .036], [-.025, -.04, .032]]) {
    ctx.beginPath(); ctx.arc(x * s, y * s, r * s, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function glyphAcorn(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy);
  // grounding shadow
  ctx.save(); ctx.translate(0, s * 0.036); ctx.globalAlpha = 0.22; ctx.fillStyle = '#4a3520';
  ctx.beginPath(); ctx.ellipse(0, s * .075, s * .205, s * .25, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // nut body gradient
  const ng = ctx.createRadialGradient(-s * .06, s * .02, s * .02, 0, s * .08, s * .28);
  ng.addColorStop(0, '#cfa97e');
  ng.addColorStop(0.55, deep);
  ng.addColorStop(1, '#7a5937');
  ctx.fillStyle = ng;
  ctx.beginPath(); ctx.ellipse(0, s * .075, s * .205, s * .25, 0, 0, Math.PI * 2); ctx.fill();
  // cap gradient
  const cg = ctx.createLinearGradient(0, -s * .28, 0, -s * .04);
  cg.addColorStop(0, '#a37f57');
  cg.addColorStop(1, '#6d4f32');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.ellipse(0, -s * .12, s * .245, s * .16, 0, Math.PI, Math.PI * 2); ctx.fill();
  roundRect(ctx, -s * .235, -s * .13, s * .47, s * .09, s * .04); ctx.fill();
  // woven crosshatch
  ctx.strokeStyle = rgba('#4a3420', 0.48); ctx.lineWidth = s * .02; ctx.lineCap = 'round';
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath(); ctx.moveTo(i * s * .11, -s * .24); ctx.lineTo(i * s * .11, -s * .12); ctx.stroke();
  }
  ctx.fillStyle = '#5e442c';
  roundRect(ctx, -s * .03, -s * .34, s * .06, s * .12, s * .03); ctx.fill();
  // glossy highlight
  ctx.fillStyle = rgba('#ffffff', 0.42);
  ctx.beginPath(); ctx.ellipse(-s * .075, s * .09, s * .048, s * .095, -0.45, 0, 7); ctx.fill();
  ctx.restore();
}

function glyphDew(ctx, s, cx, cy, deep, light) {
  ctx.save(); ctx.translate(cx, cy);
  // grounding shadow
  ctx.save(); ctx.translate(0, s * 0.036); ctx.globalAlpha = 0.22; ctx.fillStyle = '#2c5b82';
  ctx.beginPath();
  ctx.moveTo(0, -s * .34);
  ctx.bezierCurveTo(s * .265, -s * .04, s * .245, s * .245, 0, s * .245);
  ctx.bezierCurveTo(-s * .245, s * .245, -s * .265, -s * .04, 0, -s * .34);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  // crystal water gradient
  const dg = ctx.createRadialGradient(-s * .06, s * .02, s * .02, 0, s * .04, s * .32);
  dg.addColorStop(0, '#c2e8ff');
  dg.addColorStop(0.5, deep);
  dg.addColorStop(1, '#4180b8');
  ctx.fillStyle = dg;
  ctx.beginPath();
  ctx.moveTo(0, -s * .34);
  ctx.bezierCurveTo(s * .265, -s * .04, s * .245, s * .245, 0, s * .245);
  ctx.bezierCurveTo(-s * .245, s * .245, -s * .265, -s * .04, 0, -s * .34);
  ctx.closePath(); ctx.fill();
  // specular highlights
  ctx.fillStyle = rgba('#ffffff', 0.80);
  ctx.beginPath(); ctx.ellipse(-s * .075, s * .03, s * .048, s * .085, -0.45, 0, 7); ctx.fill();
  ctx.fillStyle = rgba('#ffffff', 0.55);
  ctx.beginPath(); ctx.arc(s * .08, s * .115, s * .032, 0, 7); ctx.fill();
  ctx.restore();
}

const GLYPHS = { leaf: glyphLeaf, flower: glyphFlower, berry: glyphBerry, mushroom: glyphMushroom, acorn: glyphAcorn, dew: glyphDew };

/* ══ PUBLIC: TILE SPRITE ═════════════════════════════════════════════════ */

/** A playable tile: pure floating handcrafted nature glyph (no outer box).
 *  `special` adds a readable power badge: 'row' ↔, 'col' ↕, 'burst' ✹ or
 *  'rainbow' (a colour-cycling halo). */
export function tileArt(type, size = 64, special = null) {
  const t = TILES[type] || TILES.leaf;
  return sprite(`tile:${type}:${special || 'plain'}@${size}`, size, size, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    // soft subtle ambient glow behind each piece so it pops off the board
    const halo = ctx.createRadialGradient(cx, cy + h * 0.04, w * 0.06, cx, cy, w * 0.44);
    halo.addColorStop(0, rgba(t.light, special ? 0.72 : 0.52));
    halo.addColorStop(0.65, rgba(t.base, special ? 0.28 : 0.16));
    halo.addColorStop(1, rgba(t.base, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.44, 0, Math.PI * 2);
    ctx.fill();

    // draw the nature glyph scaled up so it fills the cell without a box frame
    GLYPHS[type](ctx, w * 1.32, cx, cy, t.deep, t.light);

    if (!special) return;

    if (special === 'rainbow') {
      // colour-wheel halo: unmistakable "match me with anything" piece
      ctx.save();
      ctx.translate(cx, cy);
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.95;
      const rainbow = ['#ff8fa8', '#ffc66e', '#ffe98a', '#8fd6a3', '#86c5f2', '#b9a2f2'];
      for (let i = 0; i < rainbow.length; i++) {
        ctx.strokeStyle = rainbow[i];
        ctx.lineWidth = w * 0.055;
        ctx.beginPath();
        ctx.arc(0, 0, w * 0.40, (i / 6) * Math.PI * 2 - 0.2, ((i + 1) / 6) * Math.PI * 2 - 0.14);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath();
      ctx.arc(w * 0.30, -w * 0.30, w * 0.05, 0, 7);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);
    if (special === 'row' || special === 'col') {
      const horizontal = special === 'row';
      ctx.rotate(horizontal ? 0 : Math.PI / 2);
      // golden streak behind the glyph
      const gl = ctx.createLinearGradient(-w * 0.42, 0, w * 0.42, 0);
      gl.addColorStop(0, 'rgba(255,255,255,0)');
      gl.addColorStop(0.2, 'rgba(255,242,190,.85)');
      gl.addColorStop(0.8, 'rgba(255,242,190,.85)');
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gl;
      roundRect(ctx, -w * 0.42, -w * 0.085, w * 0.84, w * 0.17, w * 0.085);
      ctx.fill();
      // two crisp arrowheads
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(190,132,38,.85)';
      ctx.lineWidth = w * 0.018;
      for (const dir of [-1, 1]) {
        ctx.save();
        ctx.scale(dir, 1);
        ctx.beginPath();
        ctx.moveTo(w * 0.40, 0);
        ctx.lineTo(w * 0.27, -w * 0.085);
        ctx.lineTo(w * 0.27, w * 0.085);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#fff7d6';
      ctx.strokeStyle = 'rgba(190,132,38,.7)';
      ctx.beginPath(); ctx.arc(0, 0, w * 0.065, 0, 7); ctx.fill(); ctx.stroke();
    } else if (special === 'burst') {
      // gem-like bloom star in the top-right corner + warm rim
      ctx.strokeStyle = 'rgba(255,224,138,.9)';
      ctx.lineWidth = w * 0.035;
      ctx.beginPath();
      ctx.arc(0, 0, w * 0.41, 0, Math.PI * 2);
      ctx.stroke();
      const bx = w * 0.27, by = -w * 0.27;
      ctx.fillStyle = '#ffcf5c';
      ctx.strokeStyle = 'rgba(160,104,20,.65)';
      ctx.lineWidth = w * 0.018;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 ? w * 0.055 : w * 0.13;
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const x = bx + Math.cos(a) * rr, y = by + Math.sin(a) * rr;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  });
}

/* ══ ICONS ═══════════════════════════════════════════════════════════════ */

function iHeart(ctx, s, c) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.moveTo(s * .5, s * .88);
  ctx.bezierCurveTo(s * .08, s * .60, s * .06, s * .30, s * .26, s * .19);
  ctx.bezierCurveTo(s * .40, s * .11, s * .50, s * .20, s * .50, s * .28);
  ctx.bezierCurveTo(s * .50, s * .20, s * .60, s * .11, s * .74, s * .19);
  ctx.bezierCurveTo(s * .94, s * .30, s * .92, s * .60, s * .5, s * .88);
  ctx.fill();
  ctx.fillStyle = rgba('#ffffff', .45);
  ctx.beginPath(); ctx.ellipse(s * .32, s * .32, s * .07, s * .05, -.6, 0, 7); ctx.fill();
}
function iCoin(ctx, s) {
  const g = ctx.createRadialGradient(s * .38, s * .32, s * .05, s * .5, s * .5, s * .5);
  g.addColorStop(0, '#ffe9b8'); g.addColorStop(1, '#e8ae4b');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s * .5, s * .5, s * .45, 0, 7); ctx.fill();
  ctx.strokeStyle = '#c98f34'; ctx.lineWidth = s * .05;
  ctx.beginPath(); ctx.arc(s * .5, s * .5, s * .33, 0, 7); ctx.stroke();
  ctx.fillStyle = '#c98f34';
  ctx.save(); ctx.translate(s * .5, s * .5); ctx.rotate(-.5);
  ctx.beginPath(); ctx.ellipse(0, 0, s * .11, s * .17, 0, 0, 7); ctx.fill();
  ctx.restore();
}
function iGear(ctx, s, c) {
  ctx.save(); ctx.translate(s * .5, s * .5); ctx.fillStyle = c;
  for (let i = 0; i < 8; i++) {
    ctx.save(); ctx.rotate((i / 8) * Math.PI * 2);
    roundRect(ctx, -s * .055, -s * .46, s * .11, s * .20, s * .03); ctx.fill();
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(0, 0, s * .32, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(0, 0, s * .13, 0, 7); ctx.fill();
  ctx.restore();
}
function iTrophy(ctx, s) {
  ctx.fillStyle = '#e8ae4b';
  roundRect(ctx, s * .26, s * .14, s * .48, s * .34, s * .10); ctx.fill();
  ctx.beginPath(); ctx.arc(s * .5, s * .46, s * .24, 0, Math.PI); ctx.fill();
  ctx.strokeStyle = '#e8ae4b'; ctx.lineWidth = s * .07; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(s * .24, s * .28, s * .14, Math.PI * .5, Math.PI * 1.5); ctx.stroke();
  ctx.beginPath(); ctx.arc(s * .76, s * .28, s * .14, Math.PI * 1.5, Math.PI * .5); ctx.stroke();
  ctx.fillStyle = '#c98f34';
  roundRect(ctx, s * .44, s * .58, s * .12, s * .14, s * .02); ctx.fill();
  roundRect(ctx, s * .30, s * .70, s * .40, s * .13, s * .05); ctx.fill();
}
function iPause(ctx, s, c) {
  ctx.fillStyle = c;
  roundRect(ctx, s * .30, s * .24, s * .14, s * .52, s * .05); ctx.fill();
  roundRect(ctx, s * .56, s * .24, s * .14, s * .52, s * .05); ctx.fill();
}
function iStar(ctx, s, c = '#f7c873') {
  ctx.fillStyle = c; ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * .20 : s * .47;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = s * .5 + Math.cos(a) * r, y = s * .5 + Math.sin(a) * r;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = rgba('#c98f34', .8); ctx.lineWidth = s * .035; ctx.stroke();
}
function iMoves(ctx, s, c) {
  ctx.strokeStyle = c; ctx.lineWidth = s * .09; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let i = 0; i < 3; i++) {
    const y = s * (.32 + i * .18);
    ctx.beginPath();
    ctx.moveTo(s * .16, y);
    ctx.quadraticCurveTo(s * .55, y - s * .10, s * .72, y);
    ctx.quadraticCurveTo(s * .84, y + s * .07, s * .74, y + s * .12);
    ctx.stroke();
  }
}
function iHammer(ctx, s, c) {
  ctx.save(); ctx.translate(s * .5, s * .5); ctx.rotate(-.7);
  ctx.fillStyle = '#b08968';
  roundRect(ctx, -s * .05, -s * .05, s * .10, s * .46, s * .04); ctx.fill();
  ctx.fillStyle = c;
  roundRect(ctx, -s * .26, -s * .40, s * .52, s * .26, s * .07); ctx.fill();
  ctx.fillStyle = rgba('#ffffff', .35);
  roundRect(ctx, -s * .22, -s * .37, s * .44, s * .08, s * .04); ctx.fill();
  ctx.restore();
}
function iShuffle(ctx, s, c) {
  ctx.strokeStyle = c; ctx.lineWidth = s * .09; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(s * .14, s * .30); ctx.lineTo(s * .74, s * .30); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * .60, s * .16); ctx.lineTo(s * .78, s * .30); ctx.lineTo(s * .60, s * .44); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * .86, s * .70); ctx.lineTo(s * .26, s * .70); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * .40, s * .56); ctx.lineTo(s * .22, s * .70); ctx.lineTo(s * .40, s * .84); ctx.stroke();
}
function iRake(ctx, s) {
  const cols = ['#e788ab', '#f7c873', '#8fc79a', '#9cc9f0'];
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = cols[i]; ctx.lineWidth = s * .07;
    ctx.beginPath();
    ctx.moveTo(s * (.34 + i * .11), s * .18);
    ctx.quadraticCurveTo(s * (.30 + i * .13), s * .55, s * (.24 + i * .17), s * .84);
    ctx.stroke();
  }
  ctx.strokeStyle = '#b08968'; ctx.lineWidth = s * .09;
  ctx.beginPath(); ctx.moveTo(s * .5, s * .10); ctx.lineTo(s * .5, s * .30); ctx.stroke();
}
function iBag(ctx, s) {
  const g = ctx.createLinearGradient(0, s * .2, 0, s * .9);
  g.addColorStop(0, '#a7d9b4'); g.addColorStop(1, '#6fae82');
  ctx.fillStyle = g;
  roundRect(ctx, s * .18, s * .32, s * .64, s * .54, s * .10); ctx.fill();
  ctx.strokeStyle = '#5f9b73'; ctx.lineWidth = s * .06;
  ctx.beginPath(); ctx.arc(s * .5, s * .34, s * .17, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = rgba('#ffffff', .5);
  ctx.beginPath(); ctx.arc(s * .5, s * .58, s * .10, 0, 7); ctx.fill();
}
function iClose(ctx, s, c) {
  ctx.strokeStyle = c; ctx.lineWidth = s * .11; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(s * .30, s * .30); ctx.lineTo(s * .70, s * .70); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * .70, s * .30); ctx.lineTo(s * .30, s * .70); ctx.stroke();
}
function iAd(ctx, s) {
  ctx.fillStyle = '#e8ae4b';
  roundRect(ctx, s * .10, s * .18, s * .80, s * .64, s * .14); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(s * .42, s * .34); ctx.lineTo(s * .68, s * .50); ctx.lineTo(s * .42, s * .66); ctx.closePath(); ctx.fill();
}
function iLock(ctx, s, c) {
  ctx.fillStyle = c;
  roundRect(ctx, s * .24, s * .44, s * .52, s * .40, s * .08); ctx.fill();
  ctx.strokeStyle = c; ctx.lineWidth = s * .09;
  ctx.beginPath(); ctx.arc(s * .5, s * .44, s * .17, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = PAL.cream;
  ctx.beginPath(); ctx.arc(s * .5, s * .62, s * .06, 0, 7); ctx.fill();
}
function iPlay(ctx, s, c) {
  ctx.fillStyle = c;
  ctx.beginPath(); ctx.moveTo(s * .34, s * .26); ctx.lineTo(s * .74, s * .5); ctx.lineTo(s * .34, s * .74); ctx.closePath(); ctx.fill();
}
function iRestart(ctx, s, c) {
  ctx.strokeStyle = c; ctx.lineWidth = s * .10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(s * .5, s * .5, s * .30, Math.PI * .35, Math.PI * 1.9); ctx.stroke();
  ctx.fillStyle = c;
  ctx.beginPath(); ctx.moveTo(s * .78, s * .18); ctx.lineTo(s * .82, s * .44); ctx.lineTo(s * .57, s * .40); ctx.closePath(); ctx.fill();
}
function iFlower(ctx, s) {
  // five blush petals + sunny centre
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.translate(s * .5, s * .5);
    ctx.rotate((i / 5) * Math.PI * 2 - Math.PI / 2);
    const pg = ctx.createLinearGradient(0, -s * .44, 0, -s * .04);
    pg.addColorStop(0, '#ffb3cc'); pg.addColorStop(1, '#e57fa3');
    ctx.fillStyle = pg;
    ctx.beginPath(); ctx.ellipse(0, -s * .25, s * .125, s * .19, 0, 0, 7); ctx.fill();
    ctx.fillStyle = rgba('#ffffff', .35);
    ctx.beginPath(); ctx.ellipse(-s * .03, -s * .30, s * .04, s * .07, -.2, 0, 7); ctx.fill();
    ctx.restore();
  }
  const cg = ctx.createRadialGradient(s * .46, s * .44, s * .02, s * .5, s * .5, s * .16);
  cg.addColorStop(0, '#fff7cf'); cg.addColorStop(1, '#e8a53a');
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.arc(s * .5, s * .5, s * .14, 0, 7); ctx.fill();
}
function iPiggy(ctx, s) {
  ctx.save();
  // legs
  ctx.fillStyle = '#e58fa8';
  roundRect(ctx, s * .25, s * .72, s * .13, s * .18, s * .05); ctx.fill();
  roundRect(ctx, s * .60, s * .72, s * .13, s * .18, s * .05); ctx.fill();
  // body + head
  const g = ctx.createLinearGradient(0, s * .26, 0, s * .86);
  g.addColorStop(0, '#ffd5e0'); g.addColorStop(1, '#f2a3b8');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(s * .46, s * .56, s * .34, s * .27, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(s * .76, s * .49, s * .18, 0, 7); ctx.fill();
  // ear
  ctx.beginPath(); ctx.moveTo(s * .68, s * .33); ctx.lineTo(s * .82, s * .29); ctx.lineTo(s * .78, s * .43); ctx.closePath(); ctx.fill();
  // snout
  ctx.fillStyle = '#ffc0d0';
  ctx.beginPath(); ctx.ellipse(s * .91, s * .53, s * .085, s * .07, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#d97b95';
  ctx.beginPath(); ctx.arc(s * .895, s * .52, s * .015, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(s * .935, s * .54, s * .015, 0, 7); ctx.fill();
  // eye + slot + highlight
  ctx.fillStyle = '#4d5b53';
  ctx.beginPath(); ctx.arc(s * .77, s * .45, s * .025, 0, 7); ctx.fill();
  ctx.fillStyle = '#8f5f70';
  roundRect(ctx, s * .38, s * .33, s * .18, s * .055, s * .027); ctx.fill();
  ctx.fillStyle = rgba('#ffffff', .55);
  ctx.beginPath(); ctx.ellipse(s * .34, s * .47, s * .07, s * .045, -.5, 0, 7); ctx.fill();
  // curly tail
  ctx.strokeStyle = '#f2a3b8'; ctx.lineWidth = s * .05; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(s * .15, s * .48, s * .07, .6, 4.1); ctx.stroke();
  ctx.restore();
}

const ICONS = {
  heart:   (ctx, s) => iHeart(ctx, s, '#f2a3b8'),
  coin:    iCoin,
  gear:    (ctx, s) => iGear(ctx, s, '#6f8a7a'),
  trophy:  iTrophy,
  pause:   (ctx, s) => iPause(ctx, s, PAL.ink),
  star:    (ctx, s) => iStar(ctx, s),
  moves:   (ctx, s) => iMoves(ctx, s, PAL.dewDeep),
  hammer:  (ctx, s) => iHammer(ctx, s, '#c9a97c'),
  shuffle: (ctx, s) => iShuffle(ctx, s, PAL.leafDeep),
  rake:    iRake,
  bag:     iBag,
  close:   (ctx, s) => iClose(ctx, s, PAL.ink),
  ad:      iAd,
  lock:    (ctx, s) => iLock(ctx, s, PAL.inkSoft),
  play:    (ctx, s) => iPlay(ctx, s, '#ffffff'),
  restart: (ctx, s) => iRestart(ctx, s, PAL.ink),
  flower:  iFlower,
  piggy:   iPiggy,
};

export function iconArt(name, size = 32) {
  const fn = ICONS[name];
  if (!fn) return sprite(`ico:missing@${size}`, size, size, (ctx, w, h) => {
    ctx.fillStyle = '#ccc'; ctx.beginPath(); ctx.arc(w / 2, h / 2, w * .3, 0, 7); ctx.fill();
  });
  return sprite(`ico:${name}@${size}`, size, size, (ctx, w, h) => fn(ctx, w));
}

/** dataURL for CSS `background-image` / `mask-image` usage. */
export function icoURL(name, size = 32) { return iconArt(name, size).toDataURL(); }

/* ══ BOARD PIECES ════════════════════════════════════════════════════════ */

/** Mossy stone blocker. hp 1 = intact, hp 2 = cracked (takes two hits). */
export function blockArt(size = 64, hp = 1) {
  return sprite(`block:${hp}@${size}`, size, size, (ctx, w, h) => {
    const r = w * .30;
    ctx.fillStyle = 'rgba(60,80,70,.18)';
    roundRect(ctx, w * .10, w * .14, w * .82, h * .82, r); ctx.fill();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#cfd8cd'); g.addColorStop(1, '#9fb0a4');
    ctx.fillStyle = g;
    roundRect(ctx, w * .06, w * .06, w * .88, h * .88, r); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = w * .03;
    roundRect(ctx, w * .07, w * .07, w * .86, h * .86, r); ctx.stroke();
    // moss
    ctx.fillStyle = 'rgba(127,171,134,.85)';
    for (const [x, y, rr] of [[.24, .74, .16], [.44, .82, .12], [.72, .70, .14]]) {
      ctx.beginPath(); ctx.arc(w * x, h * y, w * rr, 0, 7); ctx.fill();
    }
    // cracks when already damaged
    ctx.strokeStyle = 'rgba(70,88,78,.7)'; ctx.lineWidth = w * .035; ctx.lineCap = 'round';
    if (hp <= 1) {
      ctx.beginPath();
      ctx.moveTo(w * .30, h * .22); ctx.lineTo(w * .46, h * .42); ctx.lineTo(w * .38, h * .58); ctx.lineTo(w * .54, h * .74);
      ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(w * .62, h * .24); ctx.lineTo(w * .52, h * .46); ctx.stroke();
    }
  });
}

/** Forest canopy blob that hides locked levels (Candy-Crush-cloud role). */
export function canopyArt(size = 200, seed = 1) {
  return sprite(`canopy:${seed}@${size}`, size, size, (ctx, w) => {
    const r = rng(seed * 9781 + 13);
    const cx = w / 2, cy = w / 2;
    const greens = [PAL.forest, PAL.forestDeep, '#6aa37b', PAL.forestDark, '#89b994'];
    // dark mass first
    ctx.fillStyle = PAL.forestDark;
    ctx.beginPath(); ctx.arc(cx, cy, w * .46, 0, 7); ctx.fill();
    for (let i = 0; i < 46; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.pow(r(), .55) * w * .47;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const rr = w * (.10 + r() * .13);
      ctx.fillStyle = greens[(r() * greens.length) | 0];
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
    }
    // leaf highlights
    ctx.strokeStyle = 'rgba(232,247,236,.55)'; ctx.lineWidth = w * .014;
    for (let i = 0; i < 26; i++) {
      const a = r() * Math.PI * 2, d = Math.pow(r(), .6) * w * .42;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      ctx.save(); ctx.translate(x, y); ctx.rotate(r() * 6.28);
      ctx.beginPath(); ctx.ellipse(0, 0, w * .055, w * .026, 0, 0, 7); ctx.stroke();
      ctx.restore();
    }
  });
}

/** Map node base — the number is drawn on top by js/game/levels.js. */
export function nodeArt(size = 78, state = 'open') {
  return sprite(`node:${state}@${size}`, size, size, (ctx, w) => {
    const c = w / 2;
    const scheme = {
      open:    ['#ffffff', '#e6f0e8'],
      current: ['#a7d9b4', '#6fae82'],
      locked:  ['#dfe6e1', '#c3cfc7'],
    }[state];
    ctx.fillStyle = 'rgba(60,80,70,.22)';
    ctx.beginPath(); ctx.arc(c, c + w * .04, w * .46, 0, 7); ctx.fill();
    const g = ctx.createLinearGradient(0, 0, 0, w);
    g.addColorStop(0, scheme[0]); g.addColorStop(1, scheme[1]);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c, c, w * .44, 0, 7); ctx.fill();
    ctx.strokeStyle = state === 'current' ? '#fff' : 'rgba(255,255,255,.85)';
    ctx.lineWidth = w * .055;
    ctx.beginPath(); ctx.arc(c, c, w * .40, 0, 7); ctx.stroke();
    if (state === 'current') {
      ctx.strokeStyle = rgba('#ffffff', .75); ctx.lineWidth = w * .04;
      ctx.beginPath(); ctx.arc(c, c, w * .47, 0, 7); ctx.stroke();
    }
  });
}

/* ══ WORLD ART ═══════════════════════════════════════════════════════════ */

/** Seamless transparent meadow decoration strip (trees, clouds, ponds,
 *  flowers) painted behind the level map. The base wash comes from levels.js
 *  so every chapter can tint the world without a tile seam. */
export function meadowStrip(w = 720, h = 1024, seed = 7) {
  return sprite(`meadow2:${w}x${h}:${seed}`, w, h, (ctx, W, H) => {
    const r = rng(seed);
    const wrap = (x, y, rad, fn) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const px = x + dx * W, py = y + dy * H;
        if (px + rad < 0 || px - rad > W || py + rad < 0 || py - rad > H) continue;
        fn(px, py);
      }
    };

    // soft pastel hills / glades
    const glades = ['rgba(205,236,208,.55)', 'rgba(226,242,214,.48)', 'rgba(255,232,238,.34)', 'rgba(213,236,250,.36)'];
    for (let i = 0; i < 7; i++) {
      const x = r() * W, y = r() * H, rx = W * (.35 + r() * .35), ry = 90 + r() * 100;
      const col = glades[(r() * glades.length) | 0];
      wrap(x, y, rx, (px, py) => {
        const g = ctx.createRadialGradient(px, py, 10, px, py, rx);
        g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(px, py, rx, ry, 0, 0, 7); ctx.fill();
      });
    }

    // tiny ponds with a glint
    for (let i = 0; i < 2; i++) {
      const x = W * (.2 + i * .58) + r() * 40, y = H * (.22 + i * .45) + r() * 40;
      const rx = 68 + r() * 30, ry = 34 + r() * 18;
      wrap(x, y, rx + 10, (px, py) => {
        ctx.fillStyle = 'rgba(185,222,246,.62)';
        ctx.beginPath(); ctx.ellipse(px, py, rx, ry, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(px - rx * .15, py - ry * .2, rx * .45, ry * .28, -.2, 0, 7); ctx.stroke();
      });
    }

    // clouds
    for (let i = 0; i < 9; i++) {
      const x = r() * W, y = r() * H, s = 34 + r() * 54;
      wrap(x, y, s * 1.4, (px, py) => {
        ctx.fillStyle = `rgba(255,255,255,${.42 + r() * .28})`;
        for (const [dx, dy, rr] of [[0, 0, 1], [.7, .15, .75], [-.7, .18, .7], [.2, -.3, .6], [-.25, -.18, .55]]) {
          ctx.beginPath(); ctx.arc(px + dx * s, py + dy * s, s * rr * .5, 0, 7); ctx.fill();
        }
      });
    }

    // fluffy trees with little blossom dots
    for (let i = 0; i < 14; i++) {
      const x = r() * W, y = r() * H, s = 36 + r() * 44;
      const crown = ['#9ad1a6', '#88c697', '#b0dcb8', '#a6d6c1'][(r() * 4) | 0];
      const blossom = ['#ffd3e2', '#fff0bd', '#ffffff'][(r() * 3) | 0];
      wrap(x, y + s, s * 1.5, (px, py) => {
        ctx.fillStyle = '#c39c77';
        roundRect(ctx, px - s * .075, py - s * .1, s * .15, s * .95, s * .06); ctx.fill();
        ctx.fillStyle = crown;
        for (const [dx, dy, rr] of [[0, -.2, 1], [.58, .08, .72], [-.58, .1, .7], [0, .32, .66]]) {
          ctx.beginPath(); ctx.arc(px + dx * s * .72, py + dy * s - s * .3, s * .5 * rr, 0, 7); ctx.fill();
        }
        ctx.fillStyle = blossom;
        for (let k = 0; k < 4; k++) {
          ctx.beginPath(); ctx.arc(px + (r() - .5) * s * .9, py - s * .55 + (r() - .4) * s * .65, s * .06, 0, 7); ctx.fill();
        }
      });
    }

    // flower clusters + grass tufts
    const petals = ['#ffd3e2', '#ffe7b8', '#e9f1ff', '#f0eaff', '#ffffff'];
    for (let i = 0; i < 120; i++) {
      const x = r() * W, y = r() * H, s = 2.6 + r() * 3.4;
      const col = petals[(r() * petals.length) | 0];
      wrap(x, y, 8, (px, py) => {
        ctx.fillStyle = 'rgba(255,255,255,.5)';
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + x;
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(px + Math.cos(a) * s, py + Math.sin(a) * s, s * .82, 0, 7); ctx.fill();
        }
        ctx.fillStyle = '#e8ae4b'; ctx.beginPath(); ctx.arc(px, py, s * .62, 0, 7); ctx.fill();
      });
    }
    // drifting pollen dots
    for (let i = 0; i < 46; i++) {
      const x = r() * W, y = r() * H, s = 1.2 + r() * 2;
      wrap(x, y, 3, (px, py) => {
        ctx.fillStyle = `rgba(255,255,255,${.35 + r() * .35})`;
        ctx.beginPath(); ctx.arc(px, py, s, 0, 7); ctx.fill();
      });
    }
  });
}

/** Piggy bank silhouette (color mode for the icon, mask mode for the fill). */
export function piggyArt(size = 190, mode = 'color') {
  return sprite(`piggy:${mode}@${size}`, size, size, (ctx, w) => {
    const s = w;
    const body = (fill) => {
      ctx.fillStyle = fill;
      // legs
      roundRect(ctx, s * .24, s * .70, s * .13, s * .20, s * .05); ctx.fill();
      roundRect(ctx, s * .60, s * .70, s * .13, s * .20, s * .05); ctx.fill();
      // body
      ctx.beginPath(); ctx.ellipse(s * .48, s * .53, s * .34, s * .27, 0, 0, 7); ctx.fill();
      // head
      ctx.beginPath(); ctx.arc(s * .78, s * .46, s * .19, 0, 7); ctx.fill();
      // ear
      ctx.beginPath(); ctx.moveTo(s * .70, s * .30); ctx.lineTo(s * .84, s * .26); ctx.lineTo(s * .80, s * .40); ctx.closePath(); ctx.fill();
      // snout
      ctx.beginPath(); ctx.ellipse(s * .94, s * .50, s * .09, s * .075, 0, 0, 7); ctx.fill();
      // tail
      ctx.strokeStyle = fill; ctx.lineWidth = s * .045; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(s * .15, s * .46, s * .07, .6, 4.4); ctx.stroke();
    };
    if (mode === 'mask') { body('#ffffff'); return; }

    body('#f7c2d0');
    ctx.fillStyle = '#e79fb4';
    ctx.beginPath(); ctx.ellipse(s * .46, s * .62, s * .28, s * .14, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#d97b95';
    ctx.beginPath(); ctx.arc(s * .955, s * .485, s * .017, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(s * .925, s * .53, s * .017, 0, 7); ctx.fill();
    ctx.fillStyle = PAL.ink;
    ctx.beginPath(); ctx.arc(s * .80, s * .42, s * .026, 0, 7); ctx.fill();
    // coin slot
    ctx.fillStyle = '#8f5f70';
    roundRect(ctx, s * .40, s * .30, s * .20, s * .05, s * .025); ctx.fill();
    ctx.fillStyle = rgba('#ffffff', .45);
    ctx.beginPath(); ctx.ellipse(s * .36, s * .44, s * .07, s * .05, -.5, 0, 7); ctx.fill();
  });
}

/* ══ UI BITS ═════════════════════════════════════════════════════════════ */

/** Star for the DOM result screen (on/off). */
export function starArt(size = 56, on = true) {
  return sprite(`star:${on ? 'on' : 'off'}@${size}`, size, size, (ctx, w) => {
    if (!on) { iStar(ctx, w, '#c9d3cc'); return; }
    const g = ctx.createLinearGradient(0, 0, 0, w);
    g.addColorStop(0, '#ffe6a7'); g.addColorStop(1, '#f0b13f');
    iStar(ctx, w, g);
  });
}

/** Procedural "sponsored creative" for the simulated ad slot. */
export function adArt(w = 360, h = 270, seed = 3, title = 'Petal Pop') {
  return sprite(`adart:${w}x${h}:${seed}:${title}`, w, h, (ctx, W, H) => {
    const r = rng(seed);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#cfe9d6'); g.addColorStop(.5, '#ffe1ec'); g.addColorStop(1, '#e5edff');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // floating leaves
    for (let i = 0; i < 26; i++) {
      const x = r() * W, y = r() * H, s = 10 + r() * 26;
      ctx.save(); ctx.translate(x, y); ctx.rotate(r() * 6.28);
      ctx.fillStyle = ['rgba(143,199,154,.75)', 'rgba(242,163,184,.7)', 'rgba(247,200,115,.7)', 'rgba(156,201,240,.7)'][(r() * 4) | 0];
      ctx.beginPath(); ctx.ellipse(0, 0, s, s * .5, 0, 0, 7); ctx.fill();
      ctx.restore();
    }
    // app icon
    const ic = Math.min(W, H) * .34, ix = W / 2 - ic / 2, iy = H * .16;
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    roundRect(ctx, ix, iy, ic, ic, ic * .26); ctx.fill();
    glyphFlower(ctx, ic, W / 2, iy + ic / 2, '#e788ab', '#fff1f6');
    ctx.fillStyle = '#4d5b53';
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(H * .115)}px ui-rounded, system-ui, sans-serif`;
    ctx.fillText(String(title).slice(0, 20), W / 2, H * .74);
    ctx.font = `600 ${Math.round(H * .062)}px ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = '#7d8c84';
    ctx.fillText('Demo placement · not a real ad', W / 2, H * .845);
    ctx.fillStyle = '#8fc79a';
    roundRect(ctx, W * .28, H * .88, W * .44, H * .09, H * .045); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.round(H * .055)}px ui-rounded, system-ui, sans-serif`;
    ctx.fillText('DEMO ONLY', W / 2, H * .945);
  });
}

/** Small painted leaf used by canvas particles. */
export function paintLeaf(ctx, x, y, size, color, rot, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.bezierCurveTo(size * .8, -size * .4, size * .8, size * .4, 0, size);
  ctx.bezierCurveTo(-size * .8, size * .4, -size * .8, -size * .4, 0, -size);
  ctx.fill();
  ctx.restore();
}
