import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { clickCenter, clickFreeSpot, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { EndlessHistoryComponent } from './endless-history.component';
import { registerFormatLocaleData } from '../../core/locale-data';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

/** Direkt gebaut (ohne TestBed); Snackbar/Übersetzung kommen per inject() aus einem Mini-Injector. */
function makeHistory(http: any, router: any, locale: any): EndlessHistoryComponent {
  const injector = Injector.create({ providers: [
    { provide: SnackbarService, useValue: { warn: () => {} } },
    { provide: TranslateService, useValue: { instant: (k: string) => k } },
  ] });
  return runInInjectionContext(injector, () => new EndlessHistoryComponent(http, router, locale));
}

// Die Elo-Delta-Methoden hängen nicht von HttpClient/Router/Locale ab → direkte Instanziierung reicht.
function makeComponent(): EndlessHistoryComponent {
  return makeHistory({} as any, {} as any, { current: 'en' } as any);
}

function session(maxRating: number, configJson: string): any {
  return { id: 1, timestamp: 0, totalSolved: 0, maxRating, durationSeconds: 0, configJson, mistakeAtRatings: '', isArchived: false };
}

describe('EndlessHistoryComponent Elo-Delta', () => {
  const c = makeComponent();

  it('zeigt positiven Aufstieg mit + an', () => {
    const s = session(1840, JSON.stringify({ startElo: 1500 }));
    expect(c.eloDelta(s)).toBe(340);
    expect(c.formatEloDelta(s)).toBe('+340');
    expect(c.eloDeltaClass(s)).toBe('elo-pos');
  });

  it('zeigt Verlust mit Minus an', () => {
    const s = session(1400, JSON.stringify({ startElo: 1500 }));
    expect(c.eloDelta(s)).toBe(-100);
    expect(c.formatEloDelta(s)).toBe('−100');
    expect(c.eloDeltaClass(s)).toBe('elo-neg');
  });

  it('zeigt ±0 ohne Farbe wenn unverändert', () => {
    const s = session(1500, JSON.stringify({ startElo: 1500 }));
    expect(c.formatEloDelta(s)).toBe('±0');
    expect(c.eloDeltaClass(s)).toBe('');
  });

  it('fällt bei fehlender/ungültiger Config auf – zurück', () => {
    expect(c.formatEloDelta(session(1500, 'nicht-json'))).toBe('–');
    expect(c.formatEloDelta(session(1500, JSON.stringify({})))).toBe('–');
    expect(c.eloDeltaClass(session(1500, 'nicht-json'))).toBe('');
  });
});

describe('EndlessHistoryComponent formatDate uses the active locale', () => {
  const ts = Date.UTC(2021, 2, 5, 12, 0); // 2021-03-05
  beforeAll(() => registerFormatLocaleData());

  it('formats with the locale from LocaleService (de uses dotted date, not US slashes)', () => {
    const de = makeHistory({} as any, {} as any, { current: 'de' } as any);
    expect(de.formatDate(ts)).toContain('.');
    expect(de.formatDate(ts)).not.toContain('/');
  });

  it('returns - for an invalid timestamp', () => {
    const en = makeHistory({} as any, {} as any, { current: 'en' } as any);
    expect(en.formatDate(NaN)).toBe('–');
  });
});

describe('EndlessHistoryComponent toRow precomputes display fields', () => {
  it('computes config/mistakes/elo text once instead of parsing JSON per CD cycle', () => {
    const c = makeHistory({} as any, {} as any, { current: 'en' } as any);
    const dto = {
      id: 1, timestamp: Date.UTC(2021, 2, 5, 12, 0), totalSolved: 5, maxRating: 1840,
      durationSeconds: 90, configJson: JSON.stringify({ startElo: 1500, fasttrackThreshold1: 3 }),
      mistakeAtRatings: '1600,1700', isArchived: false,
    };
    const row = (c as any).toRow(dto);
    // UI-Sweep z1 (z1-rk-endless-history-config): nur das Start-Rating, Schwellen getrennt (Tooltip).
    expect(row.configText).toBe('1500');
    expect(row.t1).toBe(3);
    expect(row.t2).toBeNull();
    expect(row.mistakesText).toBe('1600, 1700');
    expect(row.eloText).toBe('+340');   // 1840 - 1500
    expect(row.eloClass).toBe('elo-pos');
    expect(row.dateText).not.toBe('–');
    expect(row.dur).toEqual({ key: 'common.durationMinSec', m: 1, s: 30 });
  });
});

/** UI-Sweep b1 (b1-rk-endless-verlauf-dauer): Dauer über Übersetzungsschlüssel statt fest „21m 0s“. */
describe('EndlessHistoryComponent Dauer in der App-Sprache', () => {
  it('wählt Minuten+Sekunden bzw. nur Sekunden, ohne Wert null', () => {
    const dur = (durationSeconds: number) => (makeComponent() as any).toRow({ ...session(1500, '{}'), durationSeconds }).dur;
    expect(dur(1260)).toEqual({ key: 'common.durationMinSec', m: 21, s: 0 });
    expect(dur(42)).toEqual({ key: 'common.durationSec', m: 0, s: 42 });
    expect(dur(0)).toBeNull();
  });
});

describe('EndlessHistoryComponent Start-Rating ohne Wert (z1-rk-endless-history-config)', () => {
  it('zeigt „-“ statt „?“, wenn das Start-Rating fehlt', () => {
    const c = makeHistory({} as any, {} as any, { current: 'en' } as any);
    expect(c.formatConfig(JSON.stringify({ fasttrackThreshold1: 3 }))).toBe('–');
    expect(c.formatConfig('kaputt')).toBe('–');
    expect(c.formatConfig(JSON.stringify({ startElo: 1200 }))).toBe('1200');
  });
});

/** Kompilierte Komponenten-Styles (ohne die Seite samt Diensten aufzubauen). */
function css(): string {
  return ((EndlessHistoryComponent as any).ɵcmp.styles ?? []).join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
}

describe('EndlessHistoryComponent UI-Sweep a1', () => {
  beforeAll(() => registerFormatLocaleData());
  const ts = new Date(2026, 9, 10, 0, 20).getTime();

  it('a1-rk-endless-verlauf-tabelle-datum: knappes Locale-Format short statt langem Eigenformat', () => {
    const de = makeHistory({} as any, {} as any, { current: 'de' } as any);
    const en = makeHistory({} as any, {} as any, { current: 'en' } as any);
    expect(de.formatDate(ts)).toBe('10.10.26, 00:20');
    expect(en.formatDate(ts).replace(/\s/g, ' ')).toBe('10/10/26, 12:20 AM');
  });

  it('Sprache ohne Locale-Daten fällt auf en zurück statt zu werfen', () => {
    const fr = makeHistory({} as any, {} as any, { current: 'fr' } as any);
    expect(fr.formatDate(ts).replace(/\s/g, ' ')).toBe('10/10/26, 12:20 AM');
  });

  it('a1-rk-endless-verlauf-tabelle-datum: Zellen einzeilig, Tabelle scrollt im eigenen Kasten', () => {
    expect(css()).toMatch(/\.history-table[^{]*th[^{]*,\.history-table[^{]*td[^{]*\{white-space:nowrap/);
    expect(css()).toMatch(/\.desktop-only[^{]*\{overflow-x:auto/);
  });

  it('a1-rk-endless-verlauf-leer-kontrast: Leersatz im Sekundärtext-Token', () => {
    expect(css()).toMatch(/\.empty-state[^{]*p[^{]*\{color:var\(--mat-sys-on-surface-variant\)/);
  });

  it('a1-rk-endless-verlauf-handykarte: Beschriftung 0,75 rem in 65 %, Handy-Raster dreispaltig', () => {
    expect(css()).toMatch(/\.session-stat-label[^{]*\{font-size:0?\.75rem;color:color-mix\(insrgb,var\(--rh-ink\)65%,transparent\)/);
    expect(css()).toMatch(/@media\(max-width:768px\)\{.*\.session-card-stats[^{]*\{grid-template-columns:repeat\(3,1fr\)/);
  });
});

/** Delta-Review 2026-11-09, F1-004: Ladefehler sah aus wie „Noch keine Läufe“, Archivieren scheiterte still. */
describe('EndlessHistoryComponent Fehlerpfade (F1-004)', () => {
  async function setup() {
    const snackbar = { warn: jasmine.createSpy('warn'), info: jasmine.createSpy('info') };
    await TestBed.configureTestingModule({
      imports: [EndlessHistoryComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: SnackbarService, useValue: snackbar },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EndlessHistoryComponent);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), snackbar, el: fixture.nativeElement as HTMLElement };
  }
  const page = (items: any[]) => ({ items, totalCount: items.length, page: 1, pageSize: 20 });

  it('Ladefehler → app-load-error statt Leerzustand; Wiederholen lädt neu', async () => {
    const { fixture, http, el } = await setup();
    http.expectOne(r => r.url === '/api/endless/history').flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('endless.history.noSessions');
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne(r => r.url === '/api/endless/history').flush(page([]));
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.textContent).toContain('endless.history.noSessions');
  });

  it('Archivieren scheitert → Warnung', async () => {
    const { fixture, http, snackbar } = await setup();
    const row = { id: 4, timestamp: 0, totalSolved: 1, maxRating: 900, durationSeconds: 5, configJson: '{}', mistakeAtRatings: '', isArchived: false };
    http.expectOne(r => r.url === '/api/endless/history').flush(page([row]));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.selection.select(c.sessions[0]);
    c.archiveSelected(true);
    http.expectOne('/api/endless/archive').flush('x', { status: 500, statusText: 'err' });
    expect(snackbar.warn).toHaveBeenCalledWith('endless.history.archiveFailed');
  });

  it('d13: breite Tabelle mit Weiterscroll-Schatten, Tabelle ohne eigenen Grund', async () => {
    const { fixture, http, el } = await setup();
    const row = { id: 4, timestamp: 0, totalSolved: 1, maxRating: 900, durationSeconds: 5, configJson: '{}', mistakeAtRatings: '', isArchived: false };
    http.expectOne(r => r.url === '/api/endless/history').flush(page([row]));
    fixture.detectChanges();
    const box = el.querySelector('.desktop-only') as HTMLElement;
    expect(box.classList).toContain('rh-scroll-hint-x');
    expect(getComputedStyle(box).backgroundImage).toContain('radial-gradient');
    expect(getComputedStyle(box.querySelector('table')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    // d14-rk-endlos-verlauf-blaetterleiste-grund
    expect(getComputedStyle(el.querySelector('mat-paginator')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('d14: Zurück-Pfeil als Link vor dem Titel, auch im Leerzustand; kein zweiter Knopf unten', async () => {
    const { fixture, http, el } = await setup();
    http.expectOne(r => r.url === '/api/endless/history').flush(page([]));
    fixture.detectChanges();
    const back = el.querySelector('mat-card-title')!.firstElementChild as HTMLAnchorElement;
    expect(back.tagName).toBe('A');
    expect(back.getAttribute('href')).toBe('/puzzles/endless');
    expect(back.getAttribute('aria-label')).toBe('endless.history.backToEndless');
    expect(el.textContent!.split('endless.history.backToEndless').length - 1).toBe(0);
  });

  it('d14: archivierte Läufe tragen das Abzeichen in Tabelle und Karte; Zahlenspalten rechtsbündig', async () => {
    const { fixture, http, el } = await setup();
    const row = { id: 4, timestamp: 0, totalSolved: 1, maxRating: 900, durationSeconds: 5, configJson: '{}', mistakeAtRatings: '', isArchived: false };
    http.expectOne(r => r.url === '/api/endless/history').flush(page([row, { ...row, id: 5, isArchived: true }]));
    fixture.detectChanges();
    for (const sel of ['tr.mat-mdc-row', '.session-card']) {
      const [active, archived] = Array.from(el.querySelectorAll<HTMLElement>(sel));
      expect(active.querySelector('.archived-chip')).withContext(sel).toBeNull();
      expect(archived.querySelector('.archived-chip')!.textContent).withContext(sel).toContain('endless.history.filterArchived');
      expect(getComputedStyle(archived).opacity).withContext(sel).toBe('1');
    }
    for (const col of ['maxRating', 'elo', 'solved', 'duration', 'config']) {
      const cells = el.querySelectorAll(`.history-table .mat-column-${col}`);
      expect(cells.length).toBe(3);
      cells.forEach(c => expect(getComputedStyle(c).textAlign).withContext(col).toBe('right'));
    }
  });

  it('d15: Spalte „Fehler“ nur, wenn ein Lauf einen Wert hat', async () => {
    const { fixture, http, el } = await setup();
    const row = { id: 4, timestamp: 0, totalSolved: 1, maxRating: 900, durationSeconds: 5, configJson: '{}', mistakeAtRatings: '', isArchived: false };
    http.expectOne(r => r.url === '/api/endless/history').flush(page([row]));
    fixture.detectChanges();
    expect(el.querySelector('th.mat-column-solved')).not.toBeNull();
    expect(el.querySelector('.mat-column-mistakes')).toBeNull();
    fixture.componentInstance.loadPage();
    http.expectOne(r => r.url === '/api/endless/history').flush(page([row, { ...row, id: 5, mistakeAtRatings: '1600' }]));
    fixture.detectChanges();
    expect(el.querySelector('th.mat-column-mistakes')).not.toBeNull();
  });

  it('d15: Handy-Karte — umgebrochenes „Archiviert“ beginnt unter dem Datum, nicht unter dem Ankreuzfeld', async () => {
    const { fixture, http, el } = await setup();
    TestBed.inject(TranslateService).setTranslation('en', { endless: { timed: { historyChip: '3 min + 5 s auf Zeit' }, history: { filterArchived: 'Archiviert' } } });
    http.expectOne(r => r.url === '/api/endless/history').flush(page([{ id: 4, timestamp: 0, totalSolved: 1, maxRating: 900, durationSeconds: 5,
      configJson: '{}', mistakeAtRatings: '', isArchived: true, timeLimitSeconds: 180, timeIncrementSeconds: 5 }]));
    fixture.detectChanges();
    (el.querySelector('.mobile-only') as HTMLElement).style.display = 'block';   // Karma 1 400 px
    (el.querySelector('.session-card') as HTMLElement).style.width = '330px';
    const date = el.querySelector('.session-date')!.getBoundingClientRect();
    const chip = el.querySelector('.session-card .archived-chip')!.getBoundingClientRect();
    expect(chip.top).withContext('bricht um').toBeGreaterThan(date.bottom - 2);
    expect(chip.left).toBeGreaterThanOrEqual(date.left - 0.5);
  });

  for (const dark of [false, true]) {
    it(`d14: archivierte Zeile und Karte erreichen 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      const done = mountWithComponentStyles(EndlessHistoryComponent,
        '<table><tr class="archived-row"><td class="p">1840</td></tr></table>'
        + '<div class="session-card archived-row"><span class="session-date p">10.10.26</span><span class="session-stat-value p">1840</span>'
        + '<span class="session-stat-label p">Gelöst</span><span class="timed-chip p">Archiviert</span></div>',
        'var(--mat-sys-surface-container-low)');
      try {
        document.querySelectorAll('.archived-row .p').forEach(e => expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5));
      } finally { done(); setDarkTheme(was); }
    });
  }
});

describe('EndlessHistoryComponent Tabellenzeile am Desktop (K14)', () => {
  it('die ganze Zeile trifft den Link im Datum; das Häkchen wählt aus, ohne den Lauf zu öffnen', async () => {
    await TestBed.configureTestingModule({
      imports: [EndlessHistoryComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const went = recordNavigation();
    // Rohe Schlüssel sind viel länger als der Text; das Abzeichen „Archiviert“ schöbe die Tabelle sonst aus dem Kasten.
    TestBed.inject(TranslateService).setTranslation('en', { endless: { history: { filterArchived: 'Archived' } } });
    const fixture = TestBed.createComponent(EndlessHistoryComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.startsWith('/api/endless'))
      .flush({ items: [{ ...session(1840, JSON.stringify({ startElo: 1500, firstThreshold: 1700 })), id: 41, timestamp: Date.UTC(2026, 10, 5) },
        { ...session(1500, '{}'), id: 42, isArchived: true }], totalCount: 2 });
    fixture.detectChanges();
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.history-table tr.mat-mdc-row'));
    const link = (row: Element) => row.querySelector('a.run-open') as HTMLAnchorElement;
    expect(rows.length).toBe(2);
    rows.forEach(row => expectWholeTileClickable(row, link(row)));
    const boxes = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('mat-checkbox input'));
    expect(boxes.map(b => b.getAttribute('aria-label') ?? '')).withContext('Häkchen ohne Namen').not.toContain('');
    expect(link(rows[0]).getAttribute('href')).toBe('/puzzles/endless?session=41');

    clickCenter(rows[0].querySelector('mat-checkbox input')!);
    expect(fixture.componentInstance.selection.selected.map(s => s.id)).toEqual([41]);
    expect(went()).withContext('Häkchen öffnet nichts').toEqual([]);
    clickFreeSpot(rows[1], link(rows[1]));
    expect(went()).toEqual(['/puzzles/endless?session=42']);

    // Die Zelle mit Tooltip liegt über der Fläche und öffnet den Lauf selbst.
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    clickCenter(rows[0].querySelector('.mat-column-config')!);
    expect(nav).toHaveBeenCalledOnceWith(['/puzzles/endless'], { queryParams: { session: 41 } });
  });
});
