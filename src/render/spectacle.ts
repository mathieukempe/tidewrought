import '@babylonjs/core/Particles/particleSystemComponent';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { ContestEvent } from '../sim/contest';
import { hash2 } from '../sim/rng';
import type { World } from '../sim/world';
import { GeoBuilder } from './geoBuilder';
import { Instances } from './instances';
import { SIDE_CLOTH } from './props';

/** A place that sheds particles until it burns out. */
interface Source { x: number; /** Height above whatever surface is there now. */ y: number; z: number; r: number; rate: number; left: number }

/** Emits from any number of short-lived sources through one particle system. */
class Plume {
  readonly system: ParticleSystem;
  private sources: Source[] = [];
  private total = 0;
  private world: World | null = null;

  constructor(name: string, scene: Scene, puff: BaseTexture, setup: (s: ParticleSystem) => void, dir: (d: Vector3) => void) {
    const s = (this.system = new ParticleSystem(name, 900, scene));
    s.particleTexture = puff as never;
    s.emitter = Vector3.Zero();
    s.minEmitPower = s.maxEmitPower = 1;
    s.emitRate = 0;
    s.startPositionFunction = (_m, p) => {
      let pick = Math.random() * this.total, k = this.sources[0];
      for (const q of this.sources) { k = q; pick -= q.rate; if (pick <= 0) break; }
      if (!k) { p.set(0, -50, 0); return; }
      const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * k.r;
      const x = k.x + Math.cos(a) * d, z = k.z + Math.sin(a) * d;
      p.set(x, k.y + (this.world ? Math.max(this.world.hf.sea, this.world.hf.heightAt(x, z)) : 0), z);
    };
    s.startDirectionFunction = (_m, d) => dir(d);
    setup(s);
    s.start();
  }

  add(x: number, y: number, z: number, r: number, rate: number, left: number): void { this.sources.push({ x, y, z, r, rate, left }); }
  clear(): void { this.sources = []; this.system.reset(); }

  update(dt: number, world: World): void {
    this.world = world;
    for (const s of this.sources) s.left -= dt;
    this.sources = this.sources.filter((s) => s.left > 0);
    this.total = this.sources.reduce((n, s) => n + s.rate, 0);
    this.system.emitRate = Math.min(900, this.total);
  }
}

const spread = (k: number) => (Math.random() - 0.5) * k;

/** Everything a contest throws at the island: banners, bolts, waves, fire, mist and blessings. */
export class Spectacle {
  private fire: Plume;
  private ash: Plume;
  private mist: Plume;
  private gold: Plume;
  private spray: Plume;
  private bolts: { mesh: Mesh; left: number }[];
  private boltMat: PBRMaterial;
  private nextBolt = 0;
  private waves: Mesh[];
  private banners: Instances;

  constructor(private scene: Scene, puff: BaseTexture) {
    const colours = (s: ParticleSystem, stops: [number, number, number, number, number][]) => { for (const [t, r, g, b, a] of stops) s.addColorGradient(t, new Color4(r, g, b, a)); };
    this.fire = new Plume('fire', scene, puff, (s) => {
      s.blendMode = ParticleSystem.BLENDMODE_ADD;
      s.minLifeTime = 0.5; s.maxLifeTime = 1.3;
      s.gravity = new Vector3(0, -3.5, 0);
      s.addSizeGradient(0, 0.55); s.addSizeGradient(1, 0.12);
      colours(s, [[0, 1, 0.75, 0.3, 1], [0.4, 1, 0.35, 0.08, 0.8], [1, 0.5, 0.05, 0.02, 0]]);
    }, (d) => d.set(spread(2.4), 2.5 + Math.random() * 3.5, spread(2.4)));
    this.ash = new Plume('ash', scene, puff, (s) => {
      s.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      s.minLifeTime = 1.6; s.maxLifeTime = 3.4;
      s.addSizeGradient(0, 0.5); s.addSizeGradient(1, 2.6);
      colours(s, [[0, 0.2, 0.17, 0.16, 0], [0.15, 0.24, 0.21, 0.2, 0.55], [1, 0.4, 0.38, 0.37, 0]]);
    }, (d) => d.set(0.3 + spread(0.7), 1.1 + Math.random() * 1.2, spread(0.7)));
    this.mist = new Plume('mist', scene, puff, (s) => {
      s.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      s.minLifeTime = 2; s.maxLifeTime = 4;
      s.addSizeGradient(0, 0.8); s.addSizeGradient(1, 2.4);
      colours(s, [[0, 0.7, 0.95, 0.95, 0], [0.3, 0.75, 0.96, 0.95, 0.3], [1, 0.8, 0.95, 1, 0]]);
    }, (d) => d.set(spread(0.5), 0.12 + Math.random() * 0.2, spread(0.5)));
    this.gold = new Plume('gold', scene, puff, (s) => {
      s.blendMode = ParticleSystem.BLENDMODE_ADD;
      s.minLifeTime = 0.9; s.maxLifeTime = 2.2;
      s.addSizeGradient(0, 0.05); s.addSizeGradient(0.3, 0.2); s.addSizeGradient(1, 0.02);
      colours(s, [[0, 1, 0.9, 0.5, 0], [0.2, 1, 0.82, 0.35, 0.9], [1, 0.9, 0.55, 0.15, 0]]);
    }, (d) => d.set(spread(0.5), 0.7 + Math.random() * 0.9, spread(0.5)));
    this.spray = new Plume('spray', scene, puff, (s) => {
      s.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      s.minLifeTime = 0.5; s.maxLifeTime = 1.2;
      s.gravity = new Vector3(0, -4, 0);
      s.addSizeGradient(0, 0.3); s.addSizeGradient(1, 1.3);
      colours(s, [[0, 0.92, 0.98, 1, 0.65], [1, 0.95, 1, 1, 0]]);
    }, (d) => d.set(spread(1.8), 1 + Math.random() * 1.8, spread(1.8)));

    this.boltMat = new PBRMaterial('bolt', scene);
    this.boltMat.unlit = true;
    this.boltMat.albedoColor = new Color3(7, 8.5, 13);
    this.boltMat.backFaceCulling = false;
    this.boltMat.fogEnabled = false;
    this.bolts = [1, 2, 3, 4].map((seed) => {
      const mesh = createBolt(scene, seed);
      mesh.material = this.boltMat;
      mesh.isVisible = false;
      return { mesh, left: 0 };
    });

    const sea = new PBRMaterial('surge', scene);
    sea.metallic = 0;
    sea.roughness = 0.22;
    sea.backFaceCulling = false;
    sea.maxSimultaneousLights = 1;
    this.waves = [0, 1].map((i) => {
      const mesh = createWave(scene, i);
      mesh.material = sea;
      mesh.isVisible = false;
      return mesh;
    });

    const cloth = new PBRMaterial('banner', scene);
    cloth.metallic = 0;
    cloth.roughness = 0.8;
    cloth.maxSimultaneousLights = 1;
    const banner = createBanner(scene);
    banner.material = cloth;
    this.banners = new Instances(banner, 2, true);
  }

  reset(): void {
    for (const p of [this.fire, this.ash, this.mist, this.gold, this.spray]) p.clear();
    for (const b of this.bolts) { b.left = 0; b.mesh.isVisible = false; }
    for (const w of this.waves) w.isVisible = false;
    this.banners.flush(0);
  }

  event(world: World, e: ContestEvent): void {
    const y = 'x' in e ? Math.max(world.hf.sea, world.hf.heightAt(e.x, e.z)) : 0;
    if (e.type === 'bolt') {
      const b = this.bolts[this.nextBolt++ % this.bolts.length];
      b.left = 0.17;
      b.mesh.position.set(e.x, y - 0.1, e.z);
      b.mesh.rotation.y = this.nextBolt * 2.4;
      b.mesh.isVisible = true;
      this.fire.add(e.x, 0.1, e.z, 0.3, 90, 0.25);
      this.ash.add(e.x, 0.2, e.z, 0.4, 10, 1.2);
    } else if (e.type === 'ember') {
      this.fire.add(e.x, 0.1, e.z, 0.5, 120, 0.5);
      this.ash.add(e.x, 0.3, e.z, 0.7, 16, 2);
    } else if (e.type === 'clash') this.ash.add(e.x, 0.1, e.z, 0.5, 7, 0.4);
    else if (e.type === 'lost') this.ash.add(e.x, 0.2, e.z, 0.8, 30, 1.4);
    else if (e.type === 'drowned') this.spray.add(e.x, 0.2, e.z, 1, 70, 0.7);
    else if (e.type === 'taken') this.gold.add(e.x, 0.4, e.z, 1.1, 70, 1);
    else if (e.type === 'cast') {
      if (e.kind === 'meadow') this.gold.add(e.x, 0.2, e.z, e.r, 260, 2.2);
      else if (e.kind === 'lagoon') this.mist.add(e.x, 0.3, e.z, e.r, 110, 3.5);
      else if (e.kind === 'grove') this.gold.add(e.x, 0.2, e.z, e.r, 60, 1.2);
      else if (e.kind === 'peak') this.ash.add(e.x, 9, e.z, e.r * 1.2, 70, 3.5);
      else if (e.kind === 'caldera') { this.fire.add(e.x, 0.6, e.z, 0.9, 420, 2.8); this.ash.add(e.x, 1.6, e.z, 1.3, 90, 4); }
    }
  }

  update(world: World, time: number, dt: number, night: number): void {
    const dim = 1 - night * 0.8;
    this.ash.system.textureMask.set(dim, dim, dim, 1);
    this.mist.system.textureMask.set(dim, dim, dim, 1);
    this.spray.system.textureMask.set(dim, dim, dim, 1);
    for (const b of this.bolts) {
      if (b.left <= 0) continue;
      b.left -= dt;
      b.mesh.isVisible = b.left > 0;
    }
    const live = world.contest?.waves ?? [];
    this.waves.forEach((mesh, i) => {
      const w = live[i];
      mesh.isVisible = !!w;
      if (!w) return;
      const k = w.gone / w.reach, x = w.x + w.dx * w.gone, z = w.z + w.dz * w.gone;
      // Swell up from the sea, then sink into the land.
      const h = w.height * Math.min(1, k * 5) * (1 - 0.45 * k);
      mesh.position.set(x, world.hf.sea - 0.05, z);
      mesh.rotation.y = Math.atan2(w.dx, w.dz);
      mesh.scaling.set(w.width / 2, h, 1 + h * 0.35);
      for (let q = 0; q < 2; q++) {
        const s = spread(w.width * 0.9);
        this.spray.add(x - w.dz * s, Math.max(0.1, world.hf.sea + h * 0.85 - Math.max(world.hf.sea, world.hf.heightAt(x, z))), z + w.dx * s, 0.5, 60, 0.12);
      }
    });
    let n = 0;
    for (const p of world.contest?.people ?? []) {
      if (!p.banner) continue;
      const { x, z } = p.banner, c = SIDE_CLOTH[p.side];
      this.banners.set(n, x, world.hf.heightAt(x, z), z, 0.5 + Math.sin(time * 1.4 + p.side) * 0.16, 1.5);
      this.banners.colour(n++, c[0], c[1], c[2]);
    }
    this.banners.flush(n);
    for (const p of [this.fire, this.ash, this.mist, this.gold, this.spray]) p.update(dt, world);
    void this.scene;
  }
}

function meshFrom(name: string, scene: Scene, pos: number[], idx: number[], col?: number[]): Mesh {
  const m = new Mesh(name, scene), v = new VertexData(), nor: number[] = [];
  VertexData.ComputeNormals(pos, idx, nor);
  v.positions = pos; v.indices = idx; v.normals = nor;
  if (col) v.colors = col;
  v.applyToMesh(m);
  m.isPickable = false;
  return m;
}

/** A forked discharge, drawn as crossed ribbons so it reads from every side. */
function createBolt(scene: Scene, seed: number): Mesh {
  const pos: number[] = [], idx: number[] = [];
  const ribbon = (pts: number[][], w: number) => {
    for (const [ax, az] of [[1, 0], [0, 1]]) {
      const base = pos.length / 3;
      pts.forEach(([x, y, z], i) => {
        const k = w * (0.45 + (0.55 * i) / pts.length);
        pos.push(x - ax * k, y, z - az * k, x + ax * k, y, z + az * k);
        if (i) idx.push(base + i * 2 - 2, base + i * 2 - 1, base + i * 2, base + i * 2 - 1, base + i * 2 + 1, base + i * 2);
      });
    }
  };
  const main = Array.from({ length: 15 }, (_, i) => {
    const k = Math.min(1, i / 4);
    return [(hash2(i, seed) - 0.5) * 1.7 * k, i * 1.5, (hash2(i, seed + 50) - 0.5) * 1.7 * k];
  });
  ribbon(main, 0.13);
  for (const from of [5, 9]) {
    const [x, y, z] = main[from], a = hash2(from, seed + 9) * 6.28;
    ribbon(Array.from({ length: 5 }, (_, i) => [x + Math.cos(a) * i * 0.7 + (hash2(i, seed + from) - 0.5) * 0.5, y - i * 0.75, z + Math.sin(a) * i * 0.7]).reverse(), 0.06);
  }
  return meshFrom(`bolt${seed}`, scene, pos, idx);
}

/** A curling breaker facing +z, two units wide and one high. */
function createWave(scene: Scene, id: number): Mesh {
  // z, height, foam: a long back, a thin white lip and a hollow glassy face.
  const profile = [[-3.4, 0, 0], [-2.4, 0.16, 0], [-1.6, 0.36, 0], [-0.9, 0.62, 0], [-0.35, 0.86, 0], [0, 0.97, 0.12], [0.22, 1, 0.9], [0.42, 0.95, 1], [0.52, 0.84, 0.9], [0.44, 0.74, 0.1], [0.34, 0.56, 0], [0.28, 0.36, 0], [0.34, 0.18, 0.1], [0.6, 0.06, 0.9], [0.95, 0, 1]];
  const pos: number[] = [], col: number[] = [], idx: number[] = [], W = 64, P = profile.length;
  for (let i = 0; i <= W; i++) {
    const u = (i / W) * 2 - 1, fall = Math.sqrt(Math.max(0, 1 - u * u * u * u)), wob = (hash2(i, id + 31) - 0.5) * 0.12;
    for (const [z, y, foam] of profile) {
      pos.push(u, y * fall * (1 + wob), z * (0.6 + 0.4 * fall) - u * u * 1.3 + wob);
      // Streaks of foam run down from the lip.
      const streak = hash2(i, id + 7) > 0.68 ? 0.3 * y : 0, f = Math.min(1, foam * (0.55 + hash2(i * 3, y * 10 + id) * 0.6) + streak);
      const glass = y * y;
      col.push(0.012 + glass * 0.05 + f * 0.75, 0.12 + glass * 0.24 + f * 0.55, 0.2 + glass * 0.2 + f * 0.5, 1);
    }
  }
  for (let i = 0; i < W; i++) for (let j = 0; j < P - 1; j++) {
    const a = i * P + j, b = a + P;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return meshFrom(`surge${id}`, scene, pos, idx, col);
}

function createBanner(scene: Scene): Mesh {
  const b = new GeoBuilder();
  // Tint multiplies everything, so the pole is kept dark and the cloth white.
  b.drum(0, -0.3, 0, 0.055, 0.035, 3.1, 7, '#6b6258', 0.1);
  b.drum(0, 2.8, 0, 0.09, 0, 0.2, 6, '#ffffff', 0);
  const n = 6, y = (i: number, top: boolean) => 2.65 - (top ? 0 : 0.95) + Math.sin(i * 1.1) * 0.05 + (top ? -1 : 1) * i * 0.035;
  const z = (i: number) => Math.sin(i * 1.05) * 0.11;
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const x0 = 0.04 + i * 0.25, x1 = x0 + 0.25;
    b.face([[x0, y(i, false), z(i)], [x1, y(i + 1, false), z(i + 1)], [x1, y(i + 1, true), z(i + 1)], [x0, y(i, true), z(i)]], i === 2 ? '#d9d2c4' : '#ffffff', [x0, 2.2, s * 5], 0.06);
  }
  return b.mesh('banner', scene);
}
