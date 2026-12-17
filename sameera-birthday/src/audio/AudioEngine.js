/*
  AudioEngine — every sound in the experience is synthesised live with the Web Audio API.
  No audio files: nothing to license, nothing to 404, ~0 KB of downloads.

  Signal flow:
    music  ─┐
    drones ─┼─> master ─> compressor ─> speakers
    sfx    ─┘      ▲
    (music, sfx) ──┴─ reverb send (convolver with a generated impulse response)

  Browsers block audio until a user gesture, so init() must be called from the
  "Reveal" click handler.
*/

const F = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// Note numbers (MIDI). Key of F major.
const N = { C4: 60, D4: 62, E4: 64, F4: 65, G4: 67, A4: 69, Bb4: 70, C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, Bb5: 82, C6: 84 };

// "Happy Birthday to You" — melody is public domain. [note, beats]
const MELODY = [
  ['C5', 0.75], ['C5', 0.25], ['D5', 1], ['C5', 1], ['F5', 1], ['E5', 2],
  ['C5', 0.75], ['C5', 0.25], ['D5', 1], ['C5', 1], ['G5', 1], ['F5', 2],
  ['C5', 0.75], ['C5', 0.25], ['C6', 1], ['A5', 1], ['F5', 1], ['E5', 1], ['D5', 1],
  ['Bb5', 0.75], ['Bb5', 0.25], ['A5', 1], ['F5', 1], ['G5', 1], ['F5', 3],
];
// chord per 3-beat bar under the melody (after the 1-beat pickup)
const MELODY_CHORDS = [
  ['F3', 'A3', 'C4'], ['C3', 'G3', 'Bb3', 'E4'], ['C3', 'G3', 'Bb3', 'E4'], ['F3', 'A3', 'C4'],
  ['F3', 'A3', 'Eb4'], ['Bb2', 'D4', 'F4'], ['C3', 'G3', 'Bb3', 'E4'], ['F3', 'A3', 'C4', 'F4'],
];
// gentle interlude: F – Dm – Bb – C, 4 beats each
const INTERLUDE = [
  ['F3', 'A3', 'C4', 'E4'], ['D3', 'F3', 'A3', 'C4'], ['Bb2', 'D3', 'F3', 'A3'], ['C3', 'E3', 'G3', 'Bb3'],
];
const NAME = {
  C3: 48, D3: 50, E3: 52, F3: 53, G3: 55, A3: 57, Bb2: 46, Bb3: 58, Eb4: 63, C4: 60, D4: 62, E4: 64, F4: 65, A4: 69,
  ...N,
};
const midi = (n) => NAME[n];

class AudioEngine {
  ctx = null;
  muted = false;
  started = false;
  _droneTarget = 0;
  _lastDroneSet = 0;
  _schedulerId = null;

  init() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return; // very old browser: the show still runs, silently
    const ctx = (this.ctx = new AC());

    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -16;
    this.comp.ratio.value = 3;
    this.comp.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.comp);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.4);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.55;
    this.reverb.connect(this.reverbGain).connect(this.master);

    this.music = this._bus(0.42, 0.7);
    this.sfx = this._bus(0.8, 0.35);
    this.drones = ctx.createGain();
    this.drones.gain.value = 0;
    this.drones.connect(this.master);

    this.noise = this._noiseBuffer(2);
    this._initDroneHum();

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else this.ctx.resume();
    });
  }

  _bus(gain, send) {
    const g = this.ctx.createGain();
    g.gain.value = gain;
    g.connect(this.master);
    const s = this.ctx.createGain();
    s.gain.value = send;
    g.connect(s).connect(this.reverb);
    return g;
  }

  // Exponentially decaying stereo noise = a convincing hall reverb impulse.
  _impulse(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  _noiseBuffer(seconds) {
    const rate = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, Math.floor(rate * seconds), rate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      // slightly pinkened white noise (softer than pure white)
      const w = Math.random() * 2 - 1;
      b = 0.97 * b + 0.03 * w;
      d[i] = w * 0.5 + b * 3;
    }
    return buf;
  }

  _noiseSource() {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    return s;
  }

  // ───────────────────────────── drones ─────────────────────────────
  _initDroneHum() {
    const ctx = this.ctx;
    // airy rotor wash
    const n = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.value = 0.5;
    n.connect(bp).connect(ng).connect(this.drones);
    n.start();
    // distant motor whine: detuned saws through a low-pass, with a blade-flutter LFO
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const wg = ctx.createGain();
    wg.gain.value = 0.05;
    [180, 183.5, 241].forEach((f) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(lp);
      o.start();
    });
    lp.connect(wg).connect(this.drones);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 7.3;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 0.02;
    lfo.connect(lfoAmt).connect(wg.gain);
    lfo.start();
  }

  /** 0..1 — average swarm speed. Called every frame; the audio param is set at most ~10x/s. */
  setDroneIntensity(v) {
    if (!this.ctx || !this.started) return;
    const now = this.ctx.currentTime;
    if (now - this._lastDroneSet < 0.1) return;
    this._lastDroneSet = now;
    this.drones.gain.setTargetAtTime(0.012 + v * 0.13, now, 0.4);
  }

  // ───────────────────────────── music ─────────────────────────────
  startMusic() {
    if (!this.ctx || this.started) return;
    this.started = true;
    this._buildSong();
    this._songStart = this.ctx.currentTime + 0.15;
    this._cursor = 0;
    this._schedulerId = setInterval(() => this._schedule(), 50);
    this._schedule();
  }

  _buildSong() {
    const ev = [];
    const bpm = 76;
    const beat = 60 / bpm;
    let t = 0;
    const interlude = (bars, arp = true) => {
      for (let b = 0; b < bars; b++) {
        const ch = INTERLUDE[b % INTERLUDE.length];
        ev.push({ t, type: 'pad', notes: ch, len: beat * 4.2 });
        ev.push({ t, type: 'bass', note: midi(ch[0]) - 12, len: beat * 4 });
        if (arp) {
          const pat = [0, 2, 1, 3, 2, 1, 3, 2];
          pat.forEach((p, k) => ev.push({ t: t + k * beat * 0.5, type: 'box', note: midi(ch[p]) + 12, vel: k % 2 ? 0.16 : 0.24 }));
        }
        t += beat * 4;
      }
    };
    const melody = (octave = 0, vel = 0.36) => {
      const start = t;
      let mt = 0;
      MELODY.forEach(([n, d]) => {
        ev.push({ t: start + mt * beat * 1.1, type: 'box', note: midi(n) + octave, vel, sparkle: true });
        mt += d;
      });
      MELODY_CHORDS.forEach((ch, i) => {
        const ct = start + (1 + i * 3) * beat * 1.1;
        ev.push({ t: ct, type: 'pad', notes: ch, len: beat * 3.4 });
        ev.push({ t: ct, type: 'bass', note: midi(ch[0]) - 12, len: beat * 3 });
      });
      t = start + mt * beat * 1.1 + beat;
    };
    interlude(2, false); // soft opening pads while drones take off
    interlude(4);
    melody();
    interlude(4);
    melody(12, 0.28);
    interlude(4);
    this._events = ev;
    this._songLen = t;
  }

  _schedule() {
    if (!this.ctx) return;
    const ahead = this.ctx.currentTime + 0.25;
    const ev = this._events;
    // loop forever: walk the event list, wrapping with a growing offset
    for (;;) {
      const loop = Math.floor(this._cursor / ev.length);
      const e = ev[this._cursor % ev.length];
      const when = this._songStart + loop * this._songLen + e.t;
      if (when > ahead) break;
      if (when > this.ctx.currentTime - 0.05) this._play(e, Math.max(when, this.ctx.currentTime));
      this._cursor++;
    }
  }

  _play(e, when) {
    if (e.type === 'box') this._musicBox(F(e.note), when, e.vel, e.sparkle);
    else if (e.type === 'pad') this._pad(e.notes.map((n) => F(midi(n))), when, e.len);
    else if (e.type === 'bass') this._bass(F(e.note), when, e.len);
  }

  // Music box: a sine "tine" with faint inharmonic overtones and a fast decay.
  _musicBox(freq, when, vel = 0.3, sparkle = false, out = this.music) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 2.4);
    g.connect(out);
    [
      [1, 1],
      [2, 0.18],
      [4.2, sparkle ? 0.07 : 0.04],
    ].forEach(([mult, amp]) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      const og = ctx.createGain();
      og.gain.value = amp;
      o.connect(og).connect(g);
      o.start(when);
      o.stop(when + 2.5);
    });
  }

  // Warm pad: detuned triangle/saw pairs through a soft low-pass, slow swell.
  _pad(freqs, when, len) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(500, when);
    lp.frequency.linearRampToValueAtTime(1100, when + len * 0.5);
    lp.frequency.linearRampToValueAtTime(600, when + len + 1.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.05, when + 1.2);
    g.gain.setValueAtTime(0.05, when + len);
    g.gain.linearRampToValueAtTime(0, when + len + 1.8);
    lp.connect(g).connect(this.music);
    freqs.forEach((f) => {
      [-6, 6].forEach((cents, k) => {
        const o = ctx.createOscillator();
        o.type = k ? 'sawtooth' : 'triangle';
        o.frequency.value = f;
        o.detune.value = cents;
        const og = ctx.createGain();
        og.gain.value = k ? 0.25 : 0.6;
        o.connect(og).connect(lp);
        o.start(when);
        o.stop(when + len + 2);
      });
    });
  }

  _bass(freq, when, len) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.16, when + 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, when + len + 0.6);
    o.connect(g).connect(this.music);
    o.start(when);
    o.stop(when + len + 0.7);
  }

  // ───────────────────────────── sfx ─────────────────────────────
  /** Cinematic reveal: a rising shimmer that lands on a deep boom + bell chord at `inSeconds`. */
  playReveal(inSeconds = 4) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const hit = ctx.currentTime + inSeconds;
    const swellLen = Math.min(3, inSeconds);

    // reverse-cymbal style swell
    const n = this._noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2500, hit - swellLen);
    hp.frequency.exponentialRampToValueAtTime(7000, hit);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, hit - swellLen);
    ng.gain.exponentialRampToValueAtTime(0.2, hit - 0.02);
    ng.gain.linearRampToValueAtTime(0, hit + 0.05);
    n.connect(hp).connect(ng).connect(this.sfx);
    n.start(hit - swellLen);
    n.stop(hit + 0.2);

    // sub boom
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(90, hit);
    o.frequency.exponentialRampToValueAtTime(32, hit + 1.6);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, hit);
    og.gain.exponentialRampToValueAtTime(0.7, hit + 0.02);
    og.gain.exponentialRampToValueAtTime(0.001, hit + 3);
    o.connect(og).connect(this.sfx);
    o.start(hit);
    o.stop(hit + 3.1);

    // shimmering bell chord, lightly arpeggiated
    [N.F5, N.A5, N.C6, N.F5 + 12, N.A5 + 12].forEach((m, i) =>
      this._musicBox(F(m), hit + i * 0.05, 0.16, true, this.sfx),
    );
  }

  /** Little harp glissando for "Make a Wish". */
  playWish() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + 0.02;
    const scale = [N.F4, N.G4, N.A4, N.C5, N.D5, N.F5, N.G5, N.A5, N.C6, N.C6 + 5];
    scale.forEach((m, i) => this._musicBox(F(m), now + i * 0.07, 0.2, true, this.sfx));
  }

  /** Firework: boom + crackle, delayed by distance the way real sound lags light. */
  playFirework(distance = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const delay = 0.25 + distance * 0.9; // light arrives instantly, sound at ~343 m/s
    const vol = 0.55 / (0.6 + distance);
    const t = ctx.currentTime + delay;

    const n = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 1.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 1.6);
    n.connect(lp).connect(g).connect(this.sfx);
    n.start(t, Math.random());
    n.stop(t + 1.7);

    // crackle: short high clicks scattered after the bang
    const crackles = 10 + Math.floor(Math.random() * 14);
    for (let i = 0; i < crackles; i++) {
      const ct = t + 0.35 + Math.random() * 1.1;
      const s = this._noiseSource();
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(vol * 0.35 * Math.random(), ct);
      cg.gain.exponentialRampToValueAtTime(0.0001, ct + 0.03);
      s.connect(hp).connect(cg).connect(this.sfx);
      s.start(ct, Math.random());
      s.stop(ct + 0.04);
    }
  }

  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.15);
  }
}

export const audio = new AudioEngine();
