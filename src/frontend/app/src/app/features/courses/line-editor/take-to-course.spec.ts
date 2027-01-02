import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { createRoot, playSan } from '../../analysis/analysis-tree';
import { CourseApi } from '../course-api';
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
      { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of({ bookId: 9, chapter: 'Kapitel 2' }) }) } }] });
    const draft = draftFromPgn('1. e4 *')!;
    await TestBed.inject(TakeToCourseService).open(draft);
    expect(navigate).toHaveBeenCalledWith(['/courses', 9, 'lines', 'new'], { queryParams: { chapter: 'Kapitel 2' } });
    expect(TestBed.inject(LineDraftService).take()).toBe(draft);
    expect(TestBed.inject(LineDraftService).take()).toBeNull();
  });

  describe('Zieldialog', () => {
    afterEach(() => localStorage.removeItem(LAST_TARGET_KEY));
    const editable = (bookId: number, name: string, chapters: string[] = []) => ({ bookId, name, chapters });
    const listed = (bookId: number, displayName: string, more = {}) => ({ bookId, displayName, puzzleCount: 2, ...more });
    function open(own: ReturnType<typeof editable>[], all: ReturnType<typeof listed>[] = own.map(c => listed(c.bookId, c.name)),
      createCourse = jasmine.createSpy('create').and.returnValue(of({ bookId: 44 }))) {
      const close = jasmine.createSpy('close'), copyCourse = jasmine.createSpy('copy').and.returnValue(of({ bookId: 55 }));
      TestBed.configureTestingModule({ imports: [TakeToCourseDialogComponent], providers: [provideTranslateService(), provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close } }, { provide: CourseApi, useValue: { getCourses: () => of(all) } },
        { provide: CourseAuthoringApi, useValue: { getEditable: () => of(own), createCourse, copyCourse } }] });
      const f = TestBed.createComponent(TakeToCourseDialogComponent), el = f.nativeElement as HTMLElement;
      f.detectChanges();
      const type = (text: string) => { const i = el.querySelector('input')!; i.value = text; i.dispatchEvent(new Event('input')); f.detectChanges(); };
      const names = () => [...el.querySelectorAll('.target:not(.new) .name')].map(n => n.textContent);
      return { f, c: f.componentInstance, el, close, createCourse, copyCourse, type, names, go: () => el.querySelector<HTMLButtonElement>('.go')! };
    }

    it('merkt sich den letzten Kurs', () => {
      localStorage.setItem(LAST_TARGET_KEY, '2');
      const { c, close, go } = open([editable(1, 'A'), editable(2, 'B')]);
      expect(c.target()).toBe(2);
      go().click();
      expect(close).toHaveBeenCalledWith({ bookId: 2, chapter: null });
    });

    it('Kapitel gehört zum gewählten Kurs: vorhandenes oder neues, leer = ohne; nicht bei Kopie und neuem Kurs', () => {
      const { c, el, f, close, go } = open([editable(1, 'A', ['Gabel', 'Spieß']), editable(2, 'B')], [listed(1, 'A'), listed(2, 'B'), listed(7, 'Import')]);
      const field = () => el.querySelector<HTMLInputElement>('app-chapter-field input'), hint = () => el.querySelector('app-chapter-field mat-hint')!.textContent!.trim();
      const type = (text: string) => { field()!.value = text; field()!.dispatchEvent(new Event('input')); f.detectChanges(); };
      expect(hint()).toBe('courses.move.hintNone');
      type('gabel'); expect(hint()).toBe('courses.move.hintKnown');
      type('Neu'); expect(hint()).toBe('courses.move.hintNew');
      c.target.set(7); f.detectChanges();
      expect(field()).toBeNull();
      c.target.set(1); f.detectChanges();
      expect(c.chapter()).toBe('');
      type(' Spieß '); go().click();
      expect(close).toHaveBeenCalledWith({ bookId: 1, chapter: 'Spieß' });
    });

    it('Tippen filtert die Kurse; ein Klick wählt einen zum Anhängen', () => {
      const { type, names, el, close, createCourse, go, f } = open([editable(1, 'Endspiele'), editable(2, 'Taktik für Einsteiger'), editable(3, 'Taktik für Könner')]);
      type('taktik kön');
      expect(names()).toEqual(['Taktik für Könner']);
      type('taktik');
      expect(names().length).toBe(2);
      el.querySelector<HTMLElement>('.target')!.click(); f.detectChanges(); go().click();
      expect(close).toHaveBeenCalledWith({ bookId: 2, chapter: null });
      expect(createCourse).not.toHaveBeenCalled();
    });

    it('ein getippter vorhandener Name meint diesen Kurs und legt keinen zweiten an', () => {
      const { type, close, createCourse, c, go } = open([editable(1, 'Taktik'), editable(2, 'Saff')]);
      type('saff');
      expect([c.newName(), c.target()]).toEqual(['', 2]);
      go().click();
      expect(close).toHaveBeenCalledWith({ bookId: 2, chapter: null });
      expect(createCourse).not.toHaveBeenCalled();
    });

    it('importierte Kurse stehen mit in der Liste und werden erst kopiert, Kalkulationsbücher fehlen', () => {
      const { type, names, el, close, copyCourse, go } = open([editable(1, 'Eigener')], [listed(1, 'Eigener'), listed(7, 'Saff'), listed(8, 'Rechnen', { isCalculation: true })]);
      expect(names()).toEqual(['Eigener', 'Saff']);
      type('saff');
      expect(el.querySelector('.target small')!.textContent).toContain('courses.take.viaCopy');
      expect(go().textContent).toContain('courses.take.buttonCopy');
      go().click();
      expect(copyCourse).toHaveBeenCalledOnceWith(7, 'courses.copy.defaultName', true);
      expect(close).toHaveBeenCalledOnceWith({ bookId: 55, chapter: null });
    });

    it('neuer Kurs: mit dem getippten Namen, auch wenn es ähnliche gibt; Pfeiltasten wechseln die Wahl', () => {
      const { type, el, close, createCourse, c, f, go } = open([editable(1, 'Taktik A')]);
      type('Taktik');
      expect(c.target()).toBe(1);
      el.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })); f.detectChanges();
      expect(el.querySelector('.new')!.getAttribute('aria-checked')).toBe('true');
      go().click();
      expect(createCourse).toHaveBeenCalledOnceWith('Taktik');
      expect(close).toHaveBeenCalledOnceWith({ bookId: 44, chapter: null });
    });

    it('ohne Kurs: Name nötig, dann anlegen; ein Fehler bleibt im Dialog stehen', () => {
      const create = jasmine.createSpy().and.returnValues(throwError(() => ({ status: 500 })), of({ bookId: 44 }));
      const { f, el, close, type, go } = open([], [], create);
      expect(el.querySelector('.target')).toBeNull();
      expect(go().disabled).toBeTrue();
      type(' Neu ');
      go().click(); f.detectChanges();
      expect(create).toHaveBeenCalledWith('Neu');
      expect(el.querySelector('.failed')).not.toBeNull();
      go().click();
      expect(close).toHaveBeenCalledOnceWith({ bookId: 44, chapter: null });
    });
  });
});
