import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyBrush } from '../src/sim/brush';
import { Heightfield } from '../src/sim/heightfield';

describe('architecture', () => {
  it('keeps the simulation free of rendering and DOM code', () => {
    for (const f of readdirSync('src/sim')) {
      const src = readFileSync(`src/sim/${f}`, 'utf8');
      expect(src, f).not.toMatch(/babylon|\.\.\/render|\bdocument\.|\bwindow\./);
    }
  });
});

describe('heightfield', () => {
  it('measures signed distance to the shore', () => {
    const hf = new Heightfield(65, 16);
    for (let z = 0; z < 65; z++) for (let x = 0; x < 65; x++) hf.h[z * 65 + x] = hf.worldX(x);
    hf.updateShore();
    expect(hf.shoreAt(-3, 0)).toBeCloseTo(3, 0);
    expect(hf.shoreAt(3, 0)).toBeCloseTo(-3, 0);
  });

  it('raycasts onto terrain and sea', () => {
    const hf = new Heightfield(65, 16);
    hf.h.fill(2);
    const hit = hf.raycast(0, 20, 0, 0, -1, 0)!;
    expect(hit[1]).toBeCloseTo(2, 2);
    hf.h.fill(-3);
    expect(hf.raycast(0, 20, 0, 0, -1, 0)![1]).toBe(0);
    expect(hf.raycast(0, 20, 0, 0, 1, 0)).toBeNull();
  });
});

describe('brush', () => {
  it('raises, lowers and levels only within its radius', () => {
    const hf = new Heightfield(129, 32);
    hf.h.fill(1);
    applyBrush(hf, 'raise', 0, 0, 3, 0.5, 0);
    expect(hf.heightAt(0, 0)).toBeGreaterThan(1.5);
    expect(hf.heightAt(6, 0)).toBe(1);
    applyBrush(hf, 'lower', 0, 0, 3, 2, 0);
    expect(hf.heightAt(0, 0)).toBeLessThan(0);
    for (let i = 0; i < 40; i++) applyBrush(hf, 'level', 0, 0, 3, 0.1, 2);
    expect(hf.heightAt(0, 0)).toBeCloseTo(2, 1);
    expect(applyBrush(hf, 'raise', 15, 0, 3, 1, 0)).toBeNull();
  });
});
