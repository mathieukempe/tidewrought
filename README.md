# Tidewrought

A miniature god game for the browser. You shape an island by hand, and its people respond to the land you give them. It is a spiritual successor to the 1989 classic *Populous*, with its own name, art and code. Every model, texture and island is generated procedurally; no assets come from any other game.

This is the first graphical vertical slice: the island, its look and the land-shaping tools. It is not yet a full game (see [Limitations](#limitations)).

## Run it

Needs Node 22 or later.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints. `npm run build` writes a production build to `dist/`, and `npm run preview` serves it.

## Controls

| Action | Mouse and keyboard | Touch |
| --- | --- | --- |
| Sculpt | Drag | One finger |
| Swap raise and lower | Shift + drag | Use the tool buttons |
| Orbit | Right-drag or Alt + drag, `Q` `E` `R` `F` | Twist two fingers |
| Pan | Middle-drag or Space + drag, `W` `A` `S` `D` | Two fingers |
| Zoom | Wheel | Pinch |
| Raise, lower, level | `1` `2` `3` | Tool buttons |
| Brush size | `[` `]` | Slider |

Level ground feeds more people. Flatten land around a dwelling and it can grow into a manor or a keep; sink it and it is lost.

URL options: `?engine=webgl|webgpu`, `?quality=low|medium|high|ultra`, `?seed=42`, `?hour=18.5`.

## How it is built

- `src/sim` is the simulation: heightfield, erosion, brush, settlements, walkers and boats. It is plain TypeScript with no Babylon.js import, runs at a fixed 20 Hz and is seeded.
- `src/render` draws it. Each frame it reads what changed (`world.consumeChanges()`) and never writes back.
- `src/input` and `src/ui` hold the controls and the interface.

The engine starts on WebGPU and falls back to WebGL 2. Custom shading is written once in a small dialect (`shaderDialect.ts`) that compiles to both WGSL and GLSL. Forests, houses and grass are instanced, and the shadow map is redrawn only when something that casts a shadow, or the sun, changes.

| Quality | Pixel ratio cap | Terrain triangles | Trees | Shadow map | MSAA | Extras |
| --- | --- | --- | --- | --- | --- | --- |
| Low | 1 | 33k | 50% | 1024 | off | none |
| Medium | 1.25 | 74k | 80% | 2048 | 2x | grass, bloom |
| High | 1.5 | 295k | 100% | 4096 | 4x | more grass, bloom, tilt-shift |
| Ultra | 2 | 295k | 100% | 4096 | 4x | most grass, SSAO, bloom, tilt-shift |

Automatic lowers quality when the frame rate stays under 48 FPS.

## Test it

```bash
npm test
```

The browser scripts need Playwright and Chromium, which are not in `package.json`.

- `node scripts/smoke.mjs webgl|webgpu [play|quality]` plays the game headlessly. Set `DIST=dist` to test a build.
- `node scripts/shot.mjs webgl|webgpu <folder> [quality] [poses]` takes screenshots.
- `node scripts/cpu.mjs` times the JavaScript cost of idling and sculpting.

## Limitations

- **Frame rate on a real GPU has not been measured.** Development used a software renderer. 60 FPS is the target, not a result.
- Only Chromium has been tested. Safari, Firefox and real phones have not.
- Sculpting with the largest brush costs roughly 7 to 16 ms of JavaScript per frame on the test machine, so slower CPUs may drop frames while you do it.
- There is no mana, rival, divine power, win condition, sound, saving or undo.
- Walkers, boats, gulls and turning mill sails cast no shadows. Water reflects the sky but not the island.
- Automatic quality only steps down. Choose a level by hand to go back up.
