const RAPIER = require('@dimforge/rapier3d-compat');

(async () => {
  await RAPIER.init();
  console.log('Rapier', RAPIER.version());

  function makeWorld() {
    return new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  }

  // sanity ray against a big box
  {
    const world = makeWorld();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(100, 1, 100), body);
    world.step();
    const hit = world.castRay(new RAPIER.Ray({ x: 0, y: 50, z: 0 }, { x: 0, y: -1, z: 0 }), 200, true);
    console.log('box hit', hit ? 50 - hit.timeOfImpact : 'none');
  }

  // heightfield variants
  for (const variant of ['nPlus1', 'nxn']) {
    const N = 4;
    const len = variant === 'nPlus1' ? (N + 1) * (N + 1) : N * N;
    const heights = new Float32Array(len).fill(2);
    heights[0] = 20;
    const world = makeWorld();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    let collider;
    try {
      collider = world.createCollider(
        RAPIER.ColliderDesc.heightfield(N, N, heights, { x: 100, y: 1, z: 100 }), body);
    } catch (e) { console.log(variant, 'create error', e.message); continue; }
    world.step();
    const shape = collider.shape;
    console.log(variant, 'shape nrows', shape.nrows, 'ncols', shape.ncols, 'heights len', shape.heights.length);
    for (const [x, z] of [[0, 0], [-49, -49], [49, 49], [-49, 49], [49, -49]]) {
      const hit = world.castRay(new RAPIER.Ray({ x, y: 60, z }, { x: 0, y: -1, z: 0 }), 200, true);
      console.log('  ', variant, x, z, '->', hit ? (60 - hit.timeOfImpact).toFixed(2) : 'none');
    }
  }
})();
