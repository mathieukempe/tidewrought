import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines';
import { compileShader } from './shaderDialect';

export type UniformValue = number[];

export interface SurfaceSpec {
  name: string;
  /** Uniform name -> live array (length 1, 2, 3 or 4); mutate in place to animate. */
  uniforms?: Record<string, UniformValue>;
  textures?: Record<string, BaseTexture>;
  /** Helper functions for the fragment stage. */
  functions?: string;
  /**
   * Fragment body, run before lighting. May write: normalW, surfaceAlbedo, alpha, and the
   * extra outputs twRough, twAo (occlusion) and twEmissive.
   */
  fragment?: string;
  /** Vertex body, run once the world position is known. May write worldPos. */
  vertexWorld?: string;
}

/** Injects dialect code into PBRMaterial so custom surfaces keep Babylon's lighting, shadows and fog. */
export class SurfacePlugin extends MaterialPluginBase {
  private spec: SurfaceSpec;

  constructor(material: PBRMaterial, spec: SurfaceSpec) {
    super(material, spec.name, 200, { [`TW_${spec.name.toUpperCase()}`]: false }, false, false);
    this.spec = spec;
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }

  override isCompatible(): boolean { return true; }
  override getClassName(): string { return `Surface_${this.spec.name}`; }

  override prepareDefines(defines: MaterialDefines): void {
    defines[`TW_${this.spec.name.toUpperCase()}`] = true;
  }

  override getSamplers(samplers: string[]): void { samplers.push(...Object.keys(this.spec.textures ?? {})); }

  override getActiveTextures(list: BaseTexture[]): void { list.push(...Object.values(this.spec.textures ?? {})); }

  override hasTexture(t: BaseTexture): boolean { return Object.values(this.spec.textures ?? {}).includes(t); }

  override isReadyForSubMesh(): boolean {
    return Object.values(this.spec.textures ?? {}).every((t) => t.isReady());
  }

  override getUniforms() {
    const kind = (v: number[]) => (v.length === 1 ? 'float' : `vec${v.length}`);
    const entries = Object.entries(this.spec.uniforms ?? {});
    const decl = entries.map(([n, v]) => `uniform ${kind(v)} ${n};`).join('\n');
    return { ubo: entries.map(([name, v]) => ({ name, size: v.length, type: kind(v) })), vertex: decl, fragment: decl };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    for (const [name, v] of Object.entries(this.spec.uniforms ?? {})) {
      if (v.length === 1) ubo.updateFloat(name, v[0]);
      else if (v.length === 2) ubo.updateFloat2(name, v[0], v[1]);
      else if (v.length === 3) ubo.updateFloat3(name, v[0], v[1], v[2]);
      else ubo.updateFloat4(name, v[0], v[1], v[2], v[3]);
    }
    for (const [name, t] of Object.entries(this.spec.textures ?? {})) ubo.setTexture(name, t);
  }

  override getCustomCode(type: string, language?: ShaderLanguage): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL;
    const c = (s = '') => compileShader(s, wgsl ? 'wgsl' : 'glsl');
    if (type === 'vertex') {
      return this.spec.vertexWorld ? { CUSTOM_VERTEX_UPDATE_WORLDPOS: this.wrapVertex(c(this.spec.vertexWorld), wgsl) } : null;
    }
    const tex = Object.keys(this.spec.textures ?? {})
      .map((n) => (wgsl ? `var ${n}Sampler: sampler;\nvar ${n}: texture_2d<f32>;` : `uniform sampler2D ${n};`)).join('\n');
    const reflect = wgsl ? 'uniforms\\.vReflectivityColor' : 'vReflectivityColor';
    const reflectName = wgsl ? 'uniforms.vReflectivityColor' : 'vReflectivityColor';
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `${tex}\n${c(this.spec.functions)}`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: c(`
        float twRough = ${reflectName}.g;
        float twAo = 1.0;
        vec3 twEmissive = vec3(0.0, 0.0, 0.0);
        ${this.spec.fragment ?? ''}
        vec4 twReflect = vec4(${reflectName}.r, twRough, ${reflectName}.b, ${reflectName}.a);`),
      [`!reflectivityOut=reflectivityBlock\\(\\s*${reflect}`]: 'reflectivityOut=reflectivityBlock(\ntwReflect',
      '!#include<pbrBlockLightmapInit>': `aoOut.ambientOcclusionColor=${wgsl ? 'vec3f' : 'vec3'}(twAo,twAo,twAo);\n#include<pbrBlockLightmapInit>`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: 'finalEmissive=finalEmissive+twEmissive;',
    };
  }

  private wrapVertex(body: string, wgsl: boolean): string {
    return `${body}\n${wgsl ? 'vertexOutputs.vPositionW' : 'vPositionW'}=worldPos.xyz;`;
  }
}
