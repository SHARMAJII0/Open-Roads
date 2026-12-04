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
  const id = new URLSearchParams(location.search).get('map') || 'city';
  if (api.state !== 'menu') { api.returnToMenu(); await until(() => api.state === 'menu'); }
  const btn = document.querySelector(`#map-list button[data-id="${id}"]`);
  if (btn && !btn.classList.contains('active')) btn.click();
  await until(() => api.map.id === id && api.state === 'menu');
  api.startDrive();
  await until(() => api.state === 'playing');
  api.setDemo(true);
  await wait(800);
  const track = [];
  let sum = 0, n = 0, max = 0, minUp = 1, maxRoad = 0, maxStuck = 0, maxRev = 0;
  for (let i = 0; i < 40; i++) {
    await wait(1000);
    const s = api.stats;
    const kmh = Math.abs(s.speed) * 3.6;
    sum += kmh; n++; max = Math.max(max, kmh);
    if (api.player) minUp = Math.min(minUp, api.player.upDot());
    const r = api.player ? api.roads.nearest(api.player.position.x, api.player.position.z) : null;
    if (r) maxRoad = Math.max(maxRoad, r.d);
    const dbg = window.__openroads.stats;
    track.push({ t: i + 1, kmh: +kmh.toFixed(0), dmg: +s.damage.toFixed(0), up: +api.player.upDot().toFixed(2), road: r ? +r.d.toFixed(1) : null });
  }
  return JSON.stringify({
    map: api.map.id,
    avg: +(sum / n).toFixed(1),
    max: +max.toFixed(0),
    minUp: +minUp.toFixed(2),
    maxRoad: +maxRoad.toFixed(1),
    trip: +api.stats.tripKm.toFixed(2),
    track,
  });
})()
