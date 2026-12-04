(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 45000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(100);
    }
  };
  const key = async (code, hold = 80) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    await wait(hold);
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  };
  const press = (code) => key(code, 60);
  const result = { maps: {}, features: {}, collisions: {}, errors: [], startedAt: new Date().toISOString() };
  const fail = (msg) => result.errors.push(msg);

  const spawnReport = () => {
    const p = api.player ? api.player.position : null;
    if (!p) return { ok: false };
    const ground = api.terrain.heightAt(p.x, p.z);
    return {
      ok: true,
      roads: api.roads.roads.length,
      traffic: api.stats.traffic,
      y: +p.y.toFixed(2),
      ground: +ground.toFixed(2),
      clearance: +(p.y - ground).toFixed(2),
      up: +api.player.upDot().toFixed(2),
    };
  };

  const sampleDrive = async (seconds) => {
    const start = Date.now();
    let maxKmh = 0;
    let sumKmh = 0;
    let samples = 0;
    let damage = 0;
    let minUp = 1;
    let maxTraffic = 0;
    while (Date.now() - start < seconds * 1000) {
      await wait(500);
      const s = api.stats;
      if (s.speed != null) {
        const kmh = Math.abs(s.speed) * 3.6;
        maxKmh = Math.max(maxKmh, kmh);
        sumKmh += kmh;
        samples++;
      }
      if (s.damage != null) damage = Math.max(damage, s.damage);
      if (api.player) minUp = Math.min(minUp, api.player.upDot());
      maxTraffic = Math.max(maxTraffic, s.traffic);
    }
    return {
      maxKmh: +maxKmh.toFixed(0),
      avgKmh: +(sumKmh / Math.max(1, samples)).toFixed(0),
      damage: +damage.toFixed(1),
      minUp: +minUp.toFixed(2),
      traffic: maxTraffic,
      tripKm: +api.stats.tripKm.toFixed(2),
    };
  };

  const selectMap = async (id) => {
    if (api.state !== 'menu') {
      if (api.state === 'paused') await press('Escape');
      api.returnToMenu();
      await until(() => api.state === 'menu', 15000);
    }
    const btn = document.querySelector(`#map-list button[data-id="${id}"]`);
    if (btn && !btn.classList.contains('active')) btn.click();
    await until(() => api.map.id === id && api.state === 'menu', 90000);
    await wait(300);
  };

  const start = async () => {
    api.startDrive();
    await until(() => api.state === 'playing', 15000);
    api.setDemo(true);
    await wait(700);
  };

  try {
    // ---- City: features, a full drive, then a scripted building impact ----
    await selectMap('city');
    await start();
    result.maps.city = spawnReport();
    if (!result.maps.city.ok || result.maps.city.up < 0.9) fail('city spawn is not upright');

    api.setDemo(false);
    const camBefore = api.ui.selectedCamera;
    await press('KeyC');
    await press('KeyC');
    result.features.camera = { before: camBefore, after: api.ui.selectedCamera, ok: api.ui.selectedCamera !== camBefore };
    await press('KeyC');

    await press('KeyL');
    result.features.headlights = { on: Boolean(api.player.headlightsOn) };
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', bubbles: true }));
    await wait(400);
    result.features.highBeam = { on: Boolean(api.player.highBeam) };
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft', bubbles: true }));
    await press('KeyH');

    await press('KeyM');
    let muted = null;
    try {
      const save = JSON.parse(localStorage.getItem('openroads.save.v2') || '{}');
      muted = save.muted;
    } catch (_) { /* ignore */ }
    result.features.mute = { muted };
    await press('KeyM');

    const time = document.getElementById('set-time');
    if (time) {
      time.value = '92';
      time.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(2200);
    }
    result.features.night = { night: +api.sky.night.toFixed(2), headlights: Boolean(api.player.headlightsOn) };

    const quality = document.querySelector('#set-quality button[data-value="medium"]');
    if (quality) { quality.click(); await wait(500); }
    const qualityHigh = document.querySelector('#set-quality button[data-value="high"]');
    if (qualityHigh) { qualityHigh.click(); await wait(350); }
    result.features.quality = { ok: Boolean(quality && qualityHigh) };

    await press('KeyP');
    result.features.photoOn = Boolean(api.photo.active);
    await press('KeyP');
    result.features.photoOff = !api.photo.active;

    await press('Escape');
    result.features.pause = api.state === 'paused';
    await press('Escape');
    result.features.resume = api.state === 'playing';
    if (!result.features.pause || !result.features.resume) fail('pause/resume failed');
    if (!result.features.highBeam.on) fail('high beam did not engage');
    if (!result.features.photoOn || !result.features.photoOff) fail('photo mode did not toggle');

    // Manual controls: accelerate, steer, then brake. This proves the keyboard
    // path still works while the autopilot is off.
    const kmhNow = () => Math.abs(api.player.speed) * 3.6;
    const beforeKmh = kmhNow();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    await wait(2600);
    const afterThrottle = kmhNow();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
    await wait(700);
    const steerNow = api.player.steer;
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
    await wait(1400);
    const afterBrake = kmhNow();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', bubbles: true }));
    result.features.manual = {
      before: +beforeKmh.toFixed(0),
      afterThrottle: +afterThrottle.toFixed(0),
      steer: +steerNow.toFixed(2),
      afterBrake: +afterBrake.toFixed(0),
      ok: afterThrottle > beforeKmh + 4 && Math.abs(steerNow) > 0.05 && afterBrake < afterThrottle - 4,
    };
    if (!result.features.manual.ok) fail('manual throttle/steer/brake failed');
    await press('KeyR');
    await wait(700);

    // Return to daylight and drive the city for a while with the autopilot.
    if (time) {
      time.value = '38';
      time.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(500);
    }
    api.setDemo(true);
    result.maps.city.drive = await sampleDrive(70);

    // Scripted impact: hit a city building corner fast and off-axis. This is the
    // worst case for the physics: the chassis should deform, roll/flip and then
    // recover cleanly on reset rather than sliding rigidly.
    api.setDemo(false);
    const spot = api.props.buildingSpots[0];
    if (spot) {
      const px = spot.x - (spot.r + 15);
      const pz = spot.z - (spot.r + 15);
      const dx = spot.x - px;
      const dz = spot.z - pz;
      const d = Math.hypot(dx, dz);
      const heading = Math.atan2(dz, dx);
      const y = api.terrain.heightAt(px, pz) + 1.05;
      const body = api.player.body;
      body.setTranslation({ x: px, y, z: pz }, true);
      body.setRotation({ x: 0, y: Math.sin(-heading / 2), z: 0, w: Math.cos(-heading / 2) }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      body.setLinvel({ x: (dx / d) * 32, y: 0, z: (dz / d) * 32 }, true);
      const track = [];
      let minUp = 1;
      let maxDamage = 0;
      for (let i = 0; i < 22; i++) {
        await wait(200);
        minUp = Math.min(minUp, api.player.upDot());
        maxDamage = Math.max(maxDamage, api.player.damage);
        track.push({
          t: +((i + 1) * 0.2).toFixed(1),
          kmh: +(Math.abs(api.player.speed) * 3.6).toFixed(0),
          up: +api.player.upDot().toFixed(2),
          damage: +api.player.damage.toFixed(0),
          impacts: api.player.impacts,
        });
      }
      result.collisions.cityBuilding = {
        impacts: api.player.impacts,
        maxDamage: +maxDamage.toFixed(1),
        minUp: +minUp.toFixed(2),
        rolled: minUp < 0.5,
        track,
      };
      if (api.player.impacts <= 0) fail('building impact produced no collision');
      if (maxDamage <= 0) fail('building impact produced no damage');
      if (minUp >= 0.5) fail('high-speed side impact did not roll the car');
    } else {
      fail('city has no building spots');
    }
    await press('KeyR');
    await wait(1200);
    result.features.reset = {
      damage: +api.player.damage.toFixed(1),
      speed: +api.player.speed.toFixed(1),
      up: +api.player.upDot().toFixed(2),
    };
    if (api.player.damage > 0 || api.player.upDot() < 0.9) fail('reset did not repair the car');

    // ---- Alpine ----
    await selectMap('alpine');
    await start();
    result.maps.alpine = spawnReport();
    if (!result.maps.alpine.ok || result.maps.alpine.up < 0.9) fail('alpine spawn is not upright');
    await press('KeyC');
    result.maps.alpine.drive = await sampleDrive(70);

    // ---- Plains ----
    await selectMap('plains');
    await start();
    result.maps.plains = spawnReport();
    if (!result.maps.plains.ok || result.maps.plains.up < 0.9) fail('plains spawn is not upright');
    await press('KeyC');
    result.maps.plains.drive = await sampleDrive(70);

    // ---- Dirt ----
    await selectMap('dirt');
    await start();
    result.maps.dirt = spawnReport();
    if (!result.maps.dirt.ok || result.maps.dirt.up < 0.9) fail('dirt spawn is not upright');
    await press('KeyC');
    result.maps.dirt.drive = await sampleDrive(70);

    // ---- Back to menu and final state ----
    api.returnToMenu();
    await until(() => api.state === 'menu', 15000);
    result.final = {
      state: api.state,
      map: api.map.id,
      menuVisible: !document.getElementById('menu').classList.contains('hidden'),
    };
    result.elapsedSeconds = +((Date.now() - t0) / 1000).toFixed(1);
  } catch (err) {
    result.errors.push(String(err && err.stack ? err.stack : err));
  }
  return JSON.stringify(result);
})()
