import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Scene } from '@babylonjs/core/scene';
import { Noise } from '../sim/noise';
import { Rng } from '../sim/rng';

const S = 512;

function raw(scene: Scene, data: Uint8Array): RawTexture {
  const t = RawTexture.CreateRGBATexture(data, S, S, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/** Tileable noise: R soft fbm, G independent fbm, B cellular cracks, A fine grain. */
export function createNoiseTexture(scene: Scene): { texture: RawTexture; data: Uint8Array } {
  const a = new Noise(11), b = new Noise(23), g = new Noise(37);
  const rng = new Rng(5);
  const cells = 14;
  const pts = Array.from({ length: cells * cells }, () => [rng.next(), rng.next()]);
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = (y * S + x) * 4;
    data[i] = byte(0.5 + a.fbm(u * 4, v * 4, 5, 4) * 0.85);
    data[i + 1] = byte(0.5 + b.fbm(u * 8, v * 8, 4, 8) * 0.85);
    const cx = u * cells + a.at(u * 16, v * 16, 16) * 0.35, cy = v * cells + b.at(u * 16, v * 16, 16) * 0.35;
    const ix = Math.floor(cx), iy = Math.floor(cy);
    let d1 = 9, d2 = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const p = pts[((iy + oy + cells) % cells) * cells + ((ix + ox + cells) % cells)];
      const d = Math.hypot(ix + ox + p[0] - cx, iy + oy + p[1] - cy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    data[i + 2] = byte(Math.min(1, (d2 - d1) * 1.7));
    data[i + 3] = byte(0.5 + g.fbm(u * 64, v * 64, 2, 64) * 0.9);
  }
  return { texture: raw(scene, data), data };
}

/** RG: chiselled rock normal. BA: water ripple normal. */
export function createNormalTexture(scene: Scene): RawTexture {
  const a = new Noise(51), b = new Noise(67);
  const rock = new Float32Array(S * S), water = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    rock[y * S + x] = a.ridged(u * 6, v * 6, 5, 6) * 0.9 + a.fbm(u * 12, v * 12, 4, 12) * 0.35;
    water[y * S + x] = b.ridged(u * 5, v * 5, 3, 5) * 0.7 + b.fbm(u * 9, v * 9, 3, 9) * 0.4;
  }
  const data = new Uint8Array(S * S * 4);
  const at = (f: Float32Array, x: number, y: number) => f[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    data[i] = byte(0.5 - (at(rock, x + 1, y) - at(rock, x - 1, y)) * 5);
    data[i + 1] = byte(0.5 - (at(rock, x, y + 1) - at(rock, x, y - 1)) * 5);
    data[i + 2] = byte(0.5 - (at(water, x + 1, y) - at(water, x - 1, y)) * 9);
    data[i + 3] = byte(0.5 - (at(water, x, y + 1) - at(water, x, y - 1)) * 9);
  }
  return raw(scene, data);
}

/** Soft round sprite for dust and smoke. */
export function createPuffTexture(scene: Scene): RawTexture {
  const n = 64, data = new Uint8Array(n * n * 4), noise = new Noise(3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, d = Math.hypot(x - 31.5, y - 31.5) / 31.5;
    const a = Math.max(0, 1 - d) ** 1.4 * (0.75 + 0.5 * noise.fbm(x / 14, y / 14, 3));
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = byte(a);
  }
  const t = RawTexture.CreateRGBATexture(data, n, n, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  t.hasAlpha = true;
  return t;
}
