import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { PositionCommentsResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { COMMENTS_DELAY_MS, PositionNotesService } from './position-notes.service';

const SCOPE: RepertoireScope = { color: 'w', include: [], exclude: [] };
const result = (over: Partial<PositionCommentsResult> = {}): PositionCommentsResult =>
  ({ comments: [], truncated: false, pendingRepertoires: 0, ...over });

describe('PositionNotesService', () => {
  let answers: Subject<PositionCommentsResult>[], ask: jasmine.Spy, notes: PositionNotesService;
  const answer = (r = result(), i = answers.length - 1) => { answers[i].next(r); answers[i].complete(); };

  beforeEach(() => {
    answers = [];
    ask = jasmine.createSpy('positionComments').and.callFake(() => { const s = new Subject<PositionCommentsResult>(); answers.push(s); return s; });
    TestBed.configureTestingModule({ providers: [PositionNotesService, { provide: RepertoireService, useValue: { positionComments: ask } }] });
    notes = TestBed.inject(PositionNotesService);
  });

  it('fragt erst, wenn die Stellung steht; schon Gelesenes kommt sofort', fakeAsync(() => {
    let seen = 0;
    const left = notes.getSoon('A', SCOPE).subscribe();
    tick(COMMENTS_DELAY_MS - 1);
    left.unsubscribe();
    notes.getSoon('B', SCOPE).subscribe(() => seen++);
    tick(COMMENTS_DELAY_MS);
    expect(ask).toHaveBeenCalledOnceWith('B', SCOPE);
    answer();
    notes.getSoon('B', SCOPE).subscribe(() => seen++);
    expect(seen).toBe(2);
    expect(ask).toHaveBeenCalledTimes(1);
  }));

  it('dieselbe Stellung wird einmal gelesen, auch gleichzeitig', () => {
    let seen = 0;
    for (let i = 0; i < 2; i++) notes.get('A', SCOPE).subscribe(() => seen++);
    answer();
    notes.get('A', SCOPE).subscribe(() => seen++);
    expect(seen).toBe(3);
    expect(ask).toHaveBeenCalledTimes(1);
  });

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

  it('nach einem Fehler wird neu gefragt', () => {
    notes.get('A', SCOPE).subscribe({ error: () => undefined });
    answers[0].error(new Error('weg'));
    notes.get('A', SCOPE).subscribe();
    expect(ask).toHaveBeenCalledTimes(2);
    answer();
  });
});
