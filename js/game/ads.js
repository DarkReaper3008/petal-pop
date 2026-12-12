/* ============================================================================
   js/game/ads.js — the whole ad economy lives here.

   ⚠ SIMULATED ADS: this build ships a placeholder player so the 80/20 economy
   is fully playable and testable with no ad account. To go live, implement
   the three methods of `AdMobAdapter` below with
   `com.google.android.gms:play-services-ads` (Android shell) or the AdMob JS
   SDK (web) — nothing else in the game has to change: every call site uses
   `showRewarded()` / `showInterstitial()`.
   ========================================================================== */

import { $, show, hide, rng } from '../core/util.js';
import { adArt } from '../gfx/sprites.js';
import { audio } from '../core/audio.js';
import { recordAd, streakBonus, piggyAdd } from './state.js';

export const AD_COPY = [
  ['Bloom Gardens', 'Plant · Grow · Relax'],
  ['Petal Café', 'Brew the perfect cup'],
  ['Cloud Keeper', 'Nurture your sky farm'],
  ['Tiny Terrarium', 'Bottle a whole world'],
  ['Honey Hollow', 'Bees need you today'],
];

/** Minimum gap between interstitials so they never stack back to back. */
const INTERSTITIAL_COOLDOWN = 45_000;
let lastInterstitial = 0;

/* ── the adapter ────────────────────────────────────────────────────────── */
export const AdMobAdapter = {
  /** @returns {Promise<boolean>} true when a rewarded ad is ready */
  async loadRewarded() { return true; },
  /** Show it. Resolve true when the user earned the reward. */
  async showRewarded() { return SimulatedPlayer.play('rewarded'); },
  async showInterstitial() { await SimulatedPlayer.play('interstitial'); },
};

/* ── simulated player (also the UI) ─────────────────────────────────────── */
const SimulatedPlayer = {
  play(kind) {
    return new Promise((resolve) => {
      const overlay = $('#ad');
      const art = $('#ad-art');
      const timer = $('#ad-timer');
      const skip = $('#ad-skip');
      const claim = $('#ad-claim');
      const title = $('#ad-title');
      const sub = $('#ad-sub');

      const copy = AD_COPY[(Math.random() * AD_COPY.length) | 0];
      title.textContent = copy[0];
      sub.textContent = copy[1];

      // paint a unique procedural creative per impression
      const c = adArt(360, 270, (Math.random() * 9999) | 0);
      art.width = c.width; art.height = c.height;
      art.getContext('2d').drawImage(c, 0, 0);

      const seconds = kind === 'rewarded' ? 5 : 4;
      let left = seconds;
      timer.textContent = left;
      skip.hidden = false;
      skip.disabled = true;
      skip.textContent = `Skip in ${left}`;
      claim.hidden = true;
      show(overlay);
      audio.init();
      audio.sfx('ad');

      const tick = setInterval(() => {
        left--;
        timer.textContent = Math.max(0, left);
        if (left > 0) { skip.textContent = `Skip in ${left}`; return; }
        clearInterval(tick);
        timer.style.display = 'none';
        if (kind === 'rewarded') {
          // a rewarded ad only pays out when watched to the end
          skip.hidden = true;
          claim.hidden = false;
          audio.sfx('coin');
        } else {
          skip.disabled = false;
          skip.textContent = 'Close';
        }
      }, 1000);

      const finish = (rewarded) => {
        clearInterval(tick);
        hide(overlay);
        timer.style.display = '';
        skip.onclick = null; claim.onclick = null;
        recordAd();                 // every completed impression counts
        resolve(rewarded);
      };

      claim.onclick = () => finish(true);
      skip.onclick = () => finish(false);
    });
  },
};

/* ── public API used by every screen ────────────────────────────────────── */

/**
 * Show a rewarded ad.
 * @param {{title?:string}} [opts]
 * @returns {Promise<boolean>} true if the reward was earned
 */
export async function showRewarded(opts = {}) {
  const ok = await AdMobAdapter.showRewarded(opts);
  return ok;
}

/**
 * Show an interstitial (level end / fail). Respects its own cooldown.
 * @returns {Promise<boolean>} true if an ad actually showed
 */
export async function showInterstitial() {
  const now = Date.now();
  if (now - lastInterstitial < INTERSTITIAL_COOLDOWN) return false;
  lastInterstitial = now;
  await AdMobAdapter.showInterstitial();
  return true;
}

/** Reward helper: applies streak bonus and piggy fill in one place. */
export function grantCoins(base) {
  const amount = Math.round(base * streakBonus());
  piggyAdd(Math.round(amount * 0.25));
  return amount;
}
