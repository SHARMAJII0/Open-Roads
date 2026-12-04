(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 40000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(100);
    }
  };
  if (!api) return 'no api';
  const results = [];
  if (api.state !== 'menu') {
    api.returnToMenu();
    await until(() => api.state === 'menu', 10000);
  }
  for (const id of ['plains', 'city', 'dirt', 'alpine']) {
    if (api.map.id !== id) await api.changeMap(id);
    await until(() => api.state === 'menu' && api.map.id === id, 60000);
    const roads = api.roads;
    const terrain = api.terrain;
    let minGap = Infinity;
    let worst = null;
    let maxSlope = 0;
    for (const road of roads.roads) {
      for (let i = 0; i < road.samples.length; i += 6) {
        const s = road.samples[i];
        const h = terrain.heightAt(s.x, s.z);
        const gap = s.e + 0.05 - h;
        const slope = terrain.slopeAt(s.x, s.z, 4);
        if (slope > maxSlope) maxSlope = slope;
        if (gap < minGap) {
          minGap = gap;
          worst = {
            x: +s.x.toFixed(1), z: +s.z.toFixed(1),
            e: +s.e.toFixed(2), terrain: +h.toFixed(2),
          };
        }
      }
    }
    const spawn = roads.spawnPoint();
    const entry = {
      map: id,
      roads: roads.roads.length,
      traffic: api.stats.traffic,
      inScene: Boolean(roads.group.parent),
      minRoadClearance: +minGap.toFixed(2),
      worst,
      maxRoadSlope: +maxSlope.toFixed(2),
      spawn: { x: +spawn.x.toFixed(1), y: +spawn.e.toFixed(1), z: +spawn.z.toFixed(1) },
    };
    api.startDrive();
    await until(() => api.state === 'playing', 10000);
    await wait(1400);
    const p = api.player.position;
    const near = roads.nearest(p.x, p.z);
    entry.drive = {
      pos: { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2) },
      roadE: near ? +near.e.toFixed(2) : null,
      heightOverRoad: near ? +(p.y - (near.e + 0.05)).toFixed(2) : null,
      up: +api.player.upDot().toFixed(2),
      speed: +api.player.speed.toFixed(2),
      damage: +api.player.damage.toFixed(1),
    };
    results.push(entry);
    api.returnToMenu();
    await until(() => api.state === 'menu', 10000);
    await wait(250);
  }
  return JSON.stringify(results);
})()
