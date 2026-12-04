(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return JSON.stringify({ ready: false });
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 20000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(100);
    }
  };
  api.startDrive();
  await until(() => api.state === 'playing');
  api.setDemo(true);
  await wait(6000);
  return JSON.stringify({
    ready: true,
    state: api.state,
    map: api.map.id,
    cars: api.traffic.cars.length,
    kmh: +(Math.abs(api.player.speed) * 3.6).toFixed(0),
    clearance: +(api.player.position.y - api.terrain.heightAt(api.player.position.x, api.player.position.z)).toFixed(2),
    up: +api.player.upDot().toFixed(2),
    damage: +api.player.damage.toFixed(0),
  });
})()
