import { Injectable, inject, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import type { RepertoireScope } from '../../../core/repertoire.service';
import { ViewStateService } from '../../../core/view-state.service';
import { parseScope } from './merged-tree.util';

const VIEW_KEY = 'repertoire.mergedTree';

/**
 * Farbe und Auswahl des Gesamtbaums je NUTZER (`/api/view-state/repertoire.mergedTree`), damit sie auf jedem Gerät gelten.
 *
 * War der gespeicherte Stand nicht lesbar, wird in dieser Sitzung nichts geschrieben: eine Änderung an der Vorgabe
 * überschriebe sonst die Auswahl, die nur gerade nicht ankam.
 */
@Injectable()
export class MergedTreePrefsService {
  private readonly viewState = inject(ViewStateService);
  private readable = false;
  private saving = false;
  private next: RepertoireScope | null = null;

  /** Änderungen gelten nur bis zum Neuladen: Stand nicht lesbar oder Speichern gescheitert. */
  readonly notSaved = signal(false);

  /** Der gespeicherte Stand; `null` = nichts gespeichert oder nicht lesbar. */
  load(): Observable<RepertoireScope | null> {
    return this.viewState.get<unknown>(VIEW_KEY).pipe(map(saved => {
      this.readable = saved !== undefined;
      return saved ? parseScope(saved) : null;
    }));
  }

  /** Speichert sofort. Läuft schon ein Speichern, folgt danach nur der jüngste Stand, damit sich zwei nicht überholen. */
  save(scope: RepertoireScope): void {
    if (!this.readable) { this.notSaved.set(true); return; }
    if (this.saving) { this.next = scope; return; }
    this.saving = true;
    this.viewState.save(VIEW_KEY, scope).subscribe(ok => {
      this.saving = false;
      this.notSaved.set(!ok);
      const next = this.next;
      this.next = null;
      if (next) this.save(next);
    });
  }
}
