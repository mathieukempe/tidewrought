import type { Heightfield } from './heightfield';

/** Shapes the land can take. Each one is a source of power for the people who live beside it. */
export type FormKind = 'meadow' | 'grove' | 'peak' | 'lagoon' | 'bay' | 'caldera';
export const FORMS: FormKind[] = ['meadow', 'grove', 'peak', 'lagoon', 'bay', 'caldera'];

export interface Form { kind: FormKind; x: number; z: number; y: number; rank: 1 | 2 | 3 }

/** Coarse survey grid: one cell per metre. */
const N = 96;
const STEP = 4;
const at = (x: number, z: number) => z * N + x;
const rankOf = (v: number, a: number, b: number, c: number): 0 | 1 | 2 | 3 => (v >= c ? 3 : v >= b ? 2 : v >= a ? 1 : 0);
const RAYS = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2), Math.sin((i / 12) * Math.PI * 2)]);

/** Heights at cell centres. */
export function survey(hf: Heightfield): Float32Array {
  const s = new Float32Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) s[at(x, z)] = hf.h[(z * STEP + 2) * hf.n + x * STEP + 2];
  return s;
}

/** Keep the best candidates, dropping weaker ones closer than `gap`. */
function thin(list: (Form & { score: number })[], gap: number): Form[] {
  list.sort((a, b) => b.score - a.score);
  const out: Form[] = [];
  for (const { score: _, ...f } of list) if (out.every((o) => Math.hypot(o.x - f.x, o.z - f.z) > gap)) out.push(f);
  return out;
}

/** Find every landform of one kind. `sea` is the mean sea level, so the swing of a tide does not flicker powers. */
export function findForms(kind: FormKind, h: Float32Array, sea: number, trees: (x: number, z: number, r: number) => number): Form[] {
  const found: (Form & { score: number })[] = [];
  const add = (x: number, z: number, rank: 0 | 1 | 2 | 3, score: number) => {
    if (rank) found.push({ kind, x: x + 0.5 - N / 2, z: z + 0.5 - N / 2, y: Math.max(sea, h[at(x, z)]), rank, score });
  };
  if (kind === 'lagoon') {
    const sheltered = lakes(h, sea);
    for (const lake of sheltered) {
      const deep = lake.reduce((a, b) => (h[b] < h[a] ? b : a));
      add(deep % N, (deep / N) | 0, rankOf(lake.length, 10, 28, 60), lake.length);
    }
    return thin(found, 5);
  }
  for (let z = 6; z < N - 6; z++) for (let x = 6; x < N - 6; x++) {
    const y = h[at(x, z)], up = y - sea;
    if (kind === 'peak') {
      if (up < 6) continue;
      let top = true;
      for (let j = -6; j <= 6 && top; j++) for (let i = -6; i <= 6; i++) if (h[at(x + i, z + j)] > y) { top = false; break; }
      if (top) add(x, z, rankOf(up, 6, 9, 12), up);
    } else if (kind === 'caldera') {
      if (up < 2.5) continue;
      if (h[at(x - 1, z)] < y || h[at(x + 1, z)] < y || h[at(x, z - 1)] < y || h[at(x, z + 1)] < y) continue;
      let rim = Infinity;
      for (const [dx, dz] of RAYS) {
        let hi = -Infinity;
        for (let r = 1; r <= 5; r++) hi = Math.max(hi, h[at(Math.round(x + dx * r), Math.round(z + dz * r))]);
        rim = Math.min(rim, hi - y);
      }
      add(x, z, rankOf(rim, 0.7, 1.6, 2.6), rim);
    } else if (kind === 'meadow') {
      if (up < 0.4 || up > 9) continue;
      const level = (k: number) => {
        let lo = Infinity, hi = -Infinity;
        for (let j = -k; j <= k; j++) for (let i = -k; i <= k; i++) {
          const v = h[Math.min(N - 1, Math.max(0, z + j)) * N + Math.min(N - 1, Math.max(0, x + i))];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          if (hi - lo > 0.75) return 9;
        }
        return hi - lo;
      };
      const a = level(3);
      if (a > 0.75) continue;
      const b = level(5) <= 0.75, c = b && level(7) <= 0.75;
      add(x, z, c ? 3 : b ? 2 : 1, (c ? 3 : b ? 2 : 1) - a);
    } else if (kind === 'grove') {
      // Every third cell is enough for something ten metres wide.
      if (x % 3 || z % 3 || up < 0.3) continue;
      const n = trees(x + 0.5 - N / 2, z + 0.5 - N / 2, 4.5);
      add(x, z, rankOf(n, 110, 190, 260), n);
    } else if (kind === 'bay') {
      if (up > -0.35) continue;
      let walls = 0;
      for (const [dx, dz] of RAYS) for (let r = 1; r <= 8; r++) {
        const qx = Math.round(x + dx * r), qz = Math.round(z + dz * r);
        if (qx < 0 || qz < 0 || qx >= N || qz >= N) break;
        if (h[at(qx, qz)] > sea + 0.1) { walls++; break; }
      }
      // Fully ringed water is a lagoon instead.
      if (walls < 12) add(x, z, rankOf(walls, 9, 10, 11), walls - up * 0.1);
    }
  }
  return thin(found, kind === 'meadow' ? 9 : kind === 'bay' ? 12 : kind === 'grove' ? 10 : 7);
}

/** Bodies of water that the open sea cannot reach. */
function lakes(h: Float32Array, sea: number): number[][] {
  const seen = new Uint8Array(N * N), out: number[][] = [];
  const flood = (start: number[]) => {
    const body: number[] = [], stack = [...start];
    while (stack.length) {
      const c = stack.pop()!;
      if (seen[c] || h[c] > sea) continue;
      seen[c] = 1;
      body.push(c);
      const x = c % N, z = (c / N) | 0;
      if (x > 0) stack.push(c - 1);
      if (x < N - 1) stack.push(c + 1);
      if (z > 0) stack.push(c - N);
      if (z < N - 1) stack.push(c + N);
    }
    return body;
  };
  const edge: number[] = [];
  for (let i = 0; i < N; i++) edge.push(at(i, 0), at(i, N - 1), at(0, i), at(N - 1, i));
  flood(edge);
  for (let c = 0; c < N * N; c++) if (!seen[c] && h[c] <= sea) out.push(flood([c]));
  return out;
}
