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
    this.banner = null;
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

  /** Level backdrop: a cached sky→cream wash (the canvas is opaque, so this
   *  also replaces whatever the map left behind) + the board panel and its
   *  72-cell checkerboard, which are static and used to be re-pathed every frame. */
  bakeBackdrop() {
    const { ctx, cell, ox, oy } = this;
    const dpr = ctx.getTransform().a || 1;
    const bw = cell * COLS, bh = cell * ROWS;

    // full-screen wash
    const bg = ctx.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, '#e9f1ff');
    bg.addColorStop(.55, '#f7fbf4');
    bg.addColorStop(1, '#fdf7ef');
    this.bg = bg;

    // panel + checkerboard baked into one bitmap
    const pad = 12, cw = bw + pad * 2, ch = bh + pad * 2;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(cw * dpr));
    cv.height = Math.max(1, Math.round(ch * dpr));
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);

    g.fillStyle = 'rgba(255,255,255,.42)';
    roundRect(g, 0, 0, cw, ch, 26); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 3;
    roundRect(g, 1.5, 1.5, cw - 3, ch - 3, 26); g.stroke();

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      g.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,.30)' : 'rgba(255,255,255,.14)';
      roundRect(g, pad + c * cell + 3, pad + r * cell + 3, cell - 6, cell - 6, cell * .22);
      g.fill();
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

  mkTile(type, r, c) {
    return { id: ++UID, type, r, c, px: c, py: r, cleared: false, pop: 0, scale: 1, alpha: 1 };
  }

  /* ── match detection ──────────────────────────────────────────────────── */
  findMatches() {
    const out = new Set();
    // horizontal
    for (let r = 0; r < ROWS; r++) {
      let start = 0;
      for (let c = 1; c <= COLS; c++) {
        const a = this.tileAt(r, c - 1);
        const b = c < COLS ? this.tileAt(r, c) : null;
        const same = a && b && !a.cleared && !b.cleared && a.type === b.type;
        if (!same) {
          if (c - start >= 3) for (let k = start; k < c; k++) out.add(key(r, k));
          start = c;
        }
      }
    }
    // vertical
    for (let c = 0; c < COLS; c++) {
      let start = 0;
      for (let r = 1; r <= ROWS; r++) {
        const a = this.tileAt(r - 1, c);
        const b = r < ROWS ? this.tileAt(r, c) : null;
        const same = a && b && !a.cleared && !b.cleared && a.type === b.type;
        if (!same) {
          if (r - start >= 3) for (let k = start; k < r; k++) out.add(key(k, c));
          start = r;
        }
      }
    }
    return out;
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
    const matches = this.findMatches();
    if (!matches.size) {
      const [a, b] = this.pair;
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
    this.beginClearFromSet(matches);
  }

  beginClearFromSet(set) {
    const cells = [];
    for (const k of set) cells.push({ r: Math.floor(k / COLS), c: k % COLS });
    this.beginClear(cells, this.chain);
  }

  /** Mark cells for removal and start the pop phase. */
  beginClear(cells, chain) {
    const live = cells.filter(({ r, c }) => this.grid[r][c] && !this.grid[r][c].cleared);
    if (!live.length) { this.phase = 'idle'; return; }

    const mult = 1 + (chain - 1) * 0.5;
    let gained = 0;
    for (const { r, c } of live) {
      const t = this.grid[r][c];
      t.cleared = true; t.pop = 0;
      gained += Math.round(this.val * mult);
      this.burst(r, c, t.type);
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
    } else {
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
    tiles.forEach((t, i) => { t.type = types[i]; t.cleared = false; });
    // guarantee the shuffled board actually has a move
    for (let a = 0; a < 8 && !this.findMoves().length; a++) {
      const m = tiles[(Math.random() * tiles.length) | 0];
      const other = tiles[(Math.random() * tiles.length) | 0];
      if (m && other && m !== other) { const tmp = m.type; m.type = other.type; other.type = tmp; }
    }
    this.banner = { text: 'Seed Toss!', t: 0 };
    this.hint = null; this.idleT = 0;
    if (this.findMatches().size) { this.chain = 1; this.beginClearFromSet(this.findMatches()); }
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
  burst(r, c, type) {
    const { x, y } = this.centerOf(r, c);
    const color = type ? TILES[type].base : '#cfd8cd';
    const deep = type ? TILES[type].deep : '#9fb0a4';
    for (let i = 0; i < 7; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(70, 260);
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
          const matches = this.findMatches();
          if (matches.size) {
            this.chain++;
            this.beginClearFromSet(matches);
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

    // backdrop wash (cached gradient) + baked panel/checkerboard
    ctx.fillStyle = this.bg;
    ctx.fillRect(-24, -24, this.w + 48, this.h + 48);
    if (this.backdrop) {
      const b = this.backdropAt;
      ctx.drawImage(this.backdrop, b.x, b.y, b.w, b.h);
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
      const art = tileArt(t.type, artSize);
      const x = ox + (t.px + 0.5) * cell;
      const y = oy + (t.py + 0.5) * cell;
      const isSel = this.sel && this.sel.r === t.r && this.sel.c === t.c;
      if (t.alpha === 1 && t.scale === 1 && !t.wiggle && !isSel) {
        ctx.drawImage(art, x - size / 2, y - size / 2, size, size);
      } else {
        ctx.save();
        ctx.globalAlpha = t.alpha;
        ctx.translate(x, y);
        const breathe = isSel ? 1 + Math.sin(this.t * 8) * 0.06 : 1;
        if (t.scale !== 1 || isSel) ctx.scale(t.scale * breathe, t.scale * breathe);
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
