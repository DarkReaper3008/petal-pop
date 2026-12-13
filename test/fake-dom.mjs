/* ============================================================================
   test/fake-dom.mjs — a deliberately tiny browser stand-in so the game logic
   can be exercised under plain Node (no browser, no npm deps).
   Only the surface the game actually touches is implemented.
   ========================================================================== */

class FakeContext {
  constructor() {
    this.globalAlpha = 1;
    this.fillStyle = '#000';
    this.strokeStyle = '#000';
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
    this.globalCompositeOperation = 'source-over';
    this.shadowBlur = 0; this.shadowColor = 'transparent';
    this.filter = 'none';
    this.imageSmoothingEnabled = true;
  }
  scale() {} save() {} restore() {} translate() {} rotate() {}
  setTransform() {} transform() {} resetTransform() {}
  getTransform() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; }
  beginPath() {} closePath() {} moveTo() {} lineTo() {}
  bezierCurveTo() {} quadraticCurveTo() {} arc() {} arcTo() {} ellipse() {} rect() {}
  clip() {} fill() {} stroke() {} fillRect() {} strokeRect() {} clearRect() {}
  drawImage() {} fillText() {} strokeText() {} setLineDash() {}
  getLineDash() { return []; }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  createConicGradient() { return { addColorStop() {} }; }
  createPattern() { return null; }
  measureText() { return { width: 0 }; }
  getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
  putImageData() {}
}

class FakeCanvas {
  constructor() {
    this.width = 300;
    this.height = 150;
    this.style = makeStyle();
    this._ctx = new FakeContext();
    this._listeners = {};
  }
  getContext() { return this._ctx; }
  toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='; }
  addEventListener(t, f) { (this._listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this._listeners[t] = (this._listeners[t] || []).filter((x) => x !== f); }
  dispatch(t, ev) { (this._listeners[t] || []).forEach((f) => f(ev)); }
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height };
  }
}

function makeStyle() {
  const base = {
    setProperty(k, v) { base[k] = v; },
    removeProperty(k) { delete base[k]; },
    getPropertyValue(k) { return base[k] ?? ''; },
  };
  return new Proxy(base, {
    set(t, k, v) { t[k] = v; return true; },
    get(t, k) { return k in t ? t[k] : ''; },
  });
}

function makeClassList() {
  const set = new Set();
  return {
    add(...c) { c.forEach((x) => set.add(x)); },
    remove(...c) { c.forEach((x) => set.delete(x)); },
    toggle(c, force) {
      if (force === undefined) { set.has(c) ? set.delete(c) : set.add(c); }
      else if (force) set.add(c);
      else set.delete(c);
    },
    contains(c) { return set.has(c); },
    get length() { return set.size; },
    _set: set,
  };
}

class FakeElement {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.style = makeStyle();
    this.classList = makeClassList();
    this.dataset = {};
    this.children = [];
    this._text = '';
    this.innerHTML = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.width = 300;
    this.height = 150;
    this._listeners = {};
  }
  getContext() { return new FakeContext(); }
  toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='; }
  addEventListener(t, f) { (this._listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this._listeners[t] = (this._listeners[t] || []).filter((x) => x !== f); }
  dispatch(t, ev = {}) { (this._listeners[t] || []).forEach((f) => f(ev)); }
  click() { this.dispatch('click', {}); if (typeof this.onclick === 'function') this.onclick({}); }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  closest() { return null; }
  appendChild(c) { this.children.push(c); return c; }
  remove() {}
  setPointerCapture() {}
  focus() {}
  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, right: 360, bottom: 100, width: 360, height: 100 };
  }
}

export function install({ width = 360, height = 640, dpr = 2 } = {}) {
  const elements = new Map();
  const winListeners = {};

  const elementFor = (sel) => {
    if (elements.has(sel)) return elements.get(sel);
    const el = new FakeElement('div');
    const m = sel.match(/^#([\w-]+)/);
    if (m) el.id = m[1];
    const cls = sel.match(/^\.([\w-]+)/);
    if (cls) el.classList.add(cls[1]);
    elements.set(sel, el);
    return el;
  };

  const doc = {
    createElement(tag) { return tag === 'canvas' ? new FakeCanvas() : new FakeElement(tag); },
    querySelector(sel) { return elementFor(sel); },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
    visibilityState: 'visible',
    body: new FakeElement('body'),
    documentElement: new FakeElement('html'),
  };

  let rafQueue = [];
  let vclock = performance.now();     // virtual clock so pumped frames advance dt
  const timerQueue = new Map();   // id -> { fn, due, repeat, interval }
  let timerId = 0;

  const win = {
    devicePixelRatio: dpr,
    innerWidth: width,
    innerHeight: height,
    addEventListener(t, f) { (winListeners[t] ||= []).push(f); },
    removeEventListener(t, f) { winListeners[t] = (winListeners[t] || []).filter((x) => x !== f); },
    dispatch(t, ev = {}) { (winListeners[t] || []).forEach((f) => f(ev)); },
    location: { reload() {} },
    localStorage: null,
    AudioContext: undefined,
    webkitAudioContext: undefined,
    setTimeout(fn, delay) {
      const id = ++timerId;
      timerQueue.set(id, { fn, due: vclock + delay, repeat: false });
      return id;
    },
    clearTimeout(id) { timerQueue.delete(id); },
    setInterval(fn, interval) {
      const id = ++timerId;
      timerQueue.set(id, { fn, due: vclock + interval, repeat: true, interval });
      return id;
    },
    clearInterval(id) { timerQueue.delete(id); },
  };

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  const globals = {
    window: win,
    document: doc,
    localStorage,
    navigator: { vibrate: () => true, userAgent: 'node-test' },
    requestAnimationFrame: (f) => { rafQueue.push(f); return rafQueue.length; },
    cancelAnimationFrame: () => { rafQueue = []; },
    setTimeout: (fn, delay) => win.setTimeout(fn, delay),
    clearTimeout: (id) => win.clearTimeout(id),
    setInterval: (fn, delay) => win.setInterval(fn, delay),
    clearInterval: (id) => win.clearInterval(id),
    devicePixelRatio: dpr,
    HTMLCanvasElement: FakeCanvas,
    HTMLElement: FakeElement,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => vclock },
  };

  for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true });

  return {
    window: win,
    document: doc,
    elements,
    /** Run `frames` animation frames, each advancing a virtual clock by `dtMs`. */
    pump(frames = 1, dtMs = 16.7) {
      let ran = 0;
      for (let i = 0; i < frames; i++) {
        vclock += dtMs;
        // fire timers whose due time has passed
        for (const [id, t] of timerQueue) {
          if (t.due <= vclock) {
            t.fn();
            if (t.repeat) t.due = vclock + t.interval;
            else timerQueue.delete(id);
          }
        }
        const q = rafQueue;
        rafQueue = [];
        for (const cb of q) { cb(vclock); ran++; }
        if (!q.length && timerQueue.size === 0) break;
      }
      return ran;
    },
    /** Advance virtual time by `ms` and process all timers/frames. */
    wait: async (ms) => {
      const frames = Math.ceil(ms / 16.7);
      for (let i = 0; i < frames; i++) {
        vclock += 16.7;
        for (const [id, t] of timerQueue) {
          if (t.due <= vclock) {
            t.fn();
            if (t.repeat) t.due = vclock + t.interval;
            else timerQueue.delete(id);
          }
        }
        const q = rafQueue;
        rafQueue = [];
        for (const cb of q) cb(vclock);
      }
    },
  };
}
