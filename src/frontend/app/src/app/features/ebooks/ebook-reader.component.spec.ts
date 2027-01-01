import { MatDialog } from '@angular/material/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { Type } from '@angular/core';
import { PdfViewerComponent } from './pdf-viewer.component';
import { setEinkActive } from '../../core/eink';
import { SnackbarService } from '../../core/snackbar.service';
import { By } from '@angular/platform-browser';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { EbookReaderComponent, GAME_LINKS_POLL_MS, epubCoversPdfDiagrams } from './ebook-reader.component';
import { EbookBoardComponent } from './ebook-board.component';
import { Ebook, EbookDiagram, EbookService, READER_TOKEN_MIN_MS } from './ebook.service';
import { PdfEngineLoader } from './pdf-engine';
import { EpubViewerComponent } from './epub-viewer.component';

const book = (over: Partial<Ebook> = {}): Ebook => ({
  id: 9, title: 'Buch', author: 'Autor', year: null, tags: [], description: null, targetMinElo: null, source: 'upload',
  pageCount: 120, hasCover: false, diagramState: 'unsupported', diagramCount: 0, ownerUserId: 1, ownerName: null, isOwner: true, canManage: true, groupIds: [],
  files: [{ id: 1, format: 'pdf', fileName: 'b.pdf', sizeBytes: 1000 }], primaryFormat: 'pdf',
  progress: { page: 42, pageCount: 120, updatedAt: '' }, createdAt: '', updatedAt: '', ...over,
});

const DIAGRAMS = [
  { id: 11, page: 33, x: 0.1, y: 0.1, w: 0.3, h: 0.2, fen: 'r6r/1pp3k1/1b6/p2P1p2/P1N1pn2/2P2PP1/BP5P/4RR1K b - - 0 17', label: '1', caption: 'Hamppe – Steinitz', sideKnown: true, reportedByMe: false, reportCount: 0, solutionUci: 'h8h2 h1h2 a8h8', solutionSan: 'Rxh2+ Kxh2 Rh8+', solutionText: '17...Rxh2+! 18.Kxh2 Rh8+', solutionPage: 230 },
  { id: 12, page: 33, x: 0.1, y: 0.4, w: 0.3, h: 0.2, fen: 'rnb3kr/ppp4p/3b3B/3Pp2n/2BP4/3K1Rp1/PPP3q1/RN1Q4 w - - 0 1', label: '2', caption: null, sideKnown: true, reportedByMe: false, reportCount: 0 },
  { id: 13, page: 40, x: 0.5, y: 0.1, w: 0.3, h: 0.2, fen: '8/8/8/8/8/8/8/K6k w - - 0 1', label: null, caption: null, sideKnown: false, reportedByMe: false, reportCount: 0 },
];

describe('EbookReaderComponent', () => {
  let service: jasmine.SpyObj<EbookService>;

  async function make(b: Ebook, query: Map<string, string> = new Map(), items: EbookDiagram[] = DIAGRAMS) {
    service = jasmine.createSpyObj<EbookService>('EbookService', ['get', 'accessToken', 'fileUrl', 'epubBaseUrl', 'setProgress', 'forgetToken', 'diagrams', 'reportDiagram', 'reportMissedDiagram', 'correctDiagramPosition', 'translatedFileUrl', 'translatedEpubBaseUrl', 'createCourse', 'gameLinks']);
    service.translatedFileUrl.and.callFake((id, l, t) => `/api/ebooks/${id}/translations/${l}/file?t=${t}`);
    service.translatedEpubBaseUrl.and.callFake((id, l, t) => `/api/ebooks/${id}/translations/${l}/epub/${t}/`);
    service.diagrams.and.returnValue(of({ state: 'done', items }));
    service.get.and.returnValue(of(b));
    service.accessToken.and.returnValue(of('tok'));
    service.fileUrl.and.callFake((id, t, o) => `/api/ebooks/${id}/file?t=${t}${o?.download ? '&download=true' : ''}${o?.fileId ? '&fileId=' + o.fileId : ''}`);
    service.epubBaseUrl.and.callFake((id, t) => `/api/ebooks/${id}/epub/${t}/`);
    service.setProgress.and.returnValue(of({ page: 1, pageCount: null, updatedAt: '' }));
    await TestBed.configureTestingModule({
      imports: [EbookReaderComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: EbookService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '9']]), queryParamMap: query } } },
        { provide: SnackbarService, useValue: { warn: () => {}, quick: () => {}, show: () => {} } },
        // pdf.js läuft im Test nicht — der Leser bekommt einen Lader, der nie fertig wird.
        { provide: PdfEngineLoader, useValue: { load: () => new Promise(() => {}), documentParams: (url: string) => ({ url }) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EbookReaderComponent);
    fixture.detectChanges();
    return fixture;
  }

  describe('Sprachschalter Original / English (0.876.0)', () => {
    const translatedBook = (over: Partial<Ebook> = {}) => book({
      files: [{ id: 1, format: 'pdf', fileName: 'b.pdf', sizeBytes: 1000 }, { id: 2, format: 'epub', fileName: 'b.epub', sizeBytes: 10 }],
      primaryFormat: 'epub', translations: ['en'], progress: { page: 3, pageCount: 100, locator: 'epubcfi(/6/4!/4/2/1:57)', updatedAt: '' }, ...over,
    });
    beforeEach(() => localStorage.removeItem('rh.ebooks.readLang'));
    afterEach(() => localStorage.removeItem('rh.ebooks.readLang'));

    it('ohne Übersetzung kein Schalter', async () => {
      const fixture = await make(book());
      expect(fixture.nativeElement.querySelector('.rd-lang')).toBeNull();
    });

    it('mit Übersetzung: Schalter da, Englisch öffnet das übersetzte EPUB an derselben Stelle und wird gemerkt', async () => {
      const fixture = await make(translatedBook());
      const c = fixture.componentInstance;
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.rd-lang')).not.toBeNull();
      expect(c.epubDirUrl).toBe('/api/ebooks/9/epub/tok/');
      c.onEpubLocated({ fraction: 0.2, cfi: 'epubcfi(/6/8!/4/10/1:120)' });
      c.setReadLang('en');
      expect(c.translated).toBeTrue();
      expect(c.epubDirUrl).toBe('/api/ebooks/9/translations/en/epub/tok/');
      expect(c.fileUrl).toBe('/api/ebooks/9/translations/en/file?t=tok');
      expect(c.epubLocator).toBe('epubcfi(/6/8!/4/10/1)');
      expect(localStorage.getItem('rh.ebooks.readLang')).toBe('en');
      c.setReadLang('original');
      expect(c.translated).toBeFalse();
      expect(c.epubDirUrl).toBe('/api/ebooks/9/epub/tok/');
      expect(localStorage.getItem('rh.ebooks.readLang')).toBe('original');
    });

    it('gemerktes Englisch: ein PDF-Buch mit Übersetzung öffnet gleich das englische EPUB; ohne Übersetzung bleibt das Original', async () => {
      localStorage.setItem('rh.ebooks.readLang', 'en');
      const fixture = await make(translatedBook({ primaryFormat: 'pdf', files: [{ id: 1, format: 'pdf', fileName: 'b.pdf', sizeBytes: 1000 }] }));
      expect(fixture.componentInstance.isEpub).toBeTrue();
      expect(fixture.componentInstance.epubDirUrl).toBe('/api/ebooks/9/translations/en/epub/tok/');
      TestBed.resetTestingModule();
      const plain = await make(book());
      expect(plain.componentInstance.translated).toBeFalse();
      expect(plain.componentInstance.isEpub).toBeFalse();
    });

    it('unbekannte Sprache wird ignoriert', async () => {
      const fixture = await make(translatedBook());
      fixture.componentInstance.setReadLang('fr');
      expect(fixture.componentInstance.readLang()).toBe('original');
    });
  });

  it('Seitenfeld: zu große Zahl geht zur letzten Seite, Unlesbares zeigt wieder die aktuelle', async () => {
    const c = (await make(book())).componentInstance;
    const viewer = { goTo: jasmine.createSpy('goTo') };
    (c as unknown as { viewer: unknown }).viewer = viewer;
    c.onPageChange(17);
    c.pageCount.set(100);
    const input = document.createElement('input');
    input.value = '9999';
    c.jump(input);
    expect([input.value, viewer.goTo.calls.mostRecent().args[0]]).toEqual(['100', 100]);
    viewer.goTo.calls.reset();
    input.value = '';
    c.jump(input);
    expect(input.value).toBe('17');
    expect(viewer.goTo).not.toHaveBeenCalled();
  });

  it('öffnet mit einem Ausweis großer Restlaufzeit; Seitenfehler danach: einmal neuer Ausweis, Leser an derselben Seite neu (F2-005)', async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    expect(service.accessToken).toHaveBeenCalledWith(READER_TOKEN_MIN_MS);
    expect(c.fileUrl).toContain('t=tok');
    c.onPageChange(17);
    service.accessToken.and.returnValue(of('frisch'));
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    c.onPageFailed();
    expect(service.forgetToken).toHaveBeenCalled();
    expect(c.fileUrl).toContain('t=frisch');
    expect(c.initialPage).toBe(17);
    expect(warn).not.toHaveBeenCalled();
    c.onPageFailed();                                         // gleich wieder: kein Erneuerungs-Karussell, sondern ein Hinweis
    expect(service.accessToken).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith('ebooks.reader.pageFailed');
  });

  it('Doppelklick ohne Diagramm: „Fehlt ein Diagramm“/„Text falsch“ wird gespeichert, Abbrechen nicht (nur angemeldet)', async () => {
    const b = book();
    const fixture = await make(b);
    const c = fixture.componentInstance;
    const answers: (string | undefined)[] = ['diagram', 'text', undefined];
    const dialog = TestBed.inject(MatDialog);
    spyOn(dialog, 'open').and.callFake(() => ({ afterClosed: () => of(answers.shift()) }) as never);
    service.reportMissedDiagram.and.returnValue(of(void 0));
    spyOnProperty(c, 'loggedIn', 'get').and.returnValue(true);
    for (let i = 0; i < 3; i++) c.askMissedDiagram(b, { page: 4, x: 0.5, y: 0.25 });
    expect(service.reportMissedDiagram.calls.allArgs()).toEqual([[b.id, 4, 0.5, 0.25, true, undefined], [b.id, 4, 0.5, 0.25, false, undefined]]);
  });

  it('Doppelklick, solange die Diagramme noch nicht verarbeitet sind: Hinweis statt Rückfrage, nichts gespeichert (PDF + EPUB)', async () => {
    const b = book({ diagramState: 'pending' });
    const fixture = await make(b);
    const c = fixture.componentInstance;
    const open = spyOn(TestBed.inject(MatDialog), 'open');
    const quick = spyOn(TestBed.inject(SnackbarService), 'quick');
    spyOnProperty(c, 'loggedIn', 'get').and.returnValue(true);
    c.askMissedDiagram(b, { page: 4, x: 0.5, y: 0.25 });
    c.askMissedEpub(b, { ref: 'OEBPS/i/a.png', chapter: 'OEBPS/c3.xhtml' });
    expect(open).not.toHaveBeenCalled();
    expect(service.reportMissedDiagram).not.toHaveBeenCalled();
    expect(quick.calls.allArgs()).toEqual([['ebooks.reader.diagramsPending'], ['ebooks.reader.diagramsPending']]);
  });

  it('EPUB: Doppelklick ohne erkanntes Diagramm fragt ebenso und speichert Bildpfad + Kapitel (Seite 0)', async () => {
    const b = book();
    const fixture = await make(b);
    const c = fixture.componentInstance;
    const dialog = TestBed.inject(MatDialog);
    spyOn(dialog, 'open').and.returnValue({ afterClosed: () => of('diagram') } as never);
    service.reportMissedDiagram.and.returnValue(of(void 0));
    spyOnProperty(c, 'loggedIn', 'get').and.returnValue(true);
    const spot = { ref: 'OEBPS/i/a.png', chapter: 'OEBPS/c3.xhtml' };
    c.askMissedEpub(b, spot);
    expect(service.reportMissedDiagram).toHaveBeenCalledWith(b.id, 0, 0, 0, true, spot);
  });

  it('EPUB „Text falsch“: fragt nach dem PDF und öffnet es an der Druckseite der Stelle', async () => {
    const b = book();
    const fixture = await make(b);
    const c = fixture.componentInstance;
    spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of('text') } as never);
    const confirm = TestBed.inject(ConfirmService);
    spyOn(confirm, 'ask').and.returnValue(of(true));
    spyOnProperty(c, 'otherReadableFormats', 'get').and.returnValue(['pdf']);
    const readAs = spyOn(c, 'readAs');
    service.reportMissedDiagram.and.returnValue(of(void 0));
    spyOnProperty(c, 'loggedIn', 'get').and.returnValue(true);
    c.askMissedEpub(b, { ref: null, chapter: 'OEBPS/text/c009.xhtml', page: 32 });
    expect(service.reportMissedDiagram).toHaveBeenCalledWith(b.id, 0, 0, 0, false, jasmine.anything());
    expect(confirm.ask).toHaveBeenCalled();
    expect(c.initialPage).toBe(32);
    expect(readAs).toHaveBeenCalledWith('pdf');
  });

  it('„Stellung korrigieren“: Editor-FEN wird gespeichert, Liste und Brett zeigen sofort die neue Stellung; Abbrechen speichert nichts', async () => {
    const b = book({ canManage: false, isOwner: false });   // seit 1.151.0 darf jeder angemeldete Leser
    const fixture = await make(b);
    const c = fixture.componentInstance;
    const d = { id: 5, page: 3, x: 0, y: 0, w: 0.2, h: 0.2, fen: '8/8/8/8/8/8/8/K6k w - - 0 1', label: null, caption: null, sideKnown: false,
      reportedByMe: true, reportCount: 2 } as EbookDiagram;
    c.diagrams.set([d]);
    c.picked.set(d);
    const answers: (string | undefined)[] = [undefined, '4k3/8/8/8/8/8/8/4K3 b - - 0 1'];
    const loggedIn = spyOnProperty(c, 'loggedIn', 'get').and.returnValue(false);
    const dialog = TestBed.inject(MatDialog);
    spyOn(dialog, 'open').and.callFake(() => ({ afterClosed: () => of(answers.shift()) }) as never);
    service.correctDiagramPosition.and.returnValue(of({ ...d, fen: '4k3/8/8/8/8/8/8/4K3 b - - 0 1', sideKnown: true, reportedByMe: false, reportCount: 0 }));
    c.correctPosition(d);                          // ohne Konto: nicht einmal der Editor
    expect(dialog.open).not.toHaveBeenCalled();
    loggedIn.and.returnValue(true);
    c.correctPosition(d);
    expect(service.correctDiagramPosition).not.toHaveBeenCalled();
    c.correctPosition(d);
    expect(service.correctDiagramPosition).toHaveBeenCalledWith(b.id, 5, '4k3/8/8/8/8/8/8/4K3 b - - 0 1');
    expect(c.picked()!.fen).toBe('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
    expect(c.picked()!.reportedByMe).toBeTrue();   // eigene Meldung bleibt
    expect(c.diagrams()[0].sideKnown).toBeTrue();
  });

  for (const signedIn of [true, false]) {
    it(`⋮ „Stellung korrigieren“ für einen Leser ohne Verwaltungsrecht: ${signedIn ? 'mit' : 'ohne'} Konto ${signedIn ? 'an' : 'aus'}geboten (1.151.0)`, async () => {
      const fixture = await make(book({ canManage: false, isOwner: false, diagramState: 'done', diagramCount: 3 }));
      const c = fixture.componentInstance;
      Object.defineProperty(c, 'loggedIn', { get: () => signedIn });
      c.pick(11);
      fixture.detectChanges();
      const board = fixture.debugElement.query(By.directive(EbookBoardComponent)).componentInstance as EbookBoardComponent;
      expect(board.correctable).toBe(signedIn);
    });
  }

  it('Sprung aus den Merksätzen (0.919.3): ?page=&fmt=pdf öffnet das PDF auf der Seite, ?pct= das EPUB an der Stelle', async () => {
    const files = [
      { id: 1, format: 'epub', fileName: 'x.epub', sizeBytes: 1 },
      { id: 2, format: 'pdf', fileName: 'x.pdf', sizeBytes: 9 },
    ];
    const toPdf = (await make(book({ primaryFormat: 'epub', files }), new Map([['page', '130'], ['fmt', 'pdf']]))).componentInstance;
    expect(toPdf.isEpub).toBeFalse();
    expect(toPdf.initialPage).toBe(130);
    TestBed.resetTestingModule();
    const toEpub = (await make(book({ primaryFormat: 'epub', files }), new Map([['pct', '37']]))).componentInstance;
    expect(toEpub.isEpub).toBeTrue();
    expect(toEpub.epubJumpPercent).toBe(37);
  });

  it('EPUB und PDF im selben Buch (0.793.0): liest das EPUB, „Als PDF lesen“ nimmt die Lesefassung des PDF', async () => {
    const b = book({ primaryFormat: 'epub', files: [
      { id: 1, format: 'epub', fileName: 'x.epub', sizeBytes: 1 },
      { id: 2, format: 'pdf', fileName: 'x.pdf', sizeBytes: 9 },
      { id: 3, format: 'pdf', fileName: 'x-lesen.pdf', sizeBytes: 2, derived: true },
    ] });
    const c = (await make(b)).componentInstance;
    expect(c.isEpub).toBeTrue();
    expect(c.otherReadableFormats).toEqual(['pdf']);
    c.readAs('pdf');
    expect(c.isEpub).toBeFalse();
    expect(c.fileUrl).toContain('fileId=3');
    expect(c.otherReadableFormats).toEqual(['epub']);
  });

  it('Fließtext-EPUB aus dem PDF (0.802.0): liest es als EPUB, „Als PDF lesen“ nimmt das Original-PDF', async () => {
    const b = book({ primaryFormat: 'epub', files: [
      { id: 2, format: 'pdf', fileName: 'x.pdf', sizeBytes: 9 },
      { id: 4, format: 'epub', fileName: 'x (reflow).epub', sizeBytes: 3, derived: true },
    ] });
    const c = (await make(b)).componentInstance;
    expect(c.isEpub).toBeTrue();
    expect(c.epubDirUrl).not.toBeNull();
    c.readAs('pdf');
    expect(c.isEpub).toBeFalse();
    expect(c.fileUrl).toContain('fileId=2');
  });

  it('echtes EPUB neben einem Fließtext-EPUB (0.802.0): „Als EPUB lesen“ nimmt das echte', async () => {
    const b = book({ primaryFormat: 'pdf', files: [
      { id: 2, format: 'pdf', fileName: 'x.pdf', sizeBytes: 9 },
      { id: 4, format: 'epub', fileName: 'x (reflow).epub', sizeBytes: 3, derived: true },
      { id: 5, format: 'epub', fileName: 'x.epub', sizeBytes: 3 },
    ] });
    const c = (await make(b)).componentInstance;
    c.readAs('epub');
    expect(c.fileUrl).toContain('fileId=5');
  });

  it('verlassen oder verdecken: der wartende Lesestand geht sofort hinaus, genau einmal', fakeAsync(async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    c.onPageChange(43);
    window.dispatchEvent(new Event('pagehide'));
    expect(service.setProgress).toHaveBeenCalledOnceWith(9, 43, 120);
    tick(2000);
    expect(service.setProgress).toHaveBeenCalledTimes(1);
    c.onPageChange(44);
    fixture.destroy();
    expect(service.setProgress).toHaveBeenCalledTimes(2);
    expect(service.setProgress.calls.mostRecent().args).toEqual([9, 44, 120]);
  }));

  it('verlassen ohne Umblättern speichert nichts', async () => {
    const fixture = await make(book());
    fixture.destroy();
    expect(service.setProgress).not.toHaveBeenCalled();
  });

  it('öffnet ein PDF an der gemerkten Seite und speichert den Lesestand verzögert', fakeAsync(async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    expect(c.readable).toBeTrue();
    expect(c.fileUrl).toBe('/api/ebooks/9/file?t=tok');
    expect(c.epubDirUrl).toBeNull();
    expect(c.initialPage).toBe(42);
    expect(c.pageCount()).toBe(120);

    c.onPageChange(43);
    c.onPageChange(44);
    tick(1000);
    expect(service.setProgress).not.toHaveBeenCalled();
    tick(600);
    expect(service.setProgress).toHaveBeenCalledOnceWith(9, 44, 120);
    fixture.destroy();
  }));

  it('Partie-Erkennung läuft (1.110.0): fragt nach, bis sie fertig ist, und gibt dem gewählten Diagramm „hasGame“', fakeAsync(async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    const links = [{ pending: true, diagramIds: [] }, { pending: false, diagramIds: [11] }];
    service.gameLinks.and.callFake(() => of(links.shift() ?? { pending: false, diagramIds: [11] }));
    service.diagrams.and.returnValue(of({ state: 'done', items: DIAGRAMS, gamesPending: true }));
    (c as unknown as { loadDiagrams(id: number): void }).loadDiagrams(9);
    c.pick(11);
    tick(GAME_LINKS_POLL_MS);
    expect(service.gameLinks).toHaveBeenCalledTimes(1);
    expect(c.picked()?.hasGame).toBeFalsy();
    tick(GAME_LINKS_POLL_MS);
    expect(service.gameLinks).toHaveBeenCalledTimes(2);
    expect(c.picked()?.hasGame).toBeTrue();
    expect(c.diagrams().filter(d => d.hasGame).map(d => d.id)).toEqual([11]);
    tick(GAME_LINKS_POLL_MS * 3);
    expect(service.gameLinks).toHaveBeenCalledTimes(2);
    fixture.destroy();
  }));

  it('ohne laufende Partie-Erkennung fragt der Leser nicht nach', fakeAsync(async () => {
    const fixture = await make(book());
    tick(GAME_LINKS_POLL_MS * 2);
    expect(service.gameLinks).not.toHaveBeenCalled();
    fixture.destroy();
  }));

  it('DJVU (noch nicht umgewandelt) bekommt keine Leseansicht, sondern den Download', async () => {
    const fixture = await make(book({ primaryFormat: 'djvu', files: [{ id: 2, format: 'djvu', fileName: 'b.djvu', sizeBytes: 5 }], progress: null }));
    const c = fixture.componentInstance;
    expect(c.readable).toBeFalse();
    expect(c.downloadUrl(2)).toBe('/api/ebooks/9/file?t=tok&download=true&fileId=2');
    expect(fixture.nativeElement.textContent).toContain('ebooks.reader.notViewable');
  });

  it('Zoom geht stufenweise vom angewandten Faktor aus; „Breite" setzt ihn zurück', async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    c.appliedZoom.set(1.1);
    c.zoomBy(1);
    expect(c.zoom()).toBe(1.25);
    c.fitWidth();
    expect(c.zoom()).toBeNull();
  });

  it('ein gescheiterter Leser vergisst den Ausweis, damit der nächste Versuch einen frischen holt', async () => {
    const fixture = await make(book());
    fixture.componentInstance.onViewerFailed();
    expect(service.forgetToken).toHaveBeenCalled();
    expect(fixture.componentInstance.viewerFailed()).toBeTrue();
  });

  it('zeigt den Ladefehler, wenn das Buch nicht kommt', async () => {
    service = jasmine.createSpyObj<EbookService>('EbookService', ['get', 'accessToken']);
    service.get.and.returnValue(throwError(() => new Error('x')));
    await TestBed.configureTestingModule({
      imports: [EbookReaderComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: EbookService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '9']]) } } },
        { provide: SnackbarService, useValue: { warn: () => {}, quick: () => {} } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EbookReaderComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.error).toBeTrue();
  });

  it('ohne erkannte Diagramme wird keine Liste geholt und der Leser bleibt einspaltig', async () => {
    const fixture = await make(book());
    expect(service.diagrams).not.toHaveBeenCalled();
    expect(fixture.componentInstance.hasDiagrams).toBeFalse();
    expect(fixture.nativeElement.querySelector('.rd-panel')).toBeNull();
  });

  // Durchklicken 31.12.2026: „3741 Diagramme“ ohne Tausendertrenner, bei einem Diagramm „1 Diagramme“.
  it('Zahl der Diagramme mit Tausendertrenner und eigener Einzahl', async () => {
    const many = Array.from({ length: 1234 }, (_, i) => ({ ...DIAGRAMS[0], id: i + 1 }));
    const head = async (items: EbookDiagram[]) => {
      TestBed.resetTestingModule();
      const fixture = await make(book({ diagramState: 'done', diagramCount: items.length }), new Map(), items);
      TestBed.inject(TranslateService).setTranslation('en', { ebooks: { diagrams: '{{n}} diagrams', diagramsOne: '1 diagram' } });
      fixture.componentInstance.panelOpen.set(true);
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.rd-panel-no')!.textContent.trim();
    };
    expect(await head(many)).toBe('1,234 diagrams');
    expect(await head([DIAGRAMS[0]])).toBe('1 diagram');
  });

  it('mit Diagrammen: Zonen je Diagramm, Doppelklick stellt auf, Schwarz am Zug dreht das Brett', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    expect(c.zones().map(z => z.id)).toEqual([11, 12, 13]);
    c.pick(11);
    expect(c.picked()!.id).toBe(11);
    expect(c.panelOpen()).toBeTrue();
    c.step(1);
    expect(c.picked()!.id).toBe(12);
    expect(c.pickedIndex).toBe(2);
    c.step(1);
    expect(c.picked()!.id).toBe(13);
    expect(c.sideKey(c.picked()!)).toBe('ebooks.reader.sideUnknown');
    c.step(-1);
    expect(c.picked()!.id).toBe(12);
  });

  it('Sprung aus dem Kurs (?page=&diagram=): öffnet die Seite und legt das Diagramm aufs Brett', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3, progress: { page: 2, pageCount: null, updatedAt: '' } } as never),
      new Map([['page', '7'], ['diagram', '12']]));
    const c = fixture.componentInstance;
    expect(c.initialPage).toBe(7);
    expect(c.picked()!.id).toBe(12);
    expect(c.panelOpen()).toBeTrue();
  });

  it('› nach dem letzten Diagramm springt zum ersten, ‹ vor dem ersten zum letzten (im Kreis)', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.pick(13);
    c.step(1);
    expect(c.picked()!.id).toBe(11);
    c.step(-1);
    expect(c.picked()!.id).toBe(13);
  });

  it('⏮ / ⏭ springen zum ersten bzw. letzten Diagramm — Knöpfe in der Brett-Leiste', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.pick(12);
    c.jumpDiagram('last');
    expect(c.picked()!.id).toBe(13);
    c.jumpDiagram('first');
    expect(c.picked()!.id).toBe(11);
    fixture.detectChanges();
    const head = fixture.nativeElement.querySelector('.rd-panel-head') as HTMLElement;
    const icons = Array.from(head.querySelectorAll('button mat-icon')).map(i => i.textContent!.trim());
    expect(icons.slice(0, 4)).toEqual(['first_page', 'chevron_left', 'chevron_right', 'last_page']);
  });

  it('der erste Schritt ohne Auswahl beginnt beim ersten Diagramm ab der aktuellen Seite', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3, progress: { page: 35, pageCount: 120, updatedAt: '' } }));
    const c = fixture.componentInstance;
    c.step(1);
    expect(c.picked()!.id).toBe(13);
  });

  it('„Diagramm falsch" meldet, ein zweiter Klick nimmt zurück', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    service.reportDiagram.and.callFake((_e: number, _d: number, r: boolean) => of({ reported: r }));
    c.pick(12);
    c.toggleReport(c.picked()!);
    expect(service.reportDiagram).toHaveBeenCalledWith(9, 12, true);
    expect(c.picked()!.reportedByMe).toBeTrue();
    expect(c.diagrams().find(d => d.id === 12)!.reportedByMe).toBeTrue();
    c.toggleReport(c.picked()!);
    expect(service.reportDiagram).toHaveBeenCalledWith(9, 12, false);
    expect(c.picked()!.reportedByMe).toBeFalse();
  });

  it('Trenner: Breite bleibt zwischen 260 px und 70 % des Fensters und wird gemerkt', async () => {
    localStorage.removeItem('rh.ebooks.panelWidth');
    expect(EbookReaderComponent.clampPanel(100, 1600)).toBe(260);
    expect(EbookReaderComponent.clampPanel(5000, 1600)).toBe(1120);
    expect(EbookReaderComponent.clampPanel(500, 1600)).toBe(500);
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.setPanelWidth(420);
    expect(c.panelWidth()).toBe(420);
    expect(localStorage.getItem('rh.ebooks.panelWidth')).toBe('420');
    c.resetPanelWidth();
    expect(c.panelWidth()).toBeNull();
    localStorage.removeItem('rh.ebooks.panelWidth');
  });

  it('Trenner: gemerkte Breite passt sich dem jetzigen Fenster an — Buch und Trenner bleiben sichtbar (0.805.2)', async () => {
    expect(EbookReaderComponent.clampPanel(1200, 1000, 2000)).toBe(700);   // 70 % der Breite
    expect(EbookReaderComponent.clampPanel(1200, 2560, 900)).toBe(700);    // Brett + Kopf in der Höhe (900 − 200)
    expect(EbookReaderComponent.clampPanel(1200, 600, 300)).toBe(260);     // nie unter das Mindestmaß
    localStorage.setItem('rh.ebooks.panelWidth', '1200');                  // am großen Monitor gezogen …
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    expect(c.panelWidth()).toBe(1200);
    spyOnProperty(window, 'innerWidth').and.returnValue(1000);           // … im kleineren Fenster geöffnet
    spyOnProperty(window, 'innerHeight').and.returnValue(1100);
    c.onWindowResize();
    expect(c.effectivePanelWidth()).toBe(700);
    fixture.detectChanges();
    const body = fixture.nativeElement.querySelector('.rd-body') as HTMLElement;
    expect(body.style.getPropertyValue('--rd-panel-w')).toBe('700px');
    expect(c.panelWidth()).toBe(1200);                                      // die Wahl selbst bleibt für den großen Monitor
    localStorage.removeItem('rh.ebooks.panelWidth');
    fixture.destroy();
  });

  it('EPUB ohne PDF öffnet den EPUB-Leser und speichert Prozent + CFI', fakeAsync(async () => {
    // epub.js lädt im Ordner-Modus per XHR (0.780.0) — in fakeAsync verboten; das Öffnen selbst prüft epub-viewer.spec.
    spyOn(EpubViewerComponent.prototype, 'ngAfterViewInit').and.resolveTo();
    const fixture = await make(book({ primaryFormat: 'epub', files: [{ id: 2, format: 'epub', fileName: 'b.epub', sizeBytes: 5 }],
      progress: { page: 40, pageCount: 100, locator: 'epubcfi(/6/4!/4/2)', updatedAt: '' } }));
    const c = fixture.componentInstance;
    expect(c.readable).toBeTrue();
    expect(c.isEpub).toBeTrue();
    // Als Ordner (nur Container/OPF/Kapitel einzeln), das Archiv bleibt der Rückfall.
    expect(c.epubDirUrl).toBe('/api/ebooks/9/epub/tok/');
    expect(c.fileUrl).toBe('/api/ebooks/9/file?t=tok');
    expect(c.epubLocator).toBe('epubcfi(/6/4!/4/2)');
    c.onEpubLocated({ fraction: 0.523, cfi: 'epubcfi(/6/8!/4/2)' });
    expect(c.epubPercent()).toBe(52);
    tick(1600);
    expect(service.setProgress).toHaveBeenCalledWith(9, 52, 100, 'epubcfi(/6/8!/4/2)');
    fixture.destroy();
  }));

  describe('EPUB vor dem Vermessen (Anteil null, d16)', () => {
    const epub = (progress: Ebook['progress']) => book({ primaryFormat: 'epub', files: [{ id: 2, format: 'epub', fileName: 'b.epub', sizeBytes: 5 }], progress });
    const shown = (f: { nativeElement: HTMLElement; detectChanges(): void }) => { f.detectChanges(); return f.nativeElement.querySelector('.rd-page-count')?.textContent ?? null; };
    beforeEach(() => spyOn(EpubViewerComponent.prototype, 'ngAfterViewInit').and.resolveTo());

    it('zeigt und behält den gespeicherten Stand, nur die Stelle wird erneuert; danach gilt der gemessene Wert', fakeAsync(async () => {
      const fixture = await make(epub({ page: 40, pageCount: 100, locator: 'epubcfi(/6/4!/4/2)', updatedAt: '' }));
      const c = fixture.componentInstance;
      c.onEpubLocated({ fraction: null, cfi: 'epubcfi(/6/8!/4/2)' });
      expect(shown(fixture)).toBe('40%');
      tick(1600);
      expect(service.setProgress).toHaveBeenCalledOnceWith(9, 40, 100, 'epubcfi(/6/8!/4/2)');
      c.onEpubLocated({ fraction: 0.52, cfi: 'epubcfi(/6/8!/4/2)' });
      expect(shown(fixture)).toBe('52%');
      tick(1600);
      expect(service.setProgress.calls.mostRecent().args).toEqual([9, 52, 100, 'epubcfi(/6/8!/4/2)']);
      fixture.destroy();
      expect(service.setProgress).toHaveBeenCalledTimes(2);
    }));

    it('ohne Stand keine Zahl und kein Speichern; wer vorher geht, verliert die Stelle trotzdem nicht', fakeAsync(async () => {
      const fixture = await make(epub(null));
      fixture.componentInstance.onEpubLocated({ fraction: null, cfi: 'epubcfi(/6/8!/4/2)' });
      expect(shown(fixture)).toBeNull();
      tick(1600);
      expect(service.setProgress).not.toHaveBeenCalled();
      fixture.destroy();
      expect(service.setProgress).toHaveBeenCalledOnceWith(9, 1, 100, 'epubcfi(/6/8!/4/2)');
    }));
  });

  it('d16: das Symbol im leeren Brettfeld hat die Größe der Leerzustände', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const icon = (fixture.nativeElement as HTMLElement).querySelector('.rd-panel-empty app-gold-icon svg')!;
    expect(getComputedStyle(icon).width).toBe('56px');
    fixture.destroy();
  });

  it('EPUB-Diagramme werden Bildanker statt Seitenzonen; Doppelklick stellt auf', async () => {
    const epubDiagrams = [
      { ...DIAGRAMS[1], id: 21, page: 4, x: 0, y: 0, w: 0, h: 0, label: null, imageRef: 'OEBPS/images/d1.png' },
      { ...DIAGRAMS[2], id: 22, page: 7, x: 0, y: 0, w: 0, h: 0, imageRef: 'OEBPS/images/d2.png' },
    ];
    const fixture = await make(book({ primaryFormat: 'epub', diagramState: 'done', diagramCount: 2,
      files: [{ id: 2, format: 'epub', fileName: 'b.epub', sizeBytes: 5 }], progress: null }));
    service.diagrams.and.returnValue(of({ state: 'done', items: epubDiagrams }));
    const c = fixture.componentInstance;
    (c as unknown as { loadDiagrams(id: number): void }).loadDiagrams(9);
    expect(c.zones()).toEqual([]);
    expect(c.epubImages().map(i => [i.id, i.chapter, i.ref])).toEqual([[21, 4, 'OEBPS/images/d1.png'], [22, 7, 'OEBPS/images/d2.png']]);
    expect(c.hasDiagrams).toBeTrue();
    c.pick(22);
    expect(c.picked()?.id).toBe(22);
    expect(c.pickedIndex).toBe(2);
    fixture.destroy();
  });

  describe('Diagramme im EPUB anklickbar (Danish Dynamite #1071, 1.068.1)', () => {
    const bothFiles = [
      { id: 1, format: 'epub', fileName: 'x.epub', sizeBytes: 1 },
      { id: 2, format: 'pdf', fileName: 'x.pdf', sizeBytes: 9 },
    ];
    const linked = [
      { ...DIAGRAMS[0], imageRef: 'OEBPS/images/img_p16-1.jpg', epubChapter: 3 },
      { ...DIAGRAMS[1], imageRef: 'OEBPS/images/img_p16-2.jpg', epubChapter: 3 },
      DIAGRAMS[2],
    ];

    it('Buch MIT Eröffnungsbaum: die EPUB-Diagramme bleiben Bildanker, Doppelklick stellt auf, das Brett bekommt hasTree', async () => {
      const fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3, hasTree: true }), new Map(), linked);
      const c = fixture.componentInstance;
      fixture.detectChanges();
      expect(c.isEpub).toBeTrue();
      const viewer = fixture.debugElement.query(By.directive(EpubViewerComponent)).componentInstance as EpubViewerComponent;
      expect(viewer.images.map(i => i.id)).toEqual([11, 12]);
      viewer.imagePick.emit(12);
      fixture.detectChanges();
      expect(c.picked()?.id).toBe(12);
      const board = fixture.debugElement.query(By.directive(EbookBoardComponent)).componentInstance as EbookBoardComponent;
      expect(board.hasTree()).toBeTrue();
      expect(board.visibleModes).toContain('tree');
      fixture.destroy();
    });

    it('PDF-Diagramme ohne Verknüpfung zum EPUB: öffnet das PDF (dort anklickbar), an der Seite des EPUB-Lesestands', async () => {
      const fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3, hasTree: true,
        pageCount: 200, progress: { page: 25, pageCount: 100, locator: 'epubcfi(/6/8!/4/2)', updatedAt: '' } }));
      const c = fixture.componentInstance;
      expect(c.isEpub).toBeFalse();
      expect(c.viewFormat()).toBe('pdf');
      expect(c.fileUrl).toContain('fileId=2');
      expect(c.initialPage).toBe(50);
      expect(c.zones().map(z => z.id)).toEqual([11, 12, 13]);
      expect(c.otherReadableFormats).toEqual(['epub']);
      c.readAs('epub');   // „Als EPUB lesen“ bleibt möglich
      expect(c.isEpub).toBeTrue();
      fixture.destroy();
    });

    it('Liste kommt erst nach dem Ausweis: der offene EPUB-Leser wechselt dann ins PDF', async () => {
      const fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3 }));
      const c = fixture.componentInstance;
      c.readAs('epub');
      (c as unknown as { formatPinned: boolean }).formatPinned = false;
      expect(c.isEpub).toBeTrue();
      (c as unknown as { loadDiagrams(id: number): void }).loadDiagrams(9);
      expect(c.viewFormat()).toBe('pdf');
      expect(c.fileUrl).toContain('fileId=2');
      fixture.destroy();
    });

    it('nur ein Teil nachträglich verknüpft (1.073.0): unter der Hälfte öffnet das PDF, ab der Hälfte das EPUB', async () => {
      const oneOfThree = [{ ...DIAGRAMS[0], imageRef: 'OEBPS/images/a.jpg', epubChapter: 3 }, DIAGRAMS[1], DIAGRAMS[2]];
      let fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3 }), new Map(), oneOfThree);
      expect(fixture.componentInstance.viewFormat()).toBe('pdf');
      fixture.destroy();
      TestBed.resetTestingModule();
      fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3 }), new Map(), linked);
      expect(fixture.componentInstance.isEpub).toBeTrue();
      const viewer = fixture.debugElement.query(By.directive(EpubViewerComponent)).componentInstance as EpubViewerComponent;
      expect(viewer.images.map(i => i.id)).toEqual([11, 12]);
      fixture.destroy();
    });

    it('epubCoversPdfDiagrams zählt nur PDF-Diagramme; reine EPUB-Diagramme und leere Listen bleiben im EPUB', () => {
      const z = (imageRef?: string) => ({ w: 0.4, imageRef });
      expect(epubCoversPdfDiagrams([])).toBeTrue();
      expect(epubCoversPdfDiagrams([{ w: 0, imageRef: 'a.jpg' }])).toBeTrue();
      expect(epubCoversPdfDiagrams([z(), z()])).toBeFalse();
      expect(epubCoversPdfDiagrams([z('a'), z()])).toBeTrue();
      expect(epubCoversPdfDiagrams([z('a'), z(), z()])).toBeFalse();
      expect(epubCoversPdfDiagrams([z('a'), z(), z(), { w: 0, imageRef: 'x' }, { w: 0, imageRef: 'y' }])).toBeFalse();
    });

    it('bleibt im EPUB, sobald die Mehrheit verknüpft ist, beim Sprung mit ?pct= und ohne PDF', async () => {
      let fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3 }), new Map(), linked);
      expect(fixture.componentInstance.isEpub).toBeTrue();
      fixture.destroy();
      TestBed.resetTestingModule();
      fixture = await make(book({ primaryFormat: 'epub', files: bothFiles, diagramState: 'done', diagramCount: 3 }), new Map([['pct', '40']]));
      expect(fixture.componentInstance.isEpub).toBeTrue();
      fixture.destroy();
      TestBed.resetTestingModule();
      fixture = await make(book({ primaryFormat: 'epub', files: [bothFiles[0]], diagramState: 'done', diagramCount: 3 }));
      expect(fixture.componentInstance.isEpub).toBeTrue();
      fixture.destroy();
    });
  });

  it('Trenner: die Greiffläche reicht nur ins Brett-Panel, nicht über den Scrollbalken des Buchs (0.805.1)', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    fixture.detectChanges();
    const split = fixture.nativeElement.querySelector('.rd-split') as HTMLElement;
    expect(split).not.toBeNull();
    const before = getComputedStyle(split, '::before');
    expect(before.left).toBe('0px');
    expect(before.right).toBe('-18px');
    fixture.destroy();
  });

  it('die Brett-Leiste bekommt das gewählte Diagramm (Modi siehe ebook-board.component.spec.ts)', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.pick(11);
    fixture.detectChanges();
    const board = fixture.debugElement.query(By.directive(EbookBoardComponent));
    expect(board).not.toBeNull();
    expect((board.componentInstance as EbookBoardComponent).diagram.id).toBe(11);
    fixture.destroy();
  });

  it('blättert per Tastatur auch, wenn der Fokus im Brett liegt — nicht aus Eingabefeldern heraus', async () => {
    const fixture = await make(book());
    const c = fixture.componentInstance;
    const viewer = { goTo: jasmine.createSpy('goTo'), scrollByPx: jasmine.createSpy('scrollByPx') };
    (c as unknown as { viewer: unknown }).viewer = viewer;
    c.pageCount.set(120);
    c.page.set(42);
    const key = (k: string, target: HTMLElement) => {
      const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'target', { value: target });
      c.onDocumentKey(e);
      return e;
    };
    const board = document.createElement('div');
    expect(key('ArrowRight', board).defaultPrevented).toBeTrue();
    expect(viewer.goTo).toHaveBeenCalledWith(43);
    key('PageUp', board);
    expect(viewer.goTo).toHaveBeenCalledWith(41);
    key('ArrowDown', board);
    expect(viewer.scrollByPx).toHaveBeenCalledWith(80);
    const input = document.createElement('input');
    viewer.goTo.calls.reset();
    expect(key('ArrowRight', input).defaultPrevented).toBeFalse();
    expect(viewer.goTo).not.toHaveBeenCalled();

    // EPUB: dieselben Tasten blättern Seiten.
    const epub = { next: jasmine.createSpy('next'), prev: jasmine.createSpy('prev') };
    (c as unknown as { epub: unknown }).epub = epub;
    c.viewFormat.set('epub');
    key('ArrowRight', board);
    key('ArrowLeft', board);
    expect(epub.next).toHaveBeenCalledTimes(1);
    expect(epub.prev).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('E-Ink-Modus: Pfeil runter blättert eine Bildschirmseite, Tippzonen links/rechts blättern zurück/vor', async () => {
    setEinkActive(true);
    try {
      const fixture = await make(book());
      const c = fixture.componentInstance;
      fixture.detectChanges();
      const viewer = { goTo: jasmine.createSpy('goTo'), scrollByPx: jasmine.createSpy('scrollByPx'), pageBy: jasmine.createSpy('pageBy') };
      (c as unknown as { viewer: unknown }).viewer = viewer;
      const e = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      Object.defineProperty(e, 'target', { value: document.createElement('div') });
      c.onDocumentKey(e);
      expect(viewer.pageBy).toHaveBeenCalledWith(1);
      expect(viewer.scrollByPx).not.toHaveBeenCalled();
      const el: HTMLElement = fixture.nativeElement;
      const prev = el.querySelector('.rd-tap--prev') as HTMLButtonElement;
      const next = el.querySelector('.rd-tap--next') as HTMLButtonElement;
      expect(prev).withContext('Tippzone links').not.toBeNull();
      next.click();
      prev.click();
      expect(viewer.pageBy.calls.allArgs()).toEqual([[1], [1], [-1]]);
      fixture.destroy();
    } finally { setEinkActive(false); }
  });

  it('ohne E-Ink-Modus keine Tippzonen', async () => {
    const fixture = await make(book());
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.rd-tap')).toBeNull();
    fixture.destroy();
  });

  it('Handy: Brett als Vollbild über dem Buch (fixed, ganze Fläche), Escape schließt es', async () => {
    const css = compactCss(EbookReaderComponent);
    const narrow = css.slice(css.indexOf('@media(max-width:899.98px)'));
    expect(narrow).toMatch(/\.rd-panel(\[[^\]]*\])?\{display:none;position:fixed;inset:0/);
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.pick(11);
    expect(c.panelOpen()).toBeTrue();
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'target', { value: document.createElement('div') });
    c.onDocumentKey(e);
    expect(c.panelOpen()).toBeFalse();
    fixture.destroy();
  });

  it('Herkunft der Lösung und Engine-Bewertung werden benannt', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    const d = { ...DIAGRAMS[0], solutionCheck: 'doubtful' as const, engineEval: 312 };
    expect(c.solutionNoteKey(d)).toBe('ebooks.reader.solutionDoubtful');
    expect(c.solutionNoteKey({ ...d, solutionCheck: 'engine' })).toBe('ebooks.reader.solutionEngine');
    expect(c.solutionNoteKey({ ...d, solutionCheck: 'nopuzzle' })).toBeNull();
    TestBed.inject(TranslateService).use('de');
    expect(c.evalText(d)).toBe('+3.12');
    expect(c.evalText({ ...d, engineEval: -50 })).toBe('-0.50');
    expect(c.evalText({ ...d, engineEval: 9998 })).toBe('ebooks.reader.mateIn');
    expect(c.evalText({ ...d, engineEval: null })).toBeNull();
  });

  // ── UI-Sweep c1 ─────────────────────────────────────────────────────────────────────────────
  async function makeFailing(err: unknown) {
    service = jasmine.createSpyObj<EbookService>('EbookService', ['get', 'accessToken']);
    service.get.and.returnValue(throwError(() => err));
    await TestBed.configureTestingModule({
      imports: [EbookReaderComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: EbookService, useValue: service },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '9']]) } } },
        { provide: SnackbarService, useValue: { warn: () => {}, quick: () => {} } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EbookReaderComponent);
    fixture.detectChanges();
    return fixture;
  }

  /** Kompiliertes CSS ohne Leerraum und ohne %NS%-Platzhalter (Muster page-width.spec.ts). */
  function compactCss(cmp: Type<unknown>): string {
    return (((cmp as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
  }

  it('d5-rk-ebook-titelzeile-fehlt-in-modi: Buchzeile und Lösungshinweis schrumpfen im Brett-Panel nicht', () => {
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/\.rd-caption(\[[^\]]*\])?\{flex:none/);
    expect(css).toMatch(/\.rd-sol-note(\[[^\]]*\])?\{flex:none/);
  });

  it('c1-eb-reader-404-misleading: 404/403 = „gibt es nicht“ mit Weg zur Bibliothek, kein „Wiederholen“', async () => {
    for (const status of [404, 403]) {
      TestBed.resetTestingModule();
      const fixture = await makeFailing(new HttpErrorResponse({ status }));
      const c = fixture.componentInstance;
      expect(c.notFound).withContext(`Status ${status}`).toBeTrue();
      expect(c.error).toBeFalse();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.textContent).toContain('ebooks.reader.notFound');
      expect(el.querySelector('app-load-error')).toBeNull();
      expect(el.querySelector('a[href="/ebooks"]')).not.toBeNull();
      expect(el.querySelector('.rd-missing > mat-icon')!.textContent!.trim()).toBe('link_off');
      expect(el.querySelector('.rd-missing app-gold-icon')).toBeNull();
      fixture.destroy();
    }
  });

  it('c1-eb-reader-404-misleading: Netz-/Serverfehler bleibt Ladefehler mit „Wiederholen“ und Zurück-Link', async () => {
    const fixture = await makeFailing(new HttpErrorResponse({ status: 500 }));
    expect(fixture.componentInstance.error).toBeTrue();
    expect(fixture.componentInstance.notFound).toBeFalse();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('a[href="/ebooks"]')).not.toBeNull();
    // Die Zeile steht in der Seitenbreite, nicht am Fensterrand.
    expect(compactCss(EbookReaderComponent)).toMatch(/\.rd-pad(\[[^\]]*\])?\{[^}]*max-width:min\(var\(--page-max-width,1240px\),96vw\)[^}]*margin:0auto/);
    fixture.destroy();
  });

  it('c2-eb-reader-ultrawide-kopfkante: geladener Leser markiert sich randlos (data-nav-edge="full"), Fehlerzustand nicht', async () => {
    const fixture = await make(book());
    expect((fixture.nativeElement as HTMLElement).querySelector('.rd-page')!.getAttribute('data-nav-edge')).toBe('full');
    fixture.destroy();
    TestBed.resetTestingModule();
    const failing = await makeFailing(new HttpErrorResponse({ status: 500 }));
    expect((failing.nativeElement as HTMLElement).querySelector('.rd-page')!.hasAttribute('data-nav-edge')).toBeFalse();
    failing.destroy();
  });

  it('c2-eb-reader-handy-streifen-unten: unter 600 px rechnet der Leser mit der 56-px-Kopfleiste, darüber mit 64 px', () => {
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/\.rd-page(\[[^\]]*\])?\{[^}]*height:calc\(100dvh-var\(--rh-navbar-height,64px\)\)/);
    const mobile = css.slice(css.indexOf('@media(max-width:599.98px)'));
    expect(mobile).toMatch(/^@media\(max-width:599\.98px\)\{\.rd-page(\[[^\]]*\])?\{height:calc\(100dvh-var\(--rh-navbar-height,56px\)\)/);
  });

  it('c1-eb-ebook-leser-seitenfeld-spinner: Seitenfeld ohne Drehknöpfe (auch WebKit) und mit Ziffern-Tastatur', async () => {
    const fixture = await make(book());
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.rd-page-input')!;
    expect(input.getAttribute('inputmode')).toBe('numeric');
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/\.rd-page-input(\[[^\]]*\])?\{[^}]*appearance:textfield/);
    expect(css).toMatch(/\.rd-page-input(\[[^\]]*\])?::-webkit-inner-spin-button[^{]*\{[^}]*appearance:none/);
    fixture.destroy();
  });

  it('c1-eb-ebook-leser-seite-scrollt-um-fusszeile: Body-Klasse blendet die Fußzeile aus, solange der Leser offen ist', async () => {
    const fixture = await make(book());
    expect(document.body.classList.contains('rd-reader-mode')).toBeTrue();
    fixture.destroy();
    expect(document.body.classList.contains('rd-reader-mode')).toBeFalse();
    // Die globale Regel dazu steht in styles.scss (Karma lädt sie).
    let found = false;
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(rules)) {
        if (r instanceof CSSStyleRule && r.selectorText === 'body.rd-reader-mode app-footer' && r.style.display === 'none') found = true;
      }
    }
    expect(found).withContext('styles.scss: body.rd-reader-mode app-footer { display: none }').toBeTrue();
  });

  it('c1-eb-reader-mobile-diagrams-undiscoverable: Diagramm-Knopf in der Leiste klappt das Brett auf (nur < 900 px sichtbar)', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const btn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.rd-diag-btn')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain('3');
    expect(btn.getAttribute('aria-label')).toBe('ebooks.reader.openBoard');
    expect(c.panelOpen()).toBeFalse();
    btn.click();
    expect(c.panelOpen()).toBeTrue();
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/\.rd-diag-btn(\[[^\]]*\])?\{display:none/);
    const narrow = css.slice(css.indexOf('@media(max-width:899.98px)'));
    expect(narrow).toMatch(/\.rd-diag-btn(\[[^\]]*\])?\{display:inline-flex/);
    // Touch: Zonen dauerhaft sichtbar (kein Überfahren).
    const pv = compactCss(PdfViewerComponent);
    expect(pv.slice(pv.indexOf('@media(hover:none)'))).toMatch(/\.pv-zone\{border:2pxdashedvar\(--mat-sys-primary\)/);
    fixture.destroy();
  });

  it('ohne Diagramme kein Diagramm-Knopf', async () => {
    const fixture = await make(book());
    expect((fixture.nativeElement as HTMLElement).querySelector('.rd-diag-btn')).toBeNull();
    fixture.destroy();
  });

  it('c1-eb-reader-ultrawide-layout: ab 2400 px Seite/Zoom neben dem Titel, Brett-Leiste bis zur Fensterhöhe — darunter unverändert', () => {
    const css = compactCss(EbookReaderComponent);
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    const wide = css.slice(at);
    expect(wide).toMatch(/\.rd-title(\[[^\]]*\])?\{flex:01auto/);
    expect(wide).toMatch(/\.rd-toolbar-spacer(\[[^\]]*\])?\{display:block;flex:1/);
    // User 15.10.: ab 2400 px wächst die Brett-Spalte bis zur Fensterhöhe (vorher fest höchstens 720 px).
    expect(wide).toMatch(/\.rd-panel(\[[^\]]*\])?\{flex:00var\(--rd-panel-w,clamp\(460px,(calc\()?100dvh-220px\)?,46vw\)\)/);
    expect(wide).not.toContain('720px');
    expect(css.slice(0, at)).toMatch(/\.rd-toolbar-spacer(\[[^\]]*\])?\{display:none/);
    expect(css.slice(0, at)).toContain('clamp(300px,32vw,460px)');
  });

  // ── 0.785.x E-Book-Leser kompakt ─────────────────────────────────────────────────────────────
  it('EINE Leiste: geladen dockt die Kopfleiste an (body.nav-docked), Fehlerzustand nicht; beim Verlassen weg', async () => {
    const fixture = await make(book());
    expect(document.body.classList.contains('nav-docked')).toBeTrue();
    fixture.destroy();
    expect(document.body.classList.contains('nav-docked')).toBeFalse();
    TestBed.resetTestingModule();
    const failing = await makeFailing(new HttpErrorResponse({ status: 500 }));
    expect(document.body.classList.contains('nav-docked')).toBeFalse();
    failing.destroy();
  });

  it('EINE Leiste: fensterhoch, Leiste 48 px, rechts die gemessene Breite der Kopfleiste frei (am Handy in der Titelzeile)', () => {
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/body\.nav-docked[^{]*\.rd-page(\[[^\]]*\])?\{height:100dvh;?\}/);
    expect(css).toMatch(/\.rd-toolbar(\[[^\]]*\])?\{[^}]*min-height:48px;box-sizing:border-box;padding:4px8px/);
    const wide = css.slice(css.indexOf('@media(min-width:600px)'));
    expect(wide).toMatch(/^@media\(min-width:600px\)\{[^{]*body\.nav-docked[^{]*\.rd-toolbar(\[[^\]]*\])?\{padding-right:calc\(8px\+var\(--rh-nav-w,96px\)\)/);
    const mobile = css.slice(css.lastIndexOf('@media(max-width:599.98px)'));
    expect(mobile).toMatch(/body\.nav-docked[^{]*\.rd-title(\[[^\]]*\])?\{flex-basis:calc\(100%-96px-var\(--rh-nav-w,96px\)\)/);
    expect(CSS.supports('flex-basis', 'calc(100% - 96px - var(--rh-nav-w, 96px))')).toBeTrue();
  });

  it('d14: das Seitenfeld macht die Leiste nicht höher als 48 px', async () => {
    const fixture = await make(book());
    const field = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.rd-page-input')!;
    expect(field.getBoundingClientRect().height).toBeLessThanOrEqual(40);
    expect(field.closest('.rd-toolbar')!.getBoundingClientRect().height).toBeLessThanOrEqual(49);
    fixture.destroy();
  });

  it('Brett-Kopf: Zugrecht + Bewertung + Herkunft als zweite Kopfzeile, Melden im ⋮ des Bretts, „fraglich“ bleibt sichtbar', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    Object.defineProperty(c, 'loggedIn', { get: () => true });
    c.diagrams.update(l => l.map(d => d.id === 11 ? { ...d, engineEval: 350, solutionCheck: 'engine' as const } : d));
    c.pick(11);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const head = el.querySelector('.rd-panel-head')!;
    expect(head.querySelector('.rd-side')!.textContent).toContain('common.blackToMove');
    expect(head.querySelector('.rd-eval')!.textContent).toMatch(/\+3[.,]5/);
    expect(head.querySelector('.rd-sol-icon')!.getAttribute('aria-label')).toBe('ebooks.reader.solutionEngine');
    expect(el.querySelector('.rd-report')).toBeNull();
    expect(el.querySelector('.rd-panel > .rd-side')).toBeNull();
    const board = fixture.debugElement.query(By.directive(EbookBoardComponent)).componentInstance as EbookBoardComponent;
    expect(board.reportable).toBeTrue();
    service.reportDiagram.and.returnValue(of({ reported: true }));
    board.report.emit();
    expect(service.reportDiagram).toHaveBeenCalledWith(9, 11, true);
    c.diagrams.update(l => l.map(d => d.id === 12 ? { ...d, solutionCheck: 'doubtful' as const } : d));
    c.pick(12);
    fixture.detectChanges();
    expect(el.querySelector('.rd-sol-note--warn')!.textContent).toContain('ebooks.reader.solutionDoubtful');
    expect(el.querySelector('.rd-panel-head .rd-sol-icon')).toBeNull();
    expect(c.solutionNoteIcon({ ...DIAGRAMS[0], solutionCheck: 'replaced' })).toBe('published_with_changes');
    fixture.destroy();
  });

  it('⋮ des Lesers behält Download und „Als Kurs anlegen“', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const el: HTMLElement = fixture.nativeElement;
    Object.defineProperty(fixture.componentInstance, 'loggedIn', { get: () => true });
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('.rd-more')!.click();
    fixture.detectChanges(); await fixture.whenStable();
    // Der EIGENE Overlay-Container dieses Testmoduls — document.querySelector fand in der CI (Testreihenfolge)
    // einen leeren Container eines anderen Tests (0.786.2 rot, wie früher im SharedGame-Spec).
    const container = TestBed.inject(OverlayContainer).getContainerElement();
    for (let i = 0; i < 20 && !container.textContent!.includes('ebooks.downloadFormat'); i++) {
      await new Promise(r => setTimeout(r, 10)); fixture.detectChanges();
    }
    const text = container.textContent!;
    expect(text).toContain('ebooks.downloadFormat');
    expect(text).toContain('ebooks.reader.createCourse');
    fixture.destroy();
  });

  it('1.100.0: „Als Kurs anlegen“ ein zweites Mal — kein Sprung, Meldung „aktuell“ bzw. „aktualisiert“ mit Link zum Kurs', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    const action = new Subject<void>();
    const show = spyOn(TestBed.inject(SnackbarService), 'show').and.returnValue({ onAction: () => action } as never);
    const base = { bookId: 77, displayName: 'B', puzzleCount: 3, added: 0, changed: 0, removed: 0 };

    service.createCourse.and.returnValue(of({ ...base, status: 'unchanged' as const }));
    c.createCourse(c.ebook!);
    expect(show.calls.mostRecent().args[0]).toBe('ebooks.reader.courseUpToDate');
    expect(show.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ action: 'ebooks.reader.openCourse' }));
    expect(navigate).not.toHaveBeenCalled();
    action.next();
    expect(navigate).toHaveBeenCalledWith(['/courses', 77]);

    service.createCourse.and.returnValue(of({ ...base, status: 'updated' as const, added: 2, changed: 1 }));
    c.createCourse(c.ebook!);
    expect(show.calls.mostRecent().args[0]).toBe('ebooks.reader.courseUpdated');
    fixture.destroy();
  });

  // ── Design-Runde d3 ─────────────────────────────────────────────────────────────────────────
  it('d3-rk-leser-handy-kopfleiste-ueberlappt: am Handy belegt ⋮ die Breite der angedockten Kopfleiste — das Seitenfeld bricht in Zeile 2 um', () => {
    const css = compactCss(EbookReaderComponent);
    const mobile = css.slice(css.lastIndexOf('@media(max-width:599.98px)'));
    expect(mobile).toMatch(/body\.nav-docked[^{]*\.rd-more(\[[^\]]*\])?\{margin-right:var\(--rh-nav-w,96px\)/);
    // Nachgestellt bei 390 px mit 140 px breiter Kopfleiste: Titelzeile = Zurück | Titel | ⋮ + Rand, Seitenfeld darunter.
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:4px;width:390px;padding:4px 8px;box-sizing:border-box;--rh-nav-w:140px';
    bar.innerHTML = '<span style="order:-2;flex:none;width:40px;height:40px"></span>'
      + '<span style="order:-1;flex:1 1 calc(100% - 96px - var(--rh-nav-w));min-width:0;height:40px"></span>'
      + '<div class="pages" style="flex:none;width:110px;height:36px;margin-left:4px"></div>'
      + '<span style="order:-1;flex:none;width:40px;height:40px;margin-right:var(--rh-nav-w)"></span>';
    document.body.appendChild(bar);
    const navBottom = bar.getBoundingClientRect().top + 48;
    expect(bar.querySelector('.pages')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(navBottom);
    bar.remove();
  });

  it('UI-Sweep 29.10.: am Handy steht der Sprachschalter in der Titelzeile, nicht allein in einer dritten Zeile', () => {
    const css = compactCss(EbookReaderComponent);
    const mobile = css.slice(css.lastIndexOf('@media(max-width:599.98px)'));
    expect(mobile).toMatch(/\.rd-lang(\[[^\]]*\])?\{order:-1/);
    expect(mobile).toMatch(/body\.nav-docked[^{]*\.rd-toolbar(\[[^\]]*\])?:has\(\.rd-lang(\[[^\]]*\])?\)[^{]*\.rd-title(\[[^\]]*\])?\{flex-basis:calc\(100%-144px-var\(--rh-nav-w,96px\)\)/);
    // Nachgestellt bei 390 px, angedockt: Zurück | Titel | Sprache | ⋮ + Rand in EINER Zeile.
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:4px;width:390px;padding:4px 8px;box-sizing:border-box;--rh-nav-w:140px';
    bar.innerHTML = '<span style="order:-2;flex:none;width:40px;height:40px"></span>'
      + '<span style="order:-1;flex:1 1 calc(100% - 144px - var(--rh-nav-w));min-width:0;height:40px"></span>'
      + '<span class="lang" style="order:-1;flex:none;width:40px;height:40px"></span>'
      + '<span class="more" style="order:-1;flex:none;width:40px;height:40px;margin-right:var(--rh-nav-w)"></span>';
    document.body.appendChild(bar);
    const top = bar.querySelector('.more')!.getBoundingClientRect().top;
    expect(bar.querySelector('.lang')!.getBoundingClientRect().top).toBe(top);
    expect(bar.firstElementChild!.getBoundingClientRect().top).toBe(top);
    bar.remove();
  });

  it('d3-rk-diagram-subtitle-abgeschnitten: Zugrecht-Zeile im Brett-Kopf bricht um (≤ 2 Zeilen) statt das Herkunftssymbol mit „…“ abzuschneiden', () => {
    const css = compactCss(EbookReaderComponent);
    const side = css.match(/\.rd-side(\[[^\]]*\])?\{([^}]*)\}/)![2];
    expect(side).toContain('white-space:normal');
    expect(side).not.toContain('text-overflow:ellipsis');
    expect(side).not.toContain('nowrap');
  });

  // d4-rk-brett-kopf-punkt-umbruch / d4-rk-ebook-brett-kopf-zeile-punkt-umbruch: am Handy begann die zweite Zeile mit
  // „· Matt in 3“ (Text-Trenner vor der Bewertung). Jetzt eigene Teile im Muster `.rh-dots`: umgebrochen steht der Teil
  // bündig am Rand, sein Punkt liegt außerhalb und wird abgeschnitten.
  it('d4: Brett-Kopf ohne Text-Trenner; umgebrochen beginnt die zweite Zeile nicht mit „·“', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const c = fixture.componentInstance;
    c.diagrams.update(l => l.map(d => d.id === 11 ? { ...d, engineEval: 350, solutionCheck: 'engine' as const } : d));
    c.pick(11);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    const side = el.querySelector('.rd-panel-head .rd-side') as HTMLElement;
    expect(side.classList).toContain('rh-dots');
    const textNodes = Array.from(side.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent!.trim());
    expect(textNodes.join('')).not.toContain('·');
    const parts = Array.from(side.querySelectorAll(':scope > .rd-side-part')) as HTMLElement[];
    expect(parts.length).toBe(2);
    expect(parts[1].querySelector('.rd-sol-icon')).withContext('Symbol am letzten Teil').not.toBeNull();
    expect(getComputedStyle(parts[1], '::before').content).toContain('·');
    expect(getComputedStyle(parts[1], '::before').position).toBe('absolute');
    // Schmal nachgestellt: der zweite Teil bricht um, steht bündig links → sein Punkt liegt außerhalb und wird geclippt.
    side.style.width = '60px';
    expect(getComputedStyle(side).overflowX).toBe('clip');
    expect(parts[1].offsetTop).toBeGreaterThan(parts[0].offsetTop);
    expect(Math.round(parts[1].getBoundingClientRect().left - side.getBoundingClientRect().left)).toBe(0);
    el.remove();
    fixture.destroy();
  });

  // d9-rk-reader-titel-abgeschnitten: am Tablet (820 px, abgemeldet) blieben für den Titel ≈ 40 px („Pro…“). Unter 1100 px
  // stehen Zoom und „Inhalt“ im ⋮, der Titel behält eine Mindestbreite, die Leiste bricht notfalls um.
  it('d9: unter 1100 px Zoom/Inhalt im ⋮ statt in der Leiste, Titel mit Mindestbreite', async () => {
    const css = compactCss(EbookReaderComponent);
    expect(css).toMatch(/\.rd-more-narrow(\[[^\]]*\])?\{display:none/);
    const narrow = css.slice(css.indexOf('@media(max-width:1099.98px){'));
    expect(narrow).toMatch(/^@media\(max-width:1099\.98px\)\{\.rd-zoom(\[[^\]]*\])?,\.rd-toc(\[[^\]]*\])?\{display:none/);
    expect(narrow).toMatch(/\.rd-more-narrow(\[[^\]]*\])?\{display:flex/);
    const tablet = css.slice(css.indexOf('@media(max-width:1099.98px)and(min-width:600px)'));
    expect(tablet).toMatch(/\.rd-title(\[[^\]]*\])?\{min-width:min\(11rem,28vw\)/);
    expect(CSS.supports('min-width', 'min(11rem, 28vw)')).toBeTrue();

    const fixture = await make(book());
    const c = fixture.componentInstance;
    const el: HTMLElement = fixture.nativeElement;
    (el.querySelector('.rd-more') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container .rd-more-narrow'));
    expect(items.map(i => i.textContent!.replace(i.querySelector('mat-icon')!.textContent!, '').trim())).toEqual(['ebooks.reader.zoomOut', 'ebooks.reader.fitWidth', 'ebooks.reader.zoomIn']);
    expect(getComputedStyle(items[0]).display).toBe(window.innerWidth < 1100 ? 'flex' : 'none');
    c.appliedZoom.set(1.1);
    items[2].click();
    expect(c.zoom()).toBe(1.25);
    fixture.destroy();
  });

  it('d15: Brettspalte mit Weiterscroll-Schatten, den keine background-Kurzform löscht', async () => {
    const fixture = await make(book({ diagramState: 'done', diagramCount: 3 }));
    const panel = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.rd-panel')!;
    expect(panel.classList).toContain('rh-scroll-hint-y');
    const css = ((EbookReaderComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('').replace(/\s/g, '');
    expect(css).not.toMatch(/\.rd-panel(\[[^\]]*\])?\{[^}]*background:/);
    fixture.destroy();
  });

  it('d15: EPUB — Lesestand in der Schreibweise der Sprache; ⋮ → Inhalt ist am Handy eine Fläche (nav-main-menu/nav-submenu)', async () => {
    spyOn(EpubViewerComponent.prototype, 'ngAfterViewInit').and.resolveTo();
    const fixture = await make(book({ primaryFormat: 'epub', files: [{ id: 2, format: 'epub', fileName: 'b.epub', sizeBytes: 5 }] }));
    const c = fixture.componentInstance, el: HTMLElement = fixture.nativeElement;
    c.epubPercent.set(52);
    c.epubToc.set([{ label: 'Kapitel 1', href: 'k1' }]);
    const count = (lang: string) => { TestBed.inject(TranslateService).use(lang); fixture.detectChanges(); return el.querySelector('.rd-page-count')!.textContent; };
    expect(count('en')).toBe('52%');
    expect(count('de')).toBe('52\xa0%');
    el.querySelector<HTMLButtonElement>('.rd-more')!.click();
    fixture.detectChanges(); await fixture.whenStable();
    const container = TestBed.inject(OverlayContainer).getContainerElement();
    container.querySelector<HTMLButtonElement>('.nav-main-menu .rd-more-narrow')!.click();
    fixture.detectChanges(); await fixture.whenStable();
    expect(container.querySelector('.nav-submenu')!.textContent).toContain('Kapitel 1');
    fixture.destroy();
  });
});
