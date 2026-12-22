import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { Rect } from '../sim/heightfield';
import { GRID, type World } from '../sim/world';
import type { GroundData } from './groundData';
import { SurfacePlugin } from './surfacePlugin';
import { CLOUDS } from './shaderChunks';

const CHUNKS = 4;
const SPAN = (GRID - 1) / CHUNKS;
const V = SPAN + 1;

export interface SharedUniforms {
  /** cloud drift x, z, strength, time */
  air: number[];
  /** brush x, z, radius, visibility */
  brush: number[];
  /** brush colour rgb, activity */
  brushTint: number[];
  /** sun visibility for caustics, sea level offset */
  sea: number[];
  /** mean sea level, next high-water mark, mark visibility, unused */
  tide: number[];
}

const FUNCTIONS = `
${CLOUDS}
vec4 triplanar(vec3 p, vec3 w, float s) {
  return TEX(noiseTex, p.zy * s) * w.x + TEX(noiseTex, p.xz * s) * w.y + TEX(noiseTex, p.xy * s) * w.z;
}
float hash21(vec2 p) {
  vec2 q = fract(p * vec2(0.1031, 0.1137));
  float d = dot(q, q.yx + 33.33);
  return fract((q.x + d) * (q.y + d));
}
`;

const FRAGMENT = `
  vec3 P = V.vPositionW;
  vec2 guv = P.xz * U.uvMap.x + U.uvMap.y;
  vec4 g = TEX(shapeTex, guv);
  vec4 m = TEX(maskTex, guv);
  float h = P.y;
  float hm = h - U.tide.x;
  float hs = h - U.sea.y;
  vec3 N = normalize(vec3(g.z, sqrt(max(0.004, 1.0 - g.z * g.z - g.w * g.w)), g.w));
  float slope = 1.0 - N.y;

  vec3 w = pow(abs(N), vec3(5.0, 5.0, 5.0));
  w = w / (w.x + w.y + w.z);
  vec4 nBig = TEX(noiseTex, P.xz * 0.021);
  vec4 nMid = TEX(noiseTex, P.xz * 0.11);
  vec4 nFine = triplanar(P, w, 0.55);
  vec4 nRock = triplanar(P, w, 0.17);

  // --- rock: warped sediment bands, crevices and pale weathered crests
  float bandY = h * 0.115 + nRock.r * 0.1 + nBig.g * 0.12;
  float band = TEX(noiseTex, vec2(0.37 + nBig.r * 0.02, bandY)).r;
  float thinBand = TEX(noiseTex, vec2(0.71, bandY * 4.3)).g;
  vec3 rock = mix(HEX(#857b70), HEX(#c2b59f), smoothstep(0.34, 0.66, band));
  rock = mix(rock, HEX(#a5876b), smoothstep(0.52, 0.72, thinBand) * 0.55);
  rock = mix(rock, HEX(#74797e), smoothstep(6.5, 11.0, h + nMid.r * 3.0) * 0.6);
  rock = rock * (0.62 + 0.5 * nRock.b) * (0.74 + 0.5 * nFine.a);

  // --- meadow: broad hue drift, mown-looking speckle, dry patches on high ground
  vec3 grass = mix(HEX(#67874a), HEX(#93a85c), smoothstep(0.3, 0.7, nBig.r));
  grass = mix(grass, HEX(#b9ad6c), smoothstep(0.55, 0.78, nMid.g + h * 0.022 - 0.04) * 0.6);
  grass = mix(grass, HEX(#476b3e), smoothstep(0.5, 0.72, nMid.r) * 0.45);
  grass = grass * (0.7 + 0.6 * nFine.a);
  vec3 litter = mix(HEX(#3f5434), HEX(#5e5a3a), nFine.r);
  grass = mix(grass, litter, m.a * 0.85);
  vec3 heath = mix(HEX(#7b7a4c), HEX(#8d8560), nMid.r) * (0.75 + 0.5 * nFine.a);
  grass = mix(grass, heath, smoothstep(5.0, 8.5, h + nMid.g * 2.5 - 1.2));

  vec3 scree = mix(HEX(#85745a), HEX(#a0937a), nFine.r) * (0.7 + 0.5 * nFine.b);
  vec3 sand = mix(HEX(#e2cf9f), HEX(#cdb380), nMid.r) * (0.86 + 0.28 * nFine.a);

  // --- layering
  float toScree = smoothstep(0.075, 0.15, slope + (nMid.r - 0.5) * 0.12 + (nFine.r - 0.5) * 0.08);
  float toRock = smoothstep(0.13, 0.22, slope + (nMid.g - 0.5) * 0.12 + (nFine.g - 0.5) * 0.1);
  float toSand = smoothstep(0.62, 0.34, hm + (nMid.r - 0.5) * 0.5 + (nFine.r - 0.5) * 0.16);
  vec3 col = mix(grass, scree, toScree);
  col = mix(col, sand, toSand);
  float rocky = toRock * smoothstep(-0.6, 0.35, hm + toRock * 0.5);
  col = mix(col, rock, rocky);
  float snow = smoothstep(9.2, 10.4, h + (nMid.r - 0.5) * 3.0 + (nFine.r - 0.5)) * smoothstep(0.42, 0.24, slope + (nFine.g - 0.5) * 0.14);
  col = mix(col, HEX(#eef3f7), snow);
  twRough = mix(0.93, 0.62, snow);

  // --- cultivated ground: each plot picks a crop and a furrow direction
  vec2 plot = floor(P.xz);
  vec2 inPlot = fract(P.xz);
  float pick = hash21(plot * 7.0 + 11.0);
  float along = mix(inPlot.x, inPlot.y, step(0.5, hash21(floor(P.xz * 0.5) * 3.0 + 5.0)));
  float furrow = 0.5 + 0.5 * sin(along * 6.28318 * 6.0);
  vec3 wheat = mix(HEX(#a9812f), HEX(#e6c25e), furrow);
  vec3 greens = mix(HEX(#4a4a22), HEX(#7fb03f), smoothstep(0.25, 0.7, furrow));
  vec3 tilled = mix(HEX(#4c3524), HEX(#7a583b), furrow);
  vec3 crop = mix(wheat, greens, step(0.45, pick));
  crop = mix(crop, tilled, step(0.8, pick));
  float hedge = min(min(inPlot.x, 1.0 - inPlot.x), min(inPlot.y, 1.0 - inPlot.y));
  crop = mix(HEX(#5a6b30), crop, smoothstep(0.03, 0.07, hedge + (nFine.a - 0.5) * 0.04));
  float tilledMask = smoothstep(0.86, 0.97, m.b) * (1.0 - rocky);
  col = mix(col, crop * (0.8 + 0.4 * nFine.a), tilledMask);

  // --- trodden earth
  float track = smoothstep(0.35, 0.6, m.g + (nFine.r - 0.5) * 0.5 + (nMid.r - 0.5) * 0.3);
  col = mix(col, mix(HEX(#9c8059), HEX(#c4a87a), nFine.r) * (0.8 + 0.35 * nFine.b), track * 0.92 * (1.0 - snow));

  // --- shoreline: damp sand darkens and turns glossy; the seabed fades to weed and silt
  float wet = smoothstep(0.24, 0.06, hs + (nMid.r - 0.5) * 0.12);
  col = col * mix(1.0, 0.56, wet);
  twRough = mix(twRough, 0.34, wet * step(0.0, hs));
  float deep = smoothstep(-0.2, -3.4, hs);
  col = mix(col, HEX(#2b5a58), deep * 0.75);
  col = mix(col, HEX(#2f4a2c), smoothstep(0.55, 0.68, nMid.g) * smoothstep(-0.25, -0.8, hm) * 0.75);
  vec2 cuv = P.xz * 0.17;
  float c1 = TEX(noiseTex, cuv + vec2(U.air.w * 0.013, U.air.w * 0.009)).b;
  float c2 = TEX(noiseTex, cuv * 1.31 - vec2(U.air.w * 0.011, U.air.w * 0.014)).b;
  float caustic = pow(1.0 - max(c1, c2) * 0.75 - min(c1, c2) * 0.25, 5.0) * smoothstep(0.0, -0.3, hs) * smoothstep(-3.0, -0.4, hs);
  col = col * (1.0 + caustic * 2.2 * U.sea.x);

  // --- relief detail
  vec3 dn = vec3(0.0, 0.0, 0.0);
  vec4 r1 = TEX(normTex, P.zy * 0.24) * w.x + TEX(normTex, P.xz * 0.24) * w.y + TEX(normTex, P.xy * 0.24) * w.z;
  vec4 r2 = TEX(normTex, P.xz * 0.8);
  vec2 rd = (r1.xy - 0.5) * 2.4 * rocky + (r2.xy - 0.5) * (0.22 + track * 0.35 + tilledMask * 0.2) * (1.0 - rocky);
  dn = vec3(rd.y * w.z + rd.x * w.y, rd.x * (w.x + w.z) * 0.8, rd.y * w.y + rd.y * w.x);
  normalW = normalize(N + dn * (1.0 - snow * 0.6));

  twAo = mix(0.5, 1.0, smoothstep(0.2, 0.95, m.r)) * (1.0 - m.a * 0.18);
  surfaceAlbedo = col * cloudShade(P.xz) * mix(0.8, 1.0, m.r);

  // --- brush: ring, soft fill and live contour lines
  float bd = distance(P.xz, U.brush.xy) / U.brush.z;
  float aa = fwidth(bd) + 0.0001;
  float ring = smoothstep(aa * 2.2, aa * 0.7, abs(bd - 1.0));
  float inner = smoothstep(1.0, 0.0, bd);
  float ch = h * 2.0;
  float contour = smoothstep(1.6, 0.4, abs(fract(ch - 0.5) - 0.5) / (fwidth(ch) + 0.0001)) * smoothstep(1.0, 0.7, bd);
  float dash = 0.6 + 0.4 * smoothstep(-0.2, 0.2, sin(ATAN2(P.z - U.brush.y, P.x - U.brush.x) * 24.0 + U.air.w * 2.0));
  twEmissive = U.brushTint.xyz * U.brush.w * (ring * dash * 1.5 + contour * (0.28 + 0.4 * U.brushTint.w) + inner * inner * (0.05 + 0.12 * U.brushTint.w));

  // --- where the next flood will reach
  float mark = smoothstep(2.0, 0.6, abs(h - U.tide.y + (nMid.r - 0.5) * 0.05) / (fwidth(h) + 0.0001)) * step(U.sea.y, h);
  float beads = smoothstep(-0.25, 0.25, sin((P.x + P.z) * 5.0) + sin((P.x - P.z) * 5.0));
  twEmissive = twEmissive + HEX(#9fe4ff) * mark * beads * U.tide.z;
`;

/** Chunked heightfield mesh. All chunks share vertex layout; index stride gives mesh LOD. */
export class Terrain {
  readonly chunks: Mesh[] = [];
  private positions: Float32Array[] = [];
  private stride = 0;

  constructor(private scene: Scene, ground: GroundData, noise: BaseTexture, normal: BaseTexture, shared: SharedUniforms) {
    const mat = new PBRMaterial('terrain', scene);
    mat.metallic = 0;
    mat.roughness = 0.93;
    mat.forceIrradianceInFragment = true;
    mat.maxSimultaneousLights = 1;
    new SurfacePlugin(mat, {
      name: 'terrain',
      uniforms: { uvMap: ground.uvMap, air: shared.air, brush: shared.brush, brushTint: shared.brushTint, sea: shared.sea, tide: shared.tide },
      textures: { shapeTex: ground.shape, maskTex: ground.masks, noiseTex: noise, normTex: normal },
      functions: FUNCTIONS,
      fragment: FRAGMENT,
    });
    for (let i = 0; i < CHUNKS * CHUNKS; i++) {
      const mesh = new Mesh(`terrain${i}`, scene);
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.doNotSyncBoundingInfo = true;
      this.chunks.push(mesh);
      this.positions.push(new Float32Array(V * V * 3));
    }
  }

  build(world: World, stride: number): void {
    this.stride = stride;
    const { hf } = world;
    const idx: number[] = [];
    for (let z = 0; z < SPAN; z += stride) for (let x = 0; x < SPAN; x += stride) {
      const a = z * V + x, b = a + stride, c = a + stride * V, d = c + stride;
      // Alternate the diagonal to avoid a directional grain on slopes.
      if (((x + z) / stride) & 1) idx.push(a, b, c, b, d, c);
      else idx.push(a, b, d, a, d, c);
    }
    const normals = new Float32Array(V * V * 3);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    this.chunks.forEach((mesh, c) => {
      const cx = (c % CHUNKS) * SPAN, cz = Math.floor(c / CHUNKS) * SPAN, p = this.positions[c];
      for (let z = 0; z < V; z++) for (let x = 0; x < V; x++) {
        const i = (z * V + x) * 3;
        p[i] = hf.worldX(cx + x);
        p[i + 1] = hf.h[(cz + z) * GRID + cx + x];
        p[i + 2] = hf.worldX(cz + z);
      }
      const vd = new VertexData();
      vd.positions = p;
      vd.normals = normals;
      vd.indices = idx;
      vd.applyToMesh(mesh, true);
      mesh.setBoundingInfo(new BoundingInfo(
        new Vector3(hf.worldX(cx), -6, hf.worldX(cz)), new Vector3(hf.worldX(cx + SPAN), 19, hf.worldX(cz + SPAN))));
    });
  }

  /** Switch index stride without touching vertex data. */
  setStride(world: World, stride: number): void {
    if (stride !== this.stride) this.build(world, stride);
  }

  update(world: World, r: Rect): void {
    for (let c = 0; c < this.chunks.length; c++) {
      const cx = (c % CHUNKS) * SPAN, cz = Math.floor(c / CHUNKS) * SPAN;
      const x0 = Math.max(r.x0, cx), x1 = Math.min(r.x1, cx + SPAN), z0 = Math.max(r.z0, cz), z1 = Math.min(r.z1, cz + SPAN);
      if (x0 > x1 || z0 > z1) continue;
      const p = this.positions[c];
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) p[((z - cz) * V + x - cx) * 3 + 1] = world.hf.h[z * GRID + x];
      this.chunks[c].updateVerticesData(VertexBuffer.PositionKind, p, false, false);
    }
  }

  dispose(): void {
    this.scene.getMaterialByName('terrain')?.dispose();
    for (const c of this.chunks) c.dispose();
  }
}
