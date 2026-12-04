import RAPIER from '@dimforge/rapier3d-compat';

await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.createCollider(
  RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0)
);

function headingOf(body) {
  const q = body.rotation();
  const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
  const fz = 2 * (q.x * q.z - q.w * q.y);
  return Math.atan2(fz, fx);
}

function run(steer) {
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.7, 0)
      .setCanSleep(false)
      .setCcdEnabled(true)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(2.0, 0.3, 0.9).setTranslation(0, -0.1, 0).setMass(1400),
    body
  );
  const veh = world.createVehicleController(body);
  veh.indexUpAxis = 1;
  veh.setIndexForwardAxis = 0;
  const radius = 0.34;
  const connectionY = radius - 0.6 + 0.19;
  const layout = [
    { x: 1.5, z: -0.82, front: true },
    { x: 1.5, z: 0.82, front: true },
    { x: -1.5, z: -0.82, front: false },
    { x: -1.5, z: 0.82, front: false },
  ];
  for (const w of layout) {
    veh.addWheel({ x: w.x, y: connectionY, z: w.z }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, 0.19, radius);
    const i = veh.numWheels() - 1;
    veh.setWheelSuspensionStiffness(i, 34);
    veh.setWheelMaxSuspensionTravel(i, 0.24);
    veh.setWheelSuspensionCompression(i, 0.55);
    veh.setWheelSuspensionRelaxation(i, 0.62);
    veh.setWheelMaxSuspensionForce(i, 1400 * 18);
    veh.setWheelFrictionSlip(i, 2.1);
    veh.setWheelSideFrictionStiffness(i, 1.15);
  }

  const dt = 1 / 60;
  for (let step = 0; step < 240; step++) {
    for (let i = 0; i < 4; i++) {
      veh.setWheelSteering(i, layout[i].front ? steer : 0);
      veh.setWheelEngineForce(i, layout[i].front ? 0 : 1400);
    }
    veh.updateVehicle(dt);
    world.step();
  }
  const t = body.translation();
  const h = headingOf(body);
  console.log(`steer=${steer} pos=(${t.x.toFixed(1)},${t.z.toFixed(1)}) heading=${h.toFixed(2)} (deg ${(h * 180 / Math.PI).toFixed(0)})`);
}

run(0);
run(0.4);
run(-0.4);
