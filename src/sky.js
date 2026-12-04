import * as THREE from 'three';
import { clamp, lerp, smoothstep, mod, TAU, DEG } from './util.js';
import { createGlowTexture } from './textures.js';

// -----------------------------------------------------------------------------
// Sky, sun, moon, stars, fog and lights.
// -----------------------------------------------------------------------------

const STOPS = [
  { t: 0.0, zenith: 0x02040a, horizon: 0x0a1220, fog: 0x070c14, sun: 0x6f8fd6, hemiSky: 0x1a2740, hemiGround: 0x05070a, exposure: 0.95 },
  { t: 0.2, zenith: 0x03060e, horizon: 0x0b1424, fog: 0x080d16, sun: 0x6f8fd6, hemiSky: 0x1d2b46, hemiGround: 0x05070a, exposure: 0.95 },
  { t: 0.25, zenith: 0x15233f, horizon: 0x6b4a63, fog: 0x3a2f3c, sun: 0xff9a5a, hemiSky: 0x3a3550, hemiGround: 0x100d12, exposure: 1.0 },
  { t: 0.3, zenith: 0x3a5f92, horizon: 0xffb27a, fog: 0xd0a086, sun: 0xffd0a0, hemiSky: 0x8fa8c8, hemiGround: 0x3a2f28, exposure: 1.05 },
  { t: 0.38, zenith: 0x3e7fd0, horizon: 0xcfe3f0, fog: 0xc4d8e6, sun: 0xfff2dc, hemiSky: 0xa8c8e8, hemiGround: 0x4a4438, exposure: 1.02 },
  { t: 0.5, zenith: 0x2f74d0, horizon: 0xd8eaf6, fog: 0xcfe2ee, sun: 0xfffaf0, hemiSky: 0xb8d6f0, hemiGround: 0x4c4a3e, exposure: 1.0 },
  { t: 0.62, zenith: 0x3a7ac8, horizon: 0xdce7ea, fog: 0xd2dfe4, sun: 0xffeccc, hemiSky: 0xb0cce8, hemiGround: 0x4c4638, exposure: 1.02 },
  { t: 0.72, zenith: 0x3f5f96, horizon: 0xffbf7e, fog: 0xdfb28c, sun: 0xffcf8a, hemiSky: 0xa0a8c0, hemiGround: 0x40362a, exposure: 1.08 },
  { t: 0.78, zenith: 0x2b3050, horizon: 0xff7a4a, fog: 0xb06a55, sun: 0xff8a50, hemiSky: 0x7a6a7a, hemiGround: 0x2a1e1c, exposure: 1.04 },
  { t: 0.84, zenith: 0x0d1630, horizon: 0x4a2f4a, fog: 0x241b2a, sun: 0xc76a5a, hemiSky: 0x3a3550, hemiGround: 0x0e0b10, exposure: 0.98 },
  { t: 1.0, zenith: 0x02040a, horizon: 0x0a1220, fog: 0x070c14, sun: 0x6f8fd6, hemiSky: 0x1a2740, hemiGround: 0x05070a, exposure: 0.95 },
];

function sampleStops(t) {
  t = mod(t, 1);
  let a = STOPS[STOPS.length - 1];
  let b = STOPS[0];
  for (let i = 0; i < STOPS.length - 1; i++) {
    if (t >= STOPS[i].t && t <= STOPS[i + 1].t) { a = STOPS[i]; b = STOPS[i + 1]; break; }
  }
  const f = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
  const col = (ka, kb) => new THREE.Color(ka).lerp(new THREE.Color(kb), f);
  return {
    zenith: col(a.zenith, b.zenith),
    horizon: col(a.horizon, b.horizon),
    fog: col(a.fog, b.fog),
    sun: col(a.sun, b.sun),
    hemiSky: col(a.hemiSky, b.hemiSky),
    hemiGround: col(a.hemiGround, b.hemiGround),
    exposure: lerp(a.exposure, b.exposure, f),
  };
}

export class SkySystem {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.time = 0.38;

    this.uniforms = {
      uZenith: { value: new THREE.Color(0x3e7fd0) },
      uHorizon: { value: new THREE.Color(0xcfe3f0) },
      uGround: { value: new THREE.Color(0x403a30) },
      uSunColor: { value: new THREE.Color(0xfff2dc) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6).normalize() },
      uSunVis: { value: 1 },
      uMoonVis: { value: 0 },
      uSunGlow: { value: 0.6 },
      uClouds: { value: 0.75 },
      uTime: { value: 0 },
    };

    const geo = new THREE.SphereGeometry(5200, 48, 32);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      toneMapped: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uSunVis;
        uniform float uMoonVis;
        uniform float uSunGlow;
        uniform float uClouds;
        uniform float uTime;
        varying vec3 vDir;

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float a = hash2(i);
          float b = hash2(i + vec2(1.0, 0.0));
          float c = hash2(i + vec2(0.0, 1.0));
          float d = hash2(i + vec2(1.0, 1.0));
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
        }

        void main() {
          vec3 d = normalize(vDir);
          float up = d.y;
          float t = pow(clamp(up, 0.0, 1.0), 0.52);
          vec3 col = mix(uHorizon, uZenith, t);
          col = mix(col, uGround, smoothstep(0.015, -0.22, up));

          float sd = max(dot(d, uSunDir), 0.0);
          float disc = smoothstep(0.99955, 0.99985, sd);
          col += uSunColor * disc * 2.4 * uSunVis;
          col += uSunColor * pow(sd, 24.0) * 0.32 * uSunGlow * uSunVis;
          col += uSunColor * pow(sd, 5.0) * 0.075 * uSunGlow * uSunVis;

          // Soft clouds (cheap 2D noise in sky dome space).
          if (up > 0.02) {
            vec2 uv = d.xz / (up + 0.35) * 2.2;
            uv.x += uTime * 0.003;
            float n = noise2(uv * 1.4) * 0.65 + noise2(uv * 3.2 + 3.1) * 0.35;
            float band = smoothstep(0.02, 0.25, up) * smoothstep(0.9, 0.35, up);
            float c = smoothstep(0.56, 0.78, n) * band * uClouds;
            vec3 cloudCol = mix(vec3(0.70, 0.74, 0.82), vec3(1.0), clamp(uSunVis, 0.0, 1.0));
            cloudCol += uSunColor * pow(sd, 6.0) * 0.12 * uSunVis;
            col = mix(col, cloudCol, c * 0.55);
          }

          float md = max(dot(d, uMoonDir), 0.0);
          float moonDisc = smoothstep(0.99965, 0.99988, md);
          col += vec3(0.78, 0.84, 1.0) * moonDisc * 1.5 * uMoonVis;
          col += vec3(0.55, 0.65, 0.95) * pow(md, 50.0) * 0.10 * uMoonVis;

          // gentle dithering to avoid banding in the gradient
          float dith = fract(sin(dot(d.xz, vec2(12.9898, 78.233))) * 43758.5453);
          col += (dith - 0.5) * 0.004;

          gl_FragColor = vec4(max(col, 0.0), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    scene.add(this.sky);

    // ---- stars ----
    const starCount = 1600;
    const starPos = new Float32Array(starCount * 3);
    const starSize = new Float32Array(starCount);
    const rnd = (() => { let s = 987654321; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
    for (let i = 0; i < starCount; i++) {
      const theta = rnd() * TAU;
      const y = 0.08 + rnd() * 0.92;
      const r = Math.sqrt(1 - y * y);
      starPos[i * 3] = Math.cos(theta) * r * 4400;
      starPos[i * 3 + 1] = y * 4400;
      starPos[i * 3 + 2] = Math.sin(theta) * r * 4400;
      starSize[i] = 0.5 + rnd() * 2.2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xdde8ff, size: 2.0, sizeAttenuation: false, transparent: true,
      opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.stars = new THREE.Points(starGeo, starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    // ---- moon sprite ----
    const moonTex = createGlowTexture();
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({
      map: moonTex, color: 0xcfe0ff, transparent: true, opacity: 0,
      depthWrite: false, fog: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.moon.scale.set(260, 260, 1);
    scene.add(this.moon);

    // ---- lights ----
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.camera.left = -95;
    this.sun.shadow.camera.right = 95;
    this.sun.shadow.camera.top = 95;
    this.sun.shadow.camera.bottom = -95;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.5;
    this.sun.shadow.radius = 1.6;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.moonLight = new THREE.DirectionalLight(0x7f9bd6, 0.0);
    scene.add(this.moonLight);
    scene.add(this.moonLight.target);

    this.hemi = new THREE.HemisphereLight(0xb8d6f0, 0x4c4a3e, 0.7);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xcfe2ee, 0.00115);
    scene.fog = this.fog;

    this.night = 0;
    this.daylight = 1;
    this.sunElevation = 0;
    this.setTime(this.time, true);
  }

  setTime(t, force = false) {
    t = mod(t, 1);
    this.time = t;
    const s = sampleStops(t);
    const el = Math.sin((t - 0.25) * TAU);
    const elDeg = el * 68;
    this.sunElevation = elDeg;
    const daylight = clamp(Math.sin(Math.max(el, 0) * Math.PI * 0.5), 0, 1);
    const dayAmount = clamp(1 - smoothstep(2, -10, elDeg), 0, 1);
    this.daylight = dayAmount;
    this.night = 1 - dayAmount;

    const az = t * TAU + 0.55;
    const elRad = elDeg * DEG;
    const sunDir = new THREE.Vector3(
      Math.cos(elRad) * Math.cos(az),
      Math.sin(elRad),
      Math.cos(elRad) * Math.sin(az)
    ).normalize();
    const moonDir = sunDir.clone().multiplyScalar(-1);
    moonDir.y = Math.max(moonDir.y, 0.12);
    moonDir.normalize();

    this.uniforms.uZenith.value.copy(s.zenith);
    this.uniforms.uHorizon.value.copy(s.horizon);
    this.uniforms.uGround.value.copy(s.fog).multiplyScalar(0.6);
    this.uniforms.uSunColor.value.copy(s.sun);
    this.uniforms.uSunDir.value.copy(sunDir);
    this.uniforms.uMoonDir.value.copy(moonDir);
    this.uniforms.uSunVis.value = smoothstep(-7, 3, elDeg);
    this.uniforms.uMoonVis.value = clamp(this.night * 0.95, 0, 1);
    this.uniforms.uSunGlow.value = 0.35 + (1 - clamp(Math.abs(elDeg) / 25, 0, 1)) * 1.4;
    this.uniforms.uClouds.value = 0.28 + dayAmount * 0.55 + smoothstep(0.68, 0.78, t) * 0.25;

    const sunIntensity = clamp(el * 3.1, 0, 3.1) * (0.5 + 0.5 * smoothstep(-4, 8, elDeg));
    this.sun.color.copy(s.sun);
    this.sun.intensity = sunIntensity;
    this.moonLight.color.setHex(0x89a6e0);
    this.moonLight.intensity = this.night * 0.35;

    this.hemi.color.copy(s.hemiSky);
    this.hemi.groundColor.copy(s.hemiGround);
    this.hemi.intensity = lerp(0.14, 0.85, dayAmount) + 0.05;

    this.fog.color.copy(s.fog);
    const fogScale = this.fogDensityScale ?? 1;
    this.fog.density = lerp(0.0020, 0.00105, dayAmount) * fogScale;
    this.renderer.toneMappingExposure = s.exposure;
    if (this.scene.environmentIntensity !== undefined) {
      this.scene.environmentIntensity = lerp(0.30, 0.92, dayAmount);
    }

    this.stars.material.opacity = this.night * 0.9;
    this.moon.material.opacity = this.night * 0.95;
    this.moon.visible = this.night > 0.02;

    this.sunDir = sunDir;
    this.moonDir = moonDir;
    this._colors = s;
  }

  update(dt, camera, focus) {
    this.uniforms.uTime.value += dt;
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.moon.position.copy(camera.position).addScaledVector(this.moonDir, 4200);

    const f = focus || camera.position;
    this.sun.position.copy(f).addScaledVector(this.sunDir, 320);
    this.sun.target.position.copy(f);
    this.sun.target.updateMatrixWorld();
    this.moonLight.position.copy(f).addScaledVector(this.moonDir, 320);
    this.moonLight.target.position.copy(f);
    this.moonLight.target.updateMatrixWorld();

    // subtle twinkle
    this.stars.material.opacity = this.night * (0.82 + Math.sin(this.uniforms.uTime.value * 0.7) * 0.08);
  }

  getSkyColors() {
    return this._colors;
  }

  label() {
    const t = this.time;
    if (t < 0.22 || t > 0.9) return 'NIGHT';
    if (t < 0.31) return 'DAWN';
    if (t < 0.68) return 'DAY';
    if (t < 0.76) return 'GOLDEN HOUR';
    if (t < 0.85) return 'DUSK';
    return 'NIGHT';
  }
}
