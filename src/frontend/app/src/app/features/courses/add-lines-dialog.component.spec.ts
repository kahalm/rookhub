import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AddLinesDialogComponent, AddLinesDialogData } from './add-lines-dialog.component';
import { AddCourseLinesResult, CourseService } from './course.service';

const FEN = 'r2q1r1k/1pp1bppb/p1np4/4p1Pp/2B1P2N/2PPB2P/PP1Q1P2/R3R1K1 w - - 0 18';

function make(data: Partial<AddLinesDialogData>, result?: AddCourseLinesResult | 'error' | { error: unknown }) {
  const sent: { chapter: string | null; text: string }[] = [];
  const closed: unknown[] = [];
  const courses = {
    addLines: (_bookId: number, chapter: string | null, text: string) => {
      sent.push({ chapter, text });
      if (result === 'error') return throwError(() => ({ error: { message: 'kaputt' } }));
      if (result && 'error' in result) return throwError(() => result);
      return of(result ?? { added: 1, chapter, issues: [], totalLines: 1 });
    },
  };
  const injector = Injector.create({ providers: [
    { provide: TranslateService, useValue: { instant: (k: string) => (k === 'apiErrors.not_found' ? 'Nicht gefunden.' : k) } },
  ] });
  const component = runInInjectionContext(injector, () => new AddLinesDialogComponent(
    { close: (v: unknown) => closed.push(v) } as unknown as MatDialogRef<AddLinesDialogComponent, boolean>,
    courses as unknown as CourseService,
    { bookId: 58, displayName: 'TestNoel', chapterLocked: false, ...data } as AddLinesDialogData,
  ));
  return { component, sent, closed };
}

describe('AddLinesDialogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [AddLinesDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        {
          provide: MAT_DIALOG_DATA,
          useValue: { bookId: 1, displayName: 'X', chapterLocked: false } as AddLinesDialogData,
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AddLinesDialogComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.nativeElement.querySelector('h2').textContent).toMatch(/^\S/);   // d15-t-dialogtitel-eingerueckt
    // d14: das gesperrte „Einfügen“ nennt den Grund, bis etwas im Feld steht
    const why = () => (fixture.nativeElement as HTMLElement).querySelector('mat-dialog-actions .why')?.textContent?.trim();
    expect(why()).toBe('courses.detail.positionsRequired');
    fixture.componentInstance.text = FEN;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(why()).toBeUndefined();
  });
});

describe('AddLinesDialogComponent Verhalten', () => {
  it('sendet den eingegebenen Kapitelnamen mit', () => {
    const { component, sent } = make({ chapterLocked: false });
    component.chapter = ' Kalkulation 1 ';
    component.text = `1: ${FEN}`;
    component.save();
    expect(sent).toEqual([{ chapter: 'Kalkulation 1', text: `1: ${FEN}` }]);
  });

  it('leerer Kapitelname bedeutet „ohne Kapitel"', () => {
    const { component, sent } = make({ chapterLocked: false });
    component.chapter = '   ';
    component.text = FEN;
    component.save();
    expect(sent[0].chapter).toBeNull();
  });

  it('bei festem Kapitel wird dessen Name verwendet, nicht das Eingabefeld', () => {
    const { component, sent } = make({ chapterLocked: true, chapter: 'Bestehend' });
    expect(component.chapter).toBe('Bestehend');
    component.chapter = 'ignoriert';
    component.text = FEN;
    component.save();
    expect(sent[0].chapter).toBe('Bestehend');
  });

  it('schickt nichts ab, solange das Memo leer ist', () => {
    const { component, sent } = make({});
    component.text = '   ';
    component.save();
    expect(sent).toEqual([]);
  });

  it('zeigt das Ergebnis, leert das Memo und meldet die Änderung beim Schließen', () => {
    const { component, closed } = make({}, { added: 2, chapter: 'K', issues: [], totalLines: 2 });
    component.text = `${FEN}\n${FEN}`;
    component.save();

    expect(component.result?.added).toBe(2);
    expect(component.text).toBe('');            // nicht versehentlich doppelt einfügen
    expect(component.saving).toBeFalse();

    component.close();
    expect(closed).toEqual([true]);
  });

  // Durchklicken 31.12.2026: das Feld war danach leer, die fehlerhafte Zeile ließ sich nicht mehr korrigieren.
  it('unbrauchbare Zeilen bleiben zum Korrigieren stehen, doppelte nicht; ab der Obergrenze bleibt alles', () => {
    const { component } = make({}, { added: 1, chapter: null, totalLines: 1, issues: [
      { lineNumber: 2, text: 'Unsinn', reason: 'invalid_fen' }, { lineNumber: 3, text: FEN, reason: 'duplicate' },
      { lineNumber: 4, text: 'x', reason: 'too_many' }] });
    component.text = [FEN, 'Unsinn', FEN, 'x', 'y'].join('\n');
    component.save();
    expect(component.text).toBe('Unsinn\nx\ny');
  });

  it('das Ergebnis kommt ins Bild', async () => {
    await TestBed.configureTestingModule({
      imports: [AddLinesDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        { provide: CourseService, useValue: { addLines: () => of({ added: 1, chapter: null, issues: [], totalLines: 1 }) } },
        { provide: MAT_DIALOG_DATA, useValue: { bookId: 1, displayName: 'K', chapterLocked: false } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(AddLinesDialogComponent);
    fixture.detectChanges();
    const scroll = spyOn(Element.prototype, 'scrollIntoView');
    fixture.componentInstance.text = FEN;
    fixture.componentInstance.save();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect((scroll.calls.mostRecent().object as HTMLElement).className).toBe('result');
  });

  it('behält den Text, wenn keine Zeile übernommen wurde, und meldet keine Änderung', () => {
    const { component, closed } = make({}, {
      added: 0, chapter: null, totalLines: 0,
      issues: [{ lineNumber: 1, text: 'Unsinn', reason: 'invalid_fen' }],
    });
    component.text = 'Unsinn';
    component.save();

    expect(component.result?.issues.length).toBe(1);
    expect(component.text).toBe('Unsinn');
    component.close();
    expect(closed).toEqual([false]);
  });

  it('zeigt eine Server-Fehlermeldung an', () => {
    const { component } = make({}, 'error');
    component.text = FEN;
    component.save();
    expect(component.error).toBe('kaputt');
    expect(component.saving).toBeFalse();
  });

  // Delta-Review 2026-11-09, F1-008: Fehlertext über apiErrorText — Code übersetzt, sonst Schlüssel statt „Fehler“.
  it('Fehler mit API-Code → übersetzter Text; ohne Text → Ersatzschlüssel statt fest „Fehler“', () => {
    const coded = make({}, { error: { code: 'not_found', message: 'Book not found.' } }).component;
    coded.text = FEN;
    coded.save();
    expect(coded.error).toBe('Nicht gefunden.');
    const bare = make({}, { error: null }).component;
    bare.text = FEN;
    bare.save();
    expect(bare.error).toBe('courses.detail.addLinesFailed');
  });

  it('beschriftet ein fehlendes Kapitel mit einem Strich', () => {
    expect(make({ chapterLocked: true, chapter: null }).component.chapterLabel).toBe('—');
    expect(make({ chapterLocked: true, chapter: 'A' }).component.chapterLabel).toBe('A');
  });
});
