/* ============================================================================
   js/game/state.js — single source of truth for progress + economy.
   Everything persists to localStorage under one key; call save() after any
   mutation (the helpers below already do it for you).
   ========================================================================== */

import { store, todayKey, clamp } from '../core/util.js';

export const SAVE_KEY = 'petalpop.v1';
export const MAX_LIVES = 5;
export const LIFE_MS = 30 * 60 * 1000;      // one life back every 30 minutes
export const PIGGY_CAP = 500;

/* ── boosters ───────────────────────────────────────────────────────────── */
export const BOOSTERS = {
  hammer: { name: 'Petal Hammer', icon: 'hammer', price: 220, desc: 'Crush a single tile. Costs no move.' },
  shuffle:{ name: 'Seed Toss',    icon: 'shuffle', price: 160, desc: 'Reshuffle the whole board.' },
  moves:  { name: 'Extra Breeze', icon: 'moves',  price: 260, desc: 'Instantly gain +5 moves.' },
  rake:   { name: 'Rainbow Rake', icon: 'rake',   price: 320, desc: 'Clear every tile of one colour.' },
};
export const BOOSTER_KEYS = Object.keys(BOOSTERS);

/* ── shop catalog (ads are deliberately 4× more generous than gold) ─────── */
export const CATALOG = {
  boosters: BOOSTER_KEYS.map((k) => ({ id: k, ...BOOSTERS[k], kind: 'booster' })),
  coins: [
    { id: 'ad_coin',   kind: 'ad',    coins: 150, label: 'Watch an ad', sub: 'Instant · no purchase' },
    { id: 'pack_s',    kind: 'iap',   coins: 500,  price: '$0.99',  sub: 'Starter pouch' },
    { id: 'pack_m',    kind: 'iap',   coins: 1400, price: '$2.99',  sub: 'Best small value', bonus: 200 },
    { id: 'pack_l',    kind: 'iap',   coins: 3200, price: '$4.99',  sub: 'Meadow sack', bonus: 800 },
    { id: 'pack_xl',   kind: 'iap',   coins: 7000, price: '$9.99',  sub: 'Harvest crate', bonus: 2500 },
  ],
  lives: [
    { id: 'life_ad', kind: 'ad',   lives: 1, label: 'Watch an ad', sub: 'Refill one life' },
    { id: 'life_1',  kind: 'gold', lives: 1, price: 300,  sub: 'One life' },
    { id: 'life_5',  kind: 'gold', lives: 5, price: 1200, sub: 'Full refill — save 300' },
    { id: 'life_x',  kind: 'ad',   lives: 5, label: 'Watch 3 ads', sub: 'Full refill, free', ads: 3 },
  ],
  offers: [
    { id: 'offer_piggy', kind: 'gold', price: 800,  sub: 'Crack the piggy now, keep all the coins', feature: true },
    { id: 'offer_streak',kind: 'ad',   sub: 'Watch an ad to keep today’s streak alive', label: 'Keep streak' },
    { id: 'offer_rake',  kind: 'gold', price: 600,  sub: '3× Rainbow Rake bundle', bundle: ['rake', 'rake', 'rake'] },
    { id: 'offer_mix',   kind: 'gold', price: 540,  sub: 'Hammer + Seed Toss + Extra Breeze', bundle: ['hammer', 'shuffle', 'moves'] },
  ],
};

/* ── leaderboard NPCs (fixed, deterministic — they are flavour) ─────────── */
const NPC = [
  { name: 'Fern',   level: 24, score: 186400, ads: 128 },
  { name: 'Maple',  level: 21, score: 152300, ads: 96 },
  { name: 'Willow', level: 18, score: 128900, ads: 240 },
  { name: 'Birch',  level: 16, score: 104500, ads: 41 },
  { name: 'Cedar',  level: 14, score: 91200,  ads: 173 },
  { name: 'Ivy',    level: 12, score: 74800,  ads: 12 },
  { name: 'Rowan',  level: 10, score: 61100,  ads: 58 },
  { name: 'Sage',   level: 8,  score: 45300,  ads: 33 },
  { name: 'Clover', level: 6,  score: 32700,  ads: 77 },
  { name: 'Hazel',  level: 4,  score: 19400,  ads: 5  },
];

/* ── default save ───────────────────────────────────────────────────────── */
function fresh() {
  return {
    name: 'Friend',
    gold: 300,
    lives: MAX_LIVES,
    lifeClock: 0,                       // ms accumulated toward the next life
    level: 1,                           // highest unlocked level
    stars: {},                          // { [level]: 0..3 }
    best: {},                           // { [level]: score }
    totalScore: 0,
    boosters: { hammer: 1, shuffle: 1, moves: 0, rake: 0 },
    piggy: 0,
    stats: { ads: 0, sessions: 0, wins: 0, fails: 0, bestChain: 0 },
    streak: { day: '', count: 0 },
    settings: { sound: true, music: true, haptics: true, cloud: true },
  };
}

export let S = Object.assign(fresh(), store.get(SAVE_KEY, {}));
// heal any shape drift from older/newer saves
S = { ...fresh(), ...S };
S.stats = { ...fresh().stats, ...S.stats };
S.streak = { ...fresh().streak, ...S.streak };
S.settings = { ...fresh().settings, ...S.settings };
S.boosters = { ...fresh().boosters, ...S.boosters };

export function save() { store.set(SAVE_KEY, S); }

/* ── gold ───────────────────────────────────────────────────────────────── */
export function addGold(n) { S.gold = Math.max(0, Math.round(S.gold + n)); save(); return S.gold; }
export function spendGold(n) {
  if (S.gold < n) return false;
  S.gold -= n; save(); return true;
}

/* ── lives ──────────────────────────────────────────────────────────────── */
/** Current lives, with passive regen folded in (never mutates past the cap). */
export function lives() {
  if (S.lives >= MAX_LIVES) { S.lifeClock = 0; return MAX_LIVES; }
  S.lifeClock += 0;                       // clock is advanced by tickLives()
  return clamp(S.lives, 0, MAX_LIVES);
}
export function tickLives(dtMs) {
  if (S.lives >= MAX_LIVES) { S.lifeClock = 0; return 0; }
  S.lifeClock += dtMs;
  let gained = 0;
  while (S.lifeClock >= LIFE_MS && S.lives < MAX_LIVES) {
    S.lifeClock -= LIFE_MS; S.lives++; gained++;
  }
  if (gained) save();
  return gained;
}
export function nextLifeIn() {
  if (S.lives >= MAX_LIVES) return 0;
  return Math.max(0, LIFE_MS - S.lifeClock);
}
export function addLives(n) {
  const before = S.lives;
  S.lives = clamp(S.lives + n, 0, MAX_LIVES);
  if (S.lives === MAX_LIVES) S.lifeClock = 0;
  save();
  return S.lives - before;
}
export function loseLife() {
  S.lives = Math.max(0, S.lives - 1);
  S.lifeClock = 0;
  save();
  return S.lives;
}

/* ── boosters ───────────────────────────────────────────────────────────── */
export const boosterCount = (k) => S.boosters[k] || 0;
export function addBooster(k, n = 1) {
  S.boosters[k] = Math.max(0, (S.boosters[k] || 0) + n);
  save(); return S.boosters[k];
}
export function useBooster(k) {
  if (!S.boosters[k]) return false;
  S.boosters[k]--; save(); return true;
}
export function buyBooster(k) {
  const def = BOOSTERS[k];
  if (!def || !spendGold(def.price)) return false;
  addBooster(k, 1);
  return true;
}

/* ── piggy bank ─────────────────────────────────────────────────────────── */
export function piggyAdd(n = 50) {
  S.piggy = clamp(S.piggy + n, 0, PIGGY_CAP); save(); return S.piggy;
}
export function piggyCrack() {
  const got = S.piggy;
  S.piggy = 0; save();
  if (got) addGold(got);
  return got;
}

/* ── ad streak (daily) ──────────────────────────────────────────────────── */
export function touchStreak() {
  const today = todayKey();
  if (S.streak.day === today) return S.streak.count;
  const yest = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  S.streak.count = S.streak.day === yest ? S.streak.count + 1 : 1;
  S.streak.day = today; save();
  return S.streak.count;
}
/** Reward multiplier that grows with consecutive ad days (max +35%). */
export const streakBonus = () => 1 + Math.min(S.streak.count, 7) * 0.05;

/* ── ads ────────────────────────────────────────────────────────────────── */
export function recordAd() {
  S.stats.ads++;
  touchStreak();
  save();
  return S.stats.ads;
}

/* ── levels ─────────────────────────────────────────────────────────────── */
export const isUnlocked = (n) => n <= S.level;
export const starsFor = (n) => S.stars[n] || 0;
export const bestFor  = (n) => S.best[n] || 0;

/**
 * Commit a finished level.
 * @returns {{reward:number, firstWin:boolean, stars:number, unlocked:number}}
 */
export function completeLevel(n, score, stars, def) {
  const firstWin = stars > 0 && !(S.stars[n] > 0);
  const prevStars = S.stars[n] || 0;
  S.stars[n] = Math.max(prevStars, stars);
  S.best[n] = Math.max(S.best[n] || 0, score);
  S.totalScore += score;
  S.stats.wins++;
  S.stats.bestChain = Math.max(S.stats.bestChain, score.__chain || 0);

  let reward = 0;
  if (firstWin) {
    reward = def.reward + stars * 25;
    addGold(reward);
    if (n + 1 > S.level) S.level = n + 1;   // unlock the next node
  } else {
    reward = Math.round(def.reward * 0.25);
    addGold(reward);
  }
  save();
  return { reward, firstWin, stars: S.stars[n], unlocked: S.level };
}

export function failLevel(n) { S.stats.fails++; save(); }

/* ── leaderboard ────────────────────────────────────────────────────────── */
export function leaderboard(kind = 'level') {
  const you = { name: S.name || 'Friend', level: S.level, score: S.totalScore, ads: S.stats.ads, you: true };
  const rows = [...NPC.map((n) => ({ ...n })), you];
  const key = kind === 'level' ? 'level' : kind === 'score' ? 'score' : 'ads';
  rows.sort((a, b) => b[key] - a[key]);
  return rows;
}

/* ── settings ───────────────────────────────────────────────────────────── */
export function rename(name) {
  S.name = (name || '').trim().slice(0, 16) || 'Friend';
  save(); return S.name;
}
export function setSetting(key, value) { S.settings[key] = value; save(); }

export function resetAll() {
  const freshState = fresh();
  Object.keys(S).forEach((k) => delete S[k]);
  Object.assign(S, freshState);
  save();
}
