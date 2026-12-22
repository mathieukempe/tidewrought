import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { Noise, lerp } from '../sim/noise';
import { Rng } from '../sim/rng';
import { hexLinear } from './shaderDialect';
import type { RGB, V3 } from './geoBuilder';

class Soft {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  v(p: V3, n: V3, c: RGB, k = 1): number {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p);
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    this.col.push(c[0] * k, c[1] * k, c[2] * k, 1);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  mesh(name: string, scene: Scene): Mesh {
    const m = new Mesh(name, scene), vd = new VertexData();
    vd.positions = this.pos; vd.normals = this.nor; vd.colors = this.col; vd.indices = this.idx;
    vd.applyToMesh(m);
    m.isPickable = false;
    return m;
  }
  trunk(h: number, r: number, colour: RGB, sides = 5): void {
    const base: number[] = [], top: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, n: V3 = [Math.cos(a), 0, Math.sin(a)];
      base.push(this.v([n[0] * r * 1.35, -0.12, n[2] * r * 1.35], n, colour, 0.6));
      top.push(this.v([n[0] * r * 0.7, h, n[2] * r * 0.7], n, colour, 0.8));
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.tri(base[i], base[j], top[i]);
      this.tri(base[j], top[j], top[i]);
    }
  }
}

/** Layered fir: star-shaped skirts whose tips droop and catch the light. */
export function createConifer(scene: Scene, seed: number): Mesh {
  const s = new Soft(), rng = new Rng(seed);
  s.trunk(0.35, 0.05, hexLinear('#5d4632'));
  const dark = hexLinear('#1f3f2c'), light = hexLinear('#5b8a4c');
  const tiers = 6, height = 1.42;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = 0.2 + f * (height - 0.42), r = lerp(0.4, 0.1, Math.pow(f, 0.85)) * rng.range(0.92, 1.08), rise = lerp(0.42, 0.3, f);
    const pts = t < 4 ? 8 : 6, spin = rng.range(0, 6.28);
    const apex = s.v([0, y + rise, 0], [0, 1, 0], light, lerp(0.42, 0.9, f));
    const ring: number[] = [];
    for (let i = 0; i < pts * 2; i++) {
      const tip = i % 2 === 0, a = spin + (i / (pts * 2)) * Math.PI * 2;
      const rr = tip ? r * rng.range(0.9, 1.12) : r * 0.6;
      const n: V3 = [Math.cos(a), 0.75, Math.sin(a)];
      ring.push(s.v([Math.cos(a) * rr, y + (tip ? -0.045 : 0.035), Math.sin(a) * rr], n, tip ? light : dark, tip ? lerp(0.78, 1.15, f) : 0.95));
    }
    const under = s.v([0, y + 0.07, 0], [0, -1, 0], dark, 0.35);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      s.tri(apex, ring[i], ring[j]);
      s.tri(under, ring[j], ring[i]);
    }
  }
  return s.mesh(`conifer${seed}`, scene);
}

function icosphere(level: number): { v: V3[]; f: [number, number, number][] } {
  const t = (1 + Math.sqrt(5)) / 2;
  let v: V3[] = ([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]] as V3[])
    .map((p) => { const l = Math.hypot(...p); return [p[0] / l, p[1] / l, p[2] / l]; });
  let f: [number, number, number][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < level; k++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let i = cache.get(key);
      if (i === undefined) {
        const p: V3 = [v[a][0] + v[b][0], v[a][1] + v[b][1], v[a][2] + v[b][2]], l = Math.hypot(...p);
        i = v.push([p[0] / l, p[1] / l, p[2] / l]) - 1;
        cache.set(key, i);
      }
      return i;
    };
    f = f.flatMap(([a, b, c]) => {
      const x = mid(a, b), y = mid(b, c), z = mid(c, a);
      return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]] as [number, number, number][];
    });
  }
  return { v, f };
}

/** Rounded crown from overlapping lumpy clusters. Normals blend cluster and crown for soft light. */
export function createBroadleaf(scene: Scene, seed: number, shrub = false): Mesh {
  const s = new Soft(), rng = new Rng(seed), noise = new Noise(seed);
  if (!shrub) s.trunk(0.55, 0.055, hexLinear('#6b5138'));
  const dark = hexLinear('#33492a'), light = hexLinear('#86a152');
  const centre: V3 = shrub ? [0, 0.12, 0] : [0, 0.78, 0];
  const R = shrub ? 0.2 : 0.4;
  const blobs: [V3, number][] = [[centre, R * 0.86]];
  const extra = shrub ? 2 : 4;
  for (let i = 0; i < extra; i++) {
    const a = (i / extra) * Math.PI * 2 + rng.range(-0.4, 0.4), d = R * rng.range(0.55, 0.72);
    blobs.push([[centre[0] + Math.cos(a) * d, centre[1] + rng.range(-0.18, 0.22) * R * 1.6, centre[2] + Math.sin(a) * d], R * rng.range(0.5, 0.66)]);
  }
  const ico = icosphere(1);
  for (const [c, r] of blobs) {
    const base = ico.v.map((p) => {
      const k = 1 + noise.at(p[0] * 2.6 + c[0] * 9 + 20, p[1] * 2.6 + p[2] * 3.1 + 20) * 0.34;
      const q: V3 = [c[0] + p[0] * r * k, c[1] + p[1] * r * k * 0.9, c[2] + p[2] * r * k];
      const out: V3 = [q[0] - centre[0], q[1] - centre[1] + 0.12, q[2] - centre[2]];
      const depth = Math.min(1, Math.hypot(...out) / (R * 1.35));
      const up = Math.min(1, Math.max(0, 0.5 + (q[1] - centre[1]) / (R * 2)));
      const m = up * 0.75 + depth * 0.25;
      const col: RGB = [lerp(dark[0], light[0], m), lerp(dark[1], light[1], m), lerp(dark[2], light[2], m)];
      return s.v(q, [p[0] * 0.65 + out[0] * 1.4, p[1] * 0.65 + out[1] * 1.4 + 0.1, p[2] * 0.65 + out[2] * 1.4], col, 0.5 + 0.5 * depth * (0.55 + 0.45 * up));
    });
    for (const [a, b, d] of ico.f) s.tri(base[a], base[d], base[b]);
  }
  return s.mesh(`broadleaf${seed}`, scene);
}

/** Flat-shaded boulder. */
export function createRock(scene: Scene, seed: number): Mesh {
  const s = new Soft(), noise = new Noise(seed), ico = icosphere(1);
  const p = ico.v.map((v): V3 => {
    const k = 0.82 + noise.at(v[0] * 1.7 + 5, v[1] * 1.7 + v[2] * 2.3) * 0.55;
    return [v[0] * k, Math.max(-0.5, v[1] * k), v[2] * k];
  });
  const c = hexLinear('#a39885');
  for (const [a, b, d] of ico.f) {
    const A = p[a], B = p[b], D = p[d];
    const n: V3 = [
      (B[1] - A[1]) * (D[2] - A[2]) - (B[2] - A[2]) * (D[1] - A[1]),
      (B[2] - A[2]) * (D[0] - A[0]) - (B[0] - A[0]) * (D[2] - A[2]),
      (B[0] - A[0]) * (D[1] - A[1]) - (B[1] - A[1]) * (D[0] - A[0])];
    const k = 0.75 + 0.35 * Math.max(0, (A[1] + B[1] + D[1]) / 3 + 0.4);
    // Icosphere faces are counter-clockwise; Babylon's front faces are clockwise.
    s.tri(s.v(A, n, c, k), s.v(D, n, c, k), s.v(B, n, c, k));
  }
  return s.mesh(`rock${seed}`, scene);
}

/** Grass tuft: a few curved blades, dark at the root so they settle into the ground. */
export function createTuft(scene: Scene): Mesh {
  const s = new Soft(), rng = new Rng(4), root = hexLinear('#5c7540'), tip = hexLinear('#a8b86a');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng.range(-0.3, 0.3), w = 0.016, h = rng.range(0.09, 0.16), lean = rng.range(0.03, 0.08);
    const dx = Math.cos(a), dz = Math.sin(a), ox = dx * 0.03, oz = dz * 0.03;
    const p = s.v([ox - dz * w, -0.02, oz + dx * w], [dx * 0.3, 1, dz * 0.3], root);
    const q = s.v([ox + dz * w, -0.02, oz - dx * w], [dx * 0.3, 1, dz * 0.3], root);
    const t = s.v([ox + dx * lean, h, oz + dz * lean], [dx * 0.3, 1, dz * 0.3], tip);
    s.tri(p, q, t);
  }
  return s.mesh('tuft', scene);
}
