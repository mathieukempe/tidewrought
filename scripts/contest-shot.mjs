// Pictures of a contest in progress: node scripts/contest-shot.mjs <webgl|webgpu> <outDir> [scene,scene] [quality] [WxH]
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './browser.mjs';
const [engine = 'webgl', out = 'artifacts', only = '', quality = 'medium', size = '1280x720'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const { page, problems, frames, canvasPng, close } = await open(engine, `mode=contest&seed=1989&quality=${quality}`, { width, height });
await page.waitForFunction(() => window.tidewrought.world?.contest);
/** Run the match without drawing, then stage a moment. */
const SCENES = {
  start: { skip: 1 }, flood: { skip: 118, close: 0 }, thunder: { skip: 60, cast: 'peak' }, wave: { skip: 60, cast: 'bay', wait: 1.6 },
  eruption: { skip: 60, cast: 'caldera', wait: 1.4 }, mist: { skip: 60, cast: 'lagoon', wait: 1.2 }, wildwood: { skip: 60, cast: 'grove', wait: 1.5 }, harvest: { skip: 60, cast: 'meadow', wait: 0.8 }, march: { skip: 60, march: true }, late: { late: 1000 },
};
for (const [name, s] of Object.entries(SCENES)) {
  if (only && !only.split(',').includes(name)) continue;
  await page.evaluate((s) => {
    const t = window.tidewrought, w = t.world, c = w.contest;
    const run = (sec) => { for (let i = 0; i < sec * 20; i++) w.update(0.0501); };
    run(s.skip ?? 1);
    // Jump the clock ahead to see what the sea does to the island.
    if (s.late) { c.time = s.late; run(1); t.view.rig.snap({ x: 0, z: 0, radius: 88, beta: 0.95 }); }
    const foe = c.settlements(1)[0], own = c.settlements(0)[0], at = s.cast && s.cast !== 'meadow' ? foe : own;
    if (s.cast) {
      c.people[0].faith = 200;
      c.people[0].forms[s.cast] ??= { kind: s.cast, x: own.x + 6, z: own.z, y: 3, rank: 2 };
      let target = at;
      if (s.cast === 'bay') target = c.settlements(1).reduce((a, b) => (a.y < b.y ? a : b));
      c.cast(0, s.cast, target.x, target.z);
      t.view.onEvents(c.consumeEvents());
      t.view.rig.snap({ x: target.x, z: target.z, radius: 30, beta: 1.02 });
    } else if (s.march) {
      c.setBanner(0, { x: foe.x + 3, z: foe.z }); for (const v of c.settlements(0)) v.pop = 40; run(16);
      const b = c.bands.find((q) => q.side === 0) ?? own; t.view.rig.snap({ x: b.x, z: b.z, radius: 17, beta: 1.0 });
    } else if (s.close !== undefined) t.view.rig.snap({ x: own.x, z: own.z, radius: 34, beta: 1.0 });
  }, s);
  // Let the effect play to its best moment, then freeze it for the picture.
  const from = await page.evaluate(() => window.tidewrought.world.contest.time);
  await page.waitForFunction(([kind, wait, from]) => {
    const t = window.tidewrought, c = t.world.contest;
    const ready = kind === 'peak' ? c.time > from + 1.2 && t.view.scene.meshes.some((m) => /^bolt/.test(m.name) && m.isVisible) : kind === 'bay' ? !c.waves[0] || c.waves[0].gone > c.waves[0].reach * 0.62 : c.time >= from + wait;
    if (ready) document.getElementById('pause').click();
    return ready;
  }, [s.cast, s.cast ? s.wait ?? 0.9 : 0.1, from], { timeout: 60_000 });
  await frames(2);
  const file = `${out}/${engine}-${name}.png`;
  if (engine === 'webgpu') writeFileSync(file, await canvasPng());
  else await page.screenshot({ path: file });
  await page.evaluate(() => document.getElementById('pause').click());
}
console.log(problems.slice(0, 4).join('\n') || 'no console problems');
await close();
