// -----------------------------------------------------------------------------
// Procedural mix built from the original game's engine / foley recordings
// -----------------------------------------------------------------------------

const FILES = {
  engine: 'engine.mp3',
  engine2: 'engine2.mp3',
  wind: 'wind.mp3',
  roll: 'roll.mp3',
  gravel: 'gravel_roll.mp3',
  skid: 'skid.mp3',
  hit1: 'hit1.mp3',
  hit2: 'hit2.mp3',
  hit3: 'hit3.mp3',
  scrape: 'scrape.mp3',
  suspension: 'suspension.mp3',
  horn: 'horn.mp3',
  shift: 'shift.mp3',
  ambience: 'ambience.mp3',
  music: 'music.mp3',
};

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.ready = false;
    this.muted = false;
    this.volume = 0.7;
    this.loops = {};
    this._started = false;
    this._horn = false;
    this._musicOn = false;
    this._lastHit = 0;
    this._engineOn = false;
  }

  async load(onProgress) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.24;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);

    const entries = Object.entries(FILES);
    let done = 0;
    await Promise.all(entries.map(async ([key, file]) => {
      try {
        const res = await fetch('assets/' + file);
        const data = await res.arrayBuffer();
        this.buffers[key] = await this.ctx.decodeAudioData(data);
      } catch (err) {
        console.warn('[audio] failed to load', file, err);
      }
      done++;
      if (onProgress) onProgress(done / entries.length);
    }));
    this.ready = true;
  }

  async unlock() {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (_) { /* ignore */ }
    }
    if (!this._started) {
      this._started = true;
      this._buildLoops();
    }
  }

  _buildLoops() {
    const ctx = this.ctx;
    const make = (key, { gain = 0, rate = 1, filter = null, loop = true } = {}) => {
      const buf = this.buffers[key];
      if (!buf) return null;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = loop;
      src.playbackRate.value = rate;
      let node = src;
      let filt = null;
      if (filter) {
        filt = ctx.createBiquadFilter();
        filt.type = filter.type || 'lowpass';
        filt.frequency.value = filter.frequency || 800;
        filt.Q.value = filter.Q || 0.7;
        node.connect(filt);
        node = filt;
      }
      const g = ctx.createGain();
      g.gain.value = gain;
      node.connect(g);
      g.connect(this.master);
      src.start(ctx.currentTime + Math.random() * 0.05);
      return { src, gain: g, filter: filt };
    };

    this.loops.engine = make('engine', {
      gain: 0,
      filter: { type: 'lowpass', frequency: 900, Q: 0.9 },
    });
    this.loops.engine2 = make('engine2', {
      gain: 0,
      filter: { type: 'bandpass', frequency: 480, Q: 1.2 },
    });
    this.loops.wind = make('wind', { gain: 0, filter: { type: 'highpass', frequency: 420 } });
    this.loops.roll = make('roll', { gain: 0 });
    this.loops.gravel = make('gravel', { gain: 0 });
    this.loops.skid = make('skid', { gain: 0, filter: { type: 'bandpass', frequency: 1600, Q: 0.8 } });
    this.loops.ambience = make('ambience', { gain: 0.13 });
    this.loops.music = make('music', { gain: 0 });
    this.loops.horn = make('horn', { gain: 0 });
  }

  _target(loop, value, tc = 0.08) {
    if (!loop) return;
    loop.gain.gain.setTargetAtTime(value, this.ctx.currentTime, tc);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.08);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.06);
  }

  setMusic(on) {
    this._musicOn = on;
    if (this.loops.music) this._target(this.loops.music, on ? 0.24 : 0.0, 0.5);
  }

  setHorn(on) {
    if (on === this._horn) return;
    this._horn = on;
    if (this.loops.horn) this._target(this.loops.horn, on ? 0.36 : 0, 0.03);
  }

  setEngine({ rpm, throttle, speed, slip, onRoad, braking }) {
    if (!this.ready || !this._started) return;
    const t = this.ctx.currentTime;
    const load = Math.min(1, Math.abs(throttle) * 0.9 + Math.abs(rpm) * 0.25);
    const base = 0.20 + load * 0.20;
    const rate = 0.68 + rpm * 1.05;
    if (this.loops.engine) {
      this.loops.engine.src.playbackRate.setTargetAtTime(rate, t, 0.06);
      this._target(this.loops.engine, base, 0.06);
      if (this.loops.engine.filter) {
        this.loops.engine.filter.frequency.setTargetAtTime(520 + rpm * 1900 + throttle * 500, t, 0.08);
      }
    }
    if (this.loops.engine2) {
      this.loops.engine2.src.playbackRate.setTargetAtTime(rate * 0.5, t, 0.07);
      this._target(this.loops.engine2, base * 0.5, 0.07);
    }

    const sp = Math.min(75, Math.abs(speed));
    const windGain = Math.min(0.32, (sp / 75) ** 1.5 * 0.32);
    this._target(this.loops.wind, windGain, 0.18);

    const rolling = Math.min(0.24, (sp / 60) * 0.24);
    if (onRoad) {
      this._target(this.loops.roll, rolling, 0.15);
      this._target(this.loops.gravel, 0, 0.12);
    } else {
      this._target(this.loops.roll, 0, 0.12);
      this._target(this.loops.gravel, Math.min(0.3, rolling * 1.5), 0.12);
    }

    const skid = Math.min(0.34, slip * (sp / 28) * 0.34);
    this._target(this.loops.skid, skid, 0.08);
    if (this.loops.skid) this.loops.skid.src.playbackRate.setTargetAtTime(0.85 + slip * 0.45, t, 0.1);
  }

  stopDrivingSounds() {
    if (!this._started) return;
    for (const key of ['engine', 'engine2', 'wind', 'roll', 'gravel', 'skid']) {
      this._target(this.loops[key], 0, 0.2);
    }
  }

  playOneShot(key, volume = 0.5, rate = 1) {
    if (!this.ready || !this.ctx || !this.buffers[key]) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[key];
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(this.master);
    src.start();
  }

  hit(intensity = 1) {
    if (!this.ready) return;
    const now = performance.now();
    if (now - this._lastHit < 90) return;
    this._lastHit = now;
    const names = ['hit1', 'hit2', 'hit3'];
    const key = names[(Math.random() * names.length) | 0];
    this.playOneShot(key, Math.min(0.9, 0.2 + intensity * 0.55), 0.9 + Math.random() * 0.2);
    if (intensity > 0.5) this.playOneShot('scrape', Math.min(0.4, intensity * 0.25), 0.9 + Math.random() * 0.25);
  }

  scrape(intensity = 1) {
    if (!this.ready) return;
    this.playOneShot('scrape', Math.min(0.35, 0.08 + intensity * 0.2), 1.0 + Math.random() * 0.3);
  }

  shift(up = true) {
    if (!this.ready) return;
    this.playOneShot('shift', 0.35, up ? 1.0 : 0.92);
  }

  landing(strength = 1) {
    if (!this.ready) return;
    this.playOneShot('suspension', Math.min(0.5, 0.1 + strength * 0.3), 0.9 + Math.random() * 0.2);
  }

  hornTap() {
    this.playOneShot('horn', 0.4, 1.0);
  }
}
