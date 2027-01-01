/* ============================================================================
   js/backend/leaderboard.js — the leaderboard view-model.

   Two honest sources:
     • cloud  — live Firebase Firestore rankings (when configured + opted in)
     • local  — the offline/demo board from state.js, clearly labelled local

   If Firebase is unreachable the UI falls back to cached live rows (marked
   offline) or the local board. Fixed NPC rows are never mixed into live boards.
   ========================================================================== */

import { PETALPOP_CONFIG } from '../config.js';
import { S, leaderboard as localLeaderboard } from '../game/state.js';
import {
  firebaseConfigured, ensureAuth, fetchTop, publishScore, resetFirebaseSession,
  friendlyFirebaseError,
} from './firebase.js';

const cache = {};                 // kind -> { rows, you, updatedAt }
let status = 'local';             // local | disabled | loading | live | offline
let error = '';
let dirty = true;
let syncTimer = null;
let publishedUid = '';

function cloudOptIn() { return S.settings.cloud !== false; }

/** True only when Firebase is configured AND the player left cloud sync on. */
export function cloudEnabled() {
  return firebaseConfigured() && cloudOptIn();
}

function localEntry() {
  const stars = Object.values(S.stars || {}).reduce((sum, n) => sum + (Number(n) || 0), 0);
  return {
    name: S.name || 'Friend',
    level: S.level,
    score: S.totalScore,
    ads: S.stats.ads,
    stars,
  };
}

function localView(kind) {
  const rows = localLeaderboard(kind).map((r) => ({ ...r }));
  const key = kind === 'level' ? 'level' : kind === 'score' ? 'score' : 'ads';
  rows.sort((a, b) => b[key] - a[key]);
  let you = null;
  rows.forEach((r, i) => {
    r.rank = i + 1;
    if (r.you) you = r;
  });
  const fallbackStatus = !firebaseConfigured()
    ? 'local'
    : !cloudOptIn()
      ? 'disabled'
      : (status === 'offline' ? 'offline' : status === 'loading' ? 'loading' : 'local');
  return {
    rows,
    you,
    source: 'local',
    status: fallbackStatus,
    error,
    updatedAt: 0,
    configured: firebaseConfigured(),
    cloudOptIn: cloudOptIn(),
  };
}

/**
 * Read the current leaderboard synchronously (safe to call every render).
 * Returns rows, your row, source ('live'|'local'), status and error details.
 */
export function getLeaderboardView(kind = 'level') {
  const live = cache[kind];
  if (live && firebaseConfigured() && cloudOptIn()) {
    return {
      rows: live.rows.map((r) => ({ ...r })),
      you: { ...live.you },
      source: 'live',
      status: status === 'offline' ? 'offline' : 'live',
      error,
      updatedAt: live.updatedAt,
      configured: true,
      cloudOptIn: true,
    };
  }
  return localView(kind);
}

export function leaderboardMeta() {
  return {
    status,
    error,
    configured: firebaseConfigured(),
    cloudOptIn: cloudOptIn(),
    cloudEnabled: cloudEnabled(),
    published: !!publishedUid,
  };
}

/**
 * Push the local save to Firestore (merged with cloud maxima) and fetch the
 * requested board. Never throws: failures set status 'offline' with a message.
 */
export async function refreshLeaderboard(kind = 'level', { forcePublish = false } = {}) {
  if (!firebaseConfigured()) {
    status = 'local'; error = '';
    return getLeaderboardView(kind);
  }
  if (!cloudOptIn()) {
    status = 'disabled'; error = '';
    return getLeaderboardView(kind);
  }

  if (!cache[kind]) status = 'loading';
  let didPublish = false;
  try {
    const auth = await ensureAuth();
    let published = null;
    if (dirty || forcePublish || publishedUid !== auth.uid) {
      published = await publishScore(localEntry());
      publishedUid = auth.uid;
      dirty = false;
      didPublish = true;
    }
    const { rows, uid } = await fetchTop(kind, 50);
    rows.forEach((r, i) => { r.you = r.uid === uid; r.rank = i + 1; });
    const youRow = rows.find((r) => r.you);
    const you = youRow
      ? { ...youRow }
      : {
          ...(published || localEntry()),
          uid,
          you: true,
          rank: null,
        };
    const now = Date.now();
    cache[kind] = { rows, you, updatedAt: now };
    status = 'live';
    error = '';
  } catch (err) {
    if (!didPublish) dirty = true;
    status = 'offline';
    error = friendlyFirebaseError(err);
  }
  return getLeaderboardView(kind);
}

/** Debounced sync used after wins, renames and ad rewards. */
export function requestLeaderboardSync() {
  dirty = true;
  if (!cloudEnabled()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    refreshLeaderboard(lastKnownKind()).catch(() => {});
  }, 700);
}

let lastKind = 'level';
function lastKnownKind() { return lastKind || 'level'; }

/** Called by the UI so background syncs refresh the tab the player last viewed. */
export function rememberLeaderboardKind(kind) {
  lastKind = kind === 'score' || kind === 'ads' ? kind : 'level';
}

/** Refresh every cached live view in the background after a sync. */
export async function refreshAllLeaderboards(kind = 'level') {
  rememberLeaderboardKind(kind);
  return refreshLeaderboard(kind);
}

/** Clear caches + anonymous session (used by tests and Reset). */
export function resetLeaderboardBackend() {
  for (const key of Object.keys(cache)) delete cache[key];
  status = 'local';
  error = '';
  dirty = true;
  publishedUid = '';
  lastKind = 'level';
  clearTimeout(syncTimer);
  syncTimer = null;
  resetFirebaseSession();
}

export { PETALPOP_CONFIG };
