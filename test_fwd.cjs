const RAPIER = require('@dimforge/rapier3d-compat');
(async () => {
  await RAPIER.init();
  for (const fwd of [0, 2]) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0), ground);
    const chassis = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1.2, 0).setLinearDamping(0.1).setAngularDamping(0.5));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.35, 2.0).setMass(1200), chassis);
    const v = world.createVehicleController(chassis);
    v.indexUpAxis = 1; v.indexForwardAxis = fwd;
    // wheels: for fwd=2, axle X; for fwd=0, axle Z
    const axle = fwd === 2 ? { x: -1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
    const pts = fwd === 2
      ? [{x:-0.8,z:1.3},{x:0.8,z:1.3},{x:-0.8,z:-1.3},{x:0.8,z:-1.3}]
      : [{x:1.3,z:-0.8},{x:1.3,z:0.8},{x:-1.3,z:-0.8},{x:-1.3,z:0.8}];
    for (const p of pts) { v.addWheel({x:p.x,y:-0.1,z:p.z},{x:0,y:-1,z:0},axle,0.4,0.35); }
    for (let i=0;i<4;i++){v.setWheelSuspensionStiffness(i,30);v.setWheelMaxSuspensionTravel(i,0.25);v.setWheelSuspensionCompression(i,0.5);v.setWheelSuspensionRelaxation(i,0.5);v.setWheelMaxSuspensionForce(i,20000);v.setWheelFrictionSlip(i,2.0);v.setWheelSideFrictionStiffness(i,1.0);}
    for (let s=0;s<240;s++){ v.setWheelEngineForce(2,3000); v.setWheelEngineForce(3,3000); v.updateVehicle(1/60); world.step(); }
    const t = chassis.translation(), q = chassis.rotation();
    console.log('fwdAxis', fwd, 'deltaX', t.x.toFixed(2), 'deltaZ', t.z.toFixed(2), 'q', JSON.stringify(q), 'speed', v.currentVehicleSpeed().toFixed(2), 'contacts', [0,1,2,3].map(i=>v.wheelIsInContact(i)));
  }
})();
