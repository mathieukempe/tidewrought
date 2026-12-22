import { BRUSH_MAX, BRUSH_MIN, type BrushMode } from '../sim/brush';
import { FAITH_MAX, POWERS, SILT_MAX, type Contest } from '../sim/contest';
import { FORMS, type FormKind } from '../sim/landforms';
import type { Stats } from '../sim/world';
import type { Aim } from '../input/controls';
import type { QualityName } from '../render/quality';

export interface HudHandlers {
  mode(m: BrushMode): void;
  radius(r: number): void;
  hour(h: number): void;
  cycle(on: boolean): void;
  quality(q: QualityName | 'auto'): void;
  newIsland(seed: number): void;
  request(what: Aim | 'pause'): void;
  play(contest: boolean): void;
}

export interface CardText { title: string; text: string; yes: string; no: string; rules?: boolean }

/** Landform, the power it grants, and how to come by one. */
export const POWER_TEXT: Record<FormKind, { name: string; form: string; how: string; does: string }> = {
  meadow: { name: 'Harvest', form: 'meadow', how: 'Level a wide field beside your homes', does: 'Fills your dwellings with people' },
  grove: { name: 'Wildwood', form: 'grove', how: 'Let thick forest stand beside your homes', does: 'Overgrows rival dwellings, halting them' },
  peak: { name: 'Thunder', form: 'peak', how: 'Raise a summit 6 m above the sea', does: 'Rains lightning on one place' },
  lagoon: { name: 'Siren mist', form: 'lagoon', how: 'Dig below the sea, walled off from it', does: 'Turns small dwellings and bands to your side' },
  bay: { name: 'Great wave', form: 'bay', how: 'Carve an inlet with land on most sides', does: 'Sweeps away what stands low by the shore' },
  caldera: { name: 'Eruption', form: 'caldera', how: 'Hollow out the top of a hill', does: 'Throws up a burning mound. Uses up the hollow' },
};
const FORM_ICON: Record<FormKind, string> = {
  meadow: '<path d="M3 20h18M7 20c0-6 0-9-1-13M12 20V5M17 20c0-6 0-9 1-13"/><path d="M9.500 8 12 5l2.500 3M9.500 12 12 9l2.500 3M4 10l2-3 2.500 2.500M20 10l-2-3-2.500 2.500"/>',
  grove: '<path d="M8 21v-4M8 3 3.500 10H6l-3 7h10l-3-7h2.500zM17 21v-3M17 8l-2 4M17 8l4 6h-2l2.500 4H15"/>',
  peak: '<path d="M2 21 9 9l3.500 5L15 11l7 10z"/><path d="M15 2l-3 4h3.500L13 9.500"/>',
  lagoon: '<ellipse cx="12" cy="15" rx="10" ry="5.500"/><path d="M7 15c1.700-1.300 3.300-1.300 5 0s3.300 1.300 5 0M8 6c1.300-1 2.700-1 4 0s2.700 1 4 0"/>',
  bay: '<path d="M2 19c5 0 5-13 12-13 4 0 6 3 6 5.500 0 2-1.500 3.500-3.500 3.500-1.500 0-2.500-1-2.500-2.300"/><path d="M2 21.500h20"/>',
  caldera: '<path d="M2 21 8.500 11c1.500 1.500 5.500 1.500 7 0L22 21z"/><path d="M12 8V2M8 7 6 4M16 7l2-3"/>',
};
const BANNER_ICON = '<path d="M6 22V2M6 3.500c4-2 7 2 13 0v8.500c-6 2-9-2-13 0"/>';
const svg = (inner: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;

const ICON: Record<BrushMode, string> = {
  raise: '<path d="M2 19h20M4.5 19 10 9.5l3 4 2-2.5 4.5 8"/><path d="M10 6V1.6M7.6 3.8 10 1.4l2.4 2.4"/>',
  lower: '<path d="M2 9h4.5c2 0 2.5 9 5.5 9s3.500-9 5.500-9H22"/><path d="M12 3v8M9.600 8.800 12 11.200l2.400-2.400"/>',
  level: '<path d="M2 18h20M2 12h20"/><path d="M6 4v4.500M18 4v4.500M4 6.700l2 2 2-2M16 6.700l2 2 2-2"/>',
};
const LABEL: Record<BrushMode, string> = { raise: 'Raise', lower: 'Lower', level: 'Level' };
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Hud {
  constructor(on: HudHandlers) {
    $('tools').innerHTML = (Object.keys(ICON) as BrushMode[]).map((m, i) =>
      `<button type="button" data-mode="${m}" aria-pressed="false" title="${LABEL[m]} land (${i + 1})"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[m]}</svg><span>${LABEL[m]}</span></button>`).join('')
      + `<button type="button" class="match" data-aim="banner" aria-pressed="false" title="Plant or lift your banner (4)">${svg(BANNER_ICON)}<span>Banner</span></button>`;
    $('powers').innerHTML = FORMS.map((k, i) => `<button type="button" data-aim="${k}" aria-pressed="false" title="${POWER_TEXT[k].does} (${(i + 5) % 10})">${svg(FORM_ICON[k])}<span>${POWER_TEXT[k].name}</span><small></small></button>`).join('');
    for (const id of ['tools', 'powers']) $(id).addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-aim]');
      if (b) on.request(b.dataset.aim as Aim);
    });
    $('pause').addEventListener('click', () => on.request('pause'));
    $<HTMLMeterElement>('siltBar').max = SILT_MAX;
    $<HTMLMeterElement>('faithBar').max = FAITH_MAX;
    $('tools').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]');
      if (b) on.mode(b.dataset.mode as BrushMode);
    });
    const size = $<HTMLInputElement>('size');
    size.min = String(BRUSH_MIN); size.max = String(BRUSH_MAX);
    size.addEventListener('input', () => on.radius(+size.value));
    const hour = $<HTMLInputElement>('hour');
    hour.addEventListener('input', () => { on.hour(+hour.value); this.setHour(+hour.value); });
    const cycle = $('cycle');
    cycle.addEventListener('click', () => {
      const now = cycle.getAttribute('aria-pressed') !== 'true';
      cycle.setAttribute('aria-pressed', String(now));
      on.cycle(now);
    });
    const panel = $('panel'), toggle = $('menu');
    const open = (v: boolean): void => { panel.hidden = !v; toggle.setAttribute('aria-expanded', String(v)); };
    toggle.addEventListener('click', () => open(!!panel.hidden));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { open(false); toggle.focus(); } });
    $<HTMLSelectElement>('quality').addEventListener('change', (e) => on.quality((e.target as HTMLSelectElement).value as QualityName | 'auto'));
    $('island').addEventListener('submit', (e) => {
      e.preventDefault();
      on.newIsland(Math.abs(parseInt($<HTMLInputElement>('seed').value, 10)) || 1);
      open(false);
    });
    for (const [id, contest] of [['toContest', true], ['toFree', false]] as const) $(id).addEventListener('click', () => { open(false); on.play(contest); });
    $('shuffle').addEventListener('click', () => {
      const s = 1 + Math.floor(Math.random() * 99999);
      $<HTMLInputElement>('seed').value = String(s);
      on.newIsland(s);
    });
  }

  setTool(mode: BrushMode, radius: number, aim: Aim | null): void {
    for (const b of document.querySelectorAll<HTMLElement>('[data-aim]')) b.setAttribute('aria-pressed', String(b.dataset.aim === aim));
    for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(!aim && b.dataset.mode === mode));
    $<HTMLInputElement>('size').value = String(radius);
    $('sizeOut').textContent = `${(radius * 2).toFixed(0)} m`;
  }

  setHour(h: number): void {
    const m = Math.floor((h % 1) * 60);
    $('clock').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (document.activeElement !== $('hour')) $<HTMLInputElement>('hour').value = String(h);
  }

  setStats(s: Stats): void {
    $('followers').textContent = s.followers.toLocaleString('en-AU');
    $('dwellings').textContent = String(s.dwellings);
    $('land').textContent = `${s.land.toLocaleString('en-AU')} m²`;
  }

  setMode(contest: boolean): void { document.body.classList.toggle('contest', contest); $('marks').replaceChildren(); this.marks.clear(); this.say(''); }
  setPaused(on: boolean): void { $('pause').setAttribute('aria-pressed', String(on)); $('pause').textContent = on ? 'Resume' : 'Pause'; }

  setContest(c: Contest): void {
    const mine = Math.round(c.followers(0)), theirs = Math.round(c.followers(1)), me = c.people[0], t = c.tide;
    $('mine').textContent = String(mine);
    $('theirs').textContent = String(theirs);
    ($('balance').firstElementChild as HTMLElement).style.width = `${(100 * mine) / Math.max(1, mine + theirs)}%`;
    $('tide').textContent = t.rising ? `Flood tide. High water in ${Math.ceil(t.toHigh)} s` : 'Ebb tide. The sea is drawing back';
    $('tide').classList.toggle('near', t.rising && t.toHigh < 12);
    $('silt').textContent = String(Math.round(me.silt));
    $('faith').textContent = String(Math.floor(me.faith));
    $<HTMLMeterElement>('siltBar').value = me.silt;
    $<HTMLMeterElement>('faithBar').value = me.faith;
    for (const b of $('powers').children as HTMLCollectionOf<HTMLElement>) {
      const k = b.dataset.aim as FormKind, why = c.blocked(0, k), form = me.forms[k];
      const state = why ?? 'ready', note = form ? `${POWERS[k].cost} faith${form.rank > 1 ? ` · ${'I'.repeat(form.rank)}` : ''}` : `No ${POWER_TEXT[k].form}`;
      if (b.dataset.state !== state) b.dataset.state = state;
      const small = b.lastElementChild!;
      if (small.textContent !== note) small.textContent = note;
    }
  }

  private marks = new Map<string, HTMLElement>();
  /** Pin a small sign over each side's best landform of every kind. */
  setMarks(c: Contest, project: (x: number, y: number, z: number) => { x: number; y: number } | null): void {
    for (const p of c.people) for (const k of FORMS) {
      const id = `${p.side}${k}`, f = p.forms[k], at = f && project(f.x, f.y + 1.6, f.z);
      let el = this.marks.get(id);
      if (!at) { if (el) el.hidden = true; continue; }
      if (!el) {
        el = document.createElement('div');
        el.className = p.side ? 'ash' : 'own';
        el.innerHTML = svg(FORM_ICON[k]);
        $('marks').append(el);
        this.marks.set(id, el);
      }
      el.hidden = false;
      el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    // Bands are easily lost under trees, so each carries its strength.
    const seen = new Set<string>();
    for (const b of c.bands) {
      const id = `band${b.id}`, at = project(b.x, b.y + 1.2, b.z);
      if (!at) continue;
      seen.add(id);
      let el = this.marks.get(id);
      if (!el) {
        el = document.createElement('div');
        $('marks').append(el);
        this.marks.set(id, el);
      }
      const size = String(Math.ceil(b.size));
      if (el.textContent !== size) el.textContent = size;
      el.className = `band ${b.side ? 'ash' : 'own'}${b.fighting ? ' fight' : ''}`;
      el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    for (const [id, el] of this.marks) if (id.startsWith('band') && !seen.has(id)) { el.remove(); this.marks.delete(id); }
  }

  private newsTimer = 0;
  say(text: string): void {
    const n = $('news');
    clearTimeout(this.newsTimer);
    if (text) n.textContent = text;
    n.classList.toggle('on', !!text);
    this.newsTimer = window.setTimeout(() => n.classList.remove('on'), 4200);
  }

  /** Ask a question between matches. Resolves true for the main choice. */
  card(c: CardText): Promise<boolean> {
    const d = $<HTMLDialogElement>('card');
    $('cardTitle').textContent = c.title;
    $('cardText').textContent = c.text;
    $('rules').hidden = !c.rules;
    $('cardYes').textContent = c.yes;
    $('cardNo').textContent = c.no;
    d.showModal();
    return new Promise((done) => {
      const end = (v: boolean) => { d.oncancel = null; d.close(); done(v); };
      $('cardYes').onclick = () => end(true);
      $('cardNo').onclick = () => end(false);
      d.oncancel = (e) => e.preventDefault();
    });
  }

  setQuality(choice: string, active: QualityName): void {
    $<HTMLSelectElement>('quality').value = choice;
    $('qualityNow').textContent = choice === 'auto' ? `Running at ${active}` : '';
  }
  setPerf(text: string): void { $('perf').textContent = text; }
  setSeed(seed: number): void { $<HTMLInputElement>('seed').value = String(seed); }

  loading(text: string | null): void {
    const v = $('veil');
    if (text === null) v.classList.add('gone');
    else { v.classList.remove('gone'); $('status').textContent = text; }
  }

  fail(message: string): void {
    this.loading(message);
    $('veil').classList.add('failed');
  }
}
