import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { OwnSharedLine, RepertoireService } from '../../core/repertoire.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SnackbarService } from '../../core/snackbar.service';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';

/**
 * Karte „Meine Teilen-Links" im Profil (Codereview A2-006, entschieden 25.10.2026): alle eigenen öffentlichen
 * Linien-Links (`/l/…`) mit „Widerrufen". Vorher gab es weder Liste noch Widerruf — ein Link lebte bis zur
 * Kontolöschung, sogar über das Löschen des Repertoires hinaus. Partie-Links (`/g/…`) widerruft man an der Partie
 * (Partieliste ⋮), weil jede gespeicherte Partie einen trägt; die Karte weist nur darauf hin.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-shared-links-card',
  standalone: true,
  imports: [DatePipe, MatButtonModule, MatIconModule, TranslatePipe, HelpHintComponent],
  template: `
    <div class="shared-links">
      <!-- d6-rk-profil-teilen-links-textstapel: Erklärung (Linien- und Partie-Links) hinter dem ?, sichtbar bleibt nur
           die Liste bzw. der Leersatz (DESIGN 2 Nr. 2), ohne Pfadkürzel (Nr. 7). -->
      <h4>{{ 'profile.sharedLinks.title' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'profile.sharedLinks.help' | translate" /></span></h4>
      @if (error()) {
        <p class="hint error">{{ 'profile.sharedLinks.error' | translate }}</p>
      } @else if (lines(); as list) {
        @if (list.length === 0) {
          <p class="hint empty">{{ 'profile.sharedLinks.empty' | translate }}</p>
        } @else {
          <ul class="list">
            @for (l of list; track l.id) {
              <li class="row">
                <div class="what">
                  <span class="title">{{ label(l) }}</span>
                  <!-- .rh-dots: der Trennpunkt verschwindet am Umbruch, statt eine Zeile zu beginnen (DESIGN 5.13). -->
                  <span class="meta rh-dots">
                    @if (l.repertoireId === null) {
                      <span>{{ 'profile.sharedLinks.fromExtension' | translate }}</span>
                    } @else if (l.repertoireName) {
                      <span>{{ l.repertoireName }}</span>
                    }
                    <span class="when">{{ l.createdAt | date:'mediumDate' }}</span>
                    @if (l.expiresAt) {
                      <span class="when" [class.expired]="isExpired(l)">{{ (isExpired(l) ? 'profile.sharedLinks.expired' : 'profile.sharedLinks.validUntil') | translate: { date: (l.expiresAt | date:'mediumDate') } }}</span>
                    }
                  </span>
                </div>
                <div class="actions">
                  <a mat-button class="open" [href]="'/l/' + l.shareToken" target="_blank" rel="noopener">
                    {{ 'profile.sharedLinks.open' | translate }}
                  </a>
                  <button mat-stroked-button color="warn" type="button" class="revoke" [disabled]="busy() === l.id" (click)="revoke(l)"
                          [attr.aria-label]="'profile.sharedLinks.revoke' | translate" [attr.title]="'profile.sharedLinks.revoke' | translate">
                    <mat-icon>link_off</mat-icon><span class="lbl">{{ 'profile.sharedLinks.revoke' | translate }}</span>
                  </button>
                </div>
              </li>
            }
          </ul>
        }
      }
    </div>
  `,
  styles: [`
    .shared-links h4 { margin: 0 0 0.5rem; color: var(--rh-accent); }
    .hint { margin: 0 0 .5rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 0.85rem; }
    .hint.error { color: var(--rh-error); }
    .list { list-style: none; margin: 0.5rem 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; container-type: inline-size; }
    .row { display: flex; align-items: center; gap: 0.5rem; }
    .actions { display: flex; align-items: center; gap: 4px; flex: none; align-self: flex-start; }
    /* d14-rk-profil-teilen-link-knoepfe-getrennt: in der schmalen Karte (Handy) „Widerrufen“ nur als Symbol (DESIGN 5.4). */
    @container (max-width: 440px) {
      .actions .revoke { min-width: 44px; width: 44px; height: 44px; padding: 0; }
      .actions .revoke mat-icon { margin: 0; }
      .actions .lbl { display: none; }
    }
    .what { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
    .title { overflow-wrap: anywhere; }
    .meta { font-size: 0.85em; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .meta .when { white-space: nowrap; }
    .meta .expired { color: var(--rh-error); }
  `],
})
export class SharedLinksCardComponent implements OnInit {
  private readonly repertoires = inject(RepertoireService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** `null` = lädt noch. */
  readonly lines = signal<OwnSharedLine[] | null>(null);
  readonly error = signal(false);
  /** Id der Zeile, deren Widerruf gerade läuft. */
  readonly busy = signal<number | null>(null);

  ngOnInit(): void {
    this.repertoires.listSharedLines().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => this.lines.set(list),
      error: () => this.error.set(true),
    });
  }

  /** Abgelaufen: der Link liefert 404, erneutes Teilen derselben Linie verlängert ihn wieder. */
  isExpired(l: OwnSharedLine): boolean {
    return !!l.expiresAt && new Date(l.expiresAt).getTime() <= Date.now();
  }

  label(l: OwnSharedLine): string {
    return l.title || l.repertoireName || '—';
  }

  revoke(l: OwnSharedLine): void {
    this.confirm.ask('profile.sharedLinks.revokeConfirm', { title: this.label(l) }, { confirm: this.translate.instant('profile.sharedLinks.revoke') })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(ok => {
        if (!ok) return;
        this.busy.set(l.id);
        this.repertoires.deleteSharedLine(l.id).subscribe({
          next: () => {
            this.busy.set(null);
            this.lines.update(list => (list ?? []).filter(x => x.id !== l.id));
            this.snackbar.success(this.translate.instant('profile.sharedLinks.revoked'));
          },
          error: () => {
            this.busy.set(null);
            this.snackbar.warn(this.translate.instant('profile.sharedLinks.revokeError'));
          },
        });
      });
  }
}
