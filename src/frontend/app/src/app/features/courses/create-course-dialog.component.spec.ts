import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialog, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { CreateCourseDialogComponent } from './create-course-dialog.component';

describe('CreateCourseDialogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CreateCourseDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CreateCourseDialogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('ein Knopf am Ende des Inhalts erzeugt keine Rollleiste', async () => {
    TestBed.configureTestingModule({
      imports: [CreateCourseDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const ref = TestBed.inject(MatDialog).open(CreateCourseDialogComponent, { width: '440px', data: {} });
    ref.componentRef!.changeDetectorRef.detectChanges();
    await new Promise(r => setTimeout(r));
    const content = document.querySelector('mat-dialog-content')!;
    expect(content.scrollHeight).toBe(content.clientHeight);
    ref.close();
    await new Promise(r => setTimeout(r, 50));
  });

  /** Der Partien-Import ist derselbe Dialog mit `mode: 'games'` — dort ist die Datei PFLICHT,
   *  denn ein „Import" ohne PGN waere nur ein leerer Kurs unter falschem Namen. */
  async function makeGames() {
    await TestBed.configureTestingModule({
      imports: [CreateCourseDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
        { provide: MAT_DIALOG_DATA, useValue: { mode: 'games' } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CreateCourseDialogComponent);
    fixture.detectChanges();
    return { c: fixture.componentInstance, ref: TestBed.inject(MatDialogRef) as unknown as { close: jasmine.Spy } };
  }

  function pgn(name: string): File {
    return new File(['[Event "x"]\n\n1. e4 e5 *\n'], name, { type: 'application/x-chess-pgn' });
  }

  function choose(c: CreateCourseDialogComponent, file: File | null): void {
    c.onFileSelected({ target: { files: file ? [file] : [] } } as unknown as Event);
  }

  it('Partien-Import verlangt eine Datei', async () => {
    const { c, ref } = await makeGames();
    expect(c.games).toBeTrue();
    c.name = 'Meine Partien';
    expect(c.canSubmit()).toBeFalse();       // Name allein genuegt hier nicht
    c.submit();
    expect(ref.close).not.toHaveBeenCalled();

    choose(c, pgn('irgendwas.pgn'));
    expect(c.canSubmit()).toBeTrue();
    c.submit();
    expect(ref.close).toHaveBeenCalled();
  });

  it('leerer Kurs braucht dagegen KEINE Datei', async () => {
    const { c, ref } = await make();
    expect(c.games).toBeFalse();
    c.name = 'Turmendspiele';
    expect(c.canSubmit()).toBeTrue();
    c.submit();
    expect(ref.close).toHaveBeenCalledWith({ name: 'Turmendspiele', file: null });
  });

  it('schlaegt den Namen aus dem Dateinamen vor', async () => {
    const { c } = await makeGames();
    choose(c, pgn('meine-partien_2026.pgn'));
    expect(c.name).toBe('meine partien 2026');
  });

  it('ueberschreibt einen getippten Namen NICHT', async () => {
    const { c } = await makeGames();
    c.name = 'Von Hand';
    choose(c, pgn('egal.pgn'));
    expect(c.name).toBe('Von Hand');
  });

  async function make() {
    await TestBed.configureTestingModule({
      imports: [CreateCourseDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CreateCourseDialogComponent);
    fixture.detectChanges();
    return { c: fixture.componentInstance, ref: TestBed.inject(MatDialogRef) as unknown as { close: jasmine.Spy } };
  }

  it('legt ohne PGN an — der Name allein genügt', async () => {
    const { c, ref } = await make();
    c.name = '  Mein Kurs  ';
    c.submit();
    expect(ref.close).toHaveBeenCalledWith({ name: 'Mein Kurs', file: null });
  });

  it('reicht ein angehängtes PGN durch und lässt es wieder entfernen', async () => {
    const { c, ref } = await make();
    const file = new File(['[Event "x"]'], 'kurs.pgn');
    c.name = 'Mit PGN';
    c.file = file;
    c.submit();
    expect(ref.close).toHaveBeenCalledWith({ name: 'Mit PGN', file });

    const input = { value: 'kurs.pgn' } as HTMLInputElement;
    c.clearFile(input);
    expect(c.file).toBeNull();
    expect(input.value).toBe('');   // sonst löst dieselbe Datei kein change-Ereignis mehr aus
  });

  it('legt ohne Namen nichts an', async () => {
    const { c, ref } = await make();
    c.name = '   ';
    c.submit();
    expect(ref.close).not.toHaveBeenCalled();
  });

  // d7-rk-kurs-dialog-fliesstext: ein Satz sichtbar, der PGN-Hinweis hinter dem ? neben dem PGN-Knopf.
  for (const mode of ['course', 'games'] as const) {
    it(`${mode}: höchstens ein sichtbarer Absatz, PGN-Hinweis als app-help-hint in der PGN-Zeile`, async () => {
      await TestBed.configureTestingModule({
        imports: [CreateCourseDialogComponent],
        providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
          { provide: MatDialogRef, useValue: { close: () => {} } }, { provide: MAT_DIALOG_DATA, useValue: { mode } }],
      }).compileComponents();
      const fixture = TestBed.createComponent(CreateCourseDialogComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelectorAll('mat-dialog-content p').length).toBe(1);
      const help = el.querySelector('.pgn-row app-help-hint button') as HTMLElement;
      expect(help.getAttribute('aria-label')).toBe(`courses.${mode === 'games' ? 'import' : 'create'}.pgnNote`);
    });
  }
});

describe('Kurs-Dialog: Hinweis ist ein Satz (d7)', () => {
  for (const lang of ['de', 'en', 'hr', 'hu']) {
    it(lang, async () => {
      const d = await (await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`))).json();
      for (const g of ['create', 'import']) {
        const sentences = (d.courses[g].hint as string).split(/[.!?](\s|$)/).filter(x => x && x.trim()).length;
        expect(sentences).withContext(g).toBe(1);
        expect(d.courses[g].pgnNote).not.toMatch(/\?$/);   // kein „Fragen?“ ohne den Discord-Link
      }
    });
  }
});

describe('CreateCourseDialogComponent: Grund am gesperrten Knopf (d12-rk-dialog-knopf-gesperrt-ohne-grund)', () => {
  function make(mode: 'games' | undefined) {
    TestBed.configureTestingModule({
      imports: [CreateCourseDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: mode ? { mode } : {} }],
    });
    const f = TestBed.createComponent(CreateCourseDialogComponent);
    f.detectChanges();
    return f;
  }
  const why = (f: { nativeElement: HTMLElement }) => f.nativeElement.querySelector('mat-dialog-actions .why')?.textContent ?? null;

  it('Kurs: ohne Namen „Erst einen Namen eingeben“, mit Namen kein Grund', () => {
    const f = make(undefined);
    expect(why(f)).toContain('courses.create.needName');
    f.componentInstance.name = 'Turmendspiele';
    f.changeDetectorRef.markForCheck(); f.detectChanges();
    expect(why(f)).toBeNull();
  });

  it('Partien-Import: mit Namen, aber ohne Datei „Erst eine PGN-Datei anhängen“', () => {
    const f = make('games');
    f.componentInstance.name = 'Meine Partien';
    f.changeDetectorRef.markForCheck(); f.detectChanges();
    expect(why(f)).toContain('courses.import.needPgn');
  });
});
