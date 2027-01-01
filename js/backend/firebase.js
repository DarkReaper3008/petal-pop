/* ============================================================================
   js/backend/firebase.js — tiny Firebase REST client (no SDK, no npm deps).

   Uses two Google REST APIs with fetch:
     • Identity Toolkit — anonymous sign-in + refresh token
     • Cloud Firestore  — one document per player in `leaderboards/{uid}`

   This keeps Petal Pop a plain static ES-module site. When PETALPOP_CONFIG
   .firebase is empty, not a single network request is made.
   ========================================================================== */

import { PETALPOP_CONFIG } from '../config.js';
import { store } from '../core/util.js';

const SESSION_KEY = 'petalpop.firebase.session.v1';
const IDENTITY = 'https://identitytoolkit.googleapis.com/v1';
const SECURE_TOKEN = 'https://securetoken.googleapis.com/v1';
const FIRESTORE = 'https://firestore.googleapis.com/v1';

let memSession = null;

function fb() { return PETALPOP_CONFIG.firebase || {}; }

function placeholder(v) {
  const s = String(v || '').trim();
  return !s || /^YOUR_|YOUR_FIREBASE|^<|placeholder|changeme|XXXX/i.test(s);
}

export function firebaseConfigured() {
  const c = fb();
  return c.enabled !== false && !placeholder(c.apiKey) && !placeholder(c.projectId);
}

export function firebaseProjectId() { return fb().projectId || ''; }

function collectionId() { return fb().collection || 'leaderboards'; }

function loadSession() {
  if (memSession) return memSession;
  memSession = store.get(SESSION_KEY, null);
  return memSession;
}

function saveSession(session) {
  memSession = session;
  if (session) store.set(SESSION_KEY, session);
  else store.del(SESSION_KEY);
}

/** Test/helper hook: forget the cached anonymous session. */
export function resetFirebaseSession() {
  memSession = null;
  store.del(SESSION_KEY);
}

async function requestJson(url, options, label) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (_) {
    const e = new Error(`${label}: network unavailable`);
    e.code = 'NETWORK';
    throw e;
  }
  let data = null;
  try { data = await res.json(); } catch (_) { data = null; }
  if (!res.ok) {
    const raw = data && data.error
      ? (typeof data.error === 'string' ? data.error : (data.error.message || ''))
      : '';
    const e = new Error(`${label}: ${raw || `HTTP ${res.status}`}`);
    e.status = res.status;
    e.code = raw;
    throw e;
  }
  return data;
}

/* ── anonymous auth ─────────────────────────────────────────────────────── */

export async function ensureAuth() {
  if (!firebaseConfigured()) throw new Error('Firebase is not configured');
  const cached = loadSession();
  if (cached && cached.idToken && cached.uid && cached.expiresAt > Date.now() + 60_000) {
    return cached;
  }

  // Try to refresh an existing anonymous account so the player keeps the same uid.
  if (cached && cached.refreshToken) {
    try {
      const data = await requestJson(
        `${SECURE_TOKEN}/token?key=${encodeURIComponent(fb().apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(cached.refreshToken)}`,
        },
        'Firebase token refresh',
      );
      const refreshed = {
        uid: data.user_id || cached.uid,
        idToken: data.id_token,
        refreshToken: data.refresh_token || cached.refreshToken,
        expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      };
      if (refreshed.idToken && refreshed.uid) {
        saveSession(refreshed);
        return refreshed;
      }
    } catch (_) {
      // Fall through to a fresh anonymous account (e.g. token revoked).
    }
  }

  const data = await requestJson(
    `${IDENTITY}/accounts:signUp?key=${encodeURIComponent(fb().apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true }),
    },
    'Firebase anonymous sign-in',
  );
  if (!data || !data.idToken || !data.localId) {
    throw new Error('Firebase anonymous sign-in: unexpected response');
  }
  const session = {
    uid: data.localId,
    idToken: data.idToken,
    refreshToken: data.refreshToken || '',
    expiresAt: Date.now() + Number(data.expiresIn || 3600) * 1000,
  };
  saveSession(session);
  return session;
}

/* ── Firestore value mapping ────────────────────────────────────────────── */

function toFirestore(entry) {
  return {
    fields: {
      name:      { stringValue: String(entry.name || 'Friend').trim().slice(0, 16) || 'Friend' },
      level:     { integerValue: String(Math.max(1, Math.round(Number(entry.level) || 1))) },
      score:     { integerValue: String(Math.max(0, Math.round(Number(entry.score) || 0))) },
      ads:       { integerValue: String(Math.max(0, Math.round(Number(entry.ads) || 0))) },
      stars:     { integerValue: String(Math.max(0, Math.round(Number(entry.stars) || 0))) },
      updatedAt: { stringValue: new Date().toISOString() },
    },
  };
}

function intField(fields, key, fallback = 0) {
  const v = fields[key] && (fields[key].integerValue ?? fields[key].doubleValue);
  if (v == null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function fromFirestore(doc) {
  const fields = (doc && doc.fields) || {};
  const name = fields.name && fields.name.stringValue;
  const updatedAt = fields.updatedAt && fields.updatedAt.stringValue;
  const uid = String((doc && doc.name) || '').split('/').pop();
  return {
    uid,
    name: (name || 'Friend').slice(0, 16),
    level: Math.max(1, intField(fields, 'level', 1)),
    score: Math.max(0, intField(fields, 'score', 0)),
    ads: Math.max(0, intField(fields, 'ads', 0)),
    stars: Math.max(0, intField(fields, 'stars', 0)),
    updatedAt: updatedAt || '',
  };
}

function baseUrl() {
  return `${FIRESTORE}/projects/${encodeURIComponent(fb().projectId)}/databases/(default)/documents`;
}

async function getMyDoc(auth) {
  const url = `${baseUrl()}/${encodeURIComponent(collectionId())}/${encodeURIComponent(auth.uid)}?key=${encodeURIComponent(fb().apiKey)}`;
  try {
    const data = await requestJson(url, {
      headers: { Authorization: `Bearer ${auth.idToken}` },
    }, 'Firebase profile read');
    return fromFirestore(data);
  } catch (err) {
    if (err && err.status === 404) return null;
    throw err;
  }
}

/**
 * Publish a player's stats. Merges against the existing cloud document so a
 * second device with lower local counters can never lower a live score.
 */
export async function publishScore(entry) {
  const auth = await ensureAuth();
  const existing = await getMyDoc(auth);
  const merged = {
    name: String(entry.name || 'Friend').trim().slice(0, 16) || 'Friend',
    level: Math.max(Math.round(Number(entry.level) || 1), existing?.level || 1),
    score: Math.max(Math.round(Number(entry.score) || 0), existing?.score || 0),
    ads: Math.max(Math.round(Number(entry.ads) || 0), existing?.ads || 0),
    stars: Math.max(Math.round(Number(entry.stars) || 0), existing?.stars || 0),
  };
  const fields = Object.keys(toFirestore(merged).fields)
    .map((k) => `updateMask.fieldPaths=${k}`)
    .join('&');
  const url = `${baseUrl()}/${encodeURIComponent(collectionId())}/${encodeURIComponent(auth.uid)}?${fields}&key=${encodeURIComponent(fb().apiKey)}`;
  const data = await requestJson(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.idToken}`,
    },
    body: JSON.stringify(toFirestore(merged)),
  }, 'Firebase score save');
  return { ...fromFirestore(data), uid: auth.uid };
}

/**
 * Read the top `limit` players ordered by one metric. Only one orderBy field
 * is used so Firestore needs no composite index; ties are sorted client-side.
 */
export async function fetchTop(kind = 'level', limit = 50) {
  const auth = await ensureAuth();
  const field = kind === 'level' ? 'level' : kind === 'score' ? 'score' : 'ads';
  const url = `${baseUrl()}:runQuery?key=${encodeURIComponent(fb().apiKey)}`;
  const query = {
    structuredQuery: {
      from: [{ collectionId: collectionId() }],
      orderBy: [{ field: { fieldPath: field }, direction: 'DESCENDING' }],
      limit: Math.max(1, Math.min(100, limit)),
    },
  };
  const data = await requestJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.idToken}`,
    },
    body: JSON.stringify(query),
  }, 'Firebase leaderboard read');
  const rows = (Array.isArray(data) ? data : [])
    .filter((part) => part && part.document)
    .map((part) => fromFirestore(part.document));
  rows.sort((a, b) => {
    const primary = field === 'score' ? b.score - a.score : b[field] - a[field];
    if (primary) return primary;
    if (field !== 'score' && b.score !== a.score) return b.score - a.score;
    if (field !== 'level' && b.level !== a.level) return b.level - a.level;
    return String(a.name).localeCompare(String(b.name));
  });
  return { rows, uid: auth.uid };
}

/** Human-friendly message without leaking tokens or raw API keys. */
export function friendlyFirebaseError(err) {
  const code = String((err && (err.code || err.message)) || '');
  if (/NETWORK|Failed to fetch|network unavailable/i.test(code)) return 'No connection';
  if (/CONFIGURATION_NOT_FOUND/i.test(code)) return 'Firebase Authentication is not set up — enable Anonymous sign-in';
  if (/OPERATION_NOT_ALLOWED|ADMIN_ONLY_OPERATION|anonymous/i.test(code)) return 'Anonymous sign-in is disabled in Firebase';
  if (/PERMISSION_DENIED/i.test(code)) return 'Firestore rules rejected the request';
  if (/FAILED_PRECONDITION|NOT_FOUND|does not exist/i.test(code)) return 'Firestore database or API is not ready';
  if (/API key|INVALID_ARGUMENT/i.test(code)) return 'Firebase API key looks invalid';
  return String((err && err.message) || 'Firebase unavailable').replace(/key=[^&\s]+/gi, 'key=***').slice(0, 120);
}
