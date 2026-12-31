import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { ParsedGame, parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { learnChapters, quickstarterChapters, uniqueLines, withoutChapters } from './learn-chapters';
import { openLearnChaptersDialog } from './learn-chapters-dialog.component';

const LINES = parsePgnText([['Quickstarter: Weiß', '1. e4 e5'], ['Quickstarter: Weiß', '1. d4 d5'], ['Offen', '1. e4 e5'], ['Offen', '1. e4 c5'], ['Englisch', '1. c4 e5']]
  .map(([black, moves]) => `[Event "T"]\n[White "L"]\n[Black "${black}"]\n\n${moves} *\n`).join('\n'));
const white = () => 'w', all = () => true;

describe('Kapitel zum Lernen', () => {
  it('gleiche Zugfolge zählt einmal, mit anderer Farbe nicht', () => {
    expect(uniqueLines(LINES, white).length).toBe(4);
    expect(uniqueLines(LINES, l => l.headers['Black']).length).toBe(5);
  });

  it('Kapitel in Repertoire-Reihenfolge mit offenen Linien', () => {
    expect(learnChapters(LINES, white, l => l !== LINES[3]).map(c => [c.key, c.lines.length, c.open])).toEqual([['Quickstarter: Weiß', 2, 2], ['Offen', 2, 1], ['Englisch', 1, 1]]);
  });

  it('Quickstarter nur, wenn es daneben noch etwas gibt', () => {
    const keys = (...k: string[]) => quickstarterChapters(k.map(key => ({ key })));
    expect(keys('Quickstarter Guide: A', 'Quick Start', 'Offen')).toEqual(['Quickstarter Guide: A', 'Quick Start']);
    expect(keys('Quickstarter')).toEqual([]);
    expect(keys('Quick wins', 'Starter')).toEqual([]);
  });

  it('ausgelassene Kapitel fallen weg, aber nie alle', () => {
    expect(withoutChapters(LINES, new Set(['Offen'])).length).toBe(3);
    expect(withoutChapters(LINES, new Set(['Offen', 'Englisch', 'Quickstarter: Weiß']))).toBe(LINES);
  });

  describe('Dialog', () => {
    @Component({ selector: 'app-chapters-host', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
    class Host { readonly dialog = inject(MatDialog); }

    let http: HttpTestingController, settle: () => Promise<unknown>, result: string[] | undefined | 'offen';
    const snackbar = { warn: jasmine.createSpy('warn') };
    const el = <T extends HTMLElement>(s: string) => document.querySelector<T>('mat-dialog-container ' + s)!;
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.chapters input')];
    const click = async (s: string) => { el(s).click(); await settle(); };

    async function open(skipped: string[], lines: ParsedGame[] = LINES): Promise<void> {
      TestBed.configureTestingModule({ imports: [Host], providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: SnackbarService, useValue: snackbar }] });
      http = TestBed.inject(HttpTestingController);
      const f = TestBed.createComponent(Host);
      f.autoDetectChanges();
      settle = () => f.whenStable();
      result = 'offen';
      openLearnChaptersDialog(f.componentInstance.dialog, { repertoireId: 7, chapters: learnChapters(lines, white, all), skipped: new Set(skipped), colorOf: white, isOpen: all })
        .subscribe(r => result = r);
      await settle();
    }
    afterEach(() => { http.verify(); TestBed.inject(MatDialog).closeAll(); });

    it('„Ohne Quickstarter“ und Speichern: die ausgelassenen Kapitel gehen an den Server', async () => {
      await open(['gibt es nicht mehr']);
      expect(boxes().map(b => b.checked)).toEqual([true, true, true]);
      await click('.no-quick');
      expect(boxes().map(b => b.checked)).toEqual([false, true, true]);
      await click('.save');
      const req = http.expectOne('/api/repertoires/7/training/skipped-chapters');
      expect([req.request.method, req.request.body]).toEqual(['PUT', { chapters: ['Quickstarter: Weiß'] }]);
      req.flush(null);
      await settle();
      expect(result).toEqual(['Quickstarter: Weiß']);
    });

    it('„Nur Quickstarter“, einzelne Kapitel dazu; ohne Kapitel lässt sich nicht speichern', async () => {
      await open(['Offen']);
      await click('.only-quick');
      expect(boxes().map(b => b.checked)).toEqual([true, false, false]);
      boxes()[0].click();
      await settle();
      expect(el<HTMLButtonElement>('.save').disabled).toBeTrue();
      await click('.all input');
      expect(boxes().every(b => b.checked)).toBeTrue();
      expect(el<HTMLButtonElement>('.save').disabled).toBeFalse();
    });

    it('Speichern scheitert: Meldung, Dialog bleibt offen', async () => {
      await open([]);
      await click('.save');
      http.expectOne('/api/repertoires/7/training/skipped-chapters').flush(null, { status: 500, statusText: 'x' });
      await settle();
      expect(snackbar.warn).toHaveBeenCalled();
      expect([result, !!el('.save')]).toEqual(['offen', true]);
    });

    it('ohne Quickstarter keine Schnellwahl', async () => {
      await open([], LINES.slice(2));
      expect(el('.quick')).toBeNull();
    });
  });
});
