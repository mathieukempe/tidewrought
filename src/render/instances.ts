import '@babylonjs/core/Meshes/thinInstanceMesh';
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';

/** Fixed-capacity thin-instance buffer for one mesh. */
export class Instances {
  private m: Float32Array;
  private c: Float32Array | null;
  private dirtyM = false;
  private dirtyC = false;

  constructor(readonly mesh: Mesh, readonly capacity: number, coloured = false) {
    this.m = new Float32Array(Math.max(1, capacity) * 16);
    this.c = coloured ? new Float32Array(Math.max(1, capacity) * 4).fill(1) : null;
    mesh.thinInstanceSetBuffer('matrix', this.m, 16, false);
    if (this.c) mesh.thinInstanceSetBuffer('color', this.c, 4, false);
    mesh.thinInstanceCount = 0;
    mesh.doNotSyncBoundingInfo = true;
    mesh.setBoundingInfo(new BoundingInfo(new Vector3(-50, -6, -50), new Vector3(50, 22, 50)));
    mesh.alwaysSelectAsActiveMesh = true;
  }

  set(i: number, x: number, y: number, z: number, rot: number, sx: number, sy = sx, sz = sx): void {
    const c = Math.cos(rot), s = Math.sin(rot), m = this.m, o = i * 16;
    m[o] = c * sx; m[o + 1] = 0; m[o + 2] = -s * sx; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = s * sz; m[o + 9] = 0; m[o + 10] = c * sz; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    this.dirtyM = true;
  }

  /** Yaw plus a spin around the instance's own forward axis (rotors) or a roll (boats). */
  setSpun(i: number, x: number, y: number, z: number, yaw: number, spin: number, scale: number): void {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cs = Math.cos(spin), ss = Math.sin(spin), m = this.m, o = i * 16;
    m[o] = cs * cy * scale; m[o + 1] = ss * scale; m[o + 2] = -cs * sy * scale; m[o + 3] = 0;
    m[o + 4] = -ss * cy * scale; m[o + 5] = cs * scale; m[o + 6] = ss * sy * scale; m[o + 7] = 0;
    m[o + 8] = sy * scale; m[o + 9] = 0; m[o + 10] = cy * scale; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    this.dirtyM = true;
  }

  colour(i: number, r: number, g: number, b: number): void {
    this.c!.set([r, g, b, 1], i * 4);
    this.dirtyC = true;
  }

  flush(count: number): void {
    // Babylon uploads only the visible range, so rows revealed later need a fresh upload.
    if (count > this.mesh.thinInstanceCount) this.dirtyM = true;
    // The instance-colour shader variant is only chosen while attributes are dirty.
    if (count > 0 && !this.mesh.thinInstanceCount) this.mesh._markSubMeshesAsAttributesDirty();
    this.mesh.thinInstanceCount = Math.min(count, this.capacity);
    this.mesh.isVisible = count > 0;
    if (this.dirtyM) this.mesh.thinInstanceBufferUpdated('matrix');
    if (this.dirtyC) this.mesh.thinInstanceBufferUpdated('color');
    this.dirtyM = this.dirtyC = false;
  }
}
