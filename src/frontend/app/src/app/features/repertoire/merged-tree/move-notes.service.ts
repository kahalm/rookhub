import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, filter, finalize, switchMap } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { MoveNote, OwnLineNoteAt, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { draftKey } from './draft.util';
import { openMoveNoteDialog } from './move-note-dialog.component';

/** Zeichen einer Notiz hinter dem Zug: „!? ±“, ohne Zugzeichen „ ±“. */
export function noteSigns(n: MoveNote | null): string { return (n?.sign ?? '') + (n?.evaluation ? ' ' + n.evaluation : ''); }

function isEmpty(n: MoveNote): boolean { return !n.sign && !n.evaluation && !n.comment; }

/**
 * Zeichen und Kommentar an eigenen Zügen. Am Entwurf bleiben sie auf dieser Seite, bis die Linie gespeichert wird; an einem
 * gespeicherten Zug gehen sie gleich an den Server.
 */
@Injectable()
export class MoveNotesService {
  private readonly api = inject(RepertoireService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  private readonly destroyRef = inject(DestroyRef);

  readonly busy = signal(false);
  /** Je Zugpfad (`draftKey`). */
  private readonly drafts = signal<ReadonlyMap<string, MoveNote>>(new Map());

  /** Notizen an gespeicherten eigenen Zügen, je Zugpfad; gefüllt von {@link loadSaved}. */
  private readonly saved = signal<ReadonlyMap<string, MoveNote>>(new Map());
  /** Schon gefragt. Nach {@link clearSaved} ein neues Objekt: späte Antworten von davor zählen nicht mehr. */
  private asked = new Set<string>();

  savedNote(color: TrainColor, path: readonly string[]): MoveNote | null { return this.saved().get(draftKey(color, path)) ?? null; }

  /** Was an den Zügen von `path` im Schreibziel steht. Ohne Antwort bleibt der Zug ohne Zeichen. */
  loadSaved(targetId: number, color: TrainColor, path: readonly string[]): void {
    const key = draftKey(color, path), asked = this.asked;
    if (asked.has(key)) return;
    asked.add(key);
    this.api.ownLineNote(targetId, path, color).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: note => {
        if (asked !== this.asked) return;
        this.saved.update(all => {
          const next = new Map(all).set(key, note);
          for (const n of note.path ?? []) next.set(draftKey(color, path.slice(0, n.ply)), n);
          return next;
        });
      },
      error: () => asked.delete(key),
    });
  }

  /** Die eigenen Linien haben sich geändert. */
  clearSaved(): void {
    this.asked = new Set();
    this.saved.set(new Map());
  }

  draftNote(color: TrainColor, path: readonly string[]): MoveNote | null { return this.drafts().get(draftKey(color, path)) ?? null; }

  editDraft(color: TrainColor, path: readonly string[]): void {
    const key = draftKey(color, path);
    openMoveNoteDialog(this.dialog, { san: path.at(-1)!, note: this.drafts().get(key) ?? {} }).subscribe(note => {
      if (note) this.drafts.update(all => { const next = new Map(all); if (isEmpty(note)) next.delete(key); else next.set(key, note); return next; });
    });
  }

  /** Alle Notizen auf dem Weg, so wie `POST …/own-lines` sie erwartet; `undefined` = keine. */
  forSave(color: TrainColor, moves: readonly string[]): OwnLineNoteAt[] | undefined {
    const notes = moves.flatMap((_, i) => { const n = this.draftNote(color, moves.slice(0, i + 1)); return n ? [{ ply: i + 1, ...n }] : []; });
    return notes.length ? notes : undefined;
  }

  /** Gespeichert oder verworfen: diese Zugpfade, mit `below` auch alles dahinter. */
  forget(keys: readonly string[], below = false): void {
    const gone = (k: string) => keys.some(x => k === x || (below && k.startsWith(x + ',')));
    if ([...this.drafts().keys()].some(gone)) this.drafts.update(all => new Map([...all].filter(([k]) => !gone(k))));
  }

  /** `supplement`: auch ein Zug des Kurses, die Notiz liegt in den Ergänzungen dieses Repertoires. `stillThere`: steht die Seite noch dort, wo geklickt wurde? `changed`: der Baum muss neu geladen werden. */
  editSaved(targetId: number, color: TrainColor, moves: readonly string[], stillThere: () => boolean, changed: () => void, supplement = false): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.ownLineNote(targetId, moves, color, ...(supplement ? [true] : [])).pipe(
      filter(stillThere),
      switchMap(before => openMoveNoteDialog(this.dialog, { san: moves.at(-1)!, note: before }).pipe(
        switchMap(note => {
          const same = note && ['sign', 'evaluation', 'comment'].every(k => (note[k as keyof MoveNote] || null) === (before[k as keyof MoveNote] || null));
          return note && !same ? this.api.setOwnLineNote(targetId, { moves, color, note, ...(supplement && { supplement }) }) : EMPTY;
        }))),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => { this.snackbar.quick(this.translate.instant('repertoire.mergedTree.note.saved')); changed(); },
      error: err => {
        this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.note.failed'));
        if ((err as { status?: number } | null)?.status === 409) changed();
      },
    });
  }
}
