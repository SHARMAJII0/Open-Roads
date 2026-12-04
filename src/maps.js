import { clamp, fbm, ridged, smoothstep } from './util.js';

// -----------------------------------------------------------------------------
// Map themes. Every world is generated from one of these profiles: the terrain
// height function, road layout, scenery mix, palette and traffic behaviour.
// -----------------------------------------------------------------------------

/** Alpine pass: the original Open Roads landscape. */
export function alpineHeight(x, z) {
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

/** Gentle farmland with long sight lines and a low, distant ridge. */
function plainsHeight(x, z) {
  const n1 = fbm(x * 0.00155 + 4.1, z * 0.00155 - 2.7, 1101, 4, 2.0, 0.5);
  const n2 = fbm(x * 0.0066 - 1.3, z * 0.0066 + 8.1, 2203, 3, 2.1, 0.5);
  const n3 = fbm(x * 0.0009 + 21.3, z * 0.0009 - 12.4, 5101, 3, 2.0, 0.5);

  let h = (n1 - 0.5) * 30 + (n2 - 0.5) * 5 + (n3 - 0.5) * 18;

  const r = Math.hypot(x, z);
  h -= smoothstep(260, 70, r) * 1.5;

  // Distant low ridge instead of the alpine wall.
  const edge = smoothstep(880, 1200, r);
  const ridge = ridged(x * 0.0034 + 2.2, z * 0.0034 - 5.1, 4409, 4, 2.0, 0.5);
  h += edge * edge * (42 + ridge * 68);

  // A shallow river plain meanders through the middle.
  const river = Math.abs(fbm(x * 0.00105 + 9.3, z * 0.00105 + 1.7, 7001, 3, 2.0, 0.5) - 0.5);
  h -= smoothstep(0.11, 0.0, river) * 3.2;

  return h - 7;
}

/** City basin: flat inner ring for the street grid, mountains far outside. */
function cityHeight(x, z) {
  const r = Math.hypot(x, z);
  const n = fbm(x * 0.0022 + 3.4, z * 0.0022 - 6.2, 1201, 3, 2.0, 0.5);

  // Keep the buildable basin almost perfectly flat.
  let h = (n - 0.5) * 13 * smoothstep(520, 1000, r);

  const edge = smoothstep(930, 1200, r);
  const ridge = ridged(x * 0.003 + 7.1, z * 0.003 + 1.3, 4409, 4, 2.0, 0.5);
  h += edge * edge * (70 + ridge * 120);

  return h - 3;
}

/** Arid badlands: red rock, dry washes and dusty trails. */
function dirtHeight(x, z) {
  const n1 = fbm(x * 0.0019 + 13.7, z * 0.0019 - 4.2, 1101, 5, 2.03, 0.5);
  const n2 = fbm(x * 0.0081 - 1.3, z * 0.0081 + 8.1, 2203, 3, 2.1, 0.5);
  const r1 = ridged(x * 0.0055 + 5.5, z * 0.0055 + 2.2, 3301, 4, 2.0, 0.55);

  let h = (n1 - 0.5) * 66 + (n2 - 0.5) * 11 + (r1 - 0.35) * 52;

  const r = Math.hypot(x, z);
  h -= smoothstep(250, 60, r) * 2.4;

  const edge = smoothstep(880, 1200, r);
  const mount = ridged(x * 0.0032 + 7.7, z * 0.0032 - 3.3, 4409, 5, 2.05, 0.5);
  h += edge * edge * (105 + mount * 210);

  return h - 8;
}

const ALPINE = {
  id: 'alpine',
  name: 'Alpine Pass',
  badge: 'MOUNTAIN',
  blurb: 'Pine forests, rock walls and a long mountain loop.',
  time: 0.38,
  extent: 1200,
  seed: 20260114,
  heightFn: alpineHeight,
  terrain: {
    rockSlope: [0.22, 0.52],
    snow: [150, 260],
    grassDark: [0.30, 0.42, 0.20],
    grassLight: [0.46, 0.55, 0.28],
    rock: [0.36, 0.44, 0.41],
    dirt: [0.36, 0.30, 0.22],
    snowColor: [0.86, 0.90, 0.93],
    rim: [0.17, 0.21, 0.16],
  },
  road: {
    layout: 'loop',
    loopRadius: 690,
    harmonics: [[3, 118, 0.9], [5, 60, 2.2], [9, 26, 0.4], [2, 42, 1.7]],
    spurCount: 6,
    connectors: [[0.145, 0.425, 120], [0.575, 0.875, 90]],
    rails: true,
    surface: 'ASPHALT',
    shoulderColor: 0xa7957a,
  },
  props: {
    trees: 1900,
    treeWeights: [0.44, 0.28],
    treeTint: [0.80, 1.16],
    rocks: 240,
    grass: 9000,
    buildings: 'hamlet',
  },
  traffic: { count: 10, baseSpeed: 10.0, variance: 1.7 },
};

const PLAINS = {
  id: 'plains',
  name: 'Golden Plains',
  badge: 'OPEN ROAD',
  blurb: 'Rolling farmland, wide bends and endless golden grass.',
  time: 0.715,
  extent: 1200,
  seed: 771209,
  heightFn: plainsHeight,
  terrain: {
    rockSlope: [0.36, 0.62],
    snow: null,
    grassDark: [0.33, 0.42, 0.17],
    grassLight: [0.62, 0.60, 0.26],
    rock: [0.44, 0.42, 0.35],
    dirt: [0.47, 0.38, 0.24],
    snowColor: [0.9, 0.9, 0.88],
    rim: [0.24, 0.27, 0.16],
  },
  road: {
    layout: 'loop',
    loopRadius: 810,
    harmonics: [[3, 88, 0.5], [2, 66, 1.1], [7, 18, 2.1]],
    spurCount: 5,
    connectors: [[0.30, 0.78, 190]],
    rails: false,
    surface: 'ASPHALT',
    shoulderColor: 0xa99572,
  },
  props: {
    trees: 780,
    treeWeights: [0.22, 0.58],
    treeTint: [0.85, 1.22],
    rocks: 110,
    grass: 16500,
    buildings: 'hamlet',
  },
  traffic: { count: 8, baseSpeed: 12.0, variance: 1.9 },
};

const CITY = {
  id: 'city',
  name: 'Neon City',
  badge: 'URBAN',
  blurb: 'A ring boulevard, a street grid and buildings that light up at night.',
  time: 0.715,
  extent: 1200,
  seed: 424242,
  heightFn: cityHeight,
  terrain: {
    rockSlope: [0.40, 0.70],
    snow: null,
    grassDark: [0.25, 0.31, 0.21],
    grassLight: [0.38, 0.42, 0.28],
    rock: [0.35, 0.35, 0.34],
    dirt: [0.35, 0.33, 0.29],
    snowColor: [0.9, 0.9, 0.9],
    rim: [0.20, 0.22, 0.20],
  },
  road: {
    layout: 'city',
    loopRadius: 565,
    harmonics: [[3, 26, 0.2], [5, 14, 1.4]],
    gridSpan: 560,
    gridSpacing: 160,
    rails: false,
    surface: 'ASPHALT',
    shoulderColor: 0x8b8d88,
  },
  props: {
    trees: 420,
    treeWeights: [0.15, 0.75],
    treeTint: [0.78, 1.0],
    rocks: 40,
    grass: 2200,
    buildings: 'city',
  },
  traffic: { count: 16, baseSpeed: 11.0, variance: 1.5 },
};

const DIRT = {
  id: 'dirt',
  name: 'Dust & Dirt',
  badge: 'OFF-ROAD',
  blurb: 'Red rock, dry riverbeds and loose gravel trails.',
  time: 0.785,
  extent: 1200,
  seed: 88113,
  heightFn: dirtHeight,
  terrain: {
    rockSlope: [0.17, 0.45],
    snow: [230, 330],
    grassDark: [0.36, 0.27, 0.16],
    grassLight: [0.56, 0.42, 0.23],
    rock: [0.48, 0.34, 0.22],
    dirt: [0.52, 0.35, 0.21],
    snowColor: [0.82, 0.78, 0.70],
    rim: [0.32, 0.20, 0.13],
  },
  road: {
    layout: 'loop',
    loopRadius: 735,
    harmonics: [[3, 152, 0.5], [5, 82, 2.2], [9, 32, 0.4], [2, 58, 1.7]],
    spurCount: 7,
    connectors: [[0.12, 0.40, 130], [0.55, 0.86, 110]],
    rails: false,
    dirt: true,
    surface: 'DIRT',
    shoulderColor: 0x9c7d58,
  },
  props: {
    trees: 430,
    treeWeights: [0.30, 0.20],
    treeTint: [0.62, 0.86],
    rocks: 540,
    grass: 2600,
    buildings: 'none',
  },
  traffic: { count: 6, baseSpeed: 9.0, variance: 1.6 },
};

export const MAPS = [ALPINE, PLAINS, CITY, DIRT];

export function mapById(id) {
  return MAPS.find((m) => m.id === id) || MAPS[0];
}

/**
 * Terrain palette adapter used by terrain.js. Keeps the colour math in one place
 * while letting each profile describe its own landscape.
 */
export function terrainPalette(profile) {
  if (!profile || !profile.terrain) return ALPINE.terrain;
  return profile.terrain;
}

export function mapSurface(profile) {
  return profile?.road?.surface || 'ASPHALT';
}

export function mapExtent(profile) {
  return clamp(profile?.extent || 1200, 600, 1600);
}
