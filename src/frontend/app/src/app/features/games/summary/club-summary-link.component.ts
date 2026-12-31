import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { apiErrorText } from '../../../core/api-error';
import { ClubGameSummary, ClubGameSummaryReadiness, ClubGameSummaryService } from './club-game-summary.service';
import { SummaryLanguageService } from './summary-language.service';
import { switchMap } from 'rxjs';

/**
 * Kopfzeile der Vereinspartie (0.913.0): „Zusammenfassung" führt zur eigenen Seite, sobald es eine gibt. Ein Admin kann
 * sie anfordern bzw. neu anfordern — geschrieben wird sie vom Watcher (Claude), das dauert einige Minuten.
 * Eigene Partie (`kind="own"`, 0.954.0): ohne eigene Zusammenfassung zeigt sie den Stand der verbundenen Vereinspartie
 * (Sanduhr + Zähler bzw. Link nach `/club-games/:id/summary`), wenn der Server ihn liefert (`source: 'club'`, `clubGameId`).
 */
@Component({
  selector: 'app-club-summary-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    @if (state(); as s) {
      <!-- allowAgain = die Zusammenfassungsseite selbst: der Link führte dort auf die eigene Seite. -->
      @if (s.markdown && !allowAgain()) {
        <a mat-stroked-button class="summary-link" [routerLink]="summaryLink()">
          <mat-icon>article</mat-icon> {{ 'games.summary.open' | translate }}
        </a>
      }
      @if (canRequest()) {
        @if (s.status === 'requested' || s.status === 'running') {
          <span class="summary-wait" [class.short]="!prominent()">
            <mat-icon>hourglass_top</mat-icon>
            @if (waiting(); as w) {
              <!-- Angefordert, die Hintergrund-Rechnung läuft noch: kurz in der Kopfzeile, der Fortschritt hinter dem (i)
                   (Wunsch 2026-11-09 — der lange Satz quetschte die Spielernamen zusammen). Antippen geht auch am Handy. -->
              <span class="wait-label">{{ 'games.summary.requested' | translate }}</span>
              @if (elapsed(); as e) { <span class="summary-timer">{{ e }}</span> }
              <button type="button" class="wait-info" #tip="matTooltip" (click)="tip.toggle()"
                      [matTooltip]="('games.summary.waitingForAnalysis' | translate) + ' ' + progressText(w)"
                      [attr.aria-label]="('games.summary.waitingForAnalysis' | translate) + ' ' + progressText(w)">
                <mat-icon>info_outline</mat-icon>
              </button>
            } @else {
              <span class="wait-label">{{ phaseLabel() | translate }}</span>
              @if (elapsed(); as e) { <span class="summary-timer">{{ e }}</span> }
              @if (!prominent()) {
                <!-- Nur in niedrigen Fenstern, wo der Text daneben verborgen ist: antippen nennt den Stand. -->
                <button type="button" class="wait-info low-only" #tip="matTooltip" (click)="tip.toggle()"
                        [matTooltip]="phaseLabel() | translate" [attr.aria-label]="phaseLabel() | translate">
                  <mat-icon>info_outline</mat-icon>
                </button>
              }
            }
          </span>
        } @else if (kind() === 'own' && s.quotaLeft === 0 && (!s.markdown || allowAgain())) {
          <!-- 0.923.0: Tageskontingent verbraucht — sagen, statt einen Knopf anzubieten, der nur scheitert -->
          <span class="summary-wait">{{ 'games.summary.quotaUsed' | translate: { limit: s.quotaLimit } }}</span>
        } @else if (!s.markdown || allowAgain()) {
          <!-- 0.916.0 (Wunsch 2026-11-09): „Neu schreiben" nicht prominent in der Partie-Kopfzeile, nur auf der
               Zusammenfassungsseite selbst; die Kopfzeile bietet nur das erste Anfordern an. -->
          @if (prominent() && !s.markdown) {
            <!-- UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-anfordern-textknopf): im Leerzustand der Zusammenfassungsseite die Hauptaktion. -->
            <button mat-flat-button color="primary" class="summary-request" [disabled]="busy()" (click)="request()">
              <mat-icon>auto_awesome</mat-icon> {{ 'games.summary.request' | translate }}
            </button>
          } @else {
            <!-- In der Kopfzeile der Partie bis 768 px nur das Symbol (DESIGN 4.6), auf der Zusammenfassungsseite immer mit Text. -->
            @let label = (s.markdown ? 'games.summary.requestAgain' : 'games.summary.request') | translate;
            <button mat-button class="summary-request" [class.compact]="!allowAgain() && !prominent()" [disabled]="busy()" (click)="request()"
                    [attr.aria-label]="label" [attr.title]="allowAgain() || prominent() ? null : label">
              <mat-icon>auto_awesome</mat-icon>
              <span class="request-label">{{ label }}</span>
            </button>
          }
        }
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .summary-wait { display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant); }
    .summary-wait mat-icon { font-size: 18px; width: 18px; height: 18px; flex: 0 0 auto; }
    .summary-timer { font-variant-numeric: tabular-nums; }
    .summary-wait { white-space: nowrap; }
    .wait-info { all: unset; position: relative; cursor: pointer; display: inline-flex; color: inherit; border-radius: 50%; }
    .wait-info::after { content: ''; position: absolute; inset: -13px; }   /* Tippfläche 44 px um das 18-px-Symbol */
    .wait-info.low-only { display: none; }
    @media (max-width: 768px) {
      .summary-request.compact { width: 44px; min-width: 44px; height: 44px; padding: 0; }
      .summary-request.compact mat-icon { margin: 0; }
      .summary-request.compact .request-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
        clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    }
    .wait-info:hover, .wait-info:focus-visible { color: var(--rh-accent, currentColor); }
    /* d12-rk-partie-boox-zusammenfassung-vorlauf-boox: in niedrigen Fenstern (Boox 480 × 640, DESIGN 4.6) nur Sanduhr, Uhr
       und ⓘ — der Text „Zusammenfassung angefordert“ belegte eine eigene Zeile und schob das Brett unter 40 % der Höhe.
       Der Name bleibt für Vorleser da (sichtbar verborgen) und steht im ⓘ. Im Leerzustand der Zusammenfassungsseite
       (prominent) bleibt der Text stehen. */
    @media (max-width: 768px) and (max-height: 720px) {
      .wait-info.low-only { display: inline-flex; }
      .summary-wait.short .wait-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
        clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    }
  `],
})
export class ClubSummaryLinkComponent implements OnInit {
  /** Kennung der Partie; beim Teilen-Link eigener Partien (`gameShareToken`) ohne Bedeutung. */
  readonly gameId = input(0);
  /** Darf eine vorhandene Zusammenfassung hier neu angefordert werden? Nur auf der Zusammenfassungsseite (0.916.0). */
  readonly allowAgain = input(false);
  /** `own` (0.923.0): eigene Partie — der Besitzer fordert an (Kontingent); `club`: Vereinspartie, nur Admins. */
  readonly kind = input<'club' | 'own'>('club');
  /** Anfordern als Hauptknopf (UI-Sweep 2026-11-10 d10-rk-zusammenfassung-anfordern-textknopf): nur im Leerzustand der Zusammenfassungsseite. */
  readonly prominent = input(false);
  /** LeagueHub-Teilen-Link (Wunsch 2026-11-09): nur der Link zur fertigen Zusammenfassung, nichts anfordern. */
  readonly shareToken = input<string | null>(null);
  /** Teilen-Link einer eigenen Partie `/g/:token` (Wunsch 2026-11-09): ebenso nur der Link zum fertigen Text. */
  readonly gameShareToken = input<string | null>(null);
  /** Link einer einzelnen Vereinspartie `/cg/:token` (2026-11-09): ebenso nur lesend. */
  readonly clubLinkToken = input<string | null>(null);
  summaryLink(): (string | number)[] {
    const link = this.clubLinkToken();
    if (link !== null) return ['/cg', link, 'summary'];
    const own = this.gameShareToken();
    if (own !== null) return ['/g', own, 'summary'];
    const token = this.shareToken();
    // 0.954.0: eigene Partie ohne eigenen Stand, aber mit dem der verbundenen Vereinspartie → deren Seite.
    const club = this.kind() === 'own' ? this.state()?.clubGameId : null;
    if (club != null && token === null) return ['/club-games', club, 'summary'];
    return token !== null ? ['/s', token, 'club-games', this.gameId(), 'summary']
      : [this.kind() === 'own' ? '/games' : '/club-games', this.gameId(), 'summary'];
  }

  private service = inject(ClubGameSummaryService);
  private auth = inject(AuthService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private languages = inject(SummaryLanguageService);
  /** Gewünschte Sprache der Zusammenfassung (1.150.0; Profil-Einstellung, sonst Oberfläche). */
  private want: string | null = null;

  readonly isAdmin = this.auth.isAdmin;
  readonly canRequest = computed(() => this.shareToken() === null && this.gameShareToken() === null && this.clubLinkToken() === null && (this.kind() === 'own' || this.isAdmin));
  readonly state = signal<ClubGameSummary | null>(null);
  readonly busy = signal(false);
  /** Offene Anforderung, deren Hintergrund-Rechnung noch läuft (0.914.0). Beim Schreiben nie: das steht schon beim LLM. */
  readonly waiting = computed<ClubGameSummaryReadiness | null>(() => {
    const s = this.state();
    const r = s?.readiness;
    return s?.status === 'requested' && r && !r.ready ? r : null;
  });
  /** Beschriftung ohne Rechen-Fortschritt: beim Schreiben, in der Warteschlange (Rechnung durch, noch nicht abgeholt) oder nur angefordert. */
  readonly phaseLabel = computed(() => {
    const s = this.state();
    if (s?.status === 'running') return 'games.summary.running';
    return s?.readiness?.ready ? 'games.summary.queued' : 'games.summary.requested';
  });

  /** Sekunden, die seit der letzten Antwort des Servers vergangen sind (nur solange eine Anforderung offen ist). */
  private readonly sinceLoad = signal(0);
  /** Zähler neben „angefordert“ / „wird geschrieben“: Minuten:Sekunden; `null`, wenn der Server keine Zeit liefert (nichts offen,
   *  oder Rechnung durch und noch nicht abgeholt). Beim Wechsel aufs Schreiben wird der Serverwert kleiner, `sinceLoad` beginnt je Antwort neu. */
  readonly elapsed = computed(() => {
    const st = this.state();
    return (st?.status === 'requested' || st?.status === 'running') && st.runningSeconds != null
      ? formatElapsed(st.runningSeconds + this.sinceLoad()) : null;
  });

  constructor() {
    // Solange eine Anforderung offen ist (angefordert oder beim Schreiben), läuft der Zähler je Sekunde und es wird alle
    // 10 s nachgesehen (Fortschritt, fertig) — still bei Fehlern. Der Zähler soll nicht über das Ende hinauslaufen, und der
    // Fortschritt im (i) stand direkt nach dem Anfordern sonst bis zu 60 s veraltet da.
    let seconds = 0;
    const timer = setInterval(() => {
      const st = this.state()?.status;
      if (st !== 'requested' && st !== 'running') return;
      this.sinceLoad.update(v => v + 1);
      if (++seconds % 10 === 0) this.load();
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void { this.load(); }

  private load(): void {
    // still bei Fehlern: ohne Stand gibt es einfach keinen Knopf
    const token = this.shareToken();
    const own = this.gameShareToken();
    const link = this.clubLinkToken();
    this.languages.effective().pipe(switchMap(lang => {
      this.want = lang;
      return link !== null ? this.service.getLinked(link, lang)
        : own !== null ? this.service.getSharedOwn(own, lang)
        : token !== null ? this.service.getShared(token, this.gameId(), lang)
        : this.kind() === 'own' ? this.service.getOwn(this.gameId(), lang) : this.service.get(this.gameId(), lang);
    })).subscribe({ next: s => { this.sinceLoad.set(0); this.state.set(s); }, error: () => this.state.set(null) });
  }

  /** „Vertiefung 56/62 · Fehler-Vergleiche 0/11" — was noch fehlt, knapp. */
  progressText(r: ClubGameSummaryReadiness): string {
    const t = (k: string, p?: object) => this.translate.instant('games.summary.' + k, p);
    if (!r.hasAnalysis) return t('progressAnalysis');
    // 0.919.3 (Wunsch 09.11.: „zeig mir den Fortschritt, x/x tief/schnell“): schneller Durchgang mit Zahlen.
    if (!r.analysisDone) {
      return r.totalPositions > 0
        ? t('progressFast', { done: r.analyzedPositions ?? 0, total: r.totalPositions }) + ' · ' + t('progressRefineNext')
        : t('progressAnalysis');
    }
    const parts: string[] = [];
    if (r.refining) parts.push(t('progressRefine', { done: r.refinedPositions, total: r.totalPositions }));
    parts.push(r.comparisonsPlanned
      ? t('progressComparisons', { done: r.comparisonsDone, total: r.comparisonsTotal })
      : t('progressComparisonsPending'));
    return parts.join(' · ');
  }

  request(): void {
    this.busy.set(true);
    // 1.150.0: „Neu anfordern“ schreibt den GEZEIGTEN Text neu (seine Sprache); ohne Text: eigene Partie in der Sprache des Lesers,
    // Vereinspartie wie bisher Deutsch (Vorgabe des Servers). Eine weitere Sprache fordert die Sprachzeile an.
    const shown = this.state();
    const lang = shown?.markdown ? (shown.lang ?? 'de') : this.kind() === 'own' ? (this.want ?? this.translate.getCurrentLang() ?? 'de') : null;
    (this.kind() === 'own'
      ? this.service.requestOwn(this.gameId(), lang || 'de')
      : this.service.request(this.gameId(), lang)).subscribe({
      next: s => {
        this.sinceLoad.set(0);
        this.state.set(s);
        this.busy.set(false);
        const waits = !!s.readiness && !s.readiness.ready;
        this.snackbar.show(this.translate.instant(waits ? 'games.summary.requestedWaitingToast' : 'games.summary.requestedToast'));
      },
      error: e => {
        this.busy.set(false);
        this.snackbar.show(apiErrorText(e, this.translate, 'games.summary.requestFailed'));
      },
    });
  }
}

/** „2:05“, ab einer Stunde „1:02:05“. */
export function formatElapsed(totalSeconds: number): string {
  const t = Math.max(0, Math.floor(totalSeconds));
  const s = String(t % 60).padStart(2, '0');
  if (t < 3600) return `${Math.floor(t / 60)}:${s}`;
  return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${s}`;
}
