import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { Rect } from '../sim/heightfield';
import { lerp } from '../sim/noise';
import { Rng } from '../sim/rng';
import { GRID, Species, type World } from '../sim/world';
import { createBoat, createBuildings, createGull, createVillager, createWindmill } from './architecture';
import { createBroadleaf, createConifer, createRock, createTuft } from './flora';
import { Instances } from './instances';
import type { Quality } from './quality';
import { CLOUDS } from './shaderChunks';
import { hexLinear } from './shaderDialect';
import { SurfacePlugin } from './surfacePlugin';
import type { SharedUniforms } from './terrain';

const SCALE = [0.95, 1.05, 1.08, 1.12];
const ROOF_TINTS = ['#ffffff', '#ffd9b8', '#e8b8a4', '#e8cf9c', '#b9c4cc', '#d8a890'].map(hexLinear);
const TUNICS = ['#c8553d', '#3f7c85', '#e0b04a', '#6a7f3f', '#8a5a83', '#dfe3da'].map(hexLinear);
const MAX_TUFTS = 30000;
const MAX_PEOPLE = 360;
/** The Ashfolk roof in plum and slate; multipliers over red clay, blue slate and thatch. */
const ASH_ROOF = [[0.42, 0.34, 0.75], [0.34, 1.0, 3.6], [0.34, 1.0, 3.6], [1.9, 0.65, 1.25]];
/** In a contest clothing shows allegiance. */
export const SIDE_CLOTH = ['#d8502c', '#7a4fc0'].map(hexLinear);

/** Everything standing on the ground: forests, rocks, grass, dwellings, people, boats and gulls. */
export class Props {
  readonly casters: Mesh[] = [];
  /** [night glow, time] */
  readonly glow: number[] = [0, 0];
  private trees: Instances[];
  private treeSlot: Int32Array;
  private treeMesh: Uint8Array;
  private treeCounts: number[][] = [];
  private treeSize: Float32Array;
  private animating = new Set<number>();
  private treeLimit: number;
  private rocks: Instances[];
  private tufts: Instances;
  private tuftPos: Float32Array;
  private tuftCount = 0;
  private houses: { body: Instances; roof: Instances; glass: Instances }[];
  private houseSize = new Map<string, number>();
  private mills: { tower: Instances; rotor: Instances };
  private millAt: { x: number; y: number; z: number; rot: number }[] = [];
  private people: Instances;
  private boats: Instances;
  private gulls: Instances;
  /** Chimney tops in world space, consumed by the smoke emitter. */
  chimneys: [number, number, number][] = [];

  constructor(private scene: Scene, private world: World, noise: BaseTexture, shared: SharedUniforms) {
    const surface = (name: string, rough: number, vertexWorld = '', fragment = '', extra = {}) => {
      const m = new PBRMaterial(name, scene);
      m.metallic = 0;
      m.roughness = rough;
      m.maxSimultaneousLights = 1;
      new SurfacePlugin(m, {
        name, uniforms: { air: shared.air, ...extra }, textures: { noiseTex: noise }, functions: CLOUDS, vertexWorld,
        fragment: `surfaceAlbedo = surfaceAlbedo * cloudShade(V.vPositionW.xz);\n${fragment}`,
      });
      return m;
    };
    const wind = (k: string) => `
      float sway = max(0.0, positionUpdated.y) * ${k};
      float gust = sin(U.air.w * 1.3 + worldPos.x * 0.35 + worldPos.z * 0.22) + 0.5 * sin(U.air.w * 3.1 + worldPos.x * 1.7 + worldPos.z * 1.3);
      worldPos.x += gust * sway;
      worldPos.z += gust * sway * 0.6;`;
    const foliage = surface('foliage', 0.82, wind('0.02'));
    foliage.backFaceCulling = false;
    const grass = surface('grass', 0.9, wind('0.14'), 'normalW = normalize(vec3(normalW.x * 0.3, 1.0, normalW.z * 0.3));');
    grass.backFaceCulling = false;
    const masonry = surface('masonry', 0.84);
    const glass = surface('glass', 0.25, '', `
      vec3 pane = surfaceAlbedo;
      float lit = step(0.22, fract(sin(floor(V.vPositionW.x * 1.4) * 12.9 + floor(V.vPositionW.z * 1.4) * 78.2) * 437.5));
      twEmissive = pane * vec3(1.0, 0.62, 0.26) * U.glow.x * lit * (5.0 + 0.6 * sin(U.glow.y * 7.0 + V.vPositionW.x * 9.0));
      surfaceAlbedo = mix(vec3(0.05, 0.08, 0.1), pane * 0.3, U.glow.x);`, { glow: this.glow });
    const wings = surface('gull', 0.8, `
      float beat = sin(U.air.w * 7.0 + finalWorld[3].x * 3.0);
      worldPos.y += abs(positionUpdated.x) * beat * 1.1;`);
    wings.backFaceCulling = false;

    const T = world.trees;
    const meshes = [createConifer(scene, 1), createConifer(scene, 2), createBroadleaf(scene, 3), createBroadleaf(scene, 4), createBroadleaf(scene, 5, true)];
    this.treeMesh = new Uint8Array(T.length);
    this.treeSlot = new Int32Array(T.length);
    this.treeSize = Float32Array.from(T, (t) => (t.alive ? t.growth : 0));
    const counts = [0, 0, 0, 0, 0];
    T.forEach((t, i) => {
      const m = t.species === Species.Shrub ? 4 : t.species * 2 + (i & 1);
      this.treeMesh[i] = m;
      this.treeSlot[i] = counts[m]++;
      if (i % 64 === 63 || i === T.length - 1) this.treeCounts.push([...counts]);
    });
    this.treeLimit = T.length;
    this.trees = meshes.map((mesh, k) => {
      mesh.material = foliage;
      mesh.receiveShadows = true;
      this.casters.push(mesh);
      return new Instances(mesh, counts[k], true);
    });
    T.forEach((t, i) => {
      const inst = this.trees[this.treeMesh[i]], v = 0.78 + t.tint * 0.42;
      // A few broadleaves turn amber; conifers drift between blue-green and olive.
      if (t.species === Species.Broadleaf && t.tint > 0.9) inst.colour(this.treeSlot[i], 1.9, 1.02, 0.55);
      else if (t.species === Species.Conifer) inst.colour(this.treeSlot[i], v * 0.95, v, lerp(1.25, 0.8, t.tint));
      else inst.colour(this.treeSlot[i], v * lerp(0.85, 1.25, (t.tint * 7) % 1), v, v * 0.9);
      this.placeTree(i);
    });

    const R = world.rocks;
    this.rocks = [7, 8].map((seed) => {
      const mesh = createRock(scene, seed);
      mesh.material = masonry;
      mesh.receiveShadows = true;
      this.casters.push(mesh);
      return new Instances(mesh, Math.ceil(R.length / 2), true);
    });
    R.forEach((r, i) => { const k = 0.62 + r.tint * 0.4; this.rocks[i & 1].colour(i >> 1, k, k, k); });
    this.placeRocks();

    this.tufts = new Instances(createTuft(scene), MAX_TUFTS, true);
    this.tufts.mesh.material = grass;
    this.tufts.mesh.receiveShadows = true;
    this.tuftPos = new Float32Array(MAX_TUFTS * 4);
    this.scatterTufts();

    this.houses = createBuildings(scene).map((b) => {
      for (const m of [b.body, b.roof]) { m.material = masonry; m.receiveShadows = true; this.casters.push(m); }
      b.glass.material = glass;
      return { body: new Instances(b.body, 64), roof: new Instances(b.roof, 64, true), glass: new Instances(b.glass, 64) };
    });
    const mill = createWindmill(scene);
    for (const m of [mill.tower, mill.rotor]) { m.material = masonry; m.receiveShadows = true; }
    this.casters.push(mill.tower);
    this.mills = { tower: new Instances(mill.tower, 64), rotor: new Instances(mill.rotor, 64) };

    const villager = createVillager(scene);
    villager.material = masonry;
    this.people = new Instances(villager, MAX_PEOPLE, true);
    const boat = createBoat(scene);
    boat.material = masonry;
    this.boats = new Instances(boat, 8);
    const gull = createGull(scene);
    gull.material = wings;
    this.gulls = new Instances(gull, 18);
    this.placeHouses(1);
    this.updateActors(0);
  }

  setQuality(q: Quality): void {
    const T = this.world.trees.length;
    this.treeLimit = Math.floor(T * q.treeFraction);
    const row = this.treeCounts[Math.max(0, Math.min(this.treeCounts.length - 1, Math.ceil(this.treeLimit / 64) - 1))] ?? [0, 0, 0, 0, 0];
    this.trees.forEach((t, k) => t.flush(row[k]));
    this.tufts.flush(Math.min(q.tufts, this.tuftCount));
  }

  private placeTree(i: number): void {
    const t = this.world.trees[i], g = this.treeSize[i] * t.scale * 0.92;
    this.trees[this.treeMesh[i]].set(this.treeSlot[i], t.x, t.y - 0.03, t.z, t.rot, g, g * (0.88 + ((t.tint * 13) % 1) * 0.3), g);
  }

  private placeRocks(): void {
    this.world.rocks.forEach((r, i) => this.rocks[i & 1].set(i >> 1, r.x, r.y + r.sy * 0.12, r.z, r.rot, r.sx, r.sy, r.sz));
    this.rocks[0].flush(Math.ceil(this.world.rocks.length / 2));
    this.rocks[1].flush(Math.floor(this.world.rocks.length / 2));
  }

  private scatterTufts(): void {
    const { world: w } = this, rng = new Rng(w.seed + 5), hf = w.hf;
    let n = 0;
    for (let i = 0; i < MAX_TUFTS * 6 && n < MAX_TUFTS; i++) {
      const x = rng.range(-42, 42), z = rng.range(-42, 42), y = hf.heightAt(x, z);
      if (y < 0.7 || y > 7.5) continue;
      const g = Math.round(hf.gridX(z)) * GRID + Math.round(hf.gridX(x));
      if (w.field[g] > 0 || w.path[g] > 0.1 || w.forest[g] > 0.6 || hf.slopeAt(x, z) > 0.55) continue;
      this.tuftPos.set([x, z, rng.range(0, 6.28), rng.range(0.6, 1.25)], n * 4);
      const k = rng.range(0.75, 1.15);
      this.tufts.colour(n, k * rng.range(0.9, 1.25), k, k * 0.85);
      this.tufts.set(n, x, y, z, this.tuftPos[n * 4 + 2], this.tuftPos[n * 4 + 3]);
      n++;
    }
    this.tuftCount = n;
  }

  private moveTufts(r: Rect): void {
    const { hf, path, field } = this.world, x0 = hf.worldX(r.x0), x1 = hf.worldX(r.x1), z0 = hf.worldX(r.z0), z1 = hf.worldX(r.z1);
    for (let i = 0; i < this.tuftCount; i++) {
      const x = this.tuftPos[i * 4], z = this.tuftPos[i * 4 + 1];
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      const y = hf.heightAt(x, z), g = Math.round(hf.gridX(z)) * GRID + Math.round(hf.gridX(x));
      const ok = y > 0.6 && y < 8 && field[g] === 0 && path[g] < 0.2 && hf.slopeAt(x, z) < 0.7;
      this.tufts.set(i, x, y, z, this.tuftPos[i * 4 + 2], ok ? this.tuftPos[i * 4 + 3] : 0);
    }
    this.tufts.flush(this.tufts.mesh.thinInstanceCount);
  }

  onTerrain(r: Rect): void { this.moveTufts(r); }
  onRocks(): void { this.placeRocks(); }
  onTrees(ids: Set<number>): void { for (const i of ids) this.animating.add(i); }

  /** Advance grow/shrink animations. Returns true while anything casting a shadow is moving. */
  animate(dt: number): boolean {
    let busy = false;
    if (this.animating.size) {
      busy = true;
      for (const i of this.animating) {
        const t = this.world.trees[i], goal = t.alive ? t.growth : 0, d = goal - this.treeSize[i];
        this.treeSize[i] += Math.sign(d) * Math.min(Math.abs(d), dt * 2.2);
        this.placeTree(i);
        if (this.treeSize[i] === goal) this.animating.delete(i);
      }
      for (const t of this.trees) t.flush(t.mesh.thinInstanceCount);
    }
    return this.placeHouses(dt) || busy;
  }

  private housesSettled = false;
  onSettlements(): void { this.housesSettled = false; }

  private placeHouses(dt: number): boolean {
    if (this.housesSettled) return false;
    this.housesSettled = true;
    const n = [0, 0, 0, 0];
    let mills = 0;
    this.chimneys = [];
    this.millAt = [];
    const seen = new Set<string>();
    for (const s of this.world.settlements) {
      const key = `${s.id}:${s.level}`, k = n[s.level]++, h = this.houses[s.level];
      seen.add(key);
      // New or upgraded dwellings rise out of the ground.
      const size = Math.min(1, (this.houseSize.get(key) ?? (dt >= 1 ? 1 : 0.05)) + dt * 1.6);
      this.houseSize.set(key, size);
      if (size < 1) this.housesSettled = false;
      const c = SCALE[s.level], g = c * (0.7 + 0.3 * size), gy = c * size;
      for (const part of [h.body, h.roof, h.glass]) part.set(k, s.x, s.y, s.z, s.rot, g, gy, g);
      const tint = s.side ? ASH_ROOF[s.level] : s.level === 3 ? ROOF_TINTS[0] : ROOF_TINTS[Math.floor(s.tint * ROOF_TINTS.length)];
      h.roof.colour(k, tint[0], tint[1], tint[2]);
      if (s.level > 0 && size === 1) {
        const [cx, cy, cz] = [[0, 0, 0], [0.3, 1.2, -0.12], [0.46, 1.65, -0.22], [0.3, 1.4, -0.1]][s.level];
        const co = Math.cos(s.rot), si = Math.sin(s.rot);
        this.chimneys.push([s.x + (cx * co + cz * si) * c, s.y + cy * c, s.z + (-cx * si + cz * co) * c]);
      }
      if (s.mill && s.level > 0 && s.fields.length > 3) {
        const [fx, fz] = s.fields[0], x = fx + 0.5, z = fz + 0.5;
        const m = { x, y: this.world.hf.heightAt(x, z), z, rot: s.rot + 0.5 };
        this.mills.tower.set(mills++, m.x, m.y, m.z, m.rot, 1.05);
        this.millAt.push(m);
      }
    }
    for (const k of this.houseSize.keys()) if (!seen.has(k)) this.houseSize.delete(k);
    this.houses.forEach((h, i) => { h.body.flush(n[i]); h.roof.flush(n[i]); h.glass.flush(n[i]); });
    this.mills.tower.flush(mills);
    return true;
  }

  /** Per-frame movers; none of these touch the cached shadow map. */
  updateActors(time: number): void {
    let n = 0;
    const { contest, hf } = this.world;
    const wear = (side: number, tint: number) => (contest ? SIDE_CLOTH[side] : TUNICS[Math.floor(tint * TUNICS.length)]);
    const put = (x: number, y: number, z: number, heading: number, phase: number, cloth: number[], k: number) => {
      if (n >= MAX_PEOPLE) return;
      const c = cloth;
      this.people.set(n, x, y + Math.abs(Math.sin(phase)) * 0.016, z, heading, k);
      this.people.colour(n++, c[0], c[1], c[2]);
    };
    for (const w of this.world.walkers) put(w.x, w.y, w.z, w.heading, w.phase, wear(w.side, w.tint), 1.25);
    for (const s of this.world.settlers) put(s.x, s.y, s.z, s.heading, time * 9, wear(s.side, 0.5), 1.5);
    // A band marches as a loose column, one figure for every four people.
    for (const b of contest?.bands ?? []) {
      const count = Math.min(9, 1 + Math.ceil(b.size / 4)), c = Math.cos(b.heading), s = Math.sin(b.heading);
      for (let i = 0; i < count; i++) {
        const jitter = b.fighting ? Math.sin(time * 11 + i * 2.3 + b.id) * 0.12 : 0;
        const side = ((i % 3) - 1) * 0.24 + jitter, back = -Math.floor(i / 3) * 0.28 + jitter;
        const x = b.x + c * side + s * back, z = b.z - s * side + c * back;
        put(x, Math.max(hf.sea - 0.08, hf.heightAt(x, z)), z, b.heading + jitter * 4, time * 11 + i * 1.7, wear(b.side, 0), 1.9);
      }
    }
    this.people.flush(n);
    this.world.boats.forEach((b, i) => this.boats.setSpun(i, b.x, hf.sea + 0.03 + Math.sin(b.phase * 1.3) * 0.025, b.z, b.heading, Math.sin(b.phase * 1.1) * 0.07, 1.25));
    this.boats.flush(this.world.boats.length);
    this.millAt.forEach((m, i) => this.mills.rotor.setSpun(i, m.x + Math.sin(m.rot) * 0.35, m.y + 1.134, m.z + Math.cos(m.rot) * 0.35, m.rot, time * 0.9 + i, 1.05));
    this.mills.rotor.flush(this.millAt.length);
    for (let i = 0; i < 18; i++) {
      const flock = Math.floor(i / 6), a = time * (0.11 + flock * 0.02) + flock * 2.1 + (i % 6) * 0.09, r = 21 + flock * 5 + Math.sin(i * 4.1) * 1.4;
      const y = 8.5 + flock * 1.6 + Math.sin(time * 0.5 + i * 1.7) * 0.6;
      this.gulls.setSpun(i, Math.cos(a) * r, y, Math.sin(a) * r, -a, -0.25, 1.5);
    }
    this.gulls.flush(18);
  }

  dispose(): void {
    for (const m of [...this.trees, ...this.rocks, this.tufts, this.people, this.boats, this.gulls, this.mills.tower, this.mills.rotor, ...this.houses.flatMap((h) => [h.body, h.roof, h.glass])]) m.mesh.dispose();
    for (const n of ['foliage', 'grass', 'masonry', 'glass', 'gull']) this.scene.getMaterialByName(n)?.dispose();
  }
}
