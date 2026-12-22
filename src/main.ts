import '@fontsource/marcellus/latin-400.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './ui/style.css';
import { Controls } from './input/controls';
import { createEngine, type Backend } from './render/engine';
import { AutoQuality, QUALITY_ORDER, type QualityName } from './render/quality';
import { View } from './render/view';
import { World } from './sim/world';
import { Hud } from './ui/hud';

const params = new URLSearchParams(location.search);
const nextPaint = () => new Promise<void>((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });
const DEFAULT_SEED = 1989;

async function boot(): Promise<void> {
  let world: World | null = null, view: View | null = null, controls: Controls | null = null;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const wanted = params.get('quality') as QualityName | null;
  let choice: QualityName | 'auto' = wanted && QUALITY_ORDER.includes(wanted) ? wanted : 'auto';
  let active: QualityName = choice === 'auto' ? (coarse ? 'medium' : 'high') : choice;

  const apply = (q: QualityName) => {
    active = q;
    view?.setQuality(q);
    hud.setQuality(choice, active);
  };
  const auto = new AutoQuality(() => {
    const i = QUALITY_ORDER.indexOf(active);
    if (choice === 'auto' && i > 0) apply(QUALITY_ORDER[i - 1]);
  });

  const hud = new Hud({
    mode: (m) => controls?.setMode(m),
    radius: (r) => controls?.setRadius(r),
    hour: (h) => { if (world) world.hour = h; },
    cycle: (on) => { if (world) world.daySpeed = on ? 0.2 : 0; },
    quality: (q) => { choice = q; apply(q === 'auto' ? (coarse ? 'medium' : 'high') : q); },
    newIsland: async (seed) => {
      hud.loading('Raising a new island');
      await nextPaint();
      const next = new World(seed);
      if (world) { next.hour = world.hour; next.daySpeed = world.daySpeed; }
      world = next;
      view!.setWorld(next);
      hud.setSeed(seed);
      hud.setStats(next.stats());
      hud.loading(null);
    },
  });

  try {
    hud.loading('Waking the sea');
    await nextPaint();
    const made = await createEngine(document.getElementById('view') as HTMLCanvasElement, (params.get('engine') as Backend | null) ?? 'auto');
    const { engine, backend, note } = made;
    const canvas = document.getElementById('view') as HTMLCanvasElement;
    if (note) console.info(`${note}; using WebGL 2.`);

    hud.loading('Raising the land');
    await nextPaint();
    const seed = Math.abs(parseInt(params.get('seed') ?? '', 10)) || DEFAULT_SEED;
    world = new World(seed);
    const hour = parseFloat(params.get('hour') ?? '');
    if (hour >= 0 && hour < 24) world.hour = hour;
    hud.setSeed(seed);

    hud.loading('Planting forests');
    await nextPaint();
    view = new View(engine, world);
    apply(active);
    controls = new Controls(canvas, view);
    controls.onToolChange = () => hud.setTool(controls!.tool.mode, controls!.tool.radius);
    controls.onStrokeStart = (x, z) => world!.beginStroke(x, z);
    controls.onStrokeEnd = () => world!.endStroke();
    controls.onToolChange();
    hud.setStats(world.stats());
    hud.setHour(world.hour);
    window.addEventListener('resize', () => view!.resize());

    let last = performance.now(), fps = 60, uiTimer = 0, frames = 0;
    const loop = () => {
      const now = performance.now(), raw = (now - last) / 1000, dt = Math.min(raw, 0.1);
      last = now;
      frames++;
      if (raw > 0) fps += (1 / raw - fps) * 0.05;
      controls!.update(dt);
      const b = controls!.brush;
      if (b.active && b.visible) world!.stroke(b.mode, b.x, b.z, b.radius, dt);
      world!.update(dt);
      view!.frame(dt, b);
      if (choice === 'auto') auto.frame(raw);
      uiTimer += dt;
      if (uiTimer > 0.4) {
        uiTimer = 0;
        const d = view!.drawInfo;
        hud.setStats(world!.stats());
        hud.setHour(world!.hour);
        hud.setPerf(`${Math.round(fps)} fps, ${backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'}, ${d.meshes} draws, ${(d.triangles / 1e6).toFixed(2)}M triangles`);
      }
    };
    await view.ready();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || params.has('still')) view.rig.snap({});
    else view.rig.intro();
    last = performance.now();
    engine.runRenderLoop(loop);
    hud.loading(null);
    // Hooks for automated checks and console tinkering.
    Object.assign(window, { tidewrought: { get world() { return world; }, view, controls, engine, backend, get frames() { return frames; }, get quality() { return active; } } });
  } catch (e) {
    console.error(e);
    hud.fail(e instanceof Error ? e.message : 'Something went wrong while starting.');
  }
}

void boot();
