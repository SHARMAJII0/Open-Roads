import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { UI, PAINTS, TIMES } from './ui.js';
import { RoadNetwork, ROAD_HALF } from './roads.js';
import { Terrain, WORLD_SIZE } from './terrain.js';
import { SkySystem } from './sky.js';
import { createEnvironment } from './environment.js';
import { CarAssets, PlayerVehicle, buildStaticCar, CAR_SPECS, specById } from './car.js';
import { TrafficSystem } from './traffic.js';
import { buildProps } from './props.js';
import { MAPS, mapById, mapExtent } from './maps.js';
import { ParticleFX } from './particles.js';
import { AudioSystem } from './audio.js';
import { clamp, lerp, damp, mod, smoothstep, TAU } from './util.js';

// -----------------------------------------------------------------------------
// Open Roads - main game
// -----------------------------------------------------------------------------

const SAVE_KEY = 'openroads.save.v2';
const FIXED_DT = 1 / 60;

const params = new URLSearchParams(location.search);
const isCapture = params.has('autostart');
const isDemo = params.has('demo');
const isDebug = params.has('debug');

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (_) {
    return {};
  }
}

function persist(save) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) { /* ignore */ }
}

function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

const storedSave = loadSave();
const save = Object.assign({
  car: 'sedan',
  paint: PAINTS[0].hex,
  map: 'alpine',
  time: 0.38,
  camera: 'chase',
  quality: 'high',
  volume: 0.7,
  muted: false,
  fps: false,
  bestKm: 0,
}, storedSave);

if (params.has('map')) save.map = params.get('map');
let currentMap = mapById(save.map);
save.map = currentMap.id;
if (storedSave.time == null) save.time = currentMap.time;

if (params.has('time')) save.time = clamp(Number(params.get('time')), 0, 1);
if (params.has('camera')) save.camera = params.get('camera');
if (params.has('car')) save.car = params.get('car');

const canvas = document.getElementById('game');
const ui = new UI();

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.environment = createEnvironment(renderer);
scene.environmentIntensity = 0.85;
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.16, 6200);
camera.position.set(0, 30, 40);

let world = null;
let eventQueue = null;
let roads = null;
let terrain = null;
let props = null;
let sky = null;
let assets = null;
let traffic = null;
let particles = null;
let audio = null;
let player = null;
let preview = null;

let state = 'loading';
let fixedAccum = 0;
let lastFrame = performance.now();
let menuTime = 0;
let tripKm = 0;
let maxSpeed = 0;
let autoLights = false;
let headlightsOverride = null;
let impactCooldown = 0;
let shake = 0;
let engineSmokeTimer = 0;
let dustTimer = 0;
const cruise = { active: false, target: 0 };
let debugTimer = 0;
let elapsed = 0;

const keys = new Set();
const input = { throttle: 0, brake: 0, steer: 0, handbrake: false };

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

const photo = { active: false, yaw: 0.7, pitch: 0.28, dist: 8, dragging: false, lastX: 0, lastY: 0 };

const demo = { active: isDemo, s: 0, timer: 0, steer: 0, stuck: 0, reverse: 0 };

let spawn = null;
let currentSpec = specById(save.car);
let currentPaint = save.paint;
let lastPointer = null;

// -----------------------------------------------------------------------------
// Boot sequence
// -----------------------------------------------------------------------------

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function describeError(err) {
  if (!err) return 'Unknown error';
  return err.stack || err.message || String(err);
}

async function boot() {
  ui.showLoading();
  ui.setLoading(0.02, 'Starting engine…');
  await nextFrame();

  try {
    await RAPIER.init();
  } catch (err) {
    console.error('[openroads] Rapier init failed', err);
    ui.setLoading(0, 'Physics failed to start: ' + describeError(err));
    return;
  }

  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.numSolverIterations = 7;
  eventQueue = new RAPIER.EventQueue(true);

  ui.setLoading(0.06, 'Surveying terrain…');
  await nextFrame();

  roads = new RoadNetwork(renderer, currentMap);
  scene.add(roads.group);

  ui.setLoading(0.16, 'Grading the landscape…');
  await nextFrame();

  terrain = new Terrain(roads, currentMap);
  scene.add(terrain.mesh);
  terrain.createCollider(world);
  roads.createColliders(world);

  ui.setLoading(0.4, 'Planting forests…');
  await nextFrame();

  spawn = roads.spawnPoint();
  props = buildProps({ scene, world, roads, terrain, spawn, profile: currentMap });

  ui.setLoading(0.56, 'Painting the sky…');
  await nextFrame();

  sky = new SkySystem(scene, renderer);
  sky.setTime(save.time, true);

  particles = new ParticleFX(scene);

  ui.setLoading(0.63, 'Loading vehicles…');
  await nextFrame();

  assets = new CarAssets();
  await assets.load((p) => {
    ui.setLoading(0.63 + p * 0.3, p < 0.99 ? 'Loading vehicles…' : 'Warming up the paint shop…');
  });

  ui.setLoading(0.94, 'Starting traffic…');
  await nextFrame();

  traffic = new TrafficSystem({
    assets,
    scene,
    world,
    road: roads.mainLoop,
    terrain,
    playerSpawnAt: spawn.at,
    profile: currentMap,
  });

  audio = new AudioSystem();
  audio.volume = save.muted ? 0 : save.volume;
  audio.muted = Boolean(save.muted);

  ui.setLoading(0.96, 'Tuning the engine note…');
  await nextFrame();

  try {
    await audio.load((p) => ui.setLoading(0.96 + p * 0.035, 'Tuning the engine note…'));
  } catch (err) {
    console.warn('[openroads] audio unavailable', err);
  }

  ui.setLoading(1, 'Ready.');

  // ---- UI / settings ----
  ui.buildMinimap(roads, mapExtent(currentMap));
  ui.buildMenu({ car: save.car, paint: save.paint, time: save.time, map: save.map, maps: MAPS });
  ui.setCameraMode(save.camera);
  ui.setQuality(save.quality);
  ui.setVolumeValue(save.volume);
  ui.setFpsVisible(Boolean(save.fps));
  ui.setBest(save.bestKm || 0);

  ui.bind({
    play: startDrive,
    map: (id) => { changeMap(id); },
    car: (id) => {
      currentSpec = specById(id);
      save.car = id;
      persist(save);
      rebuildPreview();
    },
    paint: (hex) => {
      currentPaint = hex;
      save.paint = hex;
      persist(save);
      rebuildPreview();
    },
    time: (t) => {
      save.time = t;
      persist(save);
      sky.setTime(t, true);
      applyNightMode();
    },
    camera: (mode) => {
      save.camera = mode;
      persist(save);
    },
    quality: (q) => {
      save.quality = q;
      persist(save);
      applyQuality(q);
    },
    volume: (v) => {
      save.volume = v;
      save.muted = false;
      persist(save);
      if (audio) { audio.setMuted(false); audio.setVolume(v); }
    },
    getVolume: () => (audio ? audio.volume : save.volume),
    fullscreen: (on) => setFullscreen(on),
    fullscreenToggle: () => setFullscreen(!document.fullscreenElement),
    fps: (on) => {
      save.fps = on;
      persist(save);
    },
    resume: resumeGame,
    restart: returnToMenu,
    quit: quitGame,
  });

  const quitBtn = document.getElementById('btn-quit');
  if (quitBtn && window.openRoadsDesktop) quitBtn.classList.remove('hidden');

  applyQuality(save.quality);
  applyNightMode();
  ui.showMenu();
  ui.fadeIn();

  buildPreview();
  updateMenuCamera(0.016, true);
  state = 'menu';
  window.__openroadsReady = true;

  if (isCapture) {
    // Tiny pause so the camera settles, then go straight into the drive.
    setTimeout(startDrive, 300);
  }

  console.log('[openroads] world ready ' + JSON.stringify({
    roads: roads.roads.length,
    props: props.colliderCount,
    traffic: traffic.cars.length,
  }));

  requestAnimationFrame(loop);
}

// -----------------------------------------------------------------------------
// Map switching
// -----------------------------------------------------------------------------

let mapSwitching = false;

function teardownWorld() {
  clearPreview();
  disposePlayer();
  if (traffic) { traffic.dispose(); traffic = null; }
  if (props) { props.dispose(); props = null; }
  if (terrain) { terrain.dispose(); terrain = null; }
  if (roads) { roads.dispose(); roads = null; }
  if (eventQueue) { eventQueue.free(); eventQueue = null; }
  if (world) { world.free(); world = null; }
  spawn = null;
}

async function changeMap(id) {
  if (mapSwitching || state !== 'menu') return;
  const profile = mapById(id);
  if (!profile || profile.id === currentMap.id) return;

  mapSwitching = true;
  state = 'loading';
  save.map = profile.id;
  save.time = profile.time;
  persist(save);
  ui.setMap(profile.id);
  ui.setTimeValue(save.time);
  ui.showLoading();
  ui.setLoading(0.04, `Building ${profile.name}…`);
  await nextFrame();

  try {
    teardownWorld();
    currentMap = profile;

    world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.numSolverIterations = 7;
    eventQueue = new RAPIER.EventQueue(true);

    ui.setLoading(0.18, `Laying roads across ${profile.name}…`);
    await nextFrame();
    roads = new RoadNetwork(renderer, currentMap);
    scene.add(roads.group);

    ui.setLoading(0.34, 'Grading the landscape…');
    await nextFrame();
    terrain = new Terrain(roads, currentMap);
    scene.add(terrain.mesh);
    terrain.createCollider(world);
    roads.createColliders(world);
    spawn = roads.spawnPoint();

    ui.setLoading(0.55, 'Building the scenery…');
    await nextFrame();
    props = buildProps({ scene, world, roads, terrain, spawn, profile: currentMap });

    ui.setLoading(0.78, 'Sending out traffic…');
    await nextFrame();
    traffic = new TrafficSystem({
      assets,
      scene,
      world,
      road: roads.mainLoop,
      terrain,
      playerSpawnAt: spawn.at,
      profile: currentMap,
    });

    sky.setTime(save.time, true);
    applyQuality(save.quality);
    applyNightMode();
    ui.buildMinimap(roads, mapExtent(currentMap));
    ui.setLoading(1, `${profile.name} is ready.`);
    await nextFrame();

    state = 'menu';
    ui.showMenu();
    ui.fadeIn();
    ui.setBest(save.bestKm || 0);
    camPos.set(0, 0, 0);
    camLook.set(0, 0, 0);
    menuTime = 0;
    buildPreview();
    updateMenuCamera(0.016, true);

    console.log('[openroads] map loaded ' + JSON.stringify({
      map: currentMap.id,
      roads: roads.roads.length,
      traffic: traffic.cars.length,
    }));
  } catch (err) {
    console.error('[openroads] map switch failed', err);
    state = 'menu';
    ui.showMenu();
    ui.toast('Could not build that map: ' + describeError(err), 4);
  } finally {
    mapSwitching = false;
  }
}

// -----------------------------------------------------------------------------
// Menu preview
// -----------------------------------------------------------------------------

function clearPreview() {
  if (!preview) return;
  preview.dispose?.();
  preview = null;
}

function buildPreview() {
  if (!assets) return;
  clearPreview();
  const model = buildStaticCar(assets, currentSpec, currentPaint, { lights: true });
  const surface = spawn.e + 0.05;
  model.group.position.set(spawn.x, surface + 0.6, spawn.z);
  model.group.rotation.y = -spawn.heading;
  scene.add(model.group);
  preview = model;
}

function rebuildPreview() {
  if (state !== 'menu') return;
  buildPreview();
}

function updateMenuCamera(dt, snap = false) {
  if (!preview) return;
  menuTime += dt;
  const p = preview.group.position;
  const heading = spawn.heading;
  const angle = heading + 0.82 + Math.sin(menuTime * 0.13) * 0.34;
  const dist = 7.4 + Math.sin(menuTime * 0.09) * 0.5;
  const targetX = p.x + Math.cos(angle) * dist;
  const targetZ = p.z + Math.sin(angle) * dist;
  const ground = terrain.heightAt(targetX, targetZ);
  const targetY = Math.max(
    p.y + 2.15,
    terrain.heightAt(p.x, p.z) + 2.1,
    ground + 1.25
  );
  const k = snap ? 1 : 1 - Math.exp(-2.2 * dt);
  camPos.x += (targetX - camPos.x) * k;
  camPos.y += (targetY - camPos.y) * k;
  camPos.z += (targetZ - camPos.z) * k;
  camera.position.copy(camPos);
  tmpV.set(
    p.x + Math.cos(heading) * 0.5,
    p.y + 0.62 + Math.sin(menuTime * 0.16) * 0.03,
    p.z + Math.sin(heading) * 0.5
  );
  camLook.lerp(tmpV, snap ? 1 : 1 - Math.exp(-3.5 * dt));
  camera.lookAt(camLook);

  const fov = 46;
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

// -----------------------------------------------------------------------------
// Starting / stopping a drive
// -----------------------------------------------------------------------------

function disposePlayer() {
  if (!player) return;
  if (player.groundShadow) {
    scene.remove(player.groundShadow);
    try { player.groundShadow.geometry.dispose(); } catch (_) { /* ignore */ }
    try { player.groundShadow.material.dispose(); } catch (_) { /* ignore */ }
  }
  try { world.removeRigidBody(player.body); } catch (_) { /* ignore */ }
  player.dispose?.();
  player = null;
}

function startDrive() {
  if (!assets || state === 'playing') return;
  clearPreview();

  const begin = () => {
    disposePlayer();
    if (traffic) traffic.reset();
    cruise.active = false;

    currentSpec = specById(save.car);
    currentPaint = save.paint;

    const surface = spawn.e + 0.05;
    player = new PlayerVehicle({
      assets,
      scene,
      world,
      spec: currentSpec,
      paint: currentPaint,
      position: { x: spawn.x, y: surface + 0.65, z: spawn.z },
      heading: spawn.heading,
    });

    tripKm = 0;
    maxSpeed = 0;
    shake = 0;
    impactCooldown = 0;
    demo.s = spawn.at;
    demo.timer = 0;
    demo.steer = 0;
    demo.stuck = 0;
    demo.reverse = 0;
    demo.active = isDemo;
    photo.active = false;
    headlightsOverride = null;
    fixedAccum = 0;

    // Snap the camera so the first frame is already framed correctly.
    updateDriveCamera(0.016, true);
    applyNightMode();
    applyQuality(save.quality);

    if (audio) {
      audio.unlock().then(() => {
        audio.setVolume(save.muted ? 0 : save.volume);
        audio.setMuted(Boolean(save.muted));
        audio.setMusic(false);
      });
    }

    ui.showHUD();
    ui.setCameraMode(save.camera);
    ui.fadeIn();
    state = 'playing';
    lastFrame = performance.now();

    ui.toast(getSpecGreeting(currentSpec));
    console.log('[openroads] drive started', currentSpec.id);
  };

  if (isCapture) begin();
  else ui.fadeOut(begin);
}

function getSpecGreeting(spec) {
  const greetings = {
    sedan: 'Sedan · comfort and control',
    sport: 'Sport · hold on tight',
    hatch: 'Hatch · light on its feet',
    suv: 'SUV · no road required',
    van: 'Van · the long way home',
    rally: 'Rally · gravel is a suggestion',
    coupe: 'Coupe · grand touring',
  };
  return greetings[spec.id] || spec.name;
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  if (audio) { audio.stopDrivingSounds(); audio.setHorn(false); }
  const stats = `${tripKm.toFixed(1)} km driven  ·  ${maxSpeed.toFixed(0)} km/h top speed  ·  ${Math.round(player ? player.damage : 0)}% damage`;
  ui.showPause(stats);
  shake = 0;
  if (audio) audio.playOneShot('shift', 0.2, 1.2);
}

function resumeGame() {
  if (state !== 'paused') return;
  if (ui.overlayOpen) { ui.closeOverlay(); return; }
  ui.hidePause();
  state = 'playing';
  lastFrame = performance.now();
  fixedAccum = 0;
  if (audio) audio.unlock();
}

function returnToMenu() {
  if (state === 'menu') return;
  state = 'menu';
  cruise.active = false;
  if (player) {
    save.bestKm = Math.max(save.bestKm || 0, tripKm);
    persist(save);
    ui.setBest(save.bestKm);
  }
  disposePlayer();
  if (audio) { audio.stopDrivingSounds(); audio.setHorn(false); }
  photo.active = false;
  ui.showMenu();
  buildPreview();
  camPos.set(0, 0, 0);
  camLook.set(0, 0, 0);
  menuTime = 0;
  updateMenuCamera(0.016, true);
  ui.fadeIn();
}

function quitGame() {
  if (window.openRoadsDesktop) {
    window.openRoadsDesktop.quit();
  } else {
    ui.toast('Quit is available in the desktop app', 2.2);
  }
}

// -----------------------------------------------------------------------------
// Settings
// -----------------------------------------------------------------------------

function applyQuality(quality) {
  quality = quality || 'high';
  let pixelRatio = 2.25;
  let shadow = 4096;
  let shadows = true;
  let fogDensityScale = 1;
  if (quality === 'low') { pixelRatio = 1; shadow = 1024; shadows = false; fogDensityScale = 1.15; }
  else if (quality === 'medium') { pixelRatio = 1.5; shadow = 2048; fogDensityScale = 1.05; }
  else { pixelRatio = 2.25; shadow = 4096; fogDensityScale = 1; }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatio));
  renderer.shadowMap.enabled = shadows;
  if (sky) {
    sky.sun.castShadow = shadows;
    if (sky.sun.shadow.mapSize.x !== shadow) {
      sky.sun.shadow.mapSize.set(shadow, shadow);
      if (sky.sun.shadow.map) {
        sky.sun.shadow.map.dispose();
        sky.sun.shadow.map = null;
      }
    }
    sky.fogDensityScale = fogDensityScale;
  }
  if (terrain && terrain.mesh) {
    terrain.mesh.receiveShadow = shadows;
  }
  scene.traverse((o) => {
    if (o.isMesh && !shadows) o.castShadow = false;
  });
  ui.setQuality(quality);
}

function applyNightMode() {
  const night = sky ? sky.night > 0.42 : false;
  if (props) props.setNight(night);
  if (player) {
    const lightsOn = headlightsOverride === null ? night : headlightsOverride;
    player.setHeadlights(lightsOn);
  }
  if (traffic) traffic.setNight(night);
}

async function setFullscreen(on) {
  try {
    if (window.openRoadsDesktop) {
      const next = await window.openRoadsDesktop.toggleFullscreen();
      ui.setFullscreenState(Boolean(next));
      return;
    }
    if (on) await document.documentElement.requestFullscreen();
    else if (document.fullscreenElement) await document.exitFullscreen();
  } catch (err) {
    console.warn('[openroads] fullscreen failed', err);
  }
}

document.addEventListener('fullscreenchange', () => {
  ui.setFullscreenState(Boolean(document.fullscreenElement));
});

// -----------------------------------------------------------------------------
// Input
// -----------------------------------------------------------------------------

const BLOCK_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyR', 'KeyC', 'KeyV', 'KeyL', 'KeyH', 'KeyM', 'KeyP', 'Escape', 'Enter', 'F11',
]);

window.addEventListener('keydown', (e) => {
  if (BLOCK_KEYS.has(e.code) && state === 'playing') e.preventDefault();

  if (e.code === 'Enter' && state === 'menu' && !ui.overlayOpen) {
    startDrive();
    return;
  }

  if (e.code === 'F11') {
    e.preventDefault();
    setFullscreen(!document.fullscreenElement);
    return;
  }

  if (e.code === 'Escape') {
    if (ui.overlayOpen) { ui.closeOverlay(); return; }
    if (state === 'playing') { pauseGame(); return; }
    if (state === 'paused') { resumeGame(); return; }
    if (state === 'menu') return;
  }

  if (state === 'paused' && !ui.overlayOpen) {
    if (e.code === 'KeyR') { resumeGame(); return; }
  }

  if (state !== 'playing' || ui.overlayOpen) return;

  if (e.code === 'KeyR' && !e.repeat) { resetCar(true); return; }
  if (e.code === 'KeyC' && !e.repeat) {
    cycleCamera();
    return;
  }
  if (e.code === 'KeyV' && !e.repeat) {
    toggleCruise();
    return;
  }
  if (e.code === 'KeyL' && !e.repeat) {
    const now = player ? player.headlightsOn : false;
    headlightsOverride = !now;
    applyNightMode();
    ui.toast('Headlights ' + (!now ? 'on' : 'off'), 1.4);
    return;
  }
  if (e.code === 'KeyH') { if (audio) audio.setHorn(true); }
  if (e.code === 'KeyM' && !e.repeat) {
    save.muted = !save.muted;
    persist(save);
    if (audio) audio.setMuted(save.muted);
    ui.toast(save.muted ? 'Audio muted' : 'Audio on', 1.4);
    return;
  }
  if (e.code === 'KeyP' && !e.repeat) {
    togglePhoto();
    return;
  }

  keys.add(e.code);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'KeyH' && audio) audio.setHorn(false);
});

window.addEventListener('blur', () => {
  keys.clear();
  if (audio) audio.setHorn(false);
});

window.addEventListener('pointerdown', (e) => {
  if (state !== 'playing' || !photo.active) return;
  photo.dragging = true;
  photo.lastX = e.clientX;
  photo.lastY = e.clientY;
  canvas.setPointerCapture?.(e.pointerId);
});

window.addEventListener('pointerup', () => { photo.dragging = false; });

window.addEventListener('pointermove', (e) => {
  if (!photo.dragging || !photo.active) return;
  const dx = e.clientX - photo.lastX;
  const dy = e.clientY - photo.lastY;
  photo.lastX = e.clientX;
  photo.lastY = e.clientY;
  photo.yaw -= dx * 0.006;
  photo.pitch = clamp(photo.pitch + dy * 0.0045, -0.25, 1.15);
});

window.addEventListener('wheel', (e) => {
  if (!photo.active) return;
  photo.dist = clamp(photo.dist + e.deltaY * 0.006, 3.2, 24);
}, { passive: true });

function cycleCamera() {
  const modes = ['chase', 'far', 'hood'];
  const i = modes.indexOf(save.camera);
  save.camera = modes[(i + 1) % modes.length];
  persist(save);
  ui.setCameraMode(save.camera);
  ui.toast('Camera: ' + save.camera.toUpperCase(), 1.2);
}

function togglePhoto() {
  if (!player) return;
  photo.active = !photo.active;
  if (photo.active) {
    photo.yaw = player.heading + Math.PI * 0.72;
    photo.pitch = 0.28;
    photo.dist = 7.2;
    ui.message('PHOTO MODE', 1.6);
  } else {
    ui.message('', 0.1);
  }
}

function readGamepad() {
  if (!navigator.getGamepads) return null;
  const pads = navigator.getGamepads();
  for (const pad of pads) {
    if (!pad) continue;
    const dead = (v) => (Math.abs(v) < 0.14 ? 0 : v);
    const steerAxis = dead(pad.axes[0] || 0);
    const throttleAxis = pad.buttons[7]?.value || 0;
    const brakeAxis = pad.buttons[6]?.value || 0;
    const stickY = dead(pad.axes[1] || 0);
    if (Math.abs(steerAxis) + throttleAxis + brakeAxis + Math.abs(stickY) > 0.05) {
      return {
        steer: clamp(steerAxis, -1, 1),
        throttle: clamp(Math.max(throttleAxis, stickY < 0 ? -stickY : 0), 0, 1),
        brake: clamp(Math.max(brakeAxis, stickY > 0 ? stickY : 0), 0, 1),
        handbrake: Boolean(pad.buttons[0]?.pressed),
      };
    }
    if (pad.buttons[0]?.pressed) {
      return { steer: 0, throttle: 0, brake: 0, handbrake: true };
    }
  }
  return null;
}

function readInput() {
  let throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
  let brake = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
  let steer = 0;
  // Input steering is +1 for RIGHT. Rapier's positive wheel angle points left,
  // so car.js negates this before applying it to the wheels.
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer -= 1;
  let handbrake = keys.has('Space');

  const pad = readGamepad();
  if (pad) {
    if (pad.throttle > 0.01) throttle = Math.max(throttle, pad.throttle);
    if (pad.brake > 0.01) brake = Math.max(brake, pad.brake);
    if (Math.abs(pad.steer) > 0.01) steer = pad.steer;
    if (pad.handbrake) handbrake = true;
  }

  input.throttle = clamp(throttle, 0, 1);
  input.brake = clamp(brake, 0, 1);
  input.steer = clamp(steer, -1, 1);
  input.handbrake = handbrake;
  input.highBeam = keys.has('ShiftLeft') || keys.has('ShiftRight');
  return input;
}

// -----------------------------------------------------------------------------
// Demo autopilot
// -----------------------------------------------------------------------------

function demoTick(dt) {
  const road = roads.mainLoop;
  const p = player.position;
  const h = player.heading;

  // Keep a virtual arc-length cursor near the car.
  demo.timer -= dt;
  if (demo.timer <= 0) {
    demo.timer = 0.5;
    let best = Infinity;
    let bestAt = demo.s;
    const n = road.samples.length;
    for (let i = 0; i < n; i += 2) {
      const s = road.samples[i];
      const d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2;
      if (d < best) { best = d; bestAt = s.at; }
    }
    demo.s = bestAt;
  }

  if (demo.reverse > 0) {
    demo.reverse -= dt;
    input.throttle = 0;
    input.brake = 0.85;
    input.steer = demo.steer > 0 ? -0.55 : 0.55;
    input.handbrake = false;
    return input;
  }

  const speed = Math.abs(player.speed);
  const look = clamp(9 + speed * 0.6, 10, 28);
  const cur = road.sample(demo.s);
  const aim = road.sample(demo.s + look);
  const far = road.sample(demo.s + look + 22);
  // Stay in the right-hand lane, like the traffic.
  const aimX = aim.x - aim.tz * 2.05;
  const aimZ = aim.z + aim.tx * 2.05;
  const desired = Math.atan2(aimZ - p.z, aimX - p.x);
  const diff = wrapAngle(desired - h);

  // How sharply the road turns over the next stretch.
  const curve = Math.abs(wrapAngle(
    Math.atan2(far.tz, far.tx) - Math.atan2(cur.tz, cur.tx)
  ));

  // Positive steering now turns right (+Z at heading 0), so follow the road
  // directly from the heading error.
  const targetSteer = clamp(diff * 2.5, -1, 1);
  demo.steer = damp(demo.steer, targetSteer, 7, dt);

  const targetSpeed = clamp(21 - curve * 16, 8.5, 21);
  demo.targetSpeed = targetSpeed;
  demo.curve = curve;
  let throttle = clamp((targetSpeed - speed) * 0.4 + 0.35, 0.1, 1);
  let brake = 0;
  if (speed > targetSpeed + 1.5) {
    throttle = 0;
    brake = clamp((speed - targetSpeed) * 0.18, 0.1, 0.9);
  }
  if (Math.abs(diff) > 0.5) {
    throttle = Math.min(throttle, 0.2);
    brake = Math.max(brake, clamp((Math.abs(diff) - 0.5) * 1.6, 0, 0.85));
  }

  // Follow the car ahead in our lane smoothly.
  let leadGap = Infinity;
  let leadSpeed = 0;
  if (traffic) {
    for (const t of traffic.cars) {
      const tp = t.body.translation();
      const dx = tp.x - p.x;
      const dz = tp.z - p.z;
      const dist = Math.hypot(dx, dz);
      const forward = (dx * Math.cos(h) + dz * Math.sin(h)) / Math.max(0.1, dist);
      const lateral = Math.abs(-dx * Math.sin(h) + dz * Math.cos(h));
      if (dist < 42 && forward > 0.5 && lateral < 2.7 && dist < leadGap) {
        leadGap = dist;
        leadSpeed = t.speed;
      }
    }
  }
  demo.leadGap = leadGap;
  demo.leadSpeed = leadSpeed;
  if (leadGap < 42) {
    const safe = 7 + speed * 0.7;
    if (leadGap < safe) {
      throttle = Math.min(throttle, 0.2);
      const gapErr = safe - leadGap;
      brake = Math.max(brake, clamp(gapErr * 0.16, 0.05, 0.7));
    } else {
      const maxSpeed = leadSpeed + clamp((leadGap - safe) * 0.55, 0, 7);
      if (speed > maxSpeed) throttle = Math.min(throttle, 0.12);
    }
  }

  // If the car has been pinned against something, back up and try again.
  if (speed < 0.45 && throttle > 0.1) demo.stuck += dt;
  else demo.stuck = Math.max(0, demo.stuck - dt * 2);
  if (demo.stuck > 1.5) {
    demo.stuck = 0;
    demo.reverse = 1.3;
  }

  input.throttle = throttle;
  input.brake = brake;
  input.steer = demo.steer;
  input.handbrake = false;
  return input;
}

// -----------------------------------------------------------------------------
// Simulation
// -----------------------------------------------------------------------------

function simulate(dt) {
  const raw = demo.active ? demoTick(dt) : readInput();
  const controls = {
    throttle: raw.throttle,
    brake: raw.brake,
    steer: raw.steer,
    handbrake: raw.handbrake,
  };

  // Cruise control: hold a set speed until the driver touches the pedals.
  if (cruise.active && !demo.active) {
    if (raw.throttle > 0.02 || raw.brake > 0.02 || raw.handbrake || player.destroyed) {
      cruise.active = false;
    } else {
      const kmh = Math.abs(player.speed) * 3.6;
      const err = cruise.target - kmh;
      if (err > 1.2) {
        controls.throttle = Math.max(controls.throttle, clamp(0.18 + err * 0.03, 0.18, 0.9));
      } else if (err < -1.2) {
        controls.brake = Math.max(controls.brake, clamp(-err * 0.022, 0.06, 0.55));
      } else {
        controls.throttle = Math.max(controls.throttle, 0.10);
      }
    }
  }

  const p = player.position;
  if (traffic) {
    traffic.update(dt, p, Boolean(sky && sky.night > 0.42), player.body.linvel());
  }

  player.prevSpeed = player.body.linvel();
  player.updateControls(dt, controls);
  player.setHighBeam(Boolean(raw.highBeam));

  world.step(eventQueue);
  processContacts();

  tripKm += Math.abs(player.speed) * dt / 1000;
  const kmh = Math.abs(player.speed) * 3.6;
  if (kmh > maxSpeed) maxSpeed = kmh;
  elapsed += dt;
  if (impactCooldown > 0) impactCooldown -= dt;
  if (shake > 0) shake = Math.max(0, shake - dt * 1.9);

  // Fallen out of the world / flipped.
  if (!player.destroyed) {
    const bound = Math.min(WORLD_SIZE * 0.49, (currentMap?.extent || 1200) * 0.96);
    if (p.y < -40 || Math.abs(p.x) > bound || Math.abs(p.z) > bound) {
      resetCar(true);
    } else if (player.upDot() < 0.05) {
      player.upsideDownTime += dt;
      if (player.upsideDownTime > 2.4) resetCar(true);
    } else {
      player.upsideDownTime = 0;
    }
  }
}

function processContacts() {
  if (!player || !eventQueue) return;
  const playerHandle = player.collider.handle;
  const safeHandles = new Set();
  if (terrain && terrain.collider) safeHandles.add(terrain.collider.handle);
  if (roads && roads.collider) safeHandles.add(roads.collider.handle);

  let bestForce = 0;
  let bestOther = -1;
  let bestDir = null;

  eventQueue.drainContactForceEvents((ev) => {
    const h1 = ev.collider1();
    const h2 = ev.collider2();
    if (h1 !== playerHandle && h2 !== playerHandle) return;
    const other = h1 === playerHandle ? h2 : h1;
    const force = ev.maxForceMagnitude();
    if (force > bestForce) {
      bestForce = force;
      bestOther = other;
      const d = ev.maxForceDirection();
      bestDir = { x: d.x, y: d.y, z: d.z };
    }
  });

  if (bestForce <= 0) return;

  const safe = safeHandles.has(bestOther);
  const falling = player.prevSpeed ? player.prevSpeed.y : 0;
  // Terrain and road contacts are support, not obstacles. Only a genuinely
  // hard landing (fast downward speed plus a large force) may hurt the car.
  // This removes the old "hit an invisible wall on smooth asphalt" bug.
  if (safe && !(falling < -7.5 && bestForce > 90000)) return;
  const threshold = safe ? 90000 : 24000;
  if (bestForce < threshold) return;
  if (impactCooldown > 0) return;
  if (player.prevSpeed && Math.hypot(player.prevSpeed.x, player.prevSpeed.y, player.prevSpeed.z) < 1.4) return;

  impactCooldown = 0.16;

  const severity = clamp((bestForce - threshold) / 105000, 0.06, 1);
  const damage = severity * 24;
  const pos = player.position;

  let otherPos = null;
  let trafficCar = null;
  if (traffic && traffic.byHandle.has(bestOther)) {
    trafficCar = traffic.byHandle.get(bestOther);
    const op = trafficCar.body.translation();
    otherPos = new THREE.Vector3(op.x, op.y, op.z);
    traffic.onImpact(trafficCar, severity);
  } else {
    try {
      const col = world.getCollider(bestOther);
      const body = col && col.parent();
      if (body) {
        // Static scenery shares one body at the origin, so use the collider's
        // own translation rather than the body's.
        const op = col.translation();
        if (Math.abs(op.x) + Math.abs(op.z) < WORLD_SIZE) {
          otherPos = new THREE.Vector3(op.x, op.y, op.z);
        }
      }
    } catch (_) { /* ignore */ }
  }

  const contact = new THREE.Vector3(pos.x, pos.y + 0.35, pos.z);
  if (bestDir) {
    const len = Math.hypot(bestDir.x, bestDir.y, bestDir.z) || 1;
    contact.x += (bestDir.x / len) * 0.75;
    contact.y += clamp((bestDir.y / len) * 0.5, -0.35, 0.6);
    contact.z += (bestDir.z / len) * 0.75;
  } else if (otherPos) {
    const dx = otherPos.x - pos.x;
    const dz = otherPos.z - pos.z;
    const len = Math.hypot(dx, dz) || 1;
    contact.x += (dx / len) * 0.8;
    contact.z += (dz / len) * 0.8;
  }

  player.applyDamage(damage, contact, otherPos);
  const impactSpeed = player.prevSpeed
    ? Math.hypot(player.prevSpeed.x, player.prevSpeed.y, player.prevSpeed.z)
    : 0;
  player.registerImpact(severity, bestDir, impactSpeed);
  particles.impact(contact, severity, otherPos ? tmpV.copy(otherPos).sub(pos).normalize() : null);
  if (audio) audio.hit(severity);
  ui.flashHit(severity * 0.9);
  shake = Math.max(shake, severity * 1.6);

  if (player.destroyed) {
    ui.message('VEHICLE WRECKED', 2.4);
    ui.toast('Press R to repair and reset', 3.2);
  } else if (severity > 0.68) {
    ui.message('HEAVY IMPACT', 1.1);
  }
  const nearImpact = roads.nearest(pos.x, pos.z);
  console.log('[openroads] impact ' + JSON.stringify({
    force: Math.round(bestForce),
    severity: +severity.toFixed(2),
    damage: +damage.toFixed(1),
    traffic: Boolean(trafficCar),
    safe,
    other: bestOther,
    otherPos: otherPos ? { x: +otherPos.x.toFixed(1), y: +otherPos.y.toFixed(1), z: +otherPos.z.toFixed(1) } : null,
    kmh: +(Math.abs(player.speed) * 3.6).toFixed(1),
    speed: +impactSpeed.toFixed(1),
    heading: +player.heading.toFixed(2),
    roadDist: nearImpact ? +nearImpact.d.toFixed(2) : null,
    dir: bestDir ? { x: +bestDir.x.toFixed(2), y: +bestDir.y.toFixed(2), z: +bestDir.z.toFixed(2) } : null,
  }));
}

function resetCar(showMessage) {
  if (!player) return;
  cruise.active = false;
  const p = player.position;
  const spot = nearestRoadPoint(p.x, p.z);
  player.revive();
  const surface = spot.e + 0.05;
  player.reset(
    { x: spot.x, y: surface + 0.65, z: spot.z },
    spot.heading
  );
  player.upsideDownTime = 0;
  updateDriveCamera(0.016, true);
  if (showMessage) ui.toast('Vehicle reset', 1.5);
}

function toggleCruise() {
  if (!player || state !== 'playing') return;
  if (cruise.active) {
    cruise.active = false;
    ui.toast('Cruise off', 1.2);
    return;
  }
  const kmh = Math.abs(player.speed) * 3.6;
  const top = (player.spec?.topSpeed ?? 160) * 0.86;
  cruise.target = clamp(kmh < 25 ? 55 : kmh, 25, top);
  cruise.active = true;
  ui.toast('Cruise ' + Math.round(cruise.target) + ' km/h', 1.6);
}

function nearestRoadPoint(x, z) {
  let best = Infinity;
  let bestRoad = roads.mainLoop;
  let bestIndex = 0;
  for (const road of roads.roads) {
    const n = road.samples.length;
    for (let i = 0; i < n; i += 2) {
      const s = road.samples[i];
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < best) {
        best = d;
        bestRoad = road;
        bestIndex = i;
      }
    }
  }
  const s = bestRoad.samples[bestIndex % bestRoad.samples.length];
  const rightX = -s.tz;
  const rightZ = s.tx;
  return {
    x: s.x + rightX * 2.05,
    z: s.z + rightZ * 2.05,
    e: s.e,
    heading: Math.atan2(s.tz, s.tx),
  };
}

// -----------------------------------------------------------------------------
// Camera
// -----------------------------------------------------------------------------

function updateDriveCamera(dt, snap = false) {
  if (!player) return;

  const p = player.position;
  const h = player.heading;
  const f = tmpV.set(Math.cos(h), 0, Math.sin(h));
  const speed = Math.abs(player.speed);
  const speedT = clamp(speed / 60, 0, 1);

  if (photo.active) {
    const center = tmpV2.set(p.x, p.y + 0.55, p.z);
    const cp = Math.cos(photo.pitch);
    const targetX = center.x + Math.cos(photo.yaw) * photo.dist * cp;
    const targetZ = center.z + Math.sin(photo.yaw) * photo.dist * cp;
    const targetY = center.y + Math.sin(photo.pitch) * photo.dist + 0.4;
    const ground = terrain.heightAt(targetX, targetZ) + 0.7;
    const k = snap ? 1 : 1 - Math.exp(-7 * dt);
    camPos.x += (targetX - camPos.x) * k;
    camPos.y += (Math.max(targetY, ground) - camPos.y) * k;
    camPos.z += (targetZ - camPos.z) * k;
    camera.position.copy(camPos);
    camera.lookAt(center);
    if (Math.abs(camera.fov - 52) > 0.01) { camera.fov = 52; camera.updateProjectionMatrix(); }
    return;
  }

  if (save.camera === 'hood') {
    const offset = tmpV2.set(0.35, 1.18, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -h);
    const target = tmpV.set(p.x + offset.x, p.y + offset.y, p.z + offset.z);
    const k = snap ? 1 : 1 - Math.exp(-14 * dt);
    camPos.lerp(target, k);
    camera.position.copy(camPos);
    const look = new THREE.Vector3(
      p.x + Math.cos(h) * 24,
      p.y + 0.6 + Math.sin(speedT * 0.6) * 0.15,
      p.z + Math.sin(h) * 24
    );
    camera.lookAt(look);
    if (Math.abs(camera.fov - 66) > 0.01) { camera.fov = 66; camera.updateProjectionMatrix(); }
    return;
  }

  const far = save.camera === 'far';
  const dist = (far ? 12.6 : 7.1) + speedT * (far ? 2.4 : 1.4);
  const height = (far ? 4.2 : 2.45) + speedT * 0.45;
  const lookAhead = (far ? 8.5 : 4.5) + speedT * 9;

  const targetX = p.x - Math.cos(h) * dist;
  const targetZ = p.z - Math.sin(h) * dist;
  const ground = terrain.heightAt(targetX, targetZ);
  const targetY = Math.max(p.y + height, ground + 1.15);

  const k = snap ? 1 : 1 - Math.exp(-(far ? 3.6 : 5.2) * dt);
  camPos.x += (targetX - camPos.x) * k;
  camPos.y += (targetY - camPos.y) * k;
  camPos.z += (targetZ - camPos.z) * k;

  const lookTarget = tmpV2.set(
    p.x + Math.cos(h) * lookAhead,
    p.y + 0.95,
    p.z + Math.sin(h) * lookAhead
  );
  camLook.lerp(lookTarget, snap ? 1 : 1 - Math.exp(-7 * dt));

  camera.position.copy(camPos);
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake * 0.26;
    camera.position.y += (Math.random() - 0.5) * shake * 0.2;
    camera.position.z += (Math.random() - 0.5) * shake * 0.26;
  }
  camera.lookAt(camLook);

  const fov = 58 + speedT * 7;
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

// -----------------------------------------------------------------------------
// Per-frame visuals / HUD
// -----------------------------------------------------------------------------

function surfaceInfo(p) {
  const near = roads.nearest(p.x, p.z);
  const roadSurface = currentMap?.road?.surface || 'ASPHALT';
  if (!near) return { surface: roadSurface === 'DIRT' ? 'DUST' : 'GRASS', onRoad: false, roadDist: 999 };
  if (near.d < ROAD_HALF + 0.35) return { surface: roadSurface, onRoad: true, roadDist: near.d };
  if (near.d < ROAD_HALF + 3.1) {
    return { surface: roadSurface === 'DIRT' ? 'GRAVEL' : 'GRAVEL', onRoad: true, roadDist: near.d };
  }
  const slope = terrain.slopeAt(p.x, p.z, 4);
  if (slope > 0.5) return { surface: 'ROCK', onRoad: false, roadDist: near.d };
  return { surface: roadSurface === 'DIRT' ? 'DUST' : 'GRASS', onRoad: false, roadDist: near.d };
}

function updateVisuals(dt) {
  if (!player) return;

  player.syncVisual();

  const p = player.position;
  const info = surfaceInfo(p);

  // Headlights follow the time of day unless the driver has overridden them.
  const night = sky ? sky.night > 0.42 : false;
  if (headlightsOverride === null && player.headlightsOn !== night) {
    player.setHeadlights(night);
  }

  // Engine smoke on heavy damage.
  if (player.engineDamage > 42 || player.destroyed) {
    engineSmokeTimer -= dt;
    if (engineSmokeTimer <= 0) {
      engineSmokeTimer = player.destroyed ? 0.05 : 0.16;
      tmpV.set(2.0, 0.95, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -player.heading);
      particles.engineSmoke(
        { x: p.x + tmpV.x, y: p.y + tmpV.y, z: p.z + tmpV.z },
        0.6 + player.engineDamage / 90
      );
    }
  }

  // Tyre dust / skid effects on the rear axle.
  const speed = Math.abs(player.speed);
  if (speed > 3 && (!info.onRoad || player.slip > 0.33 || player.braking)) {
    dustTimer -= dt;
    if (dustTimer <= 0) {
      dustTimer = info.onRoad ? 0.09 : 0.05;
      const rearX = -Math.min(1.45, player.model.size.x * 0.3);
      for (const side of [-1, 1]) {
        const local = tmpV.set(rearX, -0.3, side * player.halfTrack * 0.9)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), -player.heading);
        const color = info.onRoad
          ? { r: 0.68, g: 0.66, b: 0.62 }
          : { r: 0.55, g: 0.47, b: 0.34 };
        if (player.slip > 0.25 || player.braking) {
          particles.dustPuff(p.x + local.x, p.y + local.y, p.z + local.z, speed * 0.25 + player.slip * 2.2, color);
        }
      }
    }
  }

  // HUD state
  const trafficDots = traffic ? traffic.cars.map((c) => {
    const t = c.body.translation();
    return { x: t.x, z: t.z };
  }) : [];

  ui.update(dt, {
    speed: player.speed,
    gear: player.gear,
    rpm: player.rpm,
    damage: player.damage,
    engineDamage: player.engineDamage,
    wheelDamage: player.wheelDamage,
    bodyDamage: player.bodyDamage,
    odometer: tripKm,
    timeLabel: sky ? sky.label() : 'DAY',
    surface: info.surface,
    position: p,
    heading: player.heading,
    traffic: trafficDots,
    quality: save.quality,
    cruise: cruise.active ? cruise.target : 0,
  });

  if (audio) {
    audio.setEngine({
      rpm: player.rpm,
      throttle: Math.abs(input.throttle - input.brake) * (player.speed >= 0 ? 1 : 0.6),
      speed: player.speed,
      slip: player.slip,
      onRoad: info.onRoad,
      braking: player.braking,
    });
  }

  // Gear-shift blip.
  if (player._lastGear !== player.gear) {
    if (player._lastGear !== undefined && audio && player.gear > 0) audio.shift(player.gear > player._lastGear);
    player._lastGear = player.gear;
  }
}

function updateDebug(dt) {
  if (!isDebug || !player) return;
  debugTimer -= dt;
  if (debugTimer > 0) return;
  debugTimer = 0.5;
  const p = player.position;
  const near = roads.nearest(p.x, p.z);
  console.log('[openroads] state ' + JSON.stringify({
    x: +p.x.toFixed(1),
    y: +p.y.toFixed(1),
    z: +p.z.toFixed(1),
    kmh: +(Math.abs(player.speed) * 3.6).toFixed(1),
    heading: +player.heading.toFixed(2),
    steer: +player.steer.toFixed(2),
    gear: player.gear,
    damage: +player.damage.toFixed(1),
    trip: +tripKm.toFixed(2),
    roadDist: near ? +near.d.toFixed(1) : null,
    demo: demo.active,
    up: +player.upDot().toFixed(2),
    throttle: +input.throttle.toFixed(2),
    brake: +input.brake.toFixed(2),
    target: demo.targetSpeed != null ? +demo.targetSpeed.toFixed(1) : null,
    curve: demo.curve != null ? +demo.curve.toFixed(2) : null,
    stuck: +demo.stuck.toFixed(1),
    rev: +demo.reverse.toFixed(1),
    gap: demo.leadGap != null && demo.leadGap < 42 ? +demo.leadGap.toFixed(1) : null,
    lead: demo.leadSpeed != null && demo.leadGap < 42 ? +demo.leadSpeed.toFixed(1) : null,
  }));
}

// -----------------------------------------------------------------------------
// Main loop
// -----------------------------------------------------------------------------

function loop(now) {
  requestAnimationFrame(loop);
  const rawDt = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = Math.min(0.05, Math.max(0.0001, rawDt));

  if (state === 'playing' && player) {
    fixedAccum += dt;
    let steps = 0;
    while (fixedAccum >= FIXED_DT && steps < 4) {
      simulate(FIXED_DT);
      fixedAccum -= FIXED_DT;
      steps++;
    }
    updateVisuals(dt);
    updateDriveCamera(dt);
    updateDebug(dt);
    audioHornCheck();
  } else if (state === 'menu') {
    updateMenuCamera(dt);
  } else if (state === 'paused' && player) {
    // Keep the camera alive behind the pause overlay.
    updateDriveCamera(dt);
  }

  if (sky) {
    const focus = player && state !== 'menu' ? player.position : {
      x: spawn ? spawn.x : 0,
      y: spawn ? spawn.e : 0,
      z: spawn ? spawn.z : 0,
    };
    sky.update(dt, camera, focus);
  }
  if (particles) particles.update(dt);

  renderer.render(scene, camera);
}

let hornHeld = false;
function audioHornCheck() {
  if (!audio) return;
  const want = keys.has('KeyH');
  if (want !== hornHeld) {
    hornHeld = want;
    audio.setHorn(want);
  }
}

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  ui._sizeCanvases();
});

window.addEventListener('beforeunload', () => {
  if (player) {
    save.bestKm = Math.max(save.bestKm || 0, tripKm);
    persist(save);
  }
});

// -----------------------------------------------------------------------------
// Go
// -----------------------------------------------------------------------------

boot().catch((err) => {
  console.error('[openroads] fatal', err);
  ui.setLoading(0, 'Could not start: ' + describeError(err));
});

window.__openroads = {
  get world() { return world; },
  get player() { return player; },
  get roads() { return roads; },
  get terrain() { return terrain; },
  get camera() { return camera; },
  get state() { return state; },
  get map() { return currentMap; },
  get ui() { return ui; },
  get sky() { return sky; },
  get props() { return props; },
  get traffic() { return traffic; },
  get photo() { return photo; },
  get stats() {
    const p = player ? player.position : null;
    return {
      state,
      map: currentMap?.id || null,
      tripKm: +tripKm.toFixed(2),
      maxSpeed: +maxSpeed.toFixed(1),
      speed: player ? +player.speed.toFixed(2) : null,
      damage: player ? +player.damage.toFixed(1) : null,
      position: p ? { x: +p.x.toFixed(1), y: +p.y.toFixed(1), z: +p.z.toFixed(1) } : null,
      heading: player ? +player.heading.toFixed(2) : null,
      demo: demo.active,
      traffic: traffic ? traffic.cars.length : 0,
      cruise: cruise.active ? +cruise.target.toFixed(0) : 0,
    };
  },
  startDrive,
  changeMap,
  returnToMenu,
  pauseGame,
  resumeGame,
  setDemo(on) {
    demo.active = Boolean(on);
    demo.timer = 0;
    demo.stuck = 0;
    demo.reverse = 0;
  },
};
