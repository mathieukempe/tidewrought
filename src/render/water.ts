import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { GroundData } from './groundData';
import { SurfacePlugin } from './surfacePlugin';
import { CLOUDS } from './shaderChunks';
import type { SharedUniforms } from './terrain';

const FRAGMENT = `
  vec3 P = V.vPositionW;
  float t = U.air.w;
  vec2 guv = clamp(P.xz * U.uvMap.x + U.uvMap.y, vec2(0.002, 0.002), vec2(0.998, 0.998));
  vec4 g = TEX(shapeTex, guv);
  float outside = smoothstep(44.0, 47.5, max(abs(P.x), abs(P.z)));
  float depth = max(0.0, P.y - g.x) + outside * 4.0;
  float shore = mix(g.y, 40.0, outside);

  // --- ripples: three drifting layers, calmer in the shallows
  vec2 n1 = TEX(normTex, P.xz * 0.055 + vec2(t * 0.008, t * 0.005)).zw - 0.5;
  vec2 n2 = TEX(normTex, P.xz * 0.13 - vec2(t * 0.011, -t * 0.007)).zw - 0.5;
  vec2 n3 = TEX(normTex, P.xz * 0.41 + vec2(-t * 0.02, t * 0.024)).zw - 0.5;
  float open = smoothstep(0.0, 5.0, shore);
  float far = smoothstep(260.0, 70.0, distance(P, U.eye));
  vec2 rip = (n1 * 0.34 + n2 * 0.3 + n3 * 0.2) * mix(0.45, 1.0, open) * mix(0.25, 1.0, far);
  normalW = normalize(vec3(rip.x, 1.0, rip.y));

  // --- body colour from depth
  float wob = (TEX(noiseTex, P.xz * 0.045 + t * 0.002).r - 0.5) * 0.9;
  float dd = max(0.0, depth + wob * smoothstep(0.2, 1.5, depth));
  vec3 body = mix(HEX(#7fd6c6), HEX(#2f9fa6), smoothstep(0.05, 1.1, dd));
  body = mix(body, HEX(#1a7592), smoothstep(0.9, 2.6, dd));
  body = mix(body, HEX(#124f78), smoothstep(2.2, 4.4, dd));
  float swell = TEX(noiseTex, P.xz * 0.011 + vec2(t * 0.0016, 0.0)).g;
  body = body * (0.86 + 0.3 * swell);
  float a = mix(0.1, 0.96, 1.0 - exp(-dd * 0.95));
  a = mix(a, 1.0, smoothstep(2.6, 4.0, dd));

  // --- foam: lacework at the waterline, sets of rolling lines, sparse whitecaps offshore
  float lace = TEX(noiseTex, P.xz * 0.36 + vec2(t * 0.012, -t * 0.01)).b;
  float lace2 = TEX(noiseTex, P.xz * 0.83 - vec2(t * 0.017, t * 0.006)).b;
  float web = 1.0 - smoothstep(0.08, 0.46, min(lace, lace2 + 0.05));
  float breakup = TEX(noiseTex, P.xz * 0.075 + vec2(0.0, t * 0.004)).g;
  float s = shore + (breakup - 0.5) * 0.7;
  float edge = smoothstep(0.46, 0.08, s + (lace - 0.5) * 0.3);
  float roll = fract(s * 0.42 + t * 0.085);
  float line = smoothstep(0.7, 0.93, roll) * smoothstep(1.0, 0.95, roll);
  float sets = line * smoothstep(3.6, 0.5, s) * smoothstep(0.46, 0.62, breakup + (1.0 - s * 0.16) * 0.08);
  float streak = TEX(noiseTex, P.xz * vec2(0.13, 0.27) + vec2(t * 0.009, t * 0.004)).g;
  float crest = smoothstep(0.6, 0.76, TEX(noiseTex, P.xz * 0.03 + vec2(t * 0.003, t * 0.002)).r) * smoothstep(0.62, 0.82, streak) * open * far;
  float foam = clamp(edge * (0.5 + web * 0.7) + sets * (0.25 + web * 0.8) + crest * (0.1 + web * 0.42), 0.0, 1.0);
  foam = foam * smoothstep(-0.05, 0.05, shore + 0.06);

  surfaceAlbedo = mix(body, HEX(#f7fbfa), foam) * mix(1.0, cloudShade(P.xz), 0.75);
  alpha = clamp(max(a, foam * 0.94), 0.0, 1.0) * smoothstep(0.0, 0.035, depth);
  twRough = mix(0.13, 0.75, foam);
  twRough = mix(0.3, twRough, far);

  float bd = distance(P.xz, U.brush.xy) / U.brush.z;
  float aa = fwidth(bd) + 0.0001;
  float ring = smoothstep(aa * 2.2, aa * 0.7, abs(bd - 1.0));
  float dash = 0.6 + 0.4 * smoothstep(-0.2, 0.2, sin(ATAN2(P.z - U.brush.y, P.x - U.brush.x) * 24.0 + t * 2.0));
  float ripple = smoothstep(0.8, 1.0, sin(bd * 26.0 - t * 7.0)) * smoothstep(1.0, 0.5, bd) * U.brushTint.w;
  twEmissive = U.brushTint.xyz * U.brush.w * (ring * dash * 1.4 + ripple * 0.35 + smoothstep(1.0, 0.0, bd) * 0.06);
`;

export class Water {
  readonly mesh: Mesh;
  readonly material: PBRMaterial;

  constructor(scene: Scene, ground: GroundData, noise: BaseTexture, normal: BaseTexture, shared: SharedUniforms, eye: number[]) {
    this.mesh = CreateGround('water', { width: 1800, height: 1800, subdivisions: 8 }, scene);
    this.mesh.isPickable = false;
    this.mesh.receiveShadows = true;
    const mat = (this.material = new PBRMaterial('water', scene));
    mat.metallic = 0;
    mat.roughness = 0.13;
    mat.indexOfRefraction = 1.33;
    mat.albedoColor = Color3.White();
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    mat.forceIrradianceInFragment = true;
    mat.maxSimultaneousLights = 1;
    mat.backFaceCulling = true;
    new SurfacePlugin(mat, {
      name: 'water',
      uniforms: { uvMap: ground.uvMap, eye, air: shared.air, brush: shared.brush, brushTint: shared.brushTint },
      textures: { shapeTex: ground.shape, noiseTex: noise, normTex: normal },
      functions: CLOUDS,
      fragment: FRAGMENT,
    });
    this.mesh.material = mat;
  }
}
