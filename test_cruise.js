(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = Date.now();
  while (!window.__openroadsReady) {
    if (Date.now() - t0 > 60000) return 'not ready';
    await wait(100);
  }
  const api = window.__openroads;
  const until = async (fn, ms = 30000) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error('timeout');
      await wait(100);
    }
  };
  const down = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  const up = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  const tap = async (code) => { down(code); await wait(90); up(code); };

  const out = { errors: [] };
  if (api.state !== 'playing') {
    api.startDrive();
    await until(() => api.state === 'playing', 15000);
  }
  const kmh = () => Math.abs(api.player.speed) * 3.6;

  // Get up to speed manually.
  down('KeyW');
  const accelStart = Date.now();
  while (kmh() < 62 && Date.now() - accelStart < 25000) await wait(120);
  up('KeyW');
  await wait(400);
  out.speedBeforeSet = +kmh().toFixed(0);

  await tap('KeyV');
  await wait(300);
  const target = api.stats.cruise;
  out.target = target;
  if (!(target > 20)) out.errors.push('cruise did not engage');

  const speeds = [];
  for (let i = 0; i < 40; i++) {
    await wait(200);
    speeds.push(kmh());
  }
  const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
  out.avgSpeed = +avg.toFixed(1);
  out.minSpeed = +Math.min(...speeds).toFixed(1);
  out.maxSpeed = +Math.max(...speeds).toFixed(1);
  out.targetError = +(avg - target).toFixed(1);
  if (Math.abs(avg - target) > 10) out.errors.push('cruise speed drifted too far');
  if (api.stats.cruise !== target) out.errors.push('cruise dropped unexpectedly');

  // Touching the throttle cancels it.
  down('KeyW');
  await wait(240);
  up('KeyW');
  await wait(300);
  out.cruiseAfterThrottle = api.stats.cruise;
  if (out.cruiseAfterThrottle !== 0) out.errors.push('throttle did not cancel cruise');

  // Re-engage while rolling: should hold the current speed.
  await tap('KeyV');
  await wait(300);
  out.reengageTarget = api.stats.cruise;
  if (!(out.reengageTarget > 20)) out.errors.push('cruise did not re-engage');

  // Braking also cancels.
  down('KeyS');
  await wait(300);
  up('KeyS');
  await wait(400);
  out.cruiseAfterBrake = api.stats.cruise;
  if (out.cruiseAfterBrake !== 0) out.errors.push('brake did not cancel cruise');

  out.finalSpeed = +kmh().toFixed(0);
  out.map = api.map.id;
  return JSON.stringify(out);
})()
