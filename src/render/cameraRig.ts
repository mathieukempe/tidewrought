import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { clamp } from '../sim/noise';
import type { World } from '../sim/world';

interface Pose { x: number; z: number; alpha: number; beta: number; radius: number }

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

/** Orbit / pan / zoom around a point on the ground. All input moves a goal pose; the camera eases to it. */
export class CameraRig {
  readonly camera: ArcRotateCamera;
  readonly goal: Pose = { x: 0, z: 0, alpha: -Math.PI / 2 - 0.55, beta: 0.98, radius: 92 };
  private now: Pose;
  private ground = 1;
  private introLeft = 0;

  constructor(scene: Scene) {
    this.camera = new ArcRotateCamera('camera', 0, 1, 90, Vector3.Zero(), scene);
    this.camera.fov = 0.5;
    this.camera.minZ = 1;
    this.camera.maxZ = 2000;
    this.now = { ...this.goal };
  }

  /** Start far out and glide in. */
  intro(): void {
    this.now = { ...this.goal, radius: 170, alpha: this.goal.alpha - 0.9, beta: 1.22 };
    this.introLeft = 3;
  }

  snap(p: Partial<Pose>): void {
    Object.assign(this.goal, p);
    this.now = { ...this.goal };
    this.introLeft = 0;
  }

  orbit(dx: number, dy: number): void {
    this.introLeft = 0;
    this.goal.alpha -= dx;
    this.goal.beta = clamp(this.goal.beta - dy, 0.22, 1.42);
  }

  /** Pan in screen space; units are fractions of the view height. */
  pan(dx: number, dy: number): void {
    this.introLeft = 0;
    const span = this.goal.radius * 2 * Math.tan(this.camera.fov / 2), a = this.now.alpha;
    const fx = -Math.cos(a), fz = -Math.sin(a), rx = -fz, rz = fx;
    const f = (dy * span) / Math.max(0.35, Math.cos(this.now.beta)), r = -dx * span;
    // Right of the view direction in Babylon's left-handed space is (fz, -fx).
    this.goal.x = clamp(this.goal.x + fx * f - rx * r, -44, 44);
    this.goal.z = clamp(this.goal.z + fz * f - rz * r, -44, 44);
  }

  /** Zoom by a factor, drifting towards a ground point so the cursor stays over it. */
  zoom(factor: number, at?: { x: number; z: number } | null): void {
    this.introLeft = 0;
    const next = clamp(this.goal.radius * factor, 9, 175);
    const k = 1 - next / this.goal.radius;
    this.goal.radius = next;
    if (at) {
      this.goal.x = clamp(this.goal.x + (at.x - this.goal.x) * k, -44, 44);
      this.goal.z = clamp(this.goal.z + (at.z - this.goal.z) * k, -44, 44);
    }
  }

  update(dt: number, world: World): void {
    const n = this.now, g = this.goal;
    this.introLeft = Math.max(0, this.introLeft - dt);
    const k = this.introLeft > 0 ? 1.1 : 9;
    n.x = damp(n.x, g.x, k, dt); n.z = damp(n.z, g.z, k, dt);
    n.alpha = damp(n.alpha, g.alpha, k, dt); n.beta = damp(n.beta, g.beta, k, dt);
    n.radius = damp(n.radius, g.radius, k, dt);
    this.ground = damp(this.ground, Math.max(world.hf.sea, world.hf.heightAt(n.x, n.z)) * 0.75 + 0.4, 5, dt);
    const c = this.camera;
    // Lift the view rather than let a hillside swallow the camera.
    let beta = n.beta;
    for (let i = 0; i < 24; i++) {
      const s = Math.sin(beta) * n.radius;
      const x = n.x + Math.cos(n.alpha) * s, z = n.z + Math.sin(n.alpha) * s, y = this.ground + Math.cos(beta) * n.radius;
      const inside = Math.abs(x) < world.hf.half && Math.abs(z) < world.hf.half;
      if (y > (inside ? Math.max(world.hf.sea, world.hf.heightAt(x, z)) : world.hf.sea) + 1.6) break;
      beta -= 0.05;
    }
    c.alpha = n.alpha; c.beta = beta; c.radius = n.radius;
    c.target.set(n.x, this.ground, n.z);
  }

  get distance(): number { return this.now.radius; }
  get pitch(): number { return this.now.beta; }
}
