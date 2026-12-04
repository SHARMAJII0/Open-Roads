import { CAR_SPECS } from './car.js';
import { clamp } from './util.js';

// -----------------------------------------------------------------------------
// DOM / HUD / menus
// -----------------------------------------------------------------------------

export const PAINTS = [
  { name: 'Arctic White', hex: '#e9eaec' },
  { name: 'Graphite', hex: '#3a3f46' },
  { name: 'Midnight', hex: '#12161c' },
  { name: 'Racing Red', hex: '#b21f24' },
  { name: 'Signal Orange', hex: '#d9661b' },
  { name: 'Sunburst', hex: '#e3b52a' },
  { name: 'Forest', hex: '#265138' },
  { name: 'Ocean', hex: '#1d3f73' },
  { name: 'Ice Blue', hex: '#86aecb' },
  { name: 'Burgundy', hex: '#5d1b2c' },
];

export const TIMES = [
  { label: 'DAWN', value: 0.285 },
  { label: 'MORNING', value: 0.37 },
  { label: 'MIDDAY', value: 0.52 },
  { label: 'GOLDEN', value: 0.715 },
  { label: 'SUNSET', value: 0.785 },
  { label: 'NIGHT', value: 0.93 },
];

const $ = (id) => document.getElementById(id);

const MAP_EXTENT = 1200;
const MAP_PAD = 4;

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

export class UI {
  constructor() {
    this.loading = $('loading');
    this.menu = $('menu');
    this.hud = $('hud');
    this.pause = $('pause');
    this.settings = $('settings');
    this.controls = $('controls');

    this.loadingFill = $('loading-bar-fill');
    this.loadingPct = $('loading-pct');
    this.loadingStatus = $('loading-status');
    this.loadingTip = $('loading-tip');

    this.carList = $('car-list');
    this.colorList = $('color-list');
    this.timeList = $('time-list');
    this.mapList = $('map-list');
    this.mapName = $('map-name');
    this.mapBlurb = $('map-blurb');
    this.worldSize = $('world-size');
    this.worldExtra = $('world-extra');
    this.specPower = $('spec-power');
    this.specDrive = $('spec-drive');
    this.specSpeed = $('spec-speed');
    this.menuBest = $('menu-best');

    this.speedCanvas = $('speed-canvas');
    this.speedCtx = this.speedCanvas.getContext('2d');
    this.gearEl = $('gear');
    this.rpmFill = $('rpm-fill');
    this.odometer = $('odometer');
    this.compass = $('compass');
    this.mapCoords = $('map-coords');
    this.mapSpeed = $('map-speed');
    this.minimap = $('minimap');
    this.mapCtx = this.minimap.getContext('2d');

    this.damagePct = $('damage-pct');
    this.damageFill = $('damage-fill');
    this.sysEngine = $('sys-engine');
    this.sysWheels = $('sys-wheels');
    this.sysBody = $('sys-body');
    this.pillTime = $('pill-time');
    this.pillSurface = $('pill-surface');
    this.pillCruise = $('pill-cruise');
    this.hint = $('hint');
    this.centerMsg = $('center-msg');
    this.toastEl = $('toast');
    this.fpsEl = $('fps');
    this.flash = $('flash');
    this.fade = $('fade');
    this.speedlines = $('speedlines');
    this.pauseStats = $('pause-stats');

    this.speedCtxScale = 1;
    this._sizeCanvases();

    this.handlers = {};
    this.selectedCar = 'sedan';
    this.selectedPaint = PAINTS[0].hex;
    this.selectedTime = 0.38;
    this.selectedMap = 'alpine';
    this.maps = [];
    this._mapExtent = MAP_EXTENT;
    this.selectedCamera = 'chase';
    this.quality = 'high';
    this.showFps = false;

    this._toastTimer = 0;
    this._centerTimer = 0;
    this._hintTimer = 0;
    this._mapStatic = null;
    this._mapDirty = true;
    this._lastMapDraw = 0;
    this._timeLabel = 'DAY';
    this._surface = 'ASPHALT';
    this._maxSpeed = 220;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._fps = 60;
    this._baseScreen = 'menu';
    this._overlay = null;
    this._damageFlashCooldown = 0;

    this._bindStatic();
  }

  _sizeCanvases() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.speedCanvas.width = Math.round(300 * dpr);
    this.speedCanvas.height = Math.round(300 * dpr);
    this.speedCtxScale = dpr;

    this.minimap.width = Math.round(204 * dpr);
    this.minimap.height = Math.round(204 * dpr);
    this.mapScale = dpr;
  }

  _bindStatic() {
    const click = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', fn);
    };

    click('btn-play', () => this._fire('play'));
    click('btn-controls', () => this.openControls());
    click('btn-settings', () => this.openSettings());
    click('btn-quit', () => this._fire('quit'));
    click('btn-resume', () => this._fire('resume'));
    click('btn-pause-settings', () => this.openSettings('pause'));
    click('btn-pause-controls', () => this.openControls('pause'));
    click('btn-pause-restart', () => this._fire('restart'));
    click('btn-settings-close', () => this.closeOverlay());
    click('btn-controls-close', () => this.closeOverlay());

    // Segmented controls
    this._seg('set-quality', (value) => {
      this.quality = value;
      this._fire('quality', value);
    });
    this._seg('set-camera', (value) => {
      this.selectedCamera = value;
      this._fire('camera', value);
    });
    this._seg('set-fps', (value) => {
      this.showFps = value === 'on';
      this.fpsEl.classList.toggle('hidden', !this.showFps);
    });
    this._seg('set-fullscreen', (value) => {
      this._fire('fullscreen', value === 'on');
    });

    const vol = $('set-volume');
    if (vol) {
      vol.addEventListener('input', () => this._fire('volume', Number(vol.value) / 100));
    }
    const time = $('set-time');
    if (time) {
      time.addEventListener('input', () => {
        const t = Number(time.value) / 100;
        this.selectedTime = t;
        this.setTimeLabelFromValue(t);
        this._fire('time', t);
        this._syncTimeChips();
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.code === 'F11') {
        e.preventDefault();
        this._fire('fullscreenToggle');
      }
    });
  }

  _seg(id, onChange) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-value]');
      if (!btn) return;
      for (const b of el.querySelectorAll('button')) b.classList.toggle('active', b === btn);
      onChange(btn.dataset.value);
    });
  }

  _fire(name, value) {
    const h = this.handlers[name];
    if (h) h(value);
  }

  bind(handlers) {
    Object.assign(this.handlers, handlers);
  }

  // ---------------------------------------------------------------------------
  // Menu construction
  // ---------------------------------------------------------------------------

  buildMenu({ car, paint, time, map, maps }) {
    this.selectedCar = car;
    this.selectedPaint = paint;
    this.selectedTime = time;
    this.selectedMap = map || 'alpine';
    this.maps = Array.isArray(maps) ? maps : [];

    this.mapList.innerHTML = '';
    for (const m of this.maps) {
      const btn = document.createElement('button');
      btn.className = 'chip map-card' + (m.id === this.selectedMap ? ' active' : '');
      btn.dataset.id = m.id;
      btn.innerHTML = `<b>${m.name}</b><small>${m.badge}</small>`;
      btn.addEventListener('click', () => {
        if (m.id === this.selectedMap) return;
        this.selectedMap = m.id;
        this._syncMapChips();
        this._fire('map', m.id);
      });
      this.mapList.appendChild(btn);
    }
    this._syncMapSummary();

    this.carList.innerHTML = '';
    for (const spec of CAR_SPECS) {
      const btn = document.createElement('button');
      btn.className = 'chip' + (spec.id === car ? ' active' : '');
      btn.dataset.id = spec.id;
      btn.innerHTML = `<span>${spec.name.toUpperCase()}</span><small>${spec.driveLabel} · ${spec.power} HP</small>`;
      btn.addEventListener('click', () => {
        this.selectedCar = spec.id;
        this._syncCarChips();
        this.setSpec(spec);
        this._fire('car', spec.id);
      });
      this.carList.appendChild(btn);
    }

    this.colorList.innerHTML = '';
    for (const p of PAINTS) {
      const btn = document.createElement('button');
      btn.className = 'swatch' + (p.hex === paint ? ' active' : '');
      btn.dataset.hex = p.hex;
      btn.style.background = p.hex;
      btn.title = p.name;
      btn.addEventListener('click', () => {
        this.selectedPaint = p.hex;
        for (const b of this.colorList.children) b.classList.toggle('active', b === btn);
        this._fire('paint', p.hex);
      });
      this.colorList.appendChild(btn);
    }

    this.timeList.innerHTML = '';
    for (const t of TIMES) {
      const btn = document.createElement('button');
      btn.className = 'chip' + (Math.abs(t.value - time) < 0.02 ? ' active' : '');
      btn.dataset.value = String(t.value);
      btn.textContent = t.label;
      btn.addEventListener('click', () => {
        this.selectedTime = t.value;
        this._syncTimeChips();
        this.setTimeLabelFromValue(t.value);
        const slider = $('set-time');
        if (slider) slider.value = String(Math.round(t.value * 100));
        this._fire('time', t.value);
      });
      this.timeList.appendChild(btn);
    }

    this.setSpec(CAR_SPECS.find((s) => s.id === car) || CAR_SPECS[0]);
    this.setTimeLabelFromValue(time);
  }

  _syncCarChips() {
    for (const b of this.carList.children) {
      b.classList.toggle('active', b.dataset.id === this.selectedCar);
    }
  }

  _syncMapChips() {
    if (!this.mapList) return;
    for (const b of this.mapList.children) {
      b.classList.toggle('active', b.dataset.id === this.selectedMap);
    }
    this._syncMapSummary();
  }

  _syncMapSummary() {
    const m = this.maps.find((item) => item.id === this.selectedMap) || this.maps[0];
    if (!m) return;
    if (this.mapName) this.mapName.textContent = m.name.toUpperCase();
    if (this.mapBlurb) this.mapBlurb.textContent = m.blurb || '';
    if (this.worldSize) {
      const km = ((m.extent || 1200) * 2) / 1000;
      this.worldSize.textContent = `${km.toFixed(1)} km open world`;
    }
    if (this.worldExtra) {
      const count = m.traffic?.count ?? 8;
      const surface = m.road?.surface === 'DIRT' ? 'Dirt trails' : 'Live traffic';
      this.worldExtra.textContent = `${surface} · ${count} cars · Destructible bodywork`;
    }
  }

  setMap(id) {
    this.selectedMap = id;
    this._syncMapChips();
  }

  setTimeValue(t) {
    this.selectedTime = t;
    this.setTimeLabelFromValue(t);
    const slider = $('set-time');
    if (slider) slider.value = String(Math.round(t * 100));
    this._syncTimeChips();
  }

  _syncTimeChips() {
    for (const b of this.timeList.children) {
      b.classList.toggle('active', Math.abs(Number(b.dataset.value) - this.selectedTime) < 0.02);
    }
  }

  setSpec(spec) {
    if (!spec) return;
    this.specPower.textContent = spec.power + ' HP';
    this.specDrive.textContent = spec.driveLabel;
    this.specSpeed.textContent = Math.round(spec.topSpeed * 0.621) + ' MPH';
    this._maxSpeed = Math.ceil((spec.topSpeed + 15) / 20) * 20;
  }

  setTimeLabelFromValue(t) {
    if (t < 0.23 || t > 0.91) this._timeLabel = 'NIGHT';
    else if (t < 0.32) this._timeLabel = 'DAWN';
    else if (t < 0.68) this._timeLabel = 'DAY';
    else if (t < 0.77) this._timeLabel = 'GOLDEN';
    else if (t < 0.86) this._timeLabel = 'DUSK';
    else this._timeLabel = 'NIGHT';
    if (this.pillTime) this.pillTime.querySelector('span').textContent = this._timeLabel;
  }

  setCameraMode(mode) {
    this.selectedCamera = mode;
    const el = $('set-camera');
    if (el) for (const b of el.querySelectorAll('button')) b.classList.toggle('active', b.dataset.value === mode);
  }

  setBest(km) {
    if (!this.menuBest) return;
    if (km > 0.05) {
      this.menuBest.textContent = `Best drive: ${km >= 100 ? km.toFixed(0) : km.toFixed(1)} km`;
    } else {
      this.menuBest.textContent = 'No drives yet';
    }
  }

  setSeg(id, value) {
    const el = $(id);
    if (!el) return;
    for (const b of el.querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.value === String(value));
    }
  }

  setQuality(q) {
    this.quality = q;
    this.setSeg('set-quality', q);
  }

  setVolumeValue(v) {
    const vol = $('set-volume');
    if (vol) vol.value = String(Math.round(clamp01(v) * 100));
  }

  setFullscreenState(on) {
    this.setSeg('set-fullscreen', on ? 'on' : 'off');
  }

  setFpsVisible(on) {
    this.showFps = on;
    this.setSeg('set-fps', on ? 'on' : 'off');
    this.fpsEl.classList.toggle('hidden', !on);
  }

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------

  showLoading() {
    this.loading.classList.remove('hidden');
    this.menu.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.pause.classList.add('hidden');
    this._overlay = null;
  }

  setLoading(pct, text) {
    const p = clamp(pct, 0, 1);
    this.loadingFill.style.width = (p * 100).toFixed(1) + '%';
    this.loadingPct.textContent = Math.round(p * 100) + '%';
    if (text) this.loadingStatus.textContent = text;
  }

  showMenu() {
    this._overlay = null;
    this.loading.classList.add('hidden');
    this.menu.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.settings.classList.add('hidden');
    this.controls.classList.add('hidden');
    document.body.classList.remove('playing');
  }

  showHUD() {
    this.loading.classList.add('hidden');
    this.menu.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.pause.classList.add('hidden');
    this.settings.classList.add('hidden');
    this.controls.classList.add('hidden');
    this._overlay = null;
    this._hintTimer = 0;
    this.hint.classList.remove('faded');
    document.body.classList.add('playing');
  }

  showPause(stats) {
    this.pause.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this._overlay = null;
    if (this.pauseStats && stats) this.pauseStats.textContent = stats;
  }

  hidePause() {
    this.pause.classList.add('hidden');
    this.hud.classList.remove('hidden');
  }

  openSettings(base) {
    this._baseScreen = base || (this.pause.classList.contains('hidden') ? 'menu' : 'pause');
    this._overlay = 'settings';
    this.settings.classList.remove('hidden');
    this.pause.classList.add('hidden');
    this.menu.classList.add('hidden');
    const slider = $('set-time');
    if (slider) slider.value = String(Math.round(this.selectedTime * 100));
    const vol = $('set-volume');
    if (vol && this.handlers.getVolume) vol.value = String(Math.round(this.handlers.getVolume() * 100));
  }

  openControls(base) {
    this._baseScreen = base || (this.pause.classList.contains('hidden') ? 'menu' : 'pause');
    this._overlay = 'controls';
    this.controls.classList.remove('hidden');
    this.pause.classList.add('hidden');
    this.menu.classList.add('hidden');
  }

  closeOverlay() {
    this.settings.classList.add('hidden');
    this.controls.classList.add('hidden');
    this._overlay = null;
    if (this._baseScreen === 'pause') {
      this.pause.classList.remove('hidden');
      this.hud.classList.add('hidden');
    } else {
      this.menu.classList.remove('hidden');
      this.hud.classList.add('hidden');
    }
  }

  get overlayOpen() {
    return this._overlay !== null;
  }

  // ---------------------------------------------------------------------------
  // Feedback
  // ---------------------------------------------------------------------------

  toast(text, duration = 2.4) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this._toastTimer = duration;
  }

  message(text, duration = 1.6) {
    this.centerMsg.textContent = text;
    this.centerMsg.classList.add('show');
    this._centerTimer = duration;
  }

  flashHit(strength = 1) {
    if (this._damageFlashCooldown > 0) return;
    this._damageFlashCooldown = 0.25;
    this.flash.classList.remove('hit');
    // reflow to restart the animation
    void this.flash.offsetWidth;
    this.flash.style.opacity = String(Math.min(0.9, strength));
    this.flash.classList.add('hit');
  }

  fadeOut(onDone) {
    this.fade.classList.add('active');
    setTimeout(() => {
      if (onDone) onDone();
    }, 380);
  }

  fadeIn() {
    this.fade.classList.remove('active');
  }

  setSpeedlines(amount) {
    this.speedlines.style.opacity = String(clamp(amount, 0, 0.85));
  }

  // ---------------------------------------------------------------------------
  // HUD update
  // ---------------------------------------------------------------------------

  update(dt, state) {
    if (this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) this.toastEl.classList.remove('show');
    }
    if (this._centerTimer > 0) {
      this._centerTimer -= dt;
      if (this._centerTimer <= 0) this.centerMsg.classList.remove('show');
    }
    if (this._damageFlashCooldown > 0) this._damageFlashCooldown -= dt;

    this._hintTimer += dt;
    if (this._hintTimer > 14 && !this.hint.classList.contains('faded')) {
      this.hint.classList.add('faded');
    }

    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.4) {
      this._fps = this._fpsFrames / this._fpsAccum;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      if (this.showFps) this.fpsEl.textContent = Math.round(this._fps) + ' FPS';
    }

    if (!this.hud.classList.contains('hidden')) {
      this._drawSpeedometer(state);
      this._drawMinimap(state);
      this._updatePanels(state);
    }
  }

  _updatePanels(state) {
    const kmh = Math.abs(state.speed) * 3.6;
    this.gearEl.textContent = state.gear === -1 ? 'R' : state.gear === 0 ? 'N' : String(state.gear);
    this.rpmFill.style.width = (clamp01(state.rpm) * 100).toFixed(1) + '%';
    this.odometer.textContent = (state.odometer || 0).toFixed(1) + ' km';

    const d = clamp(state.damage || 0, 0, 100);
    this.damagePct.textContent = Math.round(d) + '%';
    this.damageFill.style.width = d + '%';
    this.damagePct.style.color = d > 66 ? '#ff5c4d' : d > 33 ? '#ffb347' : '#5ddc8a';

    this._setSystem(this.sysEngine, state.engineDamage || 0);
    this._setSystem(this.sysWheels, state.wheelDamage || 0);
    this._setSystem(this.sysBody, state.bodyDamage || 0);

    this.pillSurface.querySelector('span').textContent = state.surface || 'ASPHALT';
    this.pillTime.querySelector('span').textContent = state.timeLabel || this._timeLabel;
    if (this.pillCruise) {
      this.pillCruise.classList.toggle('on', state.cruise > 0);
      if (state.cruise > 0) {
        this.pillCruise.querySelector('span').textContent = 'CRUISE ' + Math.round(state.cruise);
      }
    }

    const p = state.position;
    this.mapCoords.textContent = `${p.x.toFixed(0)}, ${p.z.toFixed(0)}`;
    this.mapSpeed.textContent = Math.round(kmh) + ' km/h';

    const headingDeg = (state.heading * 180) / Math.PI;
    const dirs = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
    let k = Math.round(((headingDeg + 360) % 360) / 45) % 8;
    this.compass.textContent = dirs[k];

    const speedlines = clamp((kmh - 85) / 130, 0, 0.9);
    this.setSpeedlines(speedlines * (state.quality === 'low' ? 0.5 : 1));
  }

  _setSystem(el, value) {
    if (!el) return;
    el.classList.toggle('warn', value > 25 && value <= 60);
    el.classList.toggle('bad', value > 60);
  }

  _drawSpeedometer(state) {
    const ctx = this.speedCtx;
    const dpr = this.speedCtxScale;
    const S = 300;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);

    const cx = S / 2;
    const cy = S / 2 + 6;
    const r = 118;
    const start = Math.PI * 0.72;
    const end = Math.PI * 2.28;
    const max = this._maxSpeed;

    // backdrop disc
    const bg = ctx.createRadialGradient(cx, cy - 12, 10, cx, cy, 145);
    bg.addColorStop(0, 'rgba(16, 22, 30, 0.80)');
    bg.addColorStop(0.68, 'rgba(9, 13, 18, 0.62)');
    bg.addColorStop(1, 'rgba(6, 9, 13, 0.05)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, 142, 0, Math.PI * 2);
    ctx.fill();

    // tick marks
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const a = start + (end - start) * f;
      const major = i % 2 === 0;
      const len = major ? 12 : 7;
      const r0 = r - len;
      ctx.strokeStyle = f > 0.82 ? 'rgba(255, 80, 60, ' + (major ? 0.9 : 0.5) + ')'
        : 'rgba(200, 216, 232, ' + (major ? 0.65 : 0.3) + ')';
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }

    // arc track
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 20, start, end);
    ctx.stroke();

    // active arc
    const kmh = Math.abs(state.speed) * 3.6;
    const frac = clamp(kmh / max, 0, 1);
    if (frac > 0.002) {
      const grad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
      grad.addColorStop(0, '#63d6ff');
      grad.addColorStop(0.55, '#ffb347');
      grad.addColorStop(1, '#ff5c3d');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4.5;
      ctx.shadowColor = 'rgba(255, 179, 71, 0.65)';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 20, start, start + (end - start) * frac);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // needle dot
    const na = start + (end - start) * frac;
    const nx = cx + Math.cos(na) * (r - 20);
    const ny = cy + Math.sin(na) * (r - 20);
    ctx.fillStyle = '#ffd79a';
    ctx.shadowColor = 'rgba(255, 200, 120, 0.95)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(nx, ny, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // digital speed
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f4f8fc';
    ctx.font = '700 58px Quantico, sans-serif';
    ctx.fillText(String(Math.round(kmh)), cx, cy - 14);
    ctx.fillStyle = 'rgba(160, 178, 196, 0.85)';
    ctx.font = '700 9px Quantico, sans-serif';
    ctx.letterSpacing = '0.32em';
    ctx.fillText('KM/H', cx, cy + 6);
    ctx.letterSpacing = '0px';

    // small unit and redline label
    ctx.fillStyle = 'rgba(255, 110, 80, 0.75)';
    ctx.font = '700 8px Quantico, sans-serif';
    ctx.fillText('REDLINE', cx + 78, cy + 62);
    ctx.fillStyle = 'rgba(140, 156, 172, 0.65)';
    ctx.textAlign = 'left';
    ctx.fillText('0', cx - 108, cy + 68);
    ctx.textAlign = 'right';
    ctx.fillText(String(max), cx + 108, cy + 68);
    ctx.textAlign = 'center';
  }

  buildMinimap(roads, extent = MAP_EXTENT) {
    if (!roads) return;
    const size = 204;
    const dpr = this.mapScale || 1;
    const worldExtent = extent || MAP_EXTENT;
    this._mapExtent = worldExtent;
    const canvas = document.createElement('canvas');
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const toX = (x) => ((x + worldExtent) / (worldExtent * 2)) * (size - MAP_PAD * 2) + MAP_PAD;
    const toY = (z) => ((z + worldExtent) / (worldExtent * 2)) * (size - MAP_PAD * 2) + MAP_PAD;

    // background
    const bg = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size * 0.7);
    bg.addColorStop(0, '#101a23');
    bg.addColorStop(1, '#080d12');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // faint grid
    ctx.strokeStyle = 'rgba(120, 160, 190, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const p = (i / 6) * size;
      ctx.beginPath(); ctx.moveTo(p, 4); ctx.lineTo(p, size - 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(4, p); ctx.lineTo(size - 4, p); ctx.stroke();
    }

    // contour-ish rim ring
    ctx.strokeStyle = 'rgba(90, 140, 160, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, (size / 2 - 8), 0, Math.PI * 2);
    ctx.stroke();

    const lines = roads.mapLines(2);
    for (const line of lines) {
      const pts = line.pts;
      if (!pts.length) continue;
      ctx.beginPath();
      ctx.moveTo(toX(pts[0]), toY(pts[1]));
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(toX(pts[i]), toY(pts[i + 1]));
      if (line.closed) ctx.closePath();
      if (line.main) {
        ctx.strokeStyle = 'rgba(255, 179, 71, 0.9)';
        ctx.lineWidth = 2.2;
        ctx.shadowColor = 'rgba(255, 170, 60, 0.6)';
        ctx.shadowBlur = 6;
      } else {
        ctx.strokeStyle = 'rgba(150, 170, 185, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.shadowBlur = 0;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // compass tick
    ctx.fillStyle = 'rgba(230, 240, 250, 0.5)';
    ctx.font = '700 7px Quantico, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', size / 2, 11);

    this._mapStatic = canvas;
    this._mapDirty = false;
  }

  _drawMinimap(state) {
    const ctx = this.mapCtx;
    const dpr = this.mapScale || 1;
    const size = 204;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    if (this._mapStatic) {
      ctx.drawImage(this._mapStatic, 0, 0, size, size);
    } else {
      ctx.fillStyle = '#0a1015';
      ctx.fillRect(0, 0, size, size);
    }

    const toX = (x) => ((x + this._mapExtent) / (this._mapExtent * 2)) * (size - MAP_PAD * 2) + MAP_PAD;
    const toY = (z) => ((z + this._mapExtent) / (this._mapExtent * 2)) * (size - MAP_PAD * 2) + MAP_PAD;

    if (state.traffic) {
      ctx.fillStyle = 'rgba(120, 200, 255, 0.9)';
      for (const t of state.traffic) {
        ctx.beginPath();
        ctx.arc(toX(t.x), toY(t.z), 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const px = toX(state.position.x);
    const py = toY(state.position.z);
    const heading = state.heading;
    // Canvas +Y is map +Z; heading 0 = +X, so the triangle points along (cos, sin).
    const dirX = Math.cos(heading);
    const dirY = Math.sin(heading);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(dirY, dirX) + Math.PI / 2);
    ctx.shadowColor = 'rgba(255, 190, 90, 0.95)';
    ctx.shadowBlur = 9;
    ctx.fillStyle = '#ffcf7a';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5.5);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // view cone
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(dirY, dirX) + Math.PI / 2);
    const cone = ctx.createLinearGradient(0, 0, 0, -34);
    cone.addColorStop(0, 'rgba(255, 200, 120, 0.22)');
    cone.addColorStop(1, 'rgba(255, 200, 120, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 34, -Math.PI / 2 - 0.48, -Math.PI / 2 + 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
