import { BRUSH_MAX, BRUSH_MIN, type BrushMode } from '../sim/brush';
import type { Stats } from '../sim/world';
import type { QualityName } from '../render/quality';

export interface HudHandlers {
  mode(m: BrushMode): void;
  radius(r: number): void;
  hour(h: number): void;
  cycle(on: boolean): void;
  quality(q: QualityName | 'auto'): void;
  newIsland(seed: number): void;
}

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
      `<button type="button" data-mode="${m}" aria-pressed="false" title="${LABEL[m]} land (${i + 1})"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[m]}</svg><span>${LABEL[m]}</span></button>`).join('');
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
    $('shuffle').addEventListener('click', () => {
      const s = 1 + Math.floor(Math.random() * 99999);
      $<HTMLInputElement>('seed').value = String(s);
      on.newIsland(s);
    });
  }

  setTool(mode: BrushMode, radius: number): void {
    for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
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
