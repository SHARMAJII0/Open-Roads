(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 90000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(100);
    }
  };
  const press = (code) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  };
  const rescue = () => {
    // Park the player far from the ring so the traffic runs untouched.
    const p = api.player.body;
    const y = api.terrain.heightAt(0, 0) + 2.5;
    p.setTranslation({ x: 0, y, z: 0 }, true);
    p.setLinvel({ x: 0, y: 0, z: 0 }, true);
    p.setAngvel({ x: 0, y: 0, z: 0 }, true);
  };
  const scan = async (seconds, label) => {
    let maxGap = -Infinity;
    let minGap = Infinity;
    let airFrames = 0;
    let sunkFrames = 0;
    let samples = 0;
    let maxOff = 0;
    let maxGroupDelta = 0;
    let maxVY = 0;
    const start = Date.now();
    while (Date.now() - start < seconds * 1000) {
      await wait(150);
      for (const car of api.traffic.cars) {
        const t = car.body.translation();
        const g = car.road.sample(car.s);
        const wheelY = t.y - car.wheelDrop;
        const gap = wheelY - (g.e + 0.05);
        maxGap = Math.max(maxGap, gap);
        minGap = Math.min(minGap, gap);
        if (gap > 0.35) airFrames++;
        if (gap < -0.35) sunkFrames++;
        samples++;
        const off = Math.hypot(t.x - g.x, t.z - g.z);
        maxOff = Math.max(maxOff, off);
        maxGroupDelta = Math.max(maxGroupDelta, Math.abs(car.group.position.y - t.y));
        maxVY = Math.max(maxVY, Math.abs(car.body.linvel().y));
      }
    }
    return {
      map: label,
      maxGap: +maxGap.toFixed(2),
      minGap: +minGap.toFixed(2),
      airPct: +(100 * airFrames / Math.max(1, samples)).toFixed(1),
      sunkPct: +(100 * sunkFrames / Math.max(1, samples)).toFixed(1),
      maxOff: +maxOff.toFixed(1),
      maxGroupDelta: +maxGroupDelta.toFixed(3),
      maxVY: +maxVY.toFixed(2),
    };
  };

  const out = { maps: [], knock: {} };
  for (const id of ['alpine', 'dirt']) {
    if (api.state !== 'menu') { api.returnToMenu(); await until(() => api.state === 'menu'); }
    const btn = document.querySelector(`#map-list button[data-id="${id}"]`);
    if (btn && !btn.classList.contains('active')) btn.click();
    await until(() => api.map.id === id && api.state === 'menu');
    api.startDrive();
    await until(() => api.state === 'playing');
    api.setDemo(false);
    await wait(500);
    rescue();
    await wait(500);
    out.maps.push(await scan(14, id));

    // Knock one car hard into the air: it must fall back to the road, not float.
    const car = api.traffic.cars[0];
    const t = car.body.translation();
    car.body.setTranslation({ x: t.x, y: t.y + 6, z: t.z }, true);
    car.body.setLinvel({ x: 0, y: 16, z: 0 }, true);
    api.traffic.onImpact(car, 1);
    let peak = -Infinity;
    let lastY = null;
    for (let i = 0; i < 30; i++) {
      await wait(100);
      const c = car.body.translation();
      peak = Math.max(peak, c.y);
      lastY = c.y;
    }
    const g = car.road.sample(car.s);
    out.knock[id] = {
      peakRise: +(peak - (g.e + car.yOffset)).toFixed(2),
      finalGap: +(lastY - (g.e + car.yOffset)).toFixed(2),
      vY: +car.body.linvel().y.toFixed(2),
      stun: +car.stun.toFixed(2),
    };
  }
  api.returnToMenu();
  await until(() => api.state === 'menu', 15000);
  out.elapsed = +((Date.now() - t0) / 1000).toFixed(1);
  return JSON.stringify(out);
})()
