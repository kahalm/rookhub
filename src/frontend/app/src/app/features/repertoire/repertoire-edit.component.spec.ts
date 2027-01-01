import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { RepertoireEditComponent } from './repertoire-edit.component';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';

describe('RepertoireEditComponent batch upload', () => {
  it('emits fileUploaded once after all uploads finish (not per file)', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    const component = fixture.componentInstance;
    component.repertoireId = 7;

    let emitCount = 0;
    component.fileUploaded.subscribe(() => emitCount++);

    const files = [new File(['1. e4 *'], 'a.pgn'), new File(['1. d4 *'], 'b.pgn')];
    (component as unknown as { uploadFiles: (f: unknown) => void }).uploadFiles(files);

    const http = TestBed.inject(HttpTestingController);
    const reqs = http.match('/api/repertoires/7/files');
    expect(reqs.length).toBe(2);
    reqs.forEach(r => r.flush({}));

    expect(emitCount).toBe(1); // vorher: 2 (ein Emit pro Datei)
    http.verify();
  });

  it('sends splitLines=true only when „Varianten in einzelne Linien aufteilen" is on (default off)', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    const component = fixture.componentInstance;
    component.repertoireId = 5;
    fixture.detectChanges();
    expect(component.splitLines).toBeFalse();
    expect(fixture.nativeElement.querySelector('[data-testid="split-lines"]')).toBeTruthy();
    const http = TestBed.inject(HttpTestingController);
    const upload = (component as unknown as { uploadFiles: (f: unknown) => void });

    upload.uploadFiles([new File(['1. e4 (1. d4) *'], 'a.pgn')]);
    const plain = http.expectOne(r => r.url === '/api/repertoires/5/files');
    expect(plain.request.params.has('splitLines')).toBeFalse();
    plain.flush({});

    component.splitLines = true;
    upload.uploadFiles([new File(['1. e4 (1. d4) *'], 'b.pgn')]);
    const split = http.expectOne(r => r.url === '/api/repertoires/5/files');
    expect(split.request.params.get('splitLines')).toBe('true');
    split.flush({ lines: 2, droppedLines: 0 });
    http.verify();
  });

  it('skips non-.pgn files (client-side validation)', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService()],
    });
    const component = TestBed.createComponent(RepertoireEditComponent).componentInstance;
    component.repertoireId = 9;

    const files = [new File(['1. e4 *'], 'ok.pgn'), new File(['nope'], 'evil.txt')];
    (component as unknown as { uploadFiles: (f: unknown) => void }).uploadFiles(files);

    const http = TestBed.inject(HttpTestingController);
    const reqs = http.match('/api/repertoires/9/files');
    expect(reqs.length).toBe(1); // nur ok.pgn wird hochgeladen
    reqs.forEach(r => r.flush({}));
    http.verify();
  });
});

/** UI-Sweep a1: Ablage im hellen Design sichtbar (a1-rk-dropzone-rahmen-hell), ab 900 px zweispaltig
 *  (a1-rk-repertoire-edit-breite). Geprüft am kompilierten CSS — Karma läuft 1 400 px breit. */
describe('RepertoireEditComponent Gestaltung (a1)', () => {
  const css = ((RepertoireEditComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');

  it('Ablage-Rand aus der Textfarbe (≥ 50 %), kein fester Grauwert; Symbol 60 %', () => {
    expect(css).not.toContain('#ccc');
    expect(css).toMatch(/\.upload-area[^{]*\{ ?border: 2px dashed color-mix\(in srgb, currentColor 50%, transparent\)/);
    expect(css).toMatch(/\.upload-area[^{]* mat-icon[^{]*\{[^}]*var\(--(?:%NS%)?rh-ink\) 60%/);
  });

  it('ab 900 px Ablage und Dateiliste nebeneinander', () => {
    const at = css.indexOf('@media (min-width: 900px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.edit-container[^{]*\{ ?display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  });

  it('Dateiliste steht in eigenem Abschnitt; Ziehen über die Ablage färbt den Rand', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.edit-container > section.files > h3')).not.toBeNull();
    const area = el.querySelector('.upload-area') as HTMLElement;
    area.dispatchEvent(new Event('dragover', { cancelable: true }));
    fixture.detectChanges();
    expect(area.classList).toContain('dragover');
    area.dispatchEvent(new Event('dragleave'));
    fixture.detectChanges();
    expect(area.classList).not.toContain('dragover');
  });
});

/** Delta-Review 2026-11-09, F1-006: Löschen scheiterte still. */
describe('RepertoireEditComponent Datei löschen (F1-006)', () => {
  it('Fehlschlag → Warnung, kein fileDeleted', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService(),
        { provide: ConfirmService, useValue: { ask: () => of(true) } }],
    });
    const component = TestBed.createComponent(RepertoireEditComponent).componentInstance;
    component.repertoireId = 7;
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    let deleted = 0;
    component.fileDeleted.subscribe(() => deleted++);
    component.deleteFile(3);
    TestBed.inject(HttpTestingController).expectOne(r => r.method === 'DELETE').flush(null, { status: 500, statusText: 'err' });
    expect(warn).toHaveBeenCalledWith('repertoire.edit.deleteFailed');
    expect(deleted).toBe(0);
  });
});

/** Delta-Review 2026-11-09, F1-015: Herunterladen/Löschen waren für Screenreader nicht unterscheidbar. */
describe('RepertoireEditComponent Symbolknöpfe (F1-015)', () => {
  it('Herunterladen und Löschen tragen je einen Namen', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentInstance.files = [{ id: 1, fileName: 'a.pgn', fileSize: 10, uploadedAt: '2026-11-09T10:00:00' } as any];
    fixture.detectChanges();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[matListItemMeta] button')).map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['common.downloadPgn', 'common.delete']);
  });
});

/** Design-Check d14: Dateizeile mit „·“ und App-Sprache, Knöpfe mittig, Schalter mit Abstand zur Ablage. */
describe('RepertoireEditComponent Design-Check d14', () => {
  it('Größe und Datum als .rh-dots, Knöpfe und Symbol mittig zur Zeile, Luft unter der Ablage', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' })],
    });
    TestBed.inject(TranslateService).use('de');
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentInstance.files = [{ id: 1, fileName: 'a.pgn', fileSize: 1536, uploadedAt: '2026-11-09T10:00:00' } as any];
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.files .rh-dots > span')!.textContent).toBe('1,5\xa0kB');
    expect(el.querySelector('.files')!.textContent).not.toContain('|');
    const mid = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    expect(Math.abs(mid('.file-actions button') - mid('mat-list-item'))).toBeLessThanOrEqual(2);
    expect(Math.abs(mid('.files mat-icon[matListItemIcon]') - mid('mat-list-item'))).toBeLessThanOrEqual(2);
    // Größe und Datum stehen ganz in ihrer Zeile, nicht darunter abgeschnitten.
    const dots = el.querySelector('.files .rh-dots')!.getBoundingClientRect();
    const line = el.querySelector('.files [matListItemLine]')!.getBoundingClientRect();
    expect(line.height).toBeLessThan(30); // eine Zeile (Material: 20 px über der Grundlinie + Unterlänge)
    expect(dots.top).toBeGreaterThanOrEqual(line.top - 1);
    expect(dots.bottom).toBeLessThanOrEqual(line.bottom + 1);
    expect(line.bottom).toBeLessThanOrEqual(el.querySelector('mat-list-item')!.getBoundingClientRect().bottom);
    const toggle = el.querySelector('[data-testid="split-lines"]')!.getBoundingClientRect();
    expect(toggle.top - el.querySelector('.upload-area')!.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(12);
  });
});

/** C-012: gesperrtes Repertoire — Hochladen und Dateilöschen von Hand sind aus. */
describe('RepertoireEditComponent gesperrt', () => {
  function make(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService(),
        { provide: ConfirmService, useValue: { ask: () => of(true) } }],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentRef.setInput('repertoireId', 7);
    fixture.componentRef.setInput('files', [{ id: 1, fileName: 'a.pgn', fileSize: 10, uploadedAt: '2026-11-09T10:00:00' }]);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, http: TestBed.inject(HttpTestingController) };
  }

  it('ohne Sperre: kein Hinweis, Löschen bedienbar', () => {
    const { el } = make({});
    expect(el.querySelector('.lock-note')).toBeNull();
    expect((el.querySelector('.delete-file') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('gesperrt: Erklärung, Ablage/Schalter/Löschen aus, Herunterladen an', () => {
    const { el } = make({ ownEditsLocked: true });
    expect(el.querySelector('.lock-note')!.textContent).toContain('repertoire.lock.filesLocked');
    expect(el.querySelector('.lock-note')!.textContent).not.toContain('repertoire.lock.chessableHint');
    expect(el.querySelector('.upload-area')!.getAttribute('aria-disabled')).toBe('true');
    expect((el.querySelector('[data-testid="split-lines"] button') as HTMLButtonElement).disabled).toBeTrue();
    expect((el.querySelector('.delete-file') as HTMLButtonElement).disabled).toBeTrue();
    expect((el.querySelector('[matListItemMeta] button') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('gesperrtes Chessable-Repertoire: zusätzlich der Aktualisierungs-Hinweis', () => {
    const { el } = make({ ownEditsLocked: true, chessable: true });
    expect(el.querySelector('.lock-note')!.textContent).toContain('repertoire.lock.chessableHint');
  });

  it('gesperrt: Ablegen und Klick laden nichts hoch', () => {
    const { el, http } = make({ ownEditsLocked: true });
    const input = el.querySelector('input[type="file"]') as HTMLInputElement;
    const click = spyOn(input, 'click');
    const area = el.querySelector('.upload-area') as HTMLElement;
    area.click();
    const data = new DataTransfer();
    data.items.add(new File(['1. e4 *'], 'a.pgn'));
    const drop = new DragEvent('drop', { dataTransfer: data, cancelable: true });
    area.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBeTrue();
    expect(click).not.toHaveBeenCalled();
    http.expectNone(() => true);
  });

  it('409 own_edits_locked beim Hochladen: verständliche Meldung statt „fehlgeschlagen: N“', () => {
    const { fixture, http } = make({});
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { apiErrors: { own_edits_locked: 'LOCKED' } });
    translate.use('en');
    (fixture.componentInstance as unknown as { uploadFiles: (f: unknown) => void })
      .uploadFiles([new File(['1. e4 *'], 'a.pgn')]);
    http.expectOne('/api/repertoires/7/files').flush({ message: 'x', code: 'own_edits_locked' }, { status: 409, statusText: 'Conflict' });
    expect(info).toHaveBeenCalledWith('LOCKED');
  });

  it('409 own_edits_locked beim Löschen: Meldung aus dem code', () => {
    const { fixture, http } = make({});
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { apiErrors: { own_edits_locked: 'LOCKED' } });
    translate.use('en');
    fixture.componentInstance.deleteFile(1);
    http.expectOne(r => r.method === 'DELETE').flush({ message: 'x', code: 'own_edits_locked' }, { status: 409, statusText: 'Conflict' });
    expect(warn).toHaveBeenCalledWith('LOCKED');
  });
});

/** K9: Repertoire mit Kurs-Id, aber ohne Datei — der Hinweis nennt beide Wege statt nur „lade PGN hoch". */
describe('RepertoireEditComponent leeres Chessable-Repertoire (K9)', () => {
  function render(courseId: string | null, files: unknown[] = [], locked = false): HTMLElement {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentRef.setInput('chessableCourseId', courseId);
    fixture.componentRef.setInput('ownEditsLocked', locked);
    fixture.componentRef.setInput('files', files);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('zeigt den Weg über RepCheck und das Hochladen', () => {
    const el = render('12345');
    expect(el.querySelector('.chessable-empty')!.textContent).toContain('courses.importHint.stepFetch');
    expect(el.querySelector('.empty-state')).toBeNull();
    expect(el.querySelector('a.setup-repcheck')!.getAttribute('href')).toBe('/help#extension');
    const pick = spyOn(el.querySelector<HTMLInputElement>('input[type=file]')!, 'click');
    el.querySelector<HTMLElement>('button.choose-pgn')!.click();
    expect(pick).toHaveBeenCalled();
  });

  it('gesperrt: „PGN wählen“ ist aus', () => {
    expect(render('12345', [], true).querySelector<HTMLButtonElement>('button.choose-pgn')!.disabled).toBeTrue();
  });

  it('ohne Kurs-Id bleibt der gewohnte Satz, mit Dateien steht kein Hinweis', () => {
    expect(render(null).querySelector('.empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const el = render('12345', [{ id: 1, fileName: 'a.pgn', fileSize: 10, uploadedAt: '2026-11-09T10:00:00' }]);
    expect(el.querySelector('.chessable-empty')).toBeNull();
  });
});

describe('RepertoireEditComponent Design-Durchsicht d16', () => {
  it('langer Dateiname steht ganz da, die Zeile wächst mit; der Inhalt beginnt an der Seitenkante', () => {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentRef.setInput('files', ['a.pgn', 'Erfundenes_Repertoire_gegen_Sizilianisch_Teil_2_Nebenvarianten.pgn']
      .map((fileName, id) => ({ id, fileName, fileSize: 10, uploadedAt: '2026-11-09T10:00:00' })));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    inFrame(el, 342, root => {
      root.style.display = 'block';
      root.ownerDocument.body.style.margin = '0';
      const [short, long] = Array.from(root.querySelectorAll<HTMLElement>('mat-list-item'));
      const title = long.querySelector<HTMLElement>('[matListItemTitle]')!;
      expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
      expect(root.ownerDocument.defaultView!.getComputedStyle(title).whiteSpace).toBe('normal');
      expect(long.offsetHeight).toBeGreaterThan(short.offsetHeight);
      const line = long.querySelector('[matListItemLine]')!.getBoundingClientRect();
      expect(line.top).toBeGreaterThanOrEqual(title.getBoundingClientRect().bottom - 4);
      expect(line.bottom).toBeLessThanOrEqual(long.getBoundingClientRect().bottom);
      expect(root.querySelector('.upload-area')!.getBoundingClientRect().left).toBe(0);
    });
  });
});

describe('RepertoireEditComponent Design-Durchsicht d15', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService()],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentRef.setInput('ownEditsLocked', true);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('„Varianten aufteilen“: ein Satz, der zweite steht hinter dem ⓘ', () => {
    const hint = render().querySelector('.split-hint')!;
    expect(hint.textContent).toContain('repertoire.edit.splitLinesHint');
    expect(hint.textContent).not.toContain('repertoire.edit.splitLinesHelp');
    expect(hint.querySelector('.rh-nowrap > app-help-hint button')!.getAttribute('aria-label')).toContain('repertoire.edit.splitLinesHelp');
  });

  it('Sperrhinweis: Schloss und erste Textzeile auf gleicher Höhe', () => {
    const note = render().querySelector('.lock-note')!;
    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    expect(Math.abs(mid(note.querySelector('mat-icon')!) - mid(note.querySelector('span')!))).toBeLessThanOrEqual(1);
  });
});
