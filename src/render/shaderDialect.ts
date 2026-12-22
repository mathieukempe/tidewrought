/**
 * A tiny shading dialect that compiles to both GLSL (WebGL2) and WGSL (WebGPU), so every
 * surface shader has exactly one source.
 *
 *   float a = 1.0;            local declarations as in GLSL
 *   float f(vec2 p) { ... }   functions as in GLSL (parameters are read-only)
 *   U.name                    plugin uniform
 *   V.name                    Babylon varying, e.g. V.vPositionW
 *   TEX(name, uv)             filtered fetch (fragment stage, outside of branches)
 *   HEX(#rrggbb)              sRGB colour, converted to a linear vec3
 *   ATAN2(y, x)               two-argument arctangent
 *
 * Not supported by design: ternaries, swizzle assignment, loops, mod().
 */
export type ShaderTarget = 'glsl' | 'wgsl';

const TYPES: Record<string, string> = { float: 'f32', vec2: 'vec2f', vec3: 'vec3f', vec4: 'vec4f' };

export const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export function hexLinear(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [srgbToLinear(((v >> 16) & 255) / 255), srgbToLinear(((v >> 8) & 255) / 255), srgbToLinear((v & 255) / 255)];
}

export function compileShader(src: string, target: ShaderTarget): string {
  let s = src.replace(/\/\/.*$/gm, '').replace(/HEX\((#[0-9a-fA-F]{6})\)/g, (_, h: string) => {
    const [r, g, b] = hexLinear(h);
    return `vec3(${r.toFixed(5)}, ${g.toFixed(5)}, ${b.toFixed(5)})`;
  });
  if (target === 'glsl') {
    return s
      .replace(/\bU\.(\w+)/g, '$1')
      .replace(/\bV\.(\w+)/g, '$1')
      .replace(/\bTEX\((\w+),/g, 'texture2D($1,')
      .replace(/\bATAN2\(/g, 'atan(');
  }
  s = s.replace(/\b(float|vec2|vec3|vec4)\s+(\w+)\s*\(([^)]*)\)\s*\{/g, (_, ret: string, name: string, args: string) => {
    const list = args.trim()
      ? args.split(',').map((a) => {
        const [t, n] = a.trim().split(/\s+/);
        return `${n}: ${TYPES[t]}`;
      }).join(', ')
      : '';
    return `fn ${name}(${list}) -> ${TYPES[ret]} {`;
  });
  return s
    .replace(/\b(float|vec2|vec3|vec4)\s+(\w+)\s*=/g, (_, t: string, n: string) => `var ${n}: ${TYPES[t]} =`)
    .replace(/\bvec([234])\(/g, 'vec$1f(')
    .replace(/\bU\.(\w+)/g, 'uniforms.$1')
    .replace(/\bV\.(\w+)/g, 'fragmentInputs.$1')
    .replace(/\bTEX\((\w+),/g, 'textureSample($1, $1Sampler,')
    .replace(/\bATAN2\(/g, 'atan2(');
}
