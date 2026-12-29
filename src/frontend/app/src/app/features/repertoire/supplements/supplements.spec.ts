import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { withoutOwnLineTag } from '../../../shared/own-line-tag';
import { repertoireDownloadPgn } from '../../../shared/pgn-export.util';
import { parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { NO_DECISIONS, positionKey } from '../decisions/repertoire-decisions';
import { subsetPgn } from '../repertoire-subset.util';
import { SupplementsDialogComponent } from './supplements-dialog.component';
import { lostChoices, supplementLines } from './supplements';

const game = (moves: string, own = false) => `[Event "T"]\n${own ? '[RookHubOwn "1"]\n' : ''}[White "L"]\n[Black "K"]\n\n${moves} *\n`;
const content = (choices: Record<string, string>, ...games: string[]) => ({ lines: parsePgnText(games.join('\n')), colorOf: () => 'w' as const, decisions: { ...NO_DECISIONS, choices } });

describe('Ergänzungen', () => {
  it('nennt eigene Linien und ob der Kurs sie inzwischen selbst hat', () => {
    const c = content({}, game('1. e4 e5 2. Nf3 Nc6'), game('1. e4 e5 2. Nf3', true), game('1. d4', true));
    expect(supplementLines(c).map(l => [l.moves.join(' '), l.inCourse])).toEqual([['e4 e5 Nf3', true], ['d4', false]]);
  });

  it('meldet gewählte Züge, die weggefallen sind', () => {
    const lines = [game('1. e4 e5 2. Nf3'), game('1. e4 e5 2. Nc3')], key = positionKey(content({}, ...lines).lines[0].fens[2], 'w');
    expect(lostChoices(content({ [key]: 'g1f3' }, ...lines))).toEqual([]);
    expect(lostChoices(content({ [key]: 'f1c4' }, ...lines))).toEqual([{ move: '2.Bc4', open: true }]);
    expect(lostChoices(content({ [key]: 'g1f3 f1c4' }, ...lines))).toEqual([{ move: '2.Bc4', open: false }]);
    expect(lostChoices(content({ [key]: '', unbekannt: 'a2a3' }, ...lines))).toEqual([]);
  });

  it('das Kennzeichen verlässt die Anzeige nicht', () => {
    const own = game('1. d4', true);
    expect(own).toContain('RookHubOwn');
    for (const text of [withoutOwnLineTag(own), repertoireDownloadPgn(own), subsetPgn([own], [0]).pgn]) {
      expect(text).not.toContain('RookHubOwn');
      expect(text).toContain('[White "L"]');
    }
  });

  it('entfernt die ganze Linie und holt sie zurück; ganz gesperrt nur ansehen', async () => {
    const undone = new Subject<void>(), undo = { pgn: 'x', updatedAt: 'y', supplement: true }, changed = jasmine.createSpy('changed');
    const api = jasmine.createSpyObj('RepertoireService', { removeOwnLine: of({ removedLines: 1, undo }), restoreOwnLines: of({}), setOwnLineNote: of({}) });
    const data = { repertoireId: 7, name: 'R', lines: signal(supplementLines(content({}, game('1. d4', true)))), notes: signal([{ moves: ['e4', 'e5'], color: 'w' as const, note: { sign: '!', comment: 'Klassisch' } }]), lost: signal([]), locked: false, changed };
    const build = async () => {
      await TestBed.configureTestingModule({ imports: [SupplementsDialogComponent], providers: [
        provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }), { provide: MAT_DIALOG_DATA, useValue: data }, { provide: RepertoireService, useValue: api },
        { provide: SnackbarService, useValue: { info: () => ({ onAction: () => undone }), quick: () => undefined, warn: () => undefined } },
      ] }).compileComponents();
      const f = TestBed.createComponent(SupplementsDialogComponent);
      f.detectChanges();
      return f.nativeElement as HTMLElement;
    };
    const el = await build();
    el.querySelector<HTMLButtonElement>('.remove')!.click();
    expect(api.removeOwnLine).toHaveBeenCalledOnceWith(7, { moves: ['d4'], color: 'w', supplement: true }, { whole: true });
    undone.next();
    expect(api.restoreOwnLines).toHaveBeenCalledOnceWith(7, undo);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.note .own-text')?.textContent).toContain('! Klassisch');
    el.querySelector<HTMLButtonElement>('.note .remove')!.click();
    expect(api.setOwnLineNote).toHaveBeenCalledWith(7, { moves: ['e4', 'e5'], color: 'w', note: {}, supplement: true });
    TestBed.resetTestingModule();
    data.locked = true;
    expect((await build()).querySelector('.remove')).toBeNull();
  });
});
