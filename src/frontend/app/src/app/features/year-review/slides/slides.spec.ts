import { TranslationObject } from '@ngx-translate/core';
import { loadTranslations } from '../../../testing/real-translations';
import { YearReview } from '../year-review.models';
import { emptyReview, sampleReview } from '../year-review.testing';
import { SLIDE_SIZE, SlideFormat, TextFit, canvasMeasure, esc } from './slide-draw';
import { shareImage, slidePng } from './slide-export';
import { assetCache, embedAssets, fontsOf } from './slide-fonts';
import { UNICORN, placeUnicorn, unicornAreas, unicornCore } from './slide-unicorn';
import { Slide, buildSlides, opponentLabel, slideIds } from './slides';

const FORMATS: SlideFormat[] = ['wide', 'post', 'story'];
const build = (review: YearReview): Slide[] => buildSlides({
  review, lang: 'de', host: 'example.org', measure: canvasMeasure(), t: (key, p) => key.split('.').pop() + (p ? ' ' + Object.values(p).join(' ') : ''),
});
const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml');
const texts = (s: Slide, f: SlideFormat = 'post') => Array.from(parse(s.svg(f)).querySelectorAll('text')).map(t => t.textContent);

describe('Jahresrückblick: Folien', () => {
  it('volle Daten: alle elf Folien, in jedem Format gültiges SVG in der richtigen Größe', () => {
    const slides = build(sampleReview());
    expect(slides.map(s => s.id)).toEqual(['title', 'time', 'days', 'streak', 'solved', 'hours', 'ratings', 'courses', 'games', 'overview', 'glance']);
    for (const s of slides) for (const f of FORMATS) {
      const svg = s.svg(f), doc = parse(svg);
      expect(doc.querySelector('parsererror')).withContext(s.id + f).toBeNull();
      expect(doc.documentElement.getAttribute('viewBox')).toBe(`0 0 ${SLIDE_SIZE[f].join(' ')}`);
      expect(svg).not.toMatch(/NaN|undefined|Infinity|foreignObject/);
    }
  });

  it('d14: Überblick in der Einzahl, wenn es genau eins ist', () => {
    const overview = (days: number) => texts(build(sampleReview({
      days: sampleReview().days.slice(0, days), solved: { ...sampleReview().solved, total: days },
    })).find(s => s.id === 'overview')!).join('|');
    expect(overview(1).match(/titleOne/g)?.length).toBe(2);
    expect(overview(2)).not.toContain('titleOne');
  });

  it('d16: Zeiten je Quelle mit Stunden und Minuten, auf dem Bild und vorgelesen', () => {
    const time = build(sampleReview())[1];
    for (const f of FORMATS) expect(texts(time, f)).withContext(f).toContain('durationHm 5 33');
    expect(time.description).toContain('puzzles: durationHm 5 33');
    expect(time.description).not.toContain('durationH ');
  });

  it('d16: Minuten ohne führende Null', () => {
    const r = sampleReview();
    r.time = { ...r.time, totalSeconds: 3900 };
    const time = build(r)[1];
    expect(time.description).toContain('durationHm 1 5 ');
    expect(texts(time).join('|')).toContain('durationHm 1 5');
    expect(time.description + texts(time).join('|')).not.toContain('durationHm 1 05');
  });

  it('d16: stärkste Stunde in der Schreibweise der Sprache, der Text daneben ungekürzt', async () => {
    // Auch mit einer breiten Ersatzschrift, unabhängig davon, welche Schrift der Testrechner misst.
    const wideFont = (value: string, size: number) => value.length * size * 0.56;
    for (const [lang, hour, shown] of [['de', 20, '20:00'], ['en', 20, '8:00~PM'], ['en', 0, '12:00~AM'], ['hr', 20, '20:00'], ['hu', 20, '20:00']] as const) {
      const json = await loadTranslations(lang), value = shown.replace('~', '\xa0');
      const t = (key: string, p?: Record<string, unknown>) => String(key.split('.').reduce<unknown>((o, k) => (o as TranslationObject)?.[k], json))
        .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => String(p?.[k]));
      for (const measure of [canvasMeasure(), wideFont]) {
        const slide = buildSlides({ lang, t, host: 'example.org', measure,
          review: sampleReview({ hourMinutes: Array.from({ length: 24 }, (_, i) => i === hour ? 90 : 0) }) }).find(s => s.id === 'hours')!;
        expect(slide.description).toContain(value);
        for (const f of FORMATS) {
          const shownTexts = texts(slide, f), where = [lang, hour, f, measure === wideFont ? 'breite Schrift' : ''].join(' ');
          expect(shownTexts).withContext(where).toContain(value);
          expect(shownTexts.join(' ')).withContext(where).toContain(t('yearReview.slides.hours.unit'));
          expect(shownTexts.join(' ')).withContext(where).not.toContain('…');
        }
      }
    }
  });

  it('Folien ohne Daten entfallen; ganz ohne Daten gibt es keine', () => {
    expect(slideIds(emptyReview())).toEqual([]);
    expect(slideIds({ ...emptyReview(), courses: [{ name: 'A', seconds: 60 }] })).toEqual(['title', 'courses']);
    expect(slideIds({ ...emptyReview(), bestWin: sampleReview().bestWin })).toEqual(['title', 'glance']);
  });

  it('Titelblatt: Einhorn in jedem Format, samt Horn ganz auf der Folie, frei von Titel, Name und Adresse, auch bei langen Texten', () => {
    const names = ['kahalm', '', 'Maximiliane Schwarzenberger-Hohenlohe von Musterstadt', 'Schwarzenberger_Hohenlohe_Musterstadt_1234567890'];
    for (const name of names) for (const [cover, host] of [['Das Jahr 2026 von', 'rookhub.example.org'], ['Chess year in review for', 'a-very-long-host-name.for-a-rookhub.example.org']]) for (const f of FORMATS) {
      const slide = buildSlides({ review: sampleReview({ name }), lang: 'de', host, measure: canvasMeasure(), t: () => `${cover} ${name}` })[0];
      const box = document.createElement('div');
      document.body.append(box);
      box.innerHTML = slide.svg(f);
      const svg = box.querySelector('svg')!, where = [name, cover, f].join(' '), own = svg.getBoundingClientRect();
      const [x, y, width] = ['x', 'y', 'width'].map(a => Number(svg.querySelector('image')!.getAttribute(a)));
      expect(width / UNICORN.width).withContext(where).toBeGreaterThan(0.4);
      for (const [l, t, r, b] of unicornAreas({ x, y, scale: width / UNICORN.width })) {
        expect(l >= 0 && t >= 0 && r <= SLIDE_SIZE[f][0] && b <= SLIDE_SIZE[f][1]).withContext(where).toBeTrue();
        for (const e of Array.from(svg.querySelectorAll('text'))) {
          // Die Textbox enthält Luft über und unter den Buchstaben: waagrecht genau, senkrecht der Kern.
          const q = e.getBoundingClientRect(), air = q.height * 0.25;
          const over = r > q.left - own.left && l < q.right - own.left && b > q.top - own.top + air && t < q.bottom - own.top - air;
          expect(over).withContext(where + ' ' + e.textContent).toBeFalse();
        }
      }
      box.remove();
    }
  });

  it('Einhorn weicht Text aus und wird erst dann kleiner; nur die Titelfolie lädt das Bild', () => {
    const ideal = { x: 0, y: 0, scale: 1 }, all = [0, 0, 1024, 1536] as const;
    expect(placeUnicorn(ideal, all, [])).toEqual(ideal);
    expect(placeUnicorn(ideal, all, [[0, 1250, 300, 1400]])).toEqual(ideal);
    expect(placeUnicorn(ideal, all, [[0, 900, 1024, 1536]]).scale).toBeLessThan(0.9);
    for (const s of build(sampleReview())) for (const f of FORMATS) expect(s.svg(f).includes(UNICORN.file)).withContext(s.id).toBe(s.id === 'title');
  });

  it('Nutzertexte bleiben Text: kein eingeschleustes Element, kein Ausbruch aus Attributen', () => {
    const evil = '</text><image href="x" onerror="alert(1)"/><script>1</script>"\'&' + String.fromCharCode(0);
    const r = sampleReview({ name: evil, courses: [{ name: evil, seconds: 60 }] });
    r.bestWin = { ...r.bestWin!, opponent: evil, opponentTitle: evil, event: evil, fen: evil, lastMove: evil };
    for (const s of build(r)) for (const f of FORMATS) {
      const doc = parse(s.svg(f));
      expect(doc.querySelector('parsererror, script')).withContext(s.id + f).toBeNull();
      expect(Array.from(doc.querySelectorAll('image')).every(e => e.getAttribute('href') === UNICORN.file)).withContext(s.id + f).toBeTrue();
      expect(Array.from(doc.querySelectorAll('*')).some(e => e.hasAttribute('onerror'))).toBeFalse();
    }
    expect(esc('a' + String.fromCharCode(0xd800) + 'b')).toBe('ab');
  });

  it('von Hand Eingetragenes ist auf keiner Folie gekennzeichnet: kein Stern, kein Hinweis in der Fußzeile', () => {
    const r = sampleReview();
    // Wie die frühere Antwort mit Kennzeichen: auch dann darf nichts erscheinen.
    Object.assign(r.time, { chessableOwn: true, offlineOwn: true, chessableMoves: 900, chessableMovesOwn: true });
    Object.assign(r.streak!, { own: true });
    const slides = build(r);
    expect(texts(slides[1])).toContain('offline');
    for (const s of slides) {
      expect(s.title + s.description).withContext(s.id).not.toMatch(/\*|own/i);
      for (const f of FORMATS) {
        const shown = texts(s, f);
        expect(shown.join('|') + parse(s.svg(f)).documentElement.getAttribute('aria-label')).withContext(s.id + f).not.toMatch(/\*|own/i);
        if (s.id !== 'title') expect(shown).withContext(s.id + f).toContain('Magda Muster');
      }
    }
  });

  it('Blitz, Schnellschach und Klassisch stehen als eigene Zeilen der Trainingszeit', () => {
    const r = sampleReview();
    expect(texts(build(r)[1]).join('|')).not.toMatch(/blitz|rapid|classical/);
    r.time = { ...r.time, blitzSeconds: 50_000, rapidSeconds: 9_000, classicalSeconds: 89_000, lessonSeconds: 95_000, rctSeconds: 7_200, totalSeconds: r.time.totalSeconds + 250_200 };
    const t = texts(build(r)[1]);
    for (const s of ['blitz', 'rapid', 'classical', 'lessons', 'rct']) expect(t).toContain(s);
    expect(t.indexOf('classical')).toBeLessThan(t.indexOf('puzzles'));
  });

  it('zehn Quellen bleiben auf jedem Bild lesbar', () => {
    const r = sampleReview();
    r.time = { ...r.time, woodpeckerSeconds: 9_000, blitzSeconds: 50_000, rapidSeconds: 9_000, classicalSeconds: 89_000, lessonSeconds: 95_000, rctSeconds: 7_200 };
    const slide = build(r)[1];
    for (const format of ['wide', 'post', 'story'] as const) {
      const svg = new DOMParser().parseFromString(slide.svg(format), 'image/svg+xml');
      const rows = [...svg.querySelectorAll('text')].filter(t => ['blitz', 'rapid', 'classical', 'woodpecker', 'rct', 'lessons'].includes(t.textContent!));
      expect(rows.length).withContext(format).toBe(6);
      for (const t of rows) expect(+t.getAttribute('font-size')!).withContext(format).toBeGreaterThan(26);
    }
  });

  it('abgeschalteter Gegnername steht nirgends, Titel und Wertung bleiben', () => {
    const r = sampleReview();
    expect(texts(build(r).at(-1)!).join('|')).toContain('FM Bert Beispiel');
    r.bestWin = { ...r.bestWin!, opponent: null };
    const t = texts(build(r).at(-1)!).join('|');
    expect(t).not.toContain('Beispiel');
    expect(t).toContain('FM');
    expect(t).toContain('2301');
    expect(opponentLabel({ opponent: 'Solo', opponentTitle: null })).toBe('Solo');
  });

  it('Waben: eine je Tag des Jahres, auch im Schaltjahr', () => {
    const cells = (year: number) => parse(build(sampleReview({ year, from: year + '-01-01', through: year + '-06-30', days: [{ date: year + '-03-01', level: 3 }] }))
      .find(s => s.id === 'days')!.svg('post')).querySelectorAll('polygon').length;
    expect(cells(2026)).toBe(365);
    expect(cells(2028)).toBe(366);
  });

  it('Brett steht aus der eigenen Sicht, Zielfeld markiert', () => {
    const frame = (ownWhite: boolean) => {
      const r = sampleReview();
      r.bestWin = { ...r.bestWin!, ownWhite };
      return parse(build(r).at(-1)!.svg('post')).querySelector('rect[fill="none"][stroke="#5ee59b"]')!;
    };
    // d1: mit Weiß unten (vierte Linie von links), mit Schwarz oben (fünfte).
    expect(Number(frame(true).getAttribute('y'))).toBeGreaterThan(Number(frame(false).getAttribute('y')));
    expect(Number(frame(true).getAttribute('x'))).toBeLessThan(Number(frame(false).getAttribute('x')));
  });

  it('Textanpassung: verkleinert erst, kürzt dann, bricht ausgeglichen um', () => {
    const fit = new TextFit((t, size) => t.length * size);
    expect(fit.fit('abcd', 400, { size: 100 })).toEqual({ value: 'abcd', size: 100 });
    expect(fit.fit('abcde', 400, { size: 100 })).toEqual({ value: 'abcde', size: 80 });
    expect(fit.fit('abcdefghij', 400, { size: 100 }).value).toBe('abcd…');
    expect(fit.wrap('aa bb cc dd', 80, { size: 10 })).toEqual(['aa bb', 'cc dd']);
    expect(fit.wrap('aaaa bbbb cccc dddd', 60, { size: 10 })[1].endsWith('…')).toBeTrue();
  });
});

describe('Jahresrückblick: Bilder', () => {
  let webp = true;
  /** Statt der Datei ein rotes Bild in denselben Maßen, statt der Schriften Füllmaterial. */
  const red = () => new Promise<Blob>(resolve => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [UNICORN.width, UNICORN.height];
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f00';
    ctx.fillRect(0, 0, c.width, c.height);
    c.toBlob(b => resolve(b!), 'image/webp');
  });
  beforeEach(() => {
    webp = true;
    assetCache.clear();
    spyOn(window, 'fetch').and.callFake(async url => String(url).endsWith('.webp')
      ? webp ? new Response(await red()) : new Response('', { status: 404 }) : new Response(new Blob(['font'])));
  });

  it('ohne Einhorn kein Bild: die Datei fehlt, das Speichern meldet den Fehler und klappt beim nächsten Mal', async () => {
    const svg = build(sampleReview())[0].svg('post');
    webp = false;
    await expectAsync(slidePng(svg, 'post')).toBeRejected();
    webp = true;
    expect((await slidePng(svg, 'post')).type).toBe('image/png');
  });

  it('bettet genau die benötigten Schriften als data-URI ein', async () => {
    const svg = build(sampleReview({ name: 'Ilić' })).find(s => s.id === 'time')!.svg('story');
    const files = fontsOf(svg).map(f => f.file);
    expect(files).toContain('barlow-condensed-latin-700-normal.woff2');
    expect(files).toContain('barlow-condensed-latin-ext-600-normal.woff2');   // ć
    expect(files).toContain('noto-serif-jp-slides-900-normal.woff2');
    expect(files.some(f => f.includes('vietnamese'))).toBeFalse();
    const out = await embedAssets(svg);
    expect(out.match(/@font-face/g)!.length).toBe(files.length);
    expect(out).toContain('url(data:font/woff2;base64,');
    expect(out).not.toContain('/assets/');
  });

  it('PNG in Originalgröße: Story 1080 × 1920, Post 1080 × 1080', async () => {
    const slide = build(sampleReview())[0];
    for (const f of ['story', 'post'] as const) {
      const blob = await slidePng(slide.svg(f), f);
      expect(blob.type).toBe('image/png');
      const bmp = await createImageBitmap(blob);
      expect([bmp.width, bmp.height]).toEqual([...SLIDE_SIZE[f]]);
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!, [x, y] = unicornCore(slide.svg(f))!;
      ctx.drawImage(bmp, 0, 0);
      expect(ctx.getImageData(x, y, 1, 1).data[0]).withContext(f + ': Einhorn eingebettet').toBeGreaterThan(200);
    }
  });

  it('Teilen: Datei geht ans Gerät; Abbruch, abgelaufenes Antippen und Fehler werden unterschieden', async () => {
    const nav = (e?: string) => ({ share: jasmine.createSpy().and.callFake(() => e ? Promise.reject(new DOMException('x', e)) : Promise.resolve()) });
    const ok = nav(), blob = new Blob(['x'], { type: 'image/png' });
    expect(await shareImage(blob, 'a.png', 'T', ok as unknown as Navigator)).toBe('shared');
    expect(ok.share.calls.mostRecent().args[0].files[0].name).toBe('a.png');
    expect(await shareImage(blob, 'a.png', 'T', nav('AbortError') as unknown as Navigator)).toBe('aborted');
    expect(await shareImage(blob, 'a.png', 'T', nav('NotAllowedError') as unknown as Navigator)).toBe('retry');
    expect(await shareImage(blob, 'a.png', 'T', nav('DataError') as unknown as Navigator)).toBe('failed');
  });
});
