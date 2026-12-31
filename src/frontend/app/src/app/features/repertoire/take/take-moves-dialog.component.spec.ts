import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import type { Repertoire } from '../../../core/models';
import { RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { NO_DECISIONS, positionKey } from '../decisions/repertoire-decisions';
import { RepertoireTrainingService } from '../repertoire-training.service';
import { TakeContentLoader } from './take-content';
import type { TakeContent } from './take-moves';
import { TakeMovesData, TakeMovesDialogComponent } from './take-moves-dialog.component';

const lines = parsePgnText('[Event "T"]\n[White "L"]\n[Black "K"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n');
const CONTENT: TakeContent = { lines, colorOf: () => 'w', decisions: NO_DECISIONS };
const KEY = positionKey(lines[0].fens[4], 'w'), MOVES = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'];
const rep = (id: number, more: Partial<Repertoire> = {}) => ({ id, name: `R${id}`, writeTarget: 'none', color: null, ...more }) as Repertoire;

describe('TakeMovesDialogComponent', () => {
  let api: jasmine.SpyObj<RepertoireService>, training: jasmine.SpyObj<RepertoireTrainingService>, snackbar: jasmine.SpyObj<SnackbarService>, ref: jasmine.SpyObj<MatDialogRef<unknown>>;

  async function open(list: Repertoire[], data: Partial<TakeMovesData> = {}) {
    api = jasmine.createSpyObj('RepertoireService', { list: of(list), saveOwnLine: of({ result: 'added', lineKey: 'x' }) });
    training = jasmine.createSpyObj('RepertoireTrainingService', { patchDecisions: of(undefined) });
    snackbar = jasmine.createSpyObj('SnackbarService', ['quick', 'warn']);
    ref = jasmine.createSpyObj('MatDialogRef', ['close']);
    await TestBed.configureTestingModule({ imports: [TakeMovesDialogComponent], providers: [
      provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
      { provide: MAT_DIALOG_DATA, useValue: { moves: MOVES, color: 'w', home: 1, content: CONTENT, ...data } satisfies TakeMovesData },
      { provide: MatDialogRef, useValue: ref }, { provide: RepertoireService, useValue: api }, { provide: RepertoireTrainingService, useValue: training },
      { provide: SnackbarService, useValue: snackbar }, { provide: TakeContentLoader, useValue: { load: () => of(CONTENT) } },
    ] }).compileComponents();
    const f = TestBed.createComponent(TakeMovesDialogComponent);
    f.autoDetectChanges();
    await f.whenStable();
    return f;
  }

  it('speichert in die Ergänzung des offenen Repertoires, vorausgewählt als Alternative', async () => {
    const f = await open([rep(2, { writeTarget: 'w' }), rep(1)]), c = f.componentInstance;
    expect([c.targetId(), c.kind(), c.leaves()?.ply, f.nativeElement.querySelectorAll('mat-radio-button').length]).toEqual([1, 'alternative', 4, 3]);
    c.save();
    expect(api.saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: MOVES, color: 'w', supplement: true });
    expect(training.patchDecisions).toHaveBeenCalledOnceWith(1, { [KEY]: 'f1c4' });
    expect(ref.close).toHaveBeenCalledOnceWith({ repertoireId: 1, name: 'R1', color: 'w', moves: MOVES, choices: { [KEY]: 'f1c4' } });
  });

  it('ins Schreibziel geht es ohne `supplement`', async () => {
    const f = await open([rep(1, { writeTarget: 'both' })]);
    f.componentInstance.kind.set('play');
    f.componentInstance.save();
    expect(api.saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: MOVES, color: 'w' });
    expect(training.patchDecisions).toHaveBeenCalledOnceWith(1, { [KEY]: 'f1b5' });
  });

  it('gesperrt mit erlaubten Ergänzungen geht, ganz gesperrt und geteilt weicht auf das Schreibziel aus', async () => {
    let c = (await open([rep(1, { ownEditsLocked: true, ownLinesAllowed: true }), rep(2, { writeTarget: 'w' })])).componentInstance;
    expect([c.targetId(), c.homeHint()]).toEqual([1, null]);
    for (const [more, key] of [[{ ownEditsLocked: true }, 'homeLocked'], [{ isShared: true }, 'homeShared']] as const) {
      TestBed.resetTestingModule();
      c = (await open([rep(1, more), rep(2, { writeTarget: 'w' }), rep(3, { color: 'b' }), rep(4, { name: 'Prep: X' })])).componentInstance;
      expect([c.targetId(), c.homeHint()?.key, c.candidates().map(r => r.id)]).toEqual([2, `repertoire.take.${key}`, [2]]);
    }
  });

  it('steht alles schon da, gibt es nichts zu speichern', async () => {
    const c = (await open([rep(1)], { moves: ['e4', 'e5', 'Nf3'] })).componentInstance;
    expect([c.canSave(), c.leaves()?.ply]).toEqual([false, 3]);
  });

  it('Entscheidung nicht gespeichert: sagt es und meldet keine; Zugfehler lässt das Fenster offen', async () => {
    let c = (await open([rep(1)])).componentInstance;
    training.patchDecisions.and.returnValue(throwError(() => new Error('x')));
    c.save();
    expect(snackbar.warn).toHaveBeenCalledTimes(1);
    expect((ref.close.calls.mostRecent().args[0] as { choices: unknown }).choices).toBeNull();
    TestBed.resetTestingModule();
    c = (await open([rep(1)])).componentInstance;
    api.saveOwnLine.and.returnValue(throwError(() => new Error('x')));
    c.save();
    expect(ref.close).not.toHaveBeenCalled();
    expect(c.saving()).toBeFalse();
  });

  it('aus der Analyse wählt man die Farbe im Fenster', async () => {
    const f = await open([rep(1, { color: 'b' }), rep(2, { color: 'w' })], { color: null, side: 'b', home: null, content: undefined }), c = f.componentInstance;
    expect([c.targetId(), !!f.nativeElement.querySelector('mat-button-toggle-group')]).toEqual([1, true]);
    c.color.set('w');
    expect(c.targetId()).toBe(2);
  });
});
