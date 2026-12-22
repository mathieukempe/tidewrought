import { describe, expect, it } from 'vitest';
import { World } from '../src/sim/world';

describe('island generation', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = new World(7), b = new World(7), c = new World(8);
    expect(a.hf.h).toEqual(b.hf.h);
    expect(a.trees.length).toBe(b.trees.length);
    expect(a.hf.h).not.toEqual(c.hf.h);
  });

  it.each([1, 7, 42, 1989, 20260, 555])('seed %i yields mountains, sea, forests and villages', (seed) => {
    const w = new World(seed), s = w.stats();
    expect(w.hf.h.reduce((a, b) => Math.max(a, b))).toBeGreaterThan(8);
    expect(w.hf.h.every(Number.isFinite)).toBe(true);
    expect(s.land).toBeGreaterThan(1500);
    expect(s.trees).toBeGreaterThan(1200);
    expect(s.dwellings).toBeGreaterThan(8);
    expect(w.roads.length).toBeGreaterThan(4);
    expect(w.hf.heightAt(-47.9, 0)).toBeLessThan(-4);
  });
});
