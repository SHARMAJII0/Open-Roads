import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// -----------------------------------------------------------------------------
// Build: bundle the renderer, copy static assets, and prepare release_app/ for
// electron-packager.
// -----------------------------------------------------------------------------

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const release = path.join(root, 'release_app');

function rm(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function ensure(target) {
  fs.mkdirSync(target, { recursive: true });
}

console.log('[build] cleaning');
rm(dist);
rm(release);
ensure(dist);
ensure(release);

console.log('[build] bundling renderer');
await build({
  entryPoints: [path.join(root, 'src', 'main.js')],
  outfile: path.join(dist, 'app.js'),
  bundle: true,
  format: 'iife',
  target: ['chrome124'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: '/* Open Roads - built with Three.js + Rapier */' },
});

console.log('[build] copying static files');
fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(root, 'src', 'style.css'), path.join(dist, 'style.css'));

fs.cpSync(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });

console.log('[build] preparing release_app');
ensure(path.join(release, 'electron'));
fs.copyFileSync(path.join(root, 'electron', 'main.cjs'), path.join(release, 'electron', 'main.cjs'));
fs.copyFileSync(path.join(root, 'electron', 'preload.cjs'), path.join(release, 'electron', 'preload.cjs'));
fs.cpSync(dist, path.join(release, 'dist'), { recursive: true });

const pkg = {
  name: 'open-roads',
  productName: 'Open Roads',
  version: '1.0.0',
  description: 'Open Roads - an open-world driving game with real collisions and vehicle damage.',
  author: 'Open Roads',
  license: 'UNLICENSED',
  private: true,
  main: 'electron/main.cjs',
};
fs.writeFileSync(path.join(release, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

const readme = `OPEN ROADS
==========

My dream real-life driving game: pick a car, pick a road, and just drive through a
world that feels alive. Four themed open worlds, live traffic, real collisions and
visible body damage, built with Three.js and Rapier physics. Wide gravel shoulders
and forgiving verges mean you can always rejoin the road.

MAPS
----
Alpine Pass     Pine forests, sweeping mountain bends and snowy peaks
Golden Plains   Wide grassland, gentle curves and big skies
Neon City       A city grid with intersections and night-time lights
Dust & Dirt     Dry trails, gravel shoulders and loose surfaces

CONTROLS
--------
W / Up          Throttle
S / Down        Brake / reverse
A D / Left Right  Steer
Space           Handbrake
C               Change camera
V               Cruise control
R               Repair and reset car
L               Headlights
Shift           High beam
H               Horn
M               Mute audio
P               Photo mode (drag to orbit, scroll to zoom)
Esc             Pause
F11             Fullscreen

Gamepad: left stick steers, right trigger accelerates, left trigger brakes.
A is the handbrake.

CREDITS
-------
Vehicle models, textures and audio recordings are reused from Slow Roads.
World generation, traffic, damage simulation, physics integration and interface
were built for Open Roads with AI assistance.
`;
fs.writeFileSync(path.join(release, 'README.txt'), readme);

const size = (p) => {
  let bytes = 0;
  if (!fs.existsSync(p)) return 0;
  const stat = fs.statSync(p);
  if (stat.isFile()) return stat.size;
  for (const entry of fs.readdirSync(p)) bytes += size(path.join(p, entry));
  return bytes;
};
console.log('[build] dist size', (size(dist) / (1024 * 1024)).toFixed(2), 'MB');
console.log('[build] done');
