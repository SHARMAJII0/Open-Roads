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
  const keyDown = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  const keyUp = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));

  const out = { map: api.map.id, attempts: [], errors: [] };
  const loop = api.roads.mainLoop;

  const railNear = (x, z, r) => {
    for (const section of api.roads.guardRails || []) {
      for (const p of section) {
        if (Math.hypot(p.x - x, p.z - z) < r) return true;
      }
    }
    return false;
  };

  // Find level, rail-free verge spots where a car can be placed off the tarmac.
  const spots = [];
  for (let s = 20; s < loop.length - 20; s += 6) {
    const sp = loop.sample(s);
    const nx = -sp.tz;
    const nz = sp.tx;
    let worst = 0;
    let ok = true;
    for (const off of [6.5, 9, 12, 15]) {
      const h = api.terrain.heightAt(sp.x + nx * off, sp.z + nz * off);
      worst = Math.max(worst, Math.abs(h - sp.e));
      if (railNear(sp.x + nx * off, sp.z + nz * off, 3.5)) ok = false;
    }
    if (ok && worst < 1.4) spots.push({ s, sp, nx, nz, worst });
  }
  spots.sort((a, b) => a.worst - b.worst);
  const chosen = spots.slice(0, 4);

  if (!chosen.length) {
    api.returnToMenu();
    await until(() => api.state === 'menu', 15000);
    return JSON.stringify({ ...out, errors: ['no suitable verge found'] });
  }

  for (let i = 0; i < chosen.length; i++) {
    const { s, sp, nx, nz } = chosen[i];
    const off = [12, 14, 10, 9][i];
    const x = sp.x + nx * off;
    const z = sp.z + nz * off;
    const h = api.terrain.heightAt(x, z);
    // Face the road centre.
    const heading = Math.atan2(sp.z - z, sp.x - x);
    if (api.state !== 'playing') {
      api.startDrive();
      await until(() => api.state === 'playing', 15000);
    }
    api.player.reset({ x, y: h + 0.62, z }, heading);
    await wait(500);
    const start = api.roads.nearest(x, z);
    const rec = {
      map: api.map.id,
      s: +s.toFixed(1), off, startDist: +start.d.toFixed(2),
      startY: +(h + 0.62).toFixed(2), startGround: +h.toFixed(2),
      minDist: 99, maxUp: 0, minUp: 1, maxKmh: 0, onRoad: false, gotStuck: false,
      yAtRoad: null, roadE: +sp.e.toFixed(2),
    };
    keyDown('KeyW');
    const startT = Date.now();
    let lastP = null;
    let still = 0;
    while (Date.now() - startT < 9000) {
      await wait(100);
      const p = api.player.position;
      const near = api.roads.nearest(p.x, p.z);
      rec.minDist = Math.min(rec.minDist, near.d);
      rec.maxUp = Math.max(rec.maxUp, api.player.upDot());
      rec.minUp = Math.min(rec.minUp, api.player.upDot());
      rec.maxKmh = Math.max(rec.maxKmh, Math.abs(api.player.speed) * 3.6);
      if (near.d < 4.0) {
        rec.onRoad = true;
        if (rec.yAtRoad == null) rec.yAtRoad = +(p.y - near.e).toFixed(2);
      }
      if (lastP && Math.hypot(p.x - lastP.x, p.z - lastP.z) < 0.02) still++; else still = 0;
      if (still > 18) rec.gotStuck = true;
      lastP = p;
      if (rec.onRoad && rec.yAtRoad != null && Date.now() - startT > 4500) break;
    }
    keyUp('KeyW');
    await wait(400);
    rec.minDist = +rec.minDist.toFixed(2);
    rec.maxUp = +rec.maxUp.toFixed(2);
    rec.minUp = +rec.minUp.toFixed(2);
    rec.maxKmh = +rec.maxKmh.toFixed(0);
    if (!rec.onRoad && rec.maxKmh < 25) rec.gotStuck = true;
    out.attempts.push(rec);
  }

  api.returnToMenu();
  await until(() => api.state === 'menu', 15000);
  return JSON.stringify(out);
})()
