import { Rng } from './rng';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Gradient noise, optionally periodic (used for tileable textures). Output is roughly [-1, 1]. */
export class Noise {
  private p = new Uint8Array(512);
  constructor(seed: number) {
    const rng = new Rng(seed);
    const base = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = rng.int(i + 1);
      [base[i], base[j]] = [base[j], base[i]];
    }
    for (let i = 0; i < 512; i++) this.p[i] = base[i & 255];
  }

  private grad(h: number, x: number, y: number): number {
    switch (h & 7) {
      case 0: return x + y;
      case 1: return x - y;
      case 2: return -x + y;
      case 3: return -x - y;
      case 4: return 1.414 * x;
      case 5: return -1.414 * x;
      case 6: return 1.414 * y;
      default: return -1.414 * y;
    }
  }

  at(x: number, y: number, period = 256): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const wrap = (n: number) => ((n % period) + period) % period & 255;
    const x0 = wrap(xi), x1 = wrap(xi + 1), y0 = wrap(yi), y1 = wrap(yi + 1);
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const p = this.p;
    const a = this.grad(p[p[x0] + y0], xf, yf);
    const b = this.grad(p[p[x1] + y0], xf - 1, yf);
    const c = this.grad(p[p[x0] + y1], xf, yf - 1);
    const d = this.grad(p[p[x1] + y1], xf - 1, yf - 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  fbm(x: number, y: number, octaves: number, period = 256, gain = 0.5): number {
    let sum = 0, amp = 1, norm = 0, f = 1;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.at(x * f + i * 17, y * f + i * 31, period * f);
      norm += amp;
      amp *= gain;
      f *= 2;
    }
    return sum / norm;
  }

  /** Ridged multifractal, [0, 1]; sharp crests suitable for mountain ranges. */
  ridged(x: number, y: number, octaves: number, period = 256): number {
    let sum = 0, amp = 0.5, prev = 1, f = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(this.at(x * f + i * 13, y * f + i * 7, period * f)) * 1.35;
      n = Math.max(0, n);
      n *= n;
      sum += n * amp * prev;
      norm += amp;
      prev = n;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  }
}
