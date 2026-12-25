import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { EbookService, ebookDisplayTitle, ebookReadableLanguages, formatBytes } from './ebook.service';
import { READER_TOKEN_MIN_MS, coarseCfi, epubPageAt } from './ebook.service';

describe('EbookService', () => {
  let service: EbookService;
  let http: HttpTestingController;
  let user$: BehaviorSubject<{ userId: number; token?: string } | null>;

  beforeEach(() => {
    user$ = new BehaviorSubject<{ userId: number; token?: string } | null>(null);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: { currentUser$: user$ } }] });
    service = TestBed.inject(EbookService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('nach einem neuen Anmelde-Token (Passwortwechsel) wird ein neuer Datei-Ausweis geholt', () => {
    const flush = (token: string) => http.expectOne('/api/ebooks/access-token')
      .flush({ token, expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
    const got: string[] = [];
    user$.next({ userId: 7, token: 'alt' });
    service.accessToken().subscribe(t => got.push(t));
    flush('a');
    user$.next({ userId: 7, token: 'alt' });
    service.accessToken().subscribe(t => got.push(t));
    user$.next({ userId: 7, token: 'neu' });
    service.accessToken().subscribe(t => got.push(t));
    flush('b');
    expect(got).toEqual(['a', 'a', 'b']);
  });

  it('„Nicht erkanntes Diagramm?“ schickt Stelle und Antwort an /api/ebooks/{id}/missed-diagram', () => {
    service.reportMissedDiagram(42, 12, 0.25, 0.5, true).subscribe();
    const req = http.expectOne('/api/ebooks/42/missed-diagram');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ page: 12, x: 0.25, y: 0.5, isDiagram: true });
    req.flush(null);
  });

  it('EPUB: „Nicht erkanntes Diagramm?“ schickt Bildpfad und Kapitel statt Seite (Seite 0)', () => {
    service.reportMissedDiagram(42, 0, 0, 0, false, { ref: 'OEBPS/i/a.png', chapter: 'OEBPS/c3.xhtml' }).subscribe();
    const req = http.expectOne('/api/ebooks/42/missed-diagram');
    expect(req.request.body).toEqual({ page: 0, x: 0, y: 0, isDiagram: false, epubRef: 'OEBPS/i/a.png', epubChapter: 'OEBPS/c3.xhtml' });
    req.flush(null);
  });

  it('„Stellung korrigieren“ schickt PUT mit der FEN an …/diagrams/{id}/position', () => {
    service.correctDiagramPosition(42, 7, '4k3/8/8/8/8/8/8/4K3 b - - 0 1').subscribe();
    const req = http.expectOne('/api/ebooks/42/diagrams/7/position');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ fen: '4k3/8/8/8/8/8/8/4K3 b - - 0 1' });
    req.flush({});
  });

  it('„Als Kurs anlegen“ schickt POST an /api/ebooks/{id}/course', () => {
    let id = 0;
    service.createCourse(42).subscribe(c => id = c.bookId);
    const req = http.expectOne('/api/ebooks/42/course');
    expect(req.request.method).toBe('POST');
    req.flush({ bookId: 7, displayName: 'Awerbach' });
    expect(id).toBe(7);
  });

  it('0.896.0: lesbare Sprachen als Komma-Liste, leer/null schickt nichts', () => {
    service.list({ readable: ['de', 'en'] }).subscribe();
    expect(http.expectOne(r => r.url === '/api/ebooks').request.params.get('readable')).toBe('de,en');
    service.list({ readable: null }).subscribe();
    expect(http.expectOne(r => r.url === '/api/ebooks').request.params.has('readable')).toBeFalse();
  });

  it('0.896.0: eigene Sprache + Englisch; Anzeigetitel übersetzt nur fremdsprachige Bücher', () => {
    expect(ebookReadableLanguages('de')).toEqual(['de', 'en']);
    expect(ebookReadableLanguages('en')).toEqual(['en']);
    expect(ebookReadableLanguages(undefined)).toEqual(['en']);
    const ru = { title: 'Учебник', language: 'ru', translatedTitles: { en: 'Textbook' } };
    expect(ebookDisplayTitle(ru, 'de')).toBe('Textbook');
    expect(ebookDisplayTitle({ ...ru, translatedTitles: { en: 'Textbook', de: 'Lehrbuch' } }, 'de')).toBe('Lehrbuch');
    expect(ebookDisplayTitle({ ...ru, translatedTitles: {} }, 'de')).toBe('Учебник');
    expect(ebookDisplayTitle({ title: 'Schach', language: 'de', translatedTitles: { en: 'Chess' } }, 'de')).toBe('Schach');
    expect(ebookDisplayTitle({ title: 'Chess', language: 'en' }, 'de')).toBe('Chess');
  });

  it('schickt nur gesetzte Filter als Query', () => {
    service.list({ search: 'endgame', tag: 'Endspiel', mine: true, sort: 'recent', page: 2, language: 'unknown', translation: 'en' }).subscribe();
    const req = http.expectOne(r => r.url === '/api/ebooks');
    expect(req.request.params.get('language')).toBe('unknown');
    expect(req.request.params.get('translation')).toBe('en');
    expect(req.request.params.get('search')).toBe('endgame');
    expect(req.request.params.get('tag')).toBe('Endspiel');
    expect(req.request.params.get('mine')).toBe('true');
    expect(req.request.params.get('sort')).toBe('recent');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.has('pageSize')).toBeFalse();
    req.flush({ items: [], total: 0 });

    service.list().subscribe();
    expect(http.expectOne(r => r.url === '/api/ebooks').request.params.keys().length).toBe(0);
  });

  it('ohne Anmeldung (0.778.0): Ausweis wird bei An-/Abmelden vergessen, die Übernahme schickt die Kennung', () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'anon', expiresAt: later });
    service.accessToken().subscribe();
    http.expectNone('/api/ebooks/access-token');   // noch zwischengespeichert
    user$.next({ userId: 7 });                      // angemeldet → anderer Aufrufer
    let t = '';
    service.accessToken().subscribe(v => t = v);
    http.expectOne('/api/ebooks/access-token').flush({ token: 'user7', expiresAt: later });
    expect(t).toBe('user7');

    service.claimSession('0123456789abcdef0123456789abcdef').subscribe();
    const req = http.expectOne('/api/ebooks/claim-session');
    expect(req.request.body).toEqual({ sessionId: '0123456789abcdef0123456789abcdef' });
    req.flush({ claimed: 1 });
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'user7b', expiresAt: later });   // nach der Übernahme frisch
  });

  it('holt den Ausweis einmal und teilt ihn, bis er fast abgelaufen ist', () => {
    const seen: string[] = [];
    service.accessToken().subscribe(t => seen.push(t));
    service.accessToken().subscribe(t => seen.push(t));
    const req = http.expectOne('/api/ebooks/access-token');
    req.flush({ token: 'abc', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(seen).toEqual(['abc', 'abc']);

    service.accessToken().subscribe(t => seen.push(t));
    http.expectNone('/api/ebooks/access-token');
    expect(seen.length).toBe(3);

    service.forgetToken();
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'neu', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  });

  it('holt einen neuen Ausweis, wenn der alte kurz vor dem Ablauf steht', () => {
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'alt', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'neu', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  });

  it('der Leser verlangt große Restlaufzeit: 10 min Rest → neuer Ausweis, die Liste nimmt den alten weiter (F2-005)', () => {
    service.accessToken().subscribe();
    http.expectOne('/api/ebooks/access-token').flush({ token: 'alt', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    service.accessToken().subscribe();
    http.expectNone('/api/ebooks/access-token');
    let t = '';
    service.accessToken(READER_TOKEN_MIN_MS).subscribe(v => t = v);
    http.expectOne('/api/ebooks/access-token').flush({ token: 'neu', expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString() });
    expect(t).toBe('neu');
  });

  it('baut Datei- und Titelbild-Adressen mit dem Ausweis', () => {
    expect(service.fileUrl(7, 'a b')).toBe('/api/ebooks/7/file?t=a%20b');
    expect(service.fileUrl(7, 'x', { fileId: 3, download: true })).toBe('/api/ebooks/7/file?t=x&fileId=3&download=true');
    expect(service.coverUrl(7, 'x', 'v1')).toBe('/api/ebooks/7/cover?t=x&v=v1');
    expect(service.epubBaseUrl(7, 'a/b')).toBe('/api/ebooks/7/epub/a%2Fb/');
  });

  it('lädt als Multipart mit Metadaten als CSV hoch', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'buch.pdf', { type: 'application/pdf' });
    service.upload(file, { title: 'T', tags: ['a', 'b'], groupIds: [1, 2], year: 2001 }).subscribe();
    const req = http.expectOne('/api/ebooks');
    const body = req.request.body as FormData;
    expect(body.get('title')).toBe('T');
    expect(body.get('tags')).toBe('a,b');
    expect(body.get('groupIds')).toBe('1,2');
    expect(body.get('year')).toBe('2001');
    expect((body.get('file') as File).name).toBe('buch.pdf');
    expect(req.request.reportProgress).toBeTrue();
    req.flush({});
  });

  it('formatBytes rundet lesbar', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1_500)).toBe('1.5 kB');
    // Binär (c2-eb-upload-limit-315-300): 300 MiB = die Server-Grenze = „300 MB“, nicht „315 MB“.
    expect(formatBytes(300 * 1024 * 1024)).toBe('300 MB');
    expect(formatBytes(25_000_000)).toBe('24 MB');
    expect(formatBytes(1023)).toBe('1,023 B');
    expect(formatBytes(1_470_585_020)).toBe('1.4 GB');
    expect(formatBytes(-1)).toBe('');
  });

  it('epubPageAt: Druckseite aus dem letzten Seitenanker davor (Absatz-Id oder Seitenbild), echte EPUBs ohne Anker → null', () => {
    const doc = document.implementation.createHTMLDocument('ch');
    doc.body.innerHTML = '<p id="p14">a</p><p>b</p><figure><img id="i" src="../images/p0015-2.svg"></figure>'
      + '<p id="x">c</p><p id="p16">d <b id="in">e</b></p>';
    expect(epubPageAt(doc.querySelector('p:nth-child(2)')!)).toBe(14);
    expect(epubPageAt(doc.getElementById('x')!)).toBe(15);
    expect(epubPageAt(doc.getElementById('in')!)).toBe(16);
    const plain = document.implementation.createHTMLDocument('ch');
    plain.body.innerHTML = '<p id="t">Text</p>';
    expect(epubPageAt(plain.getElementById('t')!)).toBeNull();
  });

  it('coarseCfi: Zeichenversatz weg, Element bleibt (Wechsel Original ↔ Übersetzung)', () => {
    expect(coarseCfi('epubcfi(/6/14!/4/2/1:120)')).toBe('epubcfi(/6/14!/4/2/1)');
    expect(coarseCfi('epubcfi(/6/14!/4,/2/1:0,/2/1:5)')).toBe('epubcfi(/6/14!/4)');
    expect(coarseCfi('epubcfi(/6/14!/4/2)')).toBe('epubcfi(/6/14!/4/2)');
    expect(coarseCfi(null)).toBeNull();
  });

  it('Übersetzung: Adressen des übersetzten EPUB (Datei + als Ordner)', () => {
    const svc = service;
    expect(svc.translatedFileUrl(3, 'en', 'a b')).toBe('/api/ebooks/3/translations/en/file?t=a%20b');
    expect(svc.translatedFileUrl(3, 'en', 't', true)).toBe('/api/ebooks/3/translations/en/file?t=t&download=true');
    expect(svc.translatedEpubBaseUrl(3, 'en', 't')).toBe('/api/ebooks/3/translations/en/epub/t/');
  });
});
