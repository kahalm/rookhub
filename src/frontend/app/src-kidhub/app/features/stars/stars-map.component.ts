import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { STAR_STAGES } from '../../core/kids-stars';
import { KidsStarsStore } from '../../core/kids-stars.store';
import { KID_BACK, KID_COUNTER, KID_MAP_WIDTH } from '../../shared/kids-layout';
import { pieceGlyph } from './stars-play.component';

/** Die Stufen der Sternenjagd: Figur und Zahl der Sterne; offen ist Stufe 1 und jede nach einer geschafften. */
@Component({
  selector: 'kid-stars-map',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe],
  template: `
    <header class="head">
      <a class="back" routerLink="/">← {{ 'kids.back' | translate }}</a>
      <h1>{{ 'kids.stars.title' | translate }}</h1>
      <!-- UI-Sweep 2026-10-11 (r2-k-counter): gemeinsame Zähler-Pille -->
      <span class="count kid-counter">✓ {{ store.done() }}/{{ store.total }}</span>
    </header>
    <p class="intro">{{ 'kids.stars.intro' | translate }}</p>
    <p class="free"><a class="free-btn" routerLink="/stars/free">🎲 {{ 'kids.stars.free.title' | translate }}</a>
      <span>{{ 'kids.stars.free.hint' | translate }}</span></p>
    <ol class="grid">
      @for (s of stages; track s.stage) {
        <li>
          @if (store.isOpen(s.stage)) {
            <a class="stage" [class.done]="store.isDone(s.stage)" [class.current]="s.stage === store.current()"
               [routerLink]="['/stars', s.stage]"
               [attr.aria-label]="('kids.stars.stage' | translate: { stage: s.stage }) + ' – ' + ('kids.stars.piece.' + s.piece | translate)">
              <span class="num">{{ s.stage }}</span>
              <span class="glyph" aria-hidden="true">{{ glyph(s.piece) }}</span>
              <span class="name">{{ 'kids.stars.piece.' + s.piece | translate }}</span>
              <span class="meta">{{ 'kids.stars.starRange' | translate: { min: s.counts[0], max: s.counts[s.counts.length - 1] } }}</span>
            </a>
          } @else {
            <span class="stage locked" [attr.aria-label]="('kids.stars.stage' | translate: { stage: s.stage }) + ' – ' + ('kids.levels.locked' | translate)">
              <span class="num">{{ s.stage }}</span>
              <span class="lock" aria-hidden="true">🔒</span>
              <!-- Auch gesperrt mit Figur: das Kind sieht, was kommt (k-locked-contrast). -->
              <span class="glyph" aria-hidden="true">{{ glyph(s.piece) }}</span>
              <span class="name">{{ 'kids.stars.piece.' + s.piece | translate }}</span>
              <span class="meta">{{ 'kids.stars.starRange' | translate: { min: s.counts[0], max: s.counts[s.counts.length - 1] } }}</span>
            </span>
          }
        </li>
      }
    </ol>
  `,
  styles: [KID_BACK, KID_COUNTER, `
    :host { display: block; max-width: ${KID_MAP_WIDTH}; box-sizing: border-box; margin: 0 auto; padding: 16px; }
    /* Aeussere Spalten gleich breit: der Titel steht mittig, egal wie breit Pille und Zaehler sind (wie /courses). */
    .head { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; margin-bottom: 8px; }
    .head .back { justify-self: start; }
    .head .kid-counter { justify-self: end; }
    .head h1 { margin: 0; font-size: 1.9rem; color: var(--kid-title); text-align: center; }
    .intro { text-align: center; font-size: 1.15rem; margin: 0 0 16px; }
    .free { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; justify-content: center; margin: 0 0 18px; }
    .free-btn {
      display: inline-flex; align-items: center; min-height: 44px; padding: 8px 20px; border-radius: 999px;
      background: #e8e0ff; color: inherit; text-decoration: none; font-size: 1.2rem; font-weight: 800;
      box-shadow: 0 4px 0 var(--kid-shadow);
    }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px;
            grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); }
    .stage {
      position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px;
      padding: 14px 8px 10px; border-radius: 24px; text-decoration: none; color: inherit;
      background: var(--kid-card); box-shadow: 0 5px 0 var(--kid-shadow); min-height: 138px; box-sizing: border-box;
    }
    a.stage:hover { transform: translateY(-2px); }
    .stage.done { background: var(--kid-good-bg); }
    .stage.current { outline: 4px solid var(--kid-green-strong); outline-offset: -4px; }
    /* Gesperrt: lesbare Schrift (#5f6b7a) auf gedaempftem Grund, Schloss als Abzeichen, nur die Figur blass
       (UI-Sweep 2026-10-10, k-locked-contrast — vorher die ganze Kachel auf 55 %, Text unter 4,5:1). */
    .stage.locked { background: #f1f5f9; color: #5f6b7a; box-shadow: 0 4px 0 rgba(30, 70, 120, .14); }
    .stage.locked .num, .stage.locked .meta { opacity: 1; }
    /* z1-k-locked-glyph: feste Farbe statt 45 % Deckkraft (≈ 3,3:1 auf dem hellen Grund statt ≈ 2:1) —
       gesperrt zeigen Schloss und heller Grund. */
    .stage.locked .glyph { opacity: 1; color: #7a8494; }
    .lock { position: absolute; top: 6px; right: 10px; font-size: 1.15rem; line-height: 1; }
    .num { position: absolute; top: 8px; left: 12px; font-weight: 800; opacity: .7; }
    .glyph { font-size: 2.8rem; line-height: 1.1; }
    .name { font-size: 1.1rem; font-weight: 800; }
    .meta { font-size: .95rem; opacity: .85; }
    /* Breitbild-Stufe (a1-k-ultrawide-raster): ab 2400 px ist die Karte 1880 px breit (--kid-wide-max der App-Huelle);
       groessere Kacheln statt nur mehr Spalten (≈ 10 je Reihe statt 13). */
    @media (min-width: 2400px) {
      .head h1 { font-size: 2.3rem; }
      .grid { gap: 18px; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); }
      .stage { min-height: 176px; }
      .glyph { font-size: 3.4rem; }
      .name { font-size: 1.2rem; }
    }
    /* UI-Sweep 2026-10-11 (r2-k-map-cols): am Handy drei statt zwei Spalten, wie die Stufenkarte. */
    @media (max-width: 479.98px) {
      /* Lange Titel („Csillagvadászat") duerfen trennen, statt den Zaehler aus dem Bild zu schieben. */
      .head { gap: 8px; }
      .head h1 { font-size: 1.4rem; hyphens: auto; overflow-wrap: anywhere; }
      .grid { gap: 10px; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); }
      .stage { min-height: 118px; padding: 12px 4px 8px; border-radius: 20px; }
      .glyph { font-size: 2.2rem; }
      .name { font-size: .95rem; text-align: center; line-height: 1.2; }
      .meta { font-size: .8rem; text-align: center; }
      .num { top: 6px; left: 10px; font-size: .95rem; }
      .lock { top: 5px; right: 7px; font-size: 1rem; }
    }
  `],
})
export class StarsMapComponent {
  readonly store = inject(KidsStarsStore);
  readonly stages = STAR_STAGES;
  readonly glyph = pieceGlyph;
}
