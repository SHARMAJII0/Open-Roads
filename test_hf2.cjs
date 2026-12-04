const RAPIER = require('@dimforge/rapier3d-compat');
(async () => {
  await RAPIER.init();
  const N = 4;
  const heights = new Float32Array((N+1)*(N+1)).fill(10);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.heightfield(N, N, heights, {x: 100, y: 2, z: 100}), body);
  world.step();
  for (const y0 of [500, 100]) {
    const ray = new RAPIER.Ray({x: 0, y: y0, z: 0}, {x: 0, y: -1, z: 0});
    const hit = world.castRay(ray, 2000, true);
    console.log('ray from', y0, '=>', hit ? 'y=' + (y0 - hit.timeOfImpact).toFixed(2) : 'MISS');
  }
  // orientation: set high corner
  const N2 = 2;
  const h2 = new Float32Array(9).fill(0);
  // col-major: index = col*(N+1)+row ; corner col=2,row=0 -> +X max, z min
  h2[2*(N2+1)+0] = 30;
  const w2 = new RAPIER.World({x:0,y:-9.81,z:0});
  const b2 = w2.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  w2.createCollider(RAPIER.ColliderDesc.heightfield(N2,N2,h2,{x:100,y:1,z:100}), b2);
  w2.step();
  for (const [x,z] of [[49,-49],[49,49],[-49,-49],[-49,49],[0,0]]) {
    const ray = new RAPIER.Ray({x, y: 100, z}, {x:0,y:-1,z:0});
    const hit = w2.castRay(ray, 300, true);
    console.log('at', x, z, '=>', hit ? (100-hit.timeOfImpact).toFixed(2) : 'MISS');
  }
})();
