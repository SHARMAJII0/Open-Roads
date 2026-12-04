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
  if (api.state !== 'menu') { api.returnToMenu(); await until(() => api.state === 'menu'); }
  const btn = document.querySelector('#map-list button[data-id="city"]');
  if (btn && !btn.classList.contains('active')) btn.click();
  await until(() => api.map.id === 'city' && api.state === 'menu');
  api.startDrive();
  await until(() => api.state === 'playing');
  api.setDemo(false);
  await wait(500);

  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', bubbles: true }));
  await wait(400);
  const highBeam = Boolean(api.player.highBeam);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft', bubbles: true }));

  const spot = api.props.buildingSpots[0];
  const out = { highBeam, spot, before: { damage: api.player.damage, impacts: api.player.impacts } };
  if (spot) {
    const dist = Math.max(1, Math.hypot(spot.x, spot.z));
    const nx = spot.x / dist;
    const nz = spot.z / dist;
    const px = spot.x - nx * (spot.r + 14);
    const pz = spot.z - nz * (spot.r + 14);
    const heading = Math.atan2(nz, nx);
    const y = api.terrain.heightAt(px, pz) + 1.05;
    const body = api.player.body;
    body.setTranslation({ x: px, y, z: pz }, true);
    body.setRotation({ x: 0, y: Math.sin(-heading / 2), z: 0, w: Math.cos(-heading / 2) }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setLinvel({ x: nx * 22, y: 0, z: nz * 22 }, true);
    const track = [];
    for (let i = 0; i < 16; i++) {
      await wait(200);
      track.push({
        t: i * 0.2,
        speed: +api.player.speed.toFixed(1),
        damage: +api.player.damage.toFixed(1),
        impacts: api.player.impacts,
        up: +api.player.upDot().toFixed(2),
        y: +api.player.position.y.toFixed(2),
      });
    }
    out.track = track;
    out.after = {
      damage: +api.player.damage.toFixed(1),
      impacts: api.player.impacts,
      up: +api.player.upDot().toFixed(2),
      speed: +api.player.speed.toFixed(1),
    };
  }
  api.setDemo(true);
  return JSON.stringify(out);
})()
