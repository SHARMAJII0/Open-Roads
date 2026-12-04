import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { clamp, lerp, damp, mod } from './util.js';
import { specById, buildStaticCar } from './car.js';

// -----------------------------------------------------------------------------
// Traffic: lightweight dynamic cars that drive the main loop
// -----------------------------------------------------------------------------

const TRAFFIC_COLORS = [
  0xb9bdc3, 0x2b3038, 0x7b211d, 0x223b5e, 0xd8d4c8,
  0x39493c, 0x8d6b2c, 0x5b6068, 0x1f2226, 0x8b8f95,
];

const TRAFFIC_MODELS = ['sedan', 'hatch', 'suv', 'van', 'coupe', 'sedan', 'sport', 'hatch', 'suv', 'sedan'];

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

class TrafficCar {
  constructor({ assets, scene, world, road, s, dir, index, playerAt }) {
    this.assets = assets;
    this.scene = scene;
    this.world = world;
    this.road = road;
    this.index = index;
    this.dir = dir;
    this.s = s;
    this.lane = 2.05;
    this.baseSpeed = 10 + (index % 5) * 1.7 + (dir > 0 ? 0 : 1.2);
    this.targetSpeed = this.baseSpeed;
    this.speed = this.baseSpeed;
    this.stun = 0;
    this.resyncTimer = 0;

    const modelId = TRAFFIC_MODELS[index % TRAFFIC_MODELS.length];
    this.spec = specById(modelId);
    const visual = buildStaticCar(assets, this.spec, TRAFFIC_COLORS[index % TRAFFIC_COLORS.length], { lights: true });
    this.visual = visual;
    this.group = visual.group;
    this.group.name = 'traffic-' + index;
    scene.add(this.group);

    const pt = road.sample(s);
    const fx = pt.tx * dir;
    const fz = pt.tz * dir;
    const rx = -fz;
    const rz = fx;
    const x = pt.x + rx * this.lane;
    const z = pt.z + rz * this.lane;
    const y = Math.max(pt.e, 0) + 0.60;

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
        // Float the collision box just above the tarmac so road friction
        // does not fight the velocity control below.
        .setTranslation(0, 0.16, 0)
        .setMass(this.spec.mass)
        .setFriction(0.6)
        .setRestitution(0.25),
      this.body
    );
    this.collider.setEnabled(false); // held off briefly so it cannot snag on spawn
    this.spawnTimer = 0.3;

    this.wheelSpin = 0;
    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._sampleA = {};
    this._sampleB = {};
    this._lastGear = 0;
    this._accel = 0;
  }

  get handle() { return this.collider.handle; }

  resync() {
    const road = this.road;
    const n = road.samples.length;
    const p = this.body.translation();
    let best = Infinity;
    let bestAt = 0;
    for (let i = 0; i < n; i += 2) {
      const s = road.samples[i];
      const d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2;
      if (d < best) {
        best = d;
        bestAt = s.at;
      }
    }
    this.s = bestAt;
  }

  update(dt, playerPos, night, playerSpeed) {
    if (!this.collider) return;
    if (this.spawnTimer > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) this.collider.setEnabled(true);
      return;
    }

    if (this.stun > 0) {
      this.stun -= dt;
      if (this.stun <= 0) this.resync();
    } else {
      this.resyncTimer -= dt;
      if (this.resyncTimer <= 0) {
        this.resyncTimer = 1.2;
        const p0 = this.body.translation();
        const near = this.road.sample(this.s);
        if ((p0.x - near.x) ** 2 + (p0.z - near.z) ** 2 > 30 * 30) this.resync();
      }

      const p = this.body.translation();
      const pos = this._pos.set(p.x, p.y, p.z);

      // Look a few metres down the road.
      const look = 7;
      const a = this.road.sample(this.s);
      const b = this.road.sample(this.s + this.dir * look);
      const fx = b.tx * this.dir;
      const fz = b.tz * this.dir;
      const rx = -fz;
      const rz = fx;
      const tx = b.x + rx * this.lane;
      const tz = b.z + rz * this.lane;

      // Keep the car glued to the tarmac as the road rises and falls.
      const ty = Math.max(a.e, 0) + 0.44;
      const ny = damp(p.y, ty, 10, dt);
      this.body.setTranslation({ x: p.x, y: ny, z: p.z }, true);

      // Ease off when the player is directly ahead.
      let desiredSpeed = this.baseSpeed;
      if (playerPos) {
        const toPlayerX = playerPos.x - p.x;
        const toPlayerZ = playerPos.z - p.z;
        const dist = Math.hypot(toPlayerX, toPlayerZ);
        const ahead = (toPlayerX * fx + toPlayerZ * fz) / Math.max(0.001, dist);
        if (dist < 17 && ahead > 0.55) {
          const brake = clamp((dist - 5) / 12, 0.05, 1);
          desiredSpeed = Math.min(desiredSpeed, 1.5 + brake * 4);
        }
        if (dist < 5.5) desiredSpeed = Math.min(desiredSpeed, 0.5 + Math.hypot(playerSpeed.x, playerSpeed.z) * 0.25);
      }

      this.targetSpeed = desiredSpeed;
      this.speed = damp(this.speed, this.targetSpeed, 1.8, dt);

      const dx = tx - p.x;
      const dz = tz - p.z;
      const dl = Math.hypot(dx, dz) || 1;
      const wantVX = (dx / dl) * this.speed;
      const wantVZ = (dz / dl) * this.speed;
      const v = this.body.linvel();
      const k = 1 - Math.exp(-3.2 * dt);
      this.body.setLinvel({
        x: lerp(v.x, wantVX, k),
        y: v.y,
        z: lerp(v.z, wantVZ, k),
      }, true);

      const yaw = Math.atan2(fz, fx);
      const q = this.body.rotation();
      const current = headingFromQuat(q);
      let delta = yaw - current;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const newYaw = current + delta * Math.min(1, dt * 4.5);
      this.body.setRotation(quatFromHeading(newYaw), true);

      this.s += this.dir * this.speed * dt;
      if (this.s >= roadLength(this)) this.s -= roadLength(this);
      if (this.s < 0) this.s += roadLength(this);

      this._accel = this.speed;
    }

    // visual sync
    const t = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);

    this.wheelSpin -= (this.speed / this.spec.wheelRadius) * dt;
    for (const w of this.visual.wheels) {
      w.rotation.z = this.wheelSpin;
    }

    const lightOpacity = night ? 0.8 : 0.05;
    for (let i = 0; i < this.visual.sprites.length; i++) {
      this.visual.sprites[i].material.opacity = i % 2 === 0 ? lightOpacity : night ? 0.35 : 0.1;
    }
  }
}

function roadLength(car) {
  return car.road.length;
}

export class TrafficSystem {
  constructor({ assets, scene, world, road, playerSpawnAt }) {
    this.cars = [];
    this.byHandle = new Map();
    this.road = road;
    this.assets = assets;
    this.scene = scene;
    this.world = world;
    this.playerSpawnAt = playerSpawnAt;
    this.night = false;
    this._spawnAll();
  }

  _spawnAll() {
    const { road, assets, scene, world, playerSpawnAt } = this;
    const count = 10;
    const gap = road.length / count;
    for (let i = 0; i < count; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      let s = playerSpawnAt + 75 + i * gap;
      s = mod(s, road.length);
      const car = new TrafficCar({
        assets, scene, world, road, s, dir, index: i,
        playerAt: playerSpawnAt,
      });
      this.cars.push(car);
      this.byHandle.set(car.collider.handle, car);
    }
  }

  reset() {
    for (const car of this.cars) {
      this.byHandle.delete(car.collider.handle);
      try { this.world.removeRigidBody(car.body); } catch (_) { /* already gone */ }
      this.scene.remove(car.group);
      car.group.traverse((o) => {
        if (o.isMesh && o.material && o.material !== car.visual.bodyMesh.material) {
          o.geometry?.dispose?.();
          o.material?.dispose?.();
        }
      });
    }
    this.cars.length = 0;
    this.byHandle.clear();
    this._spawnAll();
  }

  setNight(night) {
    this.night = night;
    for (const car of this.cars) {
      const lightOpacity = night ? 0.8 : 0.05;
      for (let i = 0; i < car.visual.sprites.length; i++) {
        car.visual.sprites[i].material.opacity = i % 2 === 0 ? lightOpacity : night ? 0.35 : 0.1;
      }
    }
  }

  update(dt, playerPos, night, playerSpeed) {
    for (const car of this.cars) car.update(dt, playerPos, night, playerSpeed);
  }

  onImpact(car, strength) {
    car.stun = Math.max(car.stun, 2.2);
    car.speed = 0;
  }
}
