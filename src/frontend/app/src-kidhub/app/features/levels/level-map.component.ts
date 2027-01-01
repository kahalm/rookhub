import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, Scroll } from '@angular/router';
import { filter, take } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import { KidsApiService, KidsLevel } from '../../core/kids-api.service';
import { KidsProgressStore } from '../../core/kids-progress.store';
import { themeIcon, themeNameKey } from '../../core/kids-themes';
import { KID_BACK, KID_COUNTER, KID_MAP_WIDTH } from '../../shared/kids-layout';
import { KidsErrorComponent } from '../../shared/kids-error.component';

/** So lange wackelt eine gesperrte Stufe nach dem Tippen und steht der Hinweis da. */
export const NUDGE_MS = 2500;

/** Ab dieser aktuellen Stufe springt die Karte beim Oeffnen zu ihr — die ersten vier stehen auch am Handy oben im Bild. */
export const SCROLL_FROM_LEVEL = 5;

/**
 * Alle Stufen als grosse Knoepfe mit Thema und Sternen. Gesperrt ist, was hinter der ersten noch
 * nicht geschafften Stufe liegt — ein Kind soll nicht in Stufe 30 landen und die Lust verlieren.
 */
@Component({
  selector: 'kid-level-map',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe, KidsErrorComponent],
  template: `
    <header class="head">
      <a class="back" routerLink="/">← {{ 'kids.back' | translate }}</a>
      <h1>{{ 'kids.levels.title' | translate }}</h1>
      <!-- UI-Sweep 2026-10-11 (r2-k-counter): gemeinsame Zähler-Pille -->
      <span class="stars kid-counter">★ {{ progress.totalStars() }}</span>
    </header>

    @if (loading()) {
      <p class="info">{{ 'kids.loading' | translate }}</p>
    } @else if (failed()) {
      <kid-error (retry)="load()" />
    } @else if (levels().length === 0) {
      <p class="info">{{ 'kids.levels.empty' | translate }}</p>
    } @else {
      <ol class="grid">
        @for (l of tiles(); track l.level) {
          <li>
            @if (l.unlocked) {
              <a class="level" [class.done]="l.stars > 0" [class.current]="l.level === current()"
                 [routerLink]="['/levels', l.level]"
                 [attr.aria-label]="('kids.levels.level' | translate: { level: l.level }) + ' – ' + (l.nameKey | translate)
                   + (l.stars > 0 ? ' – ' + ((l.stars === 1 ? 'kids.levels.starsOne' : 'kids.levels.stars') | translate: { stars: l.stars }) : '')">
                <span class="num">{{ l.level }}</span>
                <span class="icon" aria-hidden="true">{{ l.icon }}</span>
                <span class="name">{{ l.nameKey | translate }}</span>
                @if (l.stars === 0 && l.run > 0) {
                  <!-- UI-Sweep 2026-10-11 (r2-k-level-run): angefangene Stufe zeigt den Zwischenstand statt leerer Sterne -->
                  <span class="run">
                    <span class="bar" aria-hidden="true"><span class="fill" [style.width.%]="l.run * 100 / l.total"></span></span>
                    <!-- z1-k-level-run-wrap: am Handy (dreispaltig) der Kurztext „5 von 10" — der lange brach um. -->
                    <span class="run-text"><span class="run-long">{{ 'kids.levels.runAt' | translate: { n: l.run + 1, total: l.total } }}</span><span class="run-short">{{ 'kids.levels.runAtShort' | translate: { n: l.run + 1, total: l.total } }}</span></span>
                  </span>
                } @else {
                  <span class="row" aria-hidden="true">
                    @for (s of [1, 2, 3]; track s) { <span [class.on]="s <= l.stars">{{ s <= l.stars ? '★' : '☆' }}</span> }
                  </span>
                }
              </a>
            } @else {
              <!-- Ein Knopf, kein stummes span: ein Tipp wackelt die Kachel und sagt, warum es nicht geht. -->
              <button type="button" class="level locked" [class.nudge]="nudged() === l.level" aria-disabled="true"
                      [attr.aria-label]="('kids.levels.level' | translate: { level: l.level }) + ' – ' + ('kids.levels.locked' | translate)"
                      (click)="nudge(l.level)">
                <span class="num">{{ l.level }}</span>
                <span class="lock" aria-hidden="true">🔒</span>
                <span class="icon" aria-hidden="true">{{ l.icon }}</span>
                <span class="name">{{ l.nameKey | translate }}</span>
              </button>
            }
          </li>
        }
      </ol>
    }
    <!-- Immer da (leer), damit Vorleseprogramme den Hinweis beim Erscheinen ansagen. -->
    <div class="toast-slot" role="status">
      @if (nudged() !== null) { <p class="toast">🔒 {{ 'kids.levels.lockedHint' | translate }}</p> }
    </div>
  `,
  styles: [KID_BACK, KID_COUNTER, `
    :host { display: block; max-width: ${KID_MAP_WIDTH}; box-sizing: border-box; margin: 0 auto; padding: 16px; }
    /* Aeussere Spalten gleich breit: der Titel steht mittig, egal wie breit Pille und Zaehler sind (wie /courses). */
    .head { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; margin-bottom: 16px; }
    .head .back { justify-self: start; }
    .head .kid-counter { justify-self: end; }
    .head h1 { margin: 0; font-size: 1.9rem; color: var(--kid-title); text-align: center; }
    .info { text-align: center; font-size: 1.2rem; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px;
            grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); }
    .level {
      position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px;
      padding: 14px 8px 10px; border-radius: 24px; text-decoration: none; color: inherit;
      background: var(--kid-card); box-shadow: 0 5px 0 var(--kid-shadow); min-height: 138px; box-sizing: border-box;
    }
    a.level:hover { transform: translateY(-2px); }
    .level.done { background: var(--kid-good-bg); }
    .level.current { outline: 4px solid var(--kid-green-strong); animation: pulse 1.6s ease-in-out infinite; }
    /* Gesperrt (UI-Sweep 2026-10-10, k-locked-contrast): nicht mehr die ganze Kachel auf 55 % — Nummer und Name waren
       hellgrau auf fast Weiss (unter 4,5:1). Jetzt lesbare Schrift (#5f6b7a, 4,9:1 auf dem gedaempften Grund), das Schloss
       als Abzeichen in der Ecke, nur das Bild blass. */
    .level.locked { background: #f1f5f9; color: #5f6b7a; box-shadow: 0 4px 0 rgba(30, 70, 120, .14); }
    .level.locked .icon { opacity: .45; filter: grayscale(1); }
    .lock { position: absolute; top: 6px; right: 10px; font-size: 1.15rem; line-height: 1; }
    button.level { width: 100%; font: inherit; color: inherit; border: 0; cursor: pointer; }
    .level.locked.nudge { animation: wiggle .45s ease-in-out; }
    .toast-slot { position: fixed; left: 0; right: 0; bottom: 16px; display: flex; justify-content: center;
                  padding: 0 16px; pointer-events: none; z-index: 10; }
    .toast { margin: 0; max-width: 520px; padding: 14px 20px; border-radius: 20px; background: var(--kid-info-bg);
             box-shadow: 0 5px 0 var(--kid-shadow); font-size: 1.15rem; font-weight: 800; text-align: center; }
    .num { position: absolute; top: 8px; left: 12px; font-weight: 800; font-size: 1.05rem; }
    .icon { font-size: 2.6rem; line-height: 1.2; }
    .name { font-weight: 700; font-size: .98rem; text-align: center; }
    .row { font-size: 1.35rem; letter-spacing: 2px; color: #5f6b7a; }
    .row .on { color: #ffb300; }
    .run { display: flex; flex-direction: column; align-items: stretch; width: 100%; padding: 4px 8px 0; box-sizing: border-box; }
    .bar { height: 8px; border-radius: 4px; background: var(--kid-shadow); overflow: hidden; }
    .fill { display: block; height: 100%; border-radius: 4px; background: var(--kid-green-strong); }
    .run-text { margin-top: 2px; font-size: .8rem; font-weight: 700; text-align: center; white-space: nowrap; }
    .run-short { display: none; }
    /* Breitbild-Stufe (a1-k-ultrawide-raster): ab 2400 px ist die Karte 1880 px breit (--kid-wide-max der App-Huelle);
       groessere Kacheln statt nur mehr Spalten (≈ 10 je Reihe statt 13). */
    @media (min-width: 2400px) {
      .head h1 { font-size: 2.3rem; }
      .grid { gap: 18px; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); }
      .level { min-height: 176px; }
      .icon { font-size: 3.4rem; }
      .name { font-size: 1.2rem; }
    }
    /* UI-Sweep 2026-10-11 (r2-k-map-cols): am Handy drei statt zwei Spalten — 40 Stufen waren 20 Reihen, 3 300 px Wischen. */
    @media (max-width: 479.98px) {
      /* Lange Titel („Csillagvadászat") duerfen trennen, statt den Zaehler aus dem Bild zu schieben. */
      .head { gap: 8px; }
      .head h1 { font-size: 1.4rem; hyphens: auto; overflow-wrap: anywhere; }
      .grid { gap: 10px; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); }
      .level { min-height: 118px; padding: 12px 4px 8px; border-radius: 20px; }
      .icon { font-size: 2.1rem; }
      .name { font-size: .88rem; line-height: 1.2; }
      .row { font-size: 1.15rem; letter-spacing: 1px; }
      .num { top: 6px; left: 10px; font-size: .95rem; }
      .lock { top: 5px; right: 7px; font-size: 1rem; }
      .run-long { display: none; }
      .run-short { display: inline; }
    }
    @keyframes pulse { 50% { transform: scale(1.04); } }
    @keyframes wiggle { 25% { transform: translateX(-6px) rotate(-3deg); } 75% { transform: translateX(6px) rotate(3deg); } }
    @media (prefers-reduced-motion: reduce) { .level.locked.nudge { animation: none; } }
  `],
})
export class LevelMapComponent {
  private readonly api = inject(KidsApiService);
  readonly progress = inject(KidsProgressStore);

  readonly levels = signal<KidsLevel[]>([]);
  readonly loading = signal(true);
  readonly failed = signal(false);
  /** Die gesperrte Stufe, auf die gerade getippt wurde — sie wackelt, unten steht der Hinweis. */
  readonly nudged = signal<number | null>(null);
  private nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Erst springen, wenn der Router fertig ist: er stellt nach jeder Navigation an den Seitenanfang
   * (`scrollPositionRestoration: 'top'`, `Scroll`-Ereignis) und holte die Karte sonst gleich wieder nach oben.
   * Ohne laufende Navigation gibt es nichts abzuwarten.
   */
  private readonly routerScrolled = signal(inject(Router).currentNavigation() === null);
  private jumped = false;

  readonly current = computed(() => this.progress.currentLevel(this.levels().map(l => l.level)));
  readonly tiles = computed(() => this.levels().map(l => ({
    level: l.level,
    icon: themeIcon(l.theme),
    nameKey: themeNameKey(l.theme),
    stars: this.progress.level(l.level).stars,
    // Laufender Durchgang (UI-Sweep 2026-10-11, r2-k-level-run): schon gelöste Aufgaben, nie über die Stufengröße.
    run: Math.min(this.progress.level(l.level).runIndex, Math.max(l.puzzleCount - 1, 0)),
    total: l.puzzleCount,
    unlocked: this.progress.isUnlocked(l.level),
  })));

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.nudgeTimer));
    inject(Router).events.pipe(filter(e => e instanceof Scroll), take(1), takeUntilDestroyed())
      .subscribe(() => this.routerScrolled.set(true));
    // Am Handy ist die Karte ueber 3 000 px lang (40 Stufen, 2 Spalten): wer bei Stufe 25 steht, sah oben nur die
    // fertigen Stufen 1–10 und musste fast 2 000 px wischen (Codereview 2026-09-29, UX-063). Einmal je Oeffnen.
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    const injector = inject(Injector);
    effect(() => {
      const level = this.current();
      if (this.jumped || !this.routerScrolled() || level === null || level < SCROLL_FROM_LEVEL) return;
      this.jumped = true;
      afterNextRender(() => host.nativeElement.querySelector('.level.current')?.scrollIntoView({ block: 'center' }), { injector });
    });
    this.load();
  }

  /** Tipp auf eine gesperrte Stufe: kurz wackeln und den Hinweis zeigen, statt nichts zu tun. */
  nudge(level: number): void {
    clearTimeout(this.nudgeTimer);
    this.nudged.set(level);
    this.nudgeTimer = setTimeout(() => this.nudged.set(null), NUDGE_MS);
  }

  /** Stufen holen — beim Oeffnen und ueber „Nochmal" der Fehlerkachel. */
  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.api.levels().subscribe({
      next: levels => { this.levels.set(levels); this.loading.set(false); },
      error: () => { this.failed.set(true); this.loading.set(false); },
    });
  }
}
