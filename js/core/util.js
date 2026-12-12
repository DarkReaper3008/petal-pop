/* ============================================================================
   js/core/util.js — pure helpers. No game rules, no DOM structure, no art.
   ========================================================================== */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp  = (a, b, t) => a + (b - a) * t;
export const sign  = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);

/** Random float in [min,max). */
export function rnd(min = 0, max = 1) { return min + Math.random() * (max - min); }
/** Random integer in [min,max] inclusive. */
export function rndInt(min, max) { return Math.floor(rnd(min, max + 1)); }
/** Random element of an array. */
export function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

/** Deterministic PRNG (mulberry32) — used so procedural art is stable. */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ── easing ─────────────────────────────────────────────────────────────── */
export const easeOutCubic  = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOutQuad = (t) => (t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const easeOutBack   = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
export const easeOutBounce = (t) => {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + .75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + .9375;
  return n1 * (t -= 2.625 / d1) * t + .984375;
};

/* ── DOM ────────────────────────────────────────────────────────────────── */
export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function on(target, ev, fn, opts) {
  target.addEventListener(ev, fn, opts);
  return () => target.removeEventListener(ev, fn, opts);
}

/** Show/hide helper — keeps the .hidden class as the single source of truth. */
export const show = (el) => el && el.classList.remove('hidden');
export const hide = (el) => el && el.classList.add('hidden');

/* ── formatting ─────────────────────────────────────────────────────────── */
export function fmt(n) {
  n = Math.round(n);
  if (n < 1000) return String(n);
  if (n < 1e6) return (n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'k';
  return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
}

export function fmtTime(ms) {
  if (ms <= 0) return '0:00';
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* ── misc ───────────────────────────────────────────────────────────────── */
export function haptic(ms = 12) {
  try { if (window.__pp_haptics !== false && navigator.vibrate) navigator.vibrate(ms); } catch (_) {}
}

/** Rounded-rect path on a 2d context (returns the ctx for chaining). */
export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
  return ctx;
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };

/** Safe localStorage wrapper — WebView private mode / quota never throws. */
export const store = {
  get(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); }
    catch (_) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  },
  del(key) {
    try { localStorage.removeItem(key); } catch (_) {}
  },
};

export const todayKey = () => new Date().toISOString().slice(0, 10);
