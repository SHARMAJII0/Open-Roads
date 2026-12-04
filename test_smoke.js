(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 45000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const has = {
    player: !!api.player,
    terrainHeightAt: typeof api.terrain.heightAt === 'function',
    buildingSpots: Array.isArray(api.props.buildingSpots),
    selectedCamera: typeof api.ui.selectedCamera === 'string',
    skyNight: typeof api.sky.night === 'number',
    trafficSetNight: typeof api.traffic.setNight === 'function',
    playerApi: !!(api.player && typeof api.player.upDot === 'function' && typeof api.player.revive === 'function'),
  };
  api.changeMap('dirt');
  const t1 = Date.now();
  while (api.map.id !== 'dirt' && Date.now() - t1 < 60000) await wait(150);
  api.startDrive();
  const t2 = Date.now();
  while (api.state !== 'playing' && Date.now() - t2 < 15000) await wait(100);
  await wait(3000);
  const p = api.player.position;
  return JSON.stringify({
    has,
    map: api.map.id,
    state: api.state,
    y: +p.y.toFixed(2),
    ground: +api.terrain.heightAt(p.x, p.z).toFixed(2),
    up: +api.player.upDot().toFixed(2),
    speed: +api.player.speed.toFixed(1),
    traffic: api.stats.traffic,
  });
})()
