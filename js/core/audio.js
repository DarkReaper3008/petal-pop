/* ============================================================================
   js/core/audio.js — every sound is synthesized at runtime with the Web Audio
   API. No audio files ship with the game (zero bytes of assets).
   ========================================================================== */

import { clamp } from './util.js';

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.sfxOn = true;
    this.musicOn = true;
    this.noiseBuf = null;
    this._timer = null;
    this._nextNote = 0;
    this._step = 0;
    this._started = false;
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    // gentle limiter/compressor so cascades and win stings never clip
    if (this.ctx.createDynamicsCompressor) {
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold?.setValueAtTime?.(-10, this.ctx.currentTime);
      comp.knee?.setValueAtTime?.(14, this.ctx.currentTime);
      comp.ratio?.setValueAtTime?.(4, this.ctx.currentTime);
      comp.attack?.setValueAtTime?.(0.004, this.ctx.currentTime);
      comp.release?.setValueAtTime?.(0.18, this.ctx.currentTime);
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    } else {
      this.master.connect(this.ctx.destination);
    }

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = this.sfxOn ? 0.85 : 0;
    this.sfxBus.connect(this.master);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = this.musicOn ? 0.24 : 0;
    this.musicBus.connect(this.master);

    // one-shot noise buffer reused by every percussive sound
    const len = this.ctx.sampleRate * 1;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    if (this.musicOn) this.startMusic();
  }

  setSfx(on)  { this.sfxOn = on; if (this.sfxBus) this.sfxBus.gain.value = on ? 0.85 : 0; }
  setMusic(on) {
    this.musicOn = on;
    if (!this.musicBus) return;
    this.musicBus.gain.value = on ? 0.24 : 0;
    if (on) this.startMusic(); else this.stopMusic();
  }

  /* ── primitives ──────────────────────────────────────────────────────── */
  tone({ f = 440, to = null, dur = .15, type = 'sine', gain = .5, when = 0, bus = null }) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.02, dur * .2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(bus || this.sfxBus);
    osc.start(t0); osc.stop(t0 + dur + .03);
  }

  noise({ dur = .18, gain = .4, f = 1200, q = 1, when = 0, bus = null }) {
    if (!this.ctx || !this.noiseBuf) return;
    const t0 = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass'; flt.frequency.value = f; flt.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(bus || this.sfxBus);
    src.start(t0); src.stop(t0 + dur + .02);
  }

  /* ── game sounds ─────────────────────────────────────────────────────── */
  sfx(name) {
    if (!this.ctx || !this.sfxOn) return;
    switch (name) {
      case 'tap':
        this.tone({ f: 740, to: 980, dur: .07, type: 'triangle', gain: .28 }); break;
      case 'hover':
        this.tone({ f: 980, to: 1120, dur: .04, type: 'sine', gain: .09 }); break;
      case 'select':
        this.tone({ f: 620, to: 880, dur: .08, type: 'sine', gain: .24 });
        this.tone({ f: 1180, dur: .05, type: 'triangle', gain: .10, when: .02 }); break;
      case 'swap':
        this.tone({ f: 420, to: 690, dur: .10, type: 'triangle', gain: .32 });
        this.noise({ dur: .06, gain: .08, f: 1800, q: 2.0 }); break;
      case 'nope':
        this.tone({ f: 210, to: 145, dur: .14, type: 'sawtooth', gain: .20 });
        this.tone({ f: 175, to: 115, dur: .15, type: 'sawtooth', gain: .16, when: .07 }); break;
      case 'pop':
        this.noise({ dur: .16, gain: .28, f: 2100 + Math.random() * 900, q: 1.5 });
        this.tone({ f: 540 + Math.random() * 200, to: 960, dur: .11, type: 'triangle', gain: .20 });
        this.tone({ f: 1080 + Math.random() * 260, dur: .06, type: 'sine', gain: .10, when: .02 }); break;
      case 'coin':
        this.tone({ f: 1180, dur: .06, type: 'square', gain: .16 });
        this.tone({ f: 1568, dur: .14, type: 'triangle', gain: .20, when: .055 });
        this.tone({ f: 2093, dur: .10, type: 'sine', gain: .10, when: .09 }); break;
      case 'heart':
        this.tone({ f: 520, to: 780, dur: .12, type: 'sine', gain: .30 });
        this.tone({ f: 780, to: 1040, dur: .18, type: 'sine', gain: .24, when: .10 }); break;
      case 'click':
        this.tone({ f: 920, to: 1240, dur: .05, type: 'triangle', gain: .22 }); break;
      case 'open':
        this.tone({ f: 500, to: 920, dur: .16, type: 'sine', gain: .26 });
        this.tone({ f: 750, to: 1120, dur: .12, type: 'triangle', gain: .10, when: .04 }); break;
      case 'close':
        this.tone({ f: 900, to: 520, dur: .14, type: 'sine', gain: .22 }); break;
      case 'hammer':
        this.noise({ dur: .22, gain: .5, f: 680, q: .8 });
        this.tone({ f: 190, to: 65, dur: .24, type: 'square', gain: .30 }); break;
      case 'rake':
        for (let i = 0; i < 4; i++) this.noise({ dur: .08, gain: .22, f: 1400 + i * 380, q: 1.6, when: i * .045 });
        this.tone({ f: 440, to: 880, dur: .20, type: 'triangle', gain: .20 }); break;
      case 'shuffle':
        for (let i = 0; i < 6; i++) this.tone({ f: 500 + i * 95, dur: .06, type: 'triangle', gain: .17, when: i * .035 }); break;
      case 'boost':
        for (let i = 0; i < 3; i++) this.tone({ f: 660 * (1 + i * .34), dur: .15, type: 'sine', gain: .25, when: i * .065 }); break;
      case 'levelStart':
        [523, 659, 784].forEach((f, i) => this.tone({ f, dur: .18, type: 'triangle', gain: .22, when: i * .07 })); break;
      case 'unlock':
        [587, 740, 880, 1175].forEach((f, i) => this.tone({ f, dur: .24, type: 'sine', gain: .22, when: i * .08 }));
        this.noise({ dur: .35, gain: .10, f: 4200, q: .8, when: .06 }); break;
      case 'milestone':
        this.tone({ f: 988, dur: .14, type: 'triangle', gain: .22 });
        this.tone({ f: 1319, dur: .22, type: 'sine', gain: .22, when: .07 }); break;
      case 'star':
        this.tone({ f: 1560, dur: .30, type: 'sine', gain: .24 });
        this.tone({ f: 2080, dur: .34, type: 'sine', gain: .16, when: .05 }); break;
      case 'win': {
        const seq = [523, 659, 784, 1046, 1318];
        seq.forEach((f, i) => this.tone({ f, dur: .32, type: 'triangle', gain: .28, when: i * .10 }));
        this.noise({ dur: .55, gain: .14, f: 5200, q: .6, when: .1 });
        break;
      }
      case 'lose': {
        const seq = [440, 392, 330, 262];
        seq.forEach((f, i) => this.tone({ f, dur: .30, type: 'sine', gain: .24, when: i * .14 }));
        break;
      }
      case 'ad':
        for (let i = 0; i < 5; i++) this.tone({ f: 640 + i * 130, dur: .09, type: 'triangle', gain: .18, when: i * .07 }); break;
      case 'chain': {
        // pitch rises with the cascade depth — the classic match-3 reward
        const scale = [0, 2, 4, 7, 9, 11, 12, 14, 16, 19];
        const semi = scale[clamp((this._chain || 1) - 1, 0, scale.length - 1)];
        const base = 392 * Math.pow(2, semi / 12);
        this.tone({ f: base, to: base * 1.5, dur: .22, type: 'triangle', gain: .30 });
        this.tone({ f: base * 2, dur: .16, type: 'sine', gain: .14, when: .03 });
        break;
      }
      case 'special':
        // ascending shimmer when a new power bloom grows
        [660, 880, 1175].forEach((f, i) => this.tone({ f, dur: .16, type: 'triangle', gain: .22, when: i * .055 }));
        this.noise({ dur: .22, gain: .08, f: 4200, q: 1.1, when: .04 });
        break;
      case 'line':
        // energetic swoosh for row / column / burst blooms
        this.noise({ dur: .26, gain: .26, f: 2400, q: .8 });
        this.tone({ f: 520, to: 1320, dur: .20, type: 'sawtooth', gain: .11 });
        this.tone({ f: 780, to: 1560, dur: .18, type: 'triangle', gain: .18, when: .03 });
        break;
      case 'rainbow':
        // bright arpeggio for the colour-clearing bloom
        [523, 659, 784, 1046, 1318, 1568].forEach((f, i) =>
          this.tone({ f, dur: .22, type: 'sine', gain: .20, when: i * .045 }));
        [0, 2, 3].forEach((semi, i) => {
          const f = 659.25 * Math.pow(2, semi / 12);
          this.tone({ f, dur: .30, type: 'triangle', gain: .12, when: .08 + i * .04 });
        });
        this.noise({ dur: .38, gain: .10, f: 5600, q: .6, when: .08 });
        break;
      default: break;
    }
  }

  /** Play a match chime pitched by cascade depth (1 = first clear). */
  chain(depth) {
    this._chain = clamp(depth, 1, 10);
    this.sfx('chain');
  }

  /* ── music: a soft 4-chord meadow loop, scheduled with lookahead ─────── */
  startMusic() {
    if (!this.ctx || this._timer) return;
    this._nextNote = this.ctx.currentTime + .1;
    this._step = 0;
    this._timer = setInterval(() => this._schedule(), 40);
  }

  stopMusic() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }

  _schedule() {
    if (!this.ctx) return;
    const bpm = 76, beat = 60 / bpm, eighth = beat / 2;
    while (this._nextNote < this.ctx.currentTime + .25) {
      const s = this._step;
      const bar = Math.floor(s / 8) % 4;
      const chord = [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]][bar];
      const when = this._nextNote - this.ctx.currentTime;

      // pad on the downbeat of each bar
      if (s % 8 === 0) {
        chord.forEach((f) => this.tone({ f, dur: eighth * 7.4, type: 'sine', gain: .10, when, bus: this.musicBus }));
        this.tone({ f: chord[0] / 2, dur: eighth * 7.4, type: 'triangle', gain: .07, when, bus: this.musicBus });
      }
      // gentle pentatonic plucks
      const melody = [0, 2, 4, 7, 9, 12, 9, 7];
      if (s % 2 === 0) {
        const semi = melody[(s / 2 + bar) % melody.length];
        this.tone({ f: 523.25 * Math.pow(2, semi / 12), dur: .5, type: 'triangle', gain: .075, when, bus: this.musicBus });
      }
      // soft shaker
      if (s % 4 === 2) this.noise({ dur: .05, gain: .035, f: 6500, q: .7, when, bus: this.musicBus });

      this._nextNote += eighth;
      this._step++;
    }
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); }
  resume()  { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
}

export const audio = new AudioEngine();
