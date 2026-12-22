export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  /** Upper bound on device pixel ratio actually rendered. */
  maxDpr: number;
  /** Heightfield index stride: 1 = 295k triangles, 2 = 74k, 3 = 33k. */
  terrainStride: number;
  treeFraction: number;
  tufts: number;
  shadowSize: number;
  msaa: number;
  bloom: boolean;
  tiltShift: boolean;
  ssao: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { maxDpr: 1, terrainStride: 3, treeFraction: 0.5, tufts: 0, shadowSize: 1024, msaa: 1, bloom: false, tiltShift: false, ssao: false },
  medium: { maxDpr: 1.25, terrainStride: 2, treeFraction: 0.8, tufts: 7000, shadowSize: 2048, msaa: 2, bloom: true, tiltShift: false, ssao: false },
  high: { maxDpr: 1.5, terrainStride: 1, treeFraction: 1, tufts: 18000, shadowSize: 4096, msaa: 4, bloom: true, tiltShift: true, ssao: false },
  ultra: { maxDpr: 2, terrainStride: 1, treeFraction: 1, tufts: 30000, shadowSize: 4096, msaa: 4, bloom: true, tiltShift: true, ssao: true },
};

export const QUALITY_ORDER: QualityName[] = ['low', 'medium', 'high', 'ultra'];

/** Steps quality down when frame time stays over budget. Never steps up, to avoid oscillation. */
export class AutoQuality {
  private slow = 0;
  private settle = 3;
  private stalls = 0;
  constructor(private onDrop: () => void) {}
  frame(dt: number): void {
    // One long frame is a tab switch or shader compilation; several in a row is a slow machine.
    this.stalls = dt > 0.4 ? this.stalls + 1 : 0;
    if (this.stalls > 0 && this.stalls < 4) return;
    if (this.settle > 0) { this.settle -= dt; return; }
    this.slow = Math.max(0, this.slow + (dt > 1 / 48 ? dt : -dt));
    if (this.slow > 2.5) {
      this.slow = 0;
      this.settle = 3;
      this.onDrop();
    }
  }
}
