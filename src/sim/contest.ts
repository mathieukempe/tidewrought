import type { BrushMode } from './brush';
import { FORMS, findForms, survey, type Form, type FormKind } from './landforms';
import { clamp, lerp } from './noise';
import { findPath, type Polyline } from './paths';
import { Rival } from './rival';
import { CAPACITY, GRID, type Level, type Settlement, type World } from './world';

/** 0 is the player, 1 the rival. */
export type Side = 0 | 1;
export const other = (s: Side): Side => (s ? 0 : 1);

export const SILT_MAX = 900;
export const FAITH_MAX = 200;
/** Seconds from one low water to the next. */
export const TIDE_PERIOD = 80;
const RISE = 0.2;
const HIGH_LIMIT = 5.6;
/** How far from a dwelling its people can see, and so how far you can shape. */
const SIGHT = 20;

export interface Power { cost: number; radius: number; hostile: boolean }
export const POWERS: Record<FormKind, Power> = {
  meadow: { cost: 45, radius: 6, hostile: false },
  grove: { cost: 45, radius: 4, hostile: true },
  peak: { cost: 60, radius: 4, hostile: true },
  lagoon: { cost: 75, radius: 4, hostile: true },
  bay: { cost: 90, radius: 5, hostile: true },
  caldera: { cost: 110, radius: 3.5, hostile: true },
};

export interface Band {
  id: number; side: Side; size: number;
  x: number; z: number; y: number; heading: number;
  path: Polyline; leg: number; idle: number;
  /** Set when the banner has moved and a new route is needed. */
  lost: boolean;
  fighting: boolean;
}

export interface Wave { x: number; z: number; dx: number; dz: number; gone: number; reach: number; width: number; height: number }

interface Spell { kind: 'storm' | 'eruption'; side: Side; x: number; z: number; r: number; rank: number; left: number; next: number }

export type ContestEvent =
  | { type: 'cast'; kind: FormKind; side: Side; x: number; z: number; r: number }
  | { type: 'bolt' | 'ember' | 'clash'; x: number; z: number }
  | { type: 'lost' | 'taken' | 'drowned'; side: Side; x: number; z: number }
  | { type: 'gained' | 'gone'; kind: FormKind; side: Side }
  | { type: 'flood' | 'ebb' }
  | { type: 'over'; winner: Side };

export interface People { side: Side; silt: number; faith: number; banner: { x: number; z: number } | null; forms: Partial<Record<FormKind, Form>> }

const RECRUIT = 0.55;
const MARCH = 1.25;

/**
 * The rules of a match, layered over World. Three ideas hold it together:
 * earth is conserved (silt), the sea is the clock (every flood is higher than the last),
 * and powers come from the shape of your own land rather than from a menu.
 */
export class Contest {
  readonly people: [People, People];
  bands: Band[] = [];
  waves: Wave[] = [];
  winner: Side | null = null;
  time = 0;
  readonly rival: Rival;
  private spells: Spell[] = [];
  private events: ContestEvent[] = [];
  private nextId = 1;
  private slow = 0;
  private scan = 0;
  private heights: Float32Array | null = null;
  private rising = true;
  private grown = [false, false];

  constructor(readonly world: World, readonly stage: number) {
    const start = (side: Side): People => ({ side, silt: 260, faith: 40, banner: null, forms: {} });
    this.people = [start(0), start(1)];
    this.rival = new Rival(this, 1, stage);
    this.moveSea();
    for (const _ of FORMS) this.surveyNext();
    this.events = [];
  }

  consumeEvents(): ContestEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ---------------------------------------------------------------- queries

  settlements(side: Side): Settlement[] { return this.world.settlements.filter((s) => s.side === side); }

  followers(side: Side): number {
    return this.settlements(side).reduce((n, s) => n + s.pop, 0) + this.bands.reduce((n, b) => n + (b.side === side ? b.size : 0), 0);
  }

  /** The people whose dwelling is nearest, if any can see the place. */
  owner(x: number, z: number): Side | null {
    let best = SIGHT, side: Side | null = null;
    for (const s of this.world.settlements) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < best) { best = d; side = s.side; }
    }
    return side;
  }

  /** Seconds until the next high water, and how high it will be. */
  get tide(): { toHigh: number; high: number; level: number; rising: boolean } {
    const p = (this.time / TIDE_PERIOD) % 1;
    return { toHigh: ((p < 0.5 ? 0.5 : 1.5) - p) * TIDE_PERIOD, high: this.world.high, level: this.world.hf.sea, rising: p < 0.5 };
  }

  // ---------------------------------------------------------------- shaping

  canShape(side: Side, x: number, z: number): boolean { return this.winner === null && this.owner(x, z) === side; }

  /** Sculpt within the silt a people holds. Digging fills the store, raising empties it. */
  shape(side: Side, mode: BrushMode, x: number, z: number, radius: number, dt: number, level?: number): boolean {
    const p = this.people[side], { hf } = this.world;
    if (!this.canShape(side, x, z) || (mode === 'raise' && p.silt <= 0)) return false;
    const r = hf.rectAround(x, z, radius * 1.4 + 1), before = this.volume(r);
    const drowned = hf.heightAt(x, z) < hf.sea;
    if (mode === 'level' && p.silt <= 0 && (level ?? Infinity) > hf.heightAt(x, z)) return false;
    if (!this.world.stroke(mode, x, z, radius, dt, level)) return false;
    const spent = this.volume(r) - before;
    // The sea keeps half of whatever is dredged from it.
    p.silt = clamp(p.silt - (spent < 0 && drowned ? spent * 0.5 : spent), 0, SILT_MAX);
    return true;
  }

  private volume(r: { x0: number; x1: number; z0: number; z1: number }): number {
    const { hf } = this.world;
    let v = 0;
    for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) v += hf.h[z * GRID + x];
    return v * hf.cell * hf.cell;
  }

  // ---------------------------------------------------------------- powers

  /** Why a power cannot be used right now, or null when it can. */
  blocked(side: Side, kind: FormKind): 'form' | 'faith' | null {
    if (!this.people[side].forms[kind]) return 'form';
    return this.people[side].faith < POWERS[kind].cost ? 'faith' : null;
  }

  radius(side: Side, kind: FormKind): number { return POWERS[kind].radius + (this.people[side].forms[kind]?.rank ?? 1) * 0.7; }

  cast(side: Side, kind: FormKind, x: number, z: number): boolean {
    if (this.winner !== null || this.blocked(side, kind)) return false;
    const form = this.people[side].forms[kind]!, r = this.radius(side, kind), { world: w } = this, { rank } = form;
    if (kind === 'bay' && !this.launchWave(x, z, rank)) return false;
    this.people[side].faith -= POWERS[kind].cost;
    this.events.push({ type: 'cast', kind, side, x, z, r });
    const near = w.settlements.filter((s) => Math.hypot(s.x - x, s.z - z) < r);
    if (kind === 'meadow') {
      for (const s of near) if (s.side === side) {
        s.snare = 0;
        s.pop = Math.min(CAPACITY[s.level] * 1.05, s.pop + CAPACITY[s.level] * (0.25 + 0.15 * rank));
      }
    } else if (kind === 'grove') {
      for (let i = 0, n = 0; i < 400 && n < 30 + rank * 20; i++) {
        const a = w.rng.range(0, 6.283), d = Math.sqrt(w.rng.next()) * r, tx = x + Math.cos(a) * d, tz = z + Math.sin(a) * d;
        if (near.some((s) => Math.hypot(s.x - tx, s.z - tz) < 0.95)) continue;
        if (w.plantSpare(tx, tz)) n++;
      }
      for (const s of near) if (s.side !== side) {
        s.snare = 35 + rank * 10;
        s.level = Math.max(0, s.level - 1) as Level;
        s.pop = Math.min(s.pop, CAPACITY[s.level]);
        w.assess(s);
      }
      for (const b of this.bands) if (b.side !== side && Math.hypot(b.x - x, b.z - z) < r) b.size *= 0.5;
      w.settlementsChanged();
    } else if (kind === 'lagoon') {
      for (const s of near) if (s.side !== side) {
        if (s.pop < 7 + rank * 6) { s.side = side; this.events.push({ type: 'taken', side, x: s.x, z: s.z }); }
        else s.pop *= 0.55;
      }
      for (const b of this.bands) if (b.side !== side && Math.hypot(b.x - x, b.z - z) < r) { b.side = side; b.lost = true; }
      w.settlementsChanged();
    } else if (kind === 'peak' || kind === 'caldera') {
      this.spells.push({ kind: kind === 'peak' ? 'storm' : 'eruption', side, x, z, r, rank, left: kind === 'peak' ? 3 + rank : 3, next: 0.5 });
      // An eruption spends the hollow that fed it.
      if (kind === 'caldera') {
        for (let i = 0; i < 16; i++) w.stroke('raise', form.x, form.z, 2.6, 0.05);
        w.settleGround();
        delete this.people[side].forms.caldera;
      }
    }
    return true;
  }

  private stepSpells(dt: number): void {
    const { world: w } = this;
    for (const s of this.spells) {
      s.left -= dt;
      s.next -= dt;
      if (s.kind === 'eruption' && s.left > 0.6) w.stroke('raise', s.x, s.z, 1.9 + s.rank * 0.35, dt * (0.2 + s.rank * 0.07));
      if (s.next > 0) continue;
      s.next = s.kind === 'storm' ? 0.34 : 0.22;
      const a = w.rng.range(0, 6.283), d = Math.sqrt(w.rng.next()) * s.r * (s.kind === 'storm' ? 1 : 1.3);
      let x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
      // Half the strikes find a roof.
      const roofs = w.settlements.filter((v) => Math.hypot(v.x - s.x, v.z - s.z) < s.r);
      if (roofs.length && w.rng.next() < 0.5) ({ x, z } = roofs[w.rng.int(roofs.length)]);
      this.events.push({ type: s.kind === 'storm' ? 'bolt' : 'ember', x, z });
      this.strike(x, z, 1.5, s.kind === 'storm' ? 7 + s.rank * 2 : 5 + s.rank);
    }
    if (this.spells.some((s) => s.left <= 0)) {
      if (this.spells.some((s) => s.kind === 'eruption' && s.left <= 0)) w.settleGround();
      this.spells = this.spells.filter((s) => s.left > 0);
    }
  }

  private strike(x: number, z: number, r: number, force: number): void {
    const { world: w } = this;
    w.clearTrees(x, z, 0.9);
    for (const s of [...w.settlements]) {
      if (Math.hypot(s.x - x, s.z - z) > r) continue;
      s.pop -= force;
      if (s.pop <= 0) this.raze(s, 'lost');
      else if (s.level > 0 && s.pop < CAPACITY[s.level - 1] * 0.6) { s.level = (s.level - 1) as Level; w.assess(s); w.settlementsChanged(); }
    }
    for (const b of this.bands) if (Math.hypot(b.x - x, b.z - z) < r) b.size -= force;
  }

  private raze(s: Settlement, type: 'lost' | 'drowned'): void {
    this.world.removeSettlement(s);
    this.events.push({ type, side: s.side, x: s.x, z: s.z });
  }

  /** A wave starts offshore of its target and runs inland along a straight line. */
  private launchWave(x: number, z: number, rank: number): boolean {
    const { hf } = this.world;
    let best = Infinity, ox = 0, oz = 0;
    for (let gz = -46; gz <= 46; gz += 1.5) for (let gx = -46; gx <= 46; gx += 1.5) {
      if (hf.shoreAt(gx, gz) < 4 || hf.heightAt(gx, gz) > hf.sea - 1.4) continue;
      const d = Math.hypot(gx - x, gz - z);
      if (d < best) { best = d; ox = gx; oz = gz; }
    }
    if (best === Infinity) return false;
    const d = Math.max(0.1, best), dx = (x - ox) / d, dz = (z - oz) / d;
    this.waves.push({ x: ox - dx * 5, z: oz - dz * 5, dx, dz, gone: 0, reach: d + 5 + 3 + rank * 1.5, width: 9 + rank * 2.5, height: 1.5 + rank * 0.75 });
    return true;
  }

  private stepWaves(dt: number): void {
    const { world: w } = this;
    for (const v of this.waves) {
      v.gone += dt * 5.5;
      const fx = v.x + v.dx * v.gone, fz = v.z + v.dz * v.gone, crest = w.hf.sea + v.height * (1 - 0.45 * (v.gone / v.reach));
      const hit = (p: { x: number; z: number; y: number }) => {
        const px = p.x - fx, pz = p.z - fz;
        return Math.abs(px * v.dx + pz * v.dz) < 0.8 && Math.abs(-px * v.dz + pz * v.dx) < v.width / 2 && p.y < crest;
      };
      for (const s of [...w.settlements]) if (hit(s)) this.raze(s, 'drowned');
      for (const b of this.bands) if (hit(b)) b.size = 0;
      w.settlers = w.settlers.filter((s) => !hit(s));
      for (let k = -v.width / 2; k <= v.width / 2; k += 0.9) {
        const tx = fx - v.dz * k, tz = fz + v.dx * k;
        if (w.hf.heightAt(tx, tz) < crest - 0.2 && w.rng.next() < 0.25) w.clearTrees(tx, tz, 0.7);
      }
    }
    this.waves = this.waves.filter((v) => v.gone < v.reach);
  }

  // ---------------------------------------------------------------- bands

  setBanner(side: Side, at: { x: number; z: number } | null): void {
    this.people[side].banner = at;
    for (const b of this.bands) if (b.side === side) b.lost = true;
  }

  /** One full dwelling per call sends half its people to the banner. */
  private muster(side: Side): void {
    const goal = this.people[side].banner;
    if (!goal || this.bands.filter((b) => b.side === side).length >= 14) return;
    const ready = this.settlements(side).filter((s) => s.snare <= 0 && s.level > 0 && s.pop > CAPACITY[s.level] * RECRUIT && Math.hypot(s.x - goal.x, s.z - goal.z) > 3);
    if (!ready.length) return;
    const s = ready[this.world.rng.int(ready.length)], path = findPath(this.world.hf, [s.x, s.z], [goal.x, goal.z]);
    if (!path) return;
    const size = s.pop * 0.5;
    s.pop -= size;
    this.bands.push({ id: this.nextId++, side, size, x: s.x, z: s.z, y: s.y, heading: 0, path, leg: 0, idle: 0, lost: false, fighting: false });
  }

  private stepBands(dt: number): void {
    const { world: w } = this, { hf } = w;
    let routed = false;
    for (const b of this.bands) {
      if (b.size < 1) continue;
      b.fighting = false;
      const foe = this.bands.find((o) => o.side !== b.side && o.size >= 1 && Math.hypot(o.x - b.x, o.z - b.z) < 1.4);
      if (foe) {
        b.fighting = true;
        foe.size -= (0.6 + b.size * 0.16) * dt;
      } else {
        const wall = w.settlements.find((s) => s.side !== b.side && Math.hypot(s.x - b.x, s.z - b.z) < 1.7);
        if (wall) {
          b.fighting = true;
          wall.pop -= (0.5 + b.size * 0.09) * dt;
          // Neighbours come running, so a close village is far harder to take than a lone farm.
          const help = w.settlements.reduce((n, o) => n + (o !== wall && o.side === wall.side && Math.hypot(o.x - wall.x, o.z - wall.z) < 6 ? o.pop : 0), 0);
          b.size -= (0.4 + wall.pop * (0.055 + wall.level * 0.02) + help * 0.022) * dt;
          if (wall.pop <= 0) {
            // The victors move in.
            wall.side = b.side;
            wall.pop = Math.max(2, b.size * 0.6);
            wall.level = Math.max(0, wall.level - 1) as Level;
            wall.snare = 0;
            b.size = 0;
            w.assess(wall);
            w.settlementsChanged();
            this.events.push({ type: 'taken', side: b.side, x: wall.x, z: wall.z });
          }
        }
      }
      if (b.fighting) {
        if (w.rng.next() < dt * 2) this.events.push({ type: 'clash', x: b.x, z: b.z });
        continue;
      }
      if (b.lost && !routed) {
        // One route per tick keeps a banner change from hitching.
        routed = true;
        b.lost = false;
        const goal = this.people[b.side].banner ?? this.nearest(b, b.side);
        const path = goal && findPath(hf, [b.x, b.z], [goal.x, goal.z]);
        if (path) { b.path = path; b.leg = 0; b.idle = 0; }
      }
      this.march(b, dt, () => !routed && (routed = true));
      if (b.y < hf.sea - 0.12) b.size -= dt * 8;
    }
    this.bands = this.bands.filter((b) => b.size >= 1);
  }

  private march(b: Band, dt: number, mayRoute: () => boolean): void {
    const { hf } = this.world, next = b.path[b.leg + 1];
    if (next) {
      const dx = next[0] - b.x, dz = next[1] - b.z, d = Math.hypot(dx, dz), step = MARCH * dt;
      if (d <= step) { b.leg++; b.x = next[0]; b.z = next[1]; }
      else {
        const nx = b.x + (dx / d) * step, nz = b.z + (dz / d) * step;
        // Wait at the water's edge for the ebb instead of wading in.
        if (hf.heightAt(nx, nz) > hf.sea + 0.02 || hf.heightAt(nx, nz) > hf.heightAt(b.x, b.z)) { b.x = nx; b.z = nz; }
        else b.idle += dt;
        b.heading = Math.atan2(dx, dz);
      }
      b.y = hf.heightAt(b.x, b.z);
      return;
    }
    b.idle += dt;
    b.y = hf.heightAt(b.x, b.z);
    const mate = this.bands.find((o) => o !== b && o.side === b.side && o.size >= 1 && !o.path[o.leg + 1] && Math.hypot(o.x - b.x, o.z - b.z) < 1.5);
    if (mate && mate.id < b.id) { mate.size += b.size; b.size = 0; return; }
    const foe = this.nearest(b, other(b.side), 11);
    if (foe && b.idle > 1 && mayRoute()) {
      const path = findPath(hf, [b.x, b.z], [foe.x, foe.z]);
      b.idle = path ? 0 : -6;
      if (path) { b.path = path; b.leg = 0; }
    } else if (b.idle > 25 || !this.people[b.side].banner) {
      // With nothing left to do, settle here or go home.
      if (this.world.canFound(b.x, b.z, 3)) {
        this.world.found(b.x, b.z, 0, Math.min(b.size, 6), b.side);
        this.world.clearTrees(b.x, b.z, 1.5);
        this.world.settleGround();
        this.world.settlementsChanged();
        b.size = 0;
      } else {
        const home = this.nearest(b, b.side);
        if (home && Math.hypot(home.x - b.x, home.z - b.z) < 4) { home.pop = Math.min(CAPACITY[home.level] * 1.05, home.pop + b.size); b.size = 0; }
        else if (home && mayRoute()) {
          const path = findPath(hf, [b.x, b.z], [home.x, home.z]);
          b.idle = 0;
          if (path) { b.path = path; b.leg = 0; }
        }
      }
    }
  }

  private nearest(p: { x: number; z: number }, side: Side, within = Infinity): Settlement | null {
    let best = within, out: Settlement | null = null;
    for (const s of this.world.settlements) {
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (s.side === side && d < best) { best = d; out = s; }
    }
    return out;
  }

  // ---------------------------------------------------------------- time

  private moveSea(): void {
    const { world: w } = this, cycle = this.time / TIDE_PERIOD, n = Math.floor(cycle), p = cycle - n;
    w.high = Math.min(HIGH_LIMIT, 0.4 + n * RISE);
    w.mean = Math.min(HIGH_LIMIT - 0.4, cycle * RISE);
    const level = lerp(w.mean - 0.35, w.high, 0.5 - 0.5 * Math.cos(p * Math.PI * 2));
    w.setSea(level);
    const rising = p < 0.5;
    if (rising !== this.rising) {
      if (!rising) this.highWater();
      this.events.push({ type: rising ? 'ebb' : 'flood' });
      this.rising = rising;
    }
  }

  /** The flood leaves silt for everyone, and feeds farms it has washed over. */
  private highWater(): void {
    for (const p of this.people) p.silt = Math.min(SILT_MAX, p.silt + 80);
    for (const s of this.world.settlements) {
      if (s.fields.some(([x, z]) => this.world.hf.heightAt(x + 0.5, z + 0.5) < this.world.high + 0.12)) s.kissed = TIDE_PERIOD * 1.2;
    }
  }

  private surveyNext(): void {
    const kind = FORMS[this.scan++ % FORMS.length];
    if (this.scan % FORMS.length === 1 || !this.heights) this.heights = survey(this.world.hf);
    const forms = findForms(kind, this.heights, this.world.mean, (x, z, r) => this.world.treesNear(x, z, r));
    for (const p of this.people) {
      const mine = forms.filter((f) => this.owner(f.x, f.z) === p.side).sort((a, b) => b.rank - a.rank);
      const had = p.forms[kind];
      // Stay with the same place while it is as good as any other, so markers do not wander.
      const kept = had && mine.find((f) => f.rank === mine[0].rank && Math.hypot(f.x - had.x, f.z - had.z) < 4);
      const now = kept ?? mine[0];
      if (now) p.forms[kind] = now;
      else delete p.forms[kind];
      if (!!now !== !!had) this.events.push({ type: now ? 'gained' : 'gone', kind, side: p.side });
    }
  }

  tick(dt: number): void {
    if (this.winner !== null) return;
    this.time += dt;
    this.moveSea();
    this.stepSpells(dt);
    this.stepWaves(dt);
    this.stepBands(dt);
    this.rival.tick(dt);
    for (const s of [...this.world.settlements]) {
      s.snare = Math.max(0, s.snare - dt);
      s.kissed = Math.max(0, s.kissed - dt);
      s.soak = s.y < this.world.hf.sea ? s.soak + dt : 0;
      if (s.soak > 2.5) this.raze(s, 'drowned');
    }
    this.slow += dt;
    if (this.slow < 0.5) return;
    this.slow = 0;
    this.surveyNext();
    for (const p of this.people) {
      const tithe = this.settlements(p.side).reduce((n, s) => n + (s.snare > 0 ? 0 : s.pop * (s.kissed > 0 ? 2 : 1)), 0);
      p.faith = Math.min(FAITH_MAX, p.faith + (0.35 + tithe * 0.0055) * 0.5 * (p.side === this.rival.side ? this.rival.zeal : 1));
      if (this.world.rng.next() < 0.22) this.muster(p.side);
    }
    for (const side of [0, 1] as Side[]) {
      const alive = this.settlements(side).length > 0 || this.bands.some((b) => b.side === side);
      if (alive) this.grown[side] = true;
      else if (this.grown[side] && this.winner === null) {
        this.winner = other(side);
        this.events.push({ type: 'over', winner: this.winner });
      }
    }
  }
}
