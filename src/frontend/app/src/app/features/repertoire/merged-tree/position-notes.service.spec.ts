import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { PositionCommentsResult, PositionMark, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { MARKS_DELAY_MS, PositionNotesService } from './position-notes.service';

const SCOPE: RepertoireScope = { color: 'w', include: [], exclude: [] };
const MARK: PositionMark = { san: 'Qc2', sign: '!', repertoires: ['A'] };
const result = (over: Partial<PositionCommentsResult> = {}): PositionCommentsResult =>
  ({ comments: [], marks: [MARK], truncated: false, pendingRepertoires: 0, ...over });

describe('PositionNotesService', () => {
  let answers: Subject<PositionCommentsResult>[], ask: jasmine.Spy, notes: PositionNotesService;
  const answer = (r = result(), i = answers.length - 1) => { answers[i].next(r); answers[i].complete(); };

  beforeEach(() => {
    answers = [];
    ask = jasmine.createSpy('positionComments').and.callFake(() => { const s = new Subject<PositionCommentsResult>(); answers.push(s); return s; });
    TestBed.configureTestingModule({ providers: [PositionNotesService, { provide: RepertoireService, useValue: { positionComments: ask } }] });
    notes = TestBed.inject(PositionNotesService);
  });

  it('fragt nach Zeichen erst, wenn die Stellung steht', fakeAsync(() => {
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS - 1);
    notes.showMarks('B', SCOPE);
    tick(MARKS_DELAY_MS);
    expect(ask).toHaveBeenCalledOnceWith('B', SCOPE);
    answer();
    expect(notes.marks()).toEqual([MARK]);
  }));

  it('nennt schon gelesene Zeichen, ohne zu fragen', fakeAsync(() => {
    expect(notes.known('A', SCOPE)).toEqual([]);
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS);
    answer();
    notes.showMarks('B', null);
    expect(notes.known('A', SCOPE)).toEqual([MARK]);
    notes.clear();
    expect(notes.known('A', SCOPE)).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
  }));

  it('dieselbe Stellung wird einmal gelesen, auch gleichzeitig', fakeAsync(() => {
    let seen = 0;
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS);
    notes.get('A', SCOPE).subscribe(() => seen++);
    answer();
    notes.get('A', SCOPE).subscribe(() => seen++);
    expect(seen).toBe(2);
    expect(ask).toHaveBeenCalledTimes(1);
  }));

  it('die vorige Stellung nimmt ihre Zeichen mit, zurück sind sie gleich wieder da', fakeAsync(() => {
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS);
    answer();
    notes.showMarks('B', SCOPE);
    expect(notes.marks()).toEqual([]);
    notes.showMarks('A', SCOPE);
    expect(notes.marks()).toEqual([MARK]);
    notes.showMarks('A', null);
    expect(notes.marks()).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
  }));

  it('Unvollständiges und Überholtes wird nicht gemerkt', () => {
    notes.get('A', SCOPE).subscribe();
    answer(result({ pendingRepertoires: 1 }));
    notes.get('A', SCOPE).subscribe();
    expect(ask).toHaveBeenCalledTimes(2);
    notes.clear();
    answer();
    const last = notes.get('A', SCOPE).subscribe();
    expect(ask).toHaveBeenCalledTimes(3);
    last.unsubscribe();   // sonst läuft ihr Zeitlimit in einem anderen Test ab
  });

  it('ein Fehler lässt die Züge ohne Zeichen, danach wird neu gefragt', fakeAsync(() => {
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS);
    answers[0].error(new Error('weg'));
    expect(notes.marks()).toEqual([]);
    notes.showMarks('A', SCOPE);
    tick(MARKS_DELAY_MS);
    expect(ask).toHaveBeenCalledTimes(2);
    answer();
  }));
});
