import { expect, test } from 'vitest';
import { AutoQuality } from '../src/render/quality';

const drops = (frames: number[]) => {
  let n = 0;
  const auto = new AutoQuality(() => n++);
  for (const dt of frames) auto.frame(dt);
  return n;
};
const run = (count: number, dt: number) => new Array<number>(count).fill(dt);

test('steady 60 FPS never lowers quality, even with an occasional stall', () => {
  expect(drops([...run(600, 1 / 60), 2, ...run(600, 1 / 60)])).toBe(0);
});

test('sustained slowness lowers quality, however slow the machine is', () => {
  expect(drops(run(300, 1 / 30))).toBeGreaterThan(0);
  expect(drops(run(20, 0.8))).toBeGreaterThan(0);
});
