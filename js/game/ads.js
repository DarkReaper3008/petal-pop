/* ============================================================================
   js/game/ads.js — the whole ad economy lives here.

   Three modes, chosen from js/config.js:
     • LIVE   — Google AdSense display banner + H5 Games Ads (adBreak/adConfig)
                for rewarded and interstitial pop-ups. Requires your own
                ca-pub-… client ID and (for pop-ups) h5GamesAds: true.
     • DEMO   — no IDs configured: a clearly-labelled demo ad player and demo
                banner so the reward flow stays testable. It earns nothing and
                never pretends to be a real ad.
     • OFF    — ads.enabled = false (or showDemoSlots = false with no IDs).

   Every screen still calls only showRewarded() / showInterstitial(); banner
   placement goes through syncAdBanner(). Rewards are only granted after the
   real SDK reports adViewed(), or after the demo "Claim reward" button.
   ========================================================================== */

import { PETALPOP_CONFIG } from '../config.js';
import { $, show, hide } from '../core/util.js';
import { adArt } from '../gfx/sprites.js';
import { audio } from '../core/audio.js';
import { S, recordAd, streakBonus, piggyAdd } from './state.js';
import { requestLeaderboardSync } from '../backend/leaderboard.js';

export const AD_COPY = [
  ['Bloom Gardens', 'Plant · Grow · Relax'],
  ['Petal Café', 'Brew the perfect cup'],
  ['Cloud Keeper', 'Nurture your sky farm'],
  ['Tiny Terrarium', 'Bottle a whole world'],
  ['Honey Hollow', 'Bees need you today'],
];

/** Fallback if config omits interstitialCooldownMs. */
const DEFAULT_INTERSTITIAL_COOLDOWN = 45_000;
let lastInterstitial = 0;
let initialized = false;
let h5Configured = false;
let scriptPromise = null;
let bannerKey = '';

const adsCfg = () => PETALPOP_CONFIG.ads || {};
const validClient = (v) => /^ca-pub-\d{16}$/.test(String(v || ''));
const validSlot = (v) => /^\d{6,}$/.test(String(v || ''));

/** Snapshot of how ads are configured right now (used by Settings + tests). */
export function adsStatus() {
  const c = adsCfg();
  const enabled = c.enabled !== false;
  const client = enabled && validClient(c.adsenseClient);
  const realBanner = client && validSlot(c.bannerSlot);
  const h5 = client && !!c.h5GamesAds;
  const demo = enabled && c.showDemoSlots !== false && !h5;
  return {
    enabled,
    configured: !!client,
    banner: realBanner,
    h5,
    demo,
    rewarded: h5 ? 'live' : demo ? 'demo' : 'off',
    interstitial: h5 ? 'live' : demo ? 'demo' : 'off',
    label: !enabled ? 'Off'
      : h5 && realBanner ? 'Live: AdSense banner + H5 Games Ads'
      : h5 ? 'Live: H5 Games Ads (banner slot not set)'
      : realBanner ? 'AdSense banner live · pop-ups are clearly-labelled demos'
      : demo ? 'Demo ads (not monetized) · add AdSense IDs in js/config.js'
      : 'Off · add AdSense IDs in js/config.js',
  };
}

/* ── AdSense / H5 Games Ads loader ─────────────────────────────────────── */

function h5ApiReady() {
  return typeof window !== 'undefined' && typeof window.adBreak === 'function';
}

function configureH5() {
  if (!h5ApiReady()) return false;
  try {
    window.adConfig?.({
      preloadAdBreaks: 'on',
      sound: S.settings.sound ? 'on' : 'off',
    });
  } catch (_) { /* noop */ }
  return true;
}

function loadAdSenseScript(client, withH5) {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (withH5 && h5ApiReady()) { configureH5(); return Promise.resolve(true); }
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve) => {
    if (typeof document === 'undefined') { resolve(false); return; }
    const head = document.head || document.body;
    if (!head || typeof document.createElement !== 'function') { resolve(false); return; }

    window.adsbygoogle = window.adsbygoogle || [];
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    if (withH5) {
      if (typeof s.setAttribute === 'function') s.setAttribute('data-ad-frequency-hint', '45s');
      else if (s.dataset) s.dataset.adFrequencyHint = '45s';
    }

    let settled = false;
    const finish = (ok) => { if (!settled) { settled = true; resolve(ok); } };
    s.onerror = () => finish(false);
    s.onload = () => {
      if (!withH5) { finish(true); return; }
      let tries = 0;
      const poll = () => {
        if (h5ApiReady()) { configureH5(); finish(true); return; }
        if (++tries > 60) { finish(false); return; }
        setTimeout(poll, 250);
      };
      poll();
    };
    head.appendChild(s);

    if (withH5) {
      // The API may already be present even before the script's load event.
      let tries = 0;
      const early = () => {
        if (h5ApiReady()) { configureH5(); finish(true); return; }
        if (++tries > 24) return;
        setTimeout(early, 250);
      };
      early();
    }
  });
  return scriptPromise;
}

/* ── live H5 Games Ads adapter ─────────────────────────────────────────── */

function h5Rewarded(opts = {}) {
  return new Promise((resolve) => {
    if (!h5ApiReady()) { resolve(false); return; }
    configureH5();
    let settled = false;
    let viewed = false;
    let safety = null;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (safety) clearTimeout(safety);
      if (ok) { recordAd(); requestLeaderboardSync(); }
      resolve(!!ok);
    };
    safety = setTimeout(() => finish(false), 90_000);
    try {
      window.adBreak({
        type: 'reward',
        name: opts.name || 'petal_pop_reward',
        beforeAd: () => { audio.suspend(); },
        afterAd: () => { audio.resume(); },
        beforeReward: (showAdFn) => { if (typeof showAdFn === 'function') showAdFn(); },
        adViewed: () => { viewed = true; finish(true); },
        adDismissed: () => { finish(false); },
        adBreakDone: () => { finish(viewed); },
      });
    } catch (_) {
      finish(false);
    }
  });
}

function h5Interstitial(name = 'level_end') {
  return new Promise((resolve) => {
    if (!h5ApiReady()) { resolve(false); return; }
    configureH5();
    let settled = false;
    let displayed = false;
    let safety = null;
    const finish = (shown) => {
      if (settled) return;
      settled = true;
      if (safety) clearTimeout(safety);
      if (shown) { recordAd(); requestLeaderboardSync(); }
      resolve(!!shown);
    };
    safety = setTimeout(() => finish(false), 45_000);
    try {
      window.adBreak({
        type: 'next',
        name,
        beforeAd: () => { displayed = true; audio.suspend(); },
        afterAd: () => { audio.resume(); },
        adBreakDone: (info) => {
          const shown = displayed || (info && info.breakStatus === 'viewed');
          finish(shown);
        },
      });
    } catch (_) {
      finish(false);
    }
  });
}

/* ── adapter seam used by every screen ─────────────────────────────────── */

export const AdMobAdapter = {
  /** @returns {Promise<boolean>} true when a rewarded ad is ready */
  async loadRewarded() {
    const st = adsStatus();
    if (st.rewarded === 'live') {
      await loadAdSenseScript(adsCfg().adsenseClient, true);
      return h5ApiReady();
    }
    return st.rewarded === 'demo';
  },
  /** Show it. Resolve true only when the reward was actually earned. */
  async showRewarded(opts = {}) {
    const st = adsStatus();
    if (st.rewarded === 'live') {
      if (!h5ApiReady()) await loadAdSenseScript(adsCfg().adsenseClient, true);
      return h5Rewarded(opts);
    }
    if (st.rewarded === 'demo') return SimulatedPlayer.play('rewarded');
    return false;
  },
  async showInterstitial() {
    const st = adsStatus();
    if (st.interstitial === 'live') {
      if (!h5ApiReady()) await loadAdSenseScript(adsCfg().adsenseClient, true);
      return h5Interstitial();
    }
    if (st.interstitial === 'demo') { await SimulatedPlayer.play('interstitial'); return true; }
    return false;
  },
};

/* ── simulated demo player (clearly labelled, earns nothing) ───────────── */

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
      const badge = $('#ad-badge');
      const note = $('#ad-note');

      const copy = AD_COPY[(Math.random() * AD_COPY.length) | 0];
      if (title) title.textContent = copy[0];
      if (sub) sub.textContent = 'Demo placement · not a real ad';
      if (badge) badge.textContent = 'DEMO AD';
      if (note) note.textContent = 'Demo ad • no advertiser, no revenue. Add your AdSense IDs in js/config.js to serve real ads.';

      // paint a unique procedural creative per impression (demo only)
      const c = adArt(360, 270, (Math.random() * 9999) | 0, copy[0]);
      if (art) {
        art.width = c.width; art.height = c.height;
        art.getContext('2d').drawImage(c, 0, 0);
      }

      const seconds = kind === 'rewarded' ? 5 : 4;
      let left = seconds;
      if (timer) timer.textContent = left;
      if (skip) {
        skip.hidden = false;
        skip.disabled = true;
        skip.textContent = `Skip in ${left}`;
      }
      if (claim) claim.hidden = true;
      if (overlay) show(overlay);
      audio.init();
      audio.sfx('ad');

      const tick = setInterval(() => {
        left--;
        if (timer) timer.textContent = Math.max(0, left);
        if (left > 0) { if (skip) skip.textContent = `Skip in ${left}`; return; }
        clearInterval(tick);
        if (timer) timer.style.display = 'none';
        if (kind === 'rewarded') {
          // a rewarded ad only pays out when claimed after the countdown
          if (skip) skip.hidden = true;
          if (claim) claim.hidden = false;
          audio.sfx('coin');
        } else if (skip) {
          skip.disabled = false;
          skip.textContent = 'Close';
        }
      }, 1000);

      const finish = (rewarded) => {
        clearInterval(tick);
        if (overlay) hide(overlay);
        if (timer) timer.style.display = '';
        if (skip) skip.onclick = null;
        if (claim) claim.onclick = null;
        recordAd();                 // completed demo impression counts in local stats
        requestLeaderboardSync();
        resolve(rewarded);
      };

      if (claim) claim.onclick = () => finish(true);
      if (skip) skip.onclick = () => finish(false);
    });
  },
};

/* ── public API used by every screen ───────────────────────────────────── */

/**
 * Show a rewarded ad (opt-in). Resolves true only if the reward was earned.
 * @param {{title?:string, name?:string}} [opts]
 */
export async function showRewarded(opts = {}) {
  return AdMobAdapter.showRewarded(opts);
}

/** Show an interstitial at a natural break (level end). Respects cooldown. */
export async function showInterstitial() {
  const now = Date.now();
  const cooldown = Number(adsCfg().interstitialCooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN);
  if (now - lastInterstitial < cooldown) return false;
  const st = adsStatus();
  if (st.interstitial === 'off') return false;
  lastInterstitial = now;
  const shown = await AdMobAdapter.showInterstitial();
  return !!shown;
}

/** Reward helper: applies streak bonus and piggy fill in one place. */
export function grantCoins(base) {
  const amount = Math.round(base * streakBonus());
  piggyAdd(Math.round(amount * 0.25));
  return amount;
}

/* ── banner ────────────────────────────────────────────────────────────── */

function escapeAttr(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function mountRealBanner(root, st) {
  const slotEl = $('#ad-banner-slot');
  if (!slotEl) return;
  const c = adsCfg();
  const client = c.adsenseClient;
  const slot = String(c.bannerSlot);
  const key = `real|${client}|${slot}`;
  if (bannerKey === key) return;
  bannerKey = key;
  slotEl.innerHTML = `
    <ins class="adsbygoogle ad-real-unit"
      style="display:block;width:100%;min-height:50px"
      data-ad-client="${escapeAttr(client)}"
      data-ad-slot="${escapeAttr(slot)}"
      data-ad-format="horizontal"
      data-full-width-responsive="true"></ins>`;
  loadAdSenseScript(client, st.h5).then(() => {
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (_) { /* noop */ }
  });
}

function mountDemoBanner(root) {
  const slotEl = $('#ad-banner-slot');
  if (!slotEl) return;
  if (bannerKey === 'demo') return;
  bannerKey = 'demo';
  slotEl.innerHTML = `
    <div class="ad-demo-card">
      <span class="ad-label">Ad</span>
      <span class="ad-demo-bloom" aria-hidden="true"></span>
      <div class="ad-demo-copy">
        <b>Petal Pop</b>
        <small>Demo ad space · not monetized</small>
      </div>
      <span class="ad-demo-tag">Demo</span>
    </div>`;
}

/**
 * Show or hide the banner. Only the map shows it; gameplay stays uncluttered.
 * Real AdSense units are requested only when a valid client + slot are set.
 */
export function syncAdBanner(visible) {
  const root = $('#ad-banner');
  if (!root) return;
  const st = adsStatus();
  const canShow = st.enabled && (st.banner || st.demo);
  const on = !!visible && canShow;
  root.classList.toggle('hidden', !on);
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('has-banner', on);
  }
  if (!on) return;
  if (st.banner) mountRealBanner(root, st);
  else mountDemoBanner(root);
}

/** Configure AdSense once at boot; harmless no-op when unconfigured. */
export function initAds() {
  if (initialized) return adsStatus();
  initialized = true;
  const st = adsStatus();
  if (st.configured) {
    loadAdSenseScript(adsCfg().adsenseClient, st.h5).then((ok) => {
      h5Configured = !!ok && st.h5;
    });
  }
  syncAdBanner(false);
  return st;
}

export function adSoundSync() {
  if (h5Configured && h5ApiReady()) configureH5();
}
