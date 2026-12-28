import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, linkedSignal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { uiZoomFactor } from '../../core/ui-scale';

export const INFO_HEIGHT_COMMENT_KEY = 'rh.board.infoHeight.comment';
export const INFO_HEIGHT_ENGINE_KEY = 'rh.board.infoHeight.engine';
const MIN = 72;
const STEP = 24;

/**
 * Waagrechter Griff neben dem Brett: zieht die Höhe von Kommentar und Engine (`box`), die Züge darunter bekommen den Rest. Gemerkt je
 * Gerät, für alle Bretter gemeinsam; mit und ohne Engine getrennt, weil der Inhalt verschieden hoch ist. Bedienung wie der Trenner im
 * E-Book-Leser. Setzt an `box` die Klasse `sized` und `--info-height`, Grenzen und Umbruch bestimmt das Stylesheet der Seite.
 */
@Component({
  selector: 'app-height-handle',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <div class="grip" role="separator" aria-orientation="horizontal" tabindex="0" [attr.aria-label]="'reading.resize' | translate" [attr.title]="'reading.resize' | translate"
         (pointerdown)="start($event)" (keydown)="key($event)" (dblclick)="reset()"></div>
  `,
  styles: [`
    /* Liegt mitten in der 12-px-Lücke zwischen den Kästen, ohne sie zu vergrößern. */
    :host { display: block; flex: none; height: 8px; margin: -10px 0; z-index: 1; }
    .grip { position: relative; height: 100%; border-radius: 4px; cursor: row-resize; touch-action: none; }
    .grip::before { content: ''; position: absolute; inset: -2px 0; }
    .grip::after { content: ''; position: absolute; top: 2px; left: 50%; width: 36px; height: 4px; margin-left: -18px; border-radius: 2px;
      background: color-mix(in srgb, var(--mat-sys-on-surface) 35%, transparent); }
    .grip:hover, .grip:focus-visible { background: color-mix(in srgb, var(--mat-sys-primary) 30%, transparent); outline: none; }
    @media (pointer: coarse) { .grip::before { inset: -18px calc(50% - 60px); } }
    @media (max-width: 899.98px) { :host { display: none; } }
  `],
})
export class HeightHandleComponent {
  readonly box = input.required<HTMLElement>();
  readonly withEngine = input(false);

  private readonly storageKey = () => this.withEngine() ? INFO_HEIGHT_ENGINE_KEY : INFO_HEIGHT_COMMENT_KEY;
  /** null = Vorgabe der Seite. */
  readonly height = linkedSignal<number | null>(() => Number(readRaw(localStore(), this.storageKey())) || null);

  constructor() {
    effect(() => this.apply(this.box(), this.height()));
    inject(DestroyRef).onDestroy(() => this.apply(this.box(), null));
  }

  start(event: PointerEvent): void {
    event.preventDefault();
    const grip = event.currentTarget as HTMLElement;
    grip.focus({ preventScroll: true });
    try { grip.setPointerCapture(event.pointerId); } catch { /* Zeiger schon wieder weg */ }
    const from = event.clientY, height = this.current();
    const move = (e: PointerEvent) => { if (e.clientY !== from || this.height() !== null) this.set(height + (e.clientY - from) / uiZoomFactor()); };
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel'] as const) grip.removeEventListener(type, stop);
      this.save();
    };
    grip.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel'] as const) grip.addEventListener(type, stop);
  }

  key(event: KeyboardEvent): void {
    const by = { ArrowUp: -STEP, ArrowDown: STEP }[event.key];
    if (!by) return;
    event.preventDefault();
    this.set(this.current() + by);
    this.save();
  }

  reset(): void { this.height.set(null); this.save(); }

  /** Die sichtbare Höhe, nicht die gewünschte: das Stylesheet begrenzt sie im kleinen Fenster. */
  private current(): number {
    const boxes = [...this.box().children] as HTMLElement[];
    if (boxes.length === 0) return MIN;
    return Math.max(...boxes.map(b => b.offsetTop + b.offsetHeight)) - Math.min(...boxes.map(b => b.offsetTop));
  }

  private set(height: number): void {
    this.height.set(Math.max(MIN, Math.round(height)));
    this.apply(this.box(), this.height());
  }

  private save(): void { writeRaw(localStore(), this.storageKey(), String(this.height() ?? '')); }

  private apply(box: HTMLElement, height: number | null): void {
    box.classList.toggle('sized', height !== null);
    if (height === null) box.style.removeProperty('--info-height'); else box.style.setProperty('--info-height', height + 'px');
  }
}
