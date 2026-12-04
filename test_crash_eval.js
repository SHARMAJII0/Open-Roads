(async () => {
  const api = window.__openroads;
  if (!api || !api.player) return 'no player';
  const w = api.world;
  const pl = api.player;
  const terrain = api.terrain;
  const roads = api.roads;
  const p = pl.position;
  let target = null;
  w.colliders.forEach((c) => {
    if (!c) return;
    if (c.handle === terrain.collider.handle) return;
    if (c.handle === roads.collider.handle) return;
    const body = c.parent();
    if (!body || !body.isFixed || !body.isFixed()) return;
    const t = c.translation();
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    if (d < 10 || d > 70) return;
    if (!target || d < target.d) target = { x: t.x, z: t.z, d };
  });
  if (!target) return 'no target';
  const dx = target.x - p.x;
  const dz = target.z - p.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const startX = target.x - ux * 15;
  const startZ = target.z - uz * 15;
  const y = terrain.heightAt(startX, startZ) + 1.1;
  pl.reset({ x: startX, y, z: startZ }, Math.atan2(uz, ux));
  pl.body.setLinvel({ x: ux * 26, y: 0, z: uz * 26 }, true);
  const before = pl.damage;
  await new Promise((r) => setTimeout(r, 2600));
  return JSON.stringify({
    before,
    after: +pl.damage.toFixed(1),
    targetDist: +target.d.toFixed(1),
    speed: +pl.speed.toFixed(1),
    pos: { x: +pl.position.x.toFixed(1), z: +pl.position.z.toFixed(1) },
  });
})()
