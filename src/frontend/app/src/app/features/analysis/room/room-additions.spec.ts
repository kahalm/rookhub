import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { AnalysisHistoryService } from '../analysis-history.service';
import { LineStudyService } from '../line-study.service';
import { AnalysisRoomState, nodeAtUciPath } from './analysis-room-state';
import { RoomComment } from './analysis-room.models';
import { pickedTree, roomAdditions, roomReturnUrl } from './room-additions';
import { RoomEndService } from './room-end.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ME = 'meMeMeMe01', BEN = 'benBenBen002';
const note = (id: string, path: string[], text: string, by: string, name: string, seed = false): RoomComment => ({ id, path, text, by, name, at: '2026-12-31T10:00:00Z', seed });

/** 1.e4 e5 (dazu vorher 1…c5); im Raum neu: 2.Sf3 Sc6 (Ben, mit Kommentar und Untervariante 2…d6) und ein Kommentar zu 1.e4. */
function room(sourceLine: string[] | null = null): AnalysisRoomState {
  const s = new AnalysisRoomState(ME);
  s.load({
    token: 'T', startFen: START, version: 1, mode: 'free', leader: ME, pos: [], lastMoveBy: null, canEdit: true, isOwner: true, sourceLine, title: 'Raum',
    tree: { n: [{ p: -1, u: 'e2e4', g: '!' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'g1f3', b: BEN, g: '!?' }, { p: 2, u: 'b8c6', b: BEN }, { p: 2, u: 'd7d6', b: ME }, { p: 0, u: 'c7c5' }] },
    notes: { colors: {}, shapes: [], comments: [note('1', ['e2e4'], 'Von vorher', ME, 'Anna', true), note('2', ['e2e4'], 'Stark', BEN, 'Ben'), note('3', ['e2e4', 'e7e5', 'g1f3'], 'Entwickelt', ME, 'Anna')] },
  });
  return s;
}

describe('Raum beenden: was neu ist und was übernommen wird', () => {
  it('eine Variante je neuem Abzweig, neue Kommentare nur an Zügen von vorher, eigene örtliche Züge nie', () => {
    const s = room();
    s.playLocal(nodeAtUciPath(s.root, ['e2e4'])!, 'd7d5');
    expect(roomAdditions(s).map(a => [a.label, a.by, a.text])).toEqual([['1.e4', 'Ben', 'Stark'], ['2.Nf3 Nc6', 'Ben', 'Entwickelt']]);
  });

  it('zurück zur Partie: nur ihre Züge und das Ausgewählte, samt Zeichnungen; eigene Kommentare ohne Namen', () => {
    const s = room(['e2e4', 'e7e5']), all = roomAdditions(s), knight = nodeAtUciPath(s.root, ['e2e4', 'e7e5', 'g1f3'])!;
    const tree = pickedTree(s, all, s.sourceLine, new Map([[knight, [{ o: 'f3', d: 'e5', color: 'G' }]]]));
    expect(tree.n!.map(n => [n.u, n.g ?? null, n.c ?? null])).toEqual([
      ['e2e4', null, 'Ben: Stark'], ['e7e5', null, null], ['g1f3', '!?', '[%cal Gf3e5] Entwickelt'], ['b8c6', null, null], ['d7d6', null, null]]);
    expect(pickedTree(s, [all[0]], s.sourceLine, new Map()).n!.map(n => n.u)).toEqual(['e2e4', 'e7e5']);
  });

  it('als neue Analyse: alles von vorher kommt mit', () => {
    const s = room();
    expect(pickedTree(s, [roomAdditions(s)[0]], null, new Map()).n!.map(n => [n.u, n.c ?? null])).toEqual(
      [['e2e4', 'Von vorher | Ben: Stark'], ['e7e5', null], ['c7c5', null]]);
  });

  function service(picked: unknown) {
    const merge = jasmine.createSpy('merge').and.returnValue(of(null)), save = jasmine.createSpy('save').and.returnValue(of({ id: 1 }));
    const snackbar = { success: jasmine.createSpy('success'), warn: jasmine.createSpy('warn') };
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' }),
      { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(picked) }) } }, { provide: LineStudyService, useValue: { merge } },
      { provide: AnalysisHistoryService, useValue: { save } }, { provide: SnackbarService, useValue: snackbar }] });
    return { end: TestBed.inject(RoomEndService), merge, save, snackbar };
  }
  const result = (e: RoomEndService, s: AnalysisRoomState) => { let r: boolean | undefined; e.end(s, new Map()).subscribe(x => r = x); return r; };

  it('Ziel: die Analyse der Partie, sonst der Verlauf; nichts gewählt = nur beenden, abgebrochen = weiter im Raum', () => {
    const s = room(['e2e4', 'e7e5']), one = service(roomAdditions(s));
    expect(result(one.end, s)).toBeTrue();
    expect(one.merge.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ startFen: START, title: 'Raum', current: -1 }));
    expect(one.save).not.toHaveBeenCalled();
    s.sourceLine = null;
    expect(result(one.end, s)).toBeTrue();
    expect(one.save).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    const none = service([]);
    expect(result(none.end, s)).toBeTrue();
    expect(none.save).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect(result(service(undefined).end, s)).toBeFalse();
  });

  it('scheitert das Übernehmen, geht es im Raum weiter', () => {
    const s = room(['e2e4']), x = service(roomAdditions(s));
    x.merge.and.returnValue(throwError(() => ({ status: 500 })));
    expect(result(x.end, s)).toBeFalse();
    expect(x.snackbar.warn).toHaveBeenCalled();
  });

  it('zurück zur Partie an der zuletzt gezeigten Partiestellung; andere Seiten wie gehabt', () => {
    const s = room(['e2e4', 'e7e5']);
    const at = (path: string[]) => (s as unknown as { model: { goToNode(n: unknown): void } }).model.goToNode(nodeAtUciPath(s.root, path));
    at(['e2e4', 'e7e5', 'g1f3']);
    expect(roomReturnUrl('/games/7?blind=1', s)).toBe('/games/7?blind=1&ply=2');
    expect(roomReturnUrl('/analysis', s)).toBe('/analysis');
    at([]);
    expect(roomReturnUrl('/g/abc?ply=9', s)).toBe('/g/abc');
    s.sourceLine = null;
    at(['e2e4', 'c7c5']);
    expect(roomReturnUrl('/cg/abc', s)).toBe('/cg/abc?ply=1');
    for (const url of ['/club-games/12', '/s/tok/club-games/12']) expect(roomReturnUrl(url, s)).toBe(url + '?ply=1');
  });
});
