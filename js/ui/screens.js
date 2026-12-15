/* ============================================================================
   js/ui/screens.js — every HTML screen: shop, piggy, leaderboards, settings,
   level intro, result, pause, toast. Pure DOM/CSS; it never draws pixels on
   the game canvas and never owns game rules — it calls back into main.js.
   ========================================================================== */

import * as ST from '../game/state.js';
import { CATALOG, BOOSTERS, PIGGY_CAP } from '../game/state.js';
import { showRewarded, grantCoins } from '../game/ads.js';
import { $, $$, show, hide, fmt, haptic } from '../core/util.js';
import { icoURL, starArt, piggyArt } from '../gfx/sprites.js';
import { audio } from '../core/audio.js';

let app = null;                 // callbacks injected by main.js
let toastTimer = null;
let boardTab = 'level';
let shopTab = 'boosters';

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

/* ── top bar ────────────────────────────────────────────────────────────── */
function wireTopbar() {
  // The top bar only carries the resource pills (lives / gold). Leaderboards
  // and Settings are reachable from the map dock (Ranks / Settings), so they
  // are not duplicated here.
  $('#btn-lives').onclick = () => { audio.init(); audio.sfx('click'); openShop('lives'); };
  $('#btn-gold').onclick   = () => { audio.init(); audio.sfx('click'); openShop('coins'); };
}

export function refreshTopbar() {
  const livesEl = $('#lives-txt'), goldEl = $('#gold-txt');
  const livesTxt = `${ST.lives()}/${ST.MAX_LIVES}`;
  const goldTxt = fmt(ST.S.gold);
  if (livesEl.textContent !== livesTxt) { livesEl.textContent = livesTxt; pop(livesEl); }
  if (goldEl.textContent !== goldTxt) { goldEl.textContent = goldTxt; pop(goldEl); }
  const inMs = ST.nextLifeIn();
  $('#lives-timer').textContent = inMs ? `+1 ${fmtClock(inMs)}` : 'full';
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
  $('#levelhud').classList.toggle('hidden', map);
  $('#boosterbar').classList.toggle('hidden', map);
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
  const pct = Math.min(100, (score / target) * 100);
  $('#score-fill').style.width = pct + '%';
  $('#mark-1').style.left = Math.min(99, (star2 / target) * 100) + '%';
  $('#mark-2').style.left = Math.min(99, (star3 / target) * 100) + '%';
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
  openScreen('scr-level');
}

/* ── result ─────────────────────────────────────────────────────────────── */
let resultCtx = null;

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
    if (!ok) { toast('No reward — watch to the end next time'); return; }
    if (resultCtx?.win) {
      const gain = grantCoins(120);
      ST.addGold(gain);
      toast(`+${gain} coins${ST.S.streak.count > 1 ? ` · streak ×${(1 + Math.min(ST.S.streak.count, 7) * .05).toFixed(2)}` : ''}`);
      $('#rs-reward').textContent = `+${gain}`;
      audio.sfx('coin');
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
      for (const body of $$('#scr-shop .tab-body')) body.classList.add('hidden');
      show($('#tab-' + tab.dataset.tab));
      shopTab = tab.dataset.tab;
      renderShop();
    };
  }
}

export function openShop(tab = shopTab) {
  for (const t of $$('#shop-tabs button')) t.classList.toggle('on', t.dataset.tab === tab);
  for (const body of $$('#scr-shop .tab-body')) body.classList.toggle('hidden', body.id !== 'tab-' + tab);
  shopTab = tab;
  renderShop();
  openScreen('scr-shop');
}

function itemCard({ art, title, sub, owned, buttons }) {
  return `
    <div class="item">
      <div class="art" style="background-image:url(${art})"></div>
      <div class="txt">
        <b>${title}</b>
        <small>${sub}</small>
        ${owned != null ? `<span class="own">Owned ×${owned}</span>` : ''}
      </div>
      <div class="buy">${buttons}</div>
    </div>`;
}

function renderShop() {
  const gold = ST.S.gold;

  if (shopTab === 'boosters') {
    $('#tab-boosters').innerHTML = CATALOG.boosters.map((b) => itemCard({
      art: icoURL(b.icon, 52),
      title: b.name,
      sub: b.desc,
      owned: ST.boosterCount(b.id),
      buttons: `
        <button class="btn primary" data-buy="${b.id}" ${gold < b.price ? 'disabled' : ''}>
          <i class="ico sm" data-ico="coin"></i>${b.price}
        </button>
        <span class="free">or watch an ad for one</span>
        <button class="btn ad" data-adboost="${b.id}"><i class="ico sm" data-ico="ad"></i>Free</button>`,
    })).join('');
  }

  if (shopTab === 'coins') {
    $('#tab-coins').innerHTML = CATALOG.coins.map((c) => itemCard({
      art: icoURL('coin', 52),
      title: `${fmt(c.coins + (c.bonus || 0))} coins`,
      sub: c.sub + (c.bonus ? ` (+${fmt(c.bonus)} bonus)` : ''),
      buttons: c.kind === 'ad'
        ? `<button class="btn ad" data-adcoin="1"><i class="ico sm" data-ico="ad"></i>Watch</button>`
        : `<button class="btn primary" data-iap="${c.id}">${c.price}</button>`,
    })).join('');
  }

  if (shopTab === 'lives') {
    $('#tab-lives').innerHTML = CATALOG.lives.map((l) => itemCard({
      art: icoURL('heart', 52),
      title: `${l.lives} life${l.lives > 1 ? 's' : ''}`,
      sub: l.sub,
      owned: `${ST.lives()}/${ST.MAX_LIVES}`,
      buttons: l.kind === 'ad'
        ? `<button class="btn ad" data-adlife="${l.id}"><i class="ico sm" data-ico="ad"></i>${l.label}</button>`
        : `<button class="btn primary" data-goldlife="${l.id}" ${gold < l.price ? 'disabled' : ''}>
             <i class="ico sm" data-ico="coin"></i>${l.price}</button>`,
    })).join('');
  }

  if (shopTab === 'offers') {
    $('#tab-offers').innerHTML = CATALOG.offers.map((o) => itemCard({
      art: icoURL(o.kind === 'ad' ? 'ad' : 'bag', 52),
      title: o.id === 'offer_piggy' ? 'Piggy instant fill' : o.id === 'offer_streak' ? 'Keep the streak' : o.bundle?.length === 3 && o.bundle[0] === 'rake' ? 'Rake bundle ×3' : 'Booster mix',
      sub: o.sub,
      buttons: o.kind === 'ad'
        ? `<button class="btn ad" data-adoffer="${o.id}"><i class="ico sm" data-ico="ad"></i>Watch</button>`
        : `<button class="btn primary" data-goldoffer="${o.id}" ${gold < o.price ? 'disabled' : ''}>
             <i class="ico sm" data-ico="coin"></i>${o.price}</button>`,
    })).join('');
  }

  paintIcons();
  wireShopButtons();
  refreshTopbar();
}

function wireShopButtons() {
  for (const b of $$('#scr-shop [data-buy]')) b.onclick = async () => {
    const id = b.dataset.buy;
    if (ST.buyBooster(id)) { audio.sfx('coin'); haptic(14); toast(`${BOOSTERS[id].name} purchased`); renderShop(); refreshBoosters(); }
    else toast('Not enough gold');
  };
  for (const b of $$('#scr-shop [data-adboost]')) b.onclick = async () => {
    b.disabled = true;
    const ok = await showRewarded();
    b.disabled = false;
    if (!ok) return toast('Watch the full ad to earn it');
    const id = b.dataset.adboost;
    ST.addBooster(id, 1);
    audio.sfx('boost'); toast(`${BOOSTERS[id].name} added`);
    renderShop(); refreshBoosters();
  };
  for (const b of $$('#scr-shop [data-adcoin]')) b.onclick = async () => {
    b.disabled = true;
    const ok = await showRewarded();
    b.disabled = false;
    if (!ok) return toast('Watch the full ad to earn it');
    const gain = grantCoins(150);
    ST.addGold(gain);
    audio.sfx('coin'); toast(`+${gain} coins`);
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-iap]')) b.onclick = () => {
    const p = CATALOG.coins.find((c) => c.id === b.dataset.iap);
    // ── BILLING STUB ─────────────────────────────────────────────────────
    // Replace with Google Play Billing: launch billing flow, wait for
    // purchase token, validate server-side, then grant below.
    const gain = p.coins + (p.bonus || 0);
    ST.addGold(gain);
    audio.sfx('coin'); haptic(20);
    toast(`Demo purchase: +${fmt(gain)} coins (billing stub)`);
    renderShop(); refreshTopbar();
  };
  for (const b of $$('#scr-shop [data-adlife]')) b.onclick = async () => {
    const l = CATALOG.lives.find((x) => x.id === b.dataset.adlife);
    b.disabled = true;
    for (let i = 0; i < (l.ads || 1); i++) {
      const ok = await showRewarded();
      if (!ok) { b.disabled = false; return toast('Ads must be watched to the end'); }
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
    if (!ok) return toast('Watch the full ad to earn it');
    if (b.dataset.adoffer === 'offer_streak') {
      ST.touchStreak();
      audio.sfx('boost'); toast(`Streak kept alive: ${ST.S.streak.count} day${ST.S.streak.count > 1 ? 's' : ''}`);
    }
    renderShop();
  };
  for (const b of $$('#scr-shop [data-goldoffer]')) b.onclick = () => {
    const o = CATALOG.offers.find((x) => x.id === b.dataset.goldoffer);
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
    if (!ok) return toast('Watch the full ad to fill the bank');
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
function wireBoard() {
  for (const btn of $$('#scr-board [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };
  for (const tab of $$('#board-tabs button')) {
    tab.onclick = () => {
      audio.sfx('click');
      for (const t of $$('#board-tabs button')) t.classList.toggle('on', t === tab);
      boardTab = tab.dataset.tab;
      renderBoard();
    };
  }
}

export function openBoard() { renderBoard(); openScreen('scr-board'); }

function renderBoard() {
  const rows = ST.leaderboard(boardTab);
  const unit = boardTab === 'level' ? 'Lv' : boardTab === 'score' ? '' : 'ads';
  $('#board-list').innerHTML = rows.map((r, i) => {
    const val = boardTab === 'level' ? `Lv ${r.level}` : boardTab === 'score' ? fmt(r.score) : `${r.ads}`;
    return `
      <div class="lb-row ${r.you ? 'you' : ''}">
        <div class="lb-rank">${i + 1}</div>
        <div class="lb-name">${escapeHtml(r.name)}</div>
        ${r.you ? '<span class="lb-you-tag">YOU</span>' : ''}
        <div class="lb-val">${val}${unit === 'ads' ? ' ▶' : ''}</div>
      </div>`;
  }).join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── settings ───────────────────────────────────────────────────────────── */
function wireSettings() {
  for (const btn of $$('#scr-settings [data-close]')) btn.onclick = () => { audio.sfx('close'); closeScreens(); app?.onOverlayClosed(); };

  const name = $('#set-name');
  name.value = ST.S.name;
  name.onchange = name.onblur = () => {
    const v = ST.rename(name.value);
    name.value = v;
    toast(`Name set to “${v}”`);
    renderBoard();
  };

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

  let armed = false;
  $('#set-reset').onclick = () => {
    const btn = $('#set-reset');
    if (!armed) {
      armed = true; btn.textContent = 'Tap again to erase everything';
      setTimeout(() => { armed = false; btn.textContent = 'Reset all progress'; }, 3200);
      return;
    }
    ST.resetAll();
    armed = false; btn.textContent = 'Reset all progress';
    toast('Progress erased');
    app?.onReset();
  };
}

export function openSettings() {
  $('#set-name').value = ST.S.name;
  $('#set-sound').checked = ST.S.settings.sound;
  $('#set-music').checked = ST.S.settings.music;
  $('#set-haptics').checked = ST.S.settings.haptics;
  $('#set-ads').textContent = ST.S.stats.ads;
  $('#set-level').textContent = ST.S.level;
  $('#set-score').textContent = fmt(ST.S.totalScore);
  openScreen('scr-settings');
}
