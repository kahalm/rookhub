import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { compactMoveTables, EpubViewerComponent, epubImagePath, expandSelfClosing, patchHtmlRequests, SWIPE_MIN_PX, swipeDirection } from './epub-viewer.component';
import { setEinkActive } from '../../core/eink';

const BASE = 'http://rh.test/api/ebooks/9/epub/tok/';

describe('epubImagePath', () => {
  const none = new Map<string, string>();

  it('Ordner: relative Bildadresse gegen das Kapitel auflösen und die Buch-Basis abschneiden', () => {
    expect(epubImagePath('../Images/d1.png', BASE + 'OEBPS/Text/ch1.xhtml', BASE, none)).toBe('OEBPS/Images/d1.png');
    expect(epubImagePath('img/Board%201.png?x=1#f', BASE + 'OEBPS/ch.xhtml', BASE, none)).toBe('OEBPS/img/Board 1.png');
    expect(epubImagePath(BASE + 'OEBPS/images/img_p17-1.jpg', BASE + 'OEBPS/ch.xhtml', BASE, none)).toBe('OEBPS/images/img_p17-1.jpg');
  });

  it('Archiv: blob:-URL über die Ersetzungs-Tabelle; ohne Basis bleibt der rohe Pfad', () => {
    const blobs = new Map([['blob:http://rh.test/abc', '/OEBPS/images/d2.png']]);
    expect(epubImagePath('blob:http://rh.test/abc', 'about:blank', null, blobs)).toBe('OEBPS/images/d2.png');
    expect(epubImagePath('/OEBPS/images/d3.png', 'about:blank', null, none)).toBe('OEBPS/images/d3.png');
    // Fremde Adresse (nicht unter der Basis): roh, der Dateiname-Rückfall greift danach.
    expect(epubImagePath('http://elsewhere/x/d4.png', BASE + 'OEBPS/ch.xhtml', BASE, none)).toBe('http://elsewhere/x/d4.png');
  });
});

describe('expandSelfClosing', () => {
  it('writes out empty non-void elements so the HTML parser does not nest the rest of the chapter in them', () => {
    // „50 Chess Traps in the Opening“ (Scribd-Umwandlung, 0.867.1): Trennlinie als <div …/>, sonst alles in einer 6-%-Spalte.
    const html = '<div style="border-top: 1px solid; width: 6.25%;" id="b4" /><p>Text</p><div class="spacer spacer-100"/>';
    expect(expandSelfClosing(html)).toBe(
      '<div style="border-top: 1px solid; width: 6.25%;" id="b4"></div><p>Text</p><div class="spacer spacer-100"></div>');
    const doc = new DOMParser().parseFromString(expandSelfClosing(html), 'text/html');
    expect(doc.querySelector('#b4')!.children.length).toBe(0);
  });

  it('keeps void elements and attribute values containing slashes', () => {
    expect(expandSelfClosing('<img src="../Images/a.png" alt="x/y"/><br/>')).toBe('<img src="../Images/a.png" alt="x/y"/><br/>');
    expect(expandSelfClosing('<a href="x/y.html"/>')).toBe('<a href="x/y.html"></a>');
  });
});

describe('compactMoveTables', () => {
  const doc = (body: string) => new DOMParser().parseFromString(`<html><head></head><body>${body}</body></html>`, 'text/html');
  const wide = 'style="width: 100%; margin: 5% auto"';

  it('marks move rows (number, White, Black) and adds the style once', () => {
    const d = doc(`<table ${wide}><tr><td>4</td><td>Nxe5</td><td>Nxe5</td></tr></table>`
      + `<table ${wide}><tr><td>6</td><td>…</td><td>Qf6?</td></tr></table>`);
    expect(compactMoveTables(d)).toBe(2);
    expect(compactMoveTables(d)).toBe(2);
    expect(d.querySelectorAll('table.rh-moves').length).toBe(2);
    expect(d.querySelectorAll('#rh-moves-style').length).toBe(1);
  });

  it('leaves tables with images or longer text alone (rating boxes, layouts)', () => {
    const d = doc(`<table ${wide}><tr><td>Soundness rating <img src="star.png"></td></tr></table>`
      + `<table><tr><td>Position after 6 Qxf3 White has sacrificed a piece</td></tr></table>`);
    expect(compactMoveTables(d)).toBe(0);
    expect(d.querySelector('table.rh-moves')).toBeNull();
    expect(d.getElementById('rh-moves-style')).toBeNull();
  });

  it('counts figurine images next to the move text, but not image-only cells (board tiles, pictures)', () => {
    const d = doc(`<table width="50%"><tr><td><em>1</em></td><td><strong>d4</strong></td><td><img src="hars.jpg"><strong>f6</strong></td></tr></table>`
      + `<table><tr><td><img src="a8.png"></td><td><img src="b8.png"></td></tr></table>`
      + `<table><tr><td><img src="diagram.png"></td></tr><tr><td>12</td></tr></table>`);
    expect(compactMoveTables(d)).toBe(1);
    expect(d.querySelectorAll('table.rh-moves').length).toBe(1);
    expect(d.querySelector('table.rh-moves img')?.getAttribute('src')).toBe('hars.jpg');
  });
});

describe('patchHtmlRequests', () => {
  const chapter = '<html><body><div id="b4" style="width: 6.25%" /><p id="t">Text</p></body></html>';

  it('archive mode: .html chapters are parsed with empty elements written out, other files go to the original request', async () => {
    const other = jasmine.createSpy('request').and.resolveTo('xml');
    const archive = { request: other, getText: jasmine.createSpy('getText').and.resolveTo(chapter) };
    const book: Parameters<typeof patchHtmlRequests>[0] = { archive };
    patchHtmlRequests(book);
    const doc = await book.archive!.request('/OEBPS/Text/chapter0007.html') as Document;
    expect(doc.querySelector('#b4')!.children.length).toBe(0);   // der Absatz steht neben, nicht im 6-%-div
    expect(doc.querySelector('#t')!.parentElement!.tagName).toBe('BODY');
    expect(await book.archive!.request('/OEBPS/content.opf')).toBe('xml');
    expect(other).toHaveBeenCalledOnceWith('/OEBPS/content.opf', undefined);
  });

  it('directory mode: .html chapters are fetched and fixed, .xhtml and other types use the original request', async () => {
    const orig = jasmine.createSpy('request').and.resolveTo('orig');
    spyOn(window, 'fetch').and.resolveTo(new Response(chapter));
    const book: Parameters<typeof patchHtmlRequests>[0] = { request: orig };
    patchHtmlRequests(book);
    const doc = await book.request!('https://x/epub/OEBPS/Text/c.html', null) as Document;
    expect(doc.querySelector('#b4')!.children.length).toBe(0);
    expect(await book.request!('https://x/epub/OEBPS/Text/c.xhtml', null)).toBe('orig');
    expect(await book.request!('https://x/epub/book.epub', 'binary')).toBe('orig');
    expect(window.fetch).toHaveBeenCalledTimes(1);
  });

  it('directory mode: 401/403 eines Eintrags meldet onDenied und wirft weiter, andere Fehler nicht (GL-FE2-02)', async () => {
    const orig = jasmine.createSpy('request').and.callFake((url: string) =>
      Promise.reject({ status: url.includes('forbidden') ? 403 : 404 }));
    spyOn(window, 'fetch').and.callFake(async (u: RequestInfo | URL) =>
      new Response('nope', { status: String(u).includes('gone') ? 404 : 401 }));
    const denied: number[] = [];
    const book: Parameters<typeof patchHtmlRequests>[0] = { request: orig };
    patchHtmlRequests(book, s => denied.push(s));
    await expectAsync(book.request!('https://x/epub/OEBPS/Text/c.html', null)).toBeRejectedWithError('HTTP 401');
    await expectAsync(book.request!('https://x/epub/OEBPS/Text/gone.html', null)).toBeRejectedWithError('HTTP 404');
    await expectAsync(book.request!('https://x/epub/OEBPS/Text/forbidden.xhtml', null)).toBeRejected();
    await expectAsync(book.request!('https://x/epub/OEBPS/Text/missing.xhtml', null)).toBeRejected();
    expect(denied).toEqual([401, 403]);
  });
});

describe('EpubViewerComponent', () => {
  function make(dirSrc: string | null) {
    TestBed.configureTestingModule({ imports: [EpubViewerComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const fixture = TestBed.createComponent(EpubViewerComponent);
    const c = fixture.componentInstance;
    c.src = '/api/ebooks/9/file?t=tok';
    c.dirSrc = dirSrc;
    return c;
  }

  function fakeBook(open: () => Promise<unknown>) {
    return { open: jasmine.createSpy('open').and.callFake(open), destroy: jasmine.createSpy('destroy') };
  }

  it('Mausrad blättert seitenweise — kleine Schritte sammeln, dann kurze Pause gegen Doppelblättern', () => {
    const c = make(null);
    const next = spyOn(c, 'next');
    const prev = spyOn(c, 'prev');
    let now = 10_000;
    spyOn(Date, 'now').and.callFake(() => now);
    const wheel = (dy: number, mode = 0) => c.onWheel(new WheelEvent('wheel', { deltaY: dy, deltaMode: mode }));
    wheel(15); wheel(15);
    expect(next).not.toHaveBeenCalled();          // 30 px (Touchpad): noch kein Umblättern
    wheel(20);
    expect(next).toHaveBeenCalledTimes(1);        // 50 px
    now += 100; wheel(200);
    expect(next).toHaveBeenCalledTimes(1);        // Pause läuft noch
    now += 400; wheel(-3, 1);                     // 3 Zeilen hoch (Firefox)
    expect(prev).toHaveBeenCalledTimes(1);
  });

  it('Wischen im Kapitel (iframe) blättert: links = weiter, rechts = zurück; kurz oder senkrecht nicht; fließend nicht', () => {
    const c = make(null);
    const hooks: ((x: { document: Document }) => void)[] = [];
    const rendition = {
      themes: { default: () => {}, fontSize: () => {} },
      hooks: { content: { register: (f: (x: { document: Document }) => void) => hooks.push(f) } }, on: () => {},
    };
    (c as unknown as { createRendition(b: unknown): unknown }).createRendition.call(c, { renderTo: () => rendition });
    const doc = document.implementation.createHTMLDocument('ch');
    hooks.forEach(h => h({ document: doc }));
    const next = spyOn(c, 'next'), prev = spyOn(c, 'prev');
    const swipe = (x0: number, y0: number, x1: number, y1: number) => {
      const touch = (x: number, y: number) => new Touch({ identifier: 1, target: doc.body, clientX: x, clientY: y });
      doc.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(x0, y0)], changedTouches: [touch(x0, y0)] }));
      doc.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(x1, y1)] }));
    };
    swipe(300, 200, 150, 210);
    expect(next).toHaveBeenCalledTimes(1);
    swipe(100, 200, 260, 190);
    expect(prev).toHaveBeenCalledTimes(1);
    swipe(300, 200, 270, 200);            // zu kurz: Tipp
    swipe(300, 100, 220, 300);            // eher senkrecht
    expect(next).toHaveBeenCalledTimes(1);
    expect(prev).toHaveBeenCalledTimes(1);
    c.layout = 'scroll';
    swipe(300, 200, 100, 200);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('swipeDirection: Schwelle und Richtung', () => {
    expect(swipeDirection({ x: 200, y: 0 }, { x: 200 - SWIPE_MIN_PX, y: 0 })).toBe(1);
    expect(swipeDirection({ x: 0, y: 0 }, { x: SWIPE_MIN_PX, y: 10 })).toBe(-1);
    expect(swipeDirection({ x: 0, y: 0 }, { x: SWIPE_MIN_PX - 1, y: 0 })).toBe(0);
    expect(swipeDirection({ x: 0, y: 0 }, { x: 60, y: 60 })).toBe(0);
  });

  it('Darstellung (0.791.0): „Seite“ = paginiert eine Spalte, „Fließend“ = scrollen; Schriftgröße als Prozent; fließend blättert das Rad nicht', () => {
    const c = make(null);
    const made: Record<string, unknown>[] = [];
    const fontSizes: string[] = [];
    const rendition = {
      themes: { default: () => {}, fontSize: (s: string) => fontSizes.push(s) },
      hooks: { content: { register: () => {} } }, on: () => {},
    };
    const book = { renderTo: (_el: HTMLElement, o: Record<string, unknown>) => { made.push(o); return rendition; } };
    const create = (c as unknown as { createRendition(b: unknown): unknown }).createRendition.bind(c);
    c.fontScale = 125;
    create(book);
    expect(made[0]).toEqual(jasmine.objectContaining({ flow: 'paginated', spread: 'none' }));
    expect(fontSizes).toEqual(['125%']);
    c.layout = 'scroll';
    create(book);
    expect(made[1]).toEqual(jasmine.objectContaining({ flow: 'scrolled', manager: 'continuous' }));
    const next = spyOn(c, 'next');
    c.onWheel(new WheelEvent('wheel', { deltaY: 300 }));
    expect(next).not.toHaveBeenCalled();
  });

  it('Anteil erst nach dem Vermessen (auch währenddessen null), danach wird die Stelle einmal nachgemeldet', async () => {
    const c = make(null);
    let relocated!: (loc: unknown) => void, done!: () => void, parsed = 0;
    const at = { start: { cfi: 'epubcfi(/6/8!/4/2)', percentage: 0, index: 3 } };
    const rendition = {
      themes: { default: () => {}, fontSize: () => {} }, hooks: { content: { register: () => {} } },
      on: (event: string, cb: (loc: unknown) => void) => { if (event === 'relocated') relocated = cb; }, currentLocation: () => at,
    };
    const book = { renderTo: () => rendition, locations: { length: () => parsed, percentageFromCfi: () => parsed ? 0.6 : 0,
      generate: () => new Promise<void>(r => done = r) } };
    const inner = c as unknown as { createRendition(b: unknown): unknown; measure(b: unknown): Promise<void>; reportMeasured(b: unknown): void };
    const got: (number | null)[] = [];
    c.located.subscribe(l => got.push(l.fraction));
    inner.createRendition(book);
    relocated(at);
    const measuring = inner.measure(book).then(() => inner.reportMeasured(book));
    parsed = 5;
    relocated(at);
    expect(got).toEqual([null, null]);
    done();
    await measuring;
    expect(got).toEqual([null, null, 0.6]);
  });

  // GL-FE2-02: epub.js verschluckt Kapitel-Ladefehler beim Blättern (next()/prev() lösen auf) — der Viewer muss die
  // Ablehnung im eigenen Abruf-Wrapper sehen. Echter Ablauf: Ordner-Modus öffnen, danach liefert der Server 401.
  it('Ordner-Modus: abgelaufener Ausweis (401 beim Kapitel-Abruf) nach dem Öffnen → pageFailed, einmal je Viewer', async () => {
    const c = make('/api/ebooks/9/epub/tok/');
    let book: { request?: (url: string, type?: string | null) => Promise<unknown> } = {};
    const ePub = () => {
      book = { ...fakeBook(() => Promise.resolve()), request: () => Promise.resolve('orig') } as typeof book;
      return book;
    };
    const opened = await (c as unknown as { openBook(f: unknown): Promise<unknown> }).openBook(ePub);
    expect(opened).toBe(book);
    spyOn(window, 'fetch').and.resolveTo(new Response('unauthorized', { status: 401 }));
    const seen: unknown[] = [];
    c.pageFailed.subscribe(e => seen.push(e));

    await expectAsync(book.request!('http://rh.test/api/ebooks/9/epub/tok/OEBPS/c1.html', null)).toBeRejected();
    expect(seen).toEqual([]);                        // noch beim Öffnen: dort gilt `failed`, nicht pageFailed

    c.loading.set(false);
    await expectAsync(book.request!('http://rh.test/api/ebooks/9/epub/tok/OEBPS/c2.html', null)).toBeRejected();
    await expectAsync(book.request!('http://rh.test/api/ebooks/9/epub/tok/OEBPS/c3.html', null)).toBeRejected();
    expect(seen).toEqual([{ status: 401 }]);         // einmal — der Leser baut danach einen neuen Viewer
  });

  it('Blättern scheitert (Kapitel nicht ladbar): pageFailed statt still (F2-005)', async () => {
    const c = make(null);
    (c as unknown as { rendition: unknown }).rendition = { next: () => Promise.reject({ status: 401 }), prev: () => Promise.resolve() };
    const seen: unknown[] = [];
    c.pageFailed.subscribe(e => seen.push(e));
    c.prev();
    c.next();
    await new Promise(r => setTimeout(r));
    expect(seen).toEqual([{ status: 401 }]);
  });

  it('Größenänderung des Bereichs (Brett-Spalte gezogen) misst epub.js neu — nicht beim ersten Messen, nicht ohne Änderung', () => {
    const c = make(null);
    const resize = jasmine.createSpy('resize');
    (c as unknown as { rendition: unknown }).rendition = { resize };
    spyOn(window, 'requestAnimationFrame').and.callFake((f: FrameRequestCallback) => { f(0); return 1; });
    const area = (c as unknown as { area: { nativeElement: HTMLElement } }).area.nativeElement;
    let w = 800;
    spyOnProperty(area, 'clientWidth').and.callFake(() => w);
    spyOnProperty(area, 'clientHeight').and.returnValue(600);
    c.onAreaResize();
    expect(resize).not.toHaveBeenCalled();             // Aufbau
    c.onAreaResize();
    expect(resize).not.toHaveBeenCalled();             // keine Änderung
    w = 520;
    c.onAreaResize();
    expect(resize).toHaveBeenCalledOnceWith(520, 600);
  });

  it('öffnet als Ordner (absolute Basis, ohne Ersetzungen) und lädt das Archiv NICHT', async () => {
    const c = make('/api/ebooks/9/epub/tok/');
    const book = fakeBook(() => Promise.resolve());
    const ePub = jasmine.createSpy('ePub').and.returnValue(book);
    const fetchSpy = spyOn(window, 'fetch');
    const result = await c.openBook(ePub as never);
    expect(result as unknown).toBe(book);
    expect(ePub).toHaveBeenCalledOnceWith({ replacements: 'none' });
    expect(book.open).toHaveBeenCalledOnceWith(new URL('/api/ebooks/9/epub/tok/', document.baseURI).href, 'directory');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fällt aufs ganze Archiv zurück, wenn das Öffnen als Ordner scheitert', async () => {
    const c = make('/api/ebooks/9/epub/tok/');
    const dirBook = fakeBook(() => Promise.reject(new Error('404')));
    const archiveBook = { destroy: () => {} };
    const ePub = jasmine.createSpy('ePub').and.returnValues(dirBook, archiveBook);
    const data = new ArrayBuffer(4);
    spyOn(window, 'fetch').and.resolveTo(new Response(data));
    const result = await c.openBook(ePub as never);
    expect(result as unknown).toBe(archiveBook);
    expect(dirBook.destroy).toHaveBeenCalled();
    expect(ePub.calls.mostRecent().args[0]).toEqual(jasmine.any(ArrayBuffer));
    expect(window.fetch).toHaveBeenCalledWith('/api/ebooks/9/file?t=tok', { credentials: 'same-origin' });
  });

  it('ohne dirSrc wie bisher das Archiv', async () => {
    const c = make(null);
    const ePub = jasmine.createSpy('ePub').and.returnValue({});
    spyOn(window, 'fetch').and.resolveTo(new Response(new ArrayBuffer(2)));
    await c.openBook(ePub as never);
    expect(ePub).toHaveBeenCalledOnceWith(jasmine.any(ArrayBuffer));
  });

  it('markiert im Ordner-Modus die Diagrammbilder (relativ zum Kapitel) und meldet den Doppelklick', async () => {
    const c = make(BASE);
    await c.openBook(jasmine.createSpy('ePub').and.returnValue(fakeBook(() => Promise.resolve())) as never);
    c.images = [{ id: 21, chapter: 4, ref: 'OEBPS/Images/d1.png' }, { id: 22, chapter: 4, ref: 'OEBPS/other/d2.png' }];
    c.activeImage = 21;
    const doc = document.implementation.createHTMLDocument('ch');
    const base = doc.createElement('base');
    base.href = BASE + 'OEBPS/Text/ch1.xhtml';
    doc.head.appendChild(base);
    doc.body.innerHTML = '<img id="a" src="../Images/d1.png"><img id="b" src="../Images/plain.png"><img id="c" src="../x/d2.png">';
    (c as unknown as { markImages(x: { document: Document }): void }).markImages({ document: doc });

    const a = doc.getElementById('a')!;
    expect(a.classList).toContain('rh-diagram');
    expect(a.classList).toContain('rh-diagram--active');
    expect(a.getAttribute('data-rh-ref')).toBe('OEBPS/Images/d1.png');
    expect(doc.getElementById('b')!.classList).not.toContain('rh-diagram');
    // Pfad passt nicht exakt, Dateiname eindeutig → Rückfall über den Namen.
    expect(doc.getElementById('c')!.getAttribute('data-rh-ref')).toBe('OEBPS/other/d2.png');

    const picked: number[] = [];
    c.imagePick.subscribe(id => picked.push(id));
    a.dispatchEvent(new MouseEvent('dblclick'));
    expect(picked).toEqual([21]);
  });

  it('E-Ink-Modus: Kapitel-Dokument bekommt die Klasse eink und die Regel ohne Dauerrahmen', async () => {
    const c = make(BASE);
    await c.openBook(jasmine.createSpy('ePub').and.returnValue(fakeBook(() => Promise.resolve())) as never);
    c.images = [{ id: 21, chapter: 4, ref: 'OEBPS/Images/d1.png' }];
    const mark = (doc: Document) => (c as unknown as { markImages(x: { document: Document }): void }).markImages({ document: doc });
    setEinkActive(true);
    try {
      const doc = document.implementation.createHTMLDocument('ch');
      mark(doc);
      expect(doc.documentElement.classList).toContain('eink');
      expect(doc.getElementById('rh-diagram-style')!.textContent).toContain('html.eink .rh-diagram:not(.rh-diagram--active)');
    } finally { setEinkActive(false); }
    const plain = document.implementation.createHTMLDocument('ch2');
    mark(plain);
    expect(plain.documentElement.classList).not.toContain('eink');
  });

  it('Doppelklick auf ein Bild OHNE erkanntes Diagramm oder auf Text meldet die Stelle (Bildpfad + Kapitel), erkannte nicht', async () => {
    const c = make(BASE);
    await c.openBook(jasmine.createSpy('ePub').and.returnValue(fakeBook(() => Promise.resolve())) as never);
    (c as unknown as { book: unknown }).book = { spine: { get: (i: number) => ({ href: `OEBPS/Text/ch${i + 1}.xhtml` }) } };
    c.images = [{ id: 21, chapter: 3, ref: 'OEBPS/Images/d1.png' }];
    const doc = document.implementation.createHTMLDocument('ch');
    const base = doc.createElement('base');
    base.href = BASE + 'OEBPS/Text/ch3.xhtml';
    doc.head.appendChild(base);
    doc.body.innerHTML = '<img id="a" src="../Images/d1.png"><img id="b" src="../Images/plain.png"><p id="t">Text</p>';
    const contents = { document: doc, sectionIndex: 2 };
    const host = c as unknown as { markImages(x: unknown): void; listenMissed(x: unknown): void };
    host.markImages(contents);
    host.listenMissed(contents);
    host.listenMissed(contents);   // zweimal registriert = trotzdem ein Handler

    const spots: unknown[] = [];
    c.missedPick.subscribe(s => spots.push(s));
    doc.getElementById('a')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    doc.getElementById('b')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    doc.getElementById('t')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(spots).toEqual([
      { ref: 'OEBPS/Images/plain.png', chapter: 'OEBPS/Text/ch3.xhtml', page: null },
      { ref: null, chapter: 'OEBPS/Text/ch3.xhtml', page: null },
    ]);
  });

  it('findet Kapitel mit kodierten Leerzeichen/Klammern im Inhaltsverzeichnis (0.803.6)', () => {
    const hrefs = ['titlepage.xhtml', '5_Chapter 1 (1)_converted.html', '6_Chapter 1 (2)_converted.html'];
    const book = { spine: { get: (i: number) => (i < hrefs.length ? { href: hrefs[i] } : null) } };
    expect(EpubViewerComponent.spineHref(book, '6_Chapter%201%20%282%29_converted.html#x')).toBe('6_Chapter 1 (2)_converted.html#x');
    expect(EpubViewerComponent.spineHref(book, 'fehlt.html')).toBeNull();
  });

  it('Fließend: entfernt keine Kapitel mehr beim Scrollen (kein Rücksprung, 0.806.2)', async () => {
    let trimmed = 0;
    const r = { manager: { trim: () => { trimmed++; return Promise.resolve(); } } };
    EpubViewerComponent.keepViews(r);
    await r.manager.trim();
    expect(trimmed).toBe(0);
    expect(() => EpubViewerComponent.keepViews({})).not.toThrow();
  });
});

/** Mit dem echten epub.js: ein Kapitel wird verworfen, während es noch lädt (User 07.12.2026, #1471). */
describe('EpubViewerComponent: verworfenes Kapitel blockiert den Leser nicht', () => {
  interface Opened {
    rendition: { display(t?: string): Promise<unknown>; next(): Promise<unknown>; resize(w: number, h: number): void; destroy(): void };
    host: HTMLElement;
    release: () => void;
    requested: string[];
    shown: () => (string | undefined)[];
  }
  let opened: Opened | null = null;

  const until = async (cond: () => boolean): Promise<boolean> => {
    for (let i = 0; i < 150 && !cond(); i++) await new Promise(r => setTimeout(r, 20));
    return cond();
  };

  /** Buch mit sechs Kapiteln; `slow` antwortet erst nach `release()`. */
  async function open(layout: 'pages' | 'scroll', slow: string): Promise<Opened> {
    const ids = [1, 2, 3, 4, 5, 6];
    const files: Record<string, string> = {
      'container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      'b.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata/><manifest>'
        + ids.map(i => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')
        + '</manifest><spine>' + ids.map(i => `<itemref idref="c${i}"/>`).join('') + '</spine></package>',
    };
    ids.forEach(i => files[`c${i}.xhtml`] =
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${i}</title></head><body><p style="height:${layout === 'scroll' ? 1500 : 50}px">Kapitel ${i}</p></body></html>`);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(r => { release = r; });
    const requested: string[] = [];
    const request = async (url: string): Promise<Document> => {
      const name = url.split('/').pop()!;
      requested.push(name);
      if (name === slow) await gate;
      if (!files[name]) throw new Error('404 ' + name);
      return new DOMParser().parseFromString(files[name], name.endsWith('.xhtml') ? 'application/xhtml+xml' : 'application/xml');
    };
    const ePub = (await import('epubjs')).default as unknown as (o: Record<string, unknown>) => { open(u: string, w: string): Promise<unknown> };
    const book = ePub({ replacements: 'none', requestMethod: request });
    await book.open(BASE, 'directory');

    TestBed.configureTestingModule({ imports: [EpubViewerComponent], providers: [provideTranslateService()] });
    TestBed.overrideComponent(EpubViewerComponent, { set: { template: '<div #area style="width:400px;height:300px"></div>' } });
    const f = TestBed.createComponent(EpubViewerComponent);
    f.componentInstance.layout = layout;
    document.body.appendChild(f.nativeElement);
    const host = f.nativeElement as HTMLElement;
    const rendition = (f.componentInstance as unknown as { createRendition(b: unknown): Opened['rendition'] }).createRendition(book);
    const shown = () => Array.from(host.querySelectorAll('iframe')).map(i => i.contentDocument?.querySelector('p')?.textContent ?? undefined);
    return opened = { rendition, host, release, requested, shown };
  }

  afterEach(() => { opened?.release(); try { opened?.rendition.destroy(); } catch { /* halb offen */ } opened?.host.remove(); opened = null; });

  it('Fließend: nach einem Sprung mitten im Nachladen kommt das nächste Kapitel beim Scrollen weiter nach', async () => {
    const o = await open('scroll', 'c1.xhtml');
    void o.rendition.display('c2.xhtml');                            // lädt davor c1 nach …
    expect(await until(() => o.requested.includes('c1.xhtml'))).toBeTrue();
    void o.rendition.display('c5.xhtml');                            // … und wird dabei verworfen
    expect(await until(() => o.shown().includes('Kapitel 5'))).toBeTrue();
    o.release();
    const box = o.host.querySelector('.epub-container')!;
    expect(await until(() => { box.scrollTop = box.scrollHeight; return o.shown().includes('Kapitel 6'); })).toBeTrue();
  });

  // epub.js scrollt selbst und übersprang danach das nächste Ereignis, auch wenn es vom Leser kam (08.12.2026).
  for (const [name, own] of [['im selben Bild wie der Leser', -10], ['ohne Bewegung', 0]] as const) {
    it(`Fließend: epub.js scrollt selbst (${name}) — ein Sprung des Lesers ans Kapitelende lädt trotzdem das nächste`, async () => {
      const o = await open('scroll', '');
      await o.rendition.display('c5.xhtml');                         // fertig samt Nachbarkapitel, nichts lädt mehr
      const box = o.host.querySelector('.epub-container')!;
      expect(o.shown()).not.toContain('Kapitel 6');
      (o.rendition as unknown as { manager: { scrollTo(x: number, y: number, silent: boolean): void } }).manager.scrollTo(0, box.scrollTop + own, true);
      box.scrollTop = box.scrollHeight;                              // genau EIN Ereignis, danach keines mehr
      expect(await until(() => o.shown().includes('Kapitel 6'))).toBeTrue();
    });
  }

  /** Abstand des Kapitels (Text `Kapitel n`) vom oberen Rand des Lesers. */
  const offsetOf = (o: Opened, n: number) => {
    const frame = Array.from(o.host.querySelectorAll('iframe')).find(f => f.contentDocument?.querySelector('p')?.textContent === `Kapitel ${n}`)!;
    return frame.getBoundingClientRect().top - o.host.querySelector('.epub-container')!.getBoundingClientRect().top;
  };

  it('Fließend: ein Sprung landet am Anfang des Kapitels, nicht an seinem Ende (doppelt ausgeglichen)', async () => {
    const o = await open('scroll', '');
    await o.rendition.display('c5.xhtml');
    await new Promise(r => setTimeout(r, 100));                      // ein paar Bilder: so lange gleicht der Browser aus
    expect(Math.abs(offsetOf(o, 5))).toBeLessThan(2);
  });

  it('Fließend: wird das Kapitel über dem Fenster nachträglich höher, bleibt die gelesene Stelle stehen', async () => {
    const o = await open('scroll', '');
    await o.rendition.display('c1.xhtml');
    const box = o.host.querySelector('.epub-container')!;
    expect(await until(() => { box.scrollTop = box.scrollHeight; return o.shown().includes('Kapitel 2'); })).toBeTrue();
    const first = o.host.querySelector('iframe')!;
    box.scrollTop = first.parentElement!.offsetHeight + 100;         // 100 px in Kapitel 2, Kapitel 1 liegt ganz darüber
    const before = offsetOf(o, 2), height = first.parentElement!.offsetHeight;
    first.contentDocument!.querySelector('p')!.style.height = '1900px';
    expect(await until(() => first.parentElement!.offsetHeight >= height + 400)).toBeTrue();
    await new Promise(r => setTimeout(r, 100));
    expect(Math.abs(offsetOf(o, 2) - before)).toBeLessThan(2);
  });

  it('Seite: neue Größe während eines Kapitelwechsels lässt keine leere Seite zurück', async () => {
    const o = await open('pages', 'c2.xhtml');
    await o.rendition.display('c1.xhtml');
    await until(() => !!(o.rendition as unknown as { location?: unknown }).location);
    void o.rendition.next();
    expect(await until(() => o.requested.includes('c2.xhtml'))).toBeTrue();
    o.rendition.resize(350, 300);
    expect(await until(() => o.shown().includes('Kapitel 1'))).toBeTrue();
    o.release();
    void o.rendition.next();
    expect(await until(() => o.shown().includes('Kapitel 2'))).toBeTrue();
  });
});
