import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { clamp, lerp, damp, mod } from './util.js';
import { specById, buildStaticCar } from './car.js';

// -----------------------------------------------------------------------------
// Traffic: lightweight cars that follow the road, keep their distance, slow for
// corners and move around a stopped player.
// -----------------------------------------------------------------------------

const TRAFFIC_COLORS = [
  0xb9bdc3, 0x2b3038, 0x7b211d, 0x223b5e, 0xd8d4c8,
  0x39493c, 0x8d6b2c, 0x5b6068, 0x1f2226, 0x8b8f95,
];

const TRAFFIC_MODELS = ['sedan', 'hatch', 'suv', 'van', 'coupe', 'sedan', 'sport', 'hatch', 'suv', 'sedan'];

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function quatFromYaw(yaw) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

// Road-style heading (0 = +X, increasing toward +Z) -> Y-axis quaternion.
function quatFromHeading(heading) {
  return quatFromYaw(-heading);
}

function headingFromQuat(q) {
  const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
  const fz = 2 * (q.x * q.z - q.w * q.y);
  return Math.atan2(fz, fx);
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

class TrafficCar {
  constructor({ assets, scene, world, road, terrain, s, dir, index, profile }) {
    this.assets = assets;
    this.scene = scene;
    this.world = world;
    this.road = road;
    this.terrain = terrain;
    this.index = index;
    this.dir = dir;
    this.s = s;
    this.lane = 2.05 + ((index % 3) - 1) * 0.13;
    this.laneBias = 0;
    this.targetLaneBias = 0;
    // The visual wheel bottoms sit 0.60 m below the body origin and the road
    // surface is at e + 0.05, so e + 0.65 puts the wheels exactly on tarmac.
    this.yOffset = 0.65;
    this.wheelDrop = 0.60;

    const tcfg = profile?.traffic || {};
    this.baseSpeed = (tcfg.baseSpeed ?? 10) + (index % 5) * (tcfg.variance ?? 1.7) + (dir > 0 ? 0 : 1.2);
    this.targetSpeed = this.baseSpeed;
    this.speed = this.baseSpeed;
    this.stun = 0;
    this.stuck = 0;

    const modelId = TRAFFIC_MODELS[index % TRAFFIC_MODELS.length];
    this.spec = specById(modelId);
    const visual = buildStaticCar(assets, this.spec, TRAFFIC_COLORS[index % TRAFFIC_COLORS.length], { lights: true });
    this.visual = visual;

    // Yaw/position live on the root, while pitch rotates about the wheel contact
    // line (not the body centre) so cars follow slopes without their wheels
    // lifting off the road or sinking through it.
    this.group = new THREE.Group();
    this.group.name = 'traffic-' + index;
    this.pivot = new THREE.Group();
    this.pivot.position.y = -this.wheelDrop;
    visual.group.position.y = this.wheelDrop;
    this.pivot.add(visual.group);
    this.group.add(this.pivot);
    scene.add(this.group);

    const pt = road.sample(s);
    const fx = pt.tx * dir;
    const fz = pt.tz * dir;
    const rx = -fz;
    const rz = fx;
    const x = pt.x + rx * this.lane;
    const z = pt.z + rz * this.lane;
    const y = pt.e + this.yOffset;
    this.group.position.set(x, y, z);
    this.group.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0), -Math.atan2(fz, fx)
    ));

    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation(quatFromHeading(Math.atan2(fz, fx)))
      .setLinearDamping(0.35)
      .setAngularDamping(3.5)
      .setCcdEnabled(true)
      .setCanSleep(false)
      .setGravityScale(0)
      .lockRotations();
    this.body = world.createRigidBody(desc);

    const halfLen = Math.max(1.7, this.spec.mass > 1600 ? 2.2 : 2.0);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfLen, 0.55, 0.9)
        // The collision box floats just above the tarmac so road friction does
        // not fight the velocity control below, but the visual wheels still
        // touch the asphalt.
        .setTranslation(0, 0.16, 0)
        .setMass(this.spec.mass)
        .setFriction(0.6)
        .setRestitution(0.25),
      this.body
    );
    this.collider.setEnabled(false); // held off briefly so it cannot snag on spawn
    this.spawnTimer = 0.3;

    this.wheelSpin = 0;
    this.pitch = 0;
    this._sampleA = {};
    this._sampleB = {};
    this._sampleC = {};
    this._sampleGround = {};
    this._yawQuat = new THREE.Quaternion();
  }

  get handle() { return this.collider.handle; }

  /**
   * Find the point on our road closest to the physical body and set `s` to that
   * arc length. This is the key to keeping traffic planted: the steering cursor
   * must never drift away from the car, or height sampling picks up a distant
   * piece of road and the car appears to float or sink.
   */
  trackRoad() {
    const road = this.road;
    const samples = road.samples;
    const n = samples.length;
    const p = this.body.translation();
    let best = Infinity;
    let bestI = 0;
    const stride = n > 160 ? 4 : 1;
    for (let i = 0; i < n; i += stride) {
      const s = samples[i];
      const d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2;
      if (d < best) { best = d; bestI = i; }
    }
    if (stride > 1) {
      const lo = Math.max(0, bestI - stride);
      const hi = Math.min(n - 1, bestI + stride);
      for (let i = lo; i <= hi; i++) {
        const s = samples[i];
        const d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2;
        if (d < best) { best = d; bestI = i; }
      }
    }

    // Project onto the neighbouring segments for a smooth, sub-sample arc length.
    let bestS = samples[bestI].at;
    let bestD = best;
    for (let k = bestI - 1; k <= bestI; k++) {
      if (!road.closed && (k < 0 || k >= n - 1)) continue;
      const a = samples[(k + n) % n];
      const b = samples[(k + 1) % n];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      if (len2 <= 1e-6) continue;
      const tproj = clamp(((p.x - a.x) * abx + (p.z - a.z) * abz) / len2, 0, 1);
      const qx = a.x + abx * tproj;
      const qz = a.z + abz * tproj;
      const d = (p.x - qx) ** 2 + (p.z - qz) ** 2;
      if (d <= bestD) {
        bestD = d;
        let segLen = b.at - a.at;
        if (segLen <= 0) segLen = road.length - a.at + (road.closed ? b.at : 0);
        bestS = a.at + segLen * tproj;
      }
    }

    this.s = road.closed ? mod(bestS, road.length) : clamp(bestS, 0, road.length);
    this.roadDist = Math.sqrt(bestD);
    return this.s;
  }

  resync() {
    this.trackRoad();
    this.stuck = 0;
  }

  update(dt, playerPos, night, playerSpeed, others) {
    if (!this.collider) return;
    if (this.spawnTimer > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) this.collider.setEnabled(true);
      return;
    }

    this.trackRoad();
    let yaw = headingFromQuat(this.body.rotation());
    let targetPitch = 0;

    if (this.stun > 0) {
      this.stun -= dt;
      if (this.stun <= 0) this.resync();
      // A knock should shove the car, not launch it. Bleed the collision
      // velocity and keep all vertical motion on the ground plane.
      const v = this.body.linvel();
      const f = Math.max(0, 1 - 2.4 * dt);
      this.body.setLinvel({ x: v.x * f, y: 0, z: v.z * f }, true);
      yaw = headingFromQuat(this.body.rotation());
    } else {
      const p = this.body.translation();
      const look = clamp(6 + this.speed * 0.55, 7, 18);
      const a = this.road.sample(this.s, this._sampleA);
      const b = this.road.sample(this.s + this.dir * look, this._sampleB);
      const c = this.road.sample(this.s + this.dir * (look + 20), this._sampleC);

      const fx = b.tx * this.dir;
      const fz = b.tz * this.dir;
      const rx = -fz;
      const rz = fx;

      // Road slope for a small visual pitch (the physics body stays upright).
      const dist = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      targetPitch = clamp(Math.atan2(b.e - a.e, dist) * 0.9, -0.28, 0.28);

      // Corner speed: compare the tangent here with the tangent much further on.
      const curve = Math.abs(wrapAngle(
        Math.atan2(c.tz, c.tx) - Math.atan2(a.tz, a.tx)
      ));
      let desiredSpeed = this.baseSpeed * clamp(1 - curve * 0.55, 0.42, 1);

      // Follow another car in the same lane and direction.
      let leadGap = Infinity;
      let leadSpeed = desiredSpeed;
      if (others && others.length) {
        for (const other of others) {
          if (other === this || other.dir !== this.dir) continue;
          const op = other.body.translation();
          const dx = op.x - p.x;
          const dz = op.z - p.z;
          const d = Math.hypot(dx, dz);
          if (d > 34 || d < 0.01) continue;
          const ahead = (dx * fx + dz * fz) / d;
          const lateral = dx * rx + dz * rz;
          if (ahead > 0.55 && lateral > 0.2 && lateral < 4.1 && d < leadGap) {
            leadGap = d;
            leadSpeed = other.speed;
          }
        }
      }
      if (leadGap < 34) {
        const safe = 7 + this.speed * 0.65;
        if (leadGap < safe) {
          desiredSpeed = Math.min(desiredSpeed, leadSpeed * clamp((leadGap - 3) / Math.max(1, safe - 3), 0, 1));
        } else {
          desiredSpeed = Math.min(desiredSpeed, leadSpeed + clamp((leadGap - safe) * 0.5, 0, 6));
        }
      }

      // React to the player.
      let biasTarget = 0;
      if (playerPos) {
        const dx = playerPos.x - p.x;
        const dz = playerPos.z - p.z;
        const d = Math.hypot(dx, dz);
        const ahead = (dx * fx + dz * fz) / Math.max(0.001, d);
        const lateral = dx * rx + dz * rz;
        if (d < 20 && ahead > 0.45 && lateral > -2.8 && lateral < 2.8) {
          desiredSpeed = Math.min(desiredSpeed, 2.2 + Math.max(0, d - 5) * 0.55);
          if (d < 13) {
            // Pull around a stopped or slow player instead of freezing forever.
            biasTarget = (lateral >= 0 ? -1 : 1) * 1.35;
          }
        }
        if (d < 5.5) {
          desiredSpeed = Math.min(desiredSpeed, 0.6 + Math.hypot(playerSpeed.x, playerSpeed.z) * 0.25);
        }
      }

      this.targetLaneBias = biasTarget;
      this.laneBias = damp(this.laneBias, biasTarget, biasTarget === 0 ? 1.6 : 3.2, dt);

      // Aim at the lane ahead; stay inside the asphalt even while avoiding.
      const lane = clamp(this.lane + this.laneBias, 0.55, 3.5);
      const tx = b.x + rx * lane;
      const tz = b.z + rz * lane;

      // Keep the car glued to the road as it rises and falls. No max(..., 0):
      // roads below sea level must not make traffic float.
      this.targetSpeed = desiredSpeed;
      const accel = desiredSpeed < this.speed ? 5.5 : 1.9;
      this.speed = damp(this.speed, desiredSpeed, accel, dt);

      const dx = tx - p.x;
      const dz = tz - p.z;
      const dl = Math.hypot(dx, dz) || 1;
      const wantVX = (dx / dl) * this.speed;
      const wantVZ = (dz / dl) * this.speed;
      const v = this.body.linvel();
      const k = 1 - Math.exp(-(desiredSpeed < this.speed ? 5.0 : 3.0) * dt);
      this.body.setLinvel({
        x: lerp(v.x, wantVX, k),
        y: 0,
        z: lerp(v.z, wantVZ, k),
      }, true);

      const desiredYaw = Math.atan2(fz, fx);
      const delta = wrapAngle(desiredYaw - yaw);
      this.body.setRotation(quatFromHeading(yaw + delta * Math.min(1, dt * 5.2)), true);
      yaw = headingFromQuat(this.body.rotation());

      // `s` is re-derived from the body every frame by trackRoad(), so the
      // cursor can never run away from the car. Detect a real blockage from the
      // body's actual speed instead of the commanded speed.
      const moveSpeed = Math.hypot(v.x, v.z);
      if (desiredSpeed > 2 && moveSpeed < 0.5) this.stuck += dt;
      else this.stuck = Math.max(0, this.stuck - dt);
      if (this.stuck > 3.5) {
        this.stuck = 0;
        this.resync();
      }
    }

    // Ground lock for every traffic car, including one that was just hit.
    // Sampling the road at the car's cursor keeps it on the tarmac over crests;
    // if it has been knocked well off the road, fall back to the terrain.
    const t = this.body.translation();
    const g = this.road.sample(this.s, this._sampleGround);
    const off = Math.hypot(t.x - g.x, t.z - g.z);
    let groundE = g.e;
    if (this.terrain && off > 7.5) groundE = this.terrain.heightAt(t.x, t.z);
    const targetY = groundE + this.yOffset;
    const ny = damp(t.y, targetY, 16, dt);
    this.body.setTranslation({ x: t.x, y: ny, z: t.z }, true);

    // Pitch from the slope directly under the wheels.
    const pa = this.road.sample(this.s, this._sampleA);
    const pb = this.road.sample(this.s + this.dir * 4, this._sampleB);
    const pd = Math.hypot(pb.x - pa.x, pb.z - pa.z) || 1;
    targetPitch = off > 7.5 ? 0 : clamp(Math.atan2(pb.e - pa.e, pd) * 0.9, -0.26, 0.26);

    // visual sync
    this.pitch = damp(this.pitch, targetPitch, 6, dt);
    this.group.position.set(t.x, ny, t.z);
    this._yawQuat.setFromAxisAngle(Y_AXIS, -yaw);
    this.group.quaternion.copy(this._yawQuat);
    this.pivot.rotation.z = -this.pitch;

    this.wheelSpin -= (this.speed / this.spec.wheelRadius) * dt;
    for (const w of this.visual.wheels) {
      w.rotation.z = this.wheelSpin;
    }

    const lightOpacity = night ? 0.8 : 0.05;
    for (let i = 0; i < this.visual.sprites.length; i++) {
      this.visual.sprites[i].material.opacity = i % 2 === 0 ? lightOpacity : night ? 0.35 : 0.1;
    }
    if (this.visual.lamps) {
      this.visual.lamps.headMat.emissiveIntensity = night ? 1.15 : 0.18;
      this.visual.lamps.tailMat.emissiveIntensity = night ? 0.8 : 0.3;
    }
  }

  dispose() {
    this.visual.dispose?.();
    this.group.parent?.remove(this.group);
  }
}

export class TrafficSystem {
  constructor({ assets, scene, world, road, terrain = null, playerSpawnAt, profile = null }) {
    this.cars = [];
    this.byHandle = new Map();
    this.road = road;
    this.assets = assets;
    this.scene = scene;
    this.world = world;
    this.terrain = terrain;
    this.profile = profile;
    this.playerSpawnAt = playerSpawnAt;
    this.night = false;
    this._spawnAll();
  }

  _spawnAll() {
    const { road, assets, scene, world, terrain, playerSpawnAt, profile } = this;
    const count = profile?.traffic?.count ?? 10;
    const gap = road.length / count;
    for (let i = 0; i < count; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      let s = playerSpawnAt + 60 + i * gap;
      s = mod(s, road.length);
      const car = new TrafficCar({
        assets, scene, world, road, terrain, s, dir, index: i, profile,
      });
      this.cars.push(car);
      this.byHandle.set(car.collider.handle, car);
    }
  }

  reset() {
    this.dispose();
    this._spawnAll();
  }

  dispose() {
    for (const car of this.cars) {
      this.byHandle.delete(car.collider.handle);
      try { this.world.removeRigidBody(car.body); } catch (_) { /* already gone */ }
      car.dispose?.();
    }
    this.cars.length = 0;
    this.byHandle.clear();
  }

  setNight(night) {
    this.night = night;
    for (const car of this.cars) {
      const lightOpacity = night ? 0.8 : 0.05;
      for (let i = 0; i < car.visual.sprites.length; i++) {
        car.visual.sprites[i].material.opacity = i % 2 === 0 ? lightOpacity : night ? 0.35 : 0.1;
      }
      car.visual.setNight?.(night);
    }
  }

  update(dt, playerPos, night, playerSpeed) {
    for (const car of this.cars) car.update(dt, playerPos, night, playerSpeed, this.cars);
  }

  onImpact(car, strength) {
    car.stun = Math.max(car.stun, 1.6 + strength * 1.2);
    car.speed = Math.min(car.speed, 1.2);
    car.stuck = 0;
    car.resync();
  }
}
