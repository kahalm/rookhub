import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { EndgameProgress } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { ENDGAME_THEMES, progressKey } from './endgame-themes';

/** Endspieltrainer `/endgames`: Themen mit Fortschritt (Issue #30, Übersicht #37). Ohne Anmeldung, alles im Browser. */
@Component({
  selector: 'app-endgames',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatCardModule, TranslatePipe, HelpHintComponent, EndgameProgressComponent],
  template: `
    <div class="endgames-page">
      <div class="header"><h1>{{ 'endgames.title' | translate }}</h1></div>
      <p class="intro">{{ 'endgames.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'endgames.help' | translate" /></span></p>
      <div class="themes">
        @for (t of themes; track t.id) {
          <mat-card class="theme rh-tile" appearance="outlined">
            <span class="glyphs" aria-hidden="true">{{ t.glyphs }}</span>
            <div class="body">
              <h2><a class="rh-tile-target" [routerLink]="['/endgames', t.id]">{{ 'endgames.themes.' + t.id + '.title' | translate }}</a></h2>
              <p>{{ 'endgames.themes.' + t.id + '.text' | translate }}</p>
              @for (s of t.stages ?? [null]; track s) {
                <app-endgame-progress [progress]="progress.of(key(t, s))" [label]="s ? ('endgames.stages.' + s + '.title' | translate) : ''" />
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
    .glyphs { flex: 0 0 auto; min-width: 2.2em; font-size: 2rem; line-height: 1.1; white-space: nowrap; }
    .body { flex: 1 1 auto; min-width: 0; }
    h2 { margin: 0; font-size: 1.15rem; line-height: 1.3; }
    h2 a { color: inherit; text-decoration: none; }
    .body p { margin: 4px 0 8px; line-height: 1.4; }
    @media (max-width: 299.98px) { .theme { flex-direction: column; } }
  `],
})
export class EndgamesComponent {
  readonly themes = ENDGAME_THEMES;
  protected readonly key = progressKey;
  protected readonly progress = new EndgameProgress(inject(AuthService).currentUser?.userId);
}
