import { describe, expect, it } from 'vitest';
import { POWERS, TIDE_PERIOD } from '../src/sim/contest';
import { findForms, survey } from '../src/sim/landforms';
import { World } from '../src/sim/world';

const match = () => { const w = new World(1989, true, 1); return { w, c: w.contest! }; };
const run = (w: World, seconds: number) => { for (let t = 0; t < seconds; t += 0.05) w.update(0.0501); };
const volume = (w: World) => w.hf.h.reduce((a, b) => a + b, 0) * w.hf.cell ** 2;

describe('contest', () => {
  it('starts two peoples level and apart, and leaves free shaping without a contest', () => {
    const { c } = match(), [a, b] = [c.settlements(0), c.settlements(1)];
    expect(a.length).toBeGreaterThan(2);
    expect(b.length).toBe(a.length);
    expect(Math.hypot(a[0].x - b[0].x, a[0].z - b[0].z)).toBeGreaterThan(13);
    expect(new World(1989).contest).toBeNull();
  });

  it('conserves earth: digging pays for raising, and raising stops when silt runs out', () => {
    const { w, c } = match(), s = c.settlements(0)[0], me = c.people[0], x = s.x + 5, z = s.z;
    const v0 = volume(w), silt0 = me.silt;
    w.beginStroke(x, z);
    for (let i = 0; i < 8; i++) c.shape(0, 'lower', x, z, 3, 0.05);
    expect(me.silt - silt0).toBeCloseTo(v0 - volume(w), 0);
    let raised = true;
    for (let i = 0; i < 600 && raised; i++) raised = c.shape(0, 'raise', x, z, 3, 0.05);
    expect(raised).toBe(false);
    expect(me.silt).toBe(0);
  });

  it('lets each people shape only the land it lives beside', () => {
    const { c } = match(), foe = c.settlements(1)[0];
    expect(c.shape(0, 'lower', foe.x, foe.z, 3, 0.05)).toBe(false);
    expect(c.shape(1, 'lower', foe.x, foe.z, 1.5, 0.05)).toBe(true);
  });

  it('floods higher every cycle and drowns what lies below', () => {
    const { w, c } = match(), first = c.tide.high, s = c.settlements(0)[0];
    s.y = -1;
    run(w, 3);
    expect(w.settlements).not.toContain(s);
    let top = -9;
    for (let t = 0; t < TIDE_PERIOD * 2 && c.winner === null; t += 0.05) { w.update(0.0501); top = Math.max(top, w.hf.sea); }
    expect(c.tide.high).toBeGreaterThan(first);
    expect(top).toBeGreaterThan(first);
  });

  it('grants a power for a sculpted landform and removes it when the land changes', () => {
    const { w, c } = match(), s = c.settlements(0)[0];
    delete c.people[0].forms.lagoon;
    expect(c.blocked(0, 'lagoon')).toBe('form');
    c.people[0].faith = 200;
    // A pit below the sea, ringed by dry land, beside the player's homes.
    const dig = (depth: number) => {
      const r = w.hf.rectAround(s.x, s.z, 6);
      for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) {
        const d = Math.hypot(w.hf.worldX(x) - s.x, w.hf.worldX(z) - s.z - 3);
        if (d < 2.6) w.hf.h[z * w.hf.n + x] = depth;
      }
    };
    const h0 = w.hf.heightAt(s.x, s.z + 3);
    expect(h0).toBeGreaterThan(0.5);
    dig(-1.5);
    expect(findForms('lagoon', survey(w.hf), w.mean, () => 0).some((f) => Math.hypot(f.x - s.x, f.z - s.z) < 12)).toBe(true);
    dig(2);
    expect(findForms('lagoon', survey(w.hf), w.mean, () => 0).some((f) => Math.hypot(f.x - s.x, f.z - s.z) < 12)).toBe(false);
  });

  it('charges faith, and refuses a power without its landform', () => {
    const { c } = match(), foe = c.settlements(1)[0], me = c.people[0];
    me.faith = 200;
    delete me.forms.peak;
    expect(c.cast(0, 'peak', foe.x, foe.z)).toBe(false);
    me.forms.peak = { kind: 'peak', x: 0, z: 0, y: 9, rank: 2 };
    expect(c.cast(0, 'peak', foe.x, foe.z)).toBe(true);
    expect(me.faith).toBe(200 - POWERS.peak.cost);
  });

  it('marches bands to the banner and wins when the last rival dwelling falls', () => {
    const { w, c } = match(), foe = c.settlements(1)[0];
    for (const s of c.settlements(1)) if (s !== foe) w.removeSettlement(s);
    foe.pop = 1;
    c.setBanner(0, { x: foe.x, z: foe.z });
    for (let t = 0; t < 150 && c.winner === null; t += 0.05) {
      foe.pop = Math.min(foe.pop, 2);
      for (const s of c.settlements(0)) s.pop = Math.max(s.pop, 12);
      for (const s of c.settlements(1)) if (s !== foe) w.removeSettlement(s);
      w.settlers = [];
      w.update(0.0501);
    }
    expect(c.winner).toBe(0);
  });
});
