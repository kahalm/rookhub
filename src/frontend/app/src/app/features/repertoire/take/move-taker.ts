import { DestroyRef, Injector, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { catchError, map, of, switchMap, throwError } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { injectOptional } from '../../../core/inject-optional';
import { MoveNote, OwnLineNoteAt, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import type { MoveTaker } from '../../../shared/reading/own-moves.component';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { openMoveNoteDialog } from '../merged-tree/move-note-dialog.component';
import { isEmptyNote, notePath, noteText } from './own-notes';
import type { TakeMovesResult } from './take-moves-dialog.component';
import type { TakeContent } from './take-moves';
import { TakeMovesService } from './take-moves.service';

/** Aus welchem Repertoire die gelesene Linie stammt. */
export interface TakeHome {
  repertoireId: number;
  color: TrainColor;
  /** Wenn er schon zerlegt vorliegt; sonst lädt ihn das Fenster. */
  content?: TakeContent;
}

/** Was die Seite beiträgt. */
export interface MoveTakerPage {
  /** `null` = nicht möglich. */
  home(): TakeHome | null;
  /** Züge ab der Grundstellung zur gezeigten Stellung; `line` = zu der auf dem großen Brett, wenn daneben eine Variante läuft. */
  path(line: boolean): readonly string[] | null;
  /** Mit einem geteilt: Kommentare gehören dem Besitzer. */
  shared(): boolean;
  /** Die Zugfolge gehört jetzt zu diesem Repertoire. */
  taken(result: TakeMovesResult): void;
  /** Notiz, die die Seite selbst zu einer Zugfolge hält; sie geht beim Übernehmen mit. */
  noteAt?(moves: readonly string[]): MoveNote | null;
  /** Gespeicherte Notizen im Repertoire der Seite. */
  noted(moves: readonly string[], notes: readonly OwnLineNoteAt[]): void;
}

const startsWith = (moves: readonly string[], path: readonly string[]) => path.length <= moves.length && path.every((m, i) => m === moves[i]);

/**
 * „Bis … übernehmen“ und Kommentare für die Leseansicht und das zweite Brett. Ein Kommentar an einem Zug, den Kurs oder Ergänzung schon haben,
 * wird gleich gespeichert; an einem ausprobierten wartet er hier und geht mit dem Übernehmen mit.
 */
export function injectMoveTaker(page: MoveTakerPage): MoveTaker {
  // Die Dienste erst beim Klick holen.
  const injector = injectOptional(Injector);
  const done = signal<TakeMovesResult | null>(null), drafts = signal<ReadonlyMap<string, MoveNote>>(new Map());
  let busy = false;
  const path = (line = false) => { const p = page.home() ? page.path(line) : null; return p?.length ? p : null; };
  const takenTo = (p: readonly string[] | null) => { const d = done(); return d && p && startsWith(d.moves, p) ? d : null; };
  const forget = (moves: readonly string[]) => drafts.update(all => new Map([...all].filter(([k]) => !startsWith(moves, k.split(' ')))));

  return {
    can: () => !!path(),
    // Was vor dem letzten übernommenen Zug steht, ist mit übernommen.
    taken: () => takenTo(path())?.name ?? null,
    draft: () => { const n = drafts().get(notePath(path() ?? [])); return n ? noteText(n) : null; },
    take: () => {
      const home = page.home(), moves = path();
      if (!home || !moves) return;
      const notes = moves.flatMap((_, i) => { const to = moves.slice(0, i + 1), n = drafts().get(notePath(to)) ?? page.noteAt?.(to); return n ? [{ ply: i + 1, ...n }] : []; });
      injector!.get(TakeMovesService).open({ moves, color: home.color, home: home.repertoireId, content: home.content, ...(notes.length && { notes }) }).subscribe(result => {
        if (!result) return;
        done.set(result);
        forget(moves);
        page.taken(result);
        if (notes.length && result.repertoireId === home.repertoireId) page.noted(moves, notes);
      });
    },
    canNote: line => !page.shared() && !!path(line),
    note: line => {
      const home = page.home(), moves = path(line);
      if (!home || !moves || busy || page.shared()) return;
      busy = true;
      const api = injector!.get(RepertoireService), dialog = injector!.get(MatDialog), snackbar = injector!.get(SnackbarService), translate = injector!.get(TranslateService);
      // Züge der Linie selbst und vor der Abzweigung stehen im Repertoire der Seite, auch wenn die übernommene Zugfolge über sie führt.
      const onLine = line || startsWith(page.path(true) ?? [], moves);
      const id = (onLine ? null : takenTo(moves)?.repertoireId) ?? home.repertoireId, key = notePath(moves), body = { moves, color: home.color, supplement: true };
      api.ownLineNote(id, moves, home.color, true).pipe(
        map(note => ({ note: note as MoveNote, known: true })),
        catchError(err => !line && (err as { error?: { code?: string } }).error?.code === 'not_own_line' ? of({ note: drafts().get(key) ?? {}, known: false }) : throwError(() => err)),
        switchMap(({ note: before, known }) => openMoveNoteDialog(dialog, { san: moves.at(-1)!, note: before }).pipe(switchMap(note => {
          if (!note || noteText(note) === noteText(before)) return of(null);
          return known ? api.setOwnLineNote(id, { ...body, note }).pipe(map(() => ({ note, known }))) : of({ note, known });
        }))), takeUntilDestroyed(injector!.get(DestroyRef)),
      ).subscribe({
        next: saved => {
          if (!saved) return;
          const { note, known } = saved;
          if (!known) { drafts.update(all => { const next = new Map(all); if (isEmptyNote(note)) next.delete(key); else next.set(key, note); return next; }); return; }
          snackbar.quick(translate.instant('repertoire.mergedTree.note.saved'));
          if (id === home.repertoireId) page.noted(moves, [{ ply: moves.length, ...note }]);
        },
        error: err => { busy = false; snackbar.warn(apiErrorText(err, translate, 'repertoire.mergedTree.note.failed')); },
        complete: () => busy = false,
      });
    },
  };
}
