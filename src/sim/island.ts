import type { Heightfield } from './heightfield';
import { Noise, clamp, lerp, smoothstep } from './noise';
import { Rng } from './rng';

/** Shapes a fresh island into the heightfield: coast, cliffs, ranges, terraces, then erosion. */
export function generateIsland(hf: Heightfield, seed: number): void {
  const rng = new Rng(seed);
  const nA = new Noise(seed + 1), nB = new Noise(seed + 2), nC = new Noise(seed + 3);
  const { n, h } = hf;

  // The main massif sits off-centre so one flank is open meadow and the other falls to the sea.
  const theta = rng.range(0, Math.PI * 2);
  const mx = Math.cos(theta) * 11, mz = Math.sin(theta) * 11;
  const spine = theta + Math.PI / 2 + rng.range(-0.4, 0.4);
  const sx = Math.cos(spine), sz = Math.sin(spine);
  const hx = Math.cos(theta + 2.5) * 19, hz = Math.sin(theta + 2.5) * 19;

  const stacks = Array.from({ length: 7 }, () => {
    const a = theta + rng.range(-1.5, 1.5), d = rng.range(34, 42);
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, r: rng.range(0.7, 2), h: rng.range(1.8, 4.6) };
  });
  const islets = Array.from({ length: 3 }, () => {
    const a = theta + Math.PI + rng.range(-1.6, 1.6), d = rng.range(36, 41);
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, r: rng.range(3, 4.8) };
  });

  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const x = hf.worldX(ix), z = hf.worldX(iz);
      const wx = x + nA.fbm(x * 0.045, z * 0.045, 4) * 11;
      const wz = z + nA.fbm(x * 0.045 + 40, z * 0.045 + 9, 4) * 11;
      const ang = Math.atan2(wz, wx);
      const lobes = 1 + 0.12 * Math.sin(ang * 2 + theta) + 0.1 * Math.sin(ang * 3 - theta * 2);
      // edge: distance inside the coast in world units (negative = at sea)
      let edge = 29 * lobes - Math.hypot(wx, wz) + nB.fbm(x * 0.16, z * 0.16, 3) * 2.2;
      // Warping must never push land against the map border.
      edge -= smoothstep(33, 45, Math.hypot(x, z)) * 22;
      for (const s of islets) edge = Math.max(edge, s.r - Math.hypot(x - s.x, z - s.z) + nB.fbm(x * 0.25, z * 0.25, 3) * 2);

      const rolling = nB.fbm(x * 0.06 + 5, z * 0.06, 4);
      const beach = edge > 0 ? 0.13 * edge * smoothstep(-1, 5, edge) + 0.09 * edge : edge * (0.22 + 0.03 * Math.min(10, -edge));
      const plateau = Math.min(beach, 1.35 + rolling * 1.1) + smoothstep(5, 20, edge) * (0.5 + rolling * 1.8);

      // Sea cliffs: selected stretches of coast keep their height right up to the edge.
      const cliffy = smoothstep(0.02, 0.3, nC.fbm(x * 0.035, z * 0.035, 2) + 0.42 * Math.cos(ang - theta));
      const crag = nC.fbm(x * 0.35, z * 0.35, 3) * 0.9;
      const top = 3.1 + rolling * 2 + nC.fbm(x * 0.1, z * 0.1, 3) * 1.6;
      const cliff = lerp(plateau, top, smoothstep(-0.4, 1.7, edge + crag));
      let y = lerp(plateau, Math.max(plateau, cliff), cliffy);

      // Mountain range along a spine, plus a lower secondary massif.
      const rx = wx - mx, rz = wz - mz;
      const along = (rx * sx + rz * sz) / 18, across = (rx * -sz + rz * sx) / 12;
      const range = Math.exp(-(along * along + across * across) * 1.15);
      const hill = Math.exp(-((wx - hx) ** 2 + (wz - hz) ** 2) / 46);
      const ridge = nC.ridged(x * 0.052 + 3, z * 0.052, 6);
      const inland = smoothstep(-0.5, 7, edge);
      y += inland * range * (4.2 + ridge * 15) + inland * hill * (1 + nA.ridged(x * 0.08, z * 0.08, 5) * 5.2);

      // Compress the highest ground so ranges stay massive instead of ending in needles.
      if (y > 9) y = 9 + (1 - Math.exp(-(y - 9) / 6.5)) * 6.5;

      // Terracing gives the sculpted, stepped silhouette.
      if (y > 1.6) {
        const step = 1.5, q = y / step, f = q - Math.floor(q);
        const stepped = (Math.floor(q) + smoothstep(0.32, 0.86, f)) * step;
        y = lerp(y, stepped, 0.72 * smoothstep(-0.15, 0.25, nB.fbm(x * 0.05 + 70, z * 0.05, 3)));
      }
      for (const s of stacks) {
        const d = Math.hypot(x - s.x, z - s.z) + nC.fbm(x * 0.6, z * 0.6, 3) * 0.8;
        y = Math.max(y, lerp(y, s.h, smoothstep(s.r + 0.45, s.r - 0.35, d)));
      }
      const floor = -4.6 + nA.fbm(x * 0.09, z * 0.09, 3) * 0.8;
      y = edge < 0 ? Math.max(y, floor) : y;
      // Fall to a constant depth at the map border so the open sea joins seamlessly.
      const border = smoothstep(44, 47.5, Math.max(Math.abs(x), Math.abs(z)));
      h[iz * n + ix] = lerp(y, -5, border);
    }
  }
  erode(hf, rng, 60000);
  thermal(hf, 6, 2.6);
}

/** Particle hydraulic erosion: carves gullies on the massif and fans sediment at its feet. */
function erode(hf: Heightfield, rng: Rng, drops: number): void {
  const { n, h } = hf;
  const inv = 1 / hf.cell;
  const brush: [number, number, number][] = [];
  let total = 0;
  for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) {
    const w = Math.max(0, 2.5 - Math.hypot(x, z));
    if (w > 0) { brush.push([x, z, w]); total += w; }
  }
  for (const b of brush) b[2] /= total;

  for (let d = 0; d < drops; d++) {
    let px = rng.range(4, n - 5), pz = rng.range(4, n - 5);
    if (h[(pz | 0) * n + (px | 0)] < 0.6) continue;
    let dx = 0, dz = 0, speed = 1, water = 1, sediment = 0;
    for (let life = 0; life < 42; life++) {
      const ix = px | 0, iz = pz | 0, i = iz * n + ix;
      const fx = px - ix, fz = pz - iz;
      const a = h[i], b = h[i + 1], c = h[i + n], e = h[i + n + 1];
      const gx = ((b - a) * (1 - fz) + (e - c) * fz) * inv;
      const gz = ((c - a) * (1 - fx) + (e - b) * fx) * inv;
      const y = (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + e * fx) * fz;
      dx = dx * 0.25 - gx * 0.75;
      dz = dz * 0.25 - gz * 0.75;
      const len = Math.hypot(dx, dz);
      if (len < 1e-5) break;
      dx /= len; dz /= len;
      px += dx; pz += dz;
      if (px < 3 || pz < 3 || px > n - 4 || pz > n - 4) break;
      const jx = px | 0, jz = pz | 0, j = jz * n + jx, ux = px - jx, uz = pz - jz;
      const y2 = (h[j] * (1 - ux) + h[j + 1] * ux) * (1 - uz) + (h[j + n] * (1 - ux) + h[j + n + 1] * ux) * uz;
      const dy = y2 - y;
      const cap = Math.max(-dy, 0.004) * speed * water * 5;
      if (sediment > cap || dy > 0) {
        const drop = dy > 0 ? Math.min(dy, sediment) : (sediment - cap) * 0.28;
        sediment -= drop;
        h[i] += drop * (1 - fx) * (1 - fz);
        h[i + 1] += drop * fx * (1 - fz);
        h[i + n] += drop * (1 - fx) * fz;
        h[i + n + 1] += drop * fx * fz;
      } else {
        const take = Math.min((cap - sediment) * 0.3, -dy);
        for (const [bx, bz, w] of brush) h[(iz + bz) * n + ix + bx] -= take * w;
        sediment += take;
      }
      speed = Math.sqrt(Math.max(0.01, speed * speed - dy * 3));
      water *= 0.985;
      if (y2 < -0.15) break;
    }
  }
}

/** Relax slopes steeper than `limit` so nothing becomes a vertical spike. */
export function thermal(hf: Heightfield, passes: number, limit: number, r = hf.fullRect()): void {
  const { n, h } = hf;
  const maxDiff = limit * hf.cell;
  const x0 = clamp(r.x0, 1, n - 2), x1 = clamp(r.x1, 1, n - 2);
  const z0 = clamp(r.z0, 1, n - 2), z1 = clamp(r.z1, 1, n - 2);
  for (let p = 0; p < passes; p++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const i = z * n + x;
        for (const k of [i - 1, i + 1, i - n, i + n]) {
          const diff = h[i] - h[k];
          if (diff > maxDiff) {
            const move = (diff - maxDiff) * 0.25;
            h[i] -= move;
            h[k] += move;
          }
        }
      }
    }
  }
}
