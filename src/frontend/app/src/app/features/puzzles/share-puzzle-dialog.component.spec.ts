import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { PuzzleService } from './puzzle.service';
import { MAT_DIALOG_DATA, MatDialog } from '@angular/material/dialog';
import { SnackbarService } from '../../core/snackbar.service';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { parseColor, resolveColor } from '../../testing/contrast';
import { SharePuzzleDialogComponent } from './share-puzzle-dialog.component';

/** Direkter Konstruktor-Test der Link-Auswahl. */
function make(data: any): SharePuzzleDialogComponent {
  const snackbar: any = { copy: () => {} };
  const translate: any = { instant: (k: string) => k };
  return TestBed.runInInjectionContext(() => new SharePuzzleDialogComponent(data, snackbar, translate));
}

describe('SharePuzzleDialogComponent', () => {
  it('activeUrl returns the (single) share link as-is — Tracking ist immer an, kein Param', () => {
    const c = make({ url: 'http://x/puzzles/book/5?single=1', source: 'book' });
    expect(c.activeUrl).toBe('http://x/puzzles/book/5?single=1');
  });

  // Defender-Fehlalarm 03.12.2026 („Behavior:Win32/SuspClip.B“ beim Kopieren eines Buch-Puzzle-Links): nur reiner Text,
  // synchron im Klick, kein execCommand-Ersatz mit verstecktem Textfeld.
  it('Kopieren schreibt den Link synchron und nur als Text — kein execCommand, kein verstecktes Textfeld', async () => {
    const copied: string[] = [];
    const c = TestBed.runInInjectionContext(() => new SharePuzzleDialogComponent({ url: 'http://x/puzzles/book/35225?single=1' },
      { copy: (m: string) => copied.push(m) } as any, { instant: (k: string) => k } as any));
    const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    const exec = spyOn(document, 'execCommand');
    const textareas = document.querySelectorAll('textarea').length;
    c.copyLink();
    expect(write).toHaveBeenCalledOnceWith('http://x/puzzles/book/35225?single=1');
    expect(document.querySelectorAll('textarea').length).toBe(textareas);
    await new Promise(r => setTimeout(r));
    expect(copied).toEqual(['puzzles.share.copied']);

    write.and.rejectWith(new Error('denied'));
    c.copyLink();
    await new Promise(r => setTimeout(r));
    expect(copied).toEqual(['puzzles.share.copied', 'puzzles.share.copyFailed']);
    expect(exec).not.toHaveBeenCalled();
  });

  it('toggle switches between current and previous puzzle link', () => {
    const c = make({
      url: 'http://x/puzzles/book/5?single=1',
      previousUrl: 'http://x/puzzles/book/4?single=1',
      source: 'book',
    });
    expect(c.activeUrl).toBe('http://x/puzzles/book/5?single=1');
    c.toggle();
    expect(c.activeUrl).toBe('http://x/puzzles/book/4?single=1');
  });
  it('nutzt das Standard-Dialograster: h2 mat-dialog-title, Inhalt, Knopfzeile (d7-rk-dialog-titel-uneinheitlich)', () => {
    TestBed.configureTestingModule({
      imports: [SharePuzzleDialogComponent],
      providers: [
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: { url: 'http://x/puzzles/5', previousUrl: 'http://x/puzzles/4' } },
      ],
    });
    const fixture = TestBed.createComponent(SharePuzzleDialogComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const title = el.querySelector('[mat-dialog-title]')!;
    expect(title.tagName).toBe('H2');
    expect(title.classList).not.toContain('dialog-title');
    expect(el.querySelector('mat-dialog-content .link-input')).not.toBeNull();
    expect(el.querySelectorAll('mat-dialog-actions button').length).toBe(2);
    expect(el.querySelector('.dialog-actions')).toBeNull();
    // Symbolknopf „Kopieren“ trägt Name für Screenreader (appIconLabel).
    expect(el.querySelector('.link-row button')!.getAttribute('aria-label')).toBe('common.copy');
    TestBed.resetTestingModule();
  });

  // d8-rk-share-url-feld-abgeschnitten: der Fokus landet beim Öffnen auf „Kopieren“, nicht im Linkfeld — das fokussierte
  // Feld scrollte ans Textende, „https://ro…“ fehlte.
  it('d8: beim Öffnen hat „Kopieren“ den Fokus, das Linkfeld zeigt den Anfang der Adresse', async () => {
    TestBed.configureTestingModule({
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: SnackbarService, useValue: { copy: () => {} } }],
    });
    const dialog = TestBed.inject(MatDialog);
    dialog.open(SharePuzzleDialogComponent, {
      width: '400px', data: { url: 'https://rookhub-dev.oberschmid.homes/puzzles/4108001?single=1&mit=einer-langen-adresse' } });
    for (let i = 0; i < 4; i++) { TestBed.tick(); await new Promise(r => setTimeout(r, 30)); }
    const input = document.querySelector<HTMLInputElement>('.cdk-overlay-container .link-input')!;
    expect(document.activeElement).not.toBe(input);
    expect(document.activeElement?.closest('.link-row button')).not.toBeNull();
    expect(input.scrollLeft).toBe(0);
    expect(getComputedStyle(input).textOverflow).toBe('ellipsis');
    expect(parseColor(getComputedStyle(input).borderTopColor)).toEqual(resolveColor('var(--mat-sys-outline)'));   // d16: in E-Ink schwarz
    dialog.closeAll();
    TestBed.resetTestingModule();
  });

  it('Aufgabe aus einer eigenen Partie: holt erst den Token, vorher weder Link noch QR; Fehler mit Wiederholen', () => {
    const answers = [throwError(() => new HttpErrorResponse({ status: 500 })), of('tok_1'), of('tok-2')];
    const create = jasmine.createSpy('create').and.callFake(() => answers.shift());
    TestBed.configureTestingModule({
      imports: [SharePuzzleDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(),
        { provide: PuzzleService, useValue: { createBookShareToken: create } },
        { provide: MAT_DIALOG_DATA, useValue: {
          url: 'http://x/puzzles/book/5?single=1', puzzleId: 5, needsShareLink: true,
          previousUrl: 'http://x/puzzles/book/4?single=1', previousPuzzleId: 4, previousNeedsShareLink: true, source: 'book' } },
      ],
    });
    const f = TestBed.createComponent(SharePuzzleDialogComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.link-input')).toBeNull();
    expect(el.querySelector('app-qr-code')).toBeNull();
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelector<HTMLInputElement>('.link-input')!.value).toBe('http://x/puzzles/book/5-tok_1?single=1');
    f.componentInstance.toggle();
    expect(f.componentInstance.activeUrl).toBe('http://x/puzzles/book/4-tok-2?single=1');
    f.componentInstance.toggle();
    expect(f.componentInstance.activeUrl).toBe('http://x/puzzles/book/5-tok_1?single=1');
    expect(create.calls.allArgs()).toEqual([[5], [5], [4]]);
    TestBed.resetTestingModule();
  });
});
