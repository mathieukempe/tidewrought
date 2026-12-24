# Tidewrought

A miniature god game for the browser. You shape an island by hand, and its people respond to the land you give them. It is a spiritual successor to the 1989 classic *Populous*, with its own name, art and code. Every model, texture and island is generated procedurally; no assets come from any other game.

There are two ways to play. **Contest the island** is a match against a rival people, the Ashfolk. **Shape freely** is the calm sandbox, with no rival, tide or costs.

## The contest

**Earth is conserved.** Digging fills your silt store and raising land spends it. The sea keeps half of whatever you dredge from it. You can shape only land close to your own people.

**The sea is the clock.** It floods and ebbs every 80 seconds, and each flood climbs higher than the last. A beaded line on the ground marks where the next one will reach. Dwellings below it drown. Farms the flood only just washes over give double faith for the next cycle, so building low is a gamble.

**The land is your spellbook.** There is no list of spells to unlock. You hold a power for as long as its landform stands beside your homes, and a bigger landform makes it stronger (ranks I to III).

| Landform | How to get one | Power | Faith | Effect |
| --- | --- | --- | --- | --- |
| Meadow | Level a wide field | Harvest | 45 | Fills your dwellings with people |
| Grove | Keep thick forest standing | Wildwood | 45 | Overgrows rival dwellings and halts them |
| Peak | Raise a summit 6 m above the sea | Thunder | 60 | Rains lightning on one place |
| Lagoon | Dig below the sea, walled off from it | Siren mist | 75 | Turns small dwellings and bands to your side |
| Bay | Carve an inlet with land on most sides | Great wave | 90 | Sweeps away what stands low by the shore |
| Caldera | Hollow out the top of a hill | Eruption | 110 | Throws up a burning mound, and uses up the hollow |

**Your people do the conquering.** Plant your banner and full dwellings send bands to it. They fight what they meet and move into what they take. Villages defend each other, so lone farms fall first. You win when the Ashfolk have nowhere left to live. Each island you win leads to another with a quicker, more devout rival.

## Run it

Needs Node 22 or later.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints. `npm run build` writes a production build to `dist/`, and `npm run preview` serves it.

## Deploy it

`.github/workflows/pages.yml` tests, builds and deploys the default branch to GitHub Pages on every push. To turn it on, set **Settings > Pages > Source** to **GitHub Actions**, then run the workflow once from the **Actions** tab. A private repository needs a paid GitHub plan for Pages, and the site is public either way.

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
| Plant or lift the banner | `4` | Banner button |
| Powers | `5` to `0`, then click a place | Power button, then tap |
| Pause, cancel a power | `P`, `Esc` | Pause button |

Level ground feeds more people in both modes. Flatten land around a dwelling and it can grow into a manor or a keep; sink it and it is lost.

URL options: `?mode=contest|free`, `?engine=webgl|webgpu`, `?quality=low|medium|high|ultra`, `?seed=42`, `?hour=18.5`.

## How it is built

- `src/sim` is the simulation: heightfield, erosion, brush, settlements, walkers and boats. It is plain TypeScript with no Babylon.js import, runs at a fixed 20 Hz and is seeded.
  - `contest.ts` holds the match rules, `landforms.ts` reads the shape of the land and `rival.ts` plays the Ashfolk. The rival follows the same rules as you; only its faith income and speed change with the island.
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
- `node scripts/play-contest.mjs webgl|webgpu [WxH] [shape|powers|end]` plays a contest through the interface.
- `node scripts/contest-shot.mjs webgl|webgpu <folder> [scenes]` photographs each power.
- `npm run duel` plays whole matches of rival against rival to check balance. It needs no browser.
- `node scripts/cpu.mjs` times the JavaScript cost of idling and sculpting.

## Limitations

- **Frame rate on a real GPU has not been measured.** Development used a software renderer. 60 FPS is the target, not a result.
- Only Chromium has been tested. Safari, Firefox and real phones have not.
- Sculpting with the largest brush costs roughly 7 to 16 ms of JavaScript per frame on the test machine, so slower CPUs may drop frames while you do it.
- Contest balance has been tuned by playing the computer against itself, not by people.
- There is no sound, undo or saving mid-match. Only the island you have reached is remembered.
- Walkers, boats, gulls and turning mill sails cast no shadows. Water reflects the sky but not the island.
- Automatic quality only steps down. Choose a level by hand to go back up.
