import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, clamp, smoothstep } from './util.js';
import {
  createGrassTexture, createStuccoTexture, createRoofTexture, createRockTexture,
} from './textures.js';
import { ROAD_HALF, SHOULDER_INNER, SHOULDER_OUTER, SHOULDER_DROP } from './roads.js';

// -----------------------------------------------------------------------------
// Static scenery: instanced trees, rocks, guard rails, posts and a hamlet.
// -----------------------------------------------------------------------------

function colorize(geo, r, g, b) {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  const count = ni.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  ni.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return ni;
}

/** Per-vertex colour variation so low-poly foliage and stone stop looking flat. */
function weatherGeometry(geo, amount = 0.18, hue = 0.06) {
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  if (!pos || !col) return geo;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const n = h - Math.floor(h);
    const f = 1 - amount + n * amount * 2;
    const warm = 1 + (n - 0.5) * hue;
    col.setXYZ(i, col.getX(i) * f * warm, col.getY(i) * f, col.getZ(i) * f / warm);
  }
  col.needsUpdate = true;
  return geo;
}

function treeGeometry(kind) {
  const parts = [];
  const trunkColor = [0.24, 0.17, 0.11];
  if (kind === 0) {
    const trunk = new THREE.CylinderGeometry(0.16, 0.30, 3.0, 6);
    trunk.translate(0, 1.5, 0);
    parts.push(colorize(trunk, ...trunkColor));
    const layers = [
      [1.9, 2.6, 2.7, 0.13, 0.24, 0.12],
      [1.5, 2.2, 4.0, 0.15, 0.28, 0.14],
      [1.0, 1.8, 5.15, 0.17, 0.31, 0.15],
    ];
    for (const [rad, h, y, r, g, b] of layers) {
      const c = new THREE.ConeGeometry(rad, h, 7);
      c.translate(0, y, 0);
      parts.push(colorize(c, r, g, b));
    }
  } else if (kind === 1) {
    const trunk = new THREE.CylinderGeometry(0.18, 0.34, 2.8, 6);
    trunk.translate(0, 1.4, 0);
    parts.push(colorize(trunk, ...trunkColor));
    const blobs = [
      [1.9, 0, 3.6, 0],
      [1.5, -0.8, 3.2, 0.7],
      [1.5, 0.9, 3.3, -0.6],
      [1.2, 0.1, 4.6, 0.2],
    ];
    for (const [rad, dx, y, dz] of blobs) {
      const s = new THREE.IcosahedronGeometry(rad, 1);
      s.scale(1.0, 0.86, 1.0);
      s.translate(dx, y, dz);
      const shade = 0.19 + Math.random() * 0.05;
      parts.push(colorize(s, shade, shade + 0.15, shade * 0.7));
    }
  } else {
    const trunk = new THREE.CylinderGeometry(0.13, 0.26, 3.6, 5);
    trunk.translate(0, 1.8, 0);
    parts.push(colorize(trunk, ...trunkColor));
    const layers = [
      [1.65, 2.4, 3.3, 0.11, 0.21, 0.11],
      [1.35, 2.1, 4.35, 0.13, 0.25, 0.12],
      [1.0, 1.8, 5.35, 0.15, 0.28, 0.14],
      [0.62, 1.3, 6.2, 0.17, 0.30, 0.15],
    ];
    for (const [rad, h, y, r, g, b] of layers) {
      const c = new THREE.ConeGeometry(rad, h, 6);
      c.translate(0, y, 0);
      parts.push(colorize(c, r, g, b));
    }
  }
  const merged = mergeGeometries(parts, false);
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  weatherGeometry(merged, 0.17, 0.10);
  return merged;
}

function rockGeometry(seed) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const rng = mulberry32(seed);
  const pos = geo.attributes.position;
  const offsets = new Map();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = x.toFixed(3) + '|' + y.toFixed(3) + '|' + z.toFixed(3);
    let s = offsets.get(key);
    if (s === undefined) {
      s = 0.72 + rng() * 0.5;
      offsets.set(key, s);
    }
    pos.setXYZ(i, x * s, y * s * 0.82, z * s);
  }
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const n = 0.78 + rng() * 0.34;
    colors[i * 3] = n;
    colors[i * 3 + 1] = n * 0.99;
    colors[i * 3 + 2] = n * 0.95;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function findFlatSpot(terrain, roads, rng, { minRoad = 18, maxRoad = 55, radius = 980, maxSlope = 0.33, tries = 240 } = {}) {
  for (let i = 0; i < tries; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * radius;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (terrain.slopeAt(x, z, 4) > maxSlope) continue;
    const near = roads.nearest(x, z);
    const d = near ? near.d : 999;
    if (d < minRoad || d > maxRoad) continue;
    return { x, z, y: terrain.heightAt(x, z) };
  }
  return null;
}

function buildHamlet({ group, world, roads, terrain, staticBody, windowMaterials, buildingSpots }) {
  const spur = roads.roadAt(1) || roads.roads[1];
  if (!spur) return;
  const end = spur.samples[spur.samples.length - 1];
  const yaw = Math.atan2(end.tz, end.tx);
  const nx = -end.tz;
  const nz = end.tx;
  const wallColors = [0xc7bfae, 0xb9a98e, 0xa9b0b2, 0xcbb598, 0x9d9382];
  const roofColors = [0x5b3f31, 0x3f4147, 0x6b3b2d, 0x474f45, 0x4a3a31];
  const stucco = createStuccoTexture();
  const roofTex = createRoofTexture();
  const wallMats = wallColors.map((color) => new THREE.MeshStandardMaterial({
    color, map: stucco, roughness: 0.9, metalness: 0.0, envMapIntensity: 0.10,
  }));
  const roofMats = roofColors.map((color) => new THREE.MeshStandardMaterial({
    color, map: roofTex, roughness: 0.82, metalness: 0.0,
  }));
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xe4ddca, roughness: 0.72 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x4b3423, roughness: 0.7 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6b655b, roughness: 0.95 });
  const houseCount = 7;
  for (let i = 0; i < houseCount; i++) {
    const along = -18 - i * 21;
    const side = i % 2 === 0 ? 1 : -1;
    const off = 17 + (i % 3) * 6;
    const x = end.x + end.tx * along + nx * off * side;
    const z = end.z + end.tz * along + nz * off * side;
    const gy = terrain.heightAt(x, z);
    if (terrain.slopeAt(x, z, 5) > 0.3) continue;

    const w = 6.4 + (i % 3) * 1.4;
    const d = 7.6 + (i % 2) * 1.8;
    const h = 3.2 + (i % 2) * 0.5;
    const house = new THREE.Group();
    house.position.set(x, gy, z);
    house.rotation.y = yaw + (side > 0 ? 0 : Math.PI) + (i % 2 ? Math.PI : 0);
    group.add(house);

    const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMats[i % wallMats.length]);
    walls.position.y = h / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    house.add(walls);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.5, d + 0.22), stoneMat);
    plinth.position.y = 0.24;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    house.add(plinth);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.2, 4), roofMats[i % roofMats.length]);
    roof.position.y = h + 1.1;
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1, 1, d / w);
    roof.castShadow = true;
    roof.receiveShadow = true;
    house.add(roof);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.5, 0.62), stoneMat);
    chimney.position.set(w * 0.28, h + 1.55, -d * 0.18);
    chimney.castShadow = true;
    house.add(chimney);

    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 2.05), doorMat);
    door.position.set(w * 0.06, 1.12, d / 2 + 0.02);
    house.add(door);

    const windowMat = new THREE.MeshBasicMaterial({ color: 0x2a2a2a });
    windowMaterials.push(windowMat);

    const addWindow = (px, py, pz, ry = 0) => {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.48, 1.3, 0.10), trimMat);
      frame.position.set(px, py, pz);
      frame.rotation.y = ry;
      house.add(frame);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 1.06), windowMat);
      pane.position.set(px, py, pz + (Math.abs(ry) < 0.1 ? 0.06 : 0));
      pane.rotation.y = ry;
      if (Math.abs(ry) > 0.1) {
        pane.position.x += Math.sign(px) * 0.06;
      }
      house.add(pane);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.10, 0.22), trimMat);
      sill.position.set(px, py - 0.68, pz + (Math.abs(ry) < 0.1 ? 0.06 : 0));
      sill.rotation.y = ry;
      house.add(sill);
    };

    addWindow(-w * 0.24, h * 0.6, d / 2 + 0.015);
    addWindow(w * 0.26, h * 0.6, d / 2 + 0.015);
    addWindow(-w / 2 - 0.015, h * 0.6, d * 0.18, -Math.PI / 2);
    addWindow(w / 2 + 0.015, h * 0.6, -d * 0.16, Math.PI / 2);

    const q = { x: 0, y: Math.sin(house.rotation.y / 2), z: 0, w: Math.cos(house.rotation.y / 2) };
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
        .setTranslation(x, gy + h / 2, z)
        .setRotation(q)
        .setFriction(0.7),
      staticBody
    );
    buildingSpots.push({ x, z, r: Math.max(w, d) * 0.75 });
  }
}

function buildCityBlocks({ group, world, roads, terrain, spawn, staticBody, windowMaterials, buildingSpots }) {
  const rng = mulberry32(5150);
  const span = 650;
  const cell = 76;
  const list = [];
  for (let gx = -span + cell * 0.5; gx <= span; gx += cell) {
    for (let gz = -span + cell * 0.5; gz <= span; gz += cell) {
      if (rng() < 0.22) continue;
      const x = gx + (rng() - 0.5) * 24;
      const z = gz + (rng() - 0.5) * 24;
      const r = Math.hypot(x, z);
      if (r > 900) continue;
      const near = roads.nearest(x, z);
      if (near && near.d < 26) continue;
      if (Math.hypot(x - spawn.x, z - spawn.z) < 34) continue;
      if (terrain.slopeAt(x, z, 5) > 0.26) continue;
      const w = 15 + rng() * 24;
      const d = 15 + rng() * 24;
      const h = 7 + rng() * rng() * 42;
      let ok = true;
      for (const b of list) {
        if (Math.abs(b.x - x) < (b.w + w) / 2 + 3 && Math.abs(b.z - z) < (b.d + d) / 2 + 3) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      list.push({ x, y: terrain.heightAt(x, z), z, w, d, h });
    }
  }
  if (!list.length) return;

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  const stucco = createStuccoTexture();
  const wallMat = new THREE.MeshStandardMaterial({
    map: stucco, roughness: 0.84, metalness: 0.14, envMapIntensity: 0.35,
  });
  const walls = new THREE.InstancedMesh(boxGeo, wallMat, list.length);
  walls.name = 'city-buildings';
  walls.castShadow = true;
  walls.receiveShadow = true;
  walls.instanceMatrix.setUsage(THREE.StaticDrawUsage);

  const plinthGeo = new THREE.BoxGeometry(1, 1, 1);
  plinthGeo.translate(0, 0.5, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x5c5e60, roughness: 0.9, metalness: 0.08 });
  const plinths = new THREE.InstancedMesh(plinthGeo, stoneMat, list.length);
  plinths.name = 'city-plinths';
  plinths.castShadow = true;
  plinths.receiveShadow = true;

  const capGeo = new THREE.BoxGeometry(1, 1, 1);
  const capMat = new THREE.MeshStandardMaterial({ color: 0x6a6e70, roughness: 0.82, metalness: 0.12 });
  const caps = new THREE.InstancedMesh(capGeo, capMat, list.length);
  caps.name = 'city-parapets';
  caps.castShadow = true;
  caps.receiveShadow = true;

  const winGeo = new THREE.BoxGeometry(1, 1, 1);
  const winMat = new THREE.MeshBasicMaterial({ color: 0x151820, toneMapped: false });
  windowMaterials.push(winMat);

  const wallTones = [0x9aa0a4, 0xb0a79a, 0x7c868d, 0xa89c8d, 0x6f7a82, 0xc0b6a8];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const windowSpots = [];
  const roofSpots = [];

  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    walls.setMatrixAt(i, dummy.matrix);
    col.setHex(wallTones[i % wallTones.length]);
    col.offsetHSL((rng() - 0.5) * 0.03, 0, (rng() - 0.5) * 0.12);
    walls.setColorAt(i, col);

    dummy.position.set(b.x, b.y - 0.02, b.z);
    dummy.scale.set(b.w + 0.34, 1.0, b.d + 0.34);
    dummy.updateMatrix();
    plinths.setMatrixAt(i, dummy.matrix);

    dummy.position.set(b.x, b.y + b.h - 0.18, b.z);
    dummy.scale.set(b.w + 0.42, 0.42, b.d + 0.42);
    dummy.updateMatrix();
    caps.setMatrixAt(i, dummy.matrix);

    // Real window grids on all four faces instead of one flat strip per floor.
    const rows = clamp(Math.floor((b.h - 2.6) / 3.25), 2, 12);
    const colsX = clamp(Math.round(b.w / 3.9), 2, 7);
    const colsZ = clamp(Math.round(b.d / 3.9), 2, 7);
    const y0 = 2.0;
    const y1 = b.h - 1.35;
    for (let r = 0; r < rows; r++) {
      const ty = rows === 1 ? 0.5 : r / (rows - 1);
      const y = b.y + y0 + (y1 - y0) * ty;
      for (const face of [-1, 1]) {
        const z = b.z + face * (b.d / 2 + 0.03);
        for (let c = 0; c < colsX; c++) {
          const tx = (c + 0.5) / colsX;
          const x = b.x - b.w / 2 + 1.1 + (b.w - 2.2) * tx;
          windowSpots.push({ x, y, z, sx: Math.min(2.1, (b.w - 2.2) / colsX * 0.56), sy: 1.42, sz: 0.06 });
        }
        const x = b.x + face * (b.w / 2 + 0.03);
        for (let c = 0; c < colsZ; c++) {
          const tz = (c + 0.5) / colsZ;
          const zz = b.z - b.d / 2 + 1.1 + (b.d - 2.2) * tz;
          windowSpots.push({ x, y, z: zz, sx: 0.06, sy: 1.42, sz: Math.min(2.1, (b.d - 2.2) / colsZ * 0.56) });
        }
      }
    }

    const roofs = b.h > 10 ? 1 + (rng() < 0.5 ? 1 : 0) : (rng() < 0.5 ? 1 : 0);
    for (let k = 0; k < roofs; k++) {
      const rw = 1.6 + rng() * Math.min(5, b.w * 0.28);
      const rd = 1.6 + rng() * Math.min(5, b.d * 0.28);
      const rh = 1.2 + rng() * Math.min(2.6, b.h * 0.12);
      roofSpots.push({
        x: b.x + (rng() - 0.5) * (b.w - rw - 2),
        y: b.y + b.h,
        z: b.z + (rng() - 0.5) * (b.d - rd - 2),
        w: rw, h: rh, d: rd,
      });
    }

    world.createCollider(
      RAPIER.ColliderDesc.cuboid(b.w / 2, b.h / 2, b.d / 2)
        .setTranslation(b.x, b.y + b.h / 2, b.z)
        .setFriction(0.72),
      staticBody
    );
    buildingSpots.push({ x: b.x, z: b.z, r: Math.max(b.w, b.d) * 0.72 });
  }

  const windows = new THREE.InstancedMesh(winGeo, winMat, windowSpots.length);
  windows.name = 'city-windows';
  windows.castShadow = false;
  windows.receiveShadow = false;
  for (let i = 0; i < windowSpots.length; i++) {
    const s = windowSpots[i];
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    windows.setMatrixAt(i, dummy.matrix);
    const v = 0.35 + rng() * 0.65;
    col.setRGB(v, v * 0.94, v * 0.82);
    windows.setColorAt(i, col);
  }

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x70716f, roughness: 0.9, metalness: 0.12 });
  const roofUnits = new THREE.InstancedMesh(capGeo, roofMat, roofSpots.length);
  roofUnits.name = 'city-roof-units';
  roofUnits.castShadow = true;
  roofUnits.receiveShadow = true;
  for (let i = 0; i < roofSpots.length; i++) {
    const r = roofSpots[i];
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(r.w, r.h, r.d);
    dummy.updateMatrix();
    roofUnits.setMatrixAt(i, dummy.matrix);
  }

  walls.instanceMatrix.needsUpdate = true;
  if (walls.instanceColor) walls.instanceColor.needsUpdate = true;
  plinths.instanceMatrix.needsUpdate = true;
  caps.instanceMatrix.needsUpdate = true;
  windows.instanceMatrix.needsUpdate = true;
  if (windows.instanceColor) windows.instanceColor.needsUpdate = true;
  roofUnits.instanceMatrix.needsUpdate = true;
  group.add(walls, plinths, caps, windows, roofUnits);
}

export function buildProps({ scene, world, roads, terrain, spawn, profile = null }) {
  const cfg = profile?.props || {};
  const rng = mulberry32(profile?.seed ? profile.seed + 17 : 90214117);
  const staticBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const group = new THREE.Group();
  group.name = 'props';
  scene.add(group);

  const colliderCount = { trees: 0, rocks: 0, rails: 0, buildings: 0 };
  const buildingSpots = [];

  // -------------------------------------------------------------------------
  // Trees
  // -------------------------------------------------------------------------
  const treeMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0,
    flatShading: true,
    envMapIntensity: 0.12,
  });
  const treeGeos = [treeGeometry(0), treeGeometry(1), treeGeometry(2)];
  const TREE_TOTAL = cfg.trees ?? 1900;
  const weights = cfg.treeWeights || [0.44, 0.28];
  const perKind = [Math.floor(TREE_TOTAL * weights[0]), Math.floor(TREE_TOTAL * weights[1]), 0];
  perKind[2] = Math.max(0, TREE_TOTAL - perKind[0] - perKind[1]);
  const tintMin = cfg.treeTint?.[0] ?? 0.78;
  const tintMax = cfg.treeTint?.[1] ?? 1.12;

  const placedTrees = [];
  let attempts = 0;
  for (let kind = 0; kind < 3; kind++) {
    const list = [];
    let guard = 0;
    while (list.length < perKind[kind] && guard < perKind[kind] * 30) {
      guard++;
      attempts++;
      const x = (rng() * 2 - 1) * 1040;
      const z = (rng() * 2 - 1) * 1040;
      const r = Math.hypot(x, z);
      if (r > 1060) continue;
      const near = roads.nearest(x, z);
      if (near && near.d < 12.5) continue;
      if (Math.hypot(x - spawn.x, z - spawn.z) < 26) continue;
      const y = terrain.heightAt(x, z);
      if (y > 120) continue;
      if (terrain.slopeAt(x, z, 3.2) > 0.58) continue;
      let tooClose = false;
      for (const t of placedTrees) {
        if ((t.x - x) ** 2 + (t.z - z) ** 2 < 6.5 * 6.5) { tooClose = true; break; }
      }
      if (tooClose) continue;
      const s = 0.75 + rng() * 0.75;
      list.push({ x, y, z, s, rot: rng() * Math.PI * 2, tint: tintMin + (tintMax - tintMin) * rng() });
      placedTrees.push({ x, z });
    }

    const mesh = new THREE.InstancedMesh(treeGeos[kind], treeMat, list.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'trees-' + kind;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      dummy.position.set(t.x, t.y - 0.1, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      col.setRGB(t.tint, t.tint, t.tint);
      mesh.setColorAt(i, col);

      const trunkR = 0.30 * t.s;
      world.createCollider(
        RAPIER.ColliderDesc.cylinder(1.6 * t.s, trunkR)
          .setTranslation(t.x, t.y + 1.5 * t.s, t.z)
          .setFriction(0.8),
        staticBody
      );
      colliderCount.trees++;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }

  // -------------------------------------------------------------------------
  // Rocks
  // -------------------------------------------------------------------------
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xb2ab9e,
    map: createRockTexture(),
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.02,
    flatShading: true,
    envMapIntensity: 0.10,
  });
  const rockGeos = [rockGeometry(11), rockGeometry(29), rockGeometry(53)];
  const ROCK_TOTAL = cfg.rocks ?? 240;
  for (let kind = 0; kind < 3; kind++) {
    const count = Math.floor(ROCK_TOTAL / 3);
    const mesh = new THREE.InstancedMesh(rockGeos[kind], rockMat, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'rocks-' + kind;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 40) {
      guard++;
      const spot = findFlatSpot(terrain, roads, rng, { minRoad: 11, maxRoad: 120, radius: 1040, maxSlope: 0.75 });
      if (!spot) continue;
      if (Math.hypot(spot.x - spawn.x, spot.z - spawn.z) < 24) continue;
      const scale = 0.55 + rng() * 2.3;
      const rotY = rng() * Math.PI * 2;
      dummy.position.set(spot.x, spot.y + scale * 0.32, spot.z);
      dummy.rotation.set((rng() - 0.5) * 0.4, rotY, (rng() - 0.5) * 0.4);
      dummy.scale.set(scale, scale * (0.65 + rng() * 0.35), scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      const shade = 0.72 + rng() * 0.44;
      col.setRGB(shade, shade * 0.98, shade * 0.92);
      mesh.setColorAt(placed, col);

      world.createCollider(
        RAPIER.ColliderDesc.ball(scale * 0.72)
          .setTranslation(spot.x, spot.y + scale * 0.42, spot.z)
          .setFriction(0.9),
        staticBody
      );
      colliderCount.rocks++;
      placed++;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }

  // -------------------------------------------------------------------------
  // Roadside grass clumps (crossed cards, instanced)
  // -------------------------------------------------------------------------
  {
    const grassA = new THREE.PlaneGeometry(0.95, 1.0);
    grassA.translate(0, 0.5, 0);
    const grassB = grassA.clone();
    grassB.rotateY(Math.PI / 2);
    const grassGeo = mergeGeometries([grassA, grassB], false);
    const grassMat = new THREE.MeshStandardMaterial({
      map: createGrassTexture(),
      color: 0xffffff,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.95,
      metalness: 0,
      vertexColors: false,
    });
    const GRASS_TOTAL = cfg.grass ?? 9000;
    const grass = new THREE.InstancedMesh(grassGeo, grassMat, GRASS_TOTAL);
    grass.name = 'roadside-grass';
    grass.castShadow = false;
    grass.receiveShadow = false;
    grass.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let placed = 0;
    let guard = 0;
    while (placed < GRASS_TOTAL && guard < GRASS_TOTAL * 20) {
      guard++;
      const spot = findFlatSpot(terrain, roads, rng, {
        minRoad: 8, maxRoad: 78, radius: 1040, maxSlope: 0.48, tries: 30,
      });
      if (!spot) continue;
      if (Math.hypot(spot.x - spawn.x, spot.z - spawn.z) < 14) continue;
      const s = 0.45 + rng() * 0.85;
      dummy.position.set(spot.x, spot.y - 0.03, spot.z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.8 + rng() * 0.5), s);
      dummy.updateMatrix();
      grass.setMatrixAt(placed, dummy.matrix);
      const tint = 0.72 + rng() * 0.42;
      col.setRGB(tint * 0.92, tint, tint * 0.82);
      grass.setColorAt(placed, col);
      placed++;
    }
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    group.add(grass);
  }

  // -------------------------------------------------------------------------
  // Guard rails
  // -------------------------------------------------------------------------
  const railPieces = [];
  for (const section of roads.guardRails || []) {
    for (const p of section) railPieces.push(p);
  }
  if (railPieces.length) {
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x9aa3ab,
      metalness: 0.72,
      roughness: 0.45,
    });
    const railGeo = new THREE.BoxGeometry(1, 1, 1);
    const rails = new THREE.InstancedMesh(railGeo, railMat, railPieces.length);
    rails.castShadow = true;
    rails.receiveShadow = true;
    rails.name = 'guardrails';
    const postGeo = new THREE.BoxGeometry(1, 1, 1);
    const posts = new THREE.InstancedMesh(postGeo, railMat, railPieces.length * 2);
    posts.castShadow = true;
    posts.receiveShadow = true;

    const dummy = new THREE.Object3D();
    let pi = 0;
    for (let i = 0; i < railPieces.length; i++) {
      const p = railPieces[i];
      const mx = (p.ax + p.bx) / 2;
      const mz = (p.az + p.bz) / 2;
      // THREE (and Rapier) rotate local +X toward -Z for a positive Y angle,
      // so the world-space direction angle must be negated.
      const yaw = -Math.atan2(p.bz - p.az, p.bx - p.ax);
      const len = Math.max(0.4, p.len + 0.15);
      dummy.position.set(mx, p.e + 0.72, mz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(len, 0.30, 0.075);
      dummy.updateMatrix();
      rails.setMatrixAt(i, dummy.matrix);

      for (let k = 0; k < 2; k++) {
        const t = k === 0 ? 0.12 : 0.88;
        dummy.position.set(
          p.ax + (p.bx - p.ax) * t,
          p.e + 0.34,
          p.az + (p.bz - p.az) * t
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(0.09, 0.72, 0.09);
        dummy.updateMatrix();
        posts.setMatrixAt(pi++, dummy.matrix);
      }

      const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
      // Match the visible rail exactly. The old collider reached 27 cm below
      // the rail, so brushing the rail felt like hitting an invisible ledge.
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(len / 2, 0.15, 0.06)
          .setTranslation(mx, p.e + 0.72, mz)
          .setRotation(q)
          .setFriction(0.45),
        staticBody
      );
      colliderCount.rails++;
    }
    rails.instanceMatrix.needsUpdate = true;
    posts.instanceMatrix.needsUpdate = true;
    group.add(rails);
    group.add(posts);
  }

  // -------------------------------------------------------------------------
  // Roadside delineator posts (visual only)
  // -------------------------------------------------------------------------
  {
    const loop = roads.mainLoop;
    const step = 3; // every third ~7 m sample => ~21 m
    const count = Math.floor(loop.samples.length / step) * 2;
    const postGeo = new THREE.BoxGeometry(0.09, 0.82, 0.09);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.7 });
    const inst = new THREE.InstancedMesh(postGeo, postMat, count);
    inst.name = 'delineators';
    inst.castShadow = false;
    inst.receiveShadow = false;
    const capGeo = new THREE.BoxGeometry(0.07, 0.14, 0.075);
    const capMat = new THREE.MeshStandardMaterial({ color: 0x9c1f18, roughness: 0.5 });
    const caps = new THREE.InstancedMesh(capGeo, capMat, count);
    const dummy = new THREE.Object3D();
    let pi = 0;
    for (let i = 0; i < loop.samples.length; i += step) {
      const s = loop.samples[i];
      for (const sign of [-1, 1]) {
        if (pi >= count) break;
        const nx = -s.tz * sign;
        const nz = s.tx * sign;
        const lateral = ROAD_HALF + 0.75;
        const x = s.x + nx * lateral;
        const z = s.z + nz * lateral;
        // Sit on the gravel apron rather than hovering over it.
        const drop = SHOULDER_DROP * clamp(
          (lateral - SHOULDER_INNER) / (SHOULDER_OUTER - SHOULDER_INNER), 0, 1
        );
        const y = s.e - drop;
        const yaw = Math.atan2(s.tz, s.tx);
        dummy.position.set(x, y + 0.42, z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(pi, dummy.matrix);
        dummy.position.set(x, y + 0.64, z);
        dummy.updateMatrix();
        caps.setMatrixAt(pi, dummy.matrix);
        pi++;
      }
    }
    inst.count = pi;
    caps.count = pi;
    inst.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    group.add(inst);
    group.add(caps);
  }

  // -------------------------------------------------------------------------
  // Buildings: a city block grid, a small hamlet, or none.
  // -------------------------------------------------------------------------
  const windowMaterials = [];
  const buildMode = cfg.buildings || 'hamlet';
  if (buildMode === 'city') {
    buildCityBlocks({
      group, world, roads, terrain, spawn, staticBody,
      windowMaterials, buildingSpots,
    });
  } else if (buildMode === 'hamlet') {
    buildHamlet({
      group, world, roads, terrain, staticBody,
      windowMaterials, buildingSpots,
    });
  }
  colliderCount.buildings = buildingSpots.length;

  return {
    group,
    staticBody,
    colliderCount,
    buildingSpots,
    windowMaterials,
    setNight(night) {
      const c = new THREE.Color();
      for (const m of windowMaterials) {
        if (night) m.color.setRGB(1.0, 0.78, 0.42).multiplyScalar(0.9);
        else m.color.setRGB(0.11, 0.12, 0.14);
      }
    },
    dispose() {
      scene.remove(group);
      const textures = new Set();
      group.traverse((o) => {
        if (o.isMesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
              if (m[key]) textures.add(m[key]);
            }
          }
          o.geometry?.dispose?.();
          if (o.material?.dispose) o.material.dispose();
        }
      });
      for (const t of textures) t.dispose?.();
      try { world.removeRigidBody(staticBody); } catch (_) { /* already gone */ }
    },
  };
}
