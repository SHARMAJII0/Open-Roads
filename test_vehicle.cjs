const RAPIER = require('@dimforge/rapier3d-compat');

(async () => {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  // flat ground
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0), ground);

  // chassis
  const chassisDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, 1.2, 0)
    .setLinearDamping(0.1)
    .setAngularDamping(0.5);
  const chassis = world.createRigidBody(chassisDesc);
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.35, 2.0).setMass(1200), chassis);

  const vehicle = world.createVehicleController(chassis);
  vehicle.indexUpAxis = 1;
  vehicle.indexForwardAxis = 2;

  const wheels = [
    { x: -0.8, z: 1.3, front: true },
    { x: 0.8, z: 1.3, front: true },
    { x: -0.8, z: -1.3, front: false },
    { x: 0.8, z: -1.3, front: false },
  ];
  for (const w of wheels) {
    vehicle.addWheel({ x: w.x, y: -0.1, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.4, 0.35);
    const i = vehicle.numWheels() - 1;
    vehicle.setWheelSuspensionStiffness(i, 30);
    vehicle.setWheelMaxSuspensionTravel(i, 0.25);
    vehicle.setWheelSuspensionCompression(i, 0.5);
    vehicle.setWheelSuspensionRelaxation(i, 0.5);
    vehicle.setWheelMaxSuspensionForce(i, 20000);
    vehicle.setWheelFrictionSlip(i, 2.0);
    vehicle.setWheelSideFrictionStiffness(i, 1.0);
  }

  const dt = 1 / 60;
  const start = chassis.translation();
  // drive forward: engine force on rear wheels
  for (let step = 0; step < 300; step++) {
    if (step < 200) {
      vehicle.setWheelEngineForce(2, 3000);
      vehicle.setWheelEngineForce(3, 3000);
    } else {
      vehicle.setWheelEngineForce(2, 0);
      vehicle.setWheelEngineForce(3, 0);
      vehicle.setWheelBrake(0, 500); vehicle.setWheelBrake(1, 500);
      vehicle.setWheelBrake(2, 500); vehicle.setWheelBrake(3, 500);
    }
    // steer slightly
    vehicle.setWheelSteering(0, 0.1);
    vehicle.setWheelSteering(1, 0.1);
    vehicle.updateVehicle(dt);
    world.step();
  }
  const end = chassis.translation();
  const v = chassis.linvel();
  console.log('start', start, 'end', end);
  console.log('delta', { x: (end.x - start.x).toFixed(2), y: (end.y - start.y).toFixed(2), z: (end.z - start.z).toFixed(2) });
  console.log('linvel', v, 'speed', vehicle.currentVehicleSpeed().toFixed(2));
  console.log('contacts', [0, 1, 2, 3].map(i => vehicle.wheelIsInContact(i)));
  console.log('rot', chassis.rotation());
})();
