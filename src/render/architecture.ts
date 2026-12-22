import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { GeoBuilder } from './geoBuilder';
import { hash2 } from '../sim/rng';

const STONE = '#9a9184', STONE_DARK = '#6f685e', PLASTER = '#eadfc6', TIMBER = '#5a412c', TIMBER_PALE = '#8a6a47';
const THATCH = '#c4a56a', CLAY = '#b8765a', SLATE = '#6d7f92', DOOR = '#6b3f26', IRON = '#3b3835';

/** Separate surfaces so roofs can be tinted per household and windows can glow at night. */
export interface BuildingParts { body: GeoBuilder; roof: GeoBuilder; glass: GeoBuilder }
const parts = (): BuildingParts => ({ body: new GeoBuilder(), roof: new GeoBuilder(), glass: new GeoBuilder() });

/** Rubble footing that runs well below grade so it never floats on uneven ground. */
function footing(g: GeoBuilder, x: number, z: number, w: number, d: number, h = 0.1): void {
  g.box(x, -0.5, z, w, 0.5 + h, d, STONE_DARK, 0.1);
  const n = Math.round((w + d) * 5);
  for (let i = 0; i < n; i++) {
    const t = i / n, along = t * 2 * (w + d);
    const [px, pz] = along < w ? [along - w / 2, d / 2] : along < w + d ? [w / 2, w + d / 2 - along] : along < 2 * w + d ? [w * 1.5 + d - along, -d / 2] : [-w / 2, along - 2 * w - d * 1.5];
    g.box(x + px, h - 0.1 + hash2(i, 3) * 0.02, z + pz, 0.1 + hash2(i, 1) * 0.05, 0.085, 0.1, STONE, 0.45);
  }
}

/** Framed, shuttered window on a wall facing +z (dir 1) or -z (dir -1), or +-x when `side`. */
function window(p: BuildingParts, x: number, y: number, z: number, side: 0 | 1, dir: 1 | -1, w = 0.13, h = 0.16): void {
  const b = p.body, o = 0.012 * dir;
  const put = (g: GeoBuilder, u: number, v: number, ww: number, hh: number, d: number, off: number, c: string) =>
    side ? g.box(x + o + off * dir, v, z + u, d, hh, ww, c) : g.box(x + u, v, z + o + off * dir, ww, hh, d, c);
  put(p.glass, 0, y, w, h, 0.02, 0, '#ffd9a0');
  put(b, 0, y - 0.025, w + 0.07, 0.028, 0.06, 0.01, TIMBER);
  put(b, 0, y + h, w + 0.05, 0.026, 0.045, 0.01, TIMBER);
  put(b, 0, y, 0.014, h, 0.03, 0.006, TIMBER);
  put(b, 0, y + h * 0.5, w, 0.012, 0.03, 0.006, TIMBER);
  for (const s of [-1, 1]) put(b, s * (w / 2 + 0.035), y, 0.055, h, 0.022, 0.012, '#4f7a78');
}

/** Half-timbered block: plaster panels, posts, rails and diagonal braces. */
function timberBlock(p: BuildingParts, x: number, y: number, z: number, w: number, h: number, d: number): void {
  const b = p.body, t = 0.042;
  b.box(x, y, z, w, h, d, PLASTER, 0.05, 0.8);
  const bays = Math.max(2, Math.round(w / 0.36)), deep = Math.max(2, Math.round(d / 0.36));
  for (const s of [-1, 1]) {
    for (let i = 0; i <= bays; i++) b.box(x - w / 2 + (i / bays) * w, y, z + (s * d) / 2, t, h, t, TIMBER);
    for (let i = 1; i < deep; i++) b.box(x + (s * w) / 2, y, z - d / 2 + (i / deep) * d, t, h, t, TIMBER);
    for (const yy of [0, h - t]) {
      b.box(x, y + yy, z + (s * d) / 2, w + t, t, t * 1.1, TIMBER);
      b.box(x + (s * w) / 2, y + yy, z, t * 1.1, t, d + t, TIMBER);
    }
    const bw = w / bays;
    b.beam([x - w / 2, y + t, z + s * (d / 2 + 0.004)], [x - w / 2 + bw, y + h - t, z + s * (d / 2 + 0.004)], 0.03, TIMBER);
    b.beam([x + w / 2, y + t, z + s * (d / 2 + 0.004)], [x + w / 2 - bw, y + h - t, z + s * (d / 2 + 0.004)], 0.03, TIMBER);
  }
}

function door(b: GeoBuilder, x: number, y: number, z: number, h = 0.26): void {
  b.box(x, y, z + 0.014, 0.17, h, 0.03, DOOR, 0.1);
  for (const i of [-1, 0, 1]) b.box(x + i * 0.05, y, z + 0.03, 0.006, h, 0.008, '#4b2b19');
  b.box(x, y + h, z + 0.02, 0.23, 0.035, 0.06, TIMBER);
  for (const s of [-1, 1]) b.box(x + s * 0.1, y, z + 0.02, 0.03, h, 0.05, TIMBER);
  b.box(x + 0.055, y + h * 0.45, z + 0.036, 0.018, 0.018, 0.014, IRON);
  b.box(x, y - 0.075, z + 0.1, 0.26, 0.06, 0.15, STONE, 0.2);
}

function chimney(b: GeoBuilder, x: number, y: number, z: number, h: number): void {
  const courses = Math.round(h / 0.07);
  for (let i = 0; i < courses; i++) {
    const w = 0.15 + (i % 2) * 0.012;
    b.box(x, y + i * 0.07, z, w, 0.068, w, i % 2 ? STONE : '#8b7f70', 0.3);
  }
  b.box(x, y + courses * 0.07, z, 0.2, 0.035, 0.2, STONE_DARK);
  b.drum(x, y + courses * 0.07 + 0.03, z, 0.045, 0.038, 0.08, 7, '#a65b3b');
}

function barrel(b: GeoBuilder, x: number, z: number): void {
  b.drum(x, 0, z, 0.052, 0.06, 0.07, 8, TIMBER_PALE, 0.25, 1, false);
  b.drum(x, 0.07, z, 0.06, 0.05, 0.06, 8, TIMBER_PALE, 0.25);
  b.drum(x, 0.062, z, 0.063, 0.063, 0.014, 8, IRON, 0);
}

function woodpile(b: GeoBuilder, x: number, z: number): void {
  for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) {
    const px = x + (i - (3 - r) / 2) * 0.062;
    b.beam([px, 0.03 + r * 0.054, z - 0.11], [px, 0.03 + r * 0.054, z + 0.11], 0.052, i % 2 ? TIMBER_PALE : '#a07d55');
  }
}

function fence(b: GeoBuilder, pts: [number, number][]): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 0.2));
    for (let k = 0; k <= n; k++) b.box(ax + ((bx - ax) * k) / n, -0.15, az + ((bz - az) * k) / n, 0.028, 0.33, 0.028, TIMBER_PALE, 0.35);
    for (const y of [0.07, 0.13]) b.beam([ax, y, az], [bx, y, bz], 0.018, TIMBER_PALE);
  }
}

function hut(): BuildingParts {
  const p = parts(), b = p.body;
  b.drum(0, -0.45, 0, 0.43, 0.43, 0.5, 12, STONE_DARK, 0.4);
  b.drum(0, 0.05, 0, 0.38, 0.37, 0.33, 12, '#d9c7a0', 0.1, 0.78);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.box(Math.cos(a) * 0.38, 0.03, Math.sin(a) * 0.38, 0.035, 0.36, 0.035, TIMBER_PALE, 0.3);
  }
  door(b, 0, 0.03, 0.37, 0.25);
  // Thatch in three shaggy tiers.
  const tiers: [number, number, number, number][] = [[0.58, 0.36, 0.3, 0.24], [0.43, 0.22, 0.48, 0.24], [0.27, 0.02, 0.66, 0.3]];
  tiers.forEach(([r0, r1, y, h], t) => {
    p.roof.drum(0, y, 0, r0, Math.max(0.0, r1), h, 18, THATCH, 0.42, 0.72, false);
    p.roof.drum(0, y - 0.05, 0, r0 * 0.96, r0, 0.05, 18, '#8d6f3a', 0.4, 1, false);
    for (let i = 0; i < 18; i++) {
      const a = ((i + (t & 1) * 0.5) / 18) * Math.PI * 2;
      p.roof.box(Math.cos(a) * r0 * 0.98, y - 0.075, Math.sin(a) * r0 * 0.98, 0.05, 0.075 + hash2(i, t) * 0.03, 0.05, '#b18d4b', 0.5);
    }
  });
  b.beam([0, 0.9, 0], [0.03, 1.04, 0], 0.03, TIMBER);
  woodpile(b, -0.62, 0.1);
  barrel(b, 0.5, 0.32);
  return p;
}

function cottage(): BuildingParts {
  const p = parts(), b = p.body, w = 0.98, d = 0.66, h = 0.4;
  footing(b, 0, 0, w + 0.06, d + 0.06);
  timberBlock(p, 0, 0.08, 0, w, h, d);
  p.roof.gable(0, 0.44, 0, w + 0.2, d + 0.24, 0.44, 6, CLAY);
  for (const s of [-1, 1] as const) {
    b.gableWall((s * w) / 2, 0.46, 0, d, 0.36, PLASTER, s);
    b.beam([s * (w / 2 + 0.01), 0.46, 0], [s * (w / 2 + 0.01), 0.82, 0], 0.035, TIMBER);
    window(p, s * (w / 2), 0.52, 0.0, 1, s, 0.1, 0.11);
  }
  door(b, 0.05, 0.08, d / 2);
  window(p, -0.29, 0.2, d / 2, 0, 1);
  window(p, 0.34, 0.2, d / 2, 0, 1);
  window(p, -0.2, 0.2, -d / 2, 0, -1);
  window(p, 0.24, 0.2, -d / 2, 0, -1);
  chimney(b, 0.3, 0.5, -0.12, 0.56);
  barrel(b, -0.44, 0.46);
  barrel(b, -0.31, 0.5);
  woodpile(b, 0.68, -0.05);
  fence(b, [[-0.55, -0.42], [-0.92, -0.42], [-0.92, 0.42], [-0.6, 0.42]]);
  return p;
}

function manor(): BuildingParts {
  const p = parts(), b = p.body;
  footing(b, 0, -0.08, 1.4, 0.76);
  footing(b, -0.42, 0.42, 0.62, 0.62);
  // main hall: stone ground floor under a jettied timber storey
  b.box(0, 0.06, -0.08, 1.32, 0.34, 0.68, '#b5a992', 0.05, 0.8);
  for (let i = 0; i < 26; i++) b.box(-0.62 + hash2(i, 8) * 1.24, 0.1 + hash2(i, 9) * 0.24, 0.262, 0.1, 0.05, 0.012, STONE, 0.5);
  timberBlock(p, 0, 0.4, -0.08, 1.42, 0.36, 0.78);
  p.roof.gable(0, 0.72, -0.08, 1.62, 1.0, 0.56, 8, CLAY);
  // cross wing
  b.box(-0.42, 0.06, 0.42, 0.56, 0.34, 0.5, '#b5a992', 0.05, 0.8);
  timberBlock(p, -0.42, 0.4, 0.42, 0.62, 0.34, 0.56);
  p.roof.at(-0.42, 0, 0.36, Math.PI / 2).gable(0, 0.7, 0, 0.94, 0.82, 0.48, 7, CLAY).at(0, 0, 0);
  b.at(-0.42, 0, 0, -Math.PI / 2).gableWall(0.7, 0.72, 0, 0.62, 0.4, PLASTER, 1).at(0, 0, 0);
  b.beam([-0.42, 0.72, 0.705], [-0.42, 1.1, 0.705], 0.035, TIMBER);
  for (const s of [-1, 1] as const) {
    b.gableWall(s * 0.71, 0.74, -0.08, 0.78, 0.46, PLASTER, s);
    window(p, s * 0.71, 0.5, -0.1, 1, s);
    window(p, s * 0.71, 0.86, -0.08, 1, s, 0.1, 0.12);
  }
  window(p, -0.42, 0.5, 0.7, 0, 1, 0.18, 0.16);
  window(p, -0.42, 0.16, 0.67, 0, 1, 0.16, 0.15);
  window(p, 0.12, 0.5, 0.31, 0, 1);
  window(p, 0.5, 0.5, 0.31, 0, 1);
  window(p, 0.54, 0.16, 0.26, 0, 1);
  for (const x of [-0.45, 0, 0.45]) window(p, x, 0.5, -0.47, 0, -1);
  door(b, 0.2, 0.08, 0.26, 0.27);
  // dormer
  b.box(0.36, 0.86, 0.2, 0.24, 0.22, 0.26, PLASTER, 0.05);
  window(p, 0.36, 0.9, 0.33, 0, 1, 0.1, 0.12);
  p.roof.at(0.36, 0, 0.16, Math.PI / 2).gable(0, 1.06, 0, 0.42, 0.34, 0.17, 3, CLAY).at(0, 0, 0);
  chimney(b, 0.46, 0.86, -0.22, 0.66);
  chimney(b, -0.5, 0.86, -0.22, 0.6);
  barrel(b, 0.62, 0.38);
  barrel(b, 0.75, 0.32);
  woodpile(b, 0.92, -0.2);
  fence(b, [[-0.8, -0.55], [-1.15, -0.55], [-1.15, 0.8], [-0.8, 0.8]]);
  return p;
}

function keep(): BuildingParts {
  const p = parts(), b = p.body;
  const tower = (x: number, z: number, r: number, h: number, cap: number, sides = 14) => {
    b.drum(x, -0.6, z, r * 1.22, r * 1.12, 0.72, sides, STONE_DARK, 0.3);
    const rows = Math.round(h / 0.11);
    for (let i = 0; i < rows; i++) b.at(x, 0, z, i & 1 ? Math.PI / sides : 0).drum(0, 0.1 + i * 0.11, 0, r * (1.04 - i * 0.004), r * (1.036 - i * 0.004), 0.11, sides, i % 3 ? '#b8ae9b' : '#a69c8b', 0.24, 0.92, false);
    b.at(0, 0, 0);
    const y = 0.1 + rows * 0.11;
    b.drum(x, y, z, r * 1.02, r * 1.24, 0.09, sides, STONE);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      if (i % 2 === 0) b.at(x + Math.cos(a) * r * 1.13, y + 0.09, z + Math.sin(a) * r * 1.13, -a).box(0, 0, 0, 0.055, 0.1, r * 0.42, STONE, 0.3);
    }
    b.at(0, 0, 0);
    const levels = 5;
    for (let i = 0; i < levels; i++) {
      const t0 = i / levels, t1 = Math.min(1, (i + 1.2) / levels), flare = 1.02;
      const r0 = r * flare * Math.pow(1 - t0, 1.08), r1 = r * flare * Math.pow(1 - t1, 1.08);
      p.roof.drum(x, y + 0.1 + t0 * cap, z, r0, Math.max(0, r1), (t1 - t0) * cap, sides + 2, SLATE, 0.4, 0.8, false);
    }
    p.roof.drum(x, y + 0.1 + cap - 0.03, z, 0.02, 0.012, 0.12, 5, '#c9a24a');
    for (let k = 0; k < 4; k++) {
      const a = k * 1.9 + 0.5, yy = 0.35 + k * (h - 0.4) * 0.26;
      p.glass.at(x + Math.cos(a) * r, yy, z + Math.sin(a) * r, -a).box(0, 0, 0, 0.04, 0.17, 0.06, '#ffd9a0').at(0, 0, 0);
      b.at(x + Math.cos(a) * r, yy, z + Math.sin(a) * r, -a).box(0, 0.17, 0, 0.07, 0.03, 0.12, STONE).box(0, -0.03, 0, 0.08, 0.03, 0.12, STONE).at(0, 0, 0);
    }
    return y;
  };
  const top = tower(-0.42, -0.2, 0.36, 1.5, 0.85);
  tower(0.72, 0.4, 0.2, 0.85, 0.5, 10);
  // great hall
  footing(b, 0.3, -0.1, 1.0, 0.76, 0.12);
  b.box(0.3, 0.1, -0.1, 0.94, 0.62, 0.68, '#c0b59f', 0.04, 0.8);
  for (let i = 0; i < 40; i++) {
    const front = i & 1 ? 1 : -1;
    b.box(-0.12 + hash2(i, 5) * 0.84, 0.16 + hash2(i, 6) * 0.5, -0.1 + front * 0.342, 0.1, 0.05, 0.012, STONE, 0.5);
  }
  p.roof.gable(0.3, 0.7, -0.1, 1.06, 0.9, 0.52, 8, SLATE);
  b.gableWall(0.77, 0.72, -0.1, 0.68, 0.42, '#c0b59f', 1);
  for (const x of [0.08, 0.34, 0.6]) {
    window(p, x, 0.38, 0.24, 0, 1, 0.09, 0.22);
    window(p, x, 0.38, -0.44, 0, -1, 0.09, 0.22);
    b.box(x - 0.13, 0.1, 0.27, 0.05, 0.5, 0.07, STONE);
  }
  window(p, 0.77, 0.45, -0.1, 1, 1, 0.12, 0.24);
  door(b, 0.21, 0.1, 0.24, 0.24);
  // curtain wall with a gate
  const wall = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az), r = -Math.atan2(bz - az, bx - ax);
    b.at((ax + bx) / 2, 0, (az + bz) / 2, r).box(0, -0.6, 0, len, 0.94, 0.1, '#a89e8c', 0.1);
    for (let i = 0; i < len / 0.15; i++) b.box(-len / 2 + 0.05 + i * 0.15, 0.34, 0, 0.08, 0.07, 0.11, STONE, 0.3);
    b.at(0, 0, 0);
  };
  wall(0.72, 0.4, 0.14, 0.74);
  wall(-0.12, 0.78, -0.78, 0.5);
  wall(-0.78, 0.5, -0.74, -0.1);
  // banner
  b.beam([-0.42, top + 0.9, -0.2], [-0.42, top + 1.3, -0.2], 0.018, TIMBER);
  p.roof.face([[-0.42, top + 1.28, -0.2], [-0.14, top + 1.22, -0.2], [-0.42, top + 1.12, -0.2]], '#d4552f', [-0.3, top + 1.2, -0.1], 0);
  p.roof.face([[-0.42, top + 1.28, -0.2], [-0.14, top + 1.22, -0.2], [-0.42, top + 1.12, -0.2]], '#d4552f', [-0.3, top + 1.2, -0.3], 0);
  return p;
}

export interface BuildingMeshes { body: Mesh; roof: Mesh; glass: Mesh }

export function createBuildings(scene: Scene): BuildingMeshes[] {
  return [hut, cottage, manor, keep].map((make, i) => {
    const p = make();
    return { body: p.body.mesh(`body${i}`, scene), roof: p.roof.mesh(`roof${i}`, scene), glass: p.glass.mesh(`glass${i}`, scene) };
  });
}

/** Windmill tower and its rotor, modelled around the hub so it can spin. */
export function createWindmill(scene: Scene): { tower: Mesh; rotor: Mesh } {
  const b = new GeoBuilder(), r = new GeoBuilder();
  b.drum(0, -0.5, 0, 0.36, 0.34, 0.58, 10, STONE_DARK, 0.4);
  for (let i = 0; i < 8; i++) b.drum(0, 0.08 + i * 0.12, 0, 0.31 - i * 0.016, 0.294 - i * 0.016, 0.12, 10, i % 2 ? PLASTER : '#ddd0b3', 0.12, 0.92, false);
  b.drum(0, 1.03, 0, 0.23, 0.2, 0.06, 10, TIMBER);
  b.drum(0, 1.09, 0, 0.22, 0.12, 0.13, 10, CLAY, 0.4, 0.8);
  b.drum(0, 1.22, 0, 0.12, 0, 0.1, 10, CLAY, 0.4);
  b.beam([0, 1.08, 0.1], [0, 1.08, 0.33], 0.05, TIMBER);
  door(b, 0, 0.08, 0.3, 0.26);
  b.box(0.12, 0.62, 0.23, 0.08, 0.1, 0.03, TIMBER);
  r.box(0, -0.04, 0, 0.08, 0.08, 0.05, TIMBER);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    r.beam([0, 0, 0], [c * 0.72, s * 0.72, 0], 0.028, TIMBER);
    const q = (u: number, v: number): [number, number, number] => [c * u - s * v, s * u + c * v, 0.012 + v * 0.12];
    for (const back of [-1, 1]) r.face([q(0.18, 0.02), q(0.7, 0.02), q(0.7, 0.17), q(0.18, 0.17)], '#efe6d0', [0, 0, back * 5], 0.05);
    for (let i = 0; i <= 5; i++) r.beam(q(0.18 + i * 0.104, 0), q(0.18 + i * 0.104, 0.18), 0.012, TIMBER);
  }
  return { tower: b.mesh('mill', scene), rotor: r.mesh('rotor', scene) };
}

export function createBoat(scene: Scene): Mesh {
  const b = new GeoBuilder();
  const rib: [number, number, number][] = [[-0.5, 0.05, 0.16], [-0.3, 0.15, 0.09], [0, 0.18, 0.07], [0.3, 0.14, 0.1], [0.55, 0.005, 0.2]];
  for (let i = 0; i < rib.length - 1; i++) {
    const [za, wa, ya] = rib[i], [zb, wb, yb] = rib[i + 1];
    for (const s of [-1, 1]) {
      b.face([[s * wa, ya + 0.04, za], [s * wb, yb + 0.04, zb], [s * wb * 0.45, -0.08, zb * 0.9], [s * wa * 0.45, -0.08, za * 0.9]], '#7d5534', [0, 0.05, (za + zb) / 2], 0.2);
      b.face([[s * wa, ya + 0.04, za], [s * wb, yb + 0.04, zb], [s * wb * 0.8, 0.02, zb * 0.95], [s * wa * 0.8, 0.02, za * 0.95]], '#a37a4e', [s * 5, 0, 0], 0.2);
      b.beam([s * wa, ya + 0.045, za], [s * wb, yb + 0.045, zb], 0.022, '#c9a06a');
    }
    b.face([[-wa * 0.8, 0.02, za * 0.95], [wa * 0.8, 0.02, za * 0.95], [wb * 0.8, 0.02, zb * 0.95], [-wb * 0.8, 0.02, zb * 0.95]], '#8d6844', [0, -5, 0]);
  }
  b.beam([0, 0, 0.08], [0, 0.95, 0.08], 0.028, TIMBER);
  b.beam([0, 0.2, 0.08], [0.1, 0.2, -0.46], 0.02, TIMBER);
  for (const side of [-1, 1]) {
    b.face([[0, 0.9, 0.06], [0.05, 0.55, -0.24], [0.1, 0.22, -0.44], [0, 0.22, 0.06]], '#f1e4c8', [side * 5, 0.4, 0], 0.03);
    b.face([[0, 0.86, 0.1], [0, 0.18, 0.5], [0, 0.2, 0.12]], '#d8683f', [side * 5, 0.4, 0], 0.03);
  }
  return b.mesh('boat', scene);
}

/** Tiny islander: tunic, head and hat. The tunic takes the instance tint. */
export function createVillager(scene: Scene): Mesh {
  const b = new GeoBuilder();
  b.drum(0, 0, 0, 0.05, 0.028, 0.13, 7, '#e8e0d0', 0.1, 0.7);
  b.drum(0, 0.125, 0, 0.022, 0.028, 0.025, 7, '#e3b48e', 0);
  b.drum(0, 0.15, 0, 0.028, 0.018, 0.022, 7, '#e3b48e', 0);
  b.drum(0, 0.162, 0, 0.045, 0.02, 0.012, 7, '#d8bf7f', 0);
  b.drum(0, 0.174, 0, 0.022, 0.01, 0.022, 7, '#d8bf7f', 0);
  return b.mesh('villager', scene);
}

/** Two-winged gull; the wing tips are flagged by |x| so the shader can flap them. */
export function createGull(scene: Scene): Mesh {
  const b = new GeoBuilder();
  for (const up of [-1, 1]) for (const s of [-1, 1]) {
    b.face([[0, 0, 0.05], [s * 0.13, 0.01, 0.03], [s * 0.13, 0.01, -0.03], [0, 0, -0.05]], '#f4f4f0', [0, up * 5, 0], 0);
    b.face([[s * 0.13, 0.01, 0.03], [s * 0.27, 0, -0.045], [s * 0.13, 0.01, -0.03]], '#c3cace', [0, up * 5, 0], 0);
  }
  b.beam([0, 0, -0.09], [0, 0, 0.09], 0.032, '#ffffff');
  return b.mesh('gull', scene);
}
