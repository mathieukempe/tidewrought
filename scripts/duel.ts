// Plays whole matches without a browser, to check balance and cost: npm run duel
// Environment: SEEDS=1,2 STAGE=1..8 IDLE=1 (player does nothing) LIMIT=seconds
import { test } from 'vitest';
import { Rival } from '../src/sim/rival';
import { World } from '../src/sim/world';

const seeds = (process.env.SEEDS ?? '1989,7,42').split(',').map(Number), stage = +(process.env.STAGE ?? 3), idle = !!process.env.IDLE, limit = +(process.env.LIMIT ?? 1500);
test('duel', () => {
  for (const seed of seeds) {
    const w = new World(seed, true, stage), c = w.contest!, me = idle ? null : new Rival(c, 0, stage), n: Record<string, number> = {};
    const trace: string[] = [];
    let worst = 0, total = 0, ticks = 0, slow = 0;
    while (c.winner === null && c.time < limit) {
      const t = performance.now();
      w.update(0.0501);
      me?.tick(0.05);
      const d = performance.now() - t;
      total += d; ticks++; worst = Math.max(worst, d); if (d > 12) slow++;
      w.consumeChanges();
      for (const e of c.consumeEvents()) { const k = e.type === 'cast' ? `cast:${e.kind}${e.side}` : 'side' in e ? `${e.type}${e.side}` : e.type; n[k] = (n[k] ?? 0) + 1; }
      if (ticks % 2400 === 1) trace.push(`${Math.round(c.time)}s ${[0, 1].map((s) => `${c.settlements(s as 0).length}h/${Math.round(c.followers(s as 0))}p/${Math.round(c.people[s].silt)}s/${Math.round(c.people[s].faith)}f/${Object.values(c.people[s].forms).map((f) => f.kind[0] + f.rank).join('')}`).join(' vs ')}`);
    }
    console.log(`seed ${seed} winner ${c.winner} at ${Math.round(c.time)}s; tick mean ${(total / ticks).toFixed(2)} max ${worst.toFixed(0)} ms, ${(100 * slow / ticks).toFixed(1)}% over 12 ms\n  ${trace.join('\n  ')}\n  ${JSON.stringify(n)}`);
  }
}, 600_000);
