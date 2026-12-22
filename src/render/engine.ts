import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';

export type Backend = 'webgpu' | 'webgl';

/** WebGPU when the browser really delivers a device, otherwise WebGL2. */
export async function createEngine(canvas: HTMLCanvasElement, prefer: Backend | 'auto'): Promise<{ engine: AbstractEngine; backend: Backend; note: string }> {
  let note = '';
  if (prefer !== 'webgl') {
    try {
      const { WebGPUEngine } = await import('@babylonjs/core/Engines/webgpuEngine');
      if (await WebGPUEngine.IsSupportedAsync) {
        const engine = new WebGPUEngine(canvas, { antialias: false, stencil: false, powerPreference: 'high-performance' });
        await engine.initAsync();
        return { engine, backend: 'webgpu', note };
      }
      note = 'WebGPU is not available in this browser';
    } catch (e) {
      note = `WebGPU failed to start (${e instanceof Error ? e.message : String(e)})`;
      // A canvas that has handed out one context type can never give another.
      const fresh = canvas.cloneNode() as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      canvas = fresh;
    }
  }
  const { Engine } = await import('@babylonjs/core/Engines/engine');
  const engine = new Engine(canvas, false, { stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }, false);
  if (engine.version < 2) throw new Error('This game needs WebGPU or WebGL 2.');
  return { engine, backend: 'webgl', note };
}
