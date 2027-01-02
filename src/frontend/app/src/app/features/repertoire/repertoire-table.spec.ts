import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ViewStateService } from '../../core/view-state.service';
import { DEFAULT_VIEW, RepertoireTableViewService, hasUse, parseView, sortRepertoires, typeOf } from './repertoire-table';

const rep = (id: number, extra: object = {}): any => ({ id, name: `R${id}`, ...extra });
const ids = (list: { id: number }[]) => list.map(r => r.id);

describe('Repertoire-Tabelle: Sortierung und Filter', () => {
  it('ohne Wert immer unten, Namen mit Zahlen natürlich', () => {
    const list = [rep(1, { dueCount: null }), rep(2, { dueCount: 0 }), rep(3, { dueCount: 7 })];
    expect([ids(sortRepertoires(list, 'due', true)), ids(sortRepertoires(list, 'due', false))]).toEqual([[3, 2, 1], [2, 3, 1]]);
    expect(ids(sortRepertoires([rep(10), rep(9)], 'name', false))).toEqual([9, 10]);
  });

  it('genau eine Art je Zeile, „ohne Verwendung“ = alle Schalter aus', () => {
    expect([{}, { chessableCourseId: '1' }, { isPreparation: true }, { isShared: true, chessableCourseId: '1' }].map(x => typeOf(rep(1, x)))).toEqual(['own', 'course', 'prep', 'shared']);
    expect([{}, { useForReview: false }, { useForReview: false, useForExtension: true }].map(x => hasUse(rep(1, x), 'none'))).toEqual([false, true, false]);
  });

  it('Unbekanntes im gespeicherten Stand fällt auf die Vorgabe', () => {
    expect(parseView({ sort: 'x', desc: 1, without: ['prep', 'y'], use: 'z', hidden: [3, 'a'] })).toEqual({ ...DEFAULT_VIEW, without: ['prep'], hidden: [3] });
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
  });
});

describe('RepertoireTableViewService', () => {
  const key = 'rh.repertoire.listView';
  let answer: Subject<unknown>, save: jasmine.Spy;
  function make() {
    answer = new Subject();
    save = jasmine.createSpy('save').and.callFake(() => new Subject());
    TestBed.configureTestingModule({ providers: [RepertoireTableViewService, { provide: ViewStateService, useValue: { get: () => answer, save } }] });
    const s = TestBed.inject(RepertoireTableViewService);
    s.load();
    return s;
  }
  beforeEach(() => localStorage.removeItem(key));
  afterEach(() => localStorage.removeItem(key));

  it('der Stand des Kontos gilt und bleibt am Gerät', () => {
    const s = make();
    answer.next({ ...DEFAULT_VIEW, hidden: [7] });
    expect([s.view().hidden, JSON.parse(localStorage.getItem(key)!).hidden, save.calls.count()]).toEqual([[7], [7], 0]);
  });

  it('vor der Antwort geändert: die jüngere Wahl bleibt und wird gespeichert', () => {
    const s = make();
    s.set({ without: ['prep'] });
    expect(save).not.toHaveBeenCalled();
    answer.next(DEFAULT_VIEW);
    expect([s.view().without, save.calls.count()]).toEqual([['prep'], 1]);
  });

  it('Stand nicht lesbar: gilt am Gerät, überschreibt am Server nichts', () => {
    const s = make();
    answer.next(undefined);
    s.set({ hidden: [1] });
    expect([s.view().hidden, save.calls.count()]).toEqual([[1], 0]);
  });
});
