import type { Heightfield } from './heightfield';
import { clamp } from './noise';

export type Polyline = [number, number][];

const NAV = 96;

/** A* over a one-unit grid. Steep ground is expensive and water is impassable. */
export function findPath(hf: Heightfield, a: [number, number], b: [number, number]): Polyline | null {
  const cs = hf.size / NAV;
  const toCell = (v: number) => clamp(Math.floor((v + hf.half) / cs), 0, NAV - 1);
  const toWorld = (c: number) => (c + 0.5) * cs - hf.half;
  const start = toCell(a[1]) * NAV + toCell(a[0]), goal = toCell(b[1]) * NAV + toCell(b[0]);
  const gx = goal % NAV, gz = (goal / NAV) | 0;
  const cost = new Float32Array(NAV * NAV).fill(Infinity);
  const from = new Int32Array(NAV * NAV).fill(-1);
  const done = new Uint8Array(NAV * NAV);
  const heap: [number, number][] = [[0, start]];
  cost[start] = 0;
  const push = (f: number, id: number) => {
    let i = heap.push([f, id]) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top[1];
  };
  while (heap.length) {
    const c = pop();
    if (c === goal) break;
    if (done[c]) continue;
    done[c] = 1;
    const x = c % NAV, z = (c / NAV) | 0, y = hf.heightAt(toWorld(x), toWorld(z));
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= NAV || nz >= NAV) continue;
      const k = nz * NAV + nx, y2 = hf.heightAt(toWorld(nx), toWorld(nz));
      if (y2 < hf.sea + 0.12) continue;
      const len = Math.hypot(dx, dz) * cs, slope = Math.abs(y2 - y) / len;
      if (slope > 1.3) continue;
      const g = cost[c] + len * (1 + slope * slope * 14);
      if (g < cost[k]) {
        cost[k] = g;
        from[k] = c;
        push(g + Math.hypot(nx - gx, nz - gz) * cs, k);
      }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const raw: Polyline = [b];
  for (let c = from[goal]; c >= 0 && c !== start; c = from[c]) raw.push([toWorld(c % NAV), toWorld((c / NAV) | 0)]);
  raw.push(a);
  raw.reverse();
  return smooth(smooth(raw));
}

/** One round of Chaikin corner cutting, keeping the endpoints. */
function smooth(p: Polyline): Polyline {
  if (p.length < 3) return p;
  const out: Polyline = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const [ax, az] = p[i], [bx, bz] = p[i + 1];
    out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
  }
  out.push(p[p.length - 1]);
  return out;
}
