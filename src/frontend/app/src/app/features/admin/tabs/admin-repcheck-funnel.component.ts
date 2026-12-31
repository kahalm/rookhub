import { ChangeDetectionStrategy, Component, LOCALE_ID, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, formatDate } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { IsoDateFieldComponent } from '../../../shared/date-field/iso-date-field.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { LatestRequest } from '../../../shared/latest-request.util';
import { formatPct } from '../../../shared/format/pct';
import { formatCount } from '../../../shared/format/count';

export const REPCHECK_FUNNEL_URL = '/api/admin/repcheck/funnel';

/** Stufen in der Reihenfolge des Trichters (Server liefert dieselben Schlüssel). */
export const FUNNEL_STAGES = [
  'connected', 'marked', 'analyzeAttempt', 'analyze', 'courseImport', 'savedGame', 'training',
  'active1', 'active7', 'active30', 'uninstalled',
] as const;
export type FunnelStageKey = typeof FUNNEL_STAGES[number];

/** Spalten der Nutzertabelle, die einen Zeitpunkt tragen (erreicht = nicht null). */
const TIMED_STAGES = [
  { key: 'marked', field: 'markedAt' },
  { key: 'analyzeAttempt', field: 'analyzeAttemptAt' },
  { key: 'analyze', field: 'analyzeAt' },
  { key: 'courseImport', field: 'courseImportAt' },
  { key: 'savedGame', field: 'savedGameAt' },
  { key: 'training', field: 'trainingAt' },
] as const;
const ACTIVE_STAGES = ['active1', 'active7', 'active30'] as const;

export type FunnelKind = 'all' | 'account' | 'guest';
export type FunnelBrowser = 'all' | 'chrome' | 'firefox' | 'edge' | 'other';

/** Ein von der Vorgabe abweichender Filter als Chip; der Zeitraum (von/bis) zählt als EINER. */
export interface FunnelFilterChip { key: 'period' | 'kind' | 'browser'; label: string; }

export interface FunnelUser {
  userId: number;
  username: string | null;
  guest: boolean;
  mergedIntoUserId: number | null;
  browser: string | null;
  connectedAt: string | null;
  markedAt: string | null;
  analyzeAttemptAt: string | null;
  analyzeAt: string | null;
  courseImportAt: string | null;
  savedGameAt: string | null;
  trainingAt: string | null;
  activeDays: number;
  lastActiveDay: string | null;
  active1: boolean;
  active7: boolean;
  active30: boolean;
  uninstalledAt: string | null;
}

export interface FunnelFeedback {
  createdAt: string;
  reason: string | null;
  text: string | null;
  version: string | null;
  browser: string | null;
  lang: string | null;
  linked: boolean;
}

export interface RepcheckFunnel {
  from: string;
  to: string;
  total: number;
  stages: { key: string; count: number }[];
  users: FunnelUser[];
  reasons: { reason: string | null; count: number }[];
  feedback: FunnelFeedback[];
}

/** Anteil einer Stufe an `total` (= Stufe „verbunden") in Prozent, 0 bei leerer Kohorte. */
export function stageShare(count: number, total: number): number {
  return total > 0 ? Math.max(0, Math.min(100, (100 * count) / total)) : 0;
}

/** Lokales Datum als "YYYY-MM-DD" (die Filterfelder rechnen in Kalendertagen). */
export function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Admin-Reiter „RepCheck-Trichter": Kohorte nach Verbindungsdatum (Standard letzte 90 Tage), Filter Konto/Gast und
 * Browser; Trichter als waagerechte Balken (Prozent von „verbunden"), Tabelle je Nutzer mit erreichten Stufen und die
 * Deinstallations-Gründe samt Freitexten. Doku: docs/frontend/repcheck-trichter.md
 */
@Component({
  selector: 'app-admin-repcheck-funnel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MatButtonModule, MatButtonToggleModule, MatCardModule, MatFormFieldModule, MatIconModule,
    MatProgressBarModule, MatSelectModule, MatTooltipModule, TranslatePipe, IsoDateFieldComponent, HelpHintComponent, LoadErrorComponent,
    LoadingSpinnerComponent],
  templateUrl: './admin-repcheck-funnel.component.html',
  styleUrls: ['./admin-repcheck-funnel.component.scss'],
})
export class AdminRepcheckFunnelComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly translate = inject(TranslateService);
  private readonly locale = inject(LOCALE_ID);
  private readonly latest = new LatestRequest();

  readonly browsers: readonly FunnelBrowser[] = ['all', 'chrome', 'firefox', 'edge', 'other'];
  readonly kinds: readonly FunnelKind[] = ['all', 'account', 'guest'];
  readonly timedStages = TIMED_STAGES;
  readonly activeStages = ACTIVE_STAGES;

  private readonly defaultFrom = isoDay(new Date(Date.now() - 90 * 86_400_000));
  private readonly defaultTo = isoDay(new Date());
  /** Filterkasten offen? Vorgabe zu, auf jeder Breite (DESIGN 4.6 Nr. 7). */
  readonly filtersOpen = signal(false);
  readonly from = signal(this.defaultFrom);
  readonly to = signal(this.defaultTo);
  readonly kind = signal<FunnelKind>('all');
  readonly browser = signal<FunnelBrowser>('all');

  readonly data = signal<RepcheckFunnel | null>(null);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  /** Neueste Verbindung zuerst (Standard) oder älteste zuerst. */
  readonly sortDesc = signal(true);

  /** Trichterzeilen in fester Reihenfolge; fehlende Stufen zählen 0. */
  readonly funnel = computed(() => {
    const d = this.data();
    if (!d) return [];
    const byKey = new Map(d.stages.map(s => [s.key, s.count]));
    return FUNNEL_STAGES.map(key => {
      const count = byKey.get(key) ?? 0;
      const share = stageShare(count, d.total);
      return { key, count, share, countText: formatCount(count, this.lang()), pctText: formatPct(share, this.lang()) };
    });
  });

  readonly sortedUsers = computed(() => {
    const dir = this.sortDesc() ? -1 : 1;
    return [...(this.data()?.users ?? [])].sort((a, b) =>
      dir * ((a.connectedAt ?? '').localeCompare(b.connectedAt ?? '')) || a.userId - b.userId);
  });

  readonly reasonsTotal = computed(() => (this.data()?.reasons ?? []).reduce((n, r) => n + r.count, 0));

  ngOnInit(): void {
    this.load();
  }

  /** Abfrage-Parameter aus den Filtern (leere Datumsfelder entfallen, der Server nimmt dann seine Vorgabe). */
  params(): HttpParams {
    let p = new HttpParams();
    if (this.from()) p = p.set('from', this.from());
    if (this.to()) p = p.set('to', this.to());
    return p.set('kind', this.kind()).set('browser', this.browser());
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.latest.run(this.http.get<RepcheckFunnel>(REPCHECK_FUNNEL_URL, { params: this.params() }), {
      next: d => { this.data.set(d); this.loading.set(false); },
      error: e => { this.error.set(e); this.loading.set(false); },
    });
  }

  setFrom(v: string): void { this.from.set(v); this.load(); }
  setTo(v: string): void { this.to.set(v); this.load(); }
  setKind(v: FunnelKind): void { this.kind.set(v); this.load(); }
  setBrowser(v: FunnelBrowser): void { this.browser.set(v); this.load(); }

  /** Abweichende Filter; ein leeres Datumsfeld ist die Vorgabe des Servers und zählt nicht. */
  filterChips(): FunnelFilterChip[] {
    const t = (key: string) => this.translate.instant('admin.repcheck.' + key) as string;
    const out: FunnelFilterChip[] = [];
    const day = (label: 'from' | 'to', value: string, standard: string) =>
      value && value !== standard ? `${t(label)} ${formatDate(value, 'mediumDate', this.locale)}` : '';
    const period = [day('from', this.from(), this.defaultFrom), day('to', this.to(), this.defaultTo)].filter(Boolean);
    if (period.length) out.push({ key: 'period', label: period.join(', ') });
    if (this.kind() !== 'all') out.push({ key: 'kind', label: `${t('kindLabel')}: ${t('kind.' + this.kind())}` });
    if (this.browser() !== 'all') out.push({ key: 'browser', label: `${t('browserLabel')}: ${t('browser.' + this.browser())}` });
    return out;
  }

  clearFilter(key: FunnelFilterChip['key']): void {
    if (key === 'period') { this.from.set(this.defaultFrom); this.to.set(this.defaultTo); }
    else if (key === 'kind') this.kind.set('all');
    else this.browser.set('all');
    this.load();
  }

  toggleSort(): void { this.sortDesc.update(v => !v); }

  stamp(u: FunnelUser, field: typeof TIMED_STAGES[number]['field']): string | null {
    return u[field];
  }

  reasonKey(r: string | null): string {
    return r && ['too_complicated', 'no_repertoire', 'missing_feature', 'bug', 'not_needed', 'other'].includes(r)
      ? 'repcheckBye.reasons.' + r : 'admin.repcheck.noReason';
  }

  private lang(): string {
    return this.translate.getCurrentLang() || 'en';
  }
}
