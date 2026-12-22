import { clamp } from './noise';

/** Inclusive rectangle in grid coordinates. */
export interface Rect { x0: number; z0: number; x1: number; z1: number }

const min = Math.min;

export const unionRect = (a: Rect | null, b: Rect): Rect =>
  a
    ? { x0: Math.min(a.x0, b.x0), z0: Math.min(a.z0, b.z0), x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1) }
    : { ...b };

// Occlusion probes: eight directions, three distances each, in cells.
const AO_X = new Int32Array(24), AO_Z = new Int32Array(24), AO_D = new Float32Array(24);
[2, 5, 11].forEach((d, k) => {
  for (let a = 0; a < 8; a++) {
    const i = a * 3 + k;
    AO_X[i] = Math.round(Math.cos((a * Math.PI) / 4) * d);
    AO_Z[i] = Math.round(Math.sin((a * Math.PI) / 4) * d);
    AO_D[i] = Math.hypot(AO_X[i], AO_Z[i]);
  }
});

/**
 * Square heightfield centred on the origin. The sea surface is at y = `sea`, 0 unless there is a tide.
 * Also owns the signed shore distance (positive over water) and baked ambient occlusion.
 */
export class Heightfield {
  readonly n: number;
  readonly size: number;
  readonly cell: number;
  readonly half: number;
  readonly h: Float32Array;
  readonly shore: Float32Array;
  readonly ao: Float32Array;
  sea = 0;

  constructor(n: number, size: number) {
    this.n = n;
    this.size = size;
    this.cell = size / (n - 1);
    this.half = size / 2;
    this.h = new Float32Array(n * n);
    this.shore = new Float32Array(n * n);
    this.ao = new Float32Array(n * n).fill(1);
  }

  worldX(ix: number): number { return ix * this.cell - this.half; }
  gridX(x: number): number { return (x + this.half) / this.cell; }

  private sample(a: Float32Array, x: number, z: number): number {
    const m = this.n - 1.001;
    const gx = clamp(this.gridX(x), 0, m), gz = clamp(this.gridX(z), 0, m);
    const ix = gx | 0, iz = gz | 0;
    const fx = gx - ix, fz = gz - iz;
    const i = iz * this.n + ix;
    return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fz) + (a[i + this.n] * (1 - fx) + a[i + this.n + 1] * fx) * fz;
  }

  heightAt(x: number, z: number): number { return this.sample(this.h, x, z); }
  shoreAt(x: number, z: number): number { return this.sample(this.shore, x, z); }

  /** Gradient magnitude (rise over run). */
  slopeAt(x: number, z: number, e = 0.3): number {
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }

  /** Largest height difference among samples in a disc; low means buildable. */
  spread(x: number, z: number, r: number): number {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, q = i & 1 ? r : r * 0.55;
      const h = this.heightAt(x + Math.cos(a) * q, z + Math.sin(a) * q);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    return hi - lo;
  }

  rectAround(x: number, z: number, r: number): Rect {
    const m = this.n - 1;
    return {
      x0: clamp(Math.floor(this.gridX(x - r)), 0, m),
      z0: clamp(Math.floor(this.gridX(z - r)), 0, m),
      x1: clamp(Math.ceil(this.gridX(x + r)), 0, m),
      z1: clamp(Math.ceil(this.gridX(z + r)), 0, m),
    };
  }

  fullRect(): Rect { return { x0: 0, z0: 0, x1: this.n - 1, z1: this.n - 1 }; }

  /**
   * Signed distance to the waterline. Cells straddling the waterline are seeded with a
   * sub-cell distance so the foam line stays smooth; the rest is a two-pass chamfer sweep.
   */
  updateShore(): void {
    const { n, h, shore: d, cell, sea } = this;
    const diag = Math.SQRT2;
    d.fill(1e6);
    // Seed both cells of every edge that crosses the waterline.
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const i = z * n + x, a = h[i] - sea;
        for (let k = 0; k < 2; k++) {
          if (k ? z === n - 1 : x === n - 1) continue;
          const j = k ? i + n : i + 1, b = h[j] - sea;
          if (a > 0 === b > 0) continue;
          const t = Math.abs(a) / (Math.abs(a) + Math.abs(b) + 1e-6);
          if (t < d[i]) d[i] = t;
          if (1 - t < d[j]) d[j] = 1 - t;
        }
      }
    }
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const i = z * n + x;
        let v = d[i];
        if (x > 0) v = min(v, d[i - 1] + 1);
        if (z > 0) {
          v = min(v, d[i - n] + 1);
          if (x > 0) v = min(v, d[i - n - 1] + diag);
          if (x < n - 1) v = min(v, d[i - n + 1] + diag);
        }
        d[i] = v;
      }
    }
    for (let z = n - 1; z >= 0; z--) {
      for (let x = n - 1; x >= 0; x--) {
        const i = z * n + x;
        let v = d[i];
        if (x < n - 1) v = min(v, d[i + 1] + 1);
        if (z < n - 1) {
          v = min(v, d[i + n] + 1);
          if (x > 0) v = min(v, d[i + n - 1] + diag);
          if (x < n - 1) v = min(v, d[i + n + 1] + diag);
        }
        d[i] = v;
      }
    }
    for (let i = 0; i < d.length; i++) d[i] = Math.min(d[i] * cell, 60) * (h[i] > sea ? -1 : 1);
  }

  /** Cheap horizon-based occlusion so valleys and cliff feet sit darker than ridges. */
  updateAo(r: Rect): void {
    const { n, h, ao, cell } = this;

    for (let z = r.z0; z <= r.z1; z++) {
      for (let x = r.x0; x <= r.x1; x++) {
        const h0 = h[z * n + x];
        let occ = 0;
        for (let k = 0; k < 24; k += 3) {
          let t = 0;
          for (let q = k; q < k + 3; q++) {
            const xx = x + AO_X[q], zz = z + AO_Z[q];
            const rise = (h[(zz < 0 ? 0 : zz >= n ? n - 1 : zz) * n + (xx < 0 ? 0 : xx >= n ? n - 1 : xx)] - h0) / (AO_D[q] * cell);
            if (rise > t) t = rise;
          }
          occ += t / Math.sqrt(1 + t * t);
        }
        ao[z * n + x] = 1 - occ / 8;
      }
    }
  }

  /** March a ray against the terrain, treating the sea surface as solid. Returns the hit or null. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max = 600): [number, number, number] | null {
    const top = 30;
    let t = oy > top && dy < 0 ? (top - oy) / dy : 0;
    let prev = t;
    const surf = (x: number, z: number) =>
      Math.abs(x) > this.half || Math.abs(z) > this.half ? this.sea : Math.max(this.sea, this.heightAt(x, z));
    while (t < max) {
      const y = oy + dy * t;
      const gap = y - surf(ox + dx * t, oz + dz * t);
      if (gap <= 0) {
        let a = prev, b = t;
        for (let i = 0; i < 14; i++) {
          const m = (a + b) / 2;
          if (oy + dy * m - surf(ox + dx * m, oz + dz * m) > 0) a = m;
          else b = m;
        }
        const x = ox + dx * b, z = oz + dz * b;
        return [x, surf(x, z), z];
      }
      if (y > top + 1 && dy >= 0) return null;
      prev = t;
      t += Math.max(0.12, gap * 0.3);
    }
    return null;
  }
}
