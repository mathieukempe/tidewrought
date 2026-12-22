import '@babylonjs/core/Particles/particleSystemComponent';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { Scene } from '@babylonjs/core/scene';
import type { BrushMode } from '../sim/brush';
import type { World } from '../sim/world';

/** Chimney smoke and the dust or spray thrown up while sculpting. */
export class Effects {
  chimneys: [number, number, number][] = [];
  private smoke: ParticleSystem;
  private dust: ParticleSystem;
  private brush = { x: 0, z: 0, r: 3 };
  private world: World | null = null;

  constructor(scene: Scene, puff: BaseTexture) {
    const smoke = (this.smoke = new ParticleSystem('smoke', 500, scene));
    smoke.particleTexture = puff as never;
    smoke.emitter = Vector3.Zero();
    smoke.startPositionFunction = (_m, p) => {
      const c = this.chimneys[Math.floor(Math.random() * this.chimneys.length)];
      if (c) p.set(c[0], c[1], c[2]);
      else p.set(0, -50, 0);
    };
    smoke.startDirectionFunction = (_m, d) => { d.set(0.12 + Math.random() * 0.08, 0.34 + Math.random() * 0.1, 0.06 + Math.random() * 0.08); };
    smoke.minLifeTime = 3; smoke.maxLifeTime = 5.5;
    smoke.minEmitPower = smoke.maxEmitPower = 1;
    smoke.addSizeGradient(0, 0.09); smoke.addSizeGradient(1, 0.75);
    smoke.addColorGradient(0, new Color4(0.72, 0.7, 0.68, 0));
    smoke.addColorGradient(0.12, new Color4(0.74, 0.72, 0.7, 0.42));
    smoke.addColorGradient(1, new Color4(0.8, 0.8, 0.82, 0));
    smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    smoke.minAngularSpeed = -0.5; smoke.maxAngularSpeed = 0.5;
    smoke.emitRate = 0;
    smoke.start();

    const dust = (this.dust = new ParticleSystem('dust', 700, scene));
    dust.particleTexture = puff as never;
    dust.emitter = Vector3.Zero();
    dust.startPositionFunction = (_m, p) => {
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * this.brush.r * 0.85;
      const x = this.brush.x + Math.cos(a) * r, z = this.brush.z + Math.sin(a) * r;
      p.set(x, Math.max(this.world?.hf.sea ?? 0, this.world?.hf.heightAt(x, z) ?? 0) + 0.05, z);
    };
    dust.startDirectionFunction = (_m, d) => { d.set((Math.random() - 0.5) * 0.9, 0.5 + Math.random() * 1.1, (Math.random() - 0.5) * 0.9); };
    dust.gravity = new Vector3(0, -0.9, 0);
    dust.minLifeTime = 0.7; dust.maxLifeTime = 1.7;
    dust.addSizeGradient(0, 0.18); dust.addSizeGradient(1, 1.1);
    dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    dust.emitRate = 0;
    dust.start();
    this.setDustColour(0.76, 0.66, 0.5);
  }

  private setDustColour(r: number, g: number, b: number): void {
    const d = this.dust;
    d.color1 = new Color4(r, g, b, 0.5);
    d.color2 = new Color4(r * 0.86, g * 0.86, b * 0.86, 0.36);
    d.colorDead = new Color4(r, g, b, 0);
  }

  update(world: World, active: boolean, mode: BrushMode, x: number, z: number, r: number, light: number): void {
    this.world = world;
    this.brush = { x, z, r };
    this.smoke.emitRate = Math.min(90, this.chimneys.length * 5);
    const lit = 0.02 + 0.98 * light ** 2.8;
    this.smoke.textureMask.set(lit, lit, lit * 1.04, 1);
    this.dust.emitRate = active ? 40 + r * 26 : 0;
    if (!active) return;
    const wet = world.hf.heightAt(x, z) < world.hf.sea + 0.1, k = 0.25 + 0.75 * light;
    if (wet) this.setDustColour(0.86 * k, 0.95 * k, 0.97 * k);
    else if (mode === 'lower') this.setDustColour(0.55 * k, 0.45 * k, 0.35 * k);
    else this.setDustColour(0.76 * k, 0.67 * k, 0.51 * k);
  }
}
