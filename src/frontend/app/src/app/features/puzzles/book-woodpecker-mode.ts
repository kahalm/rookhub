import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorText } from '../../core/api-error';
import { isTransientHttpStatus } from '../../core/offline-queue.service';
import { WoodpeckerDeadlinePrompt } from '../woodpecker/woodpecker-deadline-dialog.component';
import { daysLeft, isOverdue, WoodpeckerCycle, WoodpeckerNext, WoodpeckerPlan, WoodpeckerRecap, WoodpeckerService } from '../woodpecker/woodpecker.service';
import { BookModeHost, BookModeStrategy } from './book-mode-host';
import type { BookSwapView } from './book-swap-view';
import { BoundedMapStore } from '../../core/local-json-store';
import { FailedAttempt, regradeAttempt, SolveSplits } from './solve-point.util';

/** Was der Woodpecker-Modus zusätzlich zum {@link BookModeHost} braucht. */
export interface BookWoodpeckerHost extends BookModeHost {
  readonly inWoodpecker: boolean;
  readonly woodpeckerService: WoodpeckerService;
  /** „Frist um – verlängern oder abschließen?“ (1.007.0); fehlt in schlanken Test-Hosts. */
  readonly woodpeckerDeadline?: WoodpeckerDeadlinePrompt;
  /** Vertauschte Farben: gespiegelte Kopie der Aufgabe. */
  readonly swap: BookSwapView;
  /** Stand in der Linie beim Melden (für „Ab hier gelöst“): richtig gespielte Halbzüge, Zeit/Tipps je Halbzug-Stand. */
  readonly solveProgress?: { completed: number; splits: SolveSplits };
}

/** Aufgaben (Plan:Zyklus:Aufgabe), deren Mausrutscher verziehen ist — auf dem Gerät, sonst brächte Neuladen ihn zurück. */
const forgivenSlips = new BoundedMapStore<number>('rookhub_woodpecker_slips', 30, e => Object.keys(e).sort((a, b) => e[a] - e[b]));

/**
 * Woodpecker-Modus des Buch-Lösers (/woodpecker/:planId/solve, Wunsch 2026-11-02: „egal ob über Woodpecker oder
 * Kurs — die UI soll die gleiche sein“). Bis 0.881 hatte Woodpecker einen eigenen, schlankeren Löser; jetzt läuft er
 * im Kurs-Löser mit Kommentaren, Tipps, Spielweise und Aktionszeile, nur Laden und Melden gehen an `/api/woodpecker`.
 * Der Server bestimmt die Aufgabe (Zyklus 1 in Kursreihenfolge, danach je Zyklus gemischt, aber fest — Neu laden bringt dieselbe Aufgabe) und wertet je Zyklus
 * nur den ersten Versuch — Wiederholen nach einem Fehler ist erlaubt, ändert aber nichts mehr.
 */
export class BookWoodpeckerMode implements BookModeStrategy {
  planId: number | null = null;
  /** Gesetzt = Recap-Runde eines fertigen Trainings statt des Zyklus (`/woodpecker/:planId/recap/:recapId`). */
  recapId: number | null = null;
  get recap(): WoodpeckerRecap | null { return this.recapId == null ? null : this.plan?.recaps?.find(r => r.id === this.recapId) ?? null; }
  /** Im Zyklus bzw. in der Runde bearbeitet. */
  get attempted(): number { return (this.recapId == null ? this.cycle : this.recap)?.attempted ?? 0; }
  plan: WoodpeckerPlan | null = null;
  /** Training gibt es nicht (mehr) oder gehört jemand anderem (404/403) — kein Verbindungsfehler. */
  missing = false;
  /** Zyklus läuft, aber die offenen Aufgaben gehören zu Kursen ohne Zugang. */
  resting = false;
  /** Dieser Aufgabe wurde schon ein Versuch gemeldet (der Server wertet ohnehin nur den ersten). */
  attemptRecorded = false;
  /** Nach einem Wiederholen: der erste Versuch ist schon gewertet. */
  repeatHint = false;
  /** Aufgaben, deren Versuch in der Offline-Warteschlange liegt (noch nicht beim Server, F1-013). Liefert der Server
   *  sie noch einmal (in Zyklus 1 schließt erst der gespeicherte Versuch sie aus), wird nichts zweites gemeldet. */
  private readonly queuedIds = new Set<number>();
  /** Meldung unterwegs: „Weiter“ wartet darauf, sonst käme GET next vor dem POST an und brächte dieselbe Aufgabe. */
  private recording = false;
  /** Meldung oder Lösungspunkt unterwegs. */
  get busy(): boolean { return this.recording; }
  /** Eigene Angabe „Ab hier gelöst“ zur offenen Aufgabe (Halbzüge); null = Standard des Buchs. */
  solvePoint: number | null = null;
  /** Der in diesem Durchgang gemeldete Fehlversuch — nur er kann über den Lösungspunkt umgewertet werden. */
  private failed: FailedAttempt | null = null;
  private nextAfterRecord = false;

  constructor(private readonly h: BookWoodpeckerHost) {}

  /** Laufender (letzter) Zyklus. */
  get cycle(): WoodpeckerCycle | null {
    const p = this.plan;
    return p?.cycles.length ? p.cycles[p.cycles.length - 1] : null;
  }

  /** Herausforderung mit Freunden: der Vergleich zeigt die Zeit je Zyklus; Recaps gehören nicht dazu. */
  get clockLocked(): boolean { return this.attemptRecorded || (this.recapId == null && !!this.plan?.inChallenge); }

  get daysLeft(): number { const c = this.cycle; return c ? daysLeft(c.deadline) : 0; }
  /** Frist des laufenden Zyklus vorbei (wie Übersicht und Statistik: „Frist überschritten“ statt „noch 0 Tage“). */
  get overdue(): boolean { const c = this.cycle; return !!c && isOverdue(c.deadline); }

  /** Fortschritt im Zyklus (ab Zyklus 2; in Zyklus 1 wächst der Satz noch). */
  get percent(): number {
    const p = this.plan;
    return p?.setSize ? Math.round(100 * this.attempted / p.setSize) : 0;
  }

  /** Abschlusstext je nach Stand: Methode fertig oder Zyklus geschafft (Pause/nächster Zyklus). */
  get doneText(): string {
    const p = this.plan;
    if (!p) return '';
    if (this.resting) return this.h.translate.instant('woodpecker.fixed.resting', { n: p.setSize - this.attempted });
    if (this.recapId != null)
      return this.h.translate.instant('woodpecker.recap.done', { n: this.recap?.number ?? '', done: this.attempted, total: p.setSize });
    if (p.status === 'completed') return this.h.translate.instant('woodpecker.doneCompleted');
    return this.h.translate.instant('woodpecker.doneCycle', { n: p.currentCycle });
  }

  start(planId: number, recapId: number | null = null): void {
    this.planId = planId;
    this.recapId = recapId;
    this.loadNext();
  }

  loadNext(): void {
    const h = this.h;
    if (this.planId == null) return;
    const epoch = ++h.loadEpoch;
    h.loadError = false;
    h.retryFn = () => this.loadNext();
    h.state = 'LOADING';
    const url = this.recapId == null ? `/api/woodpecker/${this.planId}/attempts` : `/api/woodpecker/${this.planId}/recaps/${this.recapId}/attempts`;
    h.offlineQueue.sendBefore(url, () => {
      if (epoch !== h.loadEpoch) return;
      if (!h.offlineQueue.has('POST', url)) this.queuedIds.clear();   // alles beim Server: die Aufgaben sind im nächsten Zyklus wieder meldbar
      this.fetchNext(epoch);
    });
  }

  private fetchNext(epoch: number): void {
    const h = this.h;
    const svc = h.woodpeckerService;
    if (this.planId == null) return;
    const lang = h.requestLang;
    (this.recapId == null ? svc.next(this.planId, lang) : svc.recapNext(this.planId, this.recapId, lang)).subscribe({
      next: r => {
        if (epoch !== h.loadEpoch) return;
        this.plan = r.plan;
        this.resting = !!r.resting;
        this.missing = false;
        this.repeatHint = false;
        this.attemptRecorded = false;
        // 1.007.0: Frist um, nicht alles bearbeitet → erst fragen, DANN die Aufgabe aufbauen (sonst liefe ihre Uhr
        // hinter dem Fenster). Abgeschlossen → neu laden (keine Aufgabe mehr → Abschlussansicht); verlängert oder
        // „Später“ → die schon geholte Aufgabe zeigen.
        const prompt = h.woodpeckerDeadline;
        if (r.puzzle && prompt?.shouldAsk(r.plan)) {
          prompt.askIfDue(r.plan).subscribe(plan => {
            if (epoch !== h.loadEpoch) return;
            if (plan && plan.cycles[plan.cycles.length - 1]?.finishedAt) { this.loadNext(); return; }
            if (plan) this.plan = plan;
            this.show(r, lang);
          });
          return;
        }
        this.show(r, lang);
      },
      error: (e: HttpErrorResponse) => {
        if (epoch !== h.loadEpoch) return;
        if (e?.status === 404 || e?.status === 403) { this.missing = true; h.puzzle = null; h.state = 'COURSE_DONE'; return; }
        h.state = 'LOADING';
        h.loadErrorCause = e;
        h.loadError = true;
      },
    });
  }

  /** Aufgabe aus `GET next` aufbauen (keine → Abschlussansicht). */
  private show(r: WoodpeckerNext, lang: string | null): void {
    const h = this.h;
    if (!r.puzzle) { h.puzzle = null; h.state = 'COURSE_DONE'; return; }
    h.gaveUp = false;
    this.solvePoint = r.solvePoint ?? null;
    if (this.failed?.puzzleId !== r.puzzle.id) this.failed = null;
    // Zyklus mit vertauschten Farben (Issue 36): gelöst wird eine gespiegelte Kopie, gemeldet dieselbe Aufgabe. Recaps bleiben normal.
    const shown = h.swap.begin(r.puzzle, this.recapId == null && !!this.cycle?.colorsSwapped);
    h.puzzle = shown;
    h.afterLineLoaded(r.puzzle, lang);
    h.setupPuzzle(shown);
    // Versuch liegt noch in der Warteschlange: der zählt — Wiederholen ändert nichts mehr.
    if (this.queuedIds.has(r.puzzle.id)) this.repeatHint = true;
  }

  next(): void {
    if (this.recording) { this.nextAfterRecord = true; return; }
    this.loadNext();
  }

  // ===== Mausrutscher verzeihen (1.124.0, SlipForgiver) =====
  /** Zusätzlich zum Gerätespeicher, der gesperrt oder voll sein kann. */
  private forgivenKey = '';
  private get slipKey(): string { return `${this.planId}:${this.recapId != null ? 'R' + this.recapId : this.cycle?.number ?? 0}:${this.h.puzzle?.id}`; }
  get canForgiveSlip(): boolean {
    return !this.attemptRecorded && this.forgivenKey !== this.slipKey && forgivenSlips.get(this.slipKey) == null;
  }
  forgiveSlip(): void {
    this.forgivenKey = this.slipKey;
    forgivenSlips.set(this.slipKey, Date.now());
  }

  /** Seite wird geschlossen/neu geladen: eine Meldung in `report` geht in die Warteschlange, der Browser bräche sie ab. */
  whileLeaving(report: () => void): void {
    this.leaving = true;
    report();
    this.leaving = false;
  }
  private leaving = false;

  /** Neuer Durchgang an `puzzleId` (setupPuzzle ohne `sameAttempt`): meldbar, außer sein Versuch wartet noch. */
  resetAttempt(puzzleId: number): void {
    this.attemptRecorded = this.queuedIds.has(puzzleId);
  }

  backToOverview(): void { this.h.router.navigate(['/woodpecker']); }

  /**
   * Meldet den Versuch einmal je Aufgabe; der Fortschritt im Kopf kommt aus der Antwort. Offline oder bei Netz-/5xx-
   * Fehler geht er in die Offline-Warteschlange (gleicher Body) statt verloren — und bleibt gemeldet: sonst würde ein
   * späteres Lösen nach „Nochmal“ als erster (gewerteter) Versuch zählen (F1-013).
   */
  recordAttempt(solved: boolean): void {
    const h = this.h;
    const svc = h.woodpeckerService;
    if (!h.inWoodpecker || this.planId == null || !h.puzzle || this.attemptRecorded) return;
    this.attemptRecorded = true;
    const planId = this.planId;
    const puzzleId = h.puzzle.id;
    const cycle = this.cycle?.number;
    const timeSeconds = h.solveSeconds;
    const hintsUsed = h.hintsUsed;
    const progress = h.solveProgress;
    this.failed = solved || !progress ? null : { puzzleId, cycle: this.cycle?.number ?? 0, timeSeconds, hintsUsed,
      completed: progress.completed, splits: { ...progress.splits } };
    const recapId = this.recapId;
    const body = { bookPuzzleId: puzzleId, solved, timeSeconds, hintsUsed };
    const queue = () => {
      if (recapId == null ? h.offlineQueue.enqueue('POST', `/api/woodpecker/${planId}/attempts`, { ...body, cycle })
        : h.offlineQueue.enqueue('POST', `/api/woodpecker/${planId}/recaps/${recapId}/attempts`, body))
        this.queuedIds.add(puzzleId);
      else h.snackbar.warn(h.translate.instant('woodpecker.saveFailed'));
    };
    if (!navigator.onLine || this.leaving || h.offlineQueue.deferring) { queue(); return; }
    this.recording = true;
    (recapId == null ? svc.recordAttempt(planId, puzzleId, solved, timeSeconds, hintsUsed, cycle) : svc.recordRecapAttempt(planId, recapId, body)).subscribe({
      next: plan => { this.plan = plan; this.settled(); },
      error: err => {
        const status = (err as HttpErrorResponse | null)?.status ?? 0;
        // 4xx (außer 408/429) = der Server lehnt ab (Zyklus vorbei, Aufgabe nicht im Satz): Nachsenden hilft nicht.
        if (status >= 400 && status < 500 && status !== 408 && status !== 429)
          h.snackbar.warn(apiErrorText(err, h.translate, 'woodpecker.saveFailed'));
        else queue();
        this.settled();
      },
    });
  }

  /**
   * „Ab hier gelöst“: Punkt speichern (null = zurück zum Buch). `end` = der damit gültige Punkt; der Fehlversuch dieser
   * Aufgabe wird danach gewertet (Fehler danach → gelöst, sonst wie gemeldet). `done` mit der Wertung, null = war gelöst.
   * Liegt der Versuch noch in der Warteschlange, geht der Punkt hinter ihm hinein.
   */
  saveSolvePoint(point: number | null, end: number, done: (r: { solved: boolean; seconds: number } | null) => void): void {
    const h = this.h;
    const puzzleId = h.puzzle?.id;
    if (this.planId == null || puzzleId == null || this.recording || !this.attemptRecorded) return;
    const planId = this.planId;
    const url = `/api/woodpecker/${planId}/solve-points/${puzzleId}`;
    const f = this.failed?.puzzleId === puzzleId ? this.failed : null;
    const grade = f && regradeAttempt(f, end);
    const body = { moveCount: point, attempt: f && grade && { cycle: f.cycle, timeSeconds: f.timeSeconds, hintsUsed: f.hintsUsed,
      solved: grade.solved, solvedSeconds: grade.seconds, solvedHints: grade.hints } };
    const applied = (solved: boolean) => {
      this.solvePoint = point;
      done(f && grade ? { solved, seconds: solved ? grade.seconds : f.timeSeconds } : null);
    };
    const queue = () => {
      if (h.offlineQueue.enqueueLatest('PUT', url, body)) applied(!!grade?.solved);
      else h.snackbar.warn(h.translate.instant('woodpecker.solvePoint.saveFailed'));
    };
    if (!navigator.onLine || h.offlineQueue.has('POST', `/api/woodpecker/${planId}/attempts`) || h.offlineQueue.has('PUT', url)) { queue(); return; }
    this.recording = true;
    h.woodpeckerService.setSolvePoint(planId, puzzleId, body).subscribe({
      next: r => { this.plan = r.plan; applied(r.attemptSolved); this.settled(); },
      error: (err: HttpErrorResponse) => {
        if (isTransientHttpStatus(err?.status ?? 0)) queue();
        else h.snackbar.warn(apiErrorText(err, h.translate, 'woodpecker.solvePoint.saveFailed'));
        this.settled();
      },
    });
  }

  /** Wartet auf eine laufende Meldung (der Zyklus darf nicht davor enden). */
  idle(): Promise<void> { return this.recording ? new Promise(r => this.waiting.push(r)) : Promise.resolve(); }
  private waiting: (() => void)[] = [];

  private settled(): void {
    this.recording = false;
    this.waiting.splice(0).forEach(r => r());
    if (!this.nextAfterRecord) return;
    this.nextAfterRecord = false;
    this.loadNext();
  }
}
