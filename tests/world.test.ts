import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/sim/heightfield';
import { findPath } from '../src/sim/paths';
import { CAPACITY, World } from '../src/sim/world';

const run = (w: World, seconds: number) => { for (let t = 0; t < seconds; t += 0.05) w.update(0.05); };

describe('world', () => {
  it('raises land from open sea and moves the shoreline', () => {
    const w = new World(7);
    w.consumeChanges();
    expect(w.hf.heightAt(-41, 41)).toBeLessThan(0);
    w.beginStroke(-41, 41);
    for (let i = 0; i < 120; i++) w.stroke('raise', -41, 41, 5, 0.05);
    w.endStroke();
    expect(w.hf.heightAt(-41, 41)).toBeGreaterThan(0);
    const c = w.consumeChanges();
    expect(c.shore).toBe(true);
    expect(c.terrain).not.toBeNull();
    expect(w.consumeChanges().terrain).toBeNull();
  });

  it('destroys dwellings and trees when their ground sinks', () => {
    const w = new World(7), s = w.settlements[0], n = w.settlements.length, trees = w.stats().trees;
    w.beginStroke(s.x, s.z);
    for (let i = 0; i < 80; i++) w.stroke('lower', s.x, s.z, 6, 0.05);
    expect(w.settlements).not.toContain(s);
    expect(w.settlements.length).toBeLessThan(n);
    expect(w.stats().trees).toBeLessThan(trees);
  });

  it('rewards levelled ground with greater building potential', () => {
    const w = new World(7), s = w.settlements.find((v) => v.potential < 3)!;
    w.beginStroke(s.x, s.z);
    for (let i = 0; i < 120; i++) w.stroke('level', s.x, s.z, 7, 0.05);
    w.endStroke();
    expect(s.potential).toBe(3);
  });

  it('grows population within capacity over time', () => {
    const w = new World(7), before = w.stats().followers;
    run(w, 90);
    expect(w.stats().followers).toBeGreaterThan(before);
    for (const s of w.settlements) expect(s.pop).toBeLessThanOrEqual(CAPACITY[s.level] * 1.1);
  });

  it('routes roads around water', () => {
    const w = new World(7);
    for (const road of w.roads) for (const [x, z] of road) expect(w.hf.heightAt(x, z)).toBeGreaterThan(-0.1);
    const hf = new Heightfield(97, 96);
    hf.h.fill(-1);
    expect(findPath(hf, [-20, 0], [20, 0])).toBeNull();
  });
});
