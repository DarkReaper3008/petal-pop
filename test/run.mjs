/* ============================================================================
   test/run.mjs — headless regression run for Petal Pop.
   Boots the real game against a fake DOM/canvas, plays a full level by
   making legal swaps, then exercises the economy (win → unlock, boosters,
   piggy, leaderboards, rewarded ad).
   Usage: npm test   (node test/run.mjs)
   ========================================================================== */

import { install } from './fake-dom.mjs';

const env = install({ width: 360, height: 640, dpr: 2 });

let passed = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failures.push(msg); console.log(`  ✗ ${msg}`); }
}
function section(name) { console.log(`\n${name}`); }

/* ── boot ───────────────────────────────────────────────────────────────── */
section('boot');
await import('../js/main.js');

const PP = globalThis.window.PetalPop;
ok(!!PP, 'window.PetalPop exposed');
ok(PP && PP.version === '1.0.0', 'version hook present');
ok(globalThis.window.__ppErr == null, 'no exception during boot');
ok(env.document.querySelector('#topbar').classList.contains('hidden') === false, 'map top bar visible');
ok(env.document.querySelector('#dock').classList.contains('hidden') === false, 'map dock visible');
ok(PP.debug.mode === 'map', 'starts on the map');

const frames = env.pump(20);
ok(frames > 0, `animation loop runs (${frames} frames pumped)`);
ok(globalThis.window.__ppErr == null, 'no exception while drawing the map');

/** Pump frames until the board settles (the fake clock only advances while
 *  frames actually run, so cascades need real iterations to resolve). */
function settle(b, max = 4000) {
  for (let i = 0; i < max; i++) {
    if (b.phase === 'idle' || b.phase === 'done') return b.phase;
    env.pump(4);
  }
  return b.phase;
}

/* ── level ──────────────────────────────────────────────────────────────── */
section('level lifecycle');
const ST = await import('../js/game/state.js');
const { levelDef, starsForScore } = await import('../js/game/levels.js');

PP.debug.app.startLevel();
ok(PP.debug.mode === 'level', 'level starts');
let board = PP.debug.board;
ok(!!board, 'board created');
ok(board.phase === 'idle', 'board idles waiting for input');
ok(board.moves === board.def.moves, 'full move count at start');
env.pump(10);

/* play legal moves until the level resolves or we run out of budget */
let swaps = 0;
const guardMax = 400;
while (board.phase !== 'done' && swaps < guardMax) {
  if (board.phase === 'idle') {
    const legal = board.findMoves();
    if (!legal.length) break;
    const [a, b] = legal[(Math.random() * legal.length) | 0];
    const p1 = board.centerOf(a.r, a.c);
    const p2 = board.centerOf(b.r, b.c);
    board.down(p1.x, p1.y);
    board.up(p2.x, p2.y);
    swaps++;
  }
  env.pump(24);
}

ok(swaps > 0, `${swaps} legal swaps made`);
ok(board.score > 0, `scoring works (${board.score} pts)`);
ok(board.moves < board.def.moves, `moves are consumed (${board.moves} left)`);
ok(board.chainBest >= 1, `cascade tracking works (best ×${board.chainBest})`);
ok(env.document.querySelector('#hud-level').textContent === String(board.def.n), 'HUD shows the level number');
ok(env.document.querySelector('#score-fill').style.width !== '', 'score bar updated');

/* ── forced win + unlock ────────────────────────────────────────────────── */
section('win flow');
const def1 = levelDef(1);
const stars = starsForScore(def1.star3 + 10, def1);
ok(stars === 3, 'three-star threshold maths');

board.score = def1.target + 40;
board.checkEnd();
ok(board.phase === 'done', 'reaching the target ends the level');

await env.wait(900);                       // level-end screen is on a timer
ok(env.document.querySelector('#scr-result').classList.contains('hidden') === false, 'result screen opened');
ok(ST.S.level === 2, `next level unlocked (level = ${ST.S.level})`);
ok((ST.S.stars[1] || 0) >= 1, 'star recorded for level 1');
ok(ST.S.gold > 300, `coins awarded (${ST.S.gold})`);

/* ── rewarded ad ────────────────────────────────────────────────────────── */
section('rewarded ad');
const adsBefore = ST.S.stats.ads;
const { showRewarded, grantCoins } = await import('../js/game/ads.js');
const rewarded = showRewarded();
await env.wait(5300);
const claim = env.document.querySelector('#ad-claim');
ok(claim.hidden === false, 'claim button appears after the countdown');
claim.click();
ok((await rewarded) === true, 'rewarded ad resolves with a reward');
ok(ST.S.stats.ads === adsBefore + 1, 'ad impression recorded');
const gain = grantCoins(150);
ok(gain >= 150, `streak-boosted coin grant (+${gain})`);

/* ── boosters ───────────────────────────────────────────────────────────── */
section('boosters');
ST.addBooster('hammer', 1);
ST.addBooster('moves', 1);
PP.debug.start(2);
board = PP.debug.board;
env.pump(6);

const movesBefore = board.moves;
ok(board.useBooster('moves') === true, 'extra-moves booster activates');
ok(board.moves === movesBefore + 5, '+5 moves applied');

const before = board.score;
ok(board.useBooster('hammer') === true, 'hammer arms for targeting');
ok(board.armed === 'hammer', 'hammer waits for a tile');
let target = null;
for (let r = 0; r < 9 && !target; r++) for (let c = 0; c < 8; c++) if (board.grid[r][c]) { target = { r, c }; break; }
board.tap(target);
ok(board.armed === null, 'hammer disarmed after use');
ok(board.phase === 'clear', 'hammer starts a clear');
settle(board, 600);
ok(board.score > before, `hammer scored (${board.score - before} pts)`);

ST.addBooster('shuffle', 1);
settle(board, 600);
ok(board.phase === 'idle' || board.phase === 'done', `board settled before shuffling (${board.phase})`);
ok(board.useBooster('shuffle') === true, 'seed-toss shuffle activates');
settle(board, 600);
ok(board.phase === 'idle' || board.phase === 'done', 'board settles after shuffling');

/* ── economy ────────────────────────────────────────────────────────────── */
section('economy');
const goldBefore = ST.S.gold;
const piggyBefore = ST.S.piggy;
ST.piggyAdd(50);
ok(ST.S.piggy === piggyBefore + 50, 'piggy fills from ad coins');
const cracked = ST.piggyCrack();
ok(cracked === piggyBefore + 50 && ST.S.gold === goldBefore + piggyBefore + 50, 'cracking the piggy pays out');
ok(ST.S.piggy === 0, 'piggy empties');

ST.addGold(1000);
const cost = ST.BOOSTERS.rake.price;
const balance = ST.S.gold;
ok(ST.spendGold(cost), 'gold can be spent');
ok(ST.S.gold === balance - cost, 'balance decremented');

const livesBefore = ST.lives();
ST.loseLife();
ok(ST.lives() === livesBefore - 1, 'losing a level costs a life');
ST.addLives(1);
ok(ST.lives() === livesBefore, 'lives refill up to the cap');

/* ── leaderboards ───────────────────────────────────────────────────────── */
section('leaderboards');
for (const kind of ['level', 'score', 'ads']) {
  const rows = ST.leaderboard(kind);
  ok(Array.isArray(rows) && rows.length > 5, `${kind} leaderboard has rows`);
  ok(rows.some((r) => r.you), `${kind} leaderboard includes the player`);
  const sorted = rows.every((r, i) => i === 0 || rows[i - 1][kind === 'level' ? 'level' : kind === 'score' ? 'score' : 'ads'] >= r[kind === 'level' ? 'level' : kind === 'score' ? 'score' : 'ads']);
  ok(sorted, `${kind} leaderboard is sorted`);
}

/* ── persistence ────────────────────────────────────────────────────────── */
section('persistence');
const raw = globalThis.localStorage.getItem('petalpop.v1');
ok(!!raw, 'save written to localStorage');
const parsed = JSON.parse(raw);
ok(parsed.level === ST.S.level && parsed.gold === ST.S.gold, 'save matches in-memory state');
ok(typeof parsed.name === 'string', 'player name stored');

/* ── summary ────────────────────────────────────────────────────────────── */
console.log(`\n${failures.length ? 'FAILURES' : 'ALL GREEN'} — ${passed} passed, ${failures.length} failed`);
if (failures.length) failures.forEach((f) => console.log('  ✗ ' + f));
// exit explicitly: main.js installs a timer-based frame driver that would
// otherwise keep the process alive after the last assertion.
process.exit(failures.length ? 1 : 0);
