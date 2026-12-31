import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { createRoot, playSan } from '../../analysis/analysis-tree';
import { CourseAuthoringApi } from '../course-authoring-api';
import { START_FEN } from './line-draft';
import { LineDraftService } from './line-draft.service';
import { LAST_TARGET_KEY, TakeToCourseDialogComponent } from './take-to-course-dialog.component';
import { TakeToCourseService } from './take-to-course.service';
import { draftFromNode, draftFromPgn } from './take-to-course.util';

describe('In einen Kurs übernehmen', () => {
  it('Analysebrett: die Linie durch die gezeigte Stellung samt Kommentar, Aufgabe ab dort', () => {
    const root = createRoot(START_FEN);
    const e4 = playSan(root, 'e4')!, e5 = playSan(e4, 'e5')!;
    playSan(e4, 'c5');
    e5.comment = 'Klassisch [%cal Gd2d4]';
    playSan(e5, 'Nf3');
    const d = draftFromNode(e5)!;
    expect(d.moves).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(d.startPly).toBe(1);
    expect(d.comments).toEqual({ 1: 'Klassisch' });
    expect(d.shapes).toEqual({ 1: [{ o: 'd2', d: 'd4', b: 'green' }] });
    expect(draftFromNode(root)!.startPly).toBe(-1);
    expect(draftFromNode(createRoot(START_FEN))).toBeNull();
  });

  it('Partie: Hauptlinie ohne Varianten, am Ende stehend ab dem ersten Zug', () => {
    const pgn = '[White "A"]\n[Black "B"]\n\n{Vorwort} 1. e4 {[%clk 0:10:00] gut} e5 (1... c5) 2. Nf3 {[%csl Re5]} *';
    const d = draftFromPgn(pgn, 2, 'A – B')!;
    expect([d.title, d.startPly, d.moves.join(' ')]).toEqual(['A – B', 1, 'e2e4 e7e5 g1f3']);
    expect(d.comments).toEqual({ [-1]: 'Vorwort', 0: 'gut' });
    expect(d.shapes).toEqual({ 2: [{ o: 'e5', d: null, b: 'red' }] });
    expect(draftFromPgn(pgn, 3)!.startPly).toBe(-1);
    expect(draftFromPgn('', 0)).toBeNull();
  });

  it('gewählter Kurs → Editor mit dem Entwurf, der genau einmal abgeholt wird', async () => {
    const navigate = jasmine.createSpy().and.resolveTo(true);
    TestBed.configureTestingModule({ providers: [provideTranslateService(), { provide: Router, useValue: { navigate } },
      { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(9) }) } }] });
    const draft = draftFromPgn('1. e4 *')!;
    await TestBed.inject(TakeToCourseService).open(draft);
    expect(navigate).toHaveBeenCalledWith(['/courses', 9, 'lines', 'new']);
    expect(TestBed.inject(LineDraftService).take()).toBe(draft);
    expect(TestBed.inject(LineDraftService).take()).toBeNull();
  });

  describe('Zieldialog', () => {
    afterEach(() => localStorage.removeItem(LAST_TARGET_KEY));
    function open(list: { bookId: number; name: string; chapters: string[] }[], createCourse = jasmine.createSpy().and.returnValue(of({ bookId: 44 }))) {
      const close = jasmine.createSpy();
      TestBed.configureTestingModule({ imports: [TakeToCourseDialogComponent], providers: [provideTranslateService(), provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close } }, { provide: CourseAuthoringApi, useValue: { getEditable: () => of(list), createCourse } }] });
      const f = TestBed.createComponent(TakeToCourseDialogComponent);
      f.detectChanges();
      return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, close, createCourse };
    }

    it('merkt sich den letzten Kurs', () => {
      localStorage.setItem(LAST_TARGET_KEY, '2');
      const { c, close } = open([{ bookId: 1, name: 'A', chapters: [] }, { bookId: 2, name: 'B', chapters: [] }]);
      expect(c.target()).toBe(2);
      c.submit();
      expect(close).toHaveBeenCalledWith(2);
    });

    it('ohne eigenen Kurs: Name nötig, dann anlegen; ein Fehler bleibt im Dialog stehen', () => {
      const create = jasmine.createSpy().and.returnValues(throwError(() => ({ status: 500 })), of({ bookId: 44 }));
      const { f, c, el, close } = open([], create);
      expect(el.querySelector('.target')).toBeNull();
      expect((el.querySelector('.go') as HTMLButtonElement).disabled).toBeTrue();
      c.name.set(' Neu ');
      c.submit();
      f.detectChanges();
      expect(create).toHaveBeenCalledWith('Neu');
      expect(el.querySelector('.failed')).not.toBeNull();
      c.submit();
      expect(close).toHaveBeenCalledOnceWith(44);
    });
  });
});
