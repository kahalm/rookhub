import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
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

/** K9: Repertoire mit Kurs-Id, aber ohne Datei — der Hinweis nennt beide Wege statt nur „lade PGN hoch". */
describe('RepertoireEditComponent leeres Chessable-Repertoire (K9)', () => {
  function render(courseId: string | null, files: unknown[] = []): HTMLElement {
    TestBed.configureTestingModule({
      imports: [RepertoireEditComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RepertoireEditComponent);
    fixture.componentRef.setInput('chessableCourseId', courseId);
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

  it('ohne Kurs-Id bleibt der gewohnte Satz, mit Dateien steht kein Hinweis', () => {
    expect(render(null).querySelector('.empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const el = render('12345', [{ id: 1, fileName: 'a.pgn', fileSize: 10, uploadedAt: '2026-11-09T10:00:00' }]);
    expect(el.querySelector('.chessable-empty')).toBeNull();
  });
});
