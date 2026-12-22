import { applyBrush, type BrushMode } from './brush';
import { Contest, type Side } from './contest';
import { Heightfield, unionRect, type Rect } from './heightfield';
import { generateIsland } from './island';
import { Noise, clamp, smoothstep } from './noise';
import { findPath, type Polyline } from './paths';
import { Rng, hash2 } from './rng';

export const GRID = 385;
export const WORLD_SIZE = 96;
export const TICK = 1 / 20;

export enum Species { Conifer, Broadleaf, Shrub }

export interface Tree {
  x: number; y: number; z: number;
  species: Species;
  scale: number;
  rot: number;
  tint: number;
  /** 0..1 current size. */
  growth: number;
  alive: boolean;
  /** Held in reserve for the Wildwood; never regrows on its own. */
  spare?: boolean;
}

export interface Rock { x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number; tint: number }

/** 0 hut, 1 cottage, 2 manor, 3 keep. */
export type Level = 0 | 1 | 2 | 3;

export interface Settlement {
  id: number;
  x: number; y: number; z: number;
  rot: number;
  level: Level;
  /** Highest level the surrounding ground can support. */
  potential: Level;
  pop: number;
  tint: number;
  mill: boolean;
  /** Whose people live here. Always 0 outside a contest. */
  side: Side;
  /** Seconds spent under water, seconds left overgrown, seconds of tide-fed harvest. */
  soak: number; snare: number; kissed: number;
  fields: [number, number][];
}

export interface Walker { x: number; y: number; z: number; heading: number; phase: number; tint: number; path: number; t: number; dir: 1 | -1; side: Side }
export interface Settler { x: number; z: number; tx: number; tz: number; y: number; heading: number; side: Side }
export interface Boat { x: number; z: number; heading: number; phase: number; range: number }

export const CAPACITY = [6, 14, 32, 70] as const;
const MAX_SETTLEMENTS = 64;
const SPARE_TREES = 260;

export interface Stats { followers: number; dwellings: number; land: number; trees: number }

/** What changed since the renderer last looked. The sim never calls into rendering code. */
export interface Changes {
  terrain: Rect | null;
  shore: boolean;
  /** Area whose surface masks (paths, plots, forest floor) changed. */
  masks: Rect | null;
  settlements: boolean;
  props: boolean;
  trees: Set<number>;
}

const none = (): Changes => ({ terrain: null, shore: false, masks: null, settlements: false, props: false, trees: new Set() });

export class World {
  readonly seed: number;
  readonly hf = new Heightfield(GRID, WORLD_SIZE);
  /** Per-vertex surface masks, 0..1: trodden earth, cultivation, forest floor. */
  readonly path = new Float32Array(GRID * GRID);
  readonly field = new Float32Array(GRID * GRID);
  readonly forest = new Float32Array(GRID * GRID);
  readonly trees: Tree[] = [];
  readonly rocks: Rock[] = [];
  settlements: Settlement[] = [];
  roads: Polyline[] = [];
  walkers: Walker[] = [];
  settlers: Settler[] = [];
  boats: Boat[] = [];
  /** Hours, 0..24. */
  hour = 9.2;
  /** Hours of game time per real second. */
  daySpeed = 0;
  elapsed = 0;
  /** Average sea level, and the height the next flood will reach. Both constant without a contest. */
  mean = 0;
  high = 0.3;
  /** Two rival peoples, tides and powers. Null while shaping freely. */
  readonly contest: Contest | null;

  readonly rng: Rng;
  private acc = 0;
  private slowTimer = 0;
  private nextId = 1;
  private roadsStale = 0;
  /** Dwelling pairs still waiting for a route; one is solved per tick so rebuilding never hitches. */
  private roadJob: { edges: [Settlement, Settlement][]; roads: Polyline[]; sides: Side[] } | null = null;
  private roadSides: Side[] = [];
  private shoreLevel = 0;
  private changes = none();
  private spares: number[] = [];
  private treeGrid = new Map<number, number[]>();
  /** Height the current levelling stroke works towards. */
  levelTarget = 0;
  private stroking = false;
  /** Edited area whose derived data (shore, occlusion, farms) is still to be refreshed. */
  private stale: Rect | null = null;
  private staleAo: Rect | null = null;
  private staleCoast = false;
  private strokeFrame = 0;

  constructor(seed: number, contest = false, stage = 1) {
    this.seed = seed;
    this.rng = new Rng(seed ^ 0x5bd1e995);
    generateIsland(this.hf, seed);
    this.seedSettlements(contest);
    this.hf.updateShore();
    this.hf.updateAo(this.hf.fullRect());
    this.planRoads();
    while (this.roadJob) this.stepRoads();
    this.scatterTrees();
    this.scatterRocks();
    this.seedBoats();
    this.contest = contest ? new Contest(this, stage) : null;
    this.changes = { ...none(), terrain: this.hf.fullRect(), shore: true, masks: this.hf.fullRect(), settlements: true, props: true };
  }

  consumeChanges(): Changes {
    const c = this.changes;
    this.changes = none();
    return c;
  }

  stats(): Stats {
    let land = 0;
    for (let i = 0; i < this.hf.h.length; i += 7) if (this.hf.h[i] > this.hf.sea) land++;
    return {
      followers: Math.round(this.settlements.reduce((s, v) => s + v.pop, 0)) + this.settlers.length,
      dwellings: this.settlements.length,
      land: Math.round(((land * 7) / this.hf.h.length) * WORLD_SIZE * WORLD_SIZE),
      trees: this.trees.reduce((s, t) => s + (t.alive ? 1 : 0), 0),
    };
  }

  // ---------------------------------------------------------------- sculpting

  beginStroke(x: number, z: number): void {
    this.levelTarget = Math.max(this.mean + 0.35, this.hf.heightAt(x, z));
    this.stroking = true;
  }

  stroke(mode: BrushMode, x: number, z: number, radius: number, dt: number, level = this.levelTarget): boolean {
    const r = applyBrush(this.hf, mode, x, z, radius, dt, level);
    if (!r) return false;
    this.afterTerrainEdit(r);
    return true;
  }

  endStroke(): void {
    this.refreshShore();
    this.refreshAo();
    this.refreshFarms();
    if (this.stroking) this.roadsStale = 0.35;
    this.stroking = false;
  }

  private afterTerrainEdit(r: Rect): void {
    const { hf } = this;
    for (let z = r.z0; z <= r.z1 && !this.staleCoast; z += 2) {
      for (let x = r.x0; x <= r.x1; x += 2) {
        if (Math.abs(hf.h[z * GRID + x] - hf.sea) < 0.5) { this.staleCoast = true; break; }
      }
    }
    this.stale = unionRect(this.stale, r);
    this.staleAo = unionRect(this.staleAo, r);
    this.changes.terrain = unionRect(this.changes.terrain, r);
    // Heights are exact every frame; the costly derived fields take turns during a stroke.
    this.strokeFrame++;
    if (this.strokeFrame % 3 === 0) this.refreshShore();
    if (this.strokeFrame % 6 === 1) this.refreshAo();
    if (this.strokeFrame % 6 === 4) this.refreshFarms();

    const wx0 = hf.worldX(r.x0), wx1 = hf.worldX(r.x1), wz0 = hf.worldX(r.z0), wz1 = hf.worldX(r.z1);
    const inside = (p: { x: number; z: number }, m = 0) => p.x >= wx0 - m && p.x <= wx1 + m && p.z >= wz0 - m && p.z <= wz1 + m;
    for (let bz = Math.floor(wz0 / 4); bz <= Math.floor(wz1 / 4); bz++) {
      for (let bx = Math.floor(wx0 / 4); bx <= Math.floor(wx1 / 4); bx++) {
        for (const i of this.treeGrid.get(bz * 1000 + bx) ?? []) {
          const t = this.trees[i];
          if (!t.alive || !inside(t)) continue;
          t.y = hf.heightAt(t.x, t.z);
          if (t.y < hf.sea + 0.12 || hf.slopeAt(t.x, t.z) > 2.4) t.alive = false;
          this.changes.trees.add(i);
        }
      }
    }
    for (const k of this.rocks) if (inside(k)) { k.y = hf.heightAt(k.x, k.z); this.changes.props = true; }

    const before = this.settlements.length;
    let touched = false;
    this.settlements = this.settlements.filter((s) => {
      if (!inside(s, 3)) return true;
      touched = true;
      s.y = hf.heightAt(s.x, s.z);
      return s.y > (this.contest ? -9 : 0.15) && hf.spread(s.x, s.z, 0.75) < 0.75;
    });
    if (touched) this.changes.settlements = true;
    if (this.settlements.length !== before) this.roadsStale = 0.5;
  }

  private refreshShore(): void {
    if (!this.staleCoast) return;
    this.staleCoast = false;
    this.shoreLevel = this.hf.sea;
    this.hf.updateShore();
    this.changes.shore = true;
  }

  private pad(r: Rect, by: number): Rect {
    const m = GRID - 1;
    return { x0: Math.max(0, r.x0 - by), z0: Math.max(0, r.z0 - by), x1: Math.min(m, r.x1 + by), z1: Math.min(m, r.z1 + by) };
  }

  private refreshAo(): void {
    if (!this.staleAo) return;
    const pad = this.pad(this.staleAo, 11);
    this.staleAo = null;
    this.hf.updateAo(pad);
    this.changes.terrain = unionRect(this.changes.terrain, pad);
  }

  private refreshFarms(): void {
    const r = this.stale;
    if (!r) return;
    this.stale = null;
    const { hf } = this;
    const x0 = hf.worldX(r.x0) - 4, x1 = hf.worldX(r.x1) + 4, z0 = hf.worldX(r.z0) - 4, z1 = hf.worldX(r.z1) + 4;
    let farms = false;
    for (const s of this.settlements) {
      if (s.x < x0 || s.x > x1 || s.z < z0 || s.z > z1) continue;
      this.assess(s);
      farms = true;
    }
    // Lost dwellings leave their plots behind until the field map is redrawn.
    if (farms || this.plots !== this.settlements.length) {
      this.changes.settlements = true;
      this.stampFields(this.pad(r, 40));
    }
  }

  // ---------------------------------------------------------------- hooks for the contest

  /** Move the sea. The costly shoreline field follows in small steps. */
  setSea(level: number): void {
    this.hf.sea = level;
    if (Math.abs(level - this.shoreLevel) < 0.03) return;
    this.staleCoast = true;
    this.refreshShore();
    this.trees.forEach((t, i) => {
      if (t.alive && t.y < level + 0.05) { t.alive = false; this.changes.trees.add(i); }
    });
  }

  /** Ground edited by something other than the player's stroke. */
  settleGround(): void {
    this.refreshShore();
    this.refreshAo();
    this.refreshFarms();
    this.roadsStale = Math.max(this.roadsStale, 0.35);
  }

  removeSettlement(s: Settlement): void {
    this.settlements = this.settlements.filter((o) => o !== s);
    this.settlementsChanged();
  }

  settlementsChanged(): void {
    this.changes.settlements = true;
    this.stampFields();
    this.roadsStale = Math.max(this.roadsStale, 0.5);
  }

  treesNear(x: number, z: number, r: number): number {
    let n = 0;
    for (let bz = Math.floor((z - r) / 4); bz <= Math.floor((z + r) / 4); bz++) for (let bx = Math.floor((x - r) / 4); bx <= Math.floor((x + r) / 4); bx++) {
      for (const i of this.treeGrid.get(bz * 1000 + bx) ?? []) if (this.trees[i].alive && Math.hypot(this.trees[i].x - x, this.trees[i].z - z) < r) n++;
    }
    return n;
  }

  /** Move a reserve tree to a new spot and let it grow there. */
  plantSpare(x: number, z: number): boolean {
    const y = this.hf.heightAt(x, z);
    if (y < this.hf.sea + 0.2 || this.hf.slopeAt(x, z) > 1.4) return false;
    const i = this.spares.find((k) => !this.trees[k].alive);
    if (i === undefined) return false;
    const t = this.trees[i], key = (q: Tree) => Math.floor(q.z / 4) * 1000 + Math.floor(q.x / 4);
    const old = this.treeGrid.get(key(t));
    if (old) old.splice(old.indexOf(i), 1);
    Object.assign(t, { x, y, z, alive: true, growth: 0.3 });
    const list = this.treeGrid.get(key(t));
    if (list) list.push(i);
    else this.treeGrid.set(key(t), [i]);
    this.changes.trees.add(i);
    return true;
  }

  // ---------------------------------------------------------------- settlements

  /** Fraction of nearby ground level with the site; Populous' "flat land feeds people" rule. */
  private flatness(x: number, z: number): number {
    const h0 = this.hf.heightAt(x, z);
    let ok = 0;
    for (let i = 0; i < 36; i++) {
      const a = i * 2.39996, r = 0.7 + 3.1 * Math.sqrt(i / 36);
      const h = this.hf.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
      if (h > this.mean + 0.2 && Math.abs(h - h0) < 0.42) ok++;
    }
    return ok / 36;
  }

  assess(s: Settlement): void {
    const f = this.flatness(s.x, s.z);
    s.potential = f > 0.9 ? 3 : f > 0.68 ? 2 : f > 0.42 ? 1 : 0;
    if (s.level > s.potential) s.level = s.potential;
    this.layFields(s);
  }

  private layFields(s: Settlement): void {
    s.fields = [];
    const want = [0, 5, 10, 8][s.level];
    if (!want) return;
    const cx = Math.floor(s.x), cz = Math.floor(s.z);
    const cells: [number, number, number][] = [];
    for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx + 0.5, z = cz + dz + 0.5, d = Math.hypot(x - s.x, z - s.z);
      if (d < 1.55 || d > 4.2) continue;
      // Bias to one side of the house so fields read as a farm, not a ring.
      const side = Math.cos(Math.atan2(z - s.z, x - s.x) - s.rot * 3);
      cells.push([cx + dx, cz + dz, d - side * 1.6]);
    }
    cells.sort((a, b) => a[2] - b[2]);
    for (const [x, z] of cells) {
      if (s.fields.length >= want) break;
      const h = this.hf.heightAt(x + 0.5, z + 0.5);
      if (h < this.mean + 0.35 || Math.abs(h - s.y) > 0.6 || this.hf.spread(x + 0.5, z + 0.5, 0.6) > 0.34) continue;
      if (this.settlements.some((o) => o !== s && Math.hypot(o.x - x - 0.5, o.z - z - 0.5) < 1.5)) continue;
      s.fields.push([x, z]);
    }
  }

  private plots = 0;

  private stampFields(area = this.hf.fullRect()): void {
    this.plots = this.settlements.length;
    this.field.fill(0);
    for (const s of this.settlements) for (const [x, z] of s.fields) {
      const r = { x0: Math.round(this.hf.gridX(x)), z0: Math.round(this.hf.gridX(z)) };
      for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) this.field[(r.z0 + j) * GRID + r.x0 + i] = 1;
    }
    this.changes.masks = unionRect(this.changes.masks, area);
  }

  canFound(x: number, z: number, gap: number): boolean {
    const h = this.hf.heightAt(x, z);
    if (h < Math.max(this.mean + 0.45, this.high + 0.1) || h > this.mean + 7 || this.hf.spread(x, z, 0.9) > 0.6) return false;
    return this.settlements.every((s) => Math.hypot(s.x - x, s.z - z) > gap);
  }

  /** Build a dwelling, levelling its footprint. */
  found(x: number, z: number, level: Level, pop: number, side: Side = 0): Settlement {
    const { hf } = this;
    const h0 = hf.heightAt(x, z);
    const r = hf.rectAround(x, z, 1.9);
    for (let iz = r.z0; iz <= r.z1; iz++) for (let ix = r.x0; ix <= r.x1; ix++) {
      const d = Math.hypot(hf.worldX(ix) - x, hf.worldX(iz) - z);
      const i = iz * GRID + ix;
      hf.h[i] += (h0 - hf.h[i]) * smoothstep(1.9, 0.95, d);
    }
    // Face roughly downhill towards the shore, snapped so neighbours align like a village.
    const e = 1.5;
    const gx = hf.heightAt(x + e, z) - hf.heightAt(x - e, z), gz = hf.heightAt(x, z + e) - hf.heightAt(x, z - e);
    const rot = Math.round(Math.atan2(-gx, -gz) / (Math.PI / 4)) * (Math.PI / 4) + this.rng.range(-0.12, 0.12);
    const s: Settlement = {
      id: this.nextId++, x, y: h0, z, rot, level, potential: level, pop, tint: this.rng.next(), mill: this.rng.next() < 0.3, fields: [], side, soak: 0, snare: 0, kissed: 0,
    };
    this.settlements.push(s);
    return s;
  }

  private farthestPair<T extends { x: number; z: number }>(c: T[], sites: T[]): T[] {
    const pairs = c.flatMap((a, i) => c.slice(i + 1).map((b) => [a, b])).sort((p, q) => Math.hypot(q[0].x - q[1].x, q[0].z - q[1].z) - Math.hypot(p[0].x - p[1].x, p[0].z - p[1].z));
    const room = (p: T) => sites.filter((s) => Math.hypot(s.x - p.x, s.z - p.z) < 12).length;
    const good = pairs.filter(([a, b]) => findPath(this.hf, [a.x, a.z], [b.x, b.z]));
    return good.find(([a, b]) => Math.min(room(a), room(b)) > 60) ?? good[0] ?? pairs[0] ?? c;
  }

  private seedSettlements(contest: boolean): void {
    const { hf, rng } = this;
    const sites: { x: number; z: number; f: number }[] = [];
    for (let i = 0; i < 9000; i++) {
      const x = rng.range(-36, 36), z = rng.range(-36, 36);
      const h = hf.heightAt(x, z);
      if (h < 0.5 || h > 5.5 || hf.spread(x, z, 0.9) > 0.5) continue;
      sites.push({ x, z, f: this.flatness(x, z) - h * 0.03 });
    }
    sites.sort((a, b) => b.f - a.f);
    const centres: { x: number; z: number }[] = [];
    for (const c of sites) {
      if (centres.length >= 5) break;
      if (centres.every((o) => Math.hypot(o.x - c.x, o.z - c.z) > 13)) centres.push(c);
    }
    // A contest gives each people one hamlet, as far apart as the land allows on foot.
    if (contest) centres.splice(0, centres.length, ...this.farthestPair(centres, sites));
    centres.forEach((c, side) => {
      let count = 0;
      const want = contest ? 4 : 4 + rng.int(4);
      const near = sites.filter((s) => Math.hypot(s.x - c.x, s.z - c.z) < (contest ? 12 : 9.5))
        .sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z));
      for (const s of near) {
        if (count >= want) break;
        if (!this.canFound(s.x, s.z, 3.1)) continue;
        this.found(s.x, s.z, 0, 4, contest ? (side as Side) : 0);
        count++;
      }
    });
    if (contest) {
      // Neither side may start with more homes than the other.
      const count = (k: number) => this.settlements.filter((s) => s.side === k).length, even = Math.min(count(0), count(1)), kept = [0, 0];
      this.settlements = this.settlements.filter((s) => ++kept[s.side] <= even);
    }
    for (const s of this.settlements) {
      s.level = 3;
      this.assess(s);
      const crown = this.settlements.some((o) => o !== s && o.level === 3 && Math.hypot(o.x - s.x, o.z - s.z) < 12);
      if (s.level === 3 && crown) s.level = 2;
      if (s.level === 2 && (contest || rng.next() < 0.45)) s.level = 1;
      if (contest) s.level = Math.min(1, s.level) as Level;
      s.pop = CAPACITY[s.level] * (contest ? 0.6 : rng.range(0.4, 0.8));
      this.layFields(s);
    }
    this.stampFields();
  }

  clearTrees(x: number, z: number, r: number): void {
    for (let bz = Math.floor((z - r) / 4); bz <= Math.floor((z + r) / 4); bz++) {
      for (let bx = Math.floor((x - r) / 4); bx <= Math.floor((x + r) / 4); bx++) {
        for (const i of this.treeGrid.get(bz * 1000 + bx) ?? []) {
          const t = this.trees[i];
          if (t.alive && Math.hypot(t.x - x, t.z - z) < r) { t.alive = false; this.changes.trees.add(i); }
        }
      }
    }
  }

  // ---------------------------------------------------------------- roads and people

  private planRoads(): void {
    const edges = new Map<string, [Settlement, Settlement]>();
    const link = (a: Settlement, b: Settlement) => edges.set(a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`, [a, b]);
    for (const side of [0, 1]) {
      const S = this.settlements.filter((s) => s.side === side);
      // Minimum spanning tree joins everything; nearest neighbours add a few loops.
      const inTree = new Set<Settlement>(S.slice(0, 1));
      while (inTree.size && inTree.size < S.length) {
        let best: [Settlement, Settlement] | null = null, bd = Infinity;
        for (const a of inTree) for (const b of S) {
          if (inTree.has(b)) continue;
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          if (d < bd) { bd = d; best = [a, b]; }
        }
        if (!best) break;
        inTree.add(best[1]);
        if (bd < 30) link(best[0], best[1]);
      }
      for (const a of S) {
        const b = S.filter((o) => o !== a).sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z))[1];
        if (b && Math.hypot(a.x - b.x, a.z - b.z) < 7) link(a, b);
      }
    }
    this.roadJob = { edges: [...edges.values()], roads: [], sides: [] };
  }

  private stepRoads(): void {
    const job = this.roadJob!, next = job.edges.pop();
    if (next) {
      const door = (s: Settlement): [number, number] => [s.x + Math.sin(s.rot) * 1.05, s.z + Math.cos(s.rot) * 1.05];
      const p = findPath(this.hf, door(next[0]), door(next[1]));
      if (p) { job.roads.push(p); job.sides.push(next[0].side); }
      return;
    }
    this.roadJob = null;
    this.roads = job.roads;
    this.roadSides = job.sides;
    this.layRoads();
  }

  private layRoads(): void {
    const S = this.settlements;
    this.path.fill(0);
    for (const road of this.roads) {
      for (let i = 0; i < road.length - 1; i++) {
        const [ax, az] = road[i], [bx, bz] = road[i + 1];
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.2));
        for (let k = 0; k < steps; k++) this.stampPath(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps, 0.4);
      }
    }
    for (const s of S) this.stampPath(s.x, s.z, 1.15);
    const old = this.walkers;
    this.walkers = [];
    const total = this.roads.length ? Math.min(64, S.length * 2) : 0;
    for (let i = 0; i < total; i++) {
      const path = this.rng.int(this.roads.length);
      this.walkers.push({
        x: 0, y: 0, z: 0, heading: 0, phase: this.rng.next() * 6, tint: old[i]?.tint ?? this.rng.next(), path, t: this.rng.next(), dir: this.rng.next() < 0.5 ? 1 : -1, side: this.roadSides[path],
      });
    }
    this.changes.masks = this.hf.fullRect();
  }

  private stampPath(x: number, z: number, r: number): void {
    const q = this.hf.rectAround(x, z, r);
    for (let iz = q.z0; iz <= q.z1; iz++) for (let ix = q.x0; ix <= q.x1; ix++) {
      const d = Math.hypot(this.hf.worldX(ix) - x, this.hf.worldX(iz) - z);
      const i = iz * GRID + ix;
      this.path[i] = Math.max(this.path[i], smoothstep(r, r * 0.35, d));
    }
  }

  private stepPeople(dt: number): void {
    for (const w of this.walkers) {
      const road = this.roads[w.path];
      if (!road) continue;
      const segs = road.length - 1;
      w.t += (w.dir * dt * 0.42) / Math.max(1, segs * 0.4);
      if (w.t >= 1 || w.t <= 0) {
        w.t = clamp(w.t, 0, 1);
        w.dir = w.dir === 1 ? -1 : 1;
      }
      const f = Math.min(w.t * segs, segs - 0.001), i = Math.floor(f), k = f - i;
      const [ax, az] = road[i], [bx, bz] = road[i + 1];
      w.x = ax + (bx - ax) * k;
      w.z = az + (bz - az) * k;
      w.y = this.hf.heightAt(w.x, w.z);
      w.heading = Math.atan2((bx - ax) * w.dir, (bz - az) * w.dir);
      w.phase += dt * 9;
    }
    this.settlers = this.settlers.filter((s) => {
      const dx = s.tx - s.x, dz = s.tz - s.z, d = Math.hypot(dx, dz);
      if (d < 0.3) {
        if (this.settlements.length < MAX_SETTLEMENTS && this.canFound(s.tx, s.tz, 3)) {
          const v = this.found(s.tx, s.tz, 0, 2, s.side);
          this.clearTrees(v.x, v.z, 1.5);
          this.assess(v);
          const r = this.hf.rectAround(v.x, v.z, 2.2);
          this.changes.terrain = unionRect(this.changes.terrain, r);
          this.changes.settlements = true;
          this.stampFields();
          this.roadsStale = 0.1;
        }
        return false;
      }
      s.x += (dx / d) * dt * 0.7;
      s.z += (dz / d) * dt * 0.7;
      s.y = this.hf.heightAt(s.x, s.z);
      s.heading = Math.atan2(dx, dz);
      return s.y > this.hf.sea + 0.05;
    });
  }

  private seedBoats(): void {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.6;
      this.boats.push({ x: Math.cos(a) * 40, z: Math.sin(a) * 40, heading: 0, phase: i * 2, range: 4 + i * 0.8 });
    }
  }

  /** Boats circulate by following contours of the shore-distance field. */
  private stepBoats(dt: number): void {
    const e = 1.2;
    for (const b of this.boats) {
      let gx = this.hf.shoreAt(b.x + e, b.z) - this.hf.shoreAt(b.x - e, b.z);
      let gz = this.hf.shoreAt(b.x, b.z + e) - this.hf.shoreAt(b.x, b.z - e);
      const g = Math.hypot(gx, gz) || 1;
      gx /= g; gz /= g;
      const err = clamp((b.range - this.hf.shoreAt(b.x, b.z)) * 0.5, -1, 1);
      const out = Math.hypot(b.x, b.z) > 45 ? 1 : 0;
      const vx = -gz + gx * err - (b.x / 45) * out * 2, vz = gx + gz * err - (b.z / 45) * out * 2;
      const want = Math.atan2(vx, vz);
      const turn = Math.atan2(Math.sin(want - b.heading), Math.cos(want - b.heading));
      b.heading += clamp(turn, -dt * 0.9, dt * 0.9);
      b.x += Math.sin(b.heading) * dt * 0.75;
      b.z += Math.cos(b.heading) * dt * 0.75;
      b.phase += dt;
    }
  }

  // ---------------------------------------------------------------- vegetation

  private scatterTrees(): void {
    const { hf, rng } = this;
    const grove = new Noise(this.seed + 77);
    const step = 0.44;
    for (let gz = -44; gz < 44; gz += step) for (let gx = -44; gx < 44; gx += step) {
      const x = gx + rng.range(0, step), z = gz + rng.range(0, step);
      const y = hf.heightAt(x, z);
      if (y < 0.42 || y > 10.5) continue;
      const slope = hf.slopeAt(x, z);
      if (slope > 1.15) continue;
      const density = grove.fbm(x * 0.075, z * 0.075, 3) + 0.17 - slope * 0.13 - smoothstep(7.5, 10.5, y) * 0.5 - smoothstep(0.9, 0.42, y) * 0.35;
      const wooded = smoothstep(-0.02, 0.16, density);
      if (rng.next() > wooded * 0.92 + 0.02) continue;
      const i = Math.round(hf.gridX(z)) * GRID + Math.round(hf.gridX(x));
      if (this.path[i] > 0.05 || this.field[i] > 0) continue;
      if (this.settlements.some((s) => Math.hypot(s.x - x, s.z - z) < 1.35)) continue;
      const species = rng.next() < 0.16 ? Species.Shrub
        : rng.next() < smoothstep(1.8, 4.6, y + grove.at(x * 0.12 + 9, z * 0.12) * 2.4) ? Species.Conifer : Species.Broadleaf;
      // Trees thin out and stay small at the forest edge.
      this.trees.push({
        x, y, z, species, scale: rng.range(0.72, 1.18) * (0.72 + 0.28 * wooded), rot: rng.range(0, Math.PI * 2), tint: rng.next(), growth: 1, alive: true,
      });
    }
    for (let i = 0; i < SPARE_TREES; i++) {
      this.trees.push({ x: 0, y: -9, z: 0, species: i % 4 ? Species.Broadleaf : Species.Conifer, scale: rng.range(0.9, 1.35), rot: rng.range(0, 6.28), tint: rng.next() * 0.88, growth: 0, alive: false, spare: true });
    }
    // Shuffled so quality settings can thin the forest by simply drawing fewer instances.
    for (let i = this.trees.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [this.trees[i], this.trees[j]] = [this.trees[j], this.trees[i]];
    }
    this.trees.forEach((t, i) => {
      if (t.spare) { this.spares.push(i); return; }
      const k = Math.floor(t.z / 4) * 1000 + Math.floor(t.x / 4);
      const list = this.treeGrid.get(k);
      if (list) list.push(i);
      else this.treeGrid.set(k, [i]);
      const r = hf.rectAround(t.x, t.z, 0.85);
      for (let iz = r.z0; iz <= r.z1; iz++) for (let ix = r.x0; ix <= r.x1; ix++) {
        const d = Math.hypot(hf.worldX(ix) - t.x, hf.worldX(iz) - t.z);
        const q = iz * GRID + ix;
        this.forest[q] = Math.min(1, this.forest[q] + smoothstep(0.85, 0.1, d) * 0.5);
      }
    });
  }

  private scatterRocks(): void {
    const { hf, rng } = this;
    for (let i = 0; i < 26000 && this.rocks.length < 620; i++) {
      const x = rng.range(-44, 44), z = rng.range(-44, 44), y = hf.heightAt(x, z);
      if (y < -0.7) continue;
      const slope = hf.slopeAt(x, z), up = hf.slopeAt(x, z, 1.6);
      const talus = slope < 1 && up > 0.9;
      const shore = y < 0.25 && hash2(Math.floor(x / 5), Math.floor(z / 5), this.seed) > 0.62;
      if (!talus && !shore) continue;
      const s = 0.1 + Math.pow(rng.next(), 3) * 0.42;
      if (this.settlements.some((v) => Math.hypot(v.x - x, v.z - z) < 1.6)) continue;
      this.rocks.push({ x, y, z, sx: s * rng.range(0.8, 1.5), sy: s * rng.range(0.6, 1.2), sz: s * rng.range(0.8, 1.4), rot: rng.range(0, 6.28), tint: rng.next() });
    }
  }

  // ---------------------------------------------------------------- time

  /** Advance by real seconds; the sim itself runs on a fixed tick. Returns ticks executed. */
  update(dt: number): number {
    this.acc = Math.min(this.acc + dt, 0.25);
    let ticks = 0;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      this.tick();
      ticks++;
    }
    return ticks;
  }

  private tick(): void {
    this.elapsed += TICK;
    this.hour = (this.hour + this.daySpeed * TICK) % 24;
    this.stepPeople(TICK);
    this.stepBoats(TICK);
    this.contest?.tick(TICK);
    if (this.roadJob) this.stepRoads();
    if (this.roadsStale > 0 && !this.stroking) {
      this.roadsStale -= TICK;
      if (this.roadsStale <= 0) this.planRoads();
    }
    this.slowTimer += TICK;
    if (this.slowTimer >= 1) {
      this.slowTimer = 0;
      this.stepSettlements();
      this.regrow();
    }
  }

  private stepSettlements(): void {
    let changed = false;
    for (const s of this.settlements) {
      const cap = CAPACITY[s.level];
      if (s.snare > 0) continue;
      s.pop = Math.min(Math.max(s.pop, cap * 1.05), s.pop + s.pop * (s.kissed > 0 ? 0.06 : 0.035) * (1 - s.pop / (cap * 1.05)) + 0.02);
      if (s.pop > cap * 0.92 && s.level < s.potential && this.rng.next() < 0.12) {
        s.level = (s.level + 1) as Level;
        this.layFields(s);
        for (const [x, z] of s.fields) this.clearTrees(x + 0.5, z + 0.5, 0.75);
        changed = true;
      } else if (s.pop > cap * 0.95 && this.rng.next() < (this.contest ? 0.05 : 0.02) && this.settlements.length + this.settlers.length < MAX_SETTLEMENTS) {
        for (let k = 0; k < 24; k++) {
          const a = this.rng.range(0, 6.283), d = this.rng.range(3.2, 9);
          const tx = s.x + Math.cos(a) * d, tz = s.z + Math.sin(a) * d;
          if (!this.canFound(tx, tz, 3.1) || !this.dryLine(s.x, s.z, tx, tz)) continue;
          s.pop *= 0.7;
          this.settlers.push({ x: s.x, z: s.z, tx, tz, y: s.y, heading: 0, side: s.side });
          break;
        }
      }
    }
    if (changed) {
      this.changes.settlements = true;
      this.stampFields();
    }
  }

  private dryLine(ax: number, az: number, bx: number, bz: number): boolean {
    for (let i = 1; i < 12; i++) if (this.hf.heightAt(ax + ((bx - ax) * i) / 12, az + ((bz - az) * i) / 12) < this.hf.sea + 0.15) return false;
    return true;
  }

  /** Felled or drowned trees slowly return wherever the ground suits them again. */
  private regrow(): void {
    for (let k = 0; k < 14; k++) {
      const i = this.rng.int(this.trees.length || 1), t = this.trees[i];
      if (!t || t.alive || t.spare) continue;
      const y = this.hf.heightAt(t.x, t.z);
      const g = Math.round(this.hf.gridX(t.z)) * GRID + Math.round(this.hf.gridX(t.x));
      if (y < this.mean + 0.45 || y > 10.5 || this.hf.slopeAt(t.x, t.z) > 1.1 || this.field[g] > 0 || this.path[g] > 0.05) continue;
      if (this.settlements.some((s) => Math.hypot(s.x - t.x, s.z - t.z) < 1.4)) continue;
      t.alive = true;
      t.growth = 0.15;
      t.y = y;
      this.changes.trees.add(i);
    }
    this.trees.forEach((t, i) => {
      if (t.alive && t.growth < 1) {
        t.growth = Math.min(1, t.growth + 0.04);
        this.changes.trees.add(i);
      }
    });
  }
}
