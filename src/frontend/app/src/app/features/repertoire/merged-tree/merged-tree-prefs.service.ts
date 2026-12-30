import { Injectable, inject, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import type { RepertoireScope } from '../../../core/repertoire.service';
import { ViewStateService } from '../../../core/view-state.service';
import { TreePlayer, parsePlayer } from './tree-player.util';
import { DEFAULT_SCOPE, parseScope } from './merged-tree.util';

const VIEW_KEY = 'repertoire.mergedTree';

/**
 * Farbe, Auswahl und Spielerfilter des Gesamtbaums je NUTZER (`/api/view-state/repertoire.mergedTree`), damit sie auf jedem Gerät gelten.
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
  private stored: RepertoireScope = DEFAULT_SCOPE;

  /** Spieler, aus dessen Partien die Zugstatistik kommt; `null` = von allen. Steht nicht in der Adresse, damit ein geteilter
   *  Link keinen Gegner nennt. */
  readonly player = signal<TreePlayer | null>(null);

  /** Änderungen gelten nur bis zum Neuladen: Stand nicht lesbar oder Speichern gescheitert. */
  readonly notSaved = signal(false);

  /** Der gespeicherte Stand; `null` = nichts gespeichert oder nicht lesbar. */
  load(): Observable<RepertoireScope | null> {
    return this.viewState.get<unknown>(VIEW_KEY).pipe(map(saved => {
      this.readable = saved !== undefined;
      this.player.set(parsePlayer(saved));
      const scope = saved ? parseScope(saved) : null;
      this.stored = scope ?? DEFAULT_SCOPE;
      return scope;
    }));
  }

  /** Farbe und Auswahl des Gesamtbaums, wie sie ohne `only` gelten. */
  get saved(): RepertoireScope { return this.stored; }

  /** Nur den Spieler: Farbe und Auswahl eines einzelnen Repertoires gelten für diesen Aufruf und werden nicht gemerkt. */
  savePlayer(): void { this.save(this.stored); }

  /** Speichert sofort. Läuft schon ein Speichern, folgt danach nur der jüngste Stand, damit sich zwei nicht überholen. */
  save(scope: RepertoireScope): void {
    this.stored = scope;
    if (!this.readable) { this.notSaved.set(true); return; }
    if (this.saving) { this.next = scope; return; }
    this.saving = true;
    const player = this.player();
    this.viewState.save(VIEW_KEY, player ? { ...scope, player } : scope).subscribe(ok => {
      this.saving = false;
      this.notSaved.set(!ok);
      const next = this.next;
      this.next = null;
      if (next) this.save(next);
    });
  }
}
