import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import {
  clamp, lerp, smoothstep, fbm, ridged, valueNoise,
} from './util.js';
import { createTerrainDetailTextures } from './textures.js';
import { terrainPalette } from './maps.js';

// -----------------------------------------------------------------------------
// Terrain: procedural heightfield shared by the renderer and the physics world.
// -----------------------------------------------------------------------------

export const WORLD_SIZE = 2400;
export const WORLD_HALF = WORLD_SIZE / 2;
export const TERRAIN_SEGMENTS = 480;

/** Pure, uncarved landscape height (metres). */
export function baseHeight(x, z) {
  const n1 = fbm(x * 0.00205 + 13.7, z * 0.00205 - 4.2, 1101, 5, 2.03, 0.5);
  const n2 = fbm(x * 0.0074 - 1.3, z * 0.0074 + 8.1, 2203, 3, 2.1, 0.5);
  const r1 = ridged(x * 0.0042 + 5.5, z * 0.0042 + 2.2, 3301, 3, 2.0, 0.55);

  let h = (n1 - 0.5) * 88 + (n2 - 0.5) * 12 + (r1 - 0.34) * 25;

  // A shallow bowl keeps the centre of the map readable and open.
  const r = Math.hypot(x, z);
  h -= smoothstep(220, 60, r) * 3.5;

  // Rim mountains hide the edge of the world and act as a natural boundary.
  const edge = smoothstep(900, 1200, r);
  const mount = ridged(x * 0.0028 + 7.7, z * 0.0028 - 3.3, 4409, 5, 2.05, 0.5);
  h += edge * edge * (150 + mount * 300);

  return h - 4;
}

function terrainColor(profile, x, z, h, slope, roadDist, out) {
  const pal = terrainPalette(profile);
  const g = valueNoise(x * 0.018 + 3.1, z * 0.018 - 7.7, 77);
  const g2 = fbm(x * 0.006, z * 0.006, 811, 3, 2.0, 0.5);
  const shade = lerp(0.86, 1.07, g2);

  let r = lerp(pal.grassDark[0], pal.grassLight[0], g) * shade;
  let gr = lerp(pal.grassDark[1], pal.grassLight[1], g) * shade;
  let b = lerp(pal.grassDark[2], pal.grassLight[2], g) * shade;

  // Rock on steep faces.
  const rockT = smoothstep(pal.rockSlope[0], pal.rockSlope[1], slope);
  const rockN = valueNoise(x * 0.05, z * 0.05, 99);
  const rr = lerp(pal.rock[0] * 0.84, pal.rock[0] * 1.18, rockN);
  const rg = lerp(pal.rock[1] * 0.84, pal.rock[1] * 1.18, rockN);
  const rb = lerp(pal.rock[2] * 0.84, pal.rock[2] * 1.18, rockN);
  r = lerp(r, rr, rockT);
  gr = lerp(gr, rg, rockT);
  b = lerp(b, rb, rockT);

  // Dirt shoulder near roads.
  const dirtT = smoothstep(22, 7, roadDist);
  r = lerp(r, pal.dirt[0], dirtT);
  gr = lerp(gr, pal.dirt[1], dirtT);
  b = lerp(b, pal.dirt[2], dirtT);

  // Snow / bare pale rock high on the rim mountains.
  if (pal.snow) {
    const snowT = smoothstep(pal.snow[0], pal.snow[1], h) * smoothstep(0.12, 0.42, slope + 0.2);
    r = lerp(r, pal.snowColor[0], snowT);
    gr = lerp(gr, pal.snowColor[1], snowT);
    b = lerp(b, pal.snowColor[2], snowT);
  }

  out[0] = r; out[1] = gr; out[2] = b;
}

export class Terrain {
  constructor(roads, profile = null) {
    this.roads = roads;
    this.profile = profile;
    this.baseHeightFn = profile?.heightFn || baseHeight;
    this.n = TERRAIN_SEGMENTS;
    this.size = WORLD_SIZE;
    this.half = WORLD_HALF;
    this.step = WORLD_SIZE / this.n;
    this.row = this.n + 1;
    const count = this.row * this.row;
    this.heights = new Float32Array(count);
    this.roadDist = new Float32Array(count);
    this.mesh = null;
    this.collider = null;
    this.body = null;
    this._buildHeights();
    this._buildMesh();
  }

  heightAt(x, z) {
    const fx = clamp((x + this.half) / this.step, 0, this.n - 0.0001);
    const fz = clamp((z + this.half) / this.step, 0, this.n - 0.0001);
    const col = Math.floor(fx);
    const row = Math.floor(fz);
    const tx = fx - col;
    const tz = fz - row;
    const i00 = col * this.row + row;
    const i10 = (col + 1) * this.row + row;
    const i01 = col * this.row + row + 1;
    const i11 = (col + 1) * this.row + row + 1;
    const h0 = lerp(this.heights[i00], this.heights[i10], tx);
    const h1 = lerp(this.heights[i01], this.heights[i11], tx);
    return lerp(h0, h1, tz);
  }

  slopeAt(x, z, radius = 2.5) {
    const hL = this.heightAt(x - radius, z);
    const hR = this.heightAt(x + radius, z);
    const hD = this.heightAt(x, z - radius);
    const hU = this.heightAt(x, z + radius);
    const nx = (hL - hR) / (2 * radius);
    const nz = (hD - hU) / (2 * radius);
    return Math.min(1, Math.hypot(nx, nz));
  }

  normalAt(x, z, radius = 2.5, out = new THREE.Vector3()) {
    const hL = this.heightAt(x - radius, z);
    const hR = this.heightAt(x + radius, z);
    const hD = this.heightAt(x, z - radius);
    const hU = this.heightAt(x, z + radius);
    return out.set(hL - hR, 2 * radius, hD - hU).normalize();
  }

  _buildHeights() {
    const { n, row, half, step } = this;
    // The road bed is carved below the visible tarmac so the heightfield can
    // never poke through the ribbon on bends. The inner radius must match the
    // gravel apron in roads.js: the apron lands exactly on this carved shelf,
    // which turns the old vertical kerb into a slope the car can climb.
    const inner = 9.0;
    const outer = 31;
    const carve = 0.42;
    const heights = this.heights;
    const dists = this.roadDist;

    for (let col = 0; col <= n; col++) {
      const x = -half + col * step;
      const base = col * row;
      for (let r = 0; r <= n; r++) {
        const z = -half + r * step;
        const b = this.baseHeightFn(x, z);
        const near = this.roads.nearest(x, z);
        let h = b;
        if (near) {
          const t = smoothstep(outer, inner, near.d);
          h = lerp(b, near.e - carve, t);
          dists[base + r] = near.d;
        } else {
          dists[base + r] = 999;
        }
        heights[base + r] = h;
      }
    }
  }

  _buildMesh() {
    const { n, row, half, step } = this;
    const count = row * row;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const heights = this.heights;
    const dists = this.roadDist;
    const col3 = [0, 0, 0];

    const getH = (c, r) => heights[clamp(c, 0, n) * row + clamp(r, 0, n)];

    for (let col = 0; col <= n; col++) {
      const x = -half + col * step;
      for (let r = 0; r <= n; r++) {
        const z = -half + r * step;
        const i = col * row + r;
        const h = heights[i];
        positions[i * 3] = x;
        positions[i * 3 + 1] = h;
        positions[i * 3 + 2] = z;

        const hx = (getH(col + 1, r) - getH(col - 1, r)) / (2 * step);
        const hz = (getH(col, r + 1) - getH(col, r - 1)) / (2 * step);
        const ny = 1 / Math.sqrt(1 + hx * hx + hz * hz);
        const slope = 1 - ny;

        terrainColor(this.profile, x, z, h, slope, dists[i], col3);
        colors[i * 3] = col3[0];
        colors[i * 3 + 1] = col3[1];
        colors[i * 3 + 2] = col3[2];

        uvs[i * 2] = (x + half) / this.size;
        uvs[i * 2 + 1] = (z + half) / this.size;
      }
    }

    // Two triangles per cell.
    const cells = n * n;
    const indices = new Uint32Array(cells * 6);
    let k = 0;
    for (let col = 0; col < n; col++) {
      for (let r = 0; r < n; r++) {
        const a = col * row + r;
        const b = (col + 1) * row + r;
        const c = col * row + r + 1;
        const d = (col + 1) * row + r + 1;
        indices[k++] = a; indices[k++] = c; indices[k++] = b;
        indices[k++] = b; indices[k++] = c; indices[k++] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const detail = createTerrainDetailTextures();
    this.detail = detail;

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: detail.map,
      normalMap: detail.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.96,
      metalness: 0.0,
      dithering: true,
      envMapIntensity: 0.08,
    });
    mat.name = 'terrain';

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.name = 'terrain';
    this.mesh = mesh;
    return mesh;
  }

  createCollider(world) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const desc = RAPIER.ColliderDesc
      .heightfield(this.n, this.n, this.heights, { x: WORLD_SIZE, y: 1, z: WORLD_SIZE })
      .setFriction(this.profile?.road?.dirt ? 0.86 : 0.92)
      .setRestitution(0.02);
    this.collider = world.createCollider(desc, body);
    this.body = body;
    return this.collider;
  }

  dispose() {
    this.mesh?.parent?.remove(this.mesh);
    this.mesh?.geometry?.dispose();
    this.mesh?.material?.dispose?.();
    if (this.detail) {
      for (const key of ['map', 'normalMap']) this.detail[key]?.dispose?.();
    }
    this.mesh = null;
    this.collider = null;
    this.body = null;
  }
}
