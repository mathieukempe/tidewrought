import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { hash2 } from '../sim/rng';
import { hexLinear } from './shaderDialect';

export type V3 = [number, number, number];
export type RGB = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Accumulates vertex-coloured geometry. Faces are oriented automatically: `out` is any point
 * the face should look away from.
 */
export class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  private frame: { x: number; y: number; z: number; r: number } = { x: 0, y: 0, z: 0, r: 0 };
  private n = 0;

  at(x: number, y: number, z: number, r = 0): this {
    this.frame = { x, y, z, r };
    return this;
  }

  private place(p: V3): V3 {
    const { x, y, z, r } = this.frame, c = Math.cos(r), s = Math.sin(r);
    return [p[0] * c + p[2] * s + x, p[1] + y, -p[0] * s + p[2] * c + z];
  }

  private shade(hex: string | RGB, jitter: number): RGB {
    const c = typeof hex === 'string' ? hexLinear(hex) : hex;
    const k = 1 + (hash2(this.n++, 17) - 0.5) * jitter;
    return [c[0] * k, c[1] * k, c[2] * k];
  }

  /** Flat polygon (fan). `inside` is a local-space point behind the face. */
  face(pts: V3[], colour: string | RGB, inside: V3 = [0, 0, 0], jitter = 0.16, shadeLow = 1): this {
    const w = pts.map((p) => this.place(p)), o = this.place(inside);
    let n = unit(cross(sub(w[1], w[0]), sub(w[2], w[0])));
    const mid = sub(w[0], o);
    const flip = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0;
    if (flip) n = [-n[0], -n[1], -n[2]];
    const c = this.shade(colour, jitter), base = this.pos.length / 3;
    const lo = Math.min(...w.map((p) => p[1])), hi = Math.max(...w.map((p) => p[1]));
    for (const p of w) {
      const k = hi - lo > 0.01 ? shadeLow + (1 - shadeLow) * ((p[1] - lo) / (hi - lo)) : 1;
      this.pos.push(...p);
      this.nor.push(...n);
      this.col.push(c[0] * k, c[1] * k, c[2] * k, 1);
    }
    // Babylon is left-handed with clockwise front faces, hence the reversed winding.
    for (let i = 1; i < w.length - 1; i++) this.idx.push(base, ...(flip ? [base + i, base + i + 1] : [base + i + 1, base + i]));
    return this;
  }

  /** Axis-aligned box in the current frame, centred on x/z, sitting on y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, colour: string | RGB, jitter = 0.16, shadeLow = 1): this {
    const x0 = x - w / 2, x1 = x + w / 2, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2, o: V3 = [x, y + h / 2, z];
    const c = this.shade(colour, jitter);
    this.face([[x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1]], c, o, 0, shadeLow);
    this.face([[x0, y, z0], [x1, y, z0], [x1, y1, z0], [x0, y1, z0]], c, o, 0, shadeLow);
    this.face([[x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0]], c, o, 0, shadeLow);
    this.face([[x1, y, z0], [x1, y, z1], [x1, y1, z1], [x1, y1, z0]], c, o, 0, shadeLow);
    this.face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], c, o, 0);
    return this;
  }

  /** Slanted beam between two points. */
  beam(a: V3, b: V3, t: number, colour: string): this {
    const d = unit(sub(b, a));
    const up: V3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const s = unit(cross(d, up)), u = cross(s, d), h = t / 2;
    const ring = (p: V3): V3[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [
      p[0] + (s[0] * i + u[0] * j) * h, p[1] + (s[1] * i + u[1] * j) * h, p[2] + (s[2] * i + u[2] * j) * h]);
    const A = ring(a), B = ring(b), o: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const c = this.shade(colour, 0.2);
    for (let i = 0; i < 4; i++) this.face([A[i], A[(i + 1) % 4], B[(i + 1) % 4], B[i]], c, o, 0);
    this.face(A, c, o, 0);
    this.face(B, c, o, 0);
    return this;
  }

  /** Tapered cylinder or cone (r1 = 0) with flat facets. */
  drum(x: number, y: number, z: number, r0: number, r1: number, h: number, sides: number, colour: string | RGB, jitter = 0.16, shadeLow = 1, cap = true): this {
    const p = (i: number, r: number, yy: number): V3 => {
      const a = (i / sides) * Math.PI * 2;
      return [x + Math.cos(a) * r, yy, z + Math.sin(a) * r];
    };
    const o: V3 = [x, y + h * 0.3, z];
    for (let i = 0; i < sides; i++) {
      const pts = r1 > 0.001 ? [p(i, r0, y), p(i + 1, r0, y), p(i + 1, r1, y + h), p(i, r1, y + h)] : [p(i, r0, y), p(i + 1, r0, y), [x, y + h, z] as V3];
      this.face(pts, colour, o, jitter, shadeLow);
    }
    if (cap && r1 > 0.001) this.face(Array.from({ length: sides }, (_, i) => p(i, r1, y + h)), colour, o, jitter);
    return this;
  }

  /**
   * Gabled roof built from overlapping courses of shingles. The ridge runs along local x.
   */
  gable(x: number, y: number, z: number, len: number, span: number, rise: number, rows: number, colour: string, thick = 0.035): this {
    const half = span / 2, tiles = Math.max(4, Math.round(len / 0.11));
    for (const side of [-1, 1]) {
      for (let r = 0; r < rows; r++) {
        const t0 = r / rows, t1 = Math.min(1, (r + 1.25) / rows);
        const za = z + side * half * (1 - t0), zb = z + side * half * (1 - t1);
        const ya = y + rise * t0, yb = y + rise * t1;
        for (let i = 0; i < tiles; i++) {
          const jag = (hash2(i, r * 7 + side) - 0.5) * 0.022;
          const xa = x - len / 2 + (i / tiles) * len, xb = xa + len / tiles;
          const o: V3 = [x, y - rise, z];
          const zf = za + side * jag, top = thick;
          const c = this.shade(colour, 0.42);
          this.face([[xa, ya + top, zf], [xb, ya + top, zf], [xb, yb + top * 0.35, zb], [xa, yb + top * 0.35, zb]], c, o, 0, 0.94);
          this.face([[xa, ya - 0.01, zf], [xb, ya - 0.01, zf], [xb, ya + top, zf], [xa, ya + top, zf]], [c[0] * 0.55, c[1] * 0.55, c[2] * 0.55], o, 0);
        }
      }
      // underside and verge boards
      this.face([[x - len / 2, y - 0.012, z + side * half], [x + len / 2, y - 0.012, z + side * half], [x + len / 2, y + rise - 0.012, z], [x - len / 2, y + rise - 0.012, z]], '#4a3a2c', [x, y + rise * 3, z], 0);
      for (const e of [-1, 1]) {
        this.beam([x + e * (len / 2), y, z + side * half], [x + e * (len / 2), y + rise + 0.02, z], 0.04, '#5b4431');
      }
    }
    for (let i = 0; i < tiles; i += 2) {
      this.box(x - len / 2 + ((i + 1) / tiles) * len, y + rise + thick * 0.2, z, (len / tiles) * 2.02, 0.045, 0.075, colour, 0.3);
    }
    return this;
  }

  /** Triangular end wall under a gable. */
  gableWall(x: number, y: number, z: number, span: number, rise: number, colour: string, facing: 1 | -1): this {
    return this.face([[x, y, z - span / 2], [x, y, z + span / 2], [x, y + rise, z]], colour, [x - facing, y, z], 0.05);
  }

  mesh(name: string, scene: Scene): Mesh {
    const m = new Mesh(name, scene), vd = new VertexData();
    vd.positions = this.pos;
    vd.normals = this.nor;
    vd.colors = this.col;
    vd.indices = this.idx;
    vd.applyToMesh(m);
    m.isPickable = false;
    return m;
  }
}
