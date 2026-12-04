import * as THREE from 'three';

// -----------------------------------------------------------------------------
// Procedural + reused textures. Canvas textures are generated at boot, so the
// game ships small but still gets crisp, high-resolution surfaces.
// -----------------------------------------------------------------------------

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function canvasTexture(canvas, { repeat = null, srgb = true, renderer = null, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  const max = renderer ? renderer.capabilities.getMaxAnisotropy() : 16;
  tex.anisotropy = Math.min(max, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

/** Convert a greyscale height canvas into a tangent-space normal map. */
function heightToNormal(srcCanvas, strength = 3.0) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
  const src = sctx.getImageData(0, 0, w, h).data;
  const { canvas, ctx } = makeCanvas(w, h);
  const out = ctx.createImageData(w, h);
  const lum = (x, y) => {
    const xx = (x + w) % w;
    const yy = (y + h) % h;
    const i = (yy * w + xx) * 4;
    return (src[i] + src[i + 1] + src[i + 2]) / 3;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) / 255;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) / 255;
      let nx = -dx * strength;
      let ny = -dy * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len;
      const i = (y * w + x) * 4;
      out.data[i] = clamp255((nx * 0.5 + 0.5) * 255);
      out.data[i + 1] = clamp255((ny * 0.5 + 0.5) * 255);
      out.data[i + 2] = clamp255((nz / len * 0.5 + 0.5) * 255);
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

export function createRoadTextures(renderer) {
  const w = 1024;
  const h = 1024;
  const { canvas, ctx } = makeCanvas(w, h);
  const rnd = seeded(0x51a7c0de);

  // Asphalt base with fine aggregate.
  ctx.fillStyle = '#34373c';
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rnd() - 0.5) * 38;
    const warm = (rnd() - 0.5) * 5;
    data[i] = clamp255(data[i] + n + warm);
    data[i + 1] = clamp255(data[i + 1] + n);
    data[i + 2] = clamp255(data[i + 2] + n - warm);
  }
  ctx.putImageData(img, 0, 0);

  // Uneven repairs and tar patches.
  for (let i = 0; i < 34; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    ctx.fillStyle = `rgba(${18 + rnd() * 26 | 0},${20 + rnd() * 26 | 0},${22 + rnd() * 28 | 0},${0.05 + rnd() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 24 + rnd() * 140, 18 + rnd() * 90, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wheel tracks running along the road (texture V axis).
  const track = ctx.createLinearGradient(0, 0, w, 0);
  const stops = [
    [0.00, 0.10], [0.10, 0.24], [0.20, 0.02], [0.30, 0.22], [0.38, 0.02],
    [0.62, 0.02], [0.70, 0.22], [0.80, 0.02], [0.90, 0.24], [1.00, 0.10],
  ];
  for (const [p, a] of stops) track.addColorStop(p, `rgba(9,9,10,${a})`);
  ctx.fillStyle = track;
  ctx.fillRect(0, 0, w, h);

  // Cracks: thin, branching dark lines.
  ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    let x = rnd() * w;
    let y = rnd() * h;
    ctx.strokeStyle = `rgba(8,8,9,${0.12 + rnd() * 0.22})`;
    ctx.lineWidth = 0.6 + rnd() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5 + rnd() * 6; k++) {
      x += (rnd() - 0.5) * 42;
      y += rnd() * 34;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Edge lines, worn centre markings and shoulder grime.
  ctx.fillStyle = 'rgba(22,20,18,0.20)';
  ctx.fillRect(0, 0, 18, h);
  ctx.fillRect(w - 18, 0, 18, h);
  ctx.fillStyle = 'rgba(236,235,224,0.88)';
  ctx.fillRect(34, 0, 11, h);
  ctx.fillRect(w - 45, 0, 11, h);
  ctx.fillStyle = 'rgba(242,239,220,0.92)';
  for (let y = 0; y < h; y += 330) ctx.fillRect(w / 2 - 8, y, 16, 190);

  // Break up the paint markings so they are not perfectly clean.
  const wear = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < wear.data.length; i += 4) {
    if (rnd() < 0.12) {
      const f = 0.55 + rnd() * 0.35;
      wear.data[i] *= f;
      wear.data[i + 1] *= f;
      wear.data[i + 2] *= f;
    }
  }
  ctx.putImageData(wear, 0, 0);

  // Height canvas for normals: aggregate and cracks only, not painted lines.
  const { canvas: hc, ctx: hctx } = makeCanvas(w, h);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, w, h);
  const hi = hctx.getImageData(0, 0, w, h);
  const rnd2 = seeded(0x1234abcd);
  for (let i = 0; i < hi.data.length; i += 4) {
    const v = clamp255(128 + (rnd2() - 0.5) * 74);
    hi.data[i] = hi.data[i + 1] = hi.data[i + 2] = v;
  }
  hctx.putImageData(hi, 0, 0);
  hctx.strokeStyle = 'rgba(20,20,20,0.55)';
  hctx.lineWidth = 1.4;
  for (let i = 0; i < 26; i++) {
    let x = rnd2() * w;
    let y = rnd2() * h;
    hctx.beginPath();
    hctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (rnd2() - 0.5) * 40; y += rnd2() * 32; hctx.lineTo(x, y); }
    hctx.stroke();
  }

  // Roughness: asphalt mostly rough, markings and wheel tracks smoother.
  const { canvas: rc, ctx: rctx } = makeCanvas(w, h);
  rctx.fillStyle = '#e2e2e2';
  rctx.fillRect(0, 0, w, h);
  rctx.fillStyle = 'rgba(120,120,120,0.55)';
  rctx.fillRect(34, 0, 11, h);
  rctx.fillRect(w - 45, 0, 11, h);
  for (let y = 0; y < h; y += 330) rctx.fillRect(w / 2 - 8, y, 16, 190);
  rctx.fillStyle = 'rgba(160,160,160,0.35)';
  rctx.fillRect(w * 0.16, 0, w * 0.12, h);
  rctx.fillRect(w * 0.72, 0, w * 0.12, h);

  return {
    map: canvasTexture(canvas, { renderer, anisotropy: 16 }),
    normalMap: canvasTexture(heightToNormal(hc, 2.2), { srgb: false, renderer, anisotropy: 16 }),
    roughnessMap: canvasTexture(rc, { srgb: false, renderer, anisotropy: 16 }),
  };
}

/** Backwards-compatible map-only helper. */
export function createRoadTexture(renderer) {
  return createRoadTextures(renderer).map;
}

export function createParticleTexture() {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.38)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvasTexture(canvas);
}

export function createGlowTexture() {
  const size = 96;
  const { canvas, ctx } = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.24, 'rgba(255,235,190,0.72)');
  g.addColorStop(1, 'rgba(255,200,120,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvasTexture(canvas);
}

export function createShadowTexture() {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.06, size / 2, size / 2, size * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.48, 'rgba(0,0,0,0.31)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvasTexture(canvas);
}

export function createGrassTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);
  const rnd = seeded(0x9e3779b9);

  // A dense clump of blades with varied colour and a few seed heads. The card
  // is seen at a distance, so silhouette and colour variation matter more than
  // individual leaf detail.
  for (let i = 0; i < 320; i++) {
    const x = rnd() * size;
    const y = size * (0.96 + rnd() * 0.06);
    const lean = (rnd() - 0.5) * 62;
    const tipX = x + lean;
    const tipY = size * (0.10 + rnd() * 0.58);
    const dry = rnd() < 0.22;
    const r = dry ? 120 + rnd() * 60 : 24 + rnd() * 48;
    const g = dry ? 110 + rnd() * 60 : 82 + rnd() * 80;
    const b = dry ? 48 + rnd() * 38 : 32 + rnd() * 38;
    ctx.strokeStyle = `rgba(${r | 0},${g | 0},${b | 0},${0.45 + rnd() * 0.5})`;
    ctx.lineWidth = 0.7 + rnd() * 2.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      (x + tipX) / 2 + (rnd() - 0.5) * 16,
      (y + tipY) / 2,
      tipX,
      tipY
    );
    ctx.stroke();
    if (rnd() < 0.12) {
      ctx.fillStyle = `rgba(${150 + rnd() * 70 | 0},${130 + rnd() * 60 | 0},${60 + rnd() * 40 | 0},0.7)`;
      ctx.beginPath();
      ctx.ellipse(tipX, tipY, 1.1 + rnd() * 1.6, 2.6 + rnd() * 3.2, lean * 0.01, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Darker base so the clumps read as rooted in the ground.
  const base = ctx.createLinearGradient(0, size * 0.62, 0, size);
  base.addColorStop(0, 'rgba(12,26,10,0)');
  base.addColorStop(1, 'rgba(12,26,10,0.42)');
  ctx.fillStyle = base;
  ctx.fillRect(0, size * 0.62, size, size * 0.38);

  return canvasTexture(canvas);
}

export function createTerrainDetailTextures() {
  const size = 512;
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = seeded(0xbadc0ffe);
  ctx.fillStyle = '#c6c6be';
  ctx.fillRect(0, 0, size, size);

  // Broad soil/grass patches break up the flat vertex-colour wash.
  for (let i = 0; i < 220; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 26 + rnd() * 120;
    const dark = rnd() < 0.5;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    if (dark) {
      g.addColorStop(0, `rgba(64,60,48,${0.035 + rnd() * 0.05})`);
      g.addColorStop(1, 'rgba(64,60,48,0)');
    } else {
      g.addColorStop(0, `rgba(246,242,224,${0.03 + rnd() * 0.05})`);
      g.addColorStop(1, 'rgba(246,242,224,0)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Mid-scale clumps, pebbles and bare-earth flecks.
  for (let i = 0; i < 1600; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 0.6 + rnd() * 5.5;
    const roll = rnd();
    if (roll < 0.52) {
      ctx.fillStyle = `rgba(70,68,58,${0.05 + rnd() * 0.20})`;
    } else if (roll < 0.86) {
      ctx.fillStyle = `rgba(234,230,214,${0.04 + rnd() * 0.16})`;
    } else {
      ctx.fillStyle = `rgba(122,104,76,${0.06 + rnd() * 0.16})`;
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine aggregate grain.
  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const fine = (rnd() - 0.5) * 46;
    data[i] = clamp255(data[i] + fine);
    data[i + 1] = clamp255(data[i + 1] + fine);
    data[i + 2] = clamp255(data[i + 2] + fine - 1);
  }
  ctx.putImageData(img, 0, 0);

  // Height field for the normal map: broad undulation plus clump relief.
  const { canvas: hc, ctx: hctx } = makeCanvas(size, size);
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 340; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 10 + rnd() * 70;
    const g = hctx.createRadialGradient(x, y, 0, x, y, r);
    const up = rnd() < 0.5;
    g.addColorStop(0, up ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    hctx.fillStyle = g;
    hctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 1400; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 0.8 + rnd() * 5;
    const v = 128 + (rnd() - 0.5) * 120;
    hctx.fillStyle = `rgba(${v | 0},${v | 0},${v | 0},${0.10 + rnd() * 0.2})`;
    hctx.beginPath();
    hctx.arc(x, y, r, 0, Math.PI * 2);
    hctx.fill();
  }

  return {
    map: canvasTexture(canvas, { repeat: [220, 220], anisotropy: 16 }),
    normalMap: canvasTexture(heightToNormal(hc, 2.6), { repeat: [220, 220], srgb: false, anisotropy: 16 }),
  };
}

/** Weathered plaster for the hamlet houses. */
export function createStuccoTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = seeded(0x5eed1234);
  ctx.fillStyle = '#d9d4c6';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 120; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 8 + rnd() * 42;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() < 0.5;
    g.addColorStop(0, dark
      ? `rgba(86,80,66,${0.03 + rnd() * 0.06})`
      : `rgba(255,252,238,${0.03 + rnd() * 0.07})`);
    g.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Hairline cracks.
  ctx.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    ctx.strokeStyle = `rgba(72,66,56,${0.06 + rnd() * 0.10})`;
    ctx.lineWidth = 0.5 + rnd() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      x += (rnd() - 0.5) * 34;
      y += (rnd() - 0.5) * 34;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const img = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 20;
    img.data[i] = clamp255(img.data[i] + n);
    img.data[i + 1] = clamp255(img.data[i + 1] + n);
    img.data[i + 2] = clamp255(img.data[i + 2] + n);
  }
  ctx.putImageData(img, 0, 0);

  return canvasTexture(canvas, { repeat: [2, 2] });
}

/** Clay roof tiles, tinted per house by the material colour. */
export function createRoofTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = seeded(0x40f71234);
  ctx.fillStyle = '#b08a72';
  ctx.fillRect(0, 0, size, size);

  const rows = 12;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const g = ctx.createLinearGradient(0, y, 0, y + rowH);
    g.addColorStop(0, 'rgba(255,228,204,0.30)');
    g.addColorStop(0.45, 'rgba(122,84,64,0.05)');
    g.addColorStop(1, 'rgba(42,26,20,0.40)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, size, rowH);
    // Staggered vertical joints.
    for (let c = 0; c < 8; c++) {
      const x = ((c + (r % 2) * 0.5) / 8) * size;
      ctx.fillStyle = 'rgba(46,30,24,0.28)';
      ctx.fillRect(x, y + rowH * 0.25, 1.5, rowH * 0.75);
    }
  }

  for (let i = 0; i < 260; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    ctx.fillStyle = rnd() < 0.55
      ? `rgba(54,38,30,${0.03 + rnd() * 0.12})`
      : `rgba(224,208,188,${0.03 + rnd() * 0.12})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + rnd() * 10, 1 + rnd() * 5, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvasTexture(canvas, { repeat: [3, 2] });
}

/** Mottled stone for the low-poly rocks. */
export function createRockTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  const rnd = seeded(0x70c4a11e);
  ctx.fillStyle = '#c0bdb4';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 1 + rnd() * 18;
    const v = rnd() < 0.5 ? 54 + rnd() * 40 : 200 + rnd() * 46;
    ctx.fillStyle = `rgba(${v | 0},${v | 0},${(v * 0.96) | 0},${0.04 + rnd() * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.5 + rnd() * 0.7), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 30; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    ctx.strokeStyle = `rgba(48,46,42,${0.10 + rnd() * 0.18})`;
    ctx.lineWidth = 0.6 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      x += (rnd() - 0.5) * 50;
      y += (rnd() - 0.5) * 50;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return canvasTexture(canvas, { repeat: [2, 2] });
}

export function createTerrainDetailTexture() {
  return createTerrainDetailTextures().map;
}

const loaderCache = new Map();

export function loadTexture(url, { repeat = 1, srgb = true } = {}, renderer = null) {
  const key = url + '|' + repeat + '|' + srgb;
  if (loaderCache.has(key)) return loaderCache.get(key);
  const tex = new THREE.TextureLoader().load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (renderer) tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  loaderCache.set(key, tex);
  return tex;
}
