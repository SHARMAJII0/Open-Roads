import * as THREE from 'three';
import { createParticleTexture } from './textures.js';

// -----------------------------------------------------------------------------
// GPU point particles for sparks, smoke, dust and gravel spray
// -----------------------------------------------------------------------------

const VERT = /* glsl */`
  attribute float aLife;
  attribute float aSize;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = clamp(aLife, 0.0, 1.0);
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (240.0 / max(0.2, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */`
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    float a = tex.a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

class ParticlePool {
  constructor(scene, { max = 600, additive = false, gravity = 0, drag = 0 } = {}) {
    this.max = max;
    this.gravity = gravity;
    this.drag = drag;
    this.cursor = 0;

    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.maxLife = new Float32Array(max);

    // Park unused particles far below the world.
    for (let i = 0; i < max; i++) this.positions[i * 3 + 1] = -10000;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setDrawRange(0, max);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4000);

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: createParticleTexture() } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
    this.geo = geo;
  }

  spawn(x, y, z, opts = {}) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.vel[i3] = opts.vx || 0;
    this.vel[i3 + 1] = opts.vy || 0;
    this.vel[i3 + 2] = opts.vz || 0;
    this.colors[i3] = opts.r ?? 1;
    this.colors[i3 + 1] = opts.g ?? 0.6;
    this.colors[i3 + 2] = opts.b ?? 0.2;
    this.size[i] = opts.size ?? 0.4;
    const l = opts.life ?? 0.8;
    this.life[i] = 1;
    this.maxLife[i] = l;
    this.gravityOverride = opts.gravity;
    this.dragOverride = opts.drag;
    this._override = true;
    this._ovGravity = opts.gravity;
    this._ovDrag = opts.drag;
    return i;
  }

  update(dt) {
    const pos = this.positions;
    const vel = this.vel;
    const life = this.life;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      const i3 = i * 3;
      const l = life[i] - dt / Math.max(0.001, this.maxLife[i]);
      if (l <= 0) {
        life[i] = 0;
        pos[i3 + 1] = -10000;
        continue;
      }
      life[i] = l;
      const g = this.gravity;
      const d = this.drag;
      vel[i3 + 1] -= g * dt;
      const damp = Math.exp(-d * dt);
      vel[i3] *= damp;
      vel[i3 + 1] *= damp;
      vel[i3 + 2] *= damp;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
  }
}

export class ParticleFX {
  constructor(scene) {
    this.sparks = new ParticlePool(scene, { max: 420, additive: true, gravity: 24, drag: 0.5 });
    this.smoke = new ParticlePool(scene, { max: 420, additive: false, gravity: -1.4, drag: 1.1 });
    this.dust = new ParticlePool(scene, { max: 520, additive: false, gravity: 1.0, drag: 1.6 });
  }

  impact(point, strength = 1, normal = null) {
    const n = Math.round(10 + strength * 22);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * Math.PI;
      const sp = 3 + Math.random() * (7 + strength * 9);
      let vx = Math.cos(a) * Math.sin(b) * sp;
      let vy = Math.cos(b) * sp + 2;
      let vz = Math.sin(a) * Math.sin(b) * sp;
      if (normal) {
        vx += normal.x * sp * 0.6;
        vy += normal.y * sp * 0.4;
        vz += normal.z * sp * 0.6;
      }
      this.sparks.spawn(point.x, point.y, point.z, {
        vx, vy, vz,
        r: 1.0, g: 0.55 + Math.random() * 0.3, b: 0.15,
        size: 0.14 + Math.random() * 0.22,
        life: 0.25 + Math.random() * 0.5,
      });
    }
    const smokeN = Math.round(3 + strength * 5);
    for (let i = 0; i < smokeN; i++) {
      this.smoke.spawn(point.x, point.y, point.z, {
        vx: (Math.random() - 0.5) * 2.2,
        vy: 0.6 + Math.random() * 1.4,
        vz: (Math.random() - 0.5) * 2.2,
        r: 0.32, g: 0.32, b: 0.33,
        size: 0.7 + Math.random() * 1.2,
        life: 0.9 + Math.random() * 1.2,
      });
    }
  }

  engineSmoke(point, strength = 1) {
    this.smoke.spawn(point.x, point.y, point.z, {
      vx: (Math.random() - 0.5) * 0.9,
      vy: 1.0 + Math.random() * 1.5,
      vz: (Math.random() - 0.5) * 0.9,
      r: 0.22 + Math.random() * 0.1, g: 0.22, b: 0.23,
      size: 0.8 + Math.random() * 1.1 * strength,
      life: 1.1 + Math.random() * 1.4,
    });
  }

  dustPuff(x, y, z, speed = 1, color = { r: 0.62, g: 0.55, b: 0.44 }) {
    const n = 2 + Math.round(speed * 3);
    for (let i = 0; i < n; i++) {
      this.dust.spawn(x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.2, z + (Math.random() - 0.5) * 0.8, {
        vx: (Math.random() - 0.5) * 2.4 - speed * 0.2,
        vy: 0.5 + Math.random() * 1.6,
        vz: (Math.random() - 0.5) * 2.4,
        r: color.r * (0.9 + Math.random() * 0.2),
        g: color.g * (0.9 + Math.random() * 0.2),
        b: color.b * (0.9 + Math.random() * 0.2),
        size: 0.7 + Math.random() * 1.2,
        life: 0.7 + Math.random() * 1.2,
      });
    }
  }

  update(dt) {
    this.sparks.update(dt);
    this.smoke.update(dt);
    this.dust.update(dt);
  }
}
