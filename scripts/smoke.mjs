// Plays the game headlessly on one backend: node scripts/smoke.mjs <webgl|webgpu> [play|quality]
// Without a part, runs both. Set DIST=dist to test the production build instead of the dev server.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './browser.mjs';
const engine = process.argv[2] ?? 'webgl';
const part = process.argv[3];
const { page, problems, frames, canvasPng, close } = await open(engine, 'quality=low&seed=7', { width: 640, height: 400 });
const ev = (f, a) => page.evaluate(f, a);
const step = (m) => console.log(`${engine}: ${m}`);
try {
  assert.equal(await ev(() => window.tidewrought.backend), engine);
  step('booted on the requested backend');

  if (part !== 'quality') {
  const at = () => ev(() => { const b = window.tidewrought.controls.brush; return { ...b, h: window.tidewrought.world.hf.heightAt(b.x, b.z) }; });
  const sculpt = async (key, x, y) => {
    await page.keyboard.press(key);
    await page.mouse.move(x, y);
    await frames(2);
    const a = await at();
    assert.ok(a.visible, 'brush is shown under the cursor');
    await page.mouse.down();
    await frames(8);
    const b = await ev(({ x, z }) => window.tidewrought.world.hf.heightAt(x, z), a);
    return { before: a.h, after: b };
  };
  const up = await sculpt('1', 320, 170);
  mkdirSync('artifacts', { recursive: true });
  writeFileSync(`artifacts/smoke-${engine}-brush.png`, await canvasPng());
  await page.mouse.up();
  assert.ok(up.after > up.before + 0.2, `raise ${JSON.stringify(up)}`);
  const down = await sculpt('2', 320, 170);
  await page.mouse.up();
  assert.ok(down.after < down.before - 0.2, `lower ${JSON.stringify(down)}`);
  step('raise and lower change the land');

  const goal = () => ev(() => ({ ...window.tidewrought.view.rig.goal }));
  const g0 = await goal();
  await page.mouse.move(300, 200); await page.mouse.down({ button: 'right' }); await page.mouse.move(380, 180); await page.mouse.up({ button: 'right' });
  const g1 = await goal();
  assert.notEqual(g1.alpha, g0.alpha); assert.notEqual(g1.beta, g0.beta);
  await page.mouse.wheel(0, -400);
  await page.waitForFunction((r) => window.tidewrought.view.rig.goal.radius < r, g1.radius);
  await page.keyboard.down('KeyD'); await frames(4); await page.keyboard.up('KeyD');
  const g2 = await goal();
  assert.notEqual(g2.x, g1.x);
  step('orbit, zoom and pan move the camera');
  }

  if (part !== 'play') {
  for (const q of ['medium', 'high', 'ultra', 'low']) {
    await ev((v) => { const s = document.getElementById('quality'); s.value = v; s.dispatchEvent(new Event('change')); }, q);
    await frames(3);
    const lum = await ev(() => new Promise((r) => {
      const { engine } = window.tidewrought;
      engine.onEndFrameObservable.addOnce(() => {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const x = c.getContext('2d'); x.drawImage(engine.getRenderingCanvas(), 0, 0, 32, 32);
        const d = x.getImageData(0, 0, 32, 32).data; let lo = 255, hi = 0;
        for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i + 1]); hi = Math.max(hi, d[i + 1]); }
        r(hi - lo);
      });
    }));
    assert.ok(lum > 50, `${q} renders a picture (contrast ${lum})`);
    step(`${q} quality renders`);
  }

  await ev(() => { document.getElementById('seed').value = '42'; document.getElementById('island').requestSubmit(); });
  await page.waitForFunction(() => window.tidewrought.world.seed === 42);
  await frames(3);
  step('a new island loads');
  }
  assert.deepEqual(problems, []);
  step('no console errors');
} finally {
  if (problems.length) console.log(problems.slice(0, 5).join('\n---\n'));
  await close();
}
