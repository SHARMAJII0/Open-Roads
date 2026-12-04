import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import {
  catmullRom, clamp, lerp, smoothstep, mod, TAU, mulberry32,
} from './util.js';
import { baseHeight } from './terrain.js';
import { createRoadTextures, loadTexture } from './textures.js';

// -----------------------------------------------------------------------------
// Procedural road network
// -----------------------------------------------------------------------------

export const ROAD_HALF = 4.3;
// A wide, gently sloped gravel apron runs from the tarmac edge down to the
// terrain. The old build had a ~0.5 m vertical kerb, which meant a car that
// dropped a wheel off the road could not climb back up. This apron exists in
// both the rendered geometry and the road collider, so the transition is
// seamless in both directions.
export const SHOULDER_INNER = ROAD_HALF - 0.06;
export const SHOULDER_OUTER = ROAD_HALF + 4.7;
export const SHOULDER_DROP = 0.42;
const RAIL_SECTIONS = [
  [0.045, 0.105],
  [0.285, 0.355],
  [0.585, 0.665],
  [0.815, 0.875],
];

function idx(i, n, closed) {
  if (closed) return ((i % n) + n) % n;
  return clamp(i, 0, n - 1);
}

function densify(control, closed, subdiv) {
  const n = control.length;
  const out = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = control[idx(i - 1, n, closed)];
    const p1 = control[idx(i, n, closed)];
    const p2 = control[idx(i + 1, n, closed)];
    const p3 = control[idx(i + 2, n, closed)];
    for (let s = 0; s < subdiv; s++) {
      const t = s / subdiv;
      out.push(catmullRom(p0, p1, p2, p3, t));
    }
  }
  if (!closed) {
    out.push({ x: control[n - 1].x, z: control[n - 1].z });
  }
  return out;
}

function smoothElevations(values, closed, radius, passes) {
  const n = values.length;
  let a = Float32Array.from(values);
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let count = 0;
      for (let k = -radius; k <= radius; k++) {
        let j = i + k;
        if (closed) j = ((j % n) + n) % n;
        else if (j < 0 || j >= n) continue;
        sum += a[j];
        count++;
      }
      b[i] = sum / Math.max(1, count);
    }
    a = b;
  }
  return a;
}

class Road {
  constructor(id, points, closed, rng) {
    this.id = id;
    this.closed = closed;
    this.points = points; // {x, z, e}
    this.rng = rng;
    this.length = 0;
    this.samples = [];
    this.mesh = null;
    this.sideMeshes = [];
    this.shoulderMeshes = [];
    this._finalizeMetrics();
  }

  _finalizeMetrics() {
    const pts = this.points;
    const n = pts.length;
    const closed = this.closed;
    const segs = closed ? n : n - 1;

    let total = 0;
    const at = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      at[i] = total;
      if (i < segs) {
        const j = closed ? (i + 1) % n : i + 1;
        total += Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z);
      }
    }
    this.length = total;

    this.samples = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[idx(i - 1, n, closed)];
      const b = pts[idx(i + 1, n, closed)];
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      this.samples[i] = { x: p.x, z: p.z, e: p.e, at: at[i], tx, tz };
    }
  }

  sample(s, out = {}) {
    const n = this.points.length;
    let d = this.closed ? mod(s, this.length) : clamp(s, 0, this.length);
    // binary search
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].at <= d) lo = mid;
      else hi = mid;
    }
    const a = this.samples[lo];
    const b = this.samples[(lo + 1) % n];
    let segLen = b.at - a.at;
    if (segLen <= 0) segLen = this.length - a.at + (this.closed ? b.at : 0);
    if (segLen <= 0) segLen = 1;
    const t = clamp((d - a.at) / segLen, 0, 1);
    out.x = lerp(a.x, b.x, t);
    out.z = lerp(a.z, b.z, t);
    out.e = lerp(a.e, b.e, t);
    out.tx = lerp(a.tx, b.tx, t);
    out.tz = lerp(a.tz, b.tz, t);
    const tl = Math.hypot(out.tx, out.tz) || 1;
    out.tx /= tl;
    out.tz /= tl;
    out.at = d;
    return out;
  }

  buildMeshes(renderer, mats) {
    const n = this.samples.length;
    const closed = this.closed;
    const segs = closed ? n : n - 1;
    const topPos = [];
    const topUv = [];
    const topIdx = [];
    const sidePos = [[], []];
    const sideUv = [[], []];
    const sideIdx = [[], []];
    const shoulderPos = [[], []];
    const shoulderUv = [[], []];
    const shoulderIdx = [[], []];

    for (let i = 0; i < n; i++) {
      const s = this.samples[i];
      const nx = -s.tz;
      const nz = s.tx;
      // Grid streets overlap the ring at intersections; a tiny per-road lift
      // avoids coplanar z-fighting without changing the driving surface.
      const lift = this.id >= 30 ? (this.id % 9) * 0.0015 : 0;
      const y = s.e + 0.05 + lift;
      const ax = s.x + nx * ROAD_HALF;
      const az = s.z + nz * ROAD_HALF;
      const bx = s.x - nx * ROAD_HALF;
      const bz = s.z - nz * ROAD_HALF;

      topPos.push(ax, y, az, bx, y, bz);
      const v = s.at / 14;
      topUv.push(0, v, 1, v);

      // A very short asphalt lip hides the seam between the ribbon and apron.
      for (let side = 0; side < 2; side++) {
        const px = side === 0 ? ax : bx;
        const pz = side === 0 ? az : bz;
        sidePos[side].push(px, y, pz, px, s.e + 0.012, pz);
        sideUv[side].push(0, s.at / 4, 1, s.at / 4);
      }

      // Gravel shoulder ribbons: a wide ramp, not a kerb, so the car can drive
      // back onto the road from the verge without needing a ramp or a reset.
      for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? 1 : -1;
        const ix = s.x + nx * SHOULDER_INNER * sign;
        const iz = s.z + nz * SHOULDER_INNER * sign;
        const ox = s.x + nx * SHOULDER_OUTER * sign;
        const oz = s.z + nz * SHOULDER_OUTER * sign;
        shoulderPos[side].push(
          ix, s.e + 0.045 + lift, iz,
          ox, s.e - SHOULDER_DROP, oz
        );
        shoulderUv[side].push(0, s.at / 5, 1, s.at / 5);
      }
    }

    for (let k = 0; k < segs; k++) {
      const i = k;
      const j = (k + 1) % n;
      const ai = i * 2;
      const bi = i * 2 + 1;
      const aj = j * 2;
      const bj = j * 2 + 1;
      topIdx.push(ai, aj, bi, bi, aj, bj);
      for (let side = 0; side < 2; side++) {
        const li = i * 2;
        const lj = j * 2;
        sideIdx[side].push(li, li + 1, lj, lj, li + 1, lj + 1);
        shoulderIdx[side].push(li, lj, li + 1, li + 1, lj, lj + 1);
      }
    }

    const makeGeo = (pos, uv, ind) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(ind);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    };

    const topGeo = makeGeo(topPos, topUv, topIdx);
    const top = new THREE.Mesh(topGeo, mats.road);
    top.receiveShadow = true;
    top.name = 'road-' + this.id;
    this.mesh = top;

    for (let side = 0; side < 2; side++) {
      const g = makeGeo(sidePos[side], sideUv[side], sideIdx[side]);
      const m = new THREE.Mesh(g, mats.kerb);
      m.receiveShadow = true;
      this.sideMeshes.push(m);

      const sg = makeGeo(shoulderPos[side], shoulderUv[side], shoulderIdx[side]);
      const sm = new THREE.Mesh(sg, mats.shoulder);
      sm.receiveShadow = true;
      this.shoulderMeshes.push(sm);
    }
  }
}

export class RoadNetwork {
  constructor(renderer, profile = null) {
    this.renderer = renderer;
    this.profile = profile;
    this.heightFn = profile?.heightFn || baseHeight;
    this.roads = [];
    this.grid = new Map();
    this.cell = 64;
    this.segAx = [];
    this.segAz = [];
    this.segBx = [];
    this.segBz = [];
    this.segE0 = [];
    this.segE1 = [];
    this.rng = mulberry32(profile?.seed || 20260114);
    this.group = new THREE.Group();
    this.group.name = 'roads';

    const roadCfg = profile?.road || {};
    const dirt = Boolean(roadCfg.dirt);
    const roadTex = createRoadTextures(renderer);
    this.roadTex = roadTex;
    this.mats = {
      road: dirt
        ? new THREE.MeshStandardMaterial({
            map: loadTexture('assets/gravel_tex.webp', { repeat: 1 }, renderer),
            color: roadCfg.roadColor || 0xa48a68,
            roughness: 0.99,
            metalness: 0.02,
            envMapIntensity: 0.12,
          })
        : new THREE.MeshStandardMaterial({
            map: roadTex.map,
            normalMap: roadTex.normalMap,
            normalScale: new THREE.Vector2(0.62, 0.62),
            roughnessMap: roadTex.roughnessMap,
            roughness: 0.92,
            metalness: 0.03,
            envMapIntensity: 0.22,
            color: roadCfg.roadColor || 0xffffff,
          }),
      kerb: new THREE.MeshStandardMaterial({
        color: dirt ? 0x574838 : 0x33363a,
        roughness: 0.88,
        metalness: 0.05,
        side: THREE.DoubleSide,
        envMapIntensity: 0.3,
      }),
      shoulder: new THREE.MeshStandardMaterial({
        map: loadTexture('assets/gravel_tex.webp', { repeat: 1 }, renderer),
        color: roadCfg.shoulderColor || 0xa7957a,
        roughness: 1.0,
        side: THREE.DoubleSide,
      }),
    };
    this.mats.road.name = 'road';
    this.mats.kerb.name = 'kerb';
    this.mats.shoulder.name = 'shoulder';

    if (roadCfg.layout === 'city') {
      this._buildCityNetwork();
    } else {
      this._buildLoop();
      this._buildSpurs();
      this._buildConnectors();
    }
    this._buildGrid();
    for (const road of this.roads) {
      road.buildMeshes(renderer, this.mats);
      if (road.mesh) this.group.add(road.mesh);
      for (const m of road.sideMeshes) this.group.add(m);
      for (const m of road.shoulderMeshes) this.group.add(m);
    }
    this._planGuardRails();
  }

  get mainLoop() {
    return this.roads[0];
  }

  /**
   * One trimesh collider for every asphalt ribbon. The heightfield is carved
   * slightly below the tarmac, so without this the car would sink into the road.
   */
  createColliders(world) {
    const verts = [];
    const indices = [];
    let offset = 0;
    // Tarmac and the gravel aprons share one trimesh. Including the aprons is
    // what makes the verge drivable: without it the only collider near the
    // road edge is the heightfield, half a metre below the tarmac.
    const meshes = [];
    for (const road of this.roads) {
      if (road.mesh) meshes.push(road.mesh);
      for (const m of road.shoulderMeshes) meshes.push(m);
    }
    for (const mesh of meshes) {
      const geo = mesh.geometry;
      const pos = geo.attributes.position.array;
      const index = geo.index.array;
      for (let i = 0; i < pos.length; i++) verts.push(pos[i]);
      for (let i = 0; i < index.length; i++) indices.push(index[i] + offset);
      offset += pos.length / 3;
    }
    if (!indices.length) return null;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const desc = RAPIER.ColliderDesc
      .trimesh(new Float32Array(verts), new Uint32Array(indices))
      .setFriction(this.profile?.road?.dirt ? 0.82 : 0.95)
      .setRestitution(0.01);
    const collider = world.createCollider(desc, body);
    this.collider = collider;
    this.colliderBody = body;
    return collider;
  }

  _buildLoop() {
    const cfg = this.profile?.road || {};
    const control = [];
    const N = cfg.loopSegments || 56;
    const baseR = cfg.loopRadius || 690;
    const harms = cfg.harmonics || [[3, 118, 0.9], [5, 60, 2.2], [9, 26, 0.4], [2, 42, 1.7]];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      let r = baseR;
      for (const [freq, amp, phase] of harms) r += amp * Math.sin(freq * a + phase);
      control.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    const dense = densify(control, true, 12);
    const raw = Float32Array.from(dense.map((p) => this.heightFn(p.x, p.z)));
    const smooth = smoothElevations(raw, true, 4, 4);
    const points = dense.map((p, i) => ({ x: p.x, z: p.z, e: smooth[i] }));
    this.roads.push(new Road(0, points, true, this.rng));
  }

  _buildSpurs() {
    const loop = this.roads[0];
    const cfg = this.profile?.road || {};
    const count = cfg.spurCount ?? 6;
    const fractions = [];
    for (let i = 0; i < count; i++) fractions.push((i + 0.5) / count);
    let id = 1;
    for (const frac of fractions) {
      const s = loop.sample(frac * loop.length);
      const startE = s.e;
      const radial = Math.atan2(s.z, s.x);
      const dirX = Math.cos(radial);
      const dirZ = Math.sin(radial);
      const perpX = -dirZ;
      const perpZ = dirX;
      let len = 240 + this.rng() * 230;
      // keep the spur comfortably inside the world and away from the rim wall
      const dist = Math.hypot(s.x, s.z);
      len = Math.min(len, Math.max(120, 1080 - dist));
      const bend = (this.rng() - 0.5) * 90;
      const phase = this.rng() * TAU;

      const control = [{ x: s.x, z: s.z }];
      const steps = 6;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const lateral = (Math.sin(t * Math.PI * 1.35 + phase) * 34 + bend * t * t);
        control.push({
          x: s.x + dirX * len * t + perpX * lateral,
          z: s.z + dirZ * len * t + perpZ * lateral,
        });
      }

      const dense = densify(control, false, 9);
      const raw = Float32Array.from(dense.map((p) => this.heightFn(p.x, p.z)));
      const smooth = smoothElevations(raw, false, 4, 3);
      const n = dense.length;
      const points = dense.map((p, i) => {
        const f = i / (n - 1);
        const anchor = (startE - smooth[0]) * (1 - smoothstep(0, 0.22, f));
        return { x: p.x, z: p.z, e: smooth[i] + anchor };
      });
      this.roads.push(new Road(id++, points, false, this.rng));
    }
  }

  _buildConnectors() {
    const loop = this.roads[0];
    const cfg = this.profile?.road || {};
    const pairs = cfg.connectors ?? [
      [0.145, 0.425, 120],
      [0.575, 0.875, 90],
    ];
    let id = 20;
    for (const [f0, f1, bulge] of pairs) {
      const a = loop.sample(f0 * loop.length);
      const b = loop.sample(f1 * loop.length);
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const cx = mx * (1 - bulge / Math.max(1, Math.hypot(mx, mz)));
      const cz = mz * (1 - bulge / Math.max(1, Math.hypot(mx, mz)));
      const control = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const it = 1 - t;
        control.push({
          x: it * it * a.x + 2 * it * t * cx + t * t * b.x,
          z: it * it * a.z + 2 * it * t * cz + t * t * b.z,
        });
      }
      const dense = densify(control, false, 12);
      const raw = Float32Array.from(dense.map((p) => this.heightFn(p.x, p.z)));
      const smooth = smoothElevations(raw, false, 4, 3);
      const n = dense.length;
      const points = dense.map((p, i) => {
        const f = i / (n - 1);
        const endE = b.e;
        const delta = lerp(a.e - smooth[0], endE - smooth[n - 1], f);
        return { x: p.x, z: p.z, e: smooth[i] + delta };
      });
      this.roads.push(new Road(id++, points, false, this.rng));
    }
  }

  /**
   * City layout: the ring boulevard (road 0, used by traffic) plus a street
   * grid that reaches out to the ring. Straight streets make the blocks read
   * as a city while the ring keeps the traffic loop simple and reliable.
   */
  _buildCityNetwork() {
    this._buildLoop();
    const cfg = this.profile?.road || {};
    const span = cfg.gridSpan ?? 560;
    const spacing = cfg.gridSpacing ?? 160;
    const count = Math.max(1, Math.round((span * 2) / spacing));
    let id = 30;
    for (let i = 0; i <= count; i++) {
      const t = -span + (i / count) * span * 2;
      this._addGridRoad(id++, { x: t, z: -span }, { x: t, z: span });
      this._addGridRoad(id++, { x: -span, z: t }, { x: span, z: t });
    }
  }

  _addGridRoad(id, a, b) {
    const steps = 34;
    const control = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      control.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) });
    }
    const raw = Float32Array.from(control.map((p) => this.heightFn(p.x, p.z)));
    const smooth = smoothElevations(raw, false, 4, 3);
    const points = control.map((p, i) => ({ x: p.x, z: p.z, e: smooth[i] }));
    this.roads.push(new Road(id, points, false, this.rng));
  }

  _cellKey(cx, cz) {
    return (cx + 2048) * 8192 + (cz + 2048);
  }

  _buildGrid() {
    const cell = this.cell;
    for (const road of this.roads) {
      const n = road.samples.length;
      const segs = road.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = road.samples[i];
        const b = road.samples[(i + 1) % n];
        const si = this.segAx.length;
        this.segAx.push(a.x);
        this.segAz.push(a.z);
        this.segBx.push(b.x);
        this.segBz.push(b.z);
        this.segE0.push(a.e);
        this.segE1.push(b.e);

        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cell * 0.5)));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          const cx = Math.floor(x / cell);
          const cz = Math.floor(z / cell);
          const key = this._cellKey(cx, cz);
          let arr = this.grid.get(key);
          if (!arr) { arr = []; this.grid.set(key, arr); }
          if (arr[arr.length - 1] !== si) arr.push(si);
        }
      }
    }
  }

  nearest(x, z) {
    const cell = this.cell;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let bestD2 = Infinity;
    let bestE = 0;
    let found = false;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const arr = this.grid.get(this._cellKey(cx + ox, cz + oz));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const si = arr[k];
          const ax = this.segAx[si];
          const az = this.segAz[si];
          const bx = this.segBx[si];
          const bz = this.segBz[si];
          const dx = bx - ax;
          const dz = bz - az;
          const len2 = dx * dx + dz * dz;
          let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = ax + dx * t;
          const pz = az + dz * t;
          const ddx = x - px;
          const ddz = z - pz;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestE = this.segE0[si] + (this.segE1[si] - this.segE0[si]) * t;
            found = true;
          }
        }
      }
    }
    if (!found) return null;
    return { d: Math.sqrt(bestD2), e: bestE };
  }

  _planGuardRails() {
    const loop = this.roadAt(0);
    this.guardRails = [];
    if (!loop || !this.profile?.road?.rails) return;
    const sections = this.profile?.road?.railSections || RAIL_SECTIONS;
    const n = loop.samples.length;
    for (const [f0, f1] of sections) {
      const i0 = Math.floor(f0 * n);
      const i1 = Math.floor(f1 * n);
      const pieces = [];
      for (let i = i0; i < i1; i++) {
        const a = loop.samples[i % n];
        const b = loop.samples[(i + 1) % n];
        // outer edge of the loop (away from the map centre)
        const rx = a.x;
        const rz = a.z;
        const ox = rx * 0.07;
        const oz = rz * 0.07;
        const nl = Math.hypot(ox, oz) || 1;
        const nx = -a.tz;
        const nz = a.tx;
        const outward = (nx * ox + nz * oz) / nl >= 0 ? 1 : -1;
        const off = ROAD_HALF + 0.75;
        pieces.push({
          ax: a.x + nx * off * outward,
          az: a.z + nz * off * outward,
          bx: b.x + (-b.tz) * off * outward,
          bz: b.z + b.tx * off * outward,
          e: (a.e + b.e) * 0.5,
          tx: a.tx,
          tz: a.tz,
          len: Math.hypot(b.x - a.x, b.z - a.z),
        });
      }
      this.guardRails.push(pieces);
    }
  }

  roadAt(id) {
    return this.roads.find((r) => r.id === id) || null;
  }

  dispose() {
    this.group?.parent?.remove(this.group);
    for (const road of this.roads) {
      road.mesh?.geometry?.dispose();
      for (const m of road.sideMeshes) m.geometry?.dispose();
      for (const m of road.shoulderMeshes) m.geometry?.dispose();
    }
    for (const key of Object.keys(this.mats)) this.mats[key]?.dispose?.();
    if (this.roadTex) {
      for (const key of ['map', 'normalMap', 'roughnessMap']) this.roadTex[key]?.dispose?.();
    }
    this.roads.length = 0;
    this.grid.clear();
  }

  // Downsampled polyline for the minimap.
  mapLines(stride = 2) {
    const out = [];
    for (const road of this.roads) {
      const pts = [];
      for (let i = 0; i < road.points.length; i += stride) {
        const p = road.points[i];
        pts.push(p.x, p.z);
      }
      if (road.closed) {
        pts.push(road.points[0].x, road.points[0].z);
      }
      out.push({ pts, closed: road.closed, main: road.id === 0 });
    }
    return out;
  }

  spawnPoint() {
    const loop = this.roads[0];
    const s = loop.sample(loop.length * 0.012);
    // Start in the right-hand lane, matching the traffic.
    const rightX = -s.tz;
    const rightZ = s.tx;
    return {
      x: s.x + rightX * 2.05,
      z: s.z + rightZ * 2.05,
      e: s.e,
      heading: Math.atan2(s.tz, s.tx),
      road: loop,
      at: s.at,
    };
  }
}
