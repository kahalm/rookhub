import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { TranslatePipe } from '@ngx-translate/core';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { DuelSide, ENDGAME_DUELS, EndgameDuel, duelKey } from './endgame-duels';
import { ThemeProgress } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { EndgameSync } from './endgame-sync.service';
import { ENDGAME_THEMES, progressKey } from './endgame-themes';

/** Endspieltrainer `/endgames`: Themen mit Fortschritt (Issue #30, Übersicht #37). Auch ohne Anmeldung; mit fünf Steinen über die Endspiel-Datenbank, sonst im Browser. */
@Component({
  selector: 'app-endgames',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatCardModule, TranslatePipe, HelpHintComponent, EndgameProgressComponent],
  template: `
    <div class="endgames-page">
      <div class="header"><h1>{{ 'endgames.title' | translate }}</h1></div>
      <p class="intro">{{ 'endgames.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'endgames.help' | translate" /></span></p>
      @if (progress().full) { <p class="intro account-full">{{ 'endgames.accountFull' | translate }}</p> }
      <h2 class="section">{{ 'endgames.matesTitle' | translate }}</h2>
      <div class="themes">
        @for (t of themes; track t.id) {
          <mat-card class="theme rh-tile" appearance="outlined">
            <span class="glyphs" aria-hidden="true">{{ t.glyphs }}</span>
            <div class="body">
              <h3><a class="rh-tile-target" [routerLink]="['/endgames', t.id]">{{ 'endgames.themes.' + t.id + '.title' | translate }}</a></h3>
              <p>{{ 'endgames.themes.' + t.id + '.text' | translate }}</p>
              @for (s of t.stages ?? [null]; track s) {
                <app-endgame-progress [progress]="progress().of(key(t, s))" [label]="s ? ('endgames.stages.' + s + '.title' | translate) : ''" />
              }
            </div>
          </mat-card>
        }
      </div>
      <h2 class="section">{{ 'endgames.duelsTitle' | translate }}</h2>
      <div class="themes duels">
        @for (d of duels; track d.id) {
          <mat-card class="theme rh-tile" appearance="outlined">
            <span class="glyphs" aria-hidden="true">{{ d.glyphs }}</span>
            <div class="body">
              <h3><a class="rh-tile-target" [routerLink]="['/endgames/duel', d.id]">{{ 'endgames.duels.' + d.id + '.title' | translate }}</a></h3>
              <p>{{ 'endgames.duels.' + d.id + '.text' | translate }}</p>
              @for (s of sides; track s) {
                <app-endgame-progress [progress]="played(d, s)" [label]="'endgames.duels.' + d.id + '.' + s | translate" [texts]="d.local && s === 'weak' ? 'resisted' : 'progress'" />
              }
            </div>
          </mat-card>
        }
      </div>
    </div>
  `,
  styles: [`
    .endgames-page { max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 16px; box-sizing: border-box; }
    .header { display: flex; align-items: center; gap: 12px; }
    h1 { margin: 0; }
    .intro { margin: 4px 0 16px; max-width: 75ch; color: var(--mat-sys-on-surface-variant); }
    .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 16px; }
    .theme { display: flex; flex-direction: row; align-items: flex-start; gap: 12px; padding: 16px; }
    .glyphs { flex: 0 0 auto; min-width: 2.75em; font-size: 2rem; line-height: 1.1; white-space: nowrap; }
    .duels .glyphs { min-width: 3.6em; }
    .body { flex: 1 1 auto; min-width: 0; }
    .section { margin: 24px 0 12px; font-size: 1.25rem; line-height: 1.3; }
    h3 { margin: 0; font-size: 1.15rem; line-height: 1.3; }
    h3 a { color: inherit; text-decoration: none; }
    .body p { margin: 4px 0 8px; line-height: 1.4; }
    /* Hat eine Zeile der Kachel einen Haken (18 px + 6 px), rücken die ohne ein. */
    .body:has(app-endgame-progress:not(.open)) app-endgame-progress.open { padding-inline-start: 24px; }
    @media (max-width: 299.98px) { .theme { flex-direction: column; } .theme .glyphs { min-width: 0; } }
  `],
})
export class EndgamesComponent {
  readonly themes = ENDGAME_THEMES;
  readonly duels = ENDGAME_DUELS;
  protected readonly sides: readonly DuelSide[] = ['strong', 'weak'];
  protected readonly key = progressKey;
  private readonly sync = inject(EndgameSync);
  protected readonly progress = computed(() => {
    this.sync.revision();
    const store = this.sync.shown();
    return { of: (key: string) => store.of(key), full: store.full };
  });

  constructor() { this.sync.request(); }

  /** Alle Startstellungen einer Seite zusammen, ohne Bestwert (der gehört zur einzelnen Art). */
  protected played(d: EndgameDuel, side: DuelSide): ThemeProgress {
    return { solved: d.kinds[side].reduce((n, k) => n + this.progress().of(duelKey(d, side, k)).solved, 0), best: null };
  }
}
