import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { compileShader } from './shaderDialect';

const TAPS = 18;

/** Golden-angle disc blur that grows away from a horizontal focus band: the "miniature" lens. */
function body(): string {
  let s = `
  float band = abs(P.y - U.focus.x) - U.focus.y;
  float blur = clamp(band / U.focus.z, 0.0, 1.0);
  float rad = blur * blur * U.focus.w;
  vec4 acc = TEX(textureSampler, P);
  float total = 1.0;
  float k = 0.0;
  vec4 c = acc;`;
  for (let i = 1; i <= TAPS; i++) {
    const r = Math.sqrt(i / TAPS), a = i * 2.39996323;
    s += `
  c = TEX(textureSampler, P + vec2(${(Math.cos(a) * r).toFixed(4)}, ${(Math.sin(a) * r).toFixed(4)}) * rad * U.texel);
  k = 1.0 + 3.0 * smoothstep(0.7, 1.0, max(c.x, max(c.y, c.z)));
  acc = acc + c * k;
  total = total + k;`;
  }
  return s;
}

export function createTiltShift(camera: Camera, engine: AbstractEngine): PostProcess {
  const wgsl = engine.isWebGPU;
  const code = compileShader(body(), wgsl ? 'wgsl' : 'glsl');
  if (wgsl) {
    ShaderStore.ShadersStoreWGSL['tiltShiftFragmentShader'] = `
      varying vUV: vec2f;
      var textureSamplerSampler: sampler;
      var textureSampler: texture_2d<f32>;
      uniform focus: vec4f;
      uniform texel: vec2f;
      @fragment
      fn main(input: FragmentInputs) -> FragmentOutputs {
        var P: vec2f = input.vUV;
        ${code}
        fragmentOutputs.color = vec4f((acc / total).rgb, 1.0);
      }`;
  } else {
    ShaderStore.ShadersStore['tiltShiftFragmentShader'] = `
      precision highp float;
      varying vec2 vUV;
      uniform sampler2D textureSampler;
      uniform vec4 focus;
      uniform vec2 texel;
      void main() {
        vec2 P = vUV;
        ${code}
        gl_FragColor = vec4((acc / total).rgb, 1.0);
      }`;
  }
  return new PostProcess('tiltShift', 'tiltShift', {
    uniforms: ['focus', 'texel'], size: 1, camera, engine, samplingMode: 2,
    shaderLanguage: wgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
  });
}
