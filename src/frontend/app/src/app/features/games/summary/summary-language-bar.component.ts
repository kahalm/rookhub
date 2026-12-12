import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { apiErrorText } from '../../../core/api-error';
import { ClubGameSummary, ClubGameSummaryService } from './club-game-summary.service';
import { formatElapsed } from './club-summary-link.component';
import { SummaryLanguageService } from './summary-language.service';

/** So oft fragt die Leiste nach, solange die Fassung in der gewünschten Sprache unterwegs ist. */
export const SUMMARY_LANG_POLL_MS = 15_000;

/**
 * Sprachzeile der Zusammenfassung (1.150.0, Patrik 2026-12-12: „ja, in Sprache des Spielers“): steht der Text in einer anderen
 * Sprache als der des Lesers (Einstellung „Sprache der Partie-Zusammenfassung“, sonst Oberfläche), sagt sie das und bietet
 * „Auf Englisch anfordern“ an — der Watcher übersetzt den vorhandenen Text. Ist die Fassung unterwegs: Sanduhr + Zähler, alle 15 s
 * fragt die Seite nach ({@link refresh}); gescheitert: Hinweis + erneut anfordern. Stimmt die Sprache, zeigt sie nichts.
 * Anfordern dürfen der Besitzer (eigene Partie, Tageskontingent) und wer die Vereinspartie lesen darf (eigener Tagesdeckel);
 * über Teilen-Links nie (`canRequest` = false).
 */
@Component({
  selector: 'app-summary-language-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (other(); as o) {
      <div class="note lang-note">
        <mat-icon>translate</mat-icon>
        @if (pending()) {
          <span class="lang-text">{{ (pending() === 'running' ? 'games.summary.lang.running' : 'games.summary.lang.pending') | translate: { lang: wantName() } }}</span>
          @if (elapsed(); as e) { <span class="lang-timer">{{ e }}</span> }
        } @else {
          <span class="lang-text">{{ (failed() ? 'games.summary.lang.failed' : 'games.summary.lang.shownIn') | translate: { lang: wantName(), shown: o } }}</span>
          @if (canRequest()) {
            @if (quotaUsed()) {
              <span class="lang-quota">{{ 'games.summary.quotaUsed' | translate: { limit: summary().quotaLimit } }}</span>
            } @else {
              <button mat-stroked-button class="lang-request" [disabled]="busy()" (click)="request()">
                {{ 'games.summary.lang.request' | translate: { lang: wantName() } }}
              </button>
            }
          }
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .lang-note { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 0 0 12px;
      color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    .lang-note mat-icon { font-size: 18px; width: 18px; height: 18px; flex: 0 0 auto; }
    .lang-text { flex: 1 1 14em; min-width: 0; }
    .lang-timer { font-variant-numeric: tabular-nums; }
  `],
})
export class SummaryLanguageBarComponent {
  readonly summary = input.required<ClubGameSummary>();
  /** Gewünschte Sprache (Einstellung bzw. Oberfläche). */
  readonly want = input.required<string>();
  readonly kind = input<'club' | 'own'>('club');
  readonly gameId = input(0);
  readonly canRequest = input(false);
  /** Bitte, den Stand neu zu holen (nach dem Anfordern und je {@link SUMMARY_LANG_POLL_MS}, solange die Fassung unterwegs ist). */
  readonly refresh = output<void>();

  private readonly service = inject(ClubGameSummaryService);
  private readonly languages = inject(SummaryLanguageService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  readonly busy = signal(false);

  /** Name der GEZEIGTEN Sprache, wenn sie nicht die gewünschte ist; sonst `null` (nichts anzeigen). Ohne Text nie. */
  readonly other = computed(() => {
    const s = this.summary();
    const shown = s.lang ?? 'de';
    return s.markdown && shown !== this.want() ? this.languages.name(shown) : null;
  });
  readonly wantName = computed(() => this.languages.name(this.want()));
  private readonly tr = computed(() => { const t = this.summary().translation; return t && t.lang === this.want() ? t : null; });
  readonly pending = computed(() => { const t = this.tr(); return t && t.status !== 'failed' ? t.status : null; });
  readonly failed = computed(() => this.tr()?.status === 'failed');
  /** Eigene Partie ohne Umweg über die Vereinspartie: Tageskontingent verbraucht. */
  readonly quotaUsed = computed(() => this.kind() === 'own' && this.summary().source !== 'club' && this.summary().quotaLeft === 0);

  private readonly sinceLoad = signal(0);
  readonly elapsed = computed(() => {
    const secs = this.tr()?.runningSeconds;
    return this.pending() && secs != null ? formatElapsed(secs + this.sinceLoad()) : null;
  });

  constructor() {
    // Uhr nur, solange die Fassung unterwegs ist — ein Dauer-Intervall hielte die Seite nie „stabil“ (whenStable, SW-Registrierung).
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    effect(() => {
      const pending = !!this.pending();
      untracked(() => {
        if (!pending) { stop(); return; }
        if (timer) return;
        let ticks = 0;
        timer = setInterval(() => {
          this.sinceLoad.update(v => v + 1);
          if (++ticks % (SUMMARY_LANG_POLL_MS / 1000) === 0) { this.sinceLoad.set(0); this.refresh.emit(); }
        }, 1000);
      });
    });
    inject(DestroyRef).onDestroy(stop);
  }

  request(): void {
    const s = this.summary();
    const want = this.want();
    // Eigene Partie, deren Text von der sichtbaren Vereinspartie kommt: dort übersetzen lassen (kein eigenes Kontingent, kein
    // Neuschreiben einer eigenen Fassung).
    const call = this.kind() === 'club' ? this.service.request(this.gameId(), want)
      : s.source === 'club' && s.clubGameId != null ? this.service.request(s.clubGameId, want)
      : this.service.requestOwn(this.gameId(), want);
    this.busy.set(true);
    call.subscribe({
      next: () => {
        this.busy.set(false);
        this.snackbar.show(this.translate.instant('games.summary.lang.requestedToast', { lang: this.wantName() }));
        this.refresh.emit();
      },
      error: e => {
        this.busy.set(false);
        this.snackbar.show(apiErrorText(e, this.translate, 'games.summary.requestFailed'));
      },
    });
  }
}
