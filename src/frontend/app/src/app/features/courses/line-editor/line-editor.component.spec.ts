import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { CourseApi } from '../course-api';
import { CourseAuthoringApi } from '../course-authoring-api';
import { CourseLineEdit } from '../course.types';
import { BoardDrawLayerComponent } from './board-draw-layer.component';
import { emptyDraft } from './line-draft';
import { LineDraftService } from './line-draft.service';
import { LineEditorComponent } from './line-editor.component';

const stored = (over: Partial<CourseLineEdit> = {}): CourseLineEdit => ({
  ...emptyDraft('Kapitel 1'), id: 7, round: '3', version: 'v1', solved: false, title: 'Italienisch',
  moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'], startPly: 1, comments: { 4: 'Zielt auf f7.' }, altMoves: { 4: ['f1b5'] }, ...over,
});

describe('LineEditorComponent', () => {
  let f: ComponentFixture<LineEditorComponent>;
  let api: Record<string, jasmine.Spy>;
  let ask: jasmine.Spy;
  const el = () => f.nativeElement as HTMLElement;
  const click = (sel: string) => { (el().querySelector(sel) as HTMLElement).click(); f.detectChanges(); };
  const text = (sel: string) => Array.from(el().querySelectorAll(sel)).map(e => e.textContent!.replace(/(notes|close|flag)\s*$/, '').trim());
  const move = (orig: string, dest: string) => { f.componentInstance.onMove({ orig, dest } as never); f.detectChanges(); };

  function open(lineId: number | null, line = stored(), dialogResult?: string, draft = null as ReturnType<typeof emptyDraft> | null) {
    api = {
      getLineEdit: jasmine.createSpy('get').and.returnValue(of(line)),
      createLine: jasmine.createSpy('create').and.callFake((_b, c) => of({ ...c, id: 9, round: '1', version: 'n1', solved: false })),
      updateLine: jasmine.createSpy('update').and.callFake((_b, id, c) => of({ ...c, id, round: '3', version: 'v2', solved: line.solved })),
      setSolved: jasmine.createSpy('solved').and.returnValue(of({ changed: 1, undoToken: 'x' })),
    };
    ask = jasmine.createSpy('ask').and.returnValue(of(true));
    TestBed.configureTestingModule({
      imports: [LineEditorComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ bookId: '5', ...(lineId ? { lineId } : {}) }), queryParamMap: convertToParamMap({ chapter: 'Kapitel 1' }) } } },
        { provide: CourseAuthoringApi, useValue: api },
        { provide: CourseApi, useValue: { getDetail: () => of({ displayName: 'Mein Kurs', chapters: [{ name: 'Kapitel 1', solverIndex: 0 }, { name: 'Taktik', solverIndex: 1 }] }) } },
        { provide: ConfirmService, useValue: { ask } },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(dialogResult) }) } },
        { provide: SnackbarService, useValue: jasmine.createSpyObj('snack', ['success', 'warn', 'info']) },
      ],
    });
    if (draft) TestBed.inject(LineDraftService).put(draft);
    f = TestBed.createComponent(LineEditorComponent);
    f.detectChanges();
    return f.componentInstance;
  }

  it('unter dem Brett steht, was ein Zug bewirkt; beim Zeichnen und ohne Züge nicht', () => {
    const c = open(7), how = () => el().querySelector('.how')?.textContent?.trim();
    c.go(0); f.detectChanges();
    expect(how()).toBe('courses.editor.howChange courses.editor.howDraw');
    c.go(5); f.detectChanges();
    expect(how()).toBe('courses.editor.howExtend courses.editor.howDraw');
    c.toggleDraw(); f.detectChanges();
    expect(how()).toBeUndefined();
    TestBed.resetTestingModule();
    open(null);
    expect(how()).toBeUndefined();
  });

  it('neue Linie: Züge spielen, Start setzen, Lösung ergänzen, speichern', () => {
    const c = open(null);
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    expect((el().querySelector('.save') as HTMLButtonElement).disabled).toBeTrue();
    move('e2', 'e4'); move('e7', 'e5');
    click('.solve-here');
    expect(el().querySelector('.why')!.textContent).toContain('courses.editor.needsSolution');
    expect((el().querySelector('.save') as HTMLButtonElement).disabled).toBeTrue();
    move('g1', 'f3');
    expect(el().querySelector('.why')).toBeNull();
    c.setComment('Greift e5 an.');
    f.detectChanges();
    click('.save');
    const [book, saved] = api['createLine'].calls.mostRecent().args;
    expect([book, saved.moves, saved.startPly, saved.chapter]).toEqual([5, ['e2e4', 'e7e5', 'g1f3'], 1, 'Kapitel 1']);
    expect(saved.comments).toEqual({ 2: 'Greift e5 an.' });
    expect(nav).toHaveBeenCalledWith(['/courses', 5, 'lines', 9, 'edit'], { replaceUrl: true });
    expect(c.dirty()).toBeFalse();
    expect(c.canLeave()).toBeTrue();
  });

  it('erstes Speichern einer neuen Linie: die neu aufgebaute Seite bleibt an der Stelle', () => {
    const c = open(null);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    move('e2', 'e4'); move('e7', 'e5'); move('g1', 'f3'); move('b8', 'c6');
    c.flip();
    c.go(3);
    c.save();
    const drafts = TestBed.inject(LineDraftService);
    const place = drafts.takePlace(9)!;
    expect(place).toEqual(jasmine.objectContaining({ ply: 3, flipped: true }));
    // So findet die neue Seite die Stelle vor:
    drafts.keepPlace(9, place.ply, place.flipped);
    c.lineId.set(9);
    (TestBed.inject(CourseAuthoringApi) as unknown as Record<string, jasmine.Spy>)['getLineEdit'].and.returnValue(of(stored({ id: 9 })));
    c.load();
    expect(c.ply()).toBe(3);
    expect(c.flipped()).toBeTrue();
    c.load();   // nur einmal: später öffnet die Linie wieder an der Aufgabe
    expect(c.ply()).toBe(2);
  });

  it('öffnet an der Aufgabe, zeigt Löserzüge, Alternative und Kommentar', () => {
    const c = open(7);
    expect(c.ply()).toBe(2);
    expect(text('.mv.solve')).toEqual(['Nf3', 'Bc4']);
    expect(text('.alt').length).toBe(1);
    expect(el().querySelectorAll('.start-mark').length).toBe(1);
    c.go(5); f.detectChanges();
    expect(el().querySelector('textarea')!.value).toBe('Zielt auf f7.');
    click('.alt');
    expect(c.draft()!.altMoves).toEqual({});
  });

  it('anderer Zug mitten in der Linie: auch richtig oder ab hier neu', () => {
    const c = open(7);
    move('b1', 'c3');
    expect(c.draft()!.moves.length).toBe(5);       // nichts verloren, erst fragen
    click('.as-alt');
    expect(c.draft()!.altMoves).toEqual({ 2: ['b1c3'], 4: ['f1b5'] });
    c.go(1); f.detectChanges();
    move('c7', 'c5');
    expect(el().querySelector('.as-alt')).toBeNull();   // Gegnerzug: keine Alternative
    click('.as-main');
    expect(c.draft()!.moves).toEqual(['e2e4', 'c7c5']);
    expect(c.ply()).toBe(2);
    c.go(0); move('e2', 'e4');
    expect(c.ply()).toBe(1);                       // derselbe Zug blättert nur
    expect(c.choice()).toBeNull();
  });

  it('zeichnet mit Finger oder Maus: Tippen = Feld, Ziehen = Pfeil', () => {
    const c = open(7);
    document.body.appendChild(el());
    el().style.width = '400px';
    click('.draw');
    const layer = f.debugElement.query(d => d.componentInstance instanceof BoardDrawLayerComponent).nativeElement as HTMLElement;
    const r = (el().querySelector('cg-board') ?? layer).getBoundingClientRect();
    const at = (type: string, file: number, rank: number) => layer.dispatchEvent(new PointerEvent(type, {
      isPrimary: true, button: 0, clientX: r.left + (file + 0.5) * r.width / 8, clientY: r.top + (7.5 - rank) * r.height / 8 }));
    at('pointerdown', 4, 3); at('pointerup', 4, 3);
    c.color.set('red');
    at('pointerdown', 5, 0); at('pointerup', 2, 3);
    expect(c.draft()!.shapes[1]).toEqual([{ o: 'e4', d: null, b: 'green' }, { o: 'f1', d: 'c4', b: 'red' }]);
    el().remove();
  });

  it('Aufgabe einer gelösten Linie geändert → bietet „ungelöst“ an; nur Text geändert → nicht', () => {
    const c = open(7, stored({ solved: true }));
    c.patch({ title: 'Neu' }); c.save();
    expect(ask).not.toHaveBeenCalled();
    c.go(2); c.chooseMain(); c.draft.set({ ...c.draft()!, moves: c.draft()!.moves.slice(0, 3) }); c.save();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api['setSolved']).toHaveBeenCalledWith(5, false, { lineIds: [7] });
  });

  it('inzwischen geändert: Hinweis, „Meine behalten“ speichert mit dem neuen Stand', () => {
    const c = open(7);
    api['updateLine'].and.returnValue(throwError(() => ({ status: 409, error: { code: 'course_line_changed' } })));
    c.patch({ title: 'Meins' }); c.save(); f.detectChanges();
    expect(el().querySelector('.notice')).not.toBeNull();
    api['getLineEdit'].and.returnValue(of(stored({ version: 'v9', title: 'Fremd' })));
    api['updateLine'].and.returnValue(of(stored({ version: 'v10', title: 'Meins' })));
    c.overwrite(); f.detectChanges();
    expect(api['updateLine'].calls.mostRecent().args[3]).toBe('v9');
    expect(api['updateLine'].calls.mostRecent().args[2].title).toBe('Meins');
    expect(el().querySelector('.notice')).toBeNull();
  });

  it('neue Startstellung fragt nach und beginnt leer', async () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const c = open(7, stored(), fen);
    await c.setPosition();
    expect(ask).toHaveBeenCalledTimes(1);
    expect([c.draft()!.fen, c.draft()!.moves.length, c.ply()]).toEqual([fen, 0, 0]);
  });

  it('übernommener Entwurf ist ungespeichert und fragt vor dem Verlassen', () => {
    const c = open(null, stored(), undefined, { ...emptyDraft(), moves: ['e2e4', 'e7e5'], startPly: 0 });
    expect(c.dirty()).toBeTrue();
    expect(c.draft()!.chapter).toBe('Kapitel 1');
    expect(c.ply()).toBe(1);
    c.canLeave();
    expect(ask).toHaveBeenCalledWith('courses.editor.discard', undefined, { confirm: jasmine.any(String) as unknown as string });
  });

  it('Kurs ohne Linien-Editor (importiert): sagt warum und lässt nicht speichern', () => {
    const c = open(null, stored(), undefined, { ...emptyDraft(), moves: ['e2e4'] });
    expect(c.problem()).toBeNull();
    c.editable.set(false);
    f.detectChanges();
    expect(el().querySelector('.why')!.textContent).toContain('apiErrors.course_not_editable');
    expect((el().querySelector('.save') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('Pfeiltasten blättern, im Textfeld nicht; Strg+S speichert', () => {
    const c = open(7);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(c.ply()).toBe(3);
    el().querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(c.ply()).toBe(3);
    c.patch({ title: 'X' });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    expect(api['updateLine']).toHaveBeenCalledTimes(1);
  });
});
