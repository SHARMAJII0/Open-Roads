import * as THREE from 'three';
import * as RAPIER from '@dimforge/rapier3d-compat';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp, damp, smoothstep } from './util.js';
import { createGlowTexture, createShadowTexture } from './textures.js';

// -----------------------------------------------------------------------------
// Cars: asset preparation, paint/glass materials, player physics + deformation
// -----------------------------------------------------------------------------

export const CAR_SPECS = [
  {
    id: 'sedan', name: 'Sedan', file: 'car_sedan.glb',
    mass: 1480, engineForce: 5600, drive: 'RWD', driveLabel: 'RWD',
    topSpeed: 205, wheelRadius: 0.335, clearance: 0.20, brakeForce: 3200,
    power: 201, tagline: 'The all-rounder',
  },
  {
    id: 'sport', name: 'Sport', file: 'car_sport.glb',
    mass: 1360, engineForce: 6600, drive: 'RWD', driveLabel: 'RWD',
    topSpeed: 285, wheelRadius: 0.335, clearance: 0.17, brakeForce: 3800,
    power: 385, tagline: 'Track weapon',
  },
  {
    id: 'hatch', name: 'Hatch', file: 'car_hatch.glb',
    mass: 1210, engineForce: 5000, drive: 'FWD', driveLabel: 'FWD',
    topSpeed: 195, wheelRadius: 0.325, clearance: 0.18, brakeForce: 3000,
    power: 168, tagline: 'Light and nimble',
  },
  {
    id: 'suv', name: 'SUV', file: 'car_suv.glb',
    mass: 1920, engineForce: 6200, drive: 'AWD', driveLabel: 'AWD',
    topSpeed: 190, wheelRadius: 0.385, clearance: 0.27, brakeForce: 3600,
    power: 265, tagline: 'Anything, anywhere',
  },
  {
    id: 'van', name: 'Van', file: 'car_van.glb',
    mass: 2010, engineForce: 5000, drive: 'FWD', driveLabel: 'FWD',
    topSpeed: 165, wheelRadius: 0.365, clearance: 0.24, brakeForce: 3100,
    power: 158, tagline: 'Room for the crew',
  },
  {
    id: 'rally', name: 'Rally', file: 'car_rally.glb',
    mass: 1540, engineForce: 6000, drive: 'AWD', driveLabel: 'AWD',
    topSpeed: 225, wheelRadius: 0.355, clearance: 0.24, brakeForce: 3600,
    power: 310, tagline: 'Built for gravel',
  },
  {
    id: 'coupe', name: 'Coupe', file: 'car_coupe.glb',
    mass: 1420, engineForce: 6200, drive: 'RWD', driveLabel: 'RWD',
    topSpeed: 265, wheelRadius: 0.335, clearance: 0.18, brakeForce: 3600,
    power: 342, tagline: 'Grand tourer',
  },
];

export const specById = (id) => CAR_SPECS.find((s) => s.id === id) || CAR_SPECS[0];

function quatFromYaw(yaw) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function colorizeGeometry(geo, r, g, b) {
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * A compact, detailed wheel built in the same convention as the Rapier wheel:
 * the disc lies in XY and the axle is +Z. This replaces the very simple GLB
 * cylinder with a tyre, tread, rim, spokes and brake hardware.
 */
function createDetailedWheelGeometry() {
  const parts = [];

  const tire = new THREE.TorusGeometry(0.78, 0.22, 12, 32);
  parts.push(colorizeGeometry(tire, 0.035, 0.036, 0.040));

  // Tread blocks break up the silhouette and give the tyre a proper edge.
  const tread = new THREE.BoxGeometry(0.06, 0.20, 0.46);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const g = tread.clone();
    g.rotateZ(a);
    g.translate(Math.cos(a) * 0.97, Math.sin(a) * 0.97, 0);
    parts.push(colorizeGeometry(g, 0.048, 0.049, 0.052));
  }

  const rim = new THREE.CylinderGeometry(0.60, 0.60, 0.22, 28);
  rim.rotateX(Math.PI / 2);
  parts.push(colorizeGeometry(rim, 0.46, 0.48, 0.52));

  for (const z of [0.115, -0.115]) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.13, 0.50, 0.05);
      spoke.rotateZ(a);
      spoke.translate(Math.cos(a + Math.PI / 2) * 0.30, Math.sin(a + Math.PI / 2) * 0.30, z);
      parts.push(colorizeGeometry(spoke, 0.66, 0.68, 0.72));
    }
    const hub = new THREE.CylinderGeometry(0.18, 0.18, 0.07, 18);
    hub.rotateX(Math.PI / 2);
    hub.translate(0, 0, z + (z > 0 ? 0.02 : -0.02));
    parts.push(colorizeGeometry(hub, 0.24, 0.26, 0.29));
  }

  const disc = new THREE.CylinderGeometry(0.45, 0.45, 0.08, 24);
  disc.rotateX(Math.PI / 2);
  disc.translate(0, 0, -0.19);
  parts.push(colorizeGeometry(disc, 0.20, 0.21, 0.23));

  const caliper = new THREE.BoxGeometry(0.14, 0.34, 0.10);
  caliper.translate(0.43, 0, -0.19);
  parts.push(colorizeGeometry(caliper, 0.48, 0.11, 0.08));

  const geo = mergeGeometries(parts, false);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// -----------------------------------------------------------------------------
// Materials
// -----------------------------------------------------------------------------

function makePaintMaterial(color) {
  const c = new THREE.Color(color);
  const mat = new THREE.MeshPhysicalMaterial({
    color: c,
    metalness: 0.36,
    roughness: 0.30,
    clearcoat: 1.0,
    clearcoatRoughness: 0.045,
    envMapIntensity: 1.5,
    sheen: 0.25,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xffffff),
  });
  mat.customProgramCacheKey = () => 'openroads-car-paint-v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float aGlass;
      attribute float aTrim;
      varying vec3 vCarPos;
      varying float vGlass;
      varying float vTrim;
    ` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vCarPos = position;
      vGlass = aGlass;
      vTrim = aTrim;`
    );
    shader.fragmentShader = `varying vec3 vCarPos;
      varying float vGlass;
      varying float vTrim;
    ` + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float glassMask = clamp(vGlass, 0.0, 1.0);
      float trimMask = clamp(vTrim, 0.0, 1.0) * (1.0 - glassMask);
      // Tinted glazing with a faint blue-green cast.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.008, 0.014, 0.021), glassMask);
      // Matte black sills, bumpers, grilles and wheel-arch trim.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.020, 0.021, 0.023), trimMask);
      // Fine metallic flake in the paint only.
      float flake = fract(sin(dot(floor(vCarPos * 210.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      diffuseColor.rgb *= 0.972 + flake * 0.055 * (1.0 - glassMask);`
    ).replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.045, glassMask);
      roughnessFactor = mix(roughnessFactor, 0.78, trimMask);`
    ).replace(
      '#include <metalnessmap_fragment>',
      `#include <metalnessmap_fragment>
      metalnessFactor = mix(metalnessFactor, 0.30, glassMask);
      metalnessFactor = mix(metalnessFactor, 0.04, trimMask);`
    );
  };
  return mat;
}

/**
 * Build visible headlamp and tail-lamp lenses from the model bounds. The source
 * GLBs only contain an empty "glow" node, so previously the cars had no lamps
 * at all until the additive sprite faded in at night.
 */
function createLampCluster(model) {
  const group = new THREE.Group();
  group.name = 'car-lamps';
  const height = Math.max(0.2, model.max.y - model.min.y);
  const lampY = model.min.y + height * 0.36;
  const zOff = model.size.z * 0.30;
  const headGeo = new THREE.BoxGeometry(0.07, 0.11, Math.min(0.46, model.size.z * 0.24));
  const tailGeo = new THREE.BoxGeometry(0.06, 0.12, Math.min(0.52, model.size.z * 0.27));
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xd9e2e6, emissive: 0xfff0ca, emissiveIntensity: 0.20,
    roughness: 0.16, metalness: 0.25,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0x3a0906, emissive: 0xff1a0c, emissiveIntensity: 0.35,
    roughness: 0.22, metalness: 0.15,
  });
  for (const sign of [-1, 1]) {
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(model.max.x - 0.02, lampY, sign * zOff);
    head.castShadow = false;
    head.receiveShadow = false;
    group.add(head);

    const tail = new THREE.Mesh(tailGeo, tailMat);
    tail.position.set(model.min.x + 0.02, lampY, sign * zOff);
    tail.castShadow = false;
    tail.receiveShadow = false;
    group.add(tail);
  }
  return { group, headMat, tailMat, headGeo, tailGeo };
}

function makeWheelMaterial() {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.52,
    roughness: 0.62,
    envMapIntensity: 0.85,
  });
}

function accentMaterial(kind) {
  if (kind === 'headlight') {
    return new THREE.MeshBasicMaterial({ color: 0xfff2cf, toneMapped: false });
  }
  if (kind === 'brake') {
    return new THREE.MeshBasicMaterial({ color: 0x4a0b08, toneMapped: false });
  }
  if (kind === 'reverse') {
    return new THREE.MeshBasicMaterial({ color: 0xc9ced2, toneMapped: false });
  }
  if (kind === 'marker') {
    return new THREE.MeshBasicMaterial({ color: 0x7a5c25, toneMapped: false });
  }
  if (kind === 'plate') {
    return new THREE.MeshStandardMaterial({
      color: 0xd7d8cf, metalness: 0.05, roughness: 0.55,
      emissive: 0x111111, emissiveIntensity: 0.1,
    });
  }
  return new THREE.MeshStandardMaterial({ color: 0x1b1d20, metalness: 0.7, roughness: 0.35 });
}

function accentKind(name) {
  const n = name.toLowerCase();
  if (n.includes('plate')) return 'plate';
  if (n.includes('headlight')) return 'headlight';
  if (n.includes('brake') || n.includes('rear')) return 'brake';
  if (n.includes('reverse')) return 'reverse';
  if (n.includes('glow')) return 'marker';
  return 'trim';
}

// -----------------------------------------------------------------------------
// Asset library
// -----------------------------------------------------------------------------

export class CarAssets {
  constructor() {
    this.models = new Map();
    this.wheelGeometry = null;
    this.wheelRadiusModel = 1;
  }

  async load(onProgress) {
    const loader = new GLTFLoader();
    let done = 0;
    for (const spec of CAR_SPECS) {
      const gltf = await loader.loadAsync('assets/' + spec.file);
      this.models.set(spec.id, this._prepareModel(gltf));
      done++;
      if (onProgress) onProgress(done / (CAR_SPECS.length + 1));
    }
    // Use a detailed procedural wheel for better visuals; it matches the
    // Rapier wheel convention (disc in XY, axle on Z).
    const wheel = createDetailedWheelGeometry();
    wheel.computeBoundingBox();
    const bb = wheel.boundingBox;
    // Radius is the distance from center to tread in XY.
    const radius = Math.max(Math.abs(bb.max.x), Math.abs(bb.max.y), Math.abs(bb.min.x), Math.abs(bb.min.y));
    this.wheelRadiusModel = radius || 1;
    this.wheelWidthModel = bb.max.z - bb.min.z;
    this.wheelGeometry = wheel;
    if (onProgress) onProgress(1);
  }

  _prepareModel(gltf) {
    gltf.scene.updateMatrixWorld(true);
    const meshes = [];
    gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });

    let body = null;
    let bodyScore = -1;
    const accents = [];

    for (const mesh of meshes) {
      const name = mesh.name.toLowerCase();
      if (name.includes('shadow')) continue;
      const lodMatch = /-lod(\d+)$/.exec(name);
      if (lodMatch) {
        // Pick the most detailed LOD by vertex count (names are inconsistent).
        const count = mesh.geometry?.attributes?.position?.count || 0;
        if (count > bodyScore) {
          body = mesh;
          bodyScore = count;
        }
        continue;
      }
      if (name.endsWith('_main')) {
        body = mesh;
        bodyScore = 1e9;
        continue;
      }
      // Glow nodes are only point stubs in the source assets. Ignore them:
      // real lamp lenses and light sprites are generated from the body bounds.
      if (name.includes('glow')) continue;
      if (name.includes('plates') || name.includes('_map')) {
        accents.push({ mesh, kind: accentKind(name) });
      }
    }

    if (!body) body = meshes.find((m) => !m.name.toLowerCase().includes('shadow')) || meshes[0];

    // Center X/Z but keep the model's true vertical base for stable wheel alignment.
    const box = new THREE.Box3().setFromObject(body);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const min = box.min.clone();
    const max = box.max.clone();

    this._bakeSurfaceMasks(body, min, max);
    return { body, accents, center, size, min, max, lod: bodyScore, source: gltf.scene };
  }

  /**
   * The GLB bodies ship without materials, so the paint shader has to decide
   * which triangles are glass and which are black trim. Baking two smooth
   * masks from vertex height and surface normal gives proper side windows,
   * windscreens and bumpers instead of the old "everything above the doors is
   * black" look.
   */
  _bakeSurfaceMasks(mesh, min, max) {
    const geo = mesh.geometry;
    if (!geo || geo.userData.openroadsMasks) return;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const count = pos.count;
    const height = Math.max(0.001, max.y - min.y);
    const glass = new Float32Array(count);
    const trim = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      const ny = Math.abs(nor.getY(i));
      const t = clamp((y - min.y) / height, 0, 1);
      // 0 for a horizontal panel, 1 for a vertical panel.
      const side = 1 - clamp(ny, 0, 1);

      // Side glass and windscreens: upper half of the body and not facing up.
      let g = smoothstep(0.50, 0.64, t) * smoothstep(0.18, 0.62, side);
      // Never turn the roof or the top of the boot into glass.
      g *= 1 - smoothstep(0.86, 0.98, t) * smoothstep(0.55, 0.92, ny);
      glass[i] = clamp(g, 0, 1);

      // Bumpers, sills and wheel-arch surrounds.
      trim[i] = smoothstep(0.19, 0.055, t);
    }

    geo.setAttribute('aGlass', new THREE.BufferAttribute(glass, 1));
    geo.setAttribute('aTrim', new THREE.BufferAttribute(trim, 1));
    geo.userData.openroadsMasks = true;
  }
}

// -----------------------------------------------------------------------------
// Player vehicle
// -----------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);
const glowTex = { tex: null };
const shadowTex = { tex: null };

function getGlowTexture() {
  if (!glowTex.tex) glowTex.tex = createGlowTexture();
  return glowTex.tex;
}

function getShadowTexture() {
  if (!shadowTex.tex) shadowTex.tex = createShadowTexture();
  return shadowTex.tex;
}

function attachShadow(group, width, length) {
  const mat = new THREE.MeshBasicMaterial({
    map: getShadowTexture(),
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, length), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, -0.58, 0);
  mesh.renderOrder = 1;
  mesh.userData.carShadow = true;
  group.add(mesh);
  return mesh;
}

export class PlayerVehicle {
  constructor({ assets, scene, world, spec, paint, position, heading }) {
    this.assets = assets;
    this.scene = scene;
    this.world = world;
    this.spec = spec;
    this.paint = paint;
    this.damage = 0;
    this.engineDamage = 0;
    this.wheelDamage = 0;
    this.bodyDamage = 0;
    this.destroyed = false;
    this.needsNormalUpdate = false;
    this._normalTimer = 0;
    this.impacts = 0;
    this.tumbleTimer = 0;
    this._angularDamping = 2.1;
    this.restGroundY = position.y - 0.6;

    const model = assets.models.get(spec.id);
    this.model = model;

    this.root = new THREE.Group();
    this.root.name = 'player-car';
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);
    scene.add(this.root);

    // Soft grounding shadow, kept world-upright while the body rolls and pitches.
    this.groundShadow = attachShadow(scene, model.size.z * 2.25, model.size.x * 1.55);

    // ---- body ----
    this.bodyMesh = model.body.clone();
    this.bodyMesh.geometry = model.body.geometry.clone();
    this.bodyMesh.material = makePaintMaterial(paint);
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.bodyMesh.name = 'player-body';
    this.bodyGroup.add(this.bodyMesh);

    this.basePositions = new Float32Array(this.bodyMesh.geometry.attributes.position.array);
    this.deformOffsets = new Float32Array(this.basePositions.length);
    this.geomCenter = new THREE.Vector3(model.center.x, model.center.y, model.center.z);

    // ---- accents / lenses ----
    this.brakeLights = [];
    this.accentMeshes = [];
    for (const acc of model.accents) {
      const m = acc.mesh.clone();
      m.material = accentMaterial(acc.kind);
      m.castShadow = false;
      m.receiveShadow = false;
      m.frustumCulled = false;
      if (acc.kind === 'brake') this.brakeLights.push(m);
      this.bodyGroup.add(m);
      this.accentMeshes.push(m);
    }

    // Visible lamp lenses (the source GLBs only have empty glow nodes).
    this.lamps = createLampCluster(model);
    this.bodyGroup.add(this.lamps.group);

    // Body sits so its lowest point is `clearance` above the ground.
    const clearance = spec.clearance;
    this.bodyGroup.position.set(
      -model.center.x,
      -0.60 + clearance - model.min.y,
      -model.center.z
    );

    // ---- lamps ----
    const glow = getGlowTexture();
    this.headlightSprites = [];
    this.taillightSprites = [];
    const frontX = model.max.x + 0.02;
    const rearX = model.min.x - 0.02;
    const lampY = model.min.y + (model.max.y - model.min.y) * 0.42;
    const lampZ = model.size.z * 0.31;
    for (const sign of [-1, 1]) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: 0xfff0c8, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      sprite.scale.set(2.6, 2.6, 1);
      sprite.position.set(frontX, lampY, sign * lampZ);
      this.bodyGroup.add(sprite);
      this.headlightSprites.push(sprite);

      const tail = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: 0xff2a14, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      tail.scale.set(1.5, 1.5, 1);
      tail.position.set(rearX, lampY, sign * lampZ);
      this.bodyGroup.add(tail);
      this.taillightSprites.push(tail);
    }

    // ---- headlight spot lights ----
    this.headlightsOn = false;
    this.highBeam = false;
    this.spotlights = [];
    for (const sign of [-1, 1]) {
      const light = new THREE.SpotLight(0xfff1cf, 0, 120, 0.46, 0.6, 1.35);
      light.position.set(model.max.x - 0.2, lampY, sign * lampZ);
      const target = new THREE.Object3D();
      target.position.set(model.max.x + 42, -1.2, sign * lampZ);
      this.bodyGroup.add(light);
      this.bodyGroup.add(target);
      light.target = target;
      light.castShadow = false;
      this.spotlights.push(light);
    }

    // ---- wheels ----
    const halfWheelbase = Math.min(1.55, model.size.x * 0.29);
    const halfTrack = Math.min(0.86, model.size.z * 0.5 - 0.18);
    const r = spec.wheelRadius;
    this.wheelRadius = r;
    this.halfWheelbase = halfWheelbase;
    this.halfTrack = halfTrack;
    this.restLength = 0.19;
    this.connectionY = r - 0.60 + this.restLength;

    this.wheels = [];
    this.wheelMaterial = makeWheelMaterial();
    const wg = assets.wheelGeometry;
    const wheelScale = r / (assets.wheelRadiusModel || 1);

    const layout = [
      { x: halfWheelbase, z: -halfTrack, front: true },
      { x: halfWheelbase, z: halfTrack, front: true },
      { x: -halfWheelbase, z: -halfTrack, front: false },
      { x: -halfWheelbase, z: halfTrack, front: false },
    ];

    for (const w of layout) {
      const pivot = new THREE.Group();
      pivot.position.set(w.x, r - 0.60, w.z);
      const spin = new THREE.Group();
      pivot.add(spin);
      let mesh = null;
      if (wg) {
        mesh = new THREE.Mesh(wg, this.wheelMaterial);
        mesh.scale.setScalar(wheelScale);
        // The wheel GLB is a disc in XY with its cylinder/axle axis on Z.
        // The vehicle axle is also Z, so no extra rotation is needed.
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        spin.add(mesh);
      }
      this.root.add(pivot);
      this.wheels.push({ ...w, pivot, spin, mesh, index: this.wheels.length });
    }

    // ---- physics ----
    this._createPhysics(world, position, heading);

    this.steer = 0;
    this.throttleSmoothed = 0;
    this.gear = 1;
    this.rpm = 0.2;
    this.speed = 0;
    this.slip = 0;
    this.airTime = 0;
    this.upsideDownTime = 0;
    this.resetCount = 0;
    this.braking = false;
  }

  _createPhysics(world, position, heading) {
    const spec = this.spec;
    const halfLen = Math.max(1.7, this.model.size.x * 0.5 - 0.42);
    const halfHeight = 0.30;
    const halfWidth = Math.min(0.93, this.model.size.z * 0.5 - 0.06);
    this.halfLen = halfLen;
    this.halfWidth = halfWidth;

    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(quatFromYaw(-heading))
      .setLinearDamping(0.06)
      .setAngularDamping(2.1)
      .setCcdEnabled(true)
      .setCanSleep(false);
    this.body = world.createRigidBody(desc);

    const collider = RAPIER.ColliderDesc.cuboid(halfLen, halfHeight, halfWidth)
      .setTranslation(0, -0.10, 0)
      .setMass(spec.mass)
      .setFriction(0.68)
      .setRestitution(0.08)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(1800);
    this.collider = world.createCollider(collider, this.body);

    const veh = world.createVehicleController(this.body);
    veh.indexUpAxis = 1;
    veh.setIndexForwardAxis = 0;
    this.controller = veh;

    for (const w of this.wheels) {
      veh.addWheel(
        { x: w.x, y: this.connectionY, z: w.z },
        { x: 0, y: -1, z: 0 },
        { x: 0, y: 0, z: 1 },
        this.restLength,
        this.wheelRadius
      );
      const i = veh.numWheels() - 1;
      veh.setWheelSuspensionStiffness(i, 40);
      veh.setWheelMaxSuspensionTravel(i, 0.28);
      veh.setWheelSuspensionCompression(i, 0.62);
      veh.setWheelSuspensionRelaxation(i, 0.78);
      veh.setWheelMaxSuspensionForce(i, spec.mass * 22);
      veh.setWheelFrictionSlip(i, 3.0);
      veh.setWheelSideFrictionStiffness(i, 2.6);
    }
  }

  setPaint(color) {
    this.paint = color;
    this.bodyMesh.material.color.set(color);
  }

  reset(position, heading) {
    this.body.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.body.setRotation(quatFromYaw(-heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.speed = 0;
    this.slip = 0;
    this.upsideDownTime = 0;
    this.airTime = 0;
    this.tumbleTimer = 0;
    this._angularDamping = 2.1;
    this.body.setAngularDamping(2.1);
    this.resetCount++;
    this.restGroundY = position.y - 0.6;
    this.syncVisual(true);
  }

  setHeadlights(on) {
    this.headlightsOn = on;
    this._applyHeadlights();
  }

  setHighBeam(on) {
    if (this.highBeam === on) return;
    this.highBeam = on;
    this._applyHeadlights();
  }

  _applyHeadlights() {
    const lit = this.headlightsOn || this.highBeam;
    const intensity = this.highBeam ? 8.6 : 4.2;
    const distance = this.highBeam ? 175 : 120;
    for (const light of this.spotlights) {
      light.intensity = lit ? intensity : 0;
      light.distance = distance;
    }
    const opacity = lit ? (this.highBeam ? 1 : 0.95) : 0;
    for (const s of this.headlightSprites) s.material.opacity = opacity;
    if (this.lamps) {
      this.lamps.headMat.emissiveIntensity = lit ? (this.highBeam ? 2.4 : 1.4) : 0.18;
    }
  }

  powerFactor() {
    if (this.destroyed) return 0;
    return clamp(1 - this.damage / 165 - this.engineDamage / 140, 0.06, 1);
  }

  applyDamage(amount, worldPoint, otherPosition) {
    if (amount <= 0) return 0;
    const prev = this.damage;
    this.damage = clamp(this.damage + amount, 0, 100);
    this.bodyDamage = clamp(this.bodyDamage + amount * 0.82, 0, 100);
    if (Math.random() < amount / 22) this.engineDamage = clamp(this.engineDamage + amount * 0.5, 0, 100);
    if (Math.random() < amount / 30) this.wheelDamage = clamp(this.wheelDamage + amount * 0.4, 0, 100);
    if (this.damage >= 100) this.destroyed = true;

    // Deform bodywork around the impact.
    const strength = clamp(amount / 34, 0.015, 0.28);
    const p = this.bodyGroup.worldToLocal(worldPoint.clone());
    let dir = new THREE.Vector3(
      this.geomCenter.x - p.x,
      this.geomCenter.y - p.y,
      this.geomCenter.z - p.z
    );
    if (dir.lengthSq() < 1e-4) {
      dir = new THREE.Vector3(
        this.geomCenter.x - (otherPosition ? otherPosition.x : p.x),
        0,
        this.geomCenter.z - (otherPosition ? otherPosition.z : p.z)
      );
    }
    dir.normalize();

    const posAttr = this.bodyMesh.geometry.attributes.position;
    const arr = posAttr.array;
    const base = this.basePositions;
    const off = this.deformOffsets;
    const radius = 1.35;
    const radius2 = radius * radius;
    const seed = (this.impacts++ * 37) % 100;
    for (let i = 0; i < arr.length; i += 3) {
      const dx = base[i] - p.x;
      const dy = base[i + 1] - p.y;
      const dz = base[i + 2] - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > radius2) continue;
      const fall = 1 - Math.sqrt(d2) / radius;
      const k = fall * fall * strength * (0.75 + 0.25 * Math.sin(i * 0.37 + seed));
      off[i] += dir.x * k + Math.sin(i * 1.7 + seed) * k * 0.18;
      off[i + 1] += dir.y * k * 0.6 + Math.cos(i * 2.1 + seed) * k * 0.12;
      off[i + 2] += dir.z * k + Math.sin(i * 2.7 + seed) * k * 0.18;
      const ox = off[i];
      const oy = off[i + 1];
      const oz = off[i + 2];
      const ol = Math.hypot(ox, oy, oz);
      const maxOff = 0.42;
      if (ol > maxOff) {
        const s = maxOff / ol;
        off[i] *= s; off[i + 1] *= s; off[i + 2] *= s;
      }
      arr[i] = base[i] + off[i];
      arr[i + 1] = base[i + 1] + off[i + 1];
      arr[i + 2] = base[i + 2] + off[i + 2];
    }
    posAttr.needsUpdate = true;
    this.needsNormalUpdate = true;
    return this.damage - prev;
  }

  revive() {
    this.damage = 0;
    this.engineDamage = 0;
    this.wheelDamage = 0;
    this.bodyDamage = 0;
    this.destroyed = false;
    this.deformOffsets.fill(0);
    const arr = this.bodyMesh.geometry.attributes.position.array;
    arr.set(this.basePositions);
    this.bodyMesh.geometry.attributes.position.needsUpdate = true;
    this.bodyMesh.geometry.computeVertexNormals();
  }

  updateControls(dt, input) {
    const spec = this.spec;
    const veh = this.controller;
    // Normal driving stays planted. A real impact briefly loosens the chassis so
    // sideways hits can spin, roll or flip the car instead of sliding rigidly.
    if (this.tumbleTimer > 0) this.tumbleTimer = Math.max(0, this.tumbleTimer - dt);
    const damping = this.tumbleTimer > 0 ? 0.28 : this.airTime > 0.12 ? 1.3 : 2.1;
    if (damping !== this._angularDamping) {
      this.body.setAngularDamping(damping);
      this._angularDamping = damping;
    }
    const q = this.body.rotation();
    // forward vector from quaternion (local +X)
    const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const fz = 2 * (q.x * q.z - q.w * q.y);
    const vel = this.body.linvel();
    const vf = vel.x * fx + vel.z * fz;
    const speedAbs = Math.abs(vf);

    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const handbrake = Boolean(input.handbrake);

    // Steering: slower at speed, smoother response, slight self-centering.
    const maxSteer = lerp(0.62, 0.10, clamp(speedAbs / 55, 0, 1));
    const steerInput = clamp(input.steer, -1, 1);
    const targetSteer = steerInput * maxSteer;
    const steerRate = speedAbs > 8 ? 8 : 12;
    this.steer = damp(this.steer, targetSteer, steerRate, dt);
    if (Math.abs(steerInput) < 0.01) this.steer = damp(this.steer, 0, 6, dt);

    // Input steering is +1 for RIGHT. Rapier's positive wheel angle points the
    // wheel toward local -Z (left), so negate at the physics boundary.
    const wheelSteer = -this.steer;
    for (const w of this.wheels) {
      if (w.front) veh.setWheelSteering(w.index, wheelSteer);
    }

    let engine = 0;
    let braking = 0;
    let reversing = false;
    const topSpeed = spec.topSpeed / 3.6;

    if (throttle > 0.01) {
      if (vf < -0.6) {
        braking = Math.max(braking, throttle);
      } else {
        const fade = clamp(1 - (vf * vf) / (topSpeed * topSpeed), 0, 1);
        engine = spec.engineForce * throttle * (0.3 + 0.7 * fade);
      }
    }
    if (brake > 0.01) {
      if (vf > 0.6) {
        braking = Math.max(braking, brake);
      } else if (vf > -12) {
        engine = -spec.engineForce * 0.5 * brake;
        reversing = true;
      }
    }

    engine *= this.powerFactor();
    if (this.wheelDamage > 60) engine *= 0.72;

    for (const w of this.wheels) {
      veh.setWheelEngineForce(w.index, 0);
      veh.setWheelBrake(w.index, 0);
    }

    const driven = this.wheels.filter((w) => {
      if (spec.drive === 'AWD') return true;
      if (spec.drive === 'FWD') return w.front;
      return !w.front;
    });
    for (const w of driven) veh.setWheelEngineForce(w.index, engine);

    if (braking > 0.001) {
      for (const w of this.wheels) {
        veh.setWheelBrake(w.index, spec.brakeForce * braking);
      }
    }

    if (handbrake) {
      veh.setWheelBrake(2, spec.brakeForce * 2.2);
      veh.setWheelBrake(3, spec.brakeForce * 2.2);
      veh.setWheelFrictionSlip(2, 0.9);
      veh.setWheelFrictionSlip(3, 0.9);
    } else {
      veh.setWheelFrictionSlip(0, 3.0);
      veh.setWheelFrictionSlip(1, 3.0);
      veh.setWheelFrictionSlip(2, 3.0 - this.wheelDamage / 180);
      veh.setWheelFrictionSlip(3, 3.0 - this.wheelDamage / 180);
    }

    // While the chassis is tumbling after a hard hit, skip the wheel solver so
    // the suspension/tire forces cannot instantly pin it back flat. The body
    // collider still collides with the world, so it rolls and lands naturally.
    if (this.tumbleTimer <= 0) veh.updateVehicle(dt);

    // Aerodynamic drag + a touch of downforce.
    const vx = vel.x;
    const vz = vel.z;
    const sp = Math.hypot(vx, vz);
    if (sp > 2) {
      const drag = 0.42 * sp * sp;
      const k = (drag / sp) * dt;
      this.body.applyImpulse({ x: -vx * k, y: 0, z: -vz * k }, true);
      const down = 0.16 * sp * sp * dt;
      this.body.applyImpulse({ x: 0, y: -down, z: 0 }, true);
    }

    // Gearbox + RPM (purely for HUD and audio).
    const kmh = speedAbs * 3.6;
    const gears = [0, 22, 42, 66, 92, 122, 156, 300];
    let g = 1;
    for (let i = 1; i < gears.length; i++) {
      if (kmh >= gears[i - 1]) g = i;
    }
    this.gear = vf < -0.8 ? -1 : (speedAbs < 0.4 ? 0 : g);
    const lower = gears[Math.max(0, g - 1)];
    const upper = gears[Math.min(gears.length - 1, g)];
    const inGear = clamp((kmh - lower) / Math.max(1, upper - lower), 0, 1);
    const idle = 0.18 + throttle * 0.12;
    this.rpm = clamp(idle + inGear * 0.72 + (reversing ? 0.05 : 0), 0.12, 1);
    this.speed = vf;
    this.vf = vf;
    this.braking = braking > 0.1 || handbrake || (vf > 0.6 && brake > 0.05);
    this.reversing = reversing;

    // Lateral slip approximation for skid audio.
    const rx = -fz;
    const rz = fx;
    this.slip = Math.min(1, Math.abs(vel.x * rx + vel.z * rz) / 7);
  }

  syncVisual(force = false) {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.root.position.set(t.x, t.y, t.z);
    this.root.quaternion.set(r.x, r.y, r.z, r.w);

    if (this.groundShadow) {
      this.groundShadow.position.set(t.x, t.y - 0.585, t.z);
      this.groundShadow.rotation.set(-Math.PI / 2, 0, -this.heading);
      const lift = clamp((t.y - (this.restGroundY ?? 0)), -1, 3);
      this.groundShadow.material.opacity = clamp(0.38 - lift * 0.07, 0.08, 0.38);
    }

    const veh = this.controller;
    for (const w of this.wheels) {
      const len = veh.wheelSuspensionLength(w.index);
      const y = this.connectionY - (len == null ? this.restLength : len);
      w.pivot.position.y = y;
      w.pivot.rotation.y = w.front ? -this.steer : 0;
      const rot = veh.wheelRotation(w.index);
      if (rot != null) w.spin.rotation.z = -rot;
    }

    for (const s of this.taillightSprites) {
      s.material.opacity = this.braking ? 0.85 : 0.16;
    }
    if (this.lamps) {
      this.lamps.tailMat.emissiveIntensity = this.braking ? 2.3 : (this.headlightsOn || this.highBeam ? 0.7 : 0.28);
    }

    if (this.needsNormalUpdate) {
      this._normalTimer++;
      if (this._normalTimer > 3 || force) {
        this.bodyMesh.geometry.computeVertexNormals();
        this.bodyMesh.geometry.computeBoundingSphere();
        this.needsNormalUpdate = false;
        this._normalTimer = 0;
      }
    }
  }

  setBraking(on) { this.braking = on; }

  dispose() {
    this.root.parent?.remove(this.root);
    this.bodyMesh.geometry?.dispose?.();
    this.bodyMesh.material?.dispose?.();
    for (const m of this.accentMeshes) m.material?.dispose?.();
    for (const s of this.headlightSprites) s.material?.dispose?.();
    for (const s of this.taillightSprites) s.material?.dispose?.();
    if (this.lamps) {
      this.lamps.headMat?.dispose?.();
      this.lamps.tailMat?.dispose?.();
      this.lamps.headGeo?.dispose?.();
      this.lamps.tailGeo?.dispose?.();
    }
    this.wheelMaterial?.dispose?.();
    // Wheel geometry is shared with the asset library and stays loaded.
  }

  registerImpact(severity, dir, impactSpeed = 0) {
    const s = clamp(severity, 0, 1);
    // Light scrapes should not unlock the chassis; only a real hit gets the
    // brief free-tumble window where the wheel solver steps aside.
    if (s < 0.2) return;
    // Give hard hits enough freedom to rotate the chassis before the stabilising
    // damping returns. Without this, every crash ended in a rigid sideways slide.
    this.tumbleTimer = Math.max(this.tumbleTimer, clamp(0.3 + s * 1.35, 0.3, 1.9));
    if (!dir) return;

    // Faster crashes carry more momentum into the body, so a high-speed side
    // hit can roll or flip the car while a low-speed bump just knocks it about.
    const sp = clamp(impactSpeed / 24, 0.55, 1.7);
    const h = this.heading;
    const fx = Math.cos(h);
    const fz = Math.sin(h);
    const rx = -fz;
    const rz = fx;
    const lat = dir.x * rx + dir.z * rz;
    const lon = dir.x * fx + dir.z * fz;

    const av = this.body.angvel();
    // A side hit trips the car into a roll (top leans toward the impact), a
    // frontal hit pitches it over its nose, and an angled hit adds a spin.
    const roll = -lat * s * 9.5 * sp;
    const pitch = lon * s * 2.4 * sp;
    const spin = lat * (lon >= 0 ? 1 : -1) * s * 1.1;
    this.body.setAngvel({
      x: av.x + fx * roll + rx * pitch,
      y: av.y + spin,
      z: av.z + fz * roll + rz * pitch,
    }, true);

    // A hard side impact also launches the car slightly so the wheels lose grip
    // for a moment and the chassis can actually roll instead of being pinned.
    if (Math.abs(lat) > 0.25 && s > 0.35) {
      const lv = this.body.linvel();
      this.body.setLinvel({ x: lv.x, y: Math.max(lv.y, s * 3.8 * Math.min(sp, 1.3)), z: lv.z }, true);
    }
  }

  get position() {
    const t = this.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  get heading() {
    const q = this.body.rotation();
    const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const fz = 2 * (q.x * q.z - q.w * q.y);
    return Math.atan2(fz, fx);
  }

  upDot() {
    const q = this.body.rotation();
    // local up (0,1,0) rotated
    return 1 - 2 * (q.x * q.x + q.z * q.z);
  }
}

// -----------------------------------------------------------------------------
// Lightweight car visual for traffic / menu preview (no physics, no deformation)
// -----------------------------------------------------------------------------

let sharedWheelMaterial = null;

export function buildStaticCar(assets, spec, paint, opts = {}) {
  const model = assets.models.get(spec.id);
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);
  attachShadow(group, model.size.z * 2.2, model.size.x * 1.5);

  const body = model.body.clone();
  body.material = makePaintMaterial(paint);
  body.castShadow = true;
  body.receiveShadow = true;
  body.frustumCulled = true;
  bodyGroup.add(body);

  const accents = [];
  for (const acc of model.accents) {
    const m = acc.mesh.clone();
    m.material = accentMaterial(acc.kind);
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    bodyGroup.add(m);
    accents.push(m);
  }

  const lamps = createLampCluster(model);
  bodyGroup.add(lamps.group);

  bodyGroup.position.set(
    -model.center.x,
    -0.60 + spec.clearance - model.min.y,
    -model.center.z
  );

  const r = spec.wheelRadius;
  if (!sharedWheelMaterial) sharedWheelMaterial = makeWheelMaterial();
  const halfWheelbase = Math.min(1.55, model.size.x * 0.29);
  const halfTrack = Math.min(0.86, model.size.z * 0.5 - 0.18);
  const wheelScale = r / (assets.wheelRadiusModel || 1);
  const wg = assets.wheelGeometry;
  const wheels = [];
  if (wg) {
    const layout = [
      [halfWheelbase, -halfTrack],
      [halfWheelbase, halfTrack],
      [-halfWheelbase, -halfTrack],
      [-halfWheelbase, halfTrack],
    ];
    for (const [x, z] of layout) {
      const mesh = new THREE.Mesh(wg, sharedWheelMaterial);
      mesh.scale.setScalar(wheelScale);
      // Wheel disc is already in XY with axle on Z; no rotation needed.
      mesh.position.set(x, r - 0.60, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      wheels.push(mesh);
    }
  }

  const sprites = [];
  if (opts.lights) {
    const glow = getGlowTexture();
    const lampY = model.min.y + (model.max.y - model.min.y) * 0.42;
    const lampZ = model.size.z * 0.31;
    for (const sign of [-1, 1]) {
      const head = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: 0xfff0c8, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      head.scale.set(2.4, 2.4, 1);
      head.position.set(model.max.x + 0.02, lampY, sign * lampZ);
      bodyGroup.add(head);
      sprites.push(head);

      const tail = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glow, color: 0xff2a14, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      tail.scale.set(1.4, 1.4, 1);
      tail.position.set(model.min.x - 0.02, lampY, sign * lampZ);
      bodyGroup.add(tail);
      sprites.push(tail);
    }
  }

  return {
    group,
    bodyGroup,
    bodyMesh: body,
    wheels,
    sprites,
    lamps,
    setPaint(color) {
      body.material.color.set(color);
    },
    setNight(night) {
      if (!lamps) return;
      lamps.headMat.emissiveIntensity = night ? 1.35 : 0.18;
      lamps.tailMat.emissiveIntensity = night ? 0.85 : 0.30;
    },
    dispose() {
      group.parent?.remove(group);
      body.material?.dispose?.();
      for (const m of accents) m.material?.dispose?.();
      for (const s of sprites) s.material?.dispose?.();
      lamps.headMat?.dispose?.();
      lamps.tailMat?.dispose?.();
      lamps.headGeo?.dispose?.();
      lamps.tailGeo?.dispose?.();
      group.traverse((o) => {
        if (o.isMesh && o.userData.carShadow) {
          o.geometry?.dispose?.();
          o.material?.dispose?.();
        }
      });
      // Body/accent geometry and wheel geometry/material are shared with the
      // asset library and must survive for the next map.
    },
  };
}
