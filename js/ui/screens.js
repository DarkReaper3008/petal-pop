/* ============================================================================
   js/ui/screens.js — every HTML screen: shop, piggy, leaderboards, settings,
   level intro, result, pause, toast. Pure DOM/CSS; it never draws pixels on
   the game canvas and never owns game rules — it calls back into main.js.
   ========================================================================== */

import * as ST from '../game/state.js';
import { CATALOG, BOOSTERS, PIGGY_CAP } from '../game/state.js';
import { showRewarded, grantCoins, adsStatus, syncAdBanner } from '../game/ads.js';
import {
  getLeaderboardView, refreshLeaderboard, requestLeaderboardSync,
  rememberLeaderboardKind, leaderboardMeta, resetLeaderboardBackend,
} from '../backend/leaderboard.js';
import { PETALPOP_CONFIG } from '../config.js';
import { $, $$, show, hide, fmt, haptic } from '../core/util.js';
import { icoURL, starArt, piggyArt } from '../gfx/sprites.js';
import { audio } from '../core/audio.js';

let app = null;                 // callbacks injected by main.js
let toastTimer = null;
let boardTab = 'level';
let shopTab = 'boosters';
let boardReqSeq = 0;

/* ── boot ───────────────────────────────────────────────────────────────── */
export function initUI(callbacks) {
  app = callbacks;
  paintIcons();
  wireTopbar();
  wireDock();
  wireLevelIntro();
  wireResult();
  wirePause();
  wireShop();
  wirePiggy();
  wireBoard();
  wireSettings();
  wireBoosters();
}

function paintIcons() {
  for (const el of $$('[data-ico]')) {
    const name = el.dataset.ico;
    let size = 24;
    if (el.classList.contains('xl')) size = 56;
    else if (el.classList.contains('sm')) size = 16;
    else if (el.closest('#dock')) size = 34;
    else if (el.closest('.bst')) size = 30;
    else if (el.closest('.stat')) size = 20;
    else if (el.closest('.round')) size = 22;
    el.style.backgroundImage = `url(${icoURL(name, size)})`;
  }
}

/* ── generic screen control ─────────────────────────────────────────────── */
export function openScreen(id) {
  for (const s of $$('.screen')) hide(s);
  if (id) show($('#' + id));
}
export function closeScreens() { for (const s of $$('.screen')) hide(s); }
export const isScreenOpen = (id) => !$('#' + id).classList.contains('hidden');

export function toast(msg, ms = 1900) {
  const el = $('#toast');
  el.textContent = msg;
  show(el);
  // restart the entrance animation even if the toast was already visible
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hide(el), ms);
  haptic(10);
}

/** Retrigger the CSS `bump` micro-animation on an element (number changed). */
function pop(el, cls = 'bump') {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;                    // reflow so the animation restarts
  el.classList.add(cls);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── top bar ────────────────────────────────────────────────────────────── */
function wireTopbar() {
  // The top bar only carries the resource pills (lives / gold) and profile.
  // Leaderboards and Settings are reachable from the map dock (Ranks / Settings).
  $('#btn-lives').onclick = () => { audio.init(); audio.sfx('click'); openShop('lives'); };
  $('#btn-gold').onclick   = () => { audio.init(); audio.sfx('click'); openShop('coins'); };
  $('#btn-profile').onclick = () => { audio.init(); audio.sfx('open'); openSettings(); };
}

export function refreshTopbar() {
  const livesEl = $('#lives-txt'), goldEl = $('#gold-txt');
  const livesTxt = `${ST.lives()}/${ST.MAX_LIVES}`;
  const goldTxt = fmt(ST.S.gold);
  if (livesEl.textContent !== livesTxt) { livesEl.textContent = livesTxt; pop(livesEl); }
  if (goldEl.textContent !== goldTxt) { goldEl.textContent = goldTxt; pop(goldEl); }
  const inMs = ST.nextLifeIn();
  $('#lives-timer').textContent = inMs ? `+1 ${fmtClock(inMs)}` : 'full';
  // profile pill
  const name = ST.S.name || 'Friend';
  const av = $('#profile-avatar');
  if (av) { av.textContent = name.slice(0, 1); av.style.setProperty('--av-bg', avatarColor(name)); }
  const lv = $('#profile-level');
  if (lv) lv.textContent = `Lv ${ST.S.level}`;
  // piggy badge on the dock
  const pig = $('[data-open="piggy"] span');
  if (pig) pig.textContent = ST.S.piggy >= PIGGY_CAP ? 'Crack!' : 'Piggy';
}
const fmtClock = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* ── dock ───────────────────────────────────────────────────────────────── */
function wireDock() {
  for (const btn of $$('#dock button')) {
    btn.onclick = () => {
      audio.init(); audio.sfx('open'); haptic(12);
      const what = btn.dataset.open;
      if (what === 'shop') openShop('boosters');
      else if (what === 'piggy') openPiggy();
      else if (what === 'board') openBoard();
      else if (what === 'settings') openSettings();
    };
  }
}

/* ── in-level chrome ────────────────────────────────────────────────────── */
function wireBoosters() {
  for (const btn of $$('#boosterbar .bst')) {
    btn.onclick = () => {
      audio.init();
      const kind = btn.dataset.booster;
      if (!ST.boosterCount(kind)) { toast(`No ${BOOSTERS[kind].name} — get one in the Shop`); openShop('boosters'); return; }
      app?.useBooster(kind);
    };
  }
  $('#btn-pause').onclick = () => { audio.sfx('click'); openPause(); app?.pause(true); };
}

export function setChrome(mode) {
  const map = mode === 'map';
  $('#topbar').classList.toggle('hidden', !map);
  $('#dock').classList.toggle('hidden', !map);
  $('#zonebadge').classList.toggle('hidden', !map);
  $('#levelhud').classList.toggle('hidden', map);
  $('#boosterbar').classList.toggle('hidden', map);
  // Banner appears on the map only; hidden while playing or inside sheets.
  syncAdBanner(map);
}

let lastHudScore = -1;
export function refreshHud({ level, score, target, moves, star2, star3 }) {
  $('#hud-level').textContent = level;
  const scoreEl = $('#score-txt');
  if (score !== lastHudScore) {
    if (lastHudScore >= 0) pop(scoreEl);
    lastHudScore = score;
  }
  scoreEl.textContent = fmt(score);
  $('#target-txt').textContent = fmt(target);
  $('#moves-txt').textContent = moves;
  $('.hud-moves').classList.toggle('low', moves <= 5);
  // the meter spans 1★ → 3★ so every star threshold reads as a visible tick
  const ceiling = Math.max(target, star3 || target);
  const pct = Math.min(100, (score / ceiling) * 100);
  $('#score-fill').style.width = pct + '%';
  const tick = (sel, val) => { const el = $(sel); if (el) el.style.left = Math.min(99, (val / ceiling) * 100) + '%'; };
  tick('#mark-target', target);
  tick('#mark-1', star2 || target * 1.15);
  tick('#mark-2', star3 || target * 1.42);
}

export function refreshBoosters() {
  for (const key of Object.keys(BOOSTERS)) {
    const el = $(`[data-cnt="${key}"]`);
    if (el) {
      const n = ST.boosterCount(key);
      if (el.textContent !== String(n)) { el.textContent = n; pop(el, 'pop'); }
    }
    const btn = $(`#boosterbar .bst[data-booster="${key}"]`);
    if (btn) btn.classList.toggle('empty', !ST.boosterCount(key));
  }
}
export function setArmed(kind) {
  for (const btn of $$('#boosterbar .bst')) btn.classList.toggle('armed', btn.dataset.booster === kind);
}

/* ── level intro ────────────────────────────────────────────────────────── */
function wireLevelIntro() {
  $('#li-play').onclick = () => { audio.sfx('click'); haptic(14); closeScreens(); app?.startLevel(); };
  $('#li-shop').onclick = () => { audio.sfx('click'); openShop('boosters'); };
}

export function openLevelIntro(def) {
  $('#li-title').textContent = `Level ${def.n}`;
  $('#li-target').textContent = fmt(def.target);
  $('#li-moves').textContent = def.moves;
  $('#li-reward').textContent = def.reward;
  $('#li-note').textContent = def.note;
  if (def.name) $('#li-name').textContent = def.name;
  if (def.zone) $('#li-zone').textContent = `Chapter ${def.zone.chapter} · ${def.zone.name}`;
  if (def.star2) $('#li-star2').textContent = fmt(def.star2);
  if (def.star3) $('#li-star3').textContent = fmt(def.star3);
  openScreen('scr-level');
}

/* ── result ─────────────────────────────────────────────────────────────── */
let resultCtx = null;

function rewardFailMessage() {
  const st = adsStatus();
  if (st.rewarded === 'off') return 'Ads are off right now';
  if (st.rewarded === 'demo') return 'Finish the demo ad to claim the reward';
  return 'Watch the ad to the end to earn the reward';
}

function wireResult() {
  $('#rs-primary').onclick = () => {
    audio.sfx('click'); haptic(14);
    if (resultCtx?.win) app?.nextLevel();
    else app?.retryLevel();
  };
  $('#rs-secondary').onclick = () => { audio.sfx('click'); app?.backToMap(); };
  $('#rs-ad').onclick = async () => {
    const btn = $('#rs-ad'); btn.disabled = true;
    const ok = await showRewarded();
    btn.disabled = false;
    if (!ok) { toast(rewardFailMessage()); return; }
    if (resultCtx?.win) {
      const gain = grantCoins(120);
      ST.addGold(gain);
      toast(`+${gain} coins${ST.S.streak.count > 1 ? ` · streak ×${(1 + Math.min(ST.S.streak.count, 7) * .05).toFixed(2)}` : ''}`);
      $('#rs-reward').textContent = `+${gain}`;
      audio.sfx('coin');
      requestLeaderboardSync();
    } else {
      app?.continueAfterAd();
    }
    refreshTopbar();
  };
}

export function openResult(payload) {
  resultCtx = payload;
  const { win, score, stars, reward, best, def } = payload;
  $('#rs-title').textContent = win ? 'Level Clear!' : 'Out of Moves';
  $('#rs-title').classList.toggle('fail', !win);
  if (def) $('#rs-level').textContent = `Level ${def.n}${def.name ? ` · ${def.name}` : ''}`;
  $('#rs-score').textContent = fmt(score);
  $('#rs-reward').textContent = win ? `+${reward}` : '—';
  $('#rs-best').textContent = fmt(best);
  $('#rs-note').textContent = win
    ? (stars === 3 ? 'Perfect garden! Three stars earned.' : `Reach ${fmt(def.star3)} for the third star.`)
    : `So close — you needed ${fmt(def.target)} points.`;

  const starEls = $$('#rs-stars i');
  starEls.forEach((el, i) => {
    el.style.backgroundImage = `url(${starArt(56, i < stars).toDataURL()})`;
    el.classList.toggle('on', i < stars);
  });

  $('#rs-primary').textContent = win ? 'Next level' : 'Retry';
  $('#rs-secondary').textContent = 'Map';
  $('#rs-ad-label').textContent = win ? '+120 coins' : '+5 moves';
  openScreen('scr-result');
}

/* ── pause ──────────────────────────────────────────────────────────────── */
function wirePause() {
  $('#pa-resume').onclick = () => { audio.sfx('click'); closeScreens(); app?.pause(false); };
  $('#pa-restart').onclick = () => { audio.sfx('click'); closeScreens(); app?.restartLevel(); };
  $('#pa-settings').onclick = () => { audio.sfx('click'); openSettings(); };
  $('#pa-quit').onclick = () => { audio.sfx('click'); app?.quitToMap(); };
}
export function openPause() {
  $('#pa-warn').style.visibility = app?.canQuitSafely?.() ? 'hidden' : 'visible';
  openScreen('scr-pause');
}

/* ── shop ───────────────────────────────────────────────────────────────── */
function wireShop() {
  for (const btn of $$('#scr-shop [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };
  for (const tab of $$('#shop-tabs button')) {
    tab.onclick = () => {
      audio.sfx('click');
      for (const t of $$('#shop-tabs button')) t.classList.toggle('on', t === tab);
      shopTab = tab.dataset.tab;
      renderShop();
    };
  }
}

export function openShop(tab = shopTab) {
  if (!['boosters', 'coins', 'lives', 'offers'].includes(tab)) tab = 'boosters';
  shopTab = tab;
  renderShop();
  openScreen('scr-shop');
}

function adsShort() {
  const st = adsStatus();
  if (st.rewarded === 'live') return { on: true, word: 'rewarded ad', tag: 'Real rewarded ad' };
  if (st.rewarded === 'demo') return { on: true, word: 'demo ad', tag: 'Demo ad · earns nothing' };
  return { on: false, word: 'ads are off', tag: 'Ads are off' };
}

function itemCard({ art, title, sub, owned, tag, buttons, tone = '', featured = false }) {
  return `
    <div class="item ${tone ? `tone-${tone}` : ''} ${featured ? 'featured' : ''}">
      <div class="art" style="background-image:url(${art})"></div>
      <div class="txt">
        <b>${escapeHtml(title)}</b>
        <small>${escapeHtml(sub)}</small>
        ${owned != null ? `<span class="own">Owned ×${escapeHtml(owned)}</span>` : ''}
        ${tag ? `<span class="demo-tag">${escapeHtml(tag)}</span>` : ''}
      </div>
      <div class="buy">${buttons}</div>
    </div>`;
}

function offerTitle(o) {
  if (o.id === 'offer_piggy') return 'Piggy instant fill';
  if (o.id === 'offer_streak') return 'Keep the streak';
  if (o.bundle?.length === 3 && o.bundle[0] === 'rake') return 'Rake bundle ×3';
  return 'Booster mix';
}

function renderShopHero(gold) {
  const hero = $('#shop-hero');
  if (!hero) return;
  const o = CATALOG.offers.find((x) => x.id === 'offer_piggy') || CATALOG.offers[0];
  const full = ST.S.piggy >= PIGGY_CAP;
  hero.innerHTML = `
    <span class="hero-kicker">Featured bundle</span>
    <h3 class="hero-title">${full ? 'Piggy is full!' : 'Fill the piggy bank'}</h3>
    <p class="hero-copy">${full
      ? `Your piggy holds ${PIGGY_CAP} coins. Open it from the dock to collect them.`
      : `Top up the piggy to ${PIGGY_CAP} coins, then crack it open from the dock. Currently ${ST.S.piggy}/${PIGGY_CAP} saved.`}</p>
    <div class="hero-row">
      <div class="hero-art">
        <i class="ico" data-ico="piggy"></i>
        <i class="ico" data-ico="coin"></i>
        <i class="ico" data-ico="flower"></i>
      </div>
      <button class="btn primary" type="button" data-goldoffer="${o.id}" ${(gold < o.price || full) ? 'disabled' : ''}>
        <i class="ico sm" data-ico="coin"></i>${full ? 'Already full' : `Fill · ${o.price}`}
      </button>
      ${full ? '<button class="btn ad" type="button" data-open-piggy="1"><i class="ico sm" data-ico="piggy"></i>Open piggy</button>' : ''}
    </div>`;
}

function renderShop() {
  const gold = ST.S.gold;
  const ad = adsShort();

  const goldEl = $('#shop-gold');
  if (goldEl) goldEl.textContent = fmt(gold);
  const livesEl = $('#shop-lives');
  if (livesEl) livesEl.textContent = `${ST.lives()}/${ST.MAX_LIVES}`;

  for (const btn of $$('#shop-tabs button')) btn.classList.toggle('on', btn.dataset.tab === shopTab);
  for (const body of $$('#scr-shop .tab-body')) body.classList.toggle('hidden', body.id !== 'tab-' + shopTab);

  renderShopHero(gold);

  if ($('#tab-boosters')) {
    $('#tab-boosters').innerHTML = CATALOG.boosters.map((b) => itemCard({
      art: icoURL(b.icon, 52),
      title: b.name,
      sub: b.desc,
      owned: ST.boosterCount(b.id),
      tone: b.id,
      buttons: `
        <button class="btn primary" type="button" data-buy="${b.id}" ${gold < b.price ? 'disabled' : ''}>
          <i class="ico sm" data-ico="coin"></i>${b.price}
        </button>
        <span class="free">${ad.on ? `or watch a ${ad.word}` : 'or earn coins in levels'}</span>
        <button class="btn ad" type="button" data-adboost="${b.id}" ${ad.on ? '' : 'disabled'}><i class="ico sm" data-ico="ad"></i>Free</button>`,
    })).join('');
  }

  if ($('#tab-coins')) {
    $('#tab-coins').innerHTML = CATALOG.coins.map((c) => {
      if (c.kind === 'ad') {
        return itemCard({
          art: icoURL('coin', 52),
          title: `${fmt(c.coins + (c.bonus || 0))} coins`,
          sub: c.sub,
          tag: ad.tag,
          tone: 'ad',
          buttons: `<button class="btn ad" type="button" data-adcoin="1" ${ad.on ? '' : 'disabled'}><i class="ico sm" data-ico="ad"></i>Watch</button>`,
        });
      }
      const total = c.coins + (c.bonus || 0);
      return itemCard({
        art: icoURL('coin', 52),
        title: `${fmt(total)} coins`,
        sub: c.sub + (c.bonus ? ` (+${fmt(c.bonus)} bonus)` : ''),
        tag: 'Demo checkout · no charge',
        tone: 'coin',
        buttons: `<button class="btn primary" type="button" data-iap="${c.id}">${escapeHtml(c.price)}</button>`,
      });
    }).join('');
  }

  if ($('#tab-lives')) {
    $('#tab-lives').innerHTML = CATALOG.lives.map((l) => {
      if (l.kind === 'ad') {
        const label = l.ads > 1 ? `Watch ${l.ads} ${ad.word}s` : `Watch ${ad.word}`;
        return itemCard({
          art: icoURL('heart', 52),
          title: `${l.lives} life${l.lives > 1 ? 's' : ''}`,
          sub: l.sub,
          tag: ad.tag,
          tone: 'ad',
          buttons: `<button class="btn ad" type="button" data-adlife="${l.id}" ${ad.on ? '' : 'disabled'}><i class="ico sm" data-ico="ad"></i>${escapeHtml(label)}</button>`,
        });
      }
      return itemCard({
        art: icoURL('heart', 52),
        title: `${l.lives} life${l.lives > 1 ? 's' : ''}`,
        sub: l.sub,
        owned: `${ST.lives()}/${ST.MAX_LIVES}`,
        tone: 'heart',
        buttons: `<button class="btn primary" type="button" data-goldlife="${l.id}" ${gold < l.price ? 'disabled' : ''}>
             <i class="ico sm" data-ico="coin"></i>${l.price}</button>`,
      });
    }).join('');
  }

  if ($('#tab-offers')) {
    $('#tab-offers').innerHTML = CATALOG.offers.map((o) => {
      const piggyFull = o.id === 'offer_piggy' && ST.S.piggy >= PIGGY_CAP;
      const title = offerTitle(o);
      if (o.kind === 'ad') {
        return itemCard({
          art: icoURL('ad', 52),
          title,
          sub: o.sub,
          tag: ad.tag,
          tone: 'ad',
          buttons: `<button class="btn ad" type="button" data-adoffer="${o.id}" ${ad.on ? '' : 'disabled'}><i class="ico sm" data-ico="ad"></i>Watch</button>`,
        });
      }
      return itemCard({
        art: icoURL(o.id === 'offer_piggy' ? 'piggy' : 'bag', 52),
        title,
        sub: piggyFull && o.id === 'offer_piggy' ? 'Piggy is full — crack it open from the dock' : o.sub,
        tone: 'bag',
        featured: !!o.feature,
        buttons: `<button class="btn primary" type="button" data-goldoffer="${o.id}" ${(gold < o.price || piggyFull) ? 'disabled' : ''}>
             <i class="ico sm" data-ico="coin"></i>${o.price}</button>`,
      });
    }).join('');
  }

  paintIcons();
  wireShopButtons();
  refreshTopbar();
}

function wireShopButtons() {
  for (const b of $$('#scr-shop [data-open-piggy]')) b.onclick = () => { audio.sfx('open'); openPiggy(); };
  for (const b of $$('#scr-shop [data-buy]')) b.onclick = async () => {
    const id = b.dataset.buy;
    if (ST.buyBooster(id)) { audio.sfx('coin'); haptic(14); toast(`${BOOSTERS[id].name} purchased`); renderShop(); refreshBoosters(); }
    else toast('Not enough gold');
  };
  for (const b of $$('#scr-shop [data-adboost]')) b.onclick = async () => {
    b.disabled = true;
    const ok = await showRewarded();
    b.disabled = false;
    if (!ok) return toast(rewardFailMessage());
    const id = b.dataset.adboost;
    ST.addBooster(id, 1);
    audio.sfx('boost'); toast(`${BOOSTERS[id].name} added`);
    renderShop(); refreshBoosters();
  };
  for (const b of $$('#scr-shop [data-adcoin]')) b.onclick = async () => {
    b.disabled = true;
    const ok = await showRewarded();
    b.disabled = false;
    if (!ok) return toast(rewardFailMessage());
    const gain = grantCoins(150);
    ST.addGold(gain);
    audio.sfx('coin'); toast(`+${gain} coins`);
    requestLeaderboardSync();
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-iap]')) b.onclick = () => {
    const p = CATALOG.coins.find((c) => c.id === b.dataset.iap);
    // ── BILLING STUB ─────────────────────────────────────────────────────
    // Not a real purchase: no payment provider is called and no money moves.
    // Replace with Google Play Billing: launch billing flow, wait for
    // purchase token, validate server-side, then grant below.
    const gain = p.coins + (p.bonus || 0);
    ST.addGold(gain);
    audio.sfx('coin'); haptic(20);
    toast(`Demo checkout: +${fmt(gain)} coins — no charge made`, 2400);
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-adlife]')) b.onclick = async () => {
    const l = CATALOG.lives.find((x) => x.id === b.dataset.adlife);
    b.disabled = true;
    for (let i = 0; i < (l.ads || 1); i++) {
      const ok = await showRewarded();
      if (!ok) { b.disabled = false; return toast(rewardFailMessage()); }
    }
    b.disabled = false;
    const got = ST.addLives(l.lives);
    audio.sfx('heart'); toast(got ? `+${got} life${got > 1 ? 's' : ''}` : 'Lives already full — bonus converted', got ? undefined : 2200);
    if (!got) ST.addGold(150);
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-goldlife]')) b.onclick = () => {
    const l = CATALOG.lives.find((x) => x.id === b.dataset.goldlife);
    if (!ST.spendGold(l.price)) return toast('Not enough gold');
    const got = ST.addLives(l.lives);
    audio.sfx('heart'); toast(got ? `+${got} life${got > 1 ? 's' : ''}` : 'Already full — refunded');
    if (!got) ST.addGold(l.price);
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-adoffer]')) b.onclick = async () => {
    b.disabled = true;
    const ok = await showRewarded();
    b.disabled = false;
    if (!ok) return toast(rewardFailMessage());
    if (b.dataset.adoffer === 'offer_streak') {
      ST.touchStreak();
      audio.sfx('boost'); toast(`Streak kept alive: ${ST.S.streak.count} day${ST.S.streak.count > 1 ? 's' : ''}`);
    }
    renderShop();
  };
  for (const b of $$('#scr-shop [data-goldoffer]')) b.onclick = () => {
    const o = CATALOG.offers.find((x) => x.id === b.dataset.goldoffer);
    if (!o) return;
    if (o.id === 'offer_piggy' && ST.S.piggy >= PIGGY_CAP) return toast('Piggy is already full — crack it open from the dock');
    if (!ST.spendGold(o.price)) return toast('Not enough gold');
    if (o.id === 'offer_piggy') { ST.S.piggy = PIGGY_CAP; ST.save(); toast('Piggy filled — open it from the dock'); }
    if (o.bundle) { for (const k of o.bundle) ST.addBooster(k, 1); toast('Boosters added'); }
    audio.sfx('coin'); haptic(16);
    renderShop(); refreshBoosters(); refreshTopbar();
  };
}

/* ── piggy ──────────────────────────────────────────────────────────────── */
function wirePiggy() {
  for (const btn of $$('#scr-piggy [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };
  $('#piggy-art').style.setProperty('--pig-mask', `url(${piggyArt(190, 'mask').toDataURL()})`);
  $('#piggy-art').style.backgroundImage = `url(${piggyArt(190, 'color').toDataURL()})`;

  $('#piggy-watch').onclick = async () => {
    const btn = $('#piggy-watch'); btn.disabled = true;
    const ok = await showRewarded();
    btn.disabled = false;
    if (!ok) return toast(rewardFailMessage());
    const gain = grantCoins(50);
    ST.piggyAdd(gain);
    audio.sfx('coin'); toast(`+${gain} coins into the piggy`);
    refreshPiggy(); refreshTopbar();
  };
  $('#piggy-crack').onclick = () => {
    if (!ST.S.piggy) return toast('The piggy is empty — watch an ad first');
    const got = ST.piggyCrack();
    audio.sfx('win'); haptic(24);
    toast(`Cracked! +${got} coins`);
    refreshPiggy(); refreshTopbar();
  };
  $('#piggy-buy').onclick = () => {
    if (ST.S.piggy >= PIGGY_CAP) return $('#piggy-crack').click();
    if (!ST.spendGold(400)) return toast('Need 400 gold to force-fill the piggy');
    ST.S.piggy = PIGGY_CAP; ST.save();
    audio.sfx('coin'); toast('Piggy filled — crack it open!');
    refreshPiggy(); refreshTopbar();
  };
}

export function openPiggy() { refreshPiggy(); openScreen('scr-piggy'); }

function refreshPiggy() {
  const p = ST.S.piggy;
  $('#piggy-amount').textContent = `${p} / ${PIGGY_CAP}`;
  $('#piggy-fill').style.height = `${Math.round((p / PIGGY_CAP) * 100)}%`;
  $('#piggy-streak').textContent =
    `Ad streak: ${ST.S.streak.count} day${ST.S.streak.count === 1 ? '' : 's'} · bonus ×${ST.streakBonus().toFixed(2)}`;
  $('#piggy-buy').innerHTML = p >= PIGGY_CAP
    ? 'Crack it open'
    : `Fill with gold · <i class="ico sm" data-ico="coin"></i>400`;
  $('#piggy-crack').disabled = p <= 0;
  paintIcons();
}

/* ── leaderboards ───────────────────────────────────────────────────────── */

const AVATAR_BG = ['#dff5e5', '#ffe2ed', '#e2f0ff', '#fff1c9', '#ede5ff', '#ffe6d6', '#dff3f2'];
function avatarColor(name) {
  let h = 0;
  for (const ch of String(name || 'Friend')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_BG[h % AVATAR_BG.length];
}
const initialOf = (name) => (String(name || 'Friend').trim().slice(0, 1) || 'F').toUpperCase();

function boardValue(kind, r) {
  if (kind === 'level') return `Lv ${r.level}`;
  if (kind === 'score') return fmt(r.score);
  return `${r.ads}`;
}
function boardSub(kind, r) {
  if (kind === 'level') return `${fmt(r.score)} pts${r.stars ? ` · ${r.stars}★` : ''}`;
  if (kind === 'score') return `Lv ${r.level}${r.stars ? ` · ${r.stars}★` : ''}`;
  return `Lv ${r.level} · ${fmt(r.score)} pts`;
}
function boardMetricLabel(kind) {
  return kind === 'level' ? 'highest level' : kind === 'score' ? 'top score' : 'ads watched';
}

function wireBoard() {
  for (const btn of $$('#scr-board [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };
  for (const tab of $$('#board-tabs button')) {
    tab.onclick = () => {
      audio.sfx('click');
      for (const t of $$('#board-tabs button')) t.classList.toggle('on', t === tab);
      const kind = tab.dataset.tab === 'score' || tab.dataset.tab === 'ads' ? tab.dataset.tab : 'level';
      loadBoard(kind);
    };
  }
  const refresh = $('#board-refresh');
  if (refresh) refresh.onclick = async () => {
    if (refresh.disabled) return;
    audio.sfx('click');
    const kind = boardTab;
    await pullBoard(kind, { forcePublish: true, announce: true });
  };
}

function syncBoardTabs() {
  for (const t of $$('#board-tabs button')) t.classList.toggle('on', t.dataset.tab === boardTab);
}

function loadBoard(kind, { forcePublish = false, announce = false } = {}) {
  boardTab = kind;
  syncBoardTabs();
  rememberLeaderboardKind(kind);
  // Start the fetch first so the status flips to "connecting" synchronously.
  const pending = pullBoard(kind, { forcePublish, announce });
  renderBoard();
  return pending;
}

async function pullBoard(kind, { forcePublish = false, announce = false } = {}) {
  const req = ++boardReqSeq;
  const btn = $('#board-refresh');
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  if (isScreenOpen('scr-board') && boardTab === kind) renderBoard();
  try {
    const view = await refreshLeaderboard(kind, { forcePublish });
    if (req !== boardReqSeq) return;          // a newer tab/refresh took over
    if (boardTab === kind && isScreenOpen('scr-board')) renderBoard();
    if (isScreenOpen('scr-settings')) renderCloudStatus();
    if (announce) {
      if (view.status === 'live') toast(`Synced · ${boardMetricLabel(kind)} live`);
      else if (view.status === 'offline') toast(`Offline — ${view.error || 'could not reach Firebase'}`, 2600);
      else if (view.status === 'disabled') toast('Cloud sync is off in Settings');
      else toast('Local demo board — Firebase is not configured', 2600);
    }
  } finally {
    if (req === boardReqSeq && btn) { btn.disabled = false; btn.classList.remove('busy'); }
  }
}

export function openBoard(tab = boardTab) {
  const kind = tab === 'score' || tab === 'ads' ? tab : 'level';
  loadBoard(kind);
  openScreen('scr-board');
  renderBoard();
}

function statusText(view) {
  const meta = leaderboardMeta();
  const time = view.updatedAt
    ? new Date(view.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';
  if (view.status === 'live') return { cls: 'live', text: `Live · Firebase Firestore · synced ${time}` };
  if (view.status === 'offline') {
    return { cls: 'offline', text: `Offline — showing ${view.source === 'live' ? 'the last live board' : 'the local demo board'}${view.error ? ` · ${view.error}` : ''}` };
  }
  if (view.status === 'loading') return { cls: 'loading', text: 'Connecting to Firebase…' };
  if (view.status === 'disabled') return { cls: 'offline', text: 'Cloud sync is off in Settings · using the local demo board' };
  if (!meta.configured) return { cls: '', text: 'Local demo board · add Firebase keys in js/config.js for live rankings' };
  return { cls: '', text: 'Local demo board · waiting for cloud sync' };
}

function renderBoard() {
  if (!$('#board-list')) return;
  const kind = boardTab;
  const view = getLeaderboardView(kind);

  const status = $('#board-status');
  if (status) {
    const info = statusText(view);
    status.innerHTML = `<span class="status-dot ${info.cls}"></span><span>${escapeHtml(info.text)}</span>`;
  }

  const podium = $('#board-podium');
  if (podium) {
    const top = view.rows.slice(0, 3);
    if (!top.length) {
      podium.innerHTML = '<div class="board-empty">No garden records yet — finish a level to plant the first one.</div>';
    } else {
      const order = top.length >= 3 ? [top[1], top[0], top[2]] : top.length === 2 ? [top[1], top[0]] : [top[0]];
      podium.innerHTML = order.map((r) => {
        const rank = r.rank || (view.rows.indexOf(r) + 1);
        const val = boardValue(kind, r);
        const sub = boardSub(kind, r);
        const name = escapeHtml(r.name || 'Friend');
        return `
          <div class="podium-card rank-${rank} ${r.you ? 'you' : ''}">
            ${r.you ? '<span class="lb-you-tag">YOU</span>' : ''}
            <span class="avatar podium-avatar" style="--av-bg:${avatarColor(r.name)}">${escapeHtml(initialOf(r.name))}</span>
            <div class="podium-medal">${rank}</div>
            <div class="podium-name">${name}</div>
            <div class="podium-val">${val}</div>
            <div class="podium-sub">${escapeHtml(sub)}</div>
          </div>`;
      }).join('');
    }
  }

  const list = $('#board-list');
  if (list) {
    const rest = view.rows.slice(3);
    list.innerHTML = rest.length
      ? rest.map((r) => {
          const rank = r.rank || (view.rows.indexOf(r) + 1);
          const name = escapeHtml(r.name || 'Friend');
          return `
            <div class="lb-row ${r.you ? 'you' : ''}">
              <div class="lb-rank">${rank}</div>
              <span class="avatar lb-avatar" style="--av-bg:${avatarColor(r.name)}">${escapeHtml(initialOf(r.name))}</span>
              <div class="lb-main">
                <div class="lb-name"><span>${name}</span>${r.you ? '<span class="lb-you-tag">YOU</span>' : ''}</div>
                <div class="lb-sub">${escapeHtml(boardSub(kind, r))}</div>
              </div>
              <div class="lb-val">${boardValue(kind, r)}${kind === 'ads' ? ' ▶' : ''}</div>
            </div>`;
        }).join('')
      : '<div class="board-empty">That’s the whole board so far.</div>';
  }

  const youEl = $('#board-you');
  if (youEl) {
    const me = view.you;
    if (!me) {
      youEl.innerHTML = '';
    } else {
      const rankTxt = me.rank ? `#${me.rank}` : '—';
      const subline = kind === 'level'
        ? `${fmt(me.score)} total pts`
        : kind === 'score'
          ? `Highest level ${me.level}`
          : `${me.ads} ads watched`;
      youEl.innerHTML = `
        <span class="avatar lg" style="--av-bg:${avatarColor(me.name)}">${escapeHtml(initialOf(me.name))}</span>
        <div class="by-main">
          <div class="by-kicker">Your ledger entry${view.source === 'live' ? ' · live' : ' · local'}</div>
          <div class="by-name">${escapeHtml(me.name || 'Friend')}</div>
          <div class="by-sub">${boardValue(kind, me)} · ${escapeHtml(subline)}</div>
        </div>
        <div class="by-rank">${rankTxt}<small>rank</small></div>`;
    }
  }

  const foot = $('#board-foot');
  if (foot) {
    foot.textContent = view.source === 'live'
      ? 'Live rankings come from Firebase Firestore. Your entry is published under an anonymous Firebase user — no email or account is required.'
      : 'The local demo board mixes fixed garden characters with your save. Add your Firebase project keys in js/config.js for live rankings.';
  }
}

/* ── settings ───────────────────────────────────────────────────────────── */
function wireSettings() {
  for (const btn of $$('#scr-settings [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };

  const name = $('#set-name');
  name.value = ST.S.name;
  const commitName = () => {
    const before = ST.S.name;
    const v = ST.rename(name.value);
    name.value = v;
    if (v !== before) {
      toast(`Name set to “${v}”`);
      requestLeaderboardSync();
    }
    const av = $('#set-avatar');
    if (av) { av.textContent = initialOf(v); av.style.setProperty('--av-bg', avatarColor(v)); }
    refreshTopbar();
    if (isScreenOpen('scr-board')) renderBoard();
  };
  name.onchange = name.onblur = commitName;

  const sound = $('#set-sound'), music = $('#set-music'), haptics = $('#set-haptics');
  sound.checked = ST.S.settings.sound;
  music.checked = ST.S.settings.music;
  haptics.checked = ST.S.settings.haptics;

  sound.onchange = () => { ST.setSetting('sound', sound.checked); audio.setSfx(sound.checked); if (sound.checked) audio.sfx('click'); };
  music.onchange = () => { ST.setSetting('music', music.checked); audio.setMusic(music.checked); };
  haptics.onchange = () => {
    ST.setSetting('haptics', haptics.checked);
    window.__pp_haptics = haptics.checked;
    if (haptics.checked) haptic(25);
  };

  const cloud = $('#set-cloud');
  if (cloud) {
    cloud.checked = ST.S.settings.cloud !== false;
    cloud.onchange = async () => {
      ST.setSetting('cloud', cloud.checked);
      renderCloudStatus();
      if (cloud.checked) {
        const view = await refreshLeaderboard(boardTab);
        renderCloudStatus();
        if (isScreenOpen('scr-board')) renderBoard();
        toast(view.status === 'live' ? 'Cloud leaderboard on · synced' : view.status === 'disabled' ? 'Cloud leaderboard off' : view.status === 'offline' ? `Offline — ${view.error}` : 'Cloud leaderboard on · local board until Firebase is configured', 2300);
      } else {
        requestLeaderboardSync();
        toast('Cloud leaderboard off · local board only');
      }
    };
  }

  const syncBtn = $('#set-sync-now');
  if (syncBtn) syncBtn.onclick = async () => {
    if (syncBtn.disabled) return;
    audio.sfx('click');
    const prev = syncBtn.textContent;
    syncBtn.disabled = true; syncBtn.textContent = 'Syncing…';
    const view = await refreshLeaderboard(boardTab, { forcePublish: true });
    syncBtn.disabled = false; syncBtn.textContent = prev;
    renderCloudStatus();
    if (isScreenOpen('scr-board')) renderBoard();
    if (view.status === 'live') toast('Synced with Firebase');
    else if (view.status === 'offline') toast(`Offline — ${view.error}`, 2600);
    else if (view.status === 'disabled') toast('Turn cloud leaderboard on first');
    else toast('Local board — add Firebase keys in js/config.js', 2600);
  };

  let armed = false;
  $('#set-reset').onclick = () => {
    const btn = $('#set-reset');
    if (!armed) {
      armed = true; btn.textContent = 'Tap again to erase everything';
      setTimeout(() => { armed = false; btn.textContent = 'Reset all progress'; }, 3200);
      return;
    }
    ST.resetAll();
    resetLeaderboardBackend();
    armed = false; btn.textContent = 'Reset all progress';
    toast('Progress erased');
    app?.onReset();
  };
}

function renderCloudStatus() {
  const el = $('#set-cloud-status');
  const syncBtn = $('#set-sync-now');
  if (!el) return;
  const meta = leaderboardMeta();
  let cls = '', text = '';
  if (!meta.cloudOptIn) {
    text = 'Cloud sync is off — scores stay on this device. Turn it on to join the live leaderboard.';
  } else if (!meta.configured) {
    cls = 'warn';
    text = 'Firebase is not configured yet. Add your project keys in js/config.js to turn on live rankings — the local demo board is used meanwhile.';
  } else if (meta.status === 'live') {
    cls = 'ok';
    text = 'Connected to Firebase Firestore as an anonymous player. Your name and best stats are published.';
  } else if (meta.status === 'offline') {
    cls = 'err';
    text = `Could not reach Firebase${meta.error ? ` (${meta.error})` : ''}. Showing the last live board or local demo board.`;
  } else if (meta.status === 'loading') {
    text = 'Connecting to Firebase…';
  } else {
    text = 'Ready — open the leaderboard or tap Sync now to publish your score.';
  }
  el.textContent = text;
  el.classList.remove('ok', 'warn', 'err');
  if (cls) el.classList.add(cls);
  if (syncBtn) syncBtn.disabled = !meta.cloudEnabled;
  const cloud = $('#set-cloud');
  if (cloud) cloud.checked = meta.cloudOptIn;
}

function renderAdsInfo() {
  const modeEl = $('#set-ad-mode');
  if (modeEl) modeEl.textContent = adsStatus().label;
  const link = $('#set-privacy-link');
  if (link) {
    const custom = String(PETALPOP_CONFIG.ads?.privacyPolicyUrl || '').trim();
    if (/^https?:\/\//i.test(custom)) {
      link.href = custom;
      link.textContent = 'Privacy policy ↗';
    } else {
      link.href = 'https://policies.google.com/technologies/partner-sites';
      link.textContent = 'How Google uses information for ads ↗';
    }
  }
}

export function openSettings() {
  const name = ST.S.name;
  $('#set-name').value = name;
  const avatar = $('#set-avatar');
  if (avatar) { avatar.textContent = initialOf(name); avatar.style.setProperty('--av-bg', avatarColor(name)); }
  $('#set-sound').checked = ST.S.settings.sound;
  $('#set-music').checked = ST.S.settings.music;
  $('#set-haptics').checked = ST.S.settings.haptics;
  $('#set-ads').textContent = ST.S.stats.ads;
  $('#set-level').textContent = ST.S.level;
  $('#set-score').textContent = fmt(ST.S.totalScore);
  renderCloudStatus();
  renderAdsInfo();
  openScreen('scr-settings');
}
