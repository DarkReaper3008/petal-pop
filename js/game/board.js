/* ============================================================================
   js/game/board.js — the match-3 engine: grid, input, swaps, cascade
   resolution, gravity, obstacles, boosters, particles and juice.

   State machine (phase):
     idle  → waiting for the player
     swap  → two tiles animated toward each other, then validated
     back  → invalid swap returning home (costs nothing)
     clear → matched tiles popping
     fall  → gravity + refill running
     done  → level won or lost
   ========================================================================== */

import { COLS, ROWS, tileValue } from './levels.js';
import { TILES, TILE_KEYS, tileArt, blockArt, paintLeaf, PAL } from '../gfx/sprites.js';
import { clamp, lerp, rnd, roundRect, rgba, haptic } from '../core/util.js';
import { audio } from '../core/audio.js';
import { boosterCount, useBooster } from './state.js';

let UID = 0;
const key = (r, c) => r * COLS + c;
const adjacent = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;

// pastel confetti palette (all code-generated, no external art)
const CONFETTI_COLORS = [PAL.sun, PAL.berry, PAL.leaf, '#ffffff', '#9cc9f0', '#f0eaff', '#ffd9a3'];

export class Board {
  constructor({ ctx, def, hooks }) {
    this.ctx = ctx;
    this.def = def;
    this.hooks = hooks || {};
    this.w = 0; this.h = 0;
    this.t = 0;
    this.paused = false;
    this.reset(def);
  }

  /* ── construction ─────────────────────────────────────────────────────── */
  reset(def) {
    this.def = def || this.def;
    this.grid = Array.from({ length: ROWS }, () => new Array(COLS).fill(null));
    this.blocks = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
    for (const b of this.def.blocks) {
      if (b.r >= 0 && b.r < ROWS && b.c >= 0 && b.c < COLS) this.blocks[b.r][b.c] = b.hp;
    }
    this.score = 0;
    this.moves = this.def.moves;
    this.val = tileValue(this.def.n);      // points per petal at this level
    this.chain = 0;
    this.chainBest = 0;
    this.phase = 'idle';
    this.pt = 0;
    this.sel = null;
    this.press = null;
    this.pressPx = 0;
    this.pressPy = 0;
    this.pressSwiped = false;   // this press already turned into a swipe swap
    this.queuedAction = null;   // swap/tap buffered during animations (flushed on idle)
    this.armed = null;          // booster waiting for a target tile
    this.idleT = 0;
    this.hint = null;
    this.shake = 0;
    this.particles = [];
    this.confetti = [];
    this.floats = [];
    this.waves = [];
    this.banner = null;
    this.specialsMade = 0;
    this.spawnInitial();
    this.hooks.onScore?.(this.score);
    this.hooks.onMoves?.(this.moves);
  }

  layout(w, h) {
    this.w = w; this.h = h;
    const topPad = 96, bottomPad = 104;
    const availH = Math.max(200, h - topPad - bottomPad);
    const cell = Math.floor(Math.min((w - 20) / COLS, availH / ROWS));
    this.cell = cell;
    this.ox = Math.round((w - cell * COLS) / 2);
    this.oy = Math.round(topPad + (availH - cell * ROWS) / 2);
    this.bakeBackdrop();
  }

  /** Level backdrop: a cached sunlit garden page + the board panel and its
   *  72-cell checkerboard, both static and baked into bitmaps. */
  bakeBackdrop() {
    const { ctx, cell, ox, oy } = this;
    const dpr = (ctx && ctx.getTransform && ctx.getTransform().a) || 1;
    const bw = cell * COLS, bh = cell * ROWS;

    const pg = document.createElement('canvas');
    pg.width = Math.max(1, Math.round(this.w * dpr));
    pg.height = Math.max(1, Math.round(this.h * dpr));
    const p = pg.getContext('2d');
    p.scale(dpr, dpr);

    // full-screen garden wash (sun glow + pastel bokeh + corner sprigs)
    const bg = p.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, '#e7f1ff');
    bg.addColorStop(.52, '#f6fbf0');
    bg.addColorStop(1, '#fdf6ec');
    this.bg = bg;
    p.fillStyle = bg;
    p.fillRect(0, 0, this.w, this.h);

    // warm morning sun
    const glow = p.createRadialGradient(this.w * .86, this.h * .1, 6, this.w * .86, this.h * .1, Math.max(this.w, this.h) * .62);
    glow.addColorStop(0, 'rgba(255,247,213,.86)');
    glow.addColorStop(.45, 'rgba(255,247,220,.26)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    p.fillStyle = glow;
    p.fillRect(0, 0, this.w, this.h);

    // soft pastel bokeh
    const blobs = [
      [-10, this.h * .22, 110, 'rgba(205,236,208,.34)'],
      [this.w * .96, this.h * .48, 130, 'rgba(255,226,236,.34)'],
      [this.w * .1, this.h * .88, 120, 'rgba(255,244,209,.4)'],
      [this.w * .92, this.h * .93, 100, 'rgba(220,235,255,.36)'],
    ];
    for (const [x, y, r, col] of blobs) {
      p.fillStyle = col;
      p.beginPath(); p.arc(x, y, r, 0, Math.PI * 2); p.fill();
    }

    // leaf sprigs tucked in the bottom corners
    const sprig = (sx, sy, dir) => {
      p.save();
      p.translate(sx, sy);
      p.scale(dir, 1);
      p.strokeStyle = 'rgba(92,150,112,.4)'; p.lineWidth = 3; p.lineCap = 'round';
      p.beginPath(); p.moveTo(0, 0); p.quadraticCurveTo(26, -22, 52, -40); p.stroke();
      for (let i = 0; i < 3; i++) {
        p.fillStyle = i % 2 ? 'rgba(143,199,154,.5)' : 'rgba(116,181,133,.5)';
        p.save();
        p.translate(12 + i * 15, -9 - i * 10);
        p.rotate(-0.75 - i * .18);
        p.beginPath(); p.ellipse(0, 0, 15, 6, 0, 0, Math.PI * 2); p.fill();
        p.restore();
      }
      p.restore();
    };
    sprig(14, this.h - 18, 1);
    sprig(this.w - 14, this.h - 18, -1);

    this.page = pg;

    // panel + checkerboard baked into one bitmap
    const pad = 14, cw = bw + pad * 2, ch = bh + pad * 2;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(cw * dpr));
    cv.height = Math.max(1, Math.round(ch * dpr));
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);

    // soft drop shadow behind the tray
    g.save();
    g.shadowColor = 'rgba(52,92,70,.22)';
    g.shadowBlur = 22;
    g.shadowOffsetY = 10;
    g.fillStyle = 'rgba(255,255,255,.62)';
    roundRect(g, 4, 4, cw - 8, ch - 8, 28); g.fill();
    g.restore();

    const panelG = g.createLinearGradient(0, 0, 0, ch);
    panelG.addColorStop(0, 'rgba(255,255,255,.72)');
    panelG.addColorStop(1, 'rgba(255,250,242,.60)');
    g.fillStyle = panelG;
    roundRect(g, 0, 0, cw, ch, 28); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 3;
    roundRect(g, 1.5, 1.5, cw - 3, ch - 3, 28); g.stroke();
    g.strokeStyle = 'rgba(95,155,115,.16)'; g.lineWidth = 1.5;
    roundRect(g, 5, 5, cw - 10, ch - 10, 24); g.stroke();

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const mintCell = (r + c) % 2 === 0;
      g.fillStyle = mintCell ? 'rgba(255,255,255,.54)' : 'rgba(224,244,229,.42)';
      roundRect(g, pad + c * cell + 3, pad + r * cell + 3, cell - 6, cell - 6, cell * .22);
      g.fill();
      g.strokeStyle = mintCell ? 'rgba(255,255,255,.55)' : 'rgba(143,199,154,.16)';
      g.lineWidth = 1;
      g.stroke();
    }
    this.backdrop = cv;
    this.backdropAt = { x: ox - pad, y: oy - pad, w: cw, h: ch };
  }

  /* ── helpers ──────────────────────────────────────────────────────────── */
  tileAt(r, c) {
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    return this.grid[r][c];
  }
  cellAt(px, py) {
    const c = Math.floor((px - this.ox) / this.cell);
    const r = Math.floor((py - this.oy) / this.cell);
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    return { r, c };
  }
  centerOf(r, c) {
    return { x: this.ox + (c + 0.5) * this.cell, y: this.oy + (r + 0.5) * this.cell };
  }
  pickType(types) {
    const bag = TILE_KEYS.slice(0, types);
    return bag[(Math.random() * bag.length) | 0];
  }

  /* ── board generation ─────────────────────────────────────────────────── */
  spawnInitial() {
    for (let attempt = 0; attempt < 30; attempt++) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (this.blocks[r][c]) { this.grid[r][c] = null; continue; }
          let type;
          let guard = 0;
          do {
            type = this.pickType(this.def.types);
            guard++;
          } while (
            guard < 24 &&
            ((c >= 2 && this.grid[r][c - 1]?.type === type && this.grid[r][c - 2]?.type === type) ||
             (r >= 2 && this.grid[r - 1][c]?.type === type && this.grid[r - 2][c]?.type === type))
          );
          const t = this.mkTile(type, r, c);
          t.py = r; t.px = c;
          this.grid[r][c] = t;
        }
      }
      if (this.findMoves().length) return;
    }
  }

  mkTile(type, r, c, special = null) {
    return { id: ++UID, type, r, c, px: c, py: r, cleared: false, pop: 0, scale: 1, alpha: 1, special, spawn: 0 };
  }

  /* ── match detection ──────────────────────────────────────────────────── */
  /** Scan rows and columns for runs of 3+. Returns the union of matched cells
   *  plus the individual runs (used to grow special blooms). */
  analyzeMatches() {
    const runs = [];
    const cells = new Set();
    const scan = (dir) => {
      const outer = dir === 'row' ? ROWS : COLS;
      const inner = dir === 'row' ? COLS : ROWS;
      const at = (a, b) => (dir === 'row' ? this.tileAt(a, b) : this.tileAt(b, a));
      for (let a = 0; a < outer; a++) {
        let start = 0;
        for (let b = 1; b <= inner; b++) {
          const prev = at(a, b - 1);
          const cur = b < inner ? at(a, b) : null;
          const same = prev && cur && !prev.cleared && !cur.cleared && prev.type === cur.type;
          if (!same) {
            if (b - start >= 3) {
              const list = [];
              for (let k = start; k < b; k++) {
                const r = dir === 'row' ? a : k, c = dir === 'row' ? k : a;
                list.push({ r, c });
                cells.add(key(r, c));
              }
              const first = this.tileAt(list[0].r, list[0].c);
              runs.push({ dir, type: first ? first.type : null, cells: list, len: list.length });
            }
            start = b;
          }
        }
      }
    };
    scan('row');
    scan('col');
    return { cells, runs };
  }

  findMatches() {
    return this.analyzeMatches().cells;
  }

  /** All legal first moves (used for hints and dead-board detection). */
  findMoves() {
    const moves = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const a = this.grid[r][c];
        if (!a) continue;
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const r2 = r + dr, c2 = c + dc;
          if (r2 >= ROWS || c2 >= COLS) continue;
          const b = this.grid[r2][c2];
          if (!b) continue;
          // a rainbow bloom can be swapped with any neighbour
          if (a.special === 'rainbow' || b.special === 'rainbow') {
            moves.push([{ r, c }, { r: r2, c: c2 }]);
            continue;
          }
          this.swapCells(a, b);
          const ok = this.findMatches().size > 0;
          this.swapCells(a, b);
          if (ok) moves.push([{ r, c }, { r: r2, c: c2 }]);
        }
      }
    }
    return moves;
  }

  swapCells(a, b) {
    const ar = a.r, ac = a.c;
    this.grid[ar][ac] = b;
    this.grid[b.r][b.c] = a;
    a.r = b.r; a.c = b.c;
    b.r = ar; b.c = ac;
  }

  /* ── input ──────────────────────────────────────────────────────────────
     No dead time: swipes fire the moment the finger crosses a small pixel
     threshold (no need to release inside the neighbouring cell), and any
     move made while swap/clear/fall animations are running is BUFFERED by
     tile identity and executed the instant the board settles — inputs are
     never dropped just because an animation is playing. */

  down(px, py) {
    if (this.paused) return;
    // always record the press, even mid-animation, so it can be buffered
    this.press = this.cellAt(px, py);
    this.pressPx = px;
    this.pressPy = py;
    this.pressSwiped = false;
  }

  /** Finger-drag: once the drag passes ~1/3 of a cell, swap that way NOW. */
  move(px, py) {
    if (this.paused || !this.press || this.pressSwiped || this.armed) return;
    const dx = px - this.pressPx, dy = py - this.pressPy;
    const tear = Math.max(16, (this.cell || 40) * 0.32);
    if (Math.hypot(dx, dy) < tear) return;
    const { r, c } = this.press;
    const target = Math.abs(dx) >= Math.abs(dy)
      ? { r, c: c + Math.sign(dx) }
      : { r: r + Math.sign(dy), c };
    if (target.r < 0 || target.r >= ROWS || target.c < 0 || target.c >= COLS) return;
    const ta = this.grid[r]?.[c], tb = this.grid[target.r][target.c];
    if (!ta || !tb) { this.pressSwiped = true; return; }   // blocked cell: swallow this drag
    this.pressSwiped = true;
    if (this.phase === 'idle') this.trySwap({ r, c }, target);
    else this.queuedAction = { type: 'swap', a: ta, b: tb };   // buffered by tile identity
  }

  up(px, py) {
    if (this.paused) return;
    const end = this.cellAt(px, py);
    const start = this.press;
    const swiped = this.pressSwiped;
    this.press = null;
    this.pressSwiped = false;
    if (!end || swiped) return;                 // swipe already fired/buffered in move()
    if (this.phase !== 'idle') {
      // released mid-animation without a move() swipe: buffer it, don't drop it
      if (start && (start.r !== end.r || start.c !== end.c) && adjacent(start, end)) {
        const ta = this.grid[start.r]?.[start.c], tb = this.grid[end.r]?.[end.c];
        if (ta && tb) this.queuedAction = { type: 'swap', a: ta, b: tb };
      } else {
        const tile = this.grid[end.r]?.[end.c];
        if (tile) this.queuedAction = { type: 'tap', tile };
      }
      return;
    }
    if (start && (start.r !== end.r || start.c !== end.c) && adjacent(start, end)) {
      this.trySwap(start, end);
      return;
    }
    this.tap(end);
  }

  /** Pointer cancelled: forget the in-flight press (a buffered action stays). */
  cancelPress() {
    this.press = null;
    this.pressSwiped = false;
  }

  /** Run a buffered swap/tap. Called the moment the board becomes idle. */
  flushQueued() {
    const q = this.queuedAction;
    if (!q || this.phase !== 'idle' || this.paused || this.armed) return;
    this.queuedAction = null;
    if (q.type === 'swap') {
      const { a, b } = q;
      if (!a || !b || a.cleared || b.cleared) return;
      if (this.grid[a.r]?.[a.c] !== a || this.grid[b.r]?.[b.c] !== b) return;  // fell off / replaced
      if (!adjacent({ r: a.r, c: a.c }, { r: b.r, c: b.c })) return;           // drifted apart
      this.trySwap({ r: a.r, c: a.c }, { r: b.r, c: b.c });
    } else if (q.type === 'tap' && q.tile && !q.tile.cleared &&
               this.grid[q.tile.r]?.[q.tile.c] === q.tile) {
      this.tap({ r: q.tile.r, c: q.tile.c });
    }
  }

  tap(cell) {
    if (this.phase !== 'idle') return;
    const tile = this.grid[cell.r][cell.c];

    // ── a booster is armed: apply it to this cell ────────────────────────
    if (this.armed) {
      if (!tile) { audio.sfx('nope'); return; }
      if (this.armed === 'hammer') {
        if (!useBooster('hammer')) { this.armed = null; return; }
        this.armed = null;
        audio.sfx('hammer');
        haptic(30);
        this.banner = { text: 'Petal Hammer!', t: 0 };
        this.beginClear([cell], 1);
      } else if (this.armed === 'rake') {
        if (!useBooster('rake')) { this.armed = null; return; }
        this.armed = null;
        audio.sfx('boost');
        haptic(30);
        this.banner = { text: 'Rainbow Rake!', t: 0 };
        const cells = [];
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
          const t = this.grid[r][c];
          if (t && t.type === tile.type) cells.push({ r, c });
        }
        this.beginClear(cells, 1);
      }
      this.hooks.onBooster?.();
      this.hint = null; this.idleT = 0;
      return;
    }

    // ── plain selection ──────────────────────────────────────────────────
    if (!tile) { this.sel = null; audio.sfx('tap'); return; }
    if (!this.sel) { this.sel = cell; audio.sfx('tap'); haptic(8); return; }
    if (this.sel.r === cell.r && this.sel.c === cell.c) { this.sel = null; audio.sfx('tap'); return; }
    if (adjacent(this.sel, cell)) { this.trySwap(this.sel, cell); return; }
    this.sel = cell; audio.sfx('tap');
  }

  trySwap(a, b) {
    const ta = this.grid[a.r][a.c], tb = this.grid[b.r][b.c];
    if (!ta || !tb) { audio.sfx('nope'); return; }
    this.sel = null;
    this.hint = null; this.idleT = 0;
    this.swapCells(ta, tb);
    this.pair = [ta, tb];
    this.phase = 'swap';
    this.pt = 0;
    audio.sfx('swap');
  }

  /* ── resolution ───────────────────────────────────────────────────────── */
  resolveSwap() {
    const [a, b] = this.pair;
    // ── Rainbow Bloom: swap it with ANY neighbour to clear that colour ────
    if (a.special === 'rainbow' || b.special === 'rainbow') {
      this.moves--;
      this.hooks.onMoves?.(this.moves);
      this.chain = 1;
      this.fireRainbowSwap(a, b);
      return;
    }

    const { cells, runs } = this.analyzeMatches();
    if (!cells.size) {
      // mark both tiles for a Candy Crush style wiggle
      a.wiggle = b.wiggle = 0.3;
      this.swapCells(a, b);              // put them back
      this.phase = 'back';
      this.pt = 0;
      // small shake so the invalid swap is unmistakable
      this.shake = Math.max(this.shake, 4);
      this.banner = { text: 'No match — swap back', t: 0 };
      audio.sfx('nope');
      haptic(18);
      return;
    }
    this.moves--;
    this.hooks.onMoves?.(this.moves);
    this.chain = 1;
    this.beginClearFromMatches(cells, runs);
  }

  /** Turn a swap with a Rainbow Bloom into a big colour clear. */
  fireRainbowSwap(a, b) {
    const cells = [];
    const add = (r, c) => {
      const t = this.tileAt(r, c);
      if (t && !t.cleared) cells.push({ r, c });
    };
    if (a.special === 'rainbow' && b.special === 'rainbow') {
      // double rainbow: clear the whole board
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) add(r, c);
      this.banner = { text: 'Double Rainbow!', t: 0 };
    } else {
      const rainbowTile = a.special === 'rainbow' ? a : b;
      const other = rainbowTile === a ? b : a;
      const targetType = other.type;
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const t = this.grid[r][c];
        if (t && (t.type === targetType || t === rainbowTile)) add(r, c);
      }
      add(other.r, other.c);
      this.banner = { text: 'Rainbow Bloom!', t: 0 };
    }
    this.shake = Math.max(this.shake, 7);
    audio.sfx('rainbow');
    haptic(26);
    for (const { r, c } of cells) {
      const t = this.grid[r][c];
      if (t) {
        t.pop = 0;
        // the rainbow has already done its job — don't let it re-trigger
        if (t.special === 'rainbow') t.special = null;
      }
    }
    this.beginClearWithBonus(cells, 1, this.val * 2);
  }

  beginClearFromSet(set) {
    const cells = [];
    for (const k of set) cells.push({ r: Math.floor(k / COLS), c: k % COLS });
    this.beginClear(cells, this.chain);
  }

  /** Resolve a set of match runs: grow special blooms, then clear the rest. */
  beginClearFromMatches(cells, runs) {
    const spawns = this.planSpecials(runs);
    const clearCells = [];
    for (const k of cells) {
      if (spawns.has(k)) continue;
      clearCells.push({ r: Math.floor(k / COLS), c: k % COLS });
    }
    let spawnBanner = null;
    for (const [k, kind] of spawns) {
      const r = Math.floor(k / COLS), c = k % COLS;
      const t = this.grid[r][c];
      if (!t || t.cleared) continue;
      t.special = kind;
      t.spawn = 1;
      t.wiggle = 0.22;
      spawnBanner = kind === 'rainbow' ? 'Rainbow Bloom!' : kind === 'burst' ? 'Burst Bloom!' : 'Line Bloom!';
      const center = this.centerOf(r, c);
      for (let i = 0; i < 10; i++) {
        const ang = rnd(0, Math.PI * 2), sp = rnd(40, 140);
        this.confetti.push({
          x: center.x, y: center.y,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 40,
          rot: rnd(0, 6.28), vr: rnd(-8, 8),
          size: rnd(4, 8), life: rnd(.5, .9), t: 0,
          color: i % 2 ? PAL.sun : '#ffffff', round: true,
        });
      }
    }
    if (spawnBanner && this.chain <= 1) {
      this.banner = { text: spawnBanner, t: 0 };
      audio.sfx('special');
      haptic(18);
    }
    this.specialsMade += spawns.size;
    this.beginClearWithBonus(clearCells, this.chain, spawns.size * Math.round(this.val * 1.5));
  }

  /** Decide which matched cells grow into special blooms. */
  planSpecials(runs) {
    const spawns = new Map();
    if (!runs || !runs.length) return spawns;
    const rowRuns = runs.filter((r) => r.dir === 'row');
    const colRuns = runs.filter((r) => r.dir === 'col');
    const take = (p, kind) => {
      if (!p) return false;
      const k = key(p.r, p.c);
      if (spawns.has(k)) return false;
      const t = this.tileAt(p.r, p.c);
      if (!t || t.cleared || t.special) return false;
      spawns.set(k, kind);
      return true;
    };
    const swapBonus = (run) => {
      if (!this.pair) return null;
      for (const p of run.cells) {
        if (this.pair.some((q) => q.r === p.r && q.c === p.c)) return p;
      }
      return null;
    };
    const pick = (run) => {
      const candidates = run.cells.filter((p) => {
        const t = this.tileAt(p.r, p.c);
        return t && !t.cleared && !t.special;
      });
      if (!candidates.length) return null;
      return swapBonus(run) || candidates[Math.floor(candidates.length / 2)];
    };

    // 1. L / T intersections → Burst Bloom (3×3 pop)
    for (const rr of rowRuns) {
      if (rr.len < 3) continue;
      for (const cr of colRuns) {
        if (cr.len < 3) continue;
        const shared = rr.cells.find((p) => cr.cells.some((q) => q.r === p.r && q.c === p.c));
        if (shared) take(shared, 'burst');
      }
    }
    // 2. Five in a row → Rainbow Bloom
    for (const run of runs) {
      if (run.len < 5) continue;
      take(swapBonus(run) || pick(run), 'rainbow');
    }
    // 3. Four in a row → line-clearing bloom
    for (const run of runs) {
      if (run.len !== 4) continue;
      take(swapBonus(run) || pick(run), run.dir === 'row' ? 'row' : 'col');
    }
    return spawns;
  }

  /** Expand a clear set through any special blooms caught inside it. */
  expandSpecials(cells, protectedKeys = null) {
    const seen = new Map();
    const queue = [];
    const add = (r, c) => {
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
      const k = key(r, c);
      if (seen.has(k)) return;
      if (protectedKeys && protectedKeys.has(k)) return;
      const t = this.grid[r][c];
      if (!t || t.cleared) return;
      seen.set(k, { r, c });
      queue.push({ r, c });
    };
    for (const p of cells) add(p.r, p.c);
    while (queue.length) {
      const { r, c } = queue.shift();
      const t = this.grid[r][c];
      if (!t || !t.special) continue;
      const kind = t.special;
      if (kind === 'row') {
        for (let cc = 0; cc < COLS; cc++) add(r, cc);
      } else if (kind === 'col') {
        for (let rr = 0; rr < ROWS; rr++) add(rr, c);
      } else if (kind === 'burst') {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) add(r + dr, c + dc);
      } else if (kind === 'rainbow') {
        const types = TILE_KEYS.slice(0, this.def.types);
        const pick = types[(Math.random() * types.length) | 0];
        for (let rr = 0; rr < ROWS; rr++) for (let cc = 0; cc < COLS; cc++) {
          const tt = this.grid[rr][cc];
          if (tt && tt.type === pick) add(rr, cc);
        }
      }
    }
    return [...seen.values()];
  }

  beginClear(cells, chain, bonus = 0) {
    this.beginClearWithBonus(cells, chain, bonus);
  }

  /** Mark cells for removal and start the pop phase. */
  beginClearWithBonus(cells, chain, bonus = 0) {
    let live = cells.filter(({ r, c }) => this.grid[r][c] && !this.grid[r][c].cleared);
    if (!live.length) { this.phase = 'idle'; return; }
    if (live.some(({ r, c }) => this.grid[r][c].special)) {
      live = this.expandSpecials(live);
    }
    if (!live.length) { this.phase = 'idle'; return; }

    const mult = 1 + (chain - 1) * 0.5;
    let gained = Math.round(bonus);
    let hadRainbow = false, hadSpecial = false;
    for (const { r, c } of live) {
      const t = this.grid[r][c];
      if (t.special === 'rainbow') hadRainbow = true;
      else if (t.special) hadSpecial = true;
      if (t.special === 'row') this.waves.push({ kind: 'row', r, c, t: 0, life: .45 });
      else if (t.special === 'col') this.waves.push({ kind: 'col', r, c, t: 0, life: .45 });
      else if (t.special === 'burst') this.waves.push({ kind: 'burst', r, c, t: 0, life: .42 });
      t.cleared = true; t.pop = 0;
      gained += Math.round(this.val * mult * (t.special ? 2 : 1));
      this.burst(r, c, t.type, t.special ? 16 : 7);
    }
    // damaging adjacent mossy stones
    for (const { r, c } of live) {
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const r2 = r + dr, c2 = c + dc;
        if (r2 < 0 || r2 >= ROWS || c2 < 0 || c2 >= COLS) continue;
        if (this.blocks[r2][c2] > 0) {
          this.blocks[r2][c2]--;
          gained += Math.round(this.val * 0.4);
          if (this.blocks[r2][c2] === 0) {
            this.burst(r2, c2, null);
            audio.sfx('pop');
          }
        }
      }
    }

    this.score += gained;
    this.chainBest = Math.max(this.chainBest, chain);
    this.hooks.onScore?.(this.score);
    this.addFloat(this.centerOf(live[0].r, live[0].c), `+${gained}`, chain > 1 ? PAL.sun : '#ffffff');

    if (chain > 1) {
      this.banner = { text: chain >= 4 ? `Garden Cascade ×${chain}!` : `Cascade ×${chain}`, t: 0 };
      this.shake = Math.min(9, 3 + chain);
      audio.chain(chain);
      haptic(15 + chain * 5);
    } else if (hadRainbow || hadSpecial) {
      this.shake = Math.max(this.shake, hadRainbow ? 8 : 5);
      if (hadSpecial) audio.sfx('line');
    } else if (!this.banner || this.banner.t > 0.4) {
      audio.sfx('pop');
    }

    // celebration: confetti burst + haptic for every cleared match
    this.celebrate();
    if (chain <= 1) haptic(10);

    this.phase = 'clear';
    this.pt = 0;
  }

  /** Confetti burst over the board — used on every match break and on win.
   *  Coordinates are in the board's world space (same as the particles). */
  celebrate() {
    const { ox, oy, cell } = this;
    const cx = ox + cell * COLS / 2;
    const cy = oy + cell * ROWS / 2;
    for (let i = 0; i < 26; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(40, 170);
      this.confetti.push({
        x: cx + rnd(-60, 60),
        y: cy + rnd(-30, 30),
        vx: Math.cos(a) * sp,
        vy: rnd(-70, -8),
        rot: rnd(0, Math.PI * 2), vr: rnd(-9, 9),
        size: rnd(5, 11), life: rnd(0.8, 1.4), t: 0,
        color: CONFETTI_COLORS[(rnd(0, CONFETTI_COLORS.length)) | 0],
        round: i % 2 === 1,
      });
    }
  }

  removeCleared() {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = this.grid[r][c];
      if (t && t.cleared) this.grid[r][c] = null;
    }
  }

  /** Column-wise gravity with obstacle-aware segments + refill from above. */
  applyGravity() {
    for (let c = 0; c < COLS; c++) {
      let write = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (this.blocks[r][c]) { write = r - 1; continue; }
        const t = this.grid[r][c];
        if (t) {
          if (write !== r) {
            this.grid[r][c] = null;
            this.grid[write][c] = t;
            t.r = write; t.c = c;
          }
          write--;
        }
      }
      // spawn above the top for whatever is still empty
      let spawnIndex = 0;
      for (let r = write; r >= 0; r--) {
        const type = this.pickType(this.def.types);
        const t = this.mkTile(type, r, c);
        t.px = c;
        t.py = -(1 + spawnIndex++);
        this.grid[r][c] = t;
      }
    }
  }

  shuffleBoard() {
    const tiles = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (this.grid[r][c]) tiles.push(this.grid[r][c]);
    const types = tiles.map((t) => t.type);
    for (let i = types.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [types[i], types[j]] = [types[j], types[i]];
    }
    tiles.forEach((t, i) => {
      t.type = types[i]; t.cleared = false;
      // a shuffle re-rolls the garden — specials don't teleport with the colours
      t.special = null; t.spawn = 0; t.wiggle = 0;
    });
    // guarantee the shuffled board actually has a move
    for (let a = 0; a < 8 && !this.findMoves().length; a++) {
      const m = tiles[(Math.random() * tiles.length) | 0];
      const other = tiles[(Math.random() * tiles.length) | 0];
      if (m && other && m !== other) { const tmp = m.type; m.type = other.type; other.type = tmp; }
    }
    this.banner = { text: 'Seed Toss!', t: 0 };
    this.hint = null; this.idleT = 0;
    const after = this.analyzeMatches();
    if (after.cells.size) { this.chain = 1; this.beginClearFromMatches(after.cells, after.runs); }
  }

  /* ── boosters ─────────────────────────────────────────────────────────── */
  useBooster(kind) {
    if (this.paused || this.phase !== 'idle') return false;
    if (!boosterCount(kind)) { this.hooks.onNeedBooster?.(kind); return false; }

    if (kind === 'moves') {
      useBooster('moves');
      this.moves += 5;
      this.hooks.onMoves?.(this.moves);
      this.banner = { text: '+5 Moves', t: 0 };
      audio.sfx('boost'); haptic(20);
      this.hooks.onBooster?.();
      return true;
    }
    if (kind === 'shuffle') {
      useBooster('shuffle');
      audio.sfx('shuffle'); haptic(20);
      this.shuffleBoard();
      this.hooks.onBooster?.();
      return true;
    }
    // hammer / rake need a target
    this.armed = this.armed === kind ? null : kind;
    audio.sfx('tap');
    this.hooks.onArmed?.(this.armed);
    return true;
  }

  /** Continue after a rewarded ad on the fail screen: +N moves, back to play. */
  revive(extraMoves = 5) {
    this.queuedAction = null;
    this.moves += extraMoves;
    this.phase = 'idle';
    this.pt = 0;
    this.idleT = 0;
    this.chain = 0;
    this.hint = null;
    this.sel = null;
    this.banner = { text: `+${extraMoves} moves!`, t: 0 };
    this.hooks.onMoves?.(this.moves);
    audio.sfx('boost');
  }

  /* ── particles & floating text ────────────────────────────────────────── */
  burst(r, c, type, count = 7) {
    const { x, y } = this.centerOf(r, c);
    const color = type ? TILES[type].base : '#cfd8cd';
    const deep = type ? TILES[type].deep : '#9fb0a4';
    for (let i = 0; i < count; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(70, 260 + count * 14);
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90,
        rot: rnd(0, 6.28), vr: rnd(-9, 9),
        size: rnd(4, 9), life: rnd(.5, .9), t: 0,
        color: i % 3 === 0 ? deep : color,
      });
    }
  }
  addFloat(pos, text, color) {
    this.floats.push({ x: pos.x, y: pos.y, vy: -46, t: 0, life: .95, text, color });
  }

  /* ── update ───────────────────────────────────────────────────────────── */
  update(dt) {
    if (this.paused) return;
    this.t += dt;
    dt = Math.min(dt, 0.05);

    // visual position smoothing (swap + fall both use it)
    const k = Math.min(1, dt * 16);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = this.grid[r][c];
      if (!t) continue;
      t.px += (t.c - t.px) * k;
      t.py += (t.r - t.py) * k;
      if (Math.abs(t.c - t.px) < 0.004) t.px = t.c;
      if (Math.abs(t.r - t.py) < 0.004) t.py = t.r;
      if (t.spawn > 0) t.spawn = Math.max(0, t.spawn - dt * 3.2);
      if (t.cleared) { t.pop = Math.min(1, t.pop + dt * 4.2); t.alpha = 1 - t.pop; t.scale = 1 + t.pop * 0.55; }
    }

    if (this.phase !== 'idle') this.pt += dt;

    switch (this.phase) {
      case 'swap':
        if (this.pt >= 0.15) this.resolveSwap();
        break;
      case 'back':
        if (this.pt >= 0.15) { this.phase = 'idle'; this.idleT = 0; }
        break;
      case 'clear':
        if (this.pt >= 0.22) {
          this.removeCleared();
          this.applyGravity();
          this.phase = 'fall';
          this.pt = 0;
        }
        break;
      case 'fall':
        if (this.pt >= 0.29) {
          const res = this.analyzeMatches();
          if (res.cells.size) {
            this.chain++;
            this.beginClearFromMatches(res.cells, res.runs);
          } else {
            this.chain = 0;
            this.phase = 'idle';
            this.idleT = 0;
            if (!this.findMoves().length) {
              this.banner = { text: 'No moves — shuffling!', t: 0 };
              this.shuffleBoard();
            }
            this.checkEnd();
          }
        }
        break;
      default: break;
    }

    // a swipe/tap buffered during the animations fires IMMEDIATELY on settle
    if (this.phase === 'idle') this.flushQueued();

    // idle → hint after a pause
    if (this.phase === 'idle') {
      this.idleT += dt;
      if (this.idleT > 4.5 && !this.hint) {
        const m = this.findMoves();
        if (m.length) this.hint = m[(Math.random() * m.length) | 0];
      }
    }

    // decay juice
    this.shake = Math.max(0, this.shake - dt * 26);
    // decay wiggle
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = this.grid[r][c];
      if (t && t.wiggle) { t.wiggle = Math.max(0, t.wiggle - dt * 10); }
    }
    if (this.banner) { this.banner.t += dt; if (this.banner.t > 1.25) this.banner = null; }
    for (const p of this.particles) {
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += 620 * dt; p.vx *= 0.985; p.rot += p.vr * dt;
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
    for (const p of this.confetti) {
      p.t += dt;
      p.y += p.vy * dt;
      p.vy += 220 * dt;
      p.vy *= 0.985;
      p.x += p.vx * dt;
      p.vx *= 0.985;
      p.rot += p.vr * dt;
    }
    this.confetti = this.confetti.filter((p) => p.t < p.life);
    for (const f of this.floats) { f.t += dt; f.y += f.vy * dt; f.vy *= 0.94; }
    this.floats = this.floats.filter((f) => f.t < f.life);
    for (const w of this.waves) w.t += dt;
    this.waves = this.waves.filter((w) => w.t < w.life);
  }

  checkEnd() {
    if (this.phase === 'done') return;
    if (this.score >= this.def.target) {
      this.phase = 'done';
      this.banner = { text: 'Level clear!', t: 0 };
      audio.sfx('win');
      this.celebrate();
      haptic(24);
      this.hooks.onWin?.(this.score, this.chainBest);
    } else if (this.moves <= 0) {
      this.phase = 'done';
      audio.sfx('lose');
      this.hooks.onLose?.(this.score);
    }
  }

  /* ── draw ─────────────────────────────────────────────────────────────── */
  draw() {
    const { ctx, cell, ox, oy } = this;
    const bw = cell * COLS, bh = cell * ROWS;
    ctx.save();
    if (this.shake > 0) ctx.translate(rnd(-1, 1) * this.shake, rnd(-1, 1) * this.shake);

    // sunlit garden page (baked bitmap) + panel/checkerboard; overscan so a
    // screen-shake translation never reveals bare canvas at the edges
    if (this.page) {
      ctx.drawImage(this.page, -24, -24, this.w + 48, this.h + 48);
    } else {
      ctx.fillStyle = this.bg;
      ctx.fillRect(-24, -24, this.w + 48, this.h + 48);
    }
    if (this.backdrop) {
      const b = this.backdropAt;
      ctx.drawImage(this.backdrop, b.x, b.y, b.w, b.h);
    }

    // special-bloom energy waves (rows, columns, 3×3 bursts)
    for (const wv of this.waves) {
      const p = wv.t / wv.life;
      const a = (1 - p) * 0.75;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = wv.kind === 'burst' ? 'rgba(255,234,170,.75)' : 'rgba(255,250,231,.82)';
      if (wv.kind === 'row') {
        const y = oy + wv.r * cell;
        const hh = cell * (0.35 + p * 0.65);
        roundRect(ctx, ox + 2, y + (cell - hh) / 2, cell * COLS - 4, hh, cell * 0.3);
        ctx.fill();
      } else if (wv.kind === 'col') {
        const x = ox + wv.c * cell;
        const ww = cell * (0.35 + p * 0.65);
        roundRect(ctx, x + (cell - ww) / 2, oy + 2, ww, cell * ROWS - 4, cell * 0.3);
        ctx.fill();
      } else {
        const { x, y } = this.centerOf(wv.r, wv.c);
        const rr = cell * (0.9 + p * 1.9);
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // obstacles
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (!this.blocks[r][c]) continue;
      const art = blockArt(cell * .92, this.blocks[r][c]);
      ctx.drawImage(art, ox + c * cell + cell * .04, oy + r * cell + cell * .04, cell * .92, cell * .92);
    }

    // hint glow (dual-layer breathing halo)
    if (this.hint && this.phase === 'idle') {
      const wave = 0.5 + Math.sin(this.t * 5) * 0.5;
      for (const cellPos of this.hint) {
        const hx = ox + cellPos.c * cell + 4, hy = oy + cellPos.r * cell + 4, hw = cell - 8, hh = cell - 8;
        ctx.strokeStyle = rgba('#f7c873', 0.25 + wave * 0.35);
        ctx.lineWidth = 7;
        roundRect(ctx, hx, hy, hw, hh, cell * .22);
        ctx.stroke();
        ctx.strokeStyle = rgba('#fff3d6', 0.55 + wave * 0.4);
        ctx.lineWidth = 2.5;
        roundRect(ctx, hx, hy, hw, hh, cell * .22);
        ctx.stroke();
      }
    }

    // finger-down feedback on the pressed cell (instant response, no lag)
    if (this.press && this.phase === 'idle') {
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 4;
      roundRect(ctx, ox + this.press.c * cell + 5, oy + this.press.r * cell + 5, cell - 10, cell - 10, cell * .2);
      ctx.stroke();
    }

    // selection (ring breathes so the picked tile reads at a glance)
    if (this.sel) {
      ctx.strokeStyle = rgba('#ffffff', 0.75 + Math.sin(this.t * 7) * 0.25); ctx.lineWidth = 5;
      roundRect(ctx, ox + this.sel.c * cell + 5, oy + this.sel.r * cell + 5, cell - 10, cell - 10, cell * .2);
      ctx.stroke();
      ctx.strokeStyle = rgba(PAL.leafDeep, .8); ctx.lineWidth = 2;
      roundRect(ctx, ox + this.sel.c * cell + 5, oy + this.sel.r * cell + 5, cell - 10, cell - 10, cell * .2);
      ctx.stroke();
    }

    // armed-booster targeting ring
    if (this.armed) {
      const c = (Math.sin(this.t * 6) + 1) / 2;
      ctx.strokeStyle = rgba('#f7c873', .5 + c * .4);
      ctx.lineWidth = 4; ctx.setLineDash([10, 8]);
      roundRect(ctx, ox - 6, oy - 6, bw + 12, bh + 12, 24);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // tiles (fast path: no save/restore unless the tile is mid-animation)
    const size = cell * .94;
    const artSize = Math.round(size);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = this.grid[r][c];
      if (!t) continue;
      const art = tileArt(t.type, artSize, t.special);
      const x = ox + (t.px + 0.5) * cell;
      const y = oy + (t.py + 0.5) * cell;
      const isSel = this.sel && this.sel.r === t.r && this.sel.c === t.c;
      const glow = t.special ? 1 + Math.sin(this.t * 4.5 + t.id) * 0.045 : 1;
      const spawnPop = t.spawn > 0 ? 1 + t.spawn * 0.28 : 1;
      if (t.alpha === 1 && t.scale === 1 && !t.wiggle && !isSel && glow === 1 && !t.special) {
        ctx.drawImage(art, x - size / 2, y - size / 2, size, size);
      } else {
        ctx.save();
        ctx.globalAlpha = t.alpha;
        ctx.translate(x, y);
        const breathe = isSel ? 1 + Math.sin(this.t * 8) * 0.06 : 1;
        const sc = t.scale * breathe * glow * spawnPop;
        if (sc !== 1) ctx.scale(sc, sc);
        if (t.wiggle) ctx.rotate(t.wiggle);
        ctx.drawImage(art, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
    }

    // particles
    for (const p of this.particles) {
      paintLeaf(ctx, p.x, p.y, p.size, p.color, p.rot, 1 - p.t / p.life);
    }

    // confetti
    for (const p of this.confetti) {
      const a = 1 - p.t / p.life;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size / 2);
      }
      ctx.restore();
    }

    // floating score (pops in with a slight overshoot, then drifts/fades)
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of this.floats) {
      const a = 1 - f.t / f.life;
      const popIn = f.t < 0.16 ? 0.6 + (f.t / 0.16) * 0.55 : 1.15 - Math.min(0.15, (f.t - 0.16) * 0.5);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(popIn, popIn);
      ctx.font = `900 ${Math.round(cell * .34)}px ui-rounded, system-ui, sans-serif`;
      ctx.lineWidth = 5; ctx.strokeStyle = `rgba(60,80,70,${a * .7})`;
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.globalAlpha = a;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }

    // banner
    if (this.banner) {
      const { text, t } = this.banner;
      const a = t < .15 ? t / .15 : t > .95 ? 1 - (t - .95) / .3 : 1;
      const sc = 1 + Math.max(0, .35 - t) * 1.4;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.translate(this.w / 2, this.oy + this.cell * ROWS * 0.42);
      ctx.scale(sc, sc);
      ctx.font = `900 ${Math.round(cell * .55)}px ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(60,80,70,.85)';
      ctx.strokeText(text, 0, 0);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }

    ctx.restore();
  }
}
