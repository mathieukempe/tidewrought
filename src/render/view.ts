import '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent';
import '@babylonjs/core/Engines/Extensions/engine.multiRender';
import '@babylonjs/core/Engines/WebGPU/Extensions/engine.multiRender';
import '@babylonjs/core/Rendering/prePassRendererSceneComponent';
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { ColorCurves } from '@babylonjs/core/Materials/colorCurves';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Scene } from '@babylonjs/core/scene';
import type { BrushMode } from '../sim/brush';
import { clamp, lerp } from '../sim/noise';
import type { ContestEvent } from '../sim/contest';
import type { World } from '../sim/world';
import { Atmosphere } from './atmosphere';
import { CameraRig } from './cameraRig';
import { Effects } from './effects';
import { GroundData } from './groundData';
import { Props } from './props';
import { Spectacle } from './spectacle';
import { QUALITY, type Quality, type QualityName } from './quality';
import { hexLinear } from './shaderDialect';
import { Terrain, type SharedUniforms } from './terrain';
import { createNoiseTexture, createNormalTexture, createPuffTexture } from './textures';
import { createTiltShift } from './tiltShift';
import { Water } from './water';

/** `tone` replaces the tool colour while aiming a power or pointing where shaping is not allowed. */
export interface BrushView { x: number; z: number; radius: number; visible: boolean; active: boolean; mode: BrushMode; tone?: 'aim' | 'denied' | null }

const TINT: Record<BrushMode, number[]> = { raise: hexLinear('#ffe2a0'), lower: hexLinear('#8fd8ff'), level: hexLinear('#d6ffb0') };
const TONE = { aim: hexLinear('#ffd84a'), denied: hexLinear('#ff5a3c') };

/** Owns every Babylon object. Reads the World, never writes to it. */
export class View {
  readonly scene: Scene;
  readonly rig: CameraRig;
  private atmosphere: Atmosphere;
  private ground: GroundData;
  private terrain: Terrain;
  private water: Water;
  private props!: Props;
  private effects: Effects;
  private spectacle: Spectacle;
  private shadows!: ShadowGenerator;
  private pipeline!: DefaultRenderingPipeline;
  private tilt: PostProcess | null = null;
  private ssao: SSAO2RenderingPipeline | null = null;
  private quality: Quality = QUALITY.high;
  private shared: SharedUniforms = { air: [0, 0, 1, 0], brush: [0, 0, 3, 0], brushTint: [1, 1, 1, 0], sea: [1, 0], tide: [0, 0.3, 0, 0] };
  private eye = [0, 0, 0];
  private noise;
  private time = 0;
  private shadowDirty = true;
  private brushFade = 0;
  private brushHeat = 0;

  constructor(private engine: AbstractEngine, private world: World) {
    const scene = (this.scene = new Scene(engine));
    scene.skipPointerMovePicking = true;
    scene.autoClear = true;
    scene.blockMaterialDirtyMechanism = false;
    this.rig = new CameraRig(scene);
    this.atmosphere = new Atmosphere(scene);
    this.noise = createNoiseTexture(scene).texture;
    const normal = createNormalTexture(scene);
    this.ground = new GroundData(scene);
    this.terrain = new Terrain(scene, this.ground, this.noise, normal, this.shared);
    this.water = new Water(scene, this.ground, this.noise, normal, this.shared, this.eye);
    const puff = createPuffTexture(scene);
    this.effects = new Effects(scene, puff);
    this.spectacle = new Spectacle(scene, puff);
    this.setupImage();
    this.setWorld(world);
  }

  setWorld(world: World): void {
    this.props?.dispose();
    this.world = world;
    const r = world.hf.fullRect();
    this.ground.updateMasks(world, r, false);
    this.ground.updateShape(world, r);
    this.terrain.build(world, this.quality.terrainStride);
    this.props = new Props(this.scene, world, this.noise, this.shared);
    this.props.setQuality(this.quality);
    this.effects.chimneys = this.props.chimneys;
    this.spectacle.reset();
    this.buildShadows();
    world.consumeChanges();
  }

  private setupImage(): void {
    const { scene, engine } = this, cam = this.rig.camera;
    this.pipeline = new DefaultRenderingPipeline('image', true, scene, [cam]);
    const ip = this.pipeline.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.0;
    ip.contrast = 1.12;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 1.5;
    ip.vignetteStretch = 0.4;
    ip.vignetteCameraFov = 0.6;
    ip.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
    const curves = new ColorCurves();
    curves.globalSaturation = 6;
    curves.shadowsHue = 215; curves.shadowsDensity = 28;
    curves.highlightsHue = 38; curves.highlightsDensity = 22;
    ip.colorCurvesEnabled = true;
    ip.colorCurves = curves;
    this.pipeline.bloomThreshold = 0.86;
    this.pipeline.bloomWeight = 0.28;
    this.pipeline.bloomKernel = 72;
    this.pipeline.bloomScale = 0.5;
    void engine;
  }

  /**
   * The island fits one shadow frustum, so a single map is rendered only when something that
   * casts has actually changed. That removes the whole shadow pass from most frames.
   */
  private buildShadows(): void {
    this.shadows?.dispose();
    const sun = this.atmosphere.sun;
    sun.autoUpdateExtends = false;
    sun.autoCalcShadowZBounds = false;
    sun.orthoLeft = -50; sun.orthoRight = 50; sun.orthoTop = 42; sun.orthoBottom = -42;
    sun.shadowMinZ = 20; sun.shadowMaxZ = 200;
    const s = (this.shadows = new ShadowGenerator(this.quality.shadowSize, sun));
    s.usePercentageCloserFiltering = true;
    s.filteringQuality = this.quality.shadowSize >= 4096 ? ShadowGenerator.QUALITY_HIGH : ShadowGenerator.QUALITY_MEDIUM;
    s.bias = 0.0012;
    s.normalBias = 0.012;
    for (const c of this.terrain.chunks) s.addShadowCaster(c, false);
    for (const c of this.props.casters) s.addShadowCaster(c, false);
    s.getShadowMap()!.refreshRate = 0;
    this.shadowDirty = true;
  }

  setQuality(name: QualityName): void {
    const q = (this.quality = QUALITY[name]);
    this.resize();
    this.terrain.setStride(this.world, q.terrainStride);
    this.props.setQuality(q);
    this.pipeline.samples = Math.min(q.msaa, this.engine.getCaps().maxMSAASamples || 1);
    this.pipeline.fxaaEnabled = q.msaa === 1;
    this.pipeline.bloomEnabled = q.bloom;
    if (this.tilt) { this.rig.camera.detachPostProcess(this.tilt); this.tilt.dispose(); this.tilt = null; }
    if (this.ssao) { this.ssao.dispose(); this.ssao = null; }
    if (q.ssao && SSAO2RenderingPipeline.IsSupported) {
      const s = (this.ssao = new SSAO2RenderingPipeline('ssao', this.scene, { ssaoRatio: 0.5, blurRatio: 1 }, [this.rig.camera]));
      s.radius = 1.4; s.totalStrength = 0.9; s.samples = 12; s.maxZ = 200; s.minZAspect = 0.4;
      s.expensiveBlur = true;
    }
    if (q.tiltShift) {
      this.tilt = createTiltShift(this.rig.camera, this.engine);
      this.tilt.onApply = (e) => {
        const w = this.engine.getRenderWidth(), h = this.engine.getRenderHeight();
        // Strongest when close and oblique, like a macro lens; almost none from above.
        const close = clamp(1.25 - this.rig.distance / 150, 0.25, 1), flat = clamp((this.rig.pitch - 0.3) / 0.7, 0, 1);
        e.setFloat4('focus', 0.5, 0.13, 0.42, (h / 1080) * 12 * close * flat);
        e.setFloat2('texel', 1 / w, 1 / h);
      };
    }
    this.buildShadows();
  }

  resize(): void {
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, this.quality.maxDpr));
    this.engine.resize();
  }

  /** World-space point under a canvas pixel, or null over the sky. */
  pick(px: number, py: number): { x: number; y: number; z: number } | null {
    const ray = this.scene.createPickingRay(px, py, Matrix.Identity(), this.rig.camera);
    const o = ray.origin, d = ray.direction;
    const hit = this.world.hf.raycast(o.x, o.y, o.z, d.x, d.y, d.z);
    return hit && { x: hit[0], y: hit[1], z: hit[2] };
  }

  frame(dt: number, brush: BrushView): void {
    const { world, shared } = this;
    this.time += dt;
    const c = world.consumeChanges();
    if (c.terrain) {
      this.terrain.update(world, c.terrain);
      this.ground.updateMasks(world, c.terrain, true);
      if (c.shore) this.ground.updateShore(world);
      this.ground.updateShape(world, c.terrain);
      this.props.onTerrain(c.terrain);
      this.shadowDirty = true;
    } else if (c.shore) this.ground.updateShore(world, true);
    if (c.masks) { this.ground.updateMasks(world, c.masks, false); this.props.onTerrain(c.masks); }
    if (c.props) { this.props.onRocks(); this.shadowDirty = true; }
    if (c.trees.size) this.props.onTrees(c.trees);
    if (c.settlements) this.props.onSettlements();
    if (this.props.animate(dt)) this.shadowDirty = true;
    this.props.updateActors(this.time);
    this.effects.chimneys = this.props.chimneys;

    if (this.atmosphere.update(world.hour)) this.shadowDirty = true;
    const night = this.atmosphere.night;
    this.pipeline.imageProcessing.exposure = lerp(1.22, 3.3, night);
    this.props.glow[0] = night;
    this.props.glow[1] = this.time;

    const swell = Math.sin(this.time * 0.7) * 0.022 + Math.sin(this.time * 0.43) * 0.014;
    this.water.mesh.position.y = world.hf.sea + swell;
    shared.air[0] = this.time * 0.0018;
    shared.air[1] = this.time * 0.0011;
    shared.air[2] = 1 - night * 0.5;
    shared.air[3] = this.time;
    shared.sea[0] = this.atmosphere.strength;
    shared.sea[1] = world.hf.sea + swell;
    shared.tide[0] = world.mean;
    shared.tide[1] = world.high;
    const tide = world.contest?.tide;
    // The mark brightens as the flood approaches.
    shared.tide[2] = tide?.rising ? lerp(1.1, 0.3, clamp((tide.toHigh - 6) / 34, 0, 1)) * lerp(1, 0.4, night) : 0;

    this.brushFade += ((brush.visible ? 1 : 0) - this.brushFade) * Math.min(1, dt * 12);
    this.brushHeat += ((brush.active ? 1 : 0) - this.brushHeat) * Math.min(1, dt * 10);
    const pulse = 1 + this.brushHeat * 0.02 * Math.sin(this.time * 16);
    shared.brush[0] = brush.x; shared.brush[1] = brush.z; shared.brush[2] = brush.radius * pulse;
    shared.brush[3] = this.brushFade * lerp(0.85, 0.45, night);
    const t = brush.tone ? TONE[brush.tone] : TINT[brush.mode];
    shared.brushTint[0] = t[0]; shared.brushTint[1] = t[1]; shared.brushTint[2] = t[2]; shared.brushTint[3] = this.brushHeat;
    this.spectacle.update(world, this.time, dt, night);
    this.effects.update(world, brush.active && brush.visible && !brush.tone, brush.mode, brush.x, brush.z, brush.radius, this.atmosphere.strength);

    this.rig.update(dt, world);
    const p = this.rig.camera.position;
    this.eye[0] = p.x; this.eye[1] = p.y; this.eye[2] = p.z;
    if (this.shadowDirty) {
      this.shadows.getShadowMap()!.resetRefreshCounter();
      // Keep refreshing until every caster's shader is ready.
      this.shadowDirty = !this.castersReady();
    }
    this.scene.render();
  }

  private castersReady(): boolean {
    return [...this.terrain.chunks, ...this.props.casters].every((m) => !m.isVisible || m.subMeshes.every((s) => this.shadows.isReady(s, m.hasThinInstances, false)));
  }

  /** Show what just happened in the contest. */
  onEvents(events: ContestEvent[]): void {
    for (const e of events) this.spectacle.event(this.world, e);
  }

  /** Canvas position of a point in the world, or null when it is behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const p = Vector3.TransformCoordinates(new Vector3(x, y, z), this.scene.getTransformMatrix());
    if (p.z < 0 || p.z > 1) return null;
    const c = this.engine.getRenderingCanvas()!;
    return { x: (p.x * 0.5 + 0.5) * c.clientWidth, y: (0.5 - p.y * 0.5) * c.clientHeight };
  }

  ready(): Promise<void> { return this.scene.whenReadyAsync(); }

  get drawInfo(): { meshes: number; triangles: number } {
    return { meshes: this.scene.getActiveMeshes().length, triangles: Math.round(this.scene.getActiveIndices() / 3) };
  }
}
