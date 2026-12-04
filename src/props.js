import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, clamp, smoothstep } from './util.js';
import { createGrassTexture } from './textures.js';
import { ROAD_HALF } from './roads.js';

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

    const wallMat = new THREE.MeshStandardMaterial({ color: wallColors[i % wallColors.length], roughness: 0.88 });
    const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    walls.position.y = h / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    house.add(walls);

    const roofMat = new THREE.MeshStandardMaterial({ color: roofColors[i % roofColors.length], roughness: 0.8 });
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.2, 4), roofMat);
    roof.position.y = h + 1.1;
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1, 1, d / w);
    roof.castShadow = true;
    roof.receiveShadow = true;
    house.add(roof);

    const windowMat = new THREE.MeshBasicMaterial({ color: 0x2a2a2a });
    windowMaterials.push(windowMat);
    for (const sx of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.1), windowMat);
      win.position.set(sx * w * 0.24, h * 0.58, d / 2 + 0.015);
      house.add(win);
    }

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
  const wallMat = new THREE.MeshStandardMaterial({ roughness: 0.84, metalness: 0.14 });
  const walls = new THREE.InstancedMesh(boxGeo, wallMat, list.length);
  walls.name = 'city-buildings';
  walls.castShadow = true;
  walls.receiveShadow = true;
  walls.instanceMatrix.setUsage(THREE.StaticDrawUsage);

  const winGeo = new THREE.BoxGeometry(1, 1, 1);
  const winMat = new THREE.MeshBasicMaterial({ color: 0x151820, toneMapped: false });
  windowMaterials.push(winMat);
  const windows = new THREE.InstancedMesh(winGeo, winMat, list.length * 6);
  windows.name = 'city-windows';
  windows.castShadow = false;
  windows.receiveShadow = false;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const wallTones = [0x9aa0a4, 0xb0a79a, 0x7c868d, 0xa89c8d, 0x6f7a82, 0xc0b6a8];
  let wi = 0;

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

    // Three horizontal window bands on the two long faces.
    const rows = 3;
    for (let face = 0; face < 2; face++) {
      const zOff = (face === 0 ? 1 : -1) * (b.d / 2 + 0.04);
      for (let row = 0; row < rows; row++) {
        const yy = b.y + b.h * (0.26 + row * 0.22);
        dummy.position.set(b.x, yy, b.z + zOff);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w * 0.74, 0.62, 0.06);
        dummy.updateMatrix();
        windows.setMatrixAt(wi++, dummy.matrix);
      }
    }

    world.createCollider(
      RAPIER.ColliderDesc.cuboid(b.w / 2, b.h / 2, b.d / 2)
        .setTranslation(b.x, b.y + b.h / 2, b.z)
        .setFriction(0.72),
      staticBody
    );
    buildingSpots.push({ x: b.x, z: b.z, r: Math.max(b.w, b.d) * 0.72 });
  }
  windows.count = wi;
  walls.instanceMatrix.needsUpdate = true;
  if (walls.instanceColor) walls.instanceColor.needsUpdate = true;
  windows.instanceMatrix.needsUpdate = true;
  group.add(walls);
  group.add(windows);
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
    color: 0x827d72,
    roughness: 0.95,
    metalness: 0.02,
    flatShading: true,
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
        const x = s.x + nx * (ROAD_HALF + 0.75);
        const z = s.z + nz * (ROAD_HALF + 0.75);
        const y = s.e;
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
      group.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          if (o.material?.dispose) o.material.dispose();
        }
      });
      try { world.removeRigidBody(staticBody); } catch (_) { /* already gone */ }
    },
  };
}
