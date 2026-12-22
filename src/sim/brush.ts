import type { Heightfield, Rect } from './heightfield';
import { thermal } from './island';
import { Noise, clamp, lerp, smoothstep } from './noise';

export type BrushMode = 'raise' | 'lower' | 'level';

export const BRUSH_MIN = 1.5;
export const BRUSH_MAX = 9;
export const MAX_HEIGHT = 17;
export const MIN_HEIGHT = -4.5;

const crag = new Noise(9001);

/**
 * Apply one step of a sculpting stroke. Raised land is modulated by world-anchored ridged
 * noise, so it emerges as craggy ground rather than a smooth dome.
 * Returns the grid rectangle that changed, or null when off the map.
 */
export function applyBrush(
  hf: Heightfield, mode: BrushMode, x: number, z: number, radius: number, dt: number, levelTarget: number,
): Rect | null {
  if (Math.abs(x) > hf.half - 4 || Math.abs(z) > hf.half - 4) return null;
  const r = hf.rectAround(x, z, radius);
  const { n, h } = hf;
  const rate = 3.4 * dt;
  for (let iz = r.z0; iz <= r.z1; iz++) {
    for (let ix = r.x0; ix <= r.x1; ix++) {
      const wx = hf.worldX(ix), wz = hf.worldX(iz);
      // Bend the footprint with world-anchored noise so mounds get spurs and hollows, not a round base.
      const warp = mode === 'level' ? 1 : 1.16 + crag.fbm(wx * 0.17, wz * 0.17, 3) * 0.85;
      const d = (Math.hypot(wx - x, wz - z) / radius) * Math.max(warp, Math.hypot(wx - x, wz - z) / radius);
      const edge = smoothstep(hf.half - 1, hf.half - 4, Math.max(Math.abs(wx), Math.abs(wz)));
      const w = smoothstep(1, 0.2, d) * edge;
      if (w <= 0) continue;
      const i = iz * n + ix;
      if (mode === 'level') {
        h[i] += (levelTarget - h[i]) * (1 - Math.exp(-dt * 7 * w));
      } else {
        const rough = smoothstep(0.5, 5, h[i]);
        const grain = lerp(1, 0.22 + crag.ridged(wx * 0.13, wz * 0.13, 4) * 2.1, 0.3 + 0.7 * rough);
        const limit = mode === 'raise' ? smoothstep(MAX_HEIGHT, MAX_HEIGHT - 4, h[i]) : smoothstep(MIN_HEIGHT, MIN_HEIGHT + 1.5, h[i]);
        h[i] += (mode === 'raise' ? rate : -rate) * w * grain * limit;
      }
      h[i] = clamp(h[i], -5, MAX_HEIGHT + 1);
    }
  }
  const spill = Math.round((radius / hf.cell) * 0.35) + 2;
  const pad: Rect = {
    x0: Math.max(0, r.x0 - spill), z0: Math.max(0, r.z0 - spill), x1: Math.min(n - 1, r.x1 + spill), z1: Math.min(n - 1, r.z1 + spill),
  };
  // Oversteep sides slump outwards into scree.
  thermal(hf, 1, 1.9, pad);
  return pad;
}
