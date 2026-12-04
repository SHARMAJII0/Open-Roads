# Open Roads

Open Roads is my dream real-life driving game: the kind of game I always wanted to
play, where you can pick a car, pick a road, and just drive through a world that
feels alive. It is a personal project built with Electron, Three.js and Rapier
physics, made to push what I can build and to see how far I can take a driving
game with AI as a collaborator.

There is no race to win and no checkpoint to chase. The point is the drive: a
mountain pass at sunrise, an empty highway across the plains, neon streets after
dark, or a dusty trail where the tarmac runs out.

## What is inside

- Four themed open worlds: **Alpine Pass**, **Golden Plains**, **Neon City** and
  **Dust & Dirt**
- Procedural terrain, road networks, city blocks, trees, rocks and roadside
  buildings
- Live traffic that follows lanes, brakes for corners, keeps its distance and
  tries to move around a stopped car
- Rapier vehicle physics with suspension, grip, weight transfer and real
  collisions
- Bodywork that dents and deforms around impacts, plus engine and wheel damage
- Seven cars with different power, grip and handling, and a paint shop
- Wide gravel shoulders and forgiving verges, so leaving the tarmac is never a
  one-way trip
- Cruise control for long highway runs
- Chase, far and hood cameras, day/night lighting, headlights, high beams and
  photo mode
- Keyboard and gamepad controls, with an in-game settings menu

## The maps

| Map | Character |
| --- | --- |
| Alpine Pass | Cool mountain air, pine forests, long sweeping bends and snow on the peaks |
| Golden Plains | Wide open grassland, gentle curves and big skies |
| Neon City | A grid of city streets, blocks, intersections and night-time lights |
| Dust & Dirt | Dry trails, gravel shoulders and a looser surface that rewards a rally car |

Every map is generated from its own profile, so the terrain palette, road layout,
scenery, traffic density and road surface change with it.

## Run from source

```bash
npm install
npm start
```

Build the distributable web app:

```bash
npm run build
```

Package the Windows desktop game:

```bash
npm run package
```

## Controls

| Action | Key |
| --- | --- |
| Throttle | `W` / Up arrow |
| Brake / Reverse | `S` / Down arrow |
| Steer | `A` / `D` or Left / Right arrows |
| Handbrake | `Space` |
| Reset car | `R` |
| Change camera | `C` |
| Cruise control | `V` |
| Headlights | `L` |
| High beam | `Shift` |
| Horn | `H` |
| Mute | `M` |
| Photo mode | `P` |
| Pause | `Esc` |
| Fullscreen | `F11` |

Gamepad: left stick steers, right trigger accelerates, left trigger brakes, A is
handbrake.

## Project layout

- `src/` — game source
- `assets/` — reused Slow Roads car models, textures and audio
- `electron/` — desktop shell
- `build.mjs` — bundling and release staging
- `dist/` — built web app
- `release_app/` — Electron launch staging

## Credits

Car models, textures and audio are reused from Slow Roads. Game logic, physics
integration, world generation, visual effects and desktop packaging were created
for this project with AI assistance.
