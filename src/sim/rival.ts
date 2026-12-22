import type { BrushMode } from './brush';
import { other, POWERS, type Contest, type Side } from './contest';
import type { FormKind } from './landforms';
import { lerp, clamp } from './noise';
import { CAPACITY, type Settlement } from './world';

interface Work { mode: BrushMode; x: number; z: number; r: number; level: number; left: number }

/** Plays one side by the same rules as the player: same silt, same sight, same costs. */
export class Rival {
  /** Multiplier on faith income. Grows with the stage; everything else is fair. */
  readonly zeal: number;
  private think: number;
  private readonly pause: number;
  private work: Work | null = null;
  private bannerAge = 0;
  private readonly peace: number;
  private readonly patience: number;

  constructor(private c: Contest, readonly side: Side, stage: number) {
    const k = clamp((stage - 1) / 7, 0, 1);
    this.zeal = lerp(0.5, 1.2, k);
    this.patience = lerp(48, 24, k);
    this.pause = lerp(5.5, 1.6, k);
    this.peace = lerp(210, 80, k);
    this.think = 6;
  }

  tick(dt: number): void {
    const { c } = this;
    if (this.work) {
      this.work.left -= dt;
      const { mode, x, z, r, level } = this.work;
      if (!c.shape(this.side, mode, x, z, r, dt, level) || this.work.left <= 0) { this.work = null; c.world.settleGround(); }
      return;
    }
    this.bannerAge += dt;
    this.think -= dt;
    if (this.think > 0) return;
    this.think = this.pause * c.world.rng.range(0.7, 1.3);
    const mine = c.settlements(this.side), theirs = c.settlements(other(this.side));
    if (!mine.length) return;
    if (this.cast(mine, theirs)) return;
    this.lead(mine, theirs);
    this.build(mine);
  }

  private cast(mine: Settlement[], theirs: Settlement[]): boolean {
    const { c, side } = this, me = c.people[side];
    const crowd = (list: Settlement[], s: Settlement, r: number) => list.reduce((n, o) => n + (Math.hypot(o.x - s.x, o.z - s.z) < r ? o.pop : 0), 0);
    const best = (list: Settlement[], r: number) => {
      let top: Settlement | null = null, v = 0;
      for (const s of list) { const k = crowd(list, s, r); if (k > v) { v = k; top = s; } }
      return top && { s: top, v };
    };
    const peaceful = c.time < this.peace;
    const order: FormKind[] = peaceful ? ['meadow'] : ['caldera', 'bay', 'lagoon', 'peak', 'grove', 'meadow'];
    for (const k of order) {
      if (c.blocked(side, k)) continue;
      // Hold back sometimes, so stronger landforms get their turn and casting is not clockwork.
      if (c.world.rng.next() < (k === 'meadow' && !peaceful ? 0.9 : 0.4) && me.faith < 170) continue;
      const r = c.radius(side, k), hit = best(POWERS[k].hostile ? theirs : mine, r);
      if (!hit || hit.v < (k === 'meadow' ? 10 : 14)) continue;
      if (k === 'bay' && hit.s.y > c.world.hf.sea + 2) continue;
      return c.cast(side, k, hit.s.x, hit.s.z);
    }
    return false;
  }

  /** Move the banner: defend first, then press the nearest weak dwelling once stronger. */
  private lead(mine: Settlement[], theirs: Settlement[]): void {
    const { c, side } = this;
    const threat = c.bands.find((b) => b.side !== side && mine.some((s) => Math.hypot(s.x - b.x, s.z - b.z) < 7));
    if (threat) {
      const s = mine.reduce((a, b) => (Math.hypot(a.x - threat.x, a.z - threat.z) < Math.hypot(b.x - threat.x, b.z - threat.z) ? a : b));
      if (this.bannerAge > 6) { this.bannerAge = 0; c.setBanner(side, { x: s.x + 1.6, z: s.z }); }
      return;
    }
    if (this.bannerAge < this.patience || c.time < this.peace || !theirs.length) return;
    this.bannerAge = 0;
    const strong = c.followers(side) > c.followers(other(side)) * 0.85;
    if (!strong || c.world.rng.next() < 0.25) { c.setBanner(side, null); return; }
    const cost = (t: Settlement) => Math.min(...mine.map((s) => Math.hypot(s.x - t.x, s.z - t.z))) + t.pop * 0.35;
    const t = theirs.reduce((a, b) => (cost(a) < cost(b) ? a : b));
    c.setBanner(side, { x: t.x, z: t.z });
  }

  private build(mine: Settlement[]): void {
    const { c, side } = this, { world: w } = c, me = c.people[side];
    const start = (mode: BrushMode, x: number, z: number, r: number, left: number, level = 0) => { this.work = { mode, x, z, r, level, left }; };
    // Homes that the next flood would take come first.
    const low = mine.filter((s) => s.y < w.high + 0.12).sort((a, b) => b.pop - a.pop)[0];
    if (low && me.silt > 40) return start('level', low.x, low.z, 4.5, 1.4, w.high + 0.75);
    const poor = mine.filter((s) => s.potential < 3).sort((a, b) => a.potential - b.potential || b.pop - a.pop);
    if (poor.length && me.silt > 60 && w.rng.next() < 0.75) {
      const s = poor[w.rng.int(Math.min(3, poor.length))];
      return start('level', s.x, s.z, 4.6, 1.3, Math.max(s.y, w.high + 0.4));
    }
    const clear = (x: number, z: number, d: number) => mine.every((s) => Math.hypot(s.x - x, s.z - z) > d) && c.owner(x, z) === side;
    if (me.silt < 160) {
      // Dredge somewhere out of the way.
      for (let i = 0; i < 40; i++) {
        const s = mine[w.rng.int(mine.length)], a = w.rng.range(0, 6.283), d = w.rng.range(8, 16);
        const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d, h = w.hf.heightAt(x, z);
        if (h > -3 && (h < w.mean + 0.3 || h > w.mean + 3.5) && clear(x, z, 7)) return start('lower', x, z, 3.5, 2.2);
      }
    } else if (me.silt > 260) {
      const { peak, caldera } = me.forms;
      if (peak && !caldera && clear(peak.x, peak.z, 4)) return start('lower', peak.x, peak.z, 1.8, 1.6);
      if (!peak) {
        let top = -1, px = 0, pz = 0;
        for (let i = 0; i < 80; i++) {
          const s = mine[w.rng.int(mine.length)], x = s.x + w.rng.range(-15, 15), z = s.z + w.rng.range(-15, 15), h = w.hf.heightAt(x, z);
          if (h > top && clear(x, z, 5.5)) { top = h; px = x; pz = z; }
        }
        if (top > 0) return start('raise', px, pz, 3.6, 3);
      }
    }
    // Otherwise make room for the next dwelling.
    const full = mine.find((s) => s.pop > CAPACITY[s.level] * 0.8);
    if (full && me.silt > 80) {
      const a = w.rng.range(0, 6.283), x = full.x + Math.cos(a) * 5, z = full.z + Math.sin(a) * 5;
      if (w.hf.heightAt(x, z) > w.mean - 0.8 && c.owner(x, z) === side) start('level', x, z, 3.6, 1.3, Math.max(full.y, w.high + 0.4));
    }
  }
}
