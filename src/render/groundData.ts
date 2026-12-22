import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { Scene } from '@babylonjs/core/scene';
import type { Rect } from '../sim/heightfield';
import { GRID, WORLD_SIZE, type World } from '../sim/world';

const f32 = new Float32Array(1), bits = new Uint32Array(f32.buffer);
/** Fast float to half for |v| < 65504; values under 6e-5 flush to zero, far below a visible step. */
function half(v: number): number {
  f32[0] = v;
  const b = bits[0], e = (b >>> 23) & 255;
  return e < 113 ? (b >>> 16) & 0x8000 : ((b >>> 16) & 0x8000) | ((e - 112) << 10) | ((b >>> 13) & 0x3ff);
}

/**
 * GPU mirror of the simulation's ground. Both terrain and water sample these textures, so
 * shading (normals, foam, shallows) is independent of the mesh level of detail.
 */
export class GroundData {
  /** height, signed shore distance, normal x, normal z */
  readonly shape: RawTexture;
  /** occlusion, trodden earth, cultivation, forest floor */
  readonly masks: RawTexture;
  /** world xz -> uv: uv = xz * scale + bias, hitting texel centres exactly at vertices */
  readonly uvMap: [number, number];
  private shapeData = new Uint16Array(GRID * GRID * 4);
  private maskData = new Uint8Array(GRID * GRID * 4);

  constructor(scene: Scene) {
    this.shape = RawTexture.CreateRGBATexture(
      this.shapeData, GRID, GRID, scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_HALF_FLOAT);
    this.masks = RawTexture.CreateRGBATexture(this.maskData, GRID, GRID, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    for (const t of [this.shape, this.masks]) t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.uvMap = [(GRID - 1) / GRID / WORLD_SIZE, 0.5];
  }

  updateShape(world: World, r: Rect): void {
    const { h, shore, cell } = world.hf, d = this.shapeData, n = GRID;
    for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) {
      const i = z * n + x;
      const dx = (h[z * n + Math.min(n - 1, x + 1)] - h[z * n + Math.max(0, x - 1)]) / (2 * cell);
      const dz = (h[Math.min(n - 1, z + 1) * n + x] - h[Math.max(0, z - 1) * n + x]) / (2 * cell);
      const inv = 1 / Math.sqrt(1 + dx * dx + dz * dz);
      d[i * 4] = half(h[i]);
      d[i * 4 + 1] = half(shore[i]);
      d[i * 4 + 2] = half(-dx * inv);
      d[i * 4 + 3] = half(-dz * inv);
    }
    this.shape.update(d);
  }

  /** Without a following updateShape, pass `upload`. */
  updateShore(world: World, upload = false): void {
    const s = world.hf.shore, d = this.shapeData;
    for (let i = 0; i < s.length; i++) d[i * 4 + 1] = half(s[i]);
    if (upload) this.shape.update(d);
  }

  updateMasks(world: World, r: Rect, aoOnly: boolean): void {
    const m = this.maskData;
    for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) {
      const i = z * GRID + x;
      m[i * 4] = world.hf.ao[i] * 255;
      if (aoOnly) continue;
      m[i * 4 + 1] = world.path[i] * 255;
      m[i * 4 + 2] = world.field[i] * 255;
      m[i * 4 + 3] = world.forest[i] * 255;
    }
    this.masks.update(m);
  }
}
