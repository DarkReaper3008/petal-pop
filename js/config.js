/* ============================================================================
   js/config.js — runtime service configuration for Petal Pop.

   Firebase leaderboard is configured for project `petal-pop-3012`.
   Ads have no IDs, so they stay clearly-labelled demo slots (not monetized).

   Privacy / offline build: clear `apiKey` (or set `firebase.enabled = false`)
   to make the game fully offline with the local demo leaderboard and ZERO
   external requests. A `YOUR_…` placeholder also keeps it offline.

   Ads: get approved for Google AdSense, create a display ad unit, and paste
   your ca-pub-… client ID + numeric slot ID below. For rewarded/interstitial
   pop-ups enable H5 Games Ads and set h5GamesAds: true. Details:
   README.md → "Ads & earning".
   ========================================================================== */

const DEFAULTS = {
  firebase: {
    enabled: true,
    apiKey: 'AIzaSyDkRDheN6Fkv6WLFumyFCcz7HTg95c-OxY',
    authDomain: 'petal-pop-3012.firebaseapp.com',
    projectId: 'petal-pop-3012',
    storageBucket: 'petal-pop-3012.firebasestorage.app',
    messagingSenderId: '725118322513',
    appId: '1:725118322513:web:61e47b0eb2ba3f3b5c7570',
    measurementId: 'G-62MC3JVTX0',           // reference only; no Analytics SDK is loaded
    collection: 'leaderboards',              // must match firestore.rules
  },
  ads: {
    enabled: true,
    adsenseClient: 'ca-pub-6975202526257759',   // publisher ID from your AdSense account
    bannerSlot: '8200787434',                    // numeric display ad unit ID (first unit)
    // h5GamesAds: false,                         // uncomment & set true after H5 Games Ads approval
    // secondAdSlot: '9606202598',               // optional second slot ID for a different placement
    showDemoSlots: false,                        // set false so banner hides when no real IDs
    interstitialCooldownMs: 45000,
    privacyPolicyUrl: '',                        // optional URL for your own privacy policy (shown in Settings)
  },
};

function merge(base, extra) {
  const out = { ...base };
  for (const key of Object.keys(base)) {
    if (extra && extra[key] && typeof extra[key] === 'object' && !Array.isArray(extra[key])) {
      out[key] = { ...base[key], ...extra[key] };
    } else if (extra && key in extra) {
      out[key] = extra[key];
    }
  }
  return out;
}

/* Optional runtime override: set window.PETALPOP_CONFIG before loading main.js
   (handy for CI / self-hosted deployments without editing this file). */
const runtime = (typeof window !== 'undefined' && window.PETALPOP_CONFIG) || {};

export const PETALPOP_CONFIG = merge(DEFAULTS, runtime);
