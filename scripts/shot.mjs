// Renders named camera poses headlessly: node scripts/shot.mjs <webgl|webgpu> <outDir> [quality] [pose,pose]
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './browser.mjs';
const [engine = 'webgl', out = 'artifacts', quality = 'high', only = ''] = process.argv.slice(2);
const POSES = {
  hero: { hour: 9.2 },
  village: { hour: 9.6, village: true, radius: 17, beta: 1.05 },
  coast: { hour: 11, coast: true, radius: 26, beta: 1.0 },
  peak: { hour: 16.8, peak: true, radius: 40, beta: 1.12 },
  dusk: { hour: 18.6, village: true, radius: 24, beta: 1.12 },
  night: { hour: 22, village: true, radius: 26, beta: 1.0 },
  horizon: { hour: 17.6, radius: 60, beta: 1.38 },
  top: { hour: 12, radius: 120, beta: 0.25 },
};
mkdirSync(out, { recursive: true });
const { page, problems, frames, canvasPng, close } = await open(engine, `quality=${quality}&seed=${process.env.SEED ?? 1989}`, { width: 1280, height: 720 });
console.log(await page.evaluate(() => window.tidewrought ? `${window.tidewrought.backend} ${JSON.stringify(window.tidewrought.view.drawInfo)} trees ${window.tidewrought.world.trees.length} houses ${window.tidewrought.world.settlements.map(s=>s.level).join('')}` : document.getElementById('status').textContent));
for (const [name, p] of Object.entries(POSES)) {
  if (only && !only.split(',').includes(name)) continue;
  await page.evaluate((p) => {
    const { world: w, view } = window.tidewrought;
    w.hour = p.hour;
    const at = { x: 0, z: 0, alpha: -Math.PI / 2 - 0.55, beta: 0.98, radius: 92 };
    if (p.village) { const s = [...w.settlements].sort((a, b) => b.level - a.level)[0]; at.x = s.x; at.z = s.z; at.alpha = -s.rot + Math.PI / 2 + 0.5; }
    if (p.peak || p.coast) {
      let best = -1e9;
      for (let z = -34; z <= 34; z += 1) for (let x = -34; x <= 34; x += 1) {
        const v = p.peak ? w.hf.heightAt(x, z) : -Math.abs(w.hf.shoreAt(x, z)) * 4 - w.hf.slopeAt(x, z) * 3 - Math.hypot(x - 20, z + 18) * 0.2;
        if (v > best) { best = v; at.x = x; at.z = z; }
      }
      at.alpha = Math.atan2(at.z, at.x) + 0.3;
    }
    if (p.radius) at.radius = p.radius;
    if (p.beta) at.beta = p.beta;
    view.rig.snap(at);
  }, p);
  await frames(5);
  const file = `${out}/${engine}-${name}.png`;
  if (engine === 'webgpu') writeFileSync(file, await canvasPng());
  else await page.screenshot({ path: file });
}
console.log(problems.join('\n') || 'no console problems');
await close();
