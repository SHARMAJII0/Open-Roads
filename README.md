# Open Roads

A BeamNG.drive-inspired open-world driving game built with Electron, Three.js, and Rapier physics.

This project is created to see the limits of me, to push my AI skills, and with the help of AI make a game.

## What is inside

- Open-world procedural terrain, road network, traffic, trees, rocks and buildings
- Real Rapier vehicle physics with collisions and visible body deformation
- Seven reusable car models, paint colours, interior/exterior lighting and damage effects
- Chase, far and hood cameras, day/night cycle, headlights, high beams and photo mode
- Keyboard and gamepad controls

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
| Headlights | `L` |
| High beam | `Shift` |
| Horn | `H` |
| Mute | `M` |
| Photo mode | `P` |
| Pause | `Esc` |
| Fullscreen | `F11` |

Gamepad: left stick steers, right trigger accelerates, left trigger brakes, A is handbrake.

## Project layout

- `src/` — game source
- `assets/` — reused Slow Roads car models, textures and audio
- `electron/` — desktop shell
- `build.mjs` — bundling and release staging
- `dist/` — built web app
- `release_app/` — Electron launch staging

## Credits

Car models, textures and audio are reused from Slow Roads. Game logic, physics integration, world generation, visual effects and desktop packaging were created for this project with AI assistance.
