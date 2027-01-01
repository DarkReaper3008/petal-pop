/* ============================================================================
   js/main.js — bootstrap, the single requestAnimationFrame loop, the world
   map interaction, and the level lifecycle that glues board.js ↔ screens.js.
   ========================================================================== */

import { $, clamp } from './core/util.js';
import { audio } from './core/audio.js';
import * as ST from './game/state.js';
import { levelDef, starsForScore, drawMap, nodePos, mapHeight, setMapStars,
        zoneFor, MAP_TOP, NODE_GAP,
        getCloudTapTarget, setCloudTapTarget, clearCloudTapTarget,
        drawHighlightedCloud, triggerUnlockCelebration, updateUnlockCelebration,
        drawUnlockCelebration } from './game/levels.js';
import { Board } from './game/board.js';
import { showInterstitial, initAds } from './game/ads.js';
import { requestLeaderboardSync } from './backend/leaderboard.js';
import {
  initUI, closeScreens, toast, openLevelIntro, openResult, openPause,
  refreshTopbar, refreshHud, refreshBoosters, setArmed, setChrome, openShop,
} from './ui/screens.js';

const TOTAL_LEVELS = 60;
let justUnlockedLevel = 0;  // track newly unlocked level for celebration

/* ── canvas ─────────────────────────────────────────────────────────────── */
const canvas = $('#stage');
const ctx = canvas.getContext('2d', { alpha: false });
let W = 0, H = 0, DPR = 1;
/* Adaptive resolution: starts at native, steps down (then back up) based on
   the real frame gap, so slow devices trade pixels for smooth frames. */
let dprScale = 1;

function resize() {
  DPR = Math.max(0.6, Math.min(2, window.devicePixelRatio || 1) * dprScale);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (board) board.layout(W, H);
  clampScroll();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));

/* ── app mode ───────────────────────────────────────────────────────────── */
let mode = 'map';
let board = null;
let def = null;
let time = 0;

/* ── map scrolling ──────────────────────────────────────────────────────── */
let scroll = 0;
let scrollVel = 0;
let dragging = false;
let dragStartY = 0, dragStartScroll = 0, lastY = 0, lastT = 0, moved = 0;

const maxScroll = () => Math.max(0, mapHeight(TOTAL_LEVELS, W) - H);
function clampScroll() { scroll = clamp(scroll, 0, maxScroll()); }

function scrollToLevel(n, instant = false) {
  const p = nodePos(Math.max(0, n - 1), W);
  const target = clamp(p.y - H * 0.45, 0, maxScroll());
  if (instant) { scroll = target; scrollVel = 0; }
  else scrollVel = (target - scroll) * 6;
}

/* Floating chapter badge on the map: updates only when the chapter changes. */
let lastZoneIndex = -1;
function refreshZoneBadge() {
  const nodeIndex = clamp(Math.floor((scroll + H * 0.45 - MAP_TOP) / NODE_GAP), 0, TOTAL_LEVELS - 1);
  const z = zoneFor(nodeIndex + 1);
  if (z.index === lastZoneIndex) return;
  lastZoneIndex = z.index;
  const c = $('#zone-chapter'), n = $('#zone-name'), b = $('#zone-blurb');
  if (c) c.textContent = `Chapter ${z.chapter}`;
  if (n) n.textContent = z.name;
  if (b) b.textContent = z.blurb;
}

/* ── map input ──────────────────────────────────────────────────────────── */
function mapPointerDown(e) {
  dragging = true; moved = 0;
  dragStartY = lastY = e.clientY;
  dragStartScroll = scroll;
  lastT = performance.now();
  scrollVel = 0;
}
function mapPointerMove(e) {
  if (!dragging) return;
  const dy = e.clientY - dragStartY;
  moved = Math.max(moved, Math.abs(dy));
  scroll = clamp(dragStartScroll - dy, 0, maxScroll());
  const now = performance.now();
  const dt = Math.max(1, now - lastT);
  scrollVel = ((lastY - e.clientY) / dt) * 16;
  lastY = e.clientY; lastT = now;
}
function mapPointerUp(e) {
  if (!dragging) return;
  dragging = false;
  if (moved > 10) return;                       // it was a scroll, not a tap

  const x = e.clientX, y = e.clientY + scroll;
  for (let i = 0; i < TOTAL_LEVELS; i++) {
    const p = nodePos(i, W);
    if (Math.hypot(p.x - x, p.y - y) < 64) {    // larger hit area for clouds
      const n = i + 1;
      audio.init();
      if (n <= ST.S.level) {
        audio.sfx('click');
        def = levelDef(n);
        openLevelIntro(def);
      } else {
        // Candy Crush-style: tap a locked cloud to see what unlocks it
        if (n === ST.S.level + 1) {
          audio.sfx('pop');
          setCloudTapTarget(n, performance.now());
          toast(`Clear level ${n - 1} to push back the forest 🌿`, 3000);
        } else {
          audio.sfx('nope');
          toast(`Locked — clear level ${n - 1} first`, 2400);
        }
      }
      return;
    }
  }
}

canvas.addEventListener('pointerdown', (e) => {
  audio.init();
  if (mode === 'level' && board) board.down(e.clientX, e.clientY);
  else mapPointerDown(e);
  canvas.setPointerCapture?.(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (mode === 'level' && board) board.move(e.clientX, e.clientY);   // swipe-to-swap, no release needed
  else if (mode === 'map') mapPointerMove(e);
});
canvas.addEventListener('pointerup', (e) => {
  if (mode === 'level' && board) board.up(e.clientX, e.clientY);
  else mapPointerUp(e);
});
canvas.addEventListener('pointercancel', () => {
  dragging = false;
  if (mode === 'level' && board) board.cancelPress();
});

/* ── level lifecycle ────────────────────────────────────────────────────── */
function hud() {
  if (!board || !def) return;          // hooks can fire during construction
  refreshHud({
    level: def.n,
    score: board.score,
    target: def.target,
    moves: board.moves,
    star2: def.star2,
    star3: def.star3,
  });
}

function beginLevel(n) {
  def = levelDef(n);
  mode = 'level';
  closeScreens();
  setChrome('level');
  board = new Board({
    ctx,
    def,
    hooks: {
      onScore: hud,
      onMoves: hud,
      onBooster: () => { refreshBoosters(); hud(); },
      onArmed: (kind) => setArmed(kind),
      onNeedBooster: (kind) => toast('None left — grab one in the Shop'),
      onWin: (score) => setTimeout(() => finishLevel(true, score), 700),
      onLose: (score) => setTimeout(() => finishLevel(false, score), 650),
    },
  });
  board.layout(W, H);
  refreshBoosters();
  setArmed(null);
  hud();
  audio.sfx('open');
}

function finishLevel(win, score) {
  const stars = win ? starsForScore(score, def) : 0;
  let reward = 0;
  if (win) {
    const res = ST.completeLevel(def.n, score, stars, def);
    reward = res.reward;
    if (res.firstWin && res.unlocked > def.n) {
      justUnlockedLevel = res.unlocked;  // mark for celebration on map return
    }
  } else {
    ST.failLevel(def.n);
    if (ST.lives() > 0) ST.loseLife();
  }
  refreshTopbar();
  requestLeaderboardSync();

  openResult({
    win, score, stars, reward, def,
    best: ST.bestFor(def.n),
  });

  // Interstitial at a natural break; cooldown + ad mode live in ads.js.
  if (win) audio.sfx('star');
  showInterstitial();
}

/* ── callbacks handed to the UI ─────────────────────────────────────────── */
const app = {
  startLevel() {
    if (ST.lives() <= 0) {
      toast('No lives left — watch an ad to get one');
      openShop('lives');
      return;
    }
    beginLevel(def ? def.n : ST.S.level);
  },
  nextLevel() {
    const next = Math.min(TOTAL_LEVELS, def.n + 1);
    if (next > ST.S.level) { app.backToMap(); return; }
    beginLevel(next);
  },
  retryLevel() {
    if (ST.lives() <= 0) { toast('No lives left'); openShop('lives'); return; }
    beginLevel(def.n);
  },
  continueAfterAd() {
    // rewarded ad on the fail screen: +5 moves, keep playing
    closeScreens();
    setChrome('level');
    mode = 'level';
    board.revive(5);
    refreshBoosters();
    hud();
    toast('+5 moves — keep going!');
  },
  backToMap() {
    mode = 'map';
    board = null;
    def = null;
    closeScreens();
    setChrome('map');
    refreshTopbar();
    // Trigger unlock celebration if a new level was just unlocked
    if (justUnlockedLevel) {
      const p = nodePos(justUnlockedLevel - 1, W);
      triggerUnlockCelebration(justUnlockedLevel, p.x, p.y);
      justUnlockedLevel = 0;
    }
    scrollToLevel(ST.S.level);
    audio.sfx('close');
  },
  pause(on) { if (board) board.paused = on; },
  restartLevel() { beginLevel(def.n); },
  quitToMap() {
    if (board && board.score > 0) {
      if (ST.lives() > 0) ST.loseLife();
      toast('Level abandoned — 1 life lost');
    }
    app.backToMap();
  },
  canQuitSafely() { return !board || board.score === 0; },
  useBooster(kind) { board?.useBooster(kind); },
  onOverlayClosed() { if (mode === 'level' && board) board.paused = false; },
  onReset() {
    mode = 'map'; board = null; def = null;
    setChrome('map');
    scrollToLevel(ST.S.level, true);
    refreshTopbar();
    closeScreens();
  },
};

/* ── main loop ──────────────────────────────────────────────────────────── */
let last = performance.now();
let lifeAcc = 0;
let hudAcc = 0;
let lastWall = 0;                 // wall clock of the previous frame
let gapAvg = 16;                  // smoothed frame gap, ms
let dprCool = 0;                  // seconds since the last resolution change

function frame(now) {
  window.__ppFrame = (window.__ppFrame || 0) + 1;
  try {
    frameInner(now);
  } catch (err) {
    window.__ppErr = String(err && err.stack || err);
    throw err;
  }
}

function frameInner(now) {
  const t0 = performance.now();
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  time += dt;

  // real frame gap (what the player feels); background/throttled ticks are
  // ignored so a hidden tab never triggers a resolution change
  if (lastWall) {
    const gap = now - lastWall;
    if (gap > 0 && gap < 120) gapAvg += (gap - gapAvg) * 0.06;
  }
  lastWall = now;

  if (mode === 'level' && board) {
    board.update(dt);
    board.draw();
  } else {
    // map inertia
    if (!dragging && Math.abs(scrollVel) > 0.05) {
      scroll = clamp(scroll + scrollVel, 0, maxScroll());
      scrollVel *= 0.92;
    }
    drawMap(ctx, W, H, scroll, ST.S.level, TOTAL_LEVELS, time);
    refreshZoneBadge();
    drawHighlightedCloud(ctx, W, H, scroll, ST.S.level, TOTAL_LEVELS, time);
    updateUnlockCelebration(dt, time);
    drawUnlockCelebration(ctx, scroll);
  }

  // passive life regen + clock display
  lifeAcc += dt;
  if (lifeAcc >= 0.5) {
    const gained = ST.tickLives(lifeAcc * 1000);
    lifeAcc = 0;
    if (gained) { audio.sfx('heart'); toast('+1 life'); }
    if (mode === 'map') refreshTopbar();
  }
  hudAcc += dt;
  if (hudAcc >= 1) { hudAcc = 0; if (mode === 'map') refreshTopbar(); }

  // rolling frame-cost readout (driven by the test harness / devtools)
  const p = (window.__ppPerf = window.__ppPerf || { last: 0, avg: 0, max: 0, acc: 0, n: 0, mode: 'map', gap: 16, dpr: 1 });
  const ms = performance.now() - t0;
  p.last = ms; p.mode = mode; p.acc += ms; p.n++;
  p.gap = gapAvg; p.dpr = DPR;
  if (ms > p.max) p.max = ms;
  if (p.n >= 60) { p.avg = p.acc / p.n; p.acc = 0; p.n = 0; }

  // ── adaptive resolution ───────────────────────────────────────────────
  // Sustained slow frames → fewer device pixels (biggest raster win);
  // sustained fast frames → give the pixels back. 3s of hysteresis each way.
  dprCool += dt;
  if (dprCool > 3) {
    if (gapAvg > 25 && dprScale > 0.6) {
      dprScale = Math.max(0.6, dprScale * 0.78);
      dprCool = 0; gapAvg = 16; resize();
    } else if (gapAvg < 15 && dprScale < 1) {
      dprScale = Math.min(1, dprScale * 1.12);
      dprCool = 0; gapAvg = 16; resize();
    }
  }
}

/* ── frame driver ─────────────────────────────────────────────────────────
   requestAnimationFrame is the clock, but some embedded WebViews only fire
   it while the tab is actually painting. If that never happens the interval
   below takes over — it skips any tick where rAF has just run, so the two
   never draw at the same time. */
let lastRafAt = 0;
function drive() {
  lastRafAt = performance.now();
  frame(lastRafAt);
  requestAnimationFrame(drive);
}
requestAnimationFrame(drive);
setInterval(() => {
  if (document.hidden) return;                  // rAF is paused when hidden too
  const now = performance.now();
  if (now - lastRafAt > 120) frame(now);
}, 16);

/* ── boot ───────────────────────────────────────────────────────────────── */
function boot() {
  window.__pp_haptics = ST.S.settings.haptics;
  setMapStars((n) => ST.starsFor(n));

  initAds();
  initUI(app);
  resize();
  setChrome('map');
  refreshTopbar();
  scrollToLevel(ST.S.level, true);

  ST.S.stats.sessions++;
  ST.save();
  // When Firebase is configured and cloud sync is on, the debounced refresh
  // publishes the local save and pulls the live board in the background.
  requestLeaderboardSync();

  const loader = document.querySelector?.('#loader');
  if (loader) {
    setTimeout(() => loader.classList.add('done'), 420);
    setTimeout(() => loader.remove?.(), 950);
  }

  // Startup player name pop-up for first-time visitors (saved in localStorage)
  const welcome = document.querySelector?.('#scr-welcome');
  const wInput = document.querySelector?.('#welcome-name');
  const wGo = document.querySelector?.('#welcome-go');
  if (welcome && wInput && wGo && !localStorage.getItem('petalpop.welcomed')) {
    wInput.value = ST.S.name === 'You' ? '' : (ST.S.name || '');
    const submitWelcome = () => {
      audio.init();
      const val = (wInput.value || '').trim();
      if (val) { ST.rename(val); requestLeaderboardSync(); }
      localStorage.setItem('petalpop.welcomed', '1');
      welcome.classList.add('hidden');
      audio.sfx('unlock');
    };
    wGo.addEventListener('click', submitWelcome);
    wInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitWelcome(); });
    setTimeout(() => welcome.classList.remove('hidden'), 650);
  }
}

/* First gesture unlocks Web Audio (browser autoplay policy). */
window.addEventListener('pointerdown', function once() {
  audio.init();
  audio.setSfx(ST.S.settings.sound);
  audio.setMusic(ST.S.settings.music);
  window.removeEventListener('pointerdown', once);
}, { once: true });

/* Pause everything when the app goes to the background. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { audio.suspend(); ST.save(); }
  else { audio.resume(); last = performance.now(); }
});

/* Android back button hook — the native shell calls window.PetalPop.back(). */
window.PetalPop = {
  /**
   * Hardware-back handler, called by the Android shell (MainActivity.kt).
   * @returns {boolean} true when the press was consumed (a screen closed or
   *                    the level paused), false when the app should exit.
   */
  back() {
    const open = document.querySelector('.screen:not(.hidden)');
    if (open) {
      if (open.id === 'ad') return true;          // never leave mid-ad
      closeScreens();
      if (mode === 'level') app.pause(false);
      return true;
    }
    if (mode === 'level') { openPause(); app.pause(true); return true; }
    return false;
  },
  version: '1.0.0',
  /** Test/debug surface — used by test/run.mjs, harmless in production. */
  debug: {
    app,
    get board() { return board; },
    get mode() { return mode; },
    get def() { return def; },
    get scroll() { return scroll; },
    start(n) { beginLevel(n || ST.S.level); },
  },
};

boot();
