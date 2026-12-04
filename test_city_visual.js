(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 60000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(120);
    }
  };
  api.returnToMenu();
  await until(() => api.state === 'menu', 10000);
  const t = Date.now();
  await api.changeMap('city');
  await until(() => api.state === 'menu' && api.map.id === 'city', 60000);
  const loadMs = Date.now() - t;
  const group = api.props.group;
  const meshes = [];
  group.traverse((o) => {
    if (o.isInstancedMesh) meshes.push({ name: o.name, count: o.count, tris: o.geometry?.index ? o.geometry.index.count / 3 : 0 });
  });
  const canvasInfo = {};
  api.startDrive();
  await until(() => api.state === 'playing', 10000);
  await wait(2500);
  return JSON.stringify({
    loadMs,
    buildings: api.props.buildingSpots.length,
    meshes,
    playerUp: +api.player.upDot().toFixed(2),
    state: api.state,
    traffic: api.stats.traffic,
  });
})()
