import { BRUSH_MAX, BRUSH_MIN, type BrushMode } from '../sim/brush';
import { FORMS, type FormKind } from '../sim/landforms';
import { clamp } from '../sim/noise';
import type { BrushView, View } from '../render/view';

/** Something to be placed with the next click instead of sculpting. */
export type Aim = FormKind | 'banner';

export interface ToolState { mode: BrushMode; radius: number }

/** Mouse, touch, pen and keyboard. Produces brush intent and camera goals; owns no game state. */
export class Controls {
  readonly tool: ToolState = { mode: 'raise', radius: 3.5 };
  readonly brush: BrushView = { x: 0, z: 0, radius: 3.5, visible: false, active: false, mode: 'raise' };
  onToolChange: () => void = () => {};
  onStrokeStart: (x: number, z: number) => void = () => {};
  onStrokeEnd: () => void = () => {};
  onAim: (what: Aim, x: number, z: number) => void = () => {};
  /** A hotkey asked for a power; the game decides whether it is available. */
  onRequest: (what: Aim | 'pause') => void = () => {};
  aim: { what: Aim; radius: number } | null = null;

  private pointers = new Map<number, { x: number; y: number }>();
  private drag: 'none' | 'sculpt' | 'orbit' | 'pan' | 'gesture' = 'none';
  private cursor: { x: number; y: number } | null = null;
  private keys = new Set<string>();
  private shift = false;

  constructor(private canvas: HTMLCanvasElement, private view: View) {
    const o = { passive: false } as const;
    canvas.addEventListener('pointerdown', (e) => this.down(e), o);
    canvas.addEventListener('pointermove', (e) => this.move(e), o);
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(t, (e) => this.up(e));
    canvas.addEventListener('pointerleave', () => { if (this.drag === 'none') this.cursor = null; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => this.wheel(e), o);
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this.shift = e.shiftKey; });
    window.addEventListener('blur', () => { this.keys.clear(); this.shift = false; this.endStroke(); });
  }

  setAim(aim: { what: Aim; radius: number } | null): void { this.aim = aim; this.onToolChange(); }
  setMode(m: BrushMode): void { this.tool.mode = m; this.aim = null; this.onToolChange(); }
  setRadius(r: number): void { this.tool.radius = clamp(r, BRUSH_MIN, BRUSH_MAX); this.onToolChange(); }

  /** Shift temporarily swaps raise and lower. */
  private get effectiveMode(): BrushMode {
    const m = this.tool.mode;
    return this.shift && m !== 'level' ? (m === 'raise' ? 'lower' : 'raise') : m;
  }

  private local(e: MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down(e: PointerEvent): void {
    e.preventDefault();
    this.canvas.focus();
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      this.endStroke();
      this.drag = 'gesture';
      this.cursor = null;
      return;
    }
    this.cursor = p;
    if (e.pointerType !== 'touch' && (e.button === 2 || (e.button === 0 && e.altKey))) this.drag = 'orbit';
    else if (e.button === 1 || (e.button === 0 && this.keys.has('Space'))) this.drag = 'pan';
    else if (e.button === 0) {
      this.drag = 'sculpt';
      this.trackBrush();
      if (this.aim) {
        const { what } = this.aim;
        this.drag = 'none';
        this.setAim(null);
        if (this.brush.visible) this.onAim(what, this.brush.x, this.brush.z);
        return;
      }
      if (this.brush.visible) {
        this.brush.active = true;
        this.onStrokeStart(this.brush.x, this.brush.z);
      }
    }
  }

  private move(e: PointerEvent): void {
    const p = this.local(e), prev = this.pointers.get(e.pointerId);
    this.shift = e.shiftKey;
    if (e.pointerType !== 'touch' || this.drag === 'sculpt') this.cursor = p;
    if (!prev) return;
    const h = this.canvas.clientHeight, dx = p.x - prev.x, dy = p.y - prev.y;
    if (this.drag === 'orbit') this.view.rig.orbit(dx * 0.0052, dy * 0.0042);
    else if (this.drag === 'pan') this.view.rig.pan(dx / h, dy / h);
    else if (this.drag === 'gesture' && this.pointers.size === 2) {
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
      const a0 = Math.atan2(prev.y - other.y, prev.x - other.x), a1 = Math.atan2(p.y - other.y, p.x - other.x);
      if (d1 > 10) this.view.rig.zoom(d0 / d1);
      this.view.rig.orbit(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)), 0);
      this.view.rig.pan(dx / h / 2, dy / h / 2);
    }
    this.pointers.set(e.pointerId, p);
  }

  private up(e: PointerEvent): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.drag === 'gesture' && this.pointers.size) return;
    this.endStroke();
    this.drag = 'none';
    if (e.pointerType === 'touch') this.cursor = null;
  }

  private endStroke(): void {
    if (this.brush.active) this.onStrokeEnd();
    this.brush.active = false;
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 30 : 1, p = this.local(e);
    if (e.shiftKey) {
      this.setRadius(this.tool.radius * Math.exp(-(e.deltaY || e.deltaX) * unit * 0.0015));
      return;
    }
    this.view.rig.zoom(Math.exp(clamp(e.deltaY * unit, -240, 240) * 0.0013), this.view.pick(p.x, p.y));
  }

  private key(e: KeyboardEvent): void {
    this.shift = e.shiftKey;
    const el = e.target as HTMLElement;
    if (el.closest?.('input, select, button, dialog') || e.metaKey || e.ctrlKey) return;
    this.keys.add(e.code);
    if (e.code === 'Digit1') this.setMode('raise');
    else if (e.code === 'Digit2') this.setMode('lower');
    else if (e.code === 'Digit3') this.setMode('level');
    else if (e.code === 'Digit4') this.onRequest('banner');
    else if (/^Digit[5-9]$|^Digit0$/.test(e.code)) this.onRequest(FORMS[(+e.code.slice(5) + 5) % 10]);
    else if (e.code === 'KeyP') this.onRequest('pause');
    else if (e.code === 'Escape') this.setAim(null);
    else if (e.code === 'BracketLeft') this.setRadius(this.tool.radius - 0.5);
    else if (e.code === 'BracketRight') this.setRadius(this.tool.radius + 0.5);
    else if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  }

  private trackBrush(): void {
    const hit = this.cursor && this.drag !== 'orbit' && this.drag !== 'pan' ? this.view.pick(this.cursor.x, this.cursor.y) : null;
    this.brush.visible = !!hit && Math.abs(hit.x) < 47 && Math.abs(hit.z) < 47;
    if (hit) { this.brush.x = hit.x; this.brush.z = hit.z; }
  }

  update(dt: number): void {
    const k = this.keys, rig = this.view.rig, has = (...c: string[]) => (c.some((x) => k.has(x)) ? 1 : 0);
    const px = has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'), py = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
    if (px || py) rig.pan(-px * dt * 0.62, py * dt * 0.45);
    const q = has('KeyQ') - has('KeyE'), t = has('KeyR') - has('KeyF');
    if (q || t) rig.orbit(q * dt * 1.5, t * dt * 0.9);
    const z = has('Equal', 'NumpadAdd') - has('Minus', 'NumpadSubtract');
    if (z) rig.zoom(Math.exp(-z * dt * 1.4));
    this.trackBrush();
    this.brush.radius = this.aim?.radius ?? this.tool.radius;
    this.brush.mode = this.effectiveMode;
  }
}
