const RAPIER = require('@dimforge/rapier3d-compat');
(async () => {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const N = 4;
  const heights = new Float32Array((N+1)*(N+1)).fill(10);
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.heightfield(N, N, heights, {x: 100, y: 2, z: 100}), body);
  const ray = new RAPIER.Ray({x: 0, y: 500, z: 0}, {x: 0, y: -1, z: 0});
  const hit = world.castRay(ray, 2000, true);
  console.log('heightfield y-scale test hit y =', hit && hit.timeOfImpact !== undefined ? (500 - hit.timeOfImpact) : hit);

  // brake test
  const w2 = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const g = w2.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  w2.createCollider(RAPIER.ColliderDesc.cuboid(500,0.5,500).setTranslation(0,-0.5,0), g);
  const ch = w2.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0,1.2,0).setLinearDamping(0.1).setAngularDamping(0.5));
  w2.createCollider(RAPIER.ColliderDesc.cuboid(2.2,0.32,0.88).setMass(1300), ch);
  const v = w2.createVehicleController(ch);
  v.indexUpAxis = 1; v.indexForwardAxis = 0;
  const pts = [{x:1.4,z:-0.82},{x:1.4,z:0.82},{x:-1.4,z:-0.82},{x:-1.4,z:0.82}];
  for (const p of pts) v.addWheel({x:p.x,y:-0.1,z:p.z},{x:0,y:-1,z:0},{x:0,y:0,z:1},0.35,0.34);
  for (let i=0;i<4;i++){v.setWheelSuspensionStiffness(i,30);v.setWheelMaxSuspensionTravel(i,0.22);v.setWheelSuspensionCompression(i,0.5);v.setWheelSuspensionRelaxation(i,0.5);v.setWheelMaxSuspensionForce(i,26000);v.setWheelFrictionSlip(i,2.2);v.setWheelSideFrictionStiffness(i,1.2);}
  for (let s=0;s<180;s++){v.setWheelEngineForce(2,3200);v.setWheelEngineForce(3,3200);v.updateVehicle(1/60);w2.step();}
  console.log('speed after 3s accel km/h', (v.currentVehicleSpeed()*3.6).toFixed(1));
  const s0 = ch.translation().x;
  for (let s=0;s<180;s++){v.setWheelBrake(0,6000);v.setWheelBrake(1,6000);v.setWheelBrake(2,6000);v.setWheelBrake(3,6000);v.updateVehicle(1/60);w2.step();}
  console.log('after 3s brake speed km/h', (v.currentVehicleSpeed()*3.6).toFixed(1), 'distance', (ch.translation().x-s0).toFixed(1));
})();
