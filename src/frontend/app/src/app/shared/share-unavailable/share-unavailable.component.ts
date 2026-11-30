import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * EIN Fehler-/Leerzustand für ungültige Teilen-Links (d12, DESIGN 5.10/5.11): `/l/…` (Linie), `/r/…` (Rekonstruktion),
 * `/tl/…` und `/tl/…/drill` (Trainerstunde). Vorher hatte jede Seite ihre eigene Form — mal Symbol + Satz ohne Knopf
 * (Sackgasse), mal nur „Link abgelaufen“ als loser grauer Satz. Jetzt überall: Symbol, optional Titel, EIN Satz und
 * eine Knopfreihe mit Weg zurück. Weitere Knöpfe (z. B. „Zu meinen Repertoires“ für Angemeldete) kommen per
 * Inhaltsprojektion VOR „Zur Startseite“; `showHome=false` lässt die Startseite weg, wenn der projizierte Knopf sie
 * ersetzt. Gestaltung wie die Sperrkarte der geteilten Partie (`shared-game`, a1-rk-vereinspartie-fehler-sackgasse).
 *
 * Seitenrand kommt von der Seite: die Teilen-Seiten setzen ihr Polster am Handy nur für den randlosen Betrachter auf 0
 * (`.shared-page:has(> .viewer)`), diese Karte behält die 16 px (d12-rk-l-invalid-karte-ohne-rand).
 */
@Component({
  selector: 'app-share-unavailable',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, TranslatePipe],
  template: `
    <mat-card class="empty-state share-unavailable">
      <mat-icon aria-hidden="true">{{ icon() }}</mat-icon>
      @if (titleKey()) { <h1>{{ titleKey()! | translate }}</h1> }
      <p>{{ textKey() | translate }}</p>
      <div class="gate-actions">
        <ng-content />
        @if (showHome()) {
          <a mat-stroked-button routerLink="/" class="to-home">{{ 'app.notFound.home' | translate }}</a>
        }
      </div>
    </mat-card>
  `,
  styles: [`
    :host { display: block; max-width: var(--page-max-width, 1240px); margin-inline: auto; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 32px; text-align: center; }
    .empty-state > mat-icon { font-size: 40px; width: 40px; height: 40px; color: var(--mat-sys-on-surface-variant); }
    .empty-state h1 { font-size: 1.3rem; margin: 0; }
    .empty-state p { margin: 0; max-width: 60ch; }
    .gate-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 8px; }
    @media (max-width: 768px) {
      .empty-state { padding: 24px 16px; }
    }
  `],
})
export class ShareUnavailableComponent {
  readonly icon = input('link_off');
  readonly titleKey = input<string | null>(null);
  readonly textKey = input.required<string>();
  readonly showHome = input(true);
}
