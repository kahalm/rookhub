import { Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable, of } from 'rxjs';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { LongSolveDialogComponent } from './long-solve-dialog.component';

/**
 * Plausibilisiert die gemessene Lösezeit eines Puzzles. Lösezeiten über dem Schwellwert sind
 * verdächtig (der Tab lag vermutlich offen, während der Nutzer weg war) und würden Statistiken
 * (Kurs-Zeit/Trefferquote, Tagespuzzle-Bestenliste, Endlos-Dauer) verfälschen. In dem Fall wird
 * nachgefragt; bei „war weg" wird die gewertete Zeit auf den Schwellwert gekappt (NICHT 0 — sonst
 * zählte ein Tagespuzzle fälschlich als blitzschnell gelöst).
 *
 * Ohne Antwort geht der Versuch nicht verloren (08.12.2026), gewertet wird dann die gemessene Zeit:
 * - Seite in der App verlassen: {@link leave} (ngOnDestroy) meldet sofort.
 * - Tab verdeckt, geschlossen, neu geladen: der Versuch kommt beim Verdecken in die Offline-Warteschlange (danach kann
 *   das Handy die App ohne Vorwarnung beenden) und geht beim nächsten App-Start hinaus. Kommt der Nutzer zurück,
 *   steht die Frage noch da; „war weg“ kürzt den wartenden Eintrag.
 *
 * Einheitlich für Standard-, Endlos- und Buch-/Kurs-Puzzle.
 */
@Injectable({ providedIn: 'root' })
export class LongSolveService {
  /** Lösezeiten über diesem Wert (Sekunden) lösen die Nachfrage aus. */
  static readonly THRESHOLD_SECONDS = 300;

  private settleOpen: (() => void) | null = null;

  constructor(private dialog: MatDialog, private queue: OfflineQueueService) {}

  /**
   * Liefert die tatsächlich zu wertende Lösezeit (Sekunden). Bei ≤ Schwellwert sofort `elapsed`
   * (keine Nachfrage). Sonst modaler Dialog (blockiert „Weiter" dahinter): „ja so lange" → `elapsed`,
   * „war weg" → Schwellwert. Emittiert genau einmal.
   *
   * `record` meldet den Versuch. Läuft schon beim Verdecken, wenn noch keine Antwort da ist — der Aufrufer ruft es nach
   * der Antwort trotzdem auf, ein zweiter Aufruf darf also nichts mehr melden.
   */
  resolve(elapsedSeconds: number, record: (seconds: number) => void): Observable<number> {
    if (elapsedSeconds <= LongSolveService.THRESHOLD_SECONDS) return of(elapsedSeconds);
    return new Observable<number>(out => {
      const ref = this.dialog.open(LongSolveDialogComponent, {
        data: { seconds: elapsedSeconds },
        disableClose: true,
        width: '420px',
        maxWidth: '92vw',
      });
      /** Einträge der Warteschlange, sobald der Versuch dort liegt. */
      let stored: string[] | null = null;
      const store = () => {
        if (!stored && this.queue.canStore()) stored = this.queue.defer(() => record(elapsedSeconds));
      };
      const onVisibility = () => { if (document.visibilityState === 'hidden') store(); };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', store);

      let settled = false;
      const settle = (reallyTookThatLong?: boolean) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', store);
        if (this.settleOpen === leave) this.settleOpen = null;
        const seconds = reallyTookThatLong === false ? LongSolveService.THRESHOLD_SECONDS : elapsedSeconds;
        if (stored) this.queue.release(stored, seconds);
        out.next(seconds);
        out.complete();
      };
      const leave = () => { settle(); ref.close(); };
      this.settleOpen = leave;
      ref.afterClosed().subscribe((answer: boolean | undefined) => settle(answer));
    });
  }

  /** Der Löser wird verlassen: eine offene Nachfrage ohne Antwort abschließen. VOR dem Abbau des Lösers aufrufen. */
  leave(): void { this.settleOpen?.(); }
}
