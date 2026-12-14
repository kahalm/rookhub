import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, ChangeDetectionStrategy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { HelpHintComponent } from '../help-hint/help-hint.component';

interface ReprocessStatus {
  currentVersion: number; total: number; stale: number;
  reprocessableLocally: number; refetchable: number; needsReimport: number;
  /** UI-Sweep 2026-10-11 (r2-rg-rep-reprocess): Zahlen über ALLE Nutzer (Admin-Sicht); ältere Server: fehlt. */
  allUsers?: boolean;
  /** Davon aktualisierbare eigene Datensätze. */
  ownActionable?: number;
  /** Läuft für mich gerade ein Aktualisieren-Lauf dieser Sektion (auch nach einem Neuladen)? Ältere Server: fehlt. */
  running?: boolean;
  /** Veraltete Datensätze, die der Lauf durchgeht (0 = noch nicht ermittelt). */
  runTotal?: number;
  /** Davon schon abgearbeitet. */
  runDone?: number;
}

/** Takt, in dem das Banner während eines Laufs den Status nachfragt (der Status ist eine Handvoll Index-Abfragen). */
export const REPROCESS_POLL_MS = 3000;
/**
 * Wiederverwendbares Banner „N … können aktualisiert werden", wenn die Import-/Aufbereitungs-Pipeline
 * weiterentwickelt wurde (z. B. um nachträglich Zug-Kommentare zu extrahieren). Zeigt sich nur, wenn
 * der Server veraltete Datensätze meldet. Ein Klick stößt das Neu-Aufbereiten an; nach Abschluss wird
 * `done` emittiert, damit die Eltern-Liste neu laden kann. Arbeitet generisch gegen
 * `/api/{section}/reprocess[/status]` (section = "courses" | "repertoires").
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-reprocess-banner',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule, TranslatePipe, HelpHintComponent],
  template: `
    @if (running) {
      <!-- Während eines Laufs steht statt des Knopfs, wie viele noch offen sind (Zahl sinkt; Status-Abfrage im Takt
           REPROCESS_POLL_MS) — auch nach einem Neuladen der Seite, der Server kennt den Lauf. -->
      <div class="reprocess-banner rb-running" role="status" aria-live="polite">
        <mat-spinner diameter="20" class="rb-icon rb-run-spin"></mat-spinner>
        <span class="rb-text"><span class="rb-lead">{{ runningText }}</span></span>
      </div>
    } @else if (visible) {
      <div class="reprocess-banner">
        <mat-icon class="rb-icon">auto_fix_high</mat-icon>
        <!-- UI-Sweep 2026-10-11 (d2-rk-courses-zwei-banner): Eltern können einen zweiten Satz hineinreichen
             (z. B. „N brauchen einen neuen Import"), damit über der Liste nur EIN Banner steht (DESIGN 4.6/6). -->
        <!-- UI-Sweep z2 (z2-rk-courses-vorlauf, z2-rk-rep-liste-vorlauf-admin): sichtbar steht nur der Kurzsatz
             („4 Kurse können aktualisiert werden"); der lange Satz samt Admin-Zusatz „aller Nutzer, davon eigene" liegt
             im ⓘ. Der Knopf ist ein Textknopf rechts oben in der ersten Zeile (kein eigener umbrechender Eintrag). -->
        <span class="rb-text">
          <span class="rb-lead">{{ shortKey | translate: { count: actionableCount } }}
            <app-help-hint icon="info_outline"
              [text]="textKey | translate: { count: actionableCount, own: status?.ownActionable ?? 0 }" /></span>
          <ng-content />
        </span>
        @if (allCount > 0) {
          <!-- EIN Aktualisieren-Knopf: bereitet lokal aus der gespeicherten Quelle auf und holt
               Chessable-Kurse per Re-Fetch (gecachte laufen dabei netzfrei über die Fast-Lane). -->
          <button mat-button class="rb-btn" (click)="run()" [disabled]="working"
                  [matTooltip]="'reprocess.updateTip' | translate">
            <!-- UI-Sweep 2026-10-11 (d1-rk-update-all-icon-misaligned): Symbol und Text je in eigenem Zweig mit EINER Wurzel —
                 mit beidem in einem Zweig landete das Symbol nicht im Icon-Platz des Knopfs und saß 8 px zu hoch. -->
            @if (working) { <mat-spinner diameter="16" class="rb-spin"></mat-spinner> } @else { <mat-icon>refresh</mat-icon> }
            <span class="rb-btn-label">{{ working ? ('reprocess.working' | translate) : ('reprocess.update' | translate: { count: allCount }) }}</span>
          </button>
        }
      </div>
    }
  `,
  styles: [`
    .reprocess-banner {
      display: flex; align-items: flex-start; gap: 8px; flex-wrap: nowrap;
      margin: 0 0 1rem; padding: 6px 6px 6px 12px; border-radius: 8px; font-size: 0.9rem;
      /* d3-rk-update-banner-rot-hell: ein Aktualisierungs-Angebot ist kein Fehler — getönt mit --rh-info (hell Blau,
         dunkel Hellblau). --rh-warn ist hell #bf360c und lag im Ton fast auf --rh-error: der Banner sah rot aus. */
      background: color-mix(in srgb, var(--rh-info) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--rh-info) 35%, transparent);
    }
    .rb-icon { flex: 0 0 auto; color: var(--rh-info); margin-top: 8px; }
    .rb-text { flex: 1 1 auto; min-width: 0; padding: 9px 0; line-height: 1.35; }
    .rb-lead app-help-hint { margin-left: 2px; }
    .rb-btn { flex: 0 0 auto; }
    .rb-spin { display: inline-block; vertical-align: middle; margin-right: 6px; }
    .rb-run-spin { margin: 8px 2px 0; }
    /* UI-Sweep z3 (z3-rk-courses-vorlauf): am Handy stand der Knopf als feste Spalte neben dem Text und ließ ihm
       nur ~170 px — Kurzsatz und zweiter Satz brachen mehrzeilig um. Jetzt bekommt der Kurzsatz die volle Breite
       (.rb-text löst sich auf, seine Teile werden Flex-Einträge); ein hineingereichter zweiter Satz und der Knopf
       teilen sich eine flache zweite Zeile (Knopf rechts). */
    @media (max-width: 599.98px) {
      .reprocess-banner { flex-wrap: wrap; align-items: center; column-gap: 8px; row-gap: 0; padding: 4px 6px 4px 12px; }
      .rb-icon { margin-top: 0; }
      .rb-run-spin { margin: 0 2px; }
      .rb-text { display: contents; }
      .rb-lead { flex: 1 1 calc(100% - 40px); min-width: 0; padding: 8px 0; line-height: 1.35; }
      .rb-btn { order: 3; margin-left: auto; min-height: 36px; height: 36px; }
    }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6): der Knopf steht als Symbolknopf in der Satzzeile statt in einer
       eigenen — die Zahl nennt der Satz, der Text bleibt für Vorleser. Ein hineingereichter zweiter Satz folgt darunter. */
    @media (max-width: 768px) and (max-height: 720px) {
      .reprocess-banner { margin-bottom: 8px; }
      .rb-icon, .rb-lead, .rb-btn { order: -1; }
      .rb-lead { flex: 1 1 0; }
      .rb-btn { min-width: 44px; width: 44px; min-height: 44px; height: 44px; padding: 0; }
      .rb-btn mat-icon { margin: 0; font-size: 24px; width: 24px; height: 24px; }
      .rb-btn .rb-spin { margin: 0; }
      .rb-btn-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    }
  `]
})
export class ReprocessBannerComponent implements OnInit, OnDestroy {
  /** API-/i18n-Sektion: "courses" oder "repertoires". */
  @Input({ required: true }) section!: 'courses' | 'repertoires';
  /** Wird emittiert, wenn ein Lauf zu Ende ist (Eltern lädt die Liste neu). */
  @Output() done = new EventEmitter<void>();

  status: ReprocessStatus | null = null;
  /** Der Start-Aufruf ist unterwegs (sperrt den Knopf). */
  working = false;

  private readonly cdr = inject(ChangeDetectorRef);
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  /** Aktualisierbare Datensätze: lokal aufbereitbare + per Chessable-Re-Fetch holbare. */
  get allCount(): number {
    return this.status ? this.status.reprocessableLocally + this.status.refetchable : 0;
  }
  /** Irgendetwas aktualisierbar? (steuert das Banner). */
  get actionableCount(): number { return this.allCount; }
  /** Läuft gerade ein Lauf? Dann ersetzt die Laufanzeige Text und Knopf. */
  get running(): boolean { return !!this.status?.running; }
  /** Banner sichtbar? Eltern zeigen eigene Hinweise nur dann getrennt, wenn das Banner fehlt. */
  get visible(): boolean { return !!this.status && (this.running || this.actionableCount > 0); }

  /** „Update läuft – noch N von M"; solange der Server die Zahl noch nicht kennt, ohne Zahl. */
  get runningText(): string {
    const total = this.status?.runTotal ?? 0;
    if (total <= 0) return this.translate.instant('reprocess.runningNoCount');
    const remaining = Math.max(0, total - (this.status?.runDone ?? 0));
    return this.translate.instant('reprocess.running', { remaining, total });
  }

  /** UI-Sweep 2026-10-11 (r2-rg-rep-reprocess): Bannertext mit echter Einzahl/Mehrzahl; in der Admin-Sicht
   *  sagt er dazu, dass die Zahl die Einträge ALLER Nutzer umfasst (und wie viele davon eigene sind). */
  get textKey(): string {
    const one = this.actionableCount === 1 ? 'One' : '';
    return `reprocess.available${this.status?.allUsers ? 'All' : ''}${one}.${this.section}`;
  }

  /** UI-Sweep z2: sichtbarer Kurzsatz (ohne Admin-Zusatz) — der lange Text steht im ⓘ. */
  get shortKey(): string {
    const one = this.actionableCount === 1;
    if (this.section === 'repertoires') return one ? 'reprocess.shortOne.repertoires' : 'reprocess.short.repertoires';
    return one ? 'reprocess.shortOne.courses' : 'reprocess.short.courses';
  }

  constructor(private http: HttpClient, private snackbar: SnackbarService, private translate: TranslateService) {}

  ngOnInit(): void { this.refresh(); }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopPolling();
  }

  /** Holt den Status. Läuft ein Lauf, fragt das Banner im Takt nach; endet er, meldet es `done`. */
  private refresh(): void {
    this.http.get<ReprocessStatus>(`/api/${this.section}/reprocess/status`).subscribe({
      next: s => {
        if (this.destroyed) return;
        const wasRunning = this.running;
        this.status = s;
        if (s.running) this.schedulePoll();
        else if (wasRunning) this.done.emit();   // Lauf zu Ende: Knopf wieder da, Eltern lädt die Liste neu
        this.cdr.markForCheck();
      },
      error: () => {
        if (this.destroyed) return;
        // Während eines Laufs: ein Aussetzer beendet die Anzeige nicht, es wird weiter gefragt. Sonst still: kein Banner.
        if (this.running) this.schedulePoll(); else this.status = null;
        this.cdr.markForCheck();
      },
    });
  }

  private schedulePoll(): void {
    this.stopPolling();
    this.pollTimer = setTimeout(() => { this.pollTimer = null; this.refresh(); }, REPROCESS_POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
  }

  /** Stößt die vollständige Aktualisierung an (lokal aufbereiten + Chessable-Re-Fetch; gecachte laufen
   *  netzfrei über die Fast-Lane). */
  run(): void {
    if (this.working || this.running) return;
    this.working = true;
    // Server startet die Aufbereitung im Hintergrund und antwortet sofort (202) — sonst lief der
    // Aufruf bei vielen Chessable-Kursen in den ~60-s-Request-Timeout (500).
    this.http.post(`/api/${this.section}/reprocess`, {}).subscribe({
      next: () => {
        this.working = false;
        // Sofort in die Laufanzeige (der Knopf verschwindet), die Zahl kommt mit der nächsten Status-Antwort.
        if (this.status) this.status = { ...this.status, running: true, runTotal: 0, runDone: 0 };
        this.snackbar.info(this.translate.instant('reprocess.started'));
        this.refresh();
        this.cdr.markForCheck();
      },
      error: () => {
        this.working = false;
        this.snackbar.info(this.translate.instant('reprocess.failed'));
        this.cdr.markForCheck();
      },
    });
  }
}
