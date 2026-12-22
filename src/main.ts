import '@fontsource/marcellus/latin-400.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './ui/style.css';
import { Controls, type Aim } from './input/controls';
import { createEngine, type Backend } from './render/engine';
import { AutoQuality, QUALITY_ORDER, type QualityName } from './render/quality';
import { View } from './render/view';
import type { ContestEvent } from './sim/contest';
import { World } from './sim/world';
import { Hud, POWER_TEXT } from './ui/hud';

const params = new URLSearchParams(location.search);
const nextPaint = () => new Promise<void>((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });
const DEFAULT_SEED = 1989;
const STAGE_KEY = 'tidewrought.stage';
const stageSeed = (stage: number) => 1 + ((DEFAULT_SEED - 1 + (stage - 1) * 7919) % 99999);
// Storage may be blocked in an embedded preview; progress then lasts for the visit.
const load = () => { try { return Math.max(1, parseInt(localStorage.getItem(STAGE_KEY) ?? '', 10) || 1); } catch { return 1; } };
const save = (n: number) => { try { localStorage.setItem(STAGE_KEY, String(n)); } catch { /* not available */ } };

async function boot(): Promise<void> {
  let world: World | null = null, view: View | null = null, controls: Controls | null = null;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const wanted = params.get('quality') as QualityName | null;
  let choice: QualityName | 'auto' = wanted && QUALITY_ORDER.includes(wanted) ? wanted : 'auto';
  let active: QualityName = choice === 'auto' ? (coarse ? 'medium' : 'high') : choice;

  let stage = load(), paused = false, busy = false;

  const pause = (on: boolean) => { paused = on; hud.setPaused(on); };
  const begin = async (seed: number, contest: boolean) => {
    hud.loading('Raising a new island');
    await nextPaint();
    const next = new World(seed, contest, stage);
    if (contest) next.hour = 8;
    else if (world && !world.contest) { next.hour = world.hour; next.daySpeed = world.daySpeed; }
    world = next;
    view!.setWorld(next);
    controls!.setAim(null);
    hud.setMode(contest);
    hud.setSeed(seed);
    hud.setStats(next.stats());
    hud.setHour(next.hour);
    if (contest) {
      hud.setContest(next.contest!);
      const home = next.contest!.settlements(0)[0];
      if (home) view!.rig.snap({ x: home.x * 0.7, z: home.z * 0.7, radius: 62 });
    }
    pause(false);
    hud.loading(null);
  };

  const request = (what: Aim | 'pause') => {
    const c = world?.contest;
    if (!c || !controls || busy) return;
    if (what === 'pause') { pause(!paused); return; }
    if (controls.aim?.what === what) { controls.setAim(null); return; }
    if (what === 'banner') {
      if (c.people[0].banner) { c.setBanner(0, null); hud.say('Banner lifted. Your bands are free to settle'); return; }
      controls.setAim({ what, radius: 1.5 });
      hud.say('Choose where your people should gather');
      return;
    }
    const why = c.blocked(0, what), t = POWER_TEXT[what];
    if (why === 'form') hud.say(`${t.name} needs a ${t.form}. ${t.how}`);
    else if (why === 'faith') hud.say(`${t.name} needs more faith. Your people give it as they grow`);
    else { controls.setAim({ what, radius: c.radius(0, what) }); hud.say(`${t.does}. Choose a place`); }
  };

  const tell = (e: ContestEvent) => {
    if (e.type === 'cast' && e.side) hud.say(`The Ashfolk call ${POWER_TEXT[e.kind].name}`);
    else if (e.type === 'gained' && !e.side) hud.say(`Your ${POWER_TEXT[e.kind].form} grants ${POWER_TEXT[e.kind].name}`);
    else if (e.type === 'gone' && !e.side) hud.say(`You have lost your ${POWER_TEXT[e.kind].form}, and ${POWER_TEXT[e.kind].name} with it`);
    else if (e.type === 'taken') hud.say(e.side ? 'The Ashfolk have taken a dwelling' : 'Your people have taken a dwelling');
    else if (e.type === 'drowned' && !e.side) hud.say('The sea has taken one of your dwellings');
    else if (e.type === 'flood') hud.say('High water. The flood leaves fresh silt');
    else if (e.type === 'over') void finish(e.winner === 0);
  };

  const finish = async (won: boolean) => {
    busy = true;
    const lost = stage;
    if (won) save(++stage);
    await new Promise((r) => setTimeout(r, 1800));
    const again = await hud.card(won
      ? { title: 'The island is yours', text: `Island ${lost} is settled. The Ashfolk on the next one are quicker and more devout.`, yes: `Go to island ${stage}`, no: 'Shape freely' }
      : { title: 'The Ashfolk hold the island', text: 'Your last dwelling is gone. The same land will be waiting.', yes: 'Try again', no: 'Shape freely' });
    busy = false;
    await begin(again ? stageSeed(stage) : world!.seed, again);
  };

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
    newIsland: (seed) => { if (!busy) void begin(seed, !!world?.contest); },
    request,
    play: (contest) => { if (!busy) void begin(contest ? stageSeed(stage) : world!.seed, contest); },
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
    const seedGiven = params.has('seed'), seed = Math.abs(parseInt(params.get('seed') ?? '', 10)) || DEFAULT_SEED;
    world = new World(seed);
    const hour = parseFloat(params.get('hour') ?? '');
    if (hour >= 0 && hour < 24) world.hour = hour;
    hud.setSeed(seed);

    hud.loading('Planting forests');
    await nextPaint();
    view = new View(engine, world);
    apply(active);
    controls = new Controls(canvas, view);
    controls.onToolChange = () => hud.setTool(controls!.tool.mode, controls!.tool.radius, controls!.aim?.what ?? null);
    controls.onRequest = request;
    controls.onAim = (what, x, z) => {
      const c = world!.contest;
      if (!c) return;
      if (what === 'banner') { c.setBanner(0, { x, z }); hud.say('Your people will march to the banner'); }
      else if (!c.cast(0, what, x, z)) hud.say(what === 'bay' ? 'No open sea can reach that place' : 'That is not possible right now');
    };
    controls.onStrokeStart = (x, z) => world!.beginStroke(x, z);
    controls.onStrokeEnd = () => world!.endStroke();
    controls.onToolChange();
    hud.setStats(world.stats());
    hud.setHour(world.hour);
    window.addEventListener('resize', () => view!.resize());

    let last = performance.now(), warned = 0, fps = 60, uiTimer = 0, frames = 0;
    const loop = () => {
      const now = performance.now(), raw = (now - last) / 1000, dt = Math.min(raw, 0.1);
      last = now;
      frames++;
      if (raw > 0) fps += (1 / raw - fps) * 0.05;
      controls!.update(dt);
      const b = controls!.brush;
      const contest = world!.contest;
      b.tone = controls!.aim ? 'aim' : contest && !contest.canShape(0, b.x, b.z) ? 'denied' : null;
      if (b.active && b.visible && !paused) {
        if (!contest) world!.stroke(b.mode, b.x, b.z, b.radius, dt);
        else if (!contest.shape(0, b.mode, b.x, b.z, b.radius, dt, world!.levelTarget) && now - warned > 5000) {
          warned = now;
          hud.say(b.tone ? 'You can only shape land close to your own people' : 'Out of silt. Dig somewhere to gather more');
        }
      }
      if (contest) {
        // Nights pass quickly, so most of a match is played in daylight.
        world!.daySpeed = world!.hour > 19 || world!.hour < 5 ? 0.2 : 0.045;
      }
      if (!paused && !busy) world!.update(dt);
      const events = contest?.consumeEvents() ?? [];
      view!.onEvents(events);
      view!.frame(paused ? 0 : dt, b);
      if (contest) hud.setMarks(contest, (x, y, z) => view!.project(x, y, z));
      events.forEach(tell);
      if (choice === 'auto') auto.frame(raw);
      uiTimer += dt;
      if (uiTimer > 0.25) {
        uiTimer = 0;
        if (contest) hud.setContest(contest);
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
    const mode = params.get('mode');
    if (mode === 'contest') await begin(seedGiven ? seed : stageSeed(stage), true);
    else if (mode !== 'free') {
      busy = true;
      void hud.card({ title: 'Tidewrought', text: stage > 1 ? `You have reached island ${stage}.` : 'Two peoples share one island, and the sea wants it back.', yes: stage > 1 ? `Contest island ${stage}` : 'Contest the island', no: 'Shape freely', rules: true })
        .then((yes) => { busy = false; if (yes) void begin(seedGiven ? seed : stageSeed(stage), true); });
    }
    // Hooks for automated checks and console tinkering.
    Object.assign(window, { tidewrought: { get world() { return world; }, view, controls, engine, backend, get frames() { return frames; }, get quality() { return active; } } });
  } catch (e) {
    console.error(e);
    hud.fail(e instanceof Error ? e.message : 'Something went wrong while starting.');
  }
}

void boot();
