/* ============================================================================
   test/run.mjs — headless regression run for Petal Pop.
   Boots the real game against a fake DOM/canvas, plays a full level by
   making legal swaps, then exercises the economy (win → unlock, boosters,
   piggy, leaderboards, rewarded ad).
   Usage: npm test   (node test/run.mjs)
   ========================================================================== */

import { install } from './fake-dom.mjs';

const env = install({ width: 360, height: 640, dpr: 2 });

/* The shipped config points at the live Firebase project petal-pop-3012;
   tests must stay offline and deterministic, so blank the API key at boot via
   the public runtime override (the production config itself is untouched). */
globalThis.window.PETALPOP_CONFIG = { firebase: { apiKey: '' } };

/* With no API key boot must never touch the network. Spy on fetch before
   main.js is imported to prove it. */
const nativeFetch = globalThis.fetch;
let bootFetchCalls = 0;
globalThis.fetch = (...args) => {
  bootFetchCalls++;
  throw new Error(`unexpected external request: ${args[0]}`);
};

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
ok(bootFetchCalls === 0, 'boot with empty config makes zero network requests');
ok(env.document.querySelector('#ad-banner').classList.contains('hidden') === false, 'demo banner visible on map');
ok(env.document.querySelector('#ad-banner-slot').innerHTML.includes('Demo ad space'), 'unconfigured banner is labelled demo');
ok(env.document.querySelector('#ad-banner-slot').innerHTML.includes('not monetized'), 'demo banner says it is not monetized');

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
/* leave the final move untouched: the win flow below forces a win, and a
   random player that ran out of moves first would end the level as a loss */
while (board.phase !== 'done' && board.moves > 1 && swaps < guardMax) {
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
const { showRewarded, showInterstitial, grantCoins } = await import('../js/game/ads.js');
const rewarded = showRewarded();
ok(env.document.querySelector('#ad-badge').textContent === 'DEMO AD', 'unconfigured ads are labelled DEMO AD');
ok(env.document.querySelector('#ad-note').textContent.includes('no advertiser, no revenue'), 'demo ad states it earns nothing');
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

/* ── power blooms (special pieces) ──────────────────────────────────────── */
section('power blooms');
const { Board } = await import('../js/game/board.js');
const T4 = ['leaf', 'dew', 'acorn', 'flower'];

function bloomBoard() {
  const b = new Board({ ctx: env.document.createElement('canvas').getContext('2d'), def: levelDef(1), hooks: {} });
  b.layout(360, 640);
  // a four-colour diagonal wash has no accidental 3-in-a-row
  for (let r = 0; r < 9; r++) for (let c = 0; c < 8; c++) b.grid[r][c].type = T4[(r + c) % 4];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 8; c++) { b.grid[r][c].special = null; b.grid[r][c].cleared = false; }
  return b;
}
function place(b, list) { for (const [r, c, type] of list) b.grid[r][c].type = type; }
function swapBloom(b, a, c) {
  b.trySwap(a, c);
  for (let i = 0; i < 180 && b.phase === 'swap'; i++) b.update(1 / 60);
}
function specialAt(b, r, c) { return b.grid[r][c] ? b.grid[r][c].special : null; }

{
  const b = bloomBoard();
  // vertical four of a kind, made by swapping the last leaf into the gap
  place(b, [[2, 4, 'leaf'], [3, 4, 'leaf'], [4, 4, 'berry'], [5, 4, 'leaf'], [4, 5, 'leaf']]);
  swapBloom(b, { r: 4, c: 4 }, { r: 4, c: 5 });
  ok(specialAt(b, 4, 4) === 'col', 'four in a row grows a line bloom');
}
{
  const b = bloomBoard();
  // vertical five, swapped into the centre gap
  place(b, [[0, 4, 'acorn'], [1, 4, 'leaf'], [2, 4, 'leaf'], [3, 4, 'berry'],
            [4, 4, 'leaf'], [5, 4, 'leaf'], [3, 5, 'leaf']]);
  swapBloom(b, { r: 3, c: 4 }, { r: 3, c: 5 });
  ok(specialAt(b, 3, 4) === 'rainbow', 'five in a row grows a rainbow bloom');
}
{
  const b = bloomBoard();
  // T-shape: horizontal three and vertical three meeting at (4,3)
  place(b, [[4, 1, 'dew'], [4, 2, 'leaf'], [4, 3, 'berry'], [4, 4, 'leaf'], [4, 5, 'mushroom'],
            [3, 3, 'leaf'], [5, 3, 'leaf'], [6, 3, 'leaf'],
            [3, 2, 'flower'], [3, 4, 'mushroom'], [5, 2, 'acorn'], [5, 4, 'acorn'],
            [6, 2, 'flower'], [6, 4, 'flower'], [2, 3, 'dew'], [7, 3, 'mushroom']]);
  swapBloom(b, { r: 4, c: 3 }, { r: 3, c: 3 });
  ok(specialAt(b, 4, 3) === 'burst', 'L/T match grows a burst bloom');
}
{
  const b = bloomBoard();
  b.grid[4][2].special = 'row';
  b.beginClearWithBonus([{ r: 4, c: 2 }], 1, 0);
  const rowCleared = Array.from({ length: 8 }, (_, c) => b.grid[4][c].cleared).every(Boolean);
  ok(rowCleared && b.waves.length > 0, 'line bloom clears its whole row with a wave');
}
{
  const b = bloomBoard();
  b.grid[2][2].special = 'rainbow';
  b.grid[2][3].type = 'berry';
  let berries = 0;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 8; c++) if (b.grid[r][c].type === 'berry') berries++;
  const movesBeforeBloom = b.moves;
  swapBloom(b, { r: 2, c: 2 }, { r: 2, c: 3 });
  let clearedBerries = 0;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 8; c++) {
    if (b.grid[r][c].cleared && b.grid[r][c].type === 'berry') clearedBerries++;
  }
  ok(berries > 0 && clearedBerries === berries && b.moves === movesBeforeBloom - 1,
    'rainbow swap clears every tile of its partner colour');
}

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

/* ── shop / leaderboard / settings UI ───────────────────────────────────── */
section('ui screens');
const { openShop, openBoard, openSettings, closeScreens } = await import('../js/ui/screens.js');
const { adsStatus, syncAdBanner, AdMobAdapter } = await import('../js/game/ads.js');
// (showRewarded / showInterstitial / grantCoins imported earlier in the ad section)
const { PETALPOP_CONFIG } = await import('../js/config.js');
const {
  resetLeaderboardBackend, refreshLeaderboard, leaderboardMeta, cloudEnabled,
} = await import('../js/backend/leaderboard.js');
const { firebaseConfigured, resetFirebaseSession, friendlyFirebaseError } = await import('../js/backend/firebase.js');
ok(friendlyFirebaseError({ code: 'CONFIGURATION_NOT_FOUND' }).includes('Anonymous sign-in'),
  'missing Firebase Auth config maps to a helpful Anonymous sign-in message');

openShop('boosters');
ok(env.document.querySelector('#scr-shop').classList.contains('hidden') === false, 'shop page opens');
ok(env.document.querySelector('#shop-hero').innerHTML.includes('Fill the piggy'), 'shop has a featured hero offer');
ok(env.document.querySelector('#tab-boosters').innerHTML.includes('data-buy="hammer"'), 'booster cards render buy buttons');
ok(env.document.querySelector('#tab-boosters').innerHTML.includes('demo ad'), 'shop explains rewarded slots are demo ads');
ok(env.document.querySelector('#tab-coins').innerHTML.includes('Demo checkout'), 'coin packs are labelled demo checkouts');
ok(env.document.querySelector('#tab-lives').innerHTML.includes('data-adlife'), 'life refill cards render');
ok(env.document.querySelector('#tab-offers').innerHTML.includes('data-goldoffer="offer_piggy"'), 'bundle cards render');
ok(env.document.querySelector('#tab-offers').innerHTML.includes('data-adoffer="offer_streak"'), 'streak offer renders');

openBoard('level');
ok(env.document.querySelector('#scr-board').classList.contains('hidden') === false, 'leaderboard page opens');
ok(env.document.querySelector('#board-status').innerHTML.includes('Local demo board'), 'board clearly reports local demo mode');
ok(env.document.querySelector('#board-podium').innerHTML.includes('podium-card'), 'leaderboard renders podium cards');
ok(env.document.querySelector('#board-list').innerHTML.includes('lb-row'), 'leaderboard renders ranked rows');
ok(env.document.querySelector('#board-you').innerHTML.includes('Your ledger entry'), 'leaderboard shows your own ledger card');
ok(env.document.querySelector('#board-foot').textContent.includes('Firebase'), 'board footer explains how to go live');
env.document.querySelector('#board-refresh').click();
await env.wait(10);
ok(env.document.querySelector('#board-status').innerHTML.includes('Local demo board'), 'refresh keeps honest local status when unconfigured');

openSettings();
ok(env.document.querySelector('#scr-settings').classList.contains('hidden') === false, 'settings page opens');
ok(env.document.querySelector('#set-cloud-status').textContent.includes('Firebase is not configured'), 'settings explains cloud status');
ok(env.document.querySelector('#set-ad-mode').textContent.includes('Demo ads'), 'settings shows demo ad mode');
ok(env.document.querySelector('#set-sync-now').disabled === true, 'sync button disabled without Firebase');
const cloudToggle = env.document.querySelector('#set-cloud');
cloudToggle.checked = false;
cloudToggle.onchange();
await env.wait(10);
ok(ST.S.settings.cloud === false, 'cloud opt-out is saved');
ok(env.document.querySelector('#set-cloud-status').textContent.includes('Cloud sync is off'), 'settings reflects cloud opt-out');
cloudToggle.checked = true;
await cloudToggle.onchange();
await env.wait(10);
ok(ST.S.settings.cloud === true, 'cloud opt-in can be restored');
closeScreens();

/* ── Firebase backend REST flow (mocked network) ────────────────────────── */
section('firebase leaderboard backend');
resetLeaderboardBackend();
ok(firebaseConfigured() === false, 'Firebase is unconfigured by default');
ok(cloudEnabled() === false, 'cloud sync stays off without config');
ok(PETALPOP_CONFIG.firebase.projectId === 'petal-pop-3012', 'default config targets Firebase project petal-pop-3012');
ok(PETALPOP_CONFIG.firebase.collection === 'leaderboards', 'default collection matches firestore.rules');
PETALPOP_CONFIG.firebase.apiKey = 'YOUR_FIREBASE_API_KEY';
ok(firebaseConfigured() === false, 'placeholder API key does not enable network calls');
PETALPOP_CONFIG.firebase.apiKey = '';

const origFb = { ...PETALPOP_CONFIG.firebase };
const origAds = { ...PETALPOP_CONFIG.ads };
const calls = [];
let failNetwork = false;
const jsonRes = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const docName = (uid) => `projects/petal-pop-test/databases/(default)/documents/leaderboards/${uid}`;
const cloudFields = {
  name: { stringValue: 'CloudGardener' },
  level: { integerValue: '9' },
  score: { integerValue: '90000' },
  ads: { integerValue: '25' },
  stars: { integerValue: '30' },
  updatedAt: { stringValue: '2027-01-01T00:00:00.000Z' },
};
const fernFields = {
  name: { stringValue: 'Fern' },
  level: { integerValue: '24' },
  score: { integerValue: '186400' },
  ads: { integerValue: '128' },
  stars: { integerValue: '48' },
  updatedAt: { stringValue: '2027-01-01T00:00:00.000Z' },
};
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  const method = options.method || 'GET';
  calls.push({ u, method, body: options.body });
  if (failNetwork) throw new TypeError('Failed to fetch');
  if (u.includes('identitytoolkit.googleapis.com')) {
    return jsonRes({ idToken: 'id-token-1', localId: 'uid-player', refreshToken: 'refresh-1', expiresIn: '3600' });
  }
  if (u.includes('securetoken.googleapis.com')) {
    return jsonRes({ id_token: 'id-token-2', refresh_token: 'refresh-1', user_id: 'uid-player', expires_in: '3600' });
  }
  if (u.includes(':runQuery')) {
    return jsonRes([
      { document: { name: docName('fern'), fields: fernFields } },
      { document: { name: docName('uid-player'), fields: cloudFields } },
    ]);
  }
  if (u.includes('/leaderboards/uid-player')) {
    if (method === 'PATCH') {
      const body = JSON.parse(options.body);
      return jsonRes({ name: docName('uid-player'), fields: body.fields });
    }
    return jsonRes({ name: docName('uid-player'), fields: cloudFields });
  }
  return jsonRes({ error: { message: 'NOT_FOUND' } }, 404);
};

PETALPOP_CONFIG.firebase.enabled = true;
PETALPOP_CONFIG.firebase.apiKey = 'test-api-key';
PETALPOP_CONFIG.firebase.projectId = 'petal-pop-test';
PETALPOP_CONFIG.firebase.collection = 'leaderboards';
ok(firebaseConfigured() === true, 'Firebase config enables the backend');

const liveView = await refreshLeaderboard('level');
ok(leaderboardMeta().status === 'live', 'live refresh reaches live status');
ok(liveView.source === 'live' && liveView.status === 'live', 'live board reports source=live');
ok(liveView.rows.length === 2 && liveView.rows[0].name === 'Fern' && liveView.rows[0].rank === 1, 'live rows are ranked');
ok(liveView.rows[1].you === true && liveView.rows[1].rank === 2, 'live board flags the player row');
ok(liveView.you && liveView.you.rank === 2 && liveView.you.name === 'CloudGardener', 'your entry uses the cloud-merged profile');
const patchCall = calls.find((c) => c.method === 'PATCH');
const patchBody = patchCall ? JSON.parse(patchCall.body).fields : {};
ok(patchCall && patchBody.level.integerValue === '9' && patchBody.score.integerValue === '90000',
  'publishing merges with existing cloud maxima');
const authCall = calls.find((c) => c.u.includes('identitytoolkit'));
ok(!!authCall && JSON.parse(authCall.body).returnSecureToken === true, 'anonymous Firebase auth uses Identity Toolkit');
ok(calls.some((c) => c.u.includes(':runQuery') && c.body.includes('"fieldPath":"level"')), 'leaderboard query orders by metric');
ok(!!authCall && authCall.u.includes('key=test-api-key'), 'configured requests carry the API key');

const titleCallsBefore = calls.length;
const scoreView = await refreshLeaderboard('score');
ok(leaderboardMeta().status === 'live' && scoreView.rows.length === 2, 'second metric loads live');
ok(calls.slice(titleCallsBefore).some((c) => c.u.includes(':runQuery') && c.body.includes('"fieldPath":"score"')), 'score board queries score field');

failNetwork = true;
const offlineCached = await refreshLeaderboard('level');
ok(offlineCached.status === 'offline' && offlineCached.source === 'live' && offlineCached.rows.length === 2,
  'offline refresh keeps the cached live board');
ok(String(offlineCached.error).includes('No connection'), 'offline error is human-friendly');

resetLeaderboardBackend();
const offlineLocal = await refreshLeaderboard('level');
ok(offlineLocal.status === 'offline' && offlineLocal.source === 'local', 'offline without cache falls back to local board');
ok(leaderboardMeta().error === 'No connection', 'offline status exposes friendly error');

failNetwork = false;
const recovered = await refreshLeaderboard('ads');
ok(recovered.status === 'live' && recovered.source === 'live', 'backend recovers when network returns');
ok(calls.some((c) => c.u.includes(':runQuery') && c.body.includes('"fieldPath":"ads"')), 'ads board queries ads field');

// Cloud opt-out must make zero requests.
resetLeaderboardBackend();
ST.setSetting('cloud', false);
const callsBeforeOptOut = calls.length;
const optedOut = await refreshLeaderboard('level');
ok(optedOut.status === 'disabled' && optedOut.source === 'local', 'cloud opt-out returns local board');
ok(calls.length === callsBeforeOptOut, 'cloud opt-out makes no network requests');
ok(cloudEnabled() === false && leaderboardMeta().cloudOptIn === false, 'cloud opt-out is reflected in metadata');

ST.setSetting('cloud', true);
resetLeaderboardBackend();
resetFirebaseSession();
Object.assign(PETALPOP_CONFIG.firebase, origFb);
ok(firebaseConfigured() === false, 'restored empty config disables Firebase');

/* ── ads config: live H5 Games Ads + AdSense contract ───────────────────── */
section('ads configuration');
const defaultAds = adsStatus();
ok(defaultAds.rewarded === 'demo' && defaultAds.interstitial === 'demo', 'default ads resolve to demo mode');
ok(defaultAds.banner === false && defaultAds.h5 === false, 'default ads have no real network units');
ok(defaultAds.label.includes('not monetized'), 'default ad label says not monetized');
syncAdBanner(true);
ok(env.document.querySelector('#ad-banner').classList.contains('hidden') === false, 'demo banner toggles on');
syncAdBanner(false);
ok(env.document.querySelector('#ad-banner').classList.contains('hidden') === true, 'demo banner toggles off');

PETALPOP_CONFIG.ads.adsenseClient = 'ca-pub-1234567890123456';
PETALPOP_CONFIG.ads.bannerSlot = '1234567890';
PETALPOP_CONFIG.ads.h5GamesAds = true;
PETALPOP_CONFIG.ads.interstitialCooldownMs = 0;
let adConfigCalls = 0;
const adBreakCalls = [];
globalThis.window.adConfig = () => { adConfigCalls++; };
globalThis.window.adBreak = (opts) => {
  adBreakCalls.push(opts);
  if (typeof opts.beforeAd === 'function') opts.beforeAd();
  if (opts.type === 'reward') {
    if (typeof opts.beforeReward === 'function') opts.beforeReward(() => {});
    if (typeof opts.adViewed === 'function') opts.adViewed();
  }
  if (typeof opts.afterAd === 'function') opts.afterAd();
  if (typeof opts.adBreakDone === 'function') opts.adBreakDone({ breakStatus: 'viewed' });
};
const liveAds = adsStatus();
ok(liveAds.rewarded === 'live' && liveAds.banner === true && liveAds.h5 === true, 'valid IDs enable live ads');
ok(liveAds.label.includes('AdSense banner') && liveAds.label.includes('H5 Games Ads'), 'live ad label names real integrations');
ok((await AdMobAdapter.loadRewarded()) === true, 'live rewarded ad reports ready when H5 API exists');

const adsCountBeforeLive = ST.S.stats.ads;
const liveRewardedOk = await showRewarded();
ok(liveRewardedOk === true, 'H5 rewarded ad resolves after adViewed');
ok(adBreakCalls.some((c) => c.type === 'reward'), 'rewarded placement calls adBreak({type:"reward"})');
ok(adConfigCalls > 0, 'H5 adConfig is configured');
ok(ST.S.stats.ads === adsCountBeforeLive + 1, 'viewed H5 ad counts as an impression');

const liveInterstitialOk = await showInterstitial();
ok(liveInterstitialOk === true, 'H5 interstitial resolves after display');
ok(adBreakCalls.some((c) => c.type === 'next'), 'interstitial placement calls adBreak({type:"next"})');
ok(ST.S.stats.ads === adsCountBeforeLive + 2, 'shown H5 interstitial counts as an impression');

syncAdBanner(true);
const slotHtml = env.document.querySelector('#ad-banner-slot').innerHTML;
ok(slotHtml.includes('adsbygoogle') && slotHtml.includes('data-ad-client="ca-pub-1234567890123456"'),
  'real banner mounts an AdSense unit with configured client');
ok(slotHtml.includes('data-ad-slot="1234567890"'), 'real banner uses the configured slot ID');

delete globalThis.window.adBreak;
delete globalThis.window.adConfig;
Object.assign(PETALPOP_CONFIG.ads, origAds);
syncAdBanner(false);
ok(adsStatus().rewarded === 'demo', 'restoring config returns to demo ads');
globalThis.fetch = nativeFetch;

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
