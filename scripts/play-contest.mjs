// Plays a contest through the interface: node scripts/play-contest.mjs <webgl|webgpu> [WxH] [shape|powers|end]
// The parts are independent, so they can run side by side. Without one, all run.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { open } from './browser.mjs';
const engine = process.argv[2] ?? 'webgl', [width, height] = (process.argv[3] || '960x620').split('x').map(Number);
const { page, problems, frames, close } = await open(engine, 'mode=ask&quality=low', { width, height });
const part = process.argv[4], runs = (p) => !part || part === p;
const ev = (f, a) => page.evaluate(f, a), step = (m) => console.log(`${engine}: ${m}`);
const shot = async (n) => { if (engine === 'webgl') { mkdirSync('artifacts/p', { recursive: true }); await page.screenshot({ path: `artifacts/p/${n}-${width}.png` }); } };
/** Aim the camera at a spot and click it. */
const clickAt = async (which) => {
  const p = await ev((which) => {
    const t = window.tidewrought, c = t.world.contest, s = c.settlements(which === 'foe' ? 1 : 0)[0], x = s.x + (which === 'beside' ? 4 : 0);
    t.view.rig.snap({ x, z: s.z, radius: 40, beta: 0.7 });
    return { x, z: s.z };
  }, which);
  await frames(3);
  const at = await ev(({ x, z }) => { const { view: v, world: w } = window.tidewrought; return v.project(x, Math.max(w.hf.sea, w.hf.heightAt(x, z)), z); }, p);
  await page.mouse.move(at.x, at.y);
  await frames(2);
  return at;
};
try {
  await page.waitForSelector('#card[open]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('veil')).opacity === '0');
  await shot('card');
  await page.click('#cardYes');
  await page.waitForFunction(() => window.tidewrought.world.contest && document.querySelector('#veil.gone'));
  await frames(3);
  step('the opening card starts a contest');

  if (runs('shape')) {
  await clickAt('beside');
  const before = await ev(() => window.tidewrought.world.contest.people[0].silt);
  await page.keyboard.press('2');
  await page.mouse.down(); await frames(5); await page.mouse.up();
  const dug = await ev(() => window.tidewrought.world.contest.people[0].silt);
  assert.ok(dug > before, `digging fills silt (${before} to ${dug})`);
  await page.keyboard.press('1');
  await page.mouse.down(); await frames(5); await page.mouse.up();
  const spent = await ev(() => window.tidewrought.world.contest.people[0].silt);
  assert.ok(spent < dug, 'raising spends silt');
  step('digging fills the silt store and raising spends it');

  await clickAt('foe');
  await page.mouse.down(); await frames(3); await page.mouse.up();
  assert.match(await page.textContent('#news'), /only shape land close/);
  step('rival land cannot be shaped');
  }

  if (runs('powers')) {
  await ev(() => { const c = window.tidewrought.world.contest; delete c.people[0].forms.caldera; });
  await page.click('[data-aim=caldera]');
  assert.match(await page.textContent('#news'), /needs a caldera/);
  await ev(() => { const p = window.tidewrought.world.contest.people[0]; p.faith = 200; p.forms.grove ??= { kind: 'grove', x: 0, z: 0, y: 2, rank: 1 }; });
  await page.click('[data-aim=grove]');
  await clickAt('foe');
  await page.mouse.down(); await page.mouse.up();
  await frames(3);
  assert.ok(await ev(() => window.tidewrought.world.contest.people[0].faith < 175 && window.tidewrought.world.contest.settlements(1)[0].snare > 0), 'the Wildwood lands on the rival');
  step('a power explains itself when missing and works when ready');

  await page.click('[data-aim=banner]');
  await clickAt('foe');
  await page.mouse.down(); await page.mouse.up();
  assert.ok(await ev(() => !!window.tidewrought.world.contest.people[0].banner));
  // Frames are slow in software, so let the simulation run ahead by itself.
  await ev(() => { for (let i = 0; i < 400; i++) window.tidewrought.world.update(0.0501); });
  assert.ok(await ev(() => window.tidewrought.world.contest.bands.some((b) => b.side === 0)));
  await frames(3);
  await shot('play');
  step('the banner musters a band');

  }

  if (runs('end')) {
  await page.click('#pause');
  const t0 = await ev(() => window.tidewrought.world.contest.time);
  await frames(4);
  assert.equal(await ev(() => window.tidewrought.world.contest.time), t0);
  await page.click('#pause');
  step('pause stops the clock');

  await ev(() => { const w = window.tidewrought.world, c = w.contest; for (const s of c.settlements(1)) w.removeSettlement(s); c.bands = []; w.settlers = []; });
  await page.waitForSelector('#card[open]', { timeout: 30_000 });
  assert.match(await page.textContent('#cardTitle'), /yours/);
  await shot('won');
  await page.click('#cardYes');
  await page.waitForFunction(() => window.tidewrought.world.contest?.stage === 2 && window.tidewrought.world.contest.winner === null);
  await frames(3);
  step('winning leads on to island 2');
  }
  assert.deepEqual(problems, []);
  step('no console errors');
} finally {
  if (problems.length) console.log(problems.slice(0, 5).join('\n---\n'));
  await close();
}
