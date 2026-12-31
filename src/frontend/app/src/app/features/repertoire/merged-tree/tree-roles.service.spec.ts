import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import type { MergedTreeMove, MergedTreeResult } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { positionKey } from '../decisions/repertoire-decisions';
import { RepertoireTrainingService } from '../repertoire-training.service';
import { TreeRolesService } from './tree-roles.service';

const KEY = positionKey(START_FEN, 'w');
const move = (uci: string, ...ids: number[]) => ({ uci, san: uci, variationOnly: false, repertoires: ids.map(id => ({ id, lineCount: 1, transposition: false })) }) as unknown as MergedTreeMove;

describe('TreeRolesService', () => {
  const e4 = move('e2e4', 1, 2), d4 = move('d2d4', 1, 2), c4 = move('c2c4', 3);
  const answer = { result: { moves: [e4, d4, c4], repertoires: [] } as unknown as MergedTreeResult, color: 'w' as const, fen: START_FEN };
  let training: jasmine.SpyObj<RepertoireTrainingService>, snackbar: jasmine.SpyObj<SnackbarService>;

  function setup(choices: Record<number, string> = {}): TreeRolesService {
    const all = Object.fromEntries(Object.entries(choices).map(([id, c]) => [id, { choices: { [KEY]: c }, lines: {} }]));
    training = jasmine.createSpyObj('RepertoireTrainingService', { getAllDecisions: of(all), patchDecisions: of(undefined) });
    snackbar = jasmine.createSpyObj('SnackbarService', ['info', 'warn']);
    TestBed.configureTestingModule({ providers: [TreeRolesService, provideTranslateService({ fallbackLang: 'en' }),
      { provide: RepertoireTrainingService, useValue: training }, { provide: SnackbarService, useValue: snackbar }] });
    const s = TestBed.inject(TreeRolesService);
    s.load();
    return s;
  }

  it('Schalter nur, wo im selben Repertoire ein zweiter eigener Zug steht und man am Zug ist', () => {
    const s = setup();
    expect([s.roleOf(e4, answer), s.roleOf(c4, answer), s.roleOf(e4, { ...answer, color: 'b' })]).toEqual(['play', null, null]);
  });

  it('liest die Entscheidungen je Repertoire', () => {
    const s = setup({ 1: 'e2e4', 2: 'd2d4' });
    expect(s.roleOf(e4, answer)).toBe('mixed');
    expect(s.roleOf(d4, answer)).toBe('mixed');
  });

  it('Alternative wählt die übrigen Züge, „Spiele ich“ nimmt ihn wieder dazu', () => {
    const s = setup();
    s.set(d4, 'alternative', answer);
    expect(training.patchDecisions.calls.allArgs()).toEqual([[1, { [KEY]: 'e2e4' }], [2, { [KEY]: 'e2e4' }]]);
    expect([s.roleOf(d4, answer), s.roleOf(e4, answer)]).toEqual(['alternative', 'play']);
    s.set(d4, 'play', answer);
    expect(training.patchDecisions.calls.mostRecent().args).toEqual([2, { [KEY]: '' }]);
    expect(s.roleOf(d4, answer)).toBe('play');
  });

  it('den letzten gespielten Zug kann man nicht abwählen', () => {
    const s = setup({ 1: 'e2e4', 2: 'e2e4' });
    s.set(e4, 'alternative', answer);
    expect(training.patchDecisions).not.toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalledTimes(1);
  });

  it('ruht: Alternativen; ein Zug des Schreibziels verdrängt nur, was dort nicht selbst zur Wahl steht', () => {
    const [a, b, c] = [{ ...e4, own: true }, { ...d4, own: false }, { ...c4, own: false }];
    const target = { ...answer, result: { moves: [a, b, c], repertoires: [{ id: 1, writeTarget: 'w' }] } as unknown as MergedTreeResult };
    const s = setup();
    expect(s.resting(target).map(m => m.uci)).toEqual(['c2c4']);
    s.set(b, 'alternative', target);
    expect(s.resting(target).map(m => m.uci)).toEqual(['d2d4', 'c2c4']);
  });

  it('nach einem Fehler gilt wieder der Stand des Servers', () => {
    const s = setup();
    training.patchDecisions.and.returnValue(throwError(() => new Error('x')));
    s.set(d4, 'alternative', answer);
    expect([s.roleOf(d4, answer), s.busy(), training.getAllDecisions.calls.count()]).toEqual(['play', false, 2]);
  });
});
