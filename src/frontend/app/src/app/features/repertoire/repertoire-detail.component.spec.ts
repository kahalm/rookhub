import { TestBed } from '@angular/core/testing';
import { inFrame } from '../../testing/phone-frame';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { RepertoireDetailComponent } from './repertoire-detail.component';
import { RepertoireExplorerService } from './repertoire-explorer.service';
import { Subject, of } from 'rxjs';

describe('RepertoireDetailComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

// Nutzerwunsch 29.11.: Linie → „Alle Linien“ → Liste aller Repertoires, mit fester Route (trägt nach Direktaufruf).
describe('RepertoireDetailComponent Rückwege', () => {
  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    return { fixture, comp };
  }

  it('zeigt im Kopf einen Zurück-Pfeil auf /repertoires', async () => {
    const { fixture, comp } = await make();
    spyOn(comp as any, 'loadRepertoire');
    comp.repertoire = { id: 13, name: 'Französisch' } as any;
    comp.loading = false;
    fixture.detectChanges();
    const back = (fixture.nativeElement as HTMLElement).querySelector('.detail-header .title-wrap a.back-btn') as HTMLAnchorElement;
    expect(back).withContext('Zurück-Pfeil im Kopf').not.toBeNull();
    expect(back.getAttribute('href')).toBe('/repertoires');
    expect(back.getAttribute('aria-label')).toBe('repertoire.detail.backToList');
    expect(back.querySelector('mat-icon')?.textContent?.trim()).toBe('arrow_back');
  });

  it('die Ansichten stehen als beschriftete Reiter unter dem Titel', async () => {
    const { fixture, comp } = await make();
    spyOn(comp as any, 'loadRepertoire');
    comp.repertoire = { id: 13, name: 'Französisch' } as any;
    comp.loading = false;
    fixture.detectChanges();
    const tabs = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.mode-tabs button'));
    expect(tabs.map(b => b.textContent!.trim())).toEqual([
      'repertoire.detail.modeLines', 'repertoire.detail.modeTree', 'repertoire.detail.modeHoles', 'common.edit',
    ]);
  });
});

describe('RepertoireDetailComponent Linien-Download', () => {
  const PGN = '[Event "Rep"]\n[White "1A | 2.Sf3"]\n[Black "1) Kapitel"]\n[Result "*"]\n\n'
    + '1. e4 e6 {[%cal Gd7d5][%alt c5 e5]Französisch} 2. Nf3 d5 3. e5 (3. Nc3 Nf6 {Steinitz}) c5 *\n';

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.repertoire = { id: 13, name: 'Martinović Französisch' } as any;
    comp.viewerService.loadPgn(PGN);
    let saved: Blob | undefined;
    spyOn(URL, 'createObjectURL').and.callFake((b: Blob | MediaSource) => { saved = b as Blob; return 'blob:test'; });
    spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    return { comp, click, text: () => saved!.text() };
  }

  it('speichert den Originaltext der Linie — mit Varianten, ohne [%alt]', async () => {
    const { comp, click, text } = await make();

    comp.onDownloadLine(comp.viewerService.lines[0]);

    expect(await text()).toBe('[Event "Rep"]\n[White "1A | 2.Sf3"]\n[Black "1) Kapitel"]\n[Result "*"]\n\n'
      + '1. e4 e6 {[%cal Gd7d5]Französisch} 2. Nf3 d5 3. e5 (3. Nc3 Nf6 {Steinitz}) c5 *\n');
    expect((click.calls.mostRecent().object as HTMLAnchorElement).download)
      .toBe('Martinović_Französisch_1_Kapitel_1A_2_Sf3.pgn');
  });

  it('ohne Originaltext baut sie die Linie aus den geparsten Zügen', async () => {
    const { comp, text } = await make();
    comp.viewerService.rawGames = [];

    comp.onDownloadLine(comp.viewerService.lines[0]);

    const pgn = await text();
    expect(pgn).toContain('1. e4 e6');
    expect(pgn).not.toContain('[%alt');
  });
});

describe('RepertoireDetailComponent Kapitel teilen', () => {
  const PGN = '[Event "Rep"]\n[Black "1) Najdorf"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 *\n\n'
    + '[Event "Rep"]\n[Black "1) Najdorf"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 Nc6 *\n';

  it('schickt alle Linien des Kapitels als ein PGN mit chapter: true und zeigt den Link mit Ablauf', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.id = 13;
    comp.viewerService.loadPgn(PGN);
    const http = TestBed.inject(HttpTestingController);
    const open = spyOn((comp as any).lineActions.dialog, 'open');

    comp.onShareChapter({ chapter: 'Najdorf', lines: comp.viewerService.lines });

    const req = http.expectOne({ url: '/api/repertoires/13/share-line', method: 'POST' });
    expect(req.request.body.chapter).toBeTrue();
    expect(req.request.body.title).toBe('Najdorf');
    const games = (req.request.body.pgn as string).split('[Event ').length - 1;
    expect(games).toBe(2);
    expect(req.request.body.pgn).toContain('2. Nf3 d6');
    expect(req.request.body.pgn).toContain('2. Nf3 Nc6');
    req.flush({ shareToken: 'tok', expiresAt: '2026-12-09T10:00:00' });
    expect(open).toHaveBeenCalled();
    const data = (open.calls.mostRecent().args[1] as any).data;
    expect(data.url).toContain('/l/tok');
    expect(data.chapter).toBeTrue();
    expect(data.expiresAt).toBe('2026-12-09T10:00:00');
  });
});

describe('RepertoireDetailComponent Linie lesen', () => {
  const PGN = '[Event "Rep"]\n[White "Kapitel 1"]\n[Result "*"]\n\n1. e4 e6 2. Nf3 {Ruhig.} d5 *\n\n[Event "Rep"]\n[White "Kapitel 2"]\n[Result "*"]\n\n1. d4 d5 *\n';

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    spyOn(comp as any, 'loadRepertoire');
    comp.repertoire = { id: 13, name: 'Rep' } as any;
    comp.loading = false;
    comp.viewerService.loadPgn(PGN);
    fixture.detectChanges();
    const refresh = () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
    return { comp, refresh, el: fixture.nativeElement as HTMLElement };
  }

  it('d16: der Titel der Leseansicht nennt den Kapitelnamen nicht ein zweites Mal', async () => {
    const { comp, refresh, el } = await make();
    comp.viewerService.loadPgn('[Event "Rep"]\n[White "2.Nf3"]\n[Black "Kapitel A"]\n\n1. e4 e6 *\n');
    comp.onLineSelected(0);
    refresh();
    expect(el.querySelector('.line-title')!.textContent).toContain('2.');
    expect(el.querySelector('.line-title')!.textContent).not.toContain('Kapitel A');
  });

  it('eine gewählte Linie öffnet die Leseansicht statt Brett und Liste, die Liste behält ihren Zustand', async () => {
    const { comp, refresh, el } = await make();
    const list = el.querySelector('app-repertoire-lines');
    expect(el.querySelectorAll('app-chess-board').length).toBe(1);
    comp.onLineSelected(0);
    comp.viewerService.goToMove(2);
    refresh();
    expect(el.querySelectorAll('app-chess-board').length).toBe(1);
    expect(el.querySelector('app-line-view')!.textContent).toContain('Ruhig.');
    expect(el.querySelector('app-line-view h1')!.textContent).toContain('Kapitel 1');
    expect(el.querySelector('app-reading-view .comment-box')!.textContent).toContain('Ruhig.');
    expect(el.querySelector('.line-title')!.textContent).toContain('Kapitel 1');
    expect(['.viewer-layout', '.detail-header', '.mode-tabs'].map(s => getComputedStyle(el.querySelector(s)!).display)).toEqual(['none', 'none', 'none']);

    el.querySelector<HTMLElement>('.all-lines')!.click();
    refresh();
    expect(el.querySelector('app-line-view')).toBeNull();
    expect(el.querySelector('app-repertoire-lines')).toBe(list);
    expect(getComputedStyle(el.querySelector('.viewer-layout')!).display).toBe('flex');
  });

  it('im Baum bleibt die gewählte Linie verborgen', async () => {
    const { comp, refresh, el } = await make();
    comp.onLineSelected(0);
    comp.mode = 'tree';
    refresh();
    expect(el.querySelector('app-line-view')).toBeNull();
    expect(el.querySelectorAll('app-chess-board').length).toBe(1);
  });
});

describe('RepertoireDetailComponent Beliebtheit im Baum', () => {
  const PGN = '[Event "a"]\n\n1. e4 c5 2. Nf3 d6 *\n\n[Event "b"]\n\n1. d4 d5 *\n';
  const SETTINGS = { source: 'local', database: 'masters', ratings: [1800], speeds: ['blitz'], thresholdPercent: 1 };
  const STATS = (total: number) => ({ status: 'ok', retryAfterSeconds: null, source: 'local', database: 'masters',
    total, white: 0, draws: 0, black: 0, opening: null, eco: null, moves: [] });

  async function make(position: jasmine.Spy) {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireExplorerService, useValue: { effectiveSettings: () => of(SETTINGS), position } },
      ],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.mode = 'tree';
    comp.treeService.buildTree(PGN);
    return comp;
  }

  it('asks for the statistics of the tree position on screen, with the hole finder selection', async () => {
    const position = jasmine.createSpy('position').and.returnValue(of(STATS(100)));
    const comp = await make(position);

    comp.loadTreePopularity();
    expect(position.calls.mostRecent().args[0]).toBe(comp.treeService.currentFen);
    expect(position.calls.mostRecent().args[1]).toEqual(SETTINGS);
    expect(comp.treePopularity()!.total).toBe(100);

    comp.treeService.selectChild('e4');
    comp.loadTreePopularity();
    expect(position.calls.mostRecent().args[0]).toContain('4P3');

    // Zurück zur Grundstellung: aus dem Speicher.
    comp.treeService.goToRoot();
    comp.loadTreePopularity();
    expect(position).toHaveBeenCalledTimes(2);
    expect(comp.treePopularity()!.total).toBe(100);
  });

  it('a late answer for a position already left is dropped', async () => {
    const slow = new Subject<any>();
    const position = jasmine.createSpy('position').and.returnValues(slow, of(STATS(7)));
    const comp = await make(position);

    comp.loadTreePopularity();
    comp.treeService.selectChild('d4');
    comp.loadTreePopularity();
    slow.next(STATS(999));

    expect(comp.treePopularity()!.total).toBe(7);
  });

  it('a missing token or a rate limit becomes a note', async () => {
    const position = jasmine.createSpy('position').and.returnValue(of({ ...STATS(0), status: 'tokenMissing' }));
    const comp = await make(position);
    comp.loadTreePopularity();
    expect(comp.treePopNote()).toBe('repertoire.tree.popToken');
    expect(comp.treePopularity()).toBeNull();
  });

  it('outside the tree it asks nothing', async () => {
    const position = jasmine.createSpy('position').and.returnValue(of(STATS(1)));
    const comp = await make(position);
    comp.mode = 'lines';
    comp.loadTreePopularity();
    expect(position).not.toHaveBeenCalled();
  });
});

describe('RepertoireDetailComponent ?trainColor= (Trainings-Repertoire, 2026-10-07)', () => {
  const PGN = '[Event "Rep"]\n[Black "Najdorf"]\n\n1. e4 c5 2. Nf3 d6 *\n\n[Event "Rep"]\n[Black "Offen"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n';

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.id = 77;
    comp.viewerService.loadPgn(PGN);
    comp.trainableGames = comp.viewerService.games;
    return comp;
  }

  afterEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_77'));

  it('legt die Farbe einmal für jedes Kapitel fest — im eigenen Repertoire', async () => {
    const comp = await make();
    comp.repertoire = { id: 77, isOwner: true } as any;
    (comp as any).pendingTrainColor = 'w';
    (comp as any).applyTrainColor();
    expect(JSON.parse(localStorage.getItem('rookhub_rep_train_chaptercolor_77')!)).toEqual({ Najdorf: 'w', Offen: 'w' });
    expect((comp as any).pendingTrainColor).toBeNull();
  });

  it('trägt das Repertoire die Farbe selbst, wird kein Kapitel festgeschrieben; alte Kapitelfarben fallen weg', async () => {
    const KEY = 'rookhub_rep_train_chaptercolor_77';
    const comp = await make();
    const apply = () => { (comp as any).pendingTrainColor = 'w'; (comp as any).applyTrainColor(); };
    comp.repertoire = { id: 77, isOwner: true, color: 'w' } as any;
    apply();
    expect(localStorage.getItem(KEY)).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ Najdorf: 'b', Offen: 'w' }));
    apply();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ Najdorf: 'auto', Offen: 'auto' });
    // andere Farbe am Repertoire: wie bisher je Kapitel
    comp.repertoire = { id: 77, isOwner: true, color: 'b' } as any;
    apply();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ Najdorf: 'w', Offen: 'w' });
  });

  it('nimmt den Parameter danach aus der Adresse; eine laufende Navigation bleibt unberührt', async () => {
    const comp = await make();
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    const running = spyOn(router, 'currentNavigation').and.returnValue(null);
    comp.repertoire = { id: 77, isOwner: true, color: 'w' } as any;
    const apply = () => { (comp as any).pendingTrainColor = 'w'; (comp as any).applyTrainColor(); };
    apply();
    expect(navigate).toHaveBeenCalledOnceWith([], { queryParams: { trainColor: null }, queryParamsHandling: 'merge', replaceUrl: true });
    (comp as any).applyTrainColor();   // ohne Parameter: nichts
    running.and.returnValue({} as any);
    apply();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('in einem geteilten (fremden) Repertoire nicht', async () => {
    const comp = await make();
    comp.repertoire = { id: 77, isOwner: false } as any;
    (comp as any).pendingTrainColor = 'b';
    (comp as any).applyTrainColor();
    expect(localStorage.getItem('rookhub_rep_train_chaptercolor_77')).toBeNull();
  });
});

/** UI-Sweep z1 (z1-rk-rep-brett-gross): Brett wächst mit der Höhe, Linienkasten nur so hoch wie sein Inhalt. */
describe('RepertoireDetailComponent Layout (z1)', () => {
  const css = ((RepertoireDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('bindet die Brettgröße an die Fensterhöhe (400–640 px)', () => {
    expect(css).toMatch(/--(%NS%)?board-size: clamp\(400px, calc\(100vh - 300px\), 640px\)/);
    expect(css).toMatch(/\.board-section[^{]*\{ ?width: var\(--(%NS%)?board-size\)/);
  });
  // u1-rk-repertoire-brett: bei 3440 × 1440 blieb das Brett bei 640 px in 1 240 px Breite. Karma läuft 1 400 px breit.
  it('ab 2400 px Breitbild-Breite und Brett bis 1 040 px in Fensterhöhe; darunter unverändert 640 px', () => {
    const start = css.indexOf('@media (min-width: 2400px)');
    expect(start).withContext('Breitbild-Media-Query fehlt').toBeGreaterThan(-1);
    const wide = css.slice(start, css.indexOf('} }', start) + 3);
    expect(wide).toMatch(/max-width: min\(var\(--(%NS%)?page-max-width-wide, 1880px\), 96vw\)/);
    expect(wide).toMatch(/--(%NS%)?board-size: clamp\(400px, calc\(100vh - 300px\), 1040px\)/);
    expect(css.slice(0, start)).not.toContain('1040px');
  });
  it('lässt die Linienliste nur so hoch wie ihren Inhalt, mit Rahmen als Token', () => {
    expect(css).toMatch(/\.side-panel--fit[^{]*\{ ?height: auto; max-height:/);
    expect(css).not.toContain('#e0e0e0');
  });

  /** Inhalt des ersten `@media (max-width: 899.98px)`-Blocks (Karma läuft 1 400 px breit, die Regeln greifen nie). */
  function narrow(): string {
    const start = css.indexOf('@media (max-width: 899.98px)');
    expect(start).toBeGreaterThan(-1);
    return css.slice(start, css.indexOf('} }', start) + 3);
  }

  // a1-rk-linienliste-scrollkasten: Panel mindestens Brett + Hinweiszeile hoch; einspaltig kein Kasten im Kasten.
  it('Panel ab 900 px mindestens so hoch wie Brett + Hinweis; darunter läuft die Liste mit der Seite', () => {
    expect(css).toMatch(/\.side-panel(\[[^\]]*\])? ?\{[^}]*height: max\((calc\()?var\(--(%NS%)?board-size\) \+ 56px\)?, (calc\()?100vh - 260px\)?\)/);
    expect(css).toMatch(/\.side-panel--fit[^{]*\{[^}]*max-height: max\((calc\()?var\(--(%NS%)?board-size\) \+ 56px/);
    expect(css).not.toContain('max(440px');
    expect(narrow()).toMatch(/\.side-panel--fit[^{]*\{ ?height: auto; max-height: none; overflow: visible/);
  });

  it('Weiterscroll-Hinweis: Schatten unten, am Listenende von einer Abdeckung in Seitenfarbe verdeckt', () => {
    const fit = /\.side-panel--fit[^{]*\{([^}]*)\}/.exec(css)![1];
    expect(fit).toMatch(/var\(--(%NS%)?mat-sys-surface\)/);
    expect(fit).toMatch(/no-repeat local/);
    expect(fit).toMatch(/no-repeat scroll/);
  });

  // a1-rk-tablet-brett-400: einspaltig bis 640 px statt fest 400 px.
  it('einspaltig Brett bis 640 px (höchstens Fensterhöhe − 480 px), Filterleiste nie breiter', () => {
    const n = narrow();
    // d4-rk-repertoire-brett-winzig: der Höhenterm hat eine Untergrenze von 300 px (Boox 480 × 640 ergab sonst 160 px).
    expect(n).toMatch(/\.board-section[^{]*\{ ?width: 100%; max-width: min\(100%, 640px, max\(300px, (calc\()?100vh - 480px\)?\)\)/);
    expect(n).not.toContain('max-width: 400px');
    expect(n).toMatch(/\.filter-bar[^{]*\{ ?max-width: 100%/);
  });

  // a1-rk-holes-handy-brett-vor-werkzeug
  it('einspaltig: im Lochfinder ohne Loch steht das Werkzeug vor dem Brett', () => {
    expect(narrow()).toMatch(/\.viewer-layout\.holes-idle[^{]* \.side-panel[^{]*\{ ?order: -1/);
  });

  // Falz-Runde 16.10.: Baum am Tablet 73 % Vorlauf (640-px-Brett darüber) → 600–899 px nebeneinander.
  it('Baum-Modus 600–899 px: Brett und Baum nebeneinander', () => {
    const start = css.indexOf('@media (min-width: 600px) and (max-width: 899.98px)');
    expect(start).withContext('Tablet-Regel für den Baum fehlt').toBeGreaterThan(-1);
    const tab = css.slice(start, css.indexOf('} }', start) + 3);
    expect(tab).toMatch(/\.viewer-layout--tree[^{]*\{ ?flex-direction: row/);
    expect(tab).toMatch(/\.viewer-layout--tree[^{]* \.board-section[^{]*\{ ?width: min\(56%, (calc\()?100vh - 300px\)?\)/);
  });

  // a1-rk-repertoire-edit-breite
  it('Bearbeiten hat keinen eigenen 800-px-Deckel mehr', () => {
    expect(css).not.toContain('max-width: 800px');
  });
});

describe('RepertoireDetailComponent Lochfinder-Layout (a1)', () => {
  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    return TestBed.createComponent(RepertoireDetailComponent).componentInstance;
  }

  // a1-rk-holes-karte-leer-hoch
  it('Panel so hoch wie der Inhalt: Linienliste und Lochfinder vor der Suche; mit Suche feste Höhe', async () => {
    const comp = await make();
    comp.mode = 'lines';
    expect(comp.sidePanelFits).toBeTrue();
    comp.mode = 'tree';
    expect(comp.sidePanelFits).toBeFalse();
    comp.mode = 'holes';
    expect(comp.sidePanelFits).toBeTrue();
    comp.holesSearchActive = true;
    expect(comp.sidePanelFits).toBeFalse();
  });

  it('Moduswechsel verwirft Lochfinder-Ergebnis und gewähltes Loch', async () => {
    const comp = await make();
    comp.mode = 'holes';
    comp.holesSearchActive = true;
    comp.holeView = { fen: '8/8/8/8/8/8/8/8 w - - 0 1', lastMove: ['e2', 'e4'] };
    comp.setMode('tree');
    comp.setMode('holes');
    expect(comp.holesSearchActive).toBeFalse();
    expect(comp.holeView).toBeNull();
  });
});

// #70: der Baum eines Repertoires ist der Gesamtbaum mit nur diesem.
describe('RepertoireDetailComponent: Baum öffnet den Gesamtbaum', () => {
  const game = (color: string, moves: string, fen = '') => `[Event "R"]\n[Black "${color}"]\n[ChessableColor "${color}"]\n${fen}\n${moves} *\n\n`;
  const LATER = '[SetUp "1"]\n[FEN "8/8/8/8/8/4k3/4p3/4K3 w - - 0 1"]\n';

  /** Seite mit dieser Adresse laden; liefert die Navigationen in den Gesamtbaum. */
  async function load(pgn: string, mode?: string) {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '7' }), queryParamMap: convertToParamMap(mode ? { mode } : {}) } } }],
    }).compileComponents();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.ngOnInit();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(r => r.url.endsWith('/repertoires/7')).flush({ id: 7, name: 'R', isOwner: true, files: [] });
    http.expectOne(r => r.url.includes('/repertoires/7/') && r.responseType === 'text').flush(pgn);
    await Promise.resolve();
    return { comp, opened: () => navigate.calls.allArgs().filter(a => a[0][0] === '/repertoires/tree').map(a => a[1]!) };
  }

  it('offline bleibt der Baum dieser Seite, der Gesamtbaum braucht den Server', async () => {
    const { comp, opened } = await load('[Event "x"]\n[Black "K"]\n\n1. e4 e5 *\n');
    comp.offline = true;
    comp.setMode('tree');
    expect(opened()).toEqual([]);
    expect(comp.mode).toBe('tree');
  });

  it('der Knopf öffnet ihn mit diesem Repertoire und seiner Farbe', async () => {
    const { comp, opened } = await load(game('black', '1. e4 c5') + game('black', '1. d4 d5') + game('white', '1. c4 c5'));
    expect(opened()).toEqual([]);
    comp.setMode('tree');
    expect(opened()).toEqual([{ queryParams: { only: 7, color: 'b' }, replaceUrl: false }]);
    expect(comp.mode).toBe('lines');
  });

  it('ein alter Link auf ?mode=tree führt dorthin, ohne eigenen Eintrag im Verlauf', async () => {
    const { opened } = await load(game('white', '1. e4 c5'), 'tree');
    expect(opened()).toEqual([{ queryParams: { only: 7, color: 'w' }, replaceUrl: true }]);
  });

  it('beginnt keine Linie in der Grundstellung, bleibt der Baum dieser Seite', async () => {
    const { comp, opened } = await load(game('white', '1. Kf1 Kf3', LATER), 'tree');
    expect(opened()).toEqual([]);
    expect(comp.mode).toBe('tree');
    comp.setMode('lines');
    comp.setMode('tree');
    expect(opened()).toEqual([]);
    expect(comp.mode).toBe('tree');
  });
});

describe('RepertoireDetailComponent Kopf', () => {
  async function render(mode: 'lines' | 'tree' | 'holes' | 'edit', over: { files?: unknown[]; hasCopy?: boolean; offline?: boolean } = {}): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();   // ngOnInit; die Lade-Anfrage bleibt unbeantwortet — der Kopf wird direkt befüllt
    comp.loading = false;
    comp.repertoire = { id: 7, name: 'Testrepertoire', description: null, isOwner: true, files: over.files ?? [{ id: 1, fileName: 'a.pgn' }] } as any;
    if (over.hasCopy !== undefined) comp.hasCopy = over.hasCopy;
    if (over.offline) comp.offline = true;
    comp.mode = mode;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const menuOf = (el: HTMLElement): HTMLElement[] => {
    el.querySelector<HTMLElement>('.head-more')!.click();
    return [...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]')];
  };
  afterEach(() => document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = ''));

  // DESIGN 5.3 „Listen-Seiten“: „Lernen“ und „Abfragen“ in jeder Ansicht an derselben Stelle, alles Seltenere im ⋮.
  for (const mode of ['lines', 'tree', 'holes', 'edit'] as const) {
    it(`${mode}: Lernen und Abfragen im Kopf, Entscheidungen, Pläne und Flashcards im ⋮`, async () => {
      const el = await render(mode);
      expect(el.querySelector('.header-actions .learn-btn')!.getAttribute('href')).toBe('/repertoires/0/train?mode=learn');
      expect(el.querySelector('.header-actions .train-btn')!.getAttribute('href')).toBe('/repertoires/0/train');
      const hrefs = menuOf(el).map(x => x.getAttribute('href')).filter(Boolean);
      // Die Kennung kommt aus der Adresse; hier gibt es keine, also 0.
      expect(hrefs).toEqual(['/repertoires/0/train?mode=learn', '/repertoires/0/flashcards', '/repertoires/0/decisions', '/repertoires/0/plans']);
    });
  }

  it('Sammelaktionen nur in der Linien-Ansicht, darüber steht, für wie viele Linien sie gelten', async () => {
    const lines = menuOf(await render('lines'));
    expect(lines.some(x => x.classList.contains('train-order-item'))).toBeTrue();
    expect(document.querySelector('.mat-mdc-menu-panel .menu-label')!.textContent).toBe('repertoire.lines.sr.scopeAll');
    document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = '');
    TestBed.resetTestingModule();
    expect(menuOf(await render('holes')).some(x => x.classList.contains('train-order-item'))).toBeFalse();
  });

  it('Baum-Modus markiert das Layout (.viewer-layout--tree), der ganze Name steht im title des Titels', async () => {
    const el = await render('tree');
    expect(el.querySelector('.viewer-layout.viewer-layout--tree')).not.toBeNull();
    expect(el.querySelector('.header-info h2')!.getAttribute('title')).toBe('Testrepertoire');
  });
  it('Linien-Modus ohne Baum-Klasse', async () => {
    const el = await render('lines');
    expect(el.querySelector('.viewer-layout--tree')).toBeNull();
  });

  it('Abfragen trägt seinen Namen auch ohne sichtbare Beschriftung (Handy)', async () => {
    const btn = (await render('tree')).querySelector('.header-actions .train-btn') as HTMLElement;
    expect(btn.getAttribute('aria-label')).toBe('repertoireTrainer.modeQuiz');
    expect(btn.querySelector('.train-label')?.textContent?.trim()).toBe('repertoireTrainer.modeQuiz');
  });

  it('Handy: Titel, Abfragen und ⋮ in EINER Zeile, auch mit Teilen (Baum) und langem Namen; nichts verbreitert die Seite', async () => {
    const el = await render('tree', { hasCopy: true });
    expect(el.querySelector('.header-actions app-repertoire-share-button')).not.toBeNull();
    el.querySelector('.header-info h2')!.textContent = 'Ein Repertoire mit einem ziemlich langen Namen, der nicht passt';
    for (const width of [390, 360, 328]) {
      inFrame(el, width, root => {
        const mid = (s: string) => { const r = root.querySelector(s)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
        expect(root.querySelector('.header-actions')!.getBoundingClientRect().right).withContext(String(width)).toBeLessThanOrEqual(width);
        expect(Math.abs(mid('.train-btn') - mid('.header-info h2'))).withContext(String(width)).toBeLessThan(3);
        expect(getComputedStyle(root.querySelector('.train-label')!).display).toBe('none');
      });
    }
  });

  it('ohne Datei fehlen Lernen, Abfragen und das ⋮; offline bleibt Abfragen, die Kopie öffnet sich aus dem ⋮', async () => {
    const shown = (el: HTMLElement) => ['.learn-btn', '.train-btn', '.head-more'].map(s => el.querySelector('.header-actions ' + s) !== null);
    expect(shown(await render('edit', { files: [] }))).toEqual([false, false, false]);
    TestBed.resetTestingModule();
    expect(shown(await render('edit'))).toEqual([true, true, true]);
    TestBed.resetTestingModule();
    const offline = await render('tree', { files: [], offline: true });
    expect(shown(offline)).toEqual([true, true, true]);
    expect(offline.querySelector('.head-more')!.classList).withContext('breit wäre das Menü leer').toContain('phone-only');
    TestBed.resetTestingModule();
    expect(menuOf(await render('edit', { files: [], hasCopy: true })).map(x => x.classList.contains('go-offline'))).toEqual([true]);
  });

  it('der Kopf ist in Linien und Baum gleich hoch', async () => {
    const heights: number[] = [];
    for (const mode of ['lines', 'tree'] as const) {
      TestBed.resetTestingModule();
      const el = await render(mode);
      document.body.appendChild(el);
      try { heights.push(Math.round(el.querySelector('.mode-tabs')!.getBoundingClientRect().bottom - el.querySelector('.detail-header')!.getBoundingClientRect().top)); } finally { el.remove(); }
    }
    expect(heights[0]).toBe(heights[1]);
  });

  // a1-rk-holes-zwei-hauptknoepfe: im Lochfinder ist „Löcher suchen“ der einzige Primärknopf.
  it('holes: Abfragen als Rahmenknopf, sonst gefüllt; Lochfinder-Werkzeug vorn, solange kein Loch gewählt ist', async () => {
    const holes = await render('holes');
    expect(holes.querySelector('.header-actions .train-btn')!.classList).toContain('mat-mdc-outlined-button');
    expect(holes.querySelector('.viewer-layout')!.classList).toContain('holes-idle');
    TestBed.resetTestingModule();
    const tree = await render('tree');
    expect(tree.querySelector('.header-actions .train-btn')!.classList).toContain('mat-mdc-unelevated-button');
    expect(tree.querySelector('.viewer-layout')!.classList).not.toContain('holes-idle');
  });
});

describe('RepertoireDetailComponent Linien durchsuchen', () => {
  const PGN = ['Hauptvariante|1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5', 'Zwei Springer|1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6', 'Damengambit|1. d4 d5 2. c4 e6']
    .map(x => x.split('|')).map(([n, m]) => `[Event "x"]\n[White "${n}"]\n[Black "K"]\n\n${m} *\n`).join('\n');

  beforeEach(() => localStorage.removeItem('rh.repertoire.linesBoard'));

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance, el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    comp.loading = false;
    comp.repertoire = { id: 7, name: 'R', isOwner: true, files: [{ id: 1, fileName: 'a.pgn' }] } as any;
    comp.viewerService.loadPgn(PGN);
    const refresh = () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
    refresh();
    const search = (text: string) => {
      const input = el.querySelector<HTMLInputElement>('.list-search input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      refresh();
    };
    return { comp, el, refresh, search, names: () => [...el.querySelectorAll('.line-players')].map(x => x.textContent!.trim()) };
  }

  it('findet Namen und Züge; ohne Treffer steht das da, geleert ist alles wieder da', async () => {
    const { el, search, names } = await make();
    expect(el.querySelector('.mode-lines .tab-count')!.textContent).toBe('3');
    search('damen');
    expect(names()).toEqual(['Damengambit']);
    search('Bc4 Nf6');
    expect(names()).toEqual(['Zwei Springer']);
    search('zzz');
    expect(el.querySelector('app-repertoire-lines .empty-state')!.textContent).toBe('repertoire.lines.noMatch');
    search('');
    expect(names().length).toBe(3);
  });

  it('Stellung und Suche grenzen gemeinsam ein, die Zahl unter dem Brett zählt nur die Stellung', async () => {
    const { comp, el, refresh, search, names } = await make();
    comp.onFilterMove({ from: 'e2', to: 'e4', san: 'e4', fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1' } as any);
    refresh();
    expect(names()).toEqual(['Hauptvariante', 'Zwei Springer']);
    search('haupt');
    expect(names()).toEqual(['Hauptvariante']);
    expect(el.querySelector('.filter-count')!.textContent).toBe('repertoire.positionFilter.matches');
    expect(comp.filteredLines.length).toBe(2);
  });

  it('das ⋮ zeigt beim Öffnen den Stand der Liste: Markierte, nur das Gefundene, Auswahl schaltet die Kästchen ein', async () => {
    const { comp, el, refresh, search } = await make();
    const list = comp.lineList()!;
    list.marked.replace(['x', 'y']);
    search('damen');
    el.querySelector<HTMLElement>('.head-more')!.click();
    refresh();
    expect(document.querySelector('.marked-item')!.textContent).toContain('(2)');
    expect(document.querySelector('.mat-mdc-menu-panel .menu-label')!.textContent).toBe('repertoire.lines.sr.scopeFound');
    expect(list.allKeys().length).toBe(1);
    expect(list.markedKeys()).withContext('auch ausgeblendete').toEqual(['x', 'y']);
    document.querySelector<HTMLElement>('.pick-item')!.click();
    refresh();
    expect(el.querySelectorAll('.line-pick').length).toBe(1);
    document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = '');
  });

  it('Handy: das Brett ist zu, bis man es öffnet (das Gerät merkt es sich); eine gesetzte Stellung bleibt zu sehen', async () => {
    const { comp, el, refresh } = await make();
    const shown = () => {
      let out: boolean[] = [];
      inFrame(el, 390, root => out = ['.board-toggle', '.board-section app-chess-board', '.filter-bar'].map(s => (root.querySelector(s)?.getBoundingClientRect().height ?? 0) > 0));
      return out;
    };
    expect(shown()).toEqual([true, false, false]);
    comp.filterStack = [{ san: 'e4', fen: 'x', lastMove: ['e2', 'e4'] }];
    refresh();
    expect(shown()).toEqual([true, false, true]);
    el.querySelector<HTMLElement>('.board-toggle')!.click();
    refresh();
    expect(shown()).toEqual([true, true, true]);
    expect(localStorage.getItem('rh.repertoire.linesBoard')).toBe('1');
  });
});

/** b1-rk-repertoire-filterbrett-fen-start: Endspiel-Repertoire (Linien ab einer FEN) — das Filterbrett steht in deren
 *  Ausgangsstellung statt in der Grundstellung (von dort traf der Filter nie eine Linie). */
describe('RepertoireDetailComponent Stellungsfilter ab FEN', () => {
  const FEN = '4k3/8/3K4/3P4/8/8/8/8 w - - 0 1';
  const game = (moves: string, fen = FEN) => `[Event "End"]\n[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n${moves} *\n`;

  async function make(pgn: string) {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.mode = 'lines';
    comp.viewerService.loadPgn(pgn);
    (comp as any).recomputeFilter();
    return comp;
  }

  it('Brett zeigt die gemeinsame Start-FEN, Filterzüge treffen die Linien, Zugnummern ab der FEN', async () => {
    const comp = await make(game('1. Kc6 Kd8 2. d6') + '\n' + game('1. Ke6 Kd8 2. d6'));
    expect(comp.boardFen).toBe(FEN);
    expect(comp.filterBoardActive).toBeTrue();
    comp.onFilterMove({ san: 'Ke6', from: 'd6', to: 'e6', fen: '4k3/8/4K3/3P4/8/8/8/8 b - - 1 1' } as any);
    expect(comp.visibleLines.length).toBe(1);
    expect(comp.filterMovesText).toBe('1.Ke6');
    comp.resetFilter();
    expect(comp.boardFen).toBe(FEN);
  });

  it('Linien aus verschiedenen Startstellungen: kein Filter, Brett zeigt die erste Startstellung', async () => {
    const other = '4k3/8/3K4/8/3P4/8/8/8 w - - 0 1';
    const comp = await make(game('1. Kc6 Kd8') + '\n' + game('1. Ke6 Kd8', other));
    expect(comp.filterBoardActive).toBeFalse();
    expect(comp.boardFen).toBe(FEN);
  });

  it('Stellung nur in einer Variante bzw. per Zugumstellung: die Server-Suche ergänzt die Linie (1.050.0)', async () => {
    const comp = await make('[Event "Rep"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 *\n\n'
      + '[Event "Rep"]\n[Result "*"]\n\n1. d4 Nf6 2. c4 e6 (2... d5 3. Nf3) 3. Nc3 *\n');
    comp.id = 7;
    const http = TestBed.inject(HttpTestingController);
    comp.onFilterMove({ san: 'd4', from: 'd2', to: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' } as any);
    http.expectOne('/api/repertoires/position-lookup').flush({ repertoires: [] });
    comp.onFilterMove({ san: 'd5', from: 'd7', to: 'd5', fen: 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2' } as any);
    expect(comp.visibleLines.length).toBe(1);                       // lokal nur die Hauptlinie der ersten Partie
    const req = http.expectOne('/api/repertoires/position-lookup');
    expect(req.request.body.fen).toContain('3p4/3P4');
    req.flush({ repertoires: [
      { repertoireId: 99, repertoireName: 'x', kind: 'Opening', shared: false, lines: [{ chapter: '', lineName: '', gameIndex: 1, ply: -1 }] },
      { repertoireId: 7, repertoireName: 'Rep', kind: 'Opening', shared: false, lines: [
        { chapter: '', lineName: '', gameIndex: 0, ply: 2 }, { chapter: '', lineName: '', gameIndex: 1, ply: -1 }] },
    ] });
    expect(comp.visibleLines.map(l => l.gameIndex)).toEqual([0, 1]);
    // eine neue Stellung bestellt die laufende Suche ab
    comp.undoFilterMove();
    const stale = http.expectOne('/api/repertoires/position-lookup');
    comp.resetFilter();
    expect(stale.cancelled).toBeTrue();
    expect(comp.filterStack.length).toBe(0);
    http.verify();
  });

  it('normales Repertoire bleibt bei der Grundstellung', async () => {
    const comp = await make('[Event "Rep"]\n[Result "*"]\n\n1. e4 e5 *\n');
    expect(comp.filterBoardActive).toBeTrue();
    expect(comp.boardFen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w')).toBeTrue();
  });
});

/** b1-rk-keine-beschreibung: der Detailkopf trägt keinen Untertitel „Keine Beschreibung“. */
describe('RepertoireDetailComponent Kopf ohne Beschreibung', () => {
  async function render(description: string | null) {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireExplorerService, useValue: { sources: () => of(null), run: () => of(null), effectiveSettings: () => of(null) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();   // ngOnInit (lädt per HttpClientTesting — bleibt offen)
    comp.loading = false;
    comp.mode = 'edit';
    comp.repertoire = { id: 1, name: 'Endspiel', description, files: [], isOwner: true } as any;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('ohne Beschreibung kein Untertitel', async () => {
    const el = await render(null);
    expect(el.querySelector('.header-info h2')?.textContent).toContain('Endspiel');
    expect(el.querySelector('.header-info .subtitle')).toBeNull();
    expect(el.textContent).not.toContain('noDescription');
  });

  it('mit Beschreibung steht sie als Untertitel', async () => {
    const el = await render('Bauernendspiele');
    expect(el.querySelector('.header-info .subtitle')?.textContent).toContain('Bauernendspiele');
  });
});

/** d3-rk-schwarz-repertoire-brett-nicht-gedreht: Brett aus Sicht der Kapitelfarbe, wie im Trainer. */
describe('RepertoireDetailComponent Brett-Ausrichtung (d3)', () => {
  // Najdorf endet mit dem Schwarz-Zug d6 → Schwarz-Kapitel; „Weiss“ endet mit Bb5 → Weiß-Kapitel.
  const BLACK = '[Event "Rep"]\n[Black "Najdorf"]\n\n1. e4 c5 2. Nf3 d6 *\n';
  const WHITE = '[Event "Rep"]\n[Black "Weiss"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n';

  async function make(pgn: string) {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.id = 78;
    comp.mode = 'lines';
    comp.viewerService.loadPgn(pgn);
    comp.trainableGames = comp.viewerService.games;
    comp.refreshChapterColors();
    return comp;
  }

  afterEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_78'));

  it('reines Schwarz-Repertoire: Brett gedreht, auch ohne gewählte Linie', async () => {
    const comp = await make(BLACK);
    expect(comp.boardFlipped).toBeTrue();
  });

  it('gemischt: ohne Linie Weiß unten, mit gewählter Schwarz-Linie gedreht', async () => {
    const comp = await make(WHITE + '\n' + BLACK);
    expect(comp.boardFlipped).toBeFalse();
    const black = comp.viewerService.lines.findIndex(l => l.chapter === 'Najdorf');
    comp.viewerService.selectLine(black);
    expect(comp.boardFlipped).toBeTrue();
    comp.viewerService.selectLine(comp.viewerService.lines.findIndex(l => l.chapter === 'Weiss'));
    expect(comp.boardFlipped).toBeFalse();
  });

  it('Kapitel ohne eigene Farbe (nur Info-Linien) folgen der Farbe des Repertoires', async () => {
    const comp = await make(BLACK);
    comp.viewerService.selectLine(0);
    comp.trainableGames = [];
    comp.refreshChapterColors();
    expect(comp.boardFlipped).toBeFalse();
    localStorage.setItem('rookhub_rep_color_78', '"b"');
    expect(comp.boardFlipped).toBeTrue();
    localStorage.removeItem('rookhub_rep_color_78');
  });

  it('eine eigene Farb-Festlegung im Linien-Panel dreht das Brett mit', async () => {
    const comp = await make(BLACK);
    localStorage.setItem('rookhub_rep_train_chaptercolor_78', JSON.stringify({ Najdorf: 'w' }));
    comp.refreshChapterColors();
    expect(comp.boardFlipped).toBeFalse();
  });
});

describe('RepertoireDetailComponent Neues Repertoire aus Auswahl', () => {
  const PGN = '[Event "Rep"]\n[White "A1"]\n[Black "Kapitel A"]\n[Result "*"]\n\n1. e4 e5 {[%alt c5]Offen} 2. Nf3 *\n\n'
    + '[Event "Rep"]\n[White "B1"]\n[Black "Kapitel B"]\n[Result "*"]\n\n1. d4 d5 (1... Nf6 2. c4) 2. c4 *\n\n'
    + '[Event "Rep"]\n[White "A2"]\n[Black "Kapitel A"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 *\n';

  async function make(result: unknown) {
    const { RepertoireService } = await import('../../core/repertoire.service');
    const { MatDialog } = await import('@angular/material/dialog');
    const create = jasmine.createSpy('create').and.returnValue(of({ id: 77 }));
    const uploadFile = jasmine.createSpy('uploadFile').and.returnValue(of({}));
    const open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(result) });
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireService, useValue: { create, uploadFile } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    (comp as any).lineActions.dialog = { open };
    comp.repertoire = { id: 13, name: 'Quelle', kind: 1, useForExtension: false } as any;
    comp.id = 13;
    comp.viewerService.loadPgn(PGN);
    return { comp, create, uploadFile, open, MatDialog };
  }

  it('legt ein privates Repertoire mit den Originalabschnitten der Auswahl an', async () => {
    const { comp, create, uploadFile, open } = await make({ name: 'Nur offen', gameIndices: [2, 0] });

    comp.onCreateSubset(['k-egal']);

    const data = open.calls.mostRecent().args[1].data;
    expect(data.repertoireName).toBe('Quelle');
    expect(data.lines.length).toBe(3);
    expect(data.markedKeys).toEqual(['k-egal']);
    expect(create).toHaveBeenCalledWith(jasmine.objectContaining({ name: 'Nur offen', isPublic: false, kind: 1, useForExtension: false }));
    const form = uploadFile.calls.mostRecent().args[1] as FormData;
    expect(uploadFile.calls.mostRecent().args[0]).toBe(77);
    const text = await (form.get('file') as File).text();
    expect(text).toBe('[Event "Rep"]\n[White "A1"]\n[Black "Kapitel A"]\n[Result "*"]\n\n1. e4 e5 {[%alt c5]Offen} 2. Nf3 *\n\n'
      + '[Event "Rep"]\n[White "A2"]\n[Black "Kapitel A"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 *\n');
    expect(text).not.toContain('d4');
  });

  it('übernimmt nur selbst gesetzte Kapitelfarben und die Farbe der Quelle, keine erkannten', async () => {
    const keys = ['rookhub_rep_train_chaptercolor_13', 'rookhub_rep_train_chaptercolor_77'];
    keys.forEach(k => localStorage.removeItem(k));
    localStorage.setItem(keys[0], JSON.stringify({ 'Kapitel A': 'b' }));
    const { comp, create } = await make({ name: 'Alles', gameIndices: [0, 1, 2] });
    comp.repertoire = { ...comp.repertoire, color: 'w' } as any;

    comp.onCreateSubset([]);

    expect(create.calls.mostRecent().args[0].color).toBe('w');
    expect(JSON.parse(localStorage.getItem(keys[1])!)).toEqual({ 'Kapitel A': 'b' });
    keys.forEach(k => localStorage.removeItem(k));
  });

  it('abgebrochen: nichts angelegt', async () => {
    const { comp, create } = await make(undefined);
    comp.onCreateSubset([]);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('RepertoireDetailComponent Baum: Pfeile + Ziehen', () => {
  const PGN = '[Event "Rep"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "Rep"]\n[Black "A"]\n\n1. e4 c5 *\n\n[Event "Rep"]\n[Black "B"]\n\n1. d4 d5 *\n';

  async function make() {
    localStorage.removeItem('rh.repertoire.treeArrows');
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const comp = TestBed.createComponent(RepertoireDetailComponent).componentInstance;
    comp.viewerService.loadPgn(PGN);
    comp.treeService.buildTreeFromGames(comp.viewerService.games);
    comp.mode = 'tree';
    spyOn(comp, 'loadTreePopularity');
    return comp;
  }

  it('Pfeile nur mit Schalter oder im Brett-Vollbild — dann je Fortsetzung einer, stabil zwischen Prüfläufen', async () => {
    const comp = await make();
    expect(comp.boardArrows).toEqual([]);
    comp.boardFullscreen = true;
    expect(comp.boardArrows.map(a => a.from + a.to).sort()).toEqual(['d2d4', 'e2e4']);
    expect(comp.boardArrows).toBe(comp.boardArrows);
    comp.boardFullscreen = false;
    comp.toggleTreeArrows();
    expect(comp.boardArrows.length).toBe(2);
    expect(localStorage.getItem('rh.repertoire.treeArrows')).toBe('1');
    // Weiß-Repertoire, Weiß am Zug: eigene Züge — e4 trägt zwei Linien, d4 eine → e4 dicker
    const w = new Map(comp.boardArrows.map(a => [a.to, a.lineWidth!]));
    expect(w.get('e4')!).toBeGreaterThan(w.get('d4')!);
    comp.mode = 'lines';
    expect(comp.boardArrows).toEqual([]);
  });

  it('Zurück: Knopf nur im Brett-Vollbild des Baums, geht einen Zug zurück; Pfeil links ebenso', async () => {
    const comp = await make();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const c = fixture.componentInstance;
    fixture.detectChanges();                                 // ngOnInit (lädt ohne Route nichts, setzt loading)
    c.viewerService.loadPgn(PGN);
    c.treeService.buildTreeFromGames(c.viewerService.games);
    c.repertoire = { id: 1, name: 'R', files: [], isOwner: true } as any;
    c.loading = false;
    c.mode = 'tree';
    spyOn(c, 'loadTreePopularity');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.tree-fs-back')).toBeNull();
    c.boardFullscreen = true;
    c.treeService.selectChild('e4');
    c.treeService.selectChild('c5');
    fixture.componentRef.changeDetectorRef.markForCheck();   // OnPush: im echten Ablauf markiert das Output-Ereignis
    fixture.detectChanges();
    const back = el.querySelector<HTMLButtonElement>('.tree-fs-back')!;
    expect(back).not.toBeNull();
    expect(back.closest('.cb-fs-host')).withContext('liegt im Vollbild-Teilbaum des Bretts').not.toBeNull();
    back.click();
    expect(c.treeService.breadcrumbs.map(b => b.san)).toEqual(['e4']);
    expect(c.shortcuts()).toEqual(['previous']);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(c.treeService.breadcrumbs.length).toBe(0);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('.tree-fs-back')!.disabled).toBeTrue();
    c.treeBack();
    expect(c.treeService.breadcrumbs.length).toBe(0);
    void comp;
  });

  it('Zug auf dem Brett folgt der Fortsetzung; ein fremder Zug springt zurück', async () => {
    const comp = await make();
    const resync = jasmine.createSpy('resync');
    spyOn(comp, 'board').and.returnValue({ resync } as any);
    comp.onBoardMove({ from: 'e2', to: 'e4', san: 'e4', fen: '' });
    expect(comp.treeService.breadcrumbs.map(b => b.san)).toEqual(['e4']);
    expect(comp.loadTreePopularity).toHaveBeenCalled();
    comp.onBoardMove({ from: 'g8', to: 'f6', san: 'Nf6', fen: '' });
    expect(resync).toHaveBeenCalled();
    expect(comp.treeService.breadcrumbs.map(b => b.san)).toEqual(['e4']);
    comp.onBoardMove({ from: 'c7', to: 'c5', san: 'c5', fen: '' });
    expect(comp.treeService.breadcrumbs.map(b => b.san)).toEqual(['e4', 'c5']);
  });
});

// Wunsch 03.12.: im Baum auf einer Stellung → „Linien dieser Stellung“ filtert die Linienliste darauf (FEN, Zugumstellung).
describe('RepertoireDetailComponent Baum → Linien dieser Stellung', () => {
  // Linie 3 erreicht 1. d4 d5 2. c4 e6 per Zugumstellung (1. c4 e6 2. d4 d5), Linie 2 nicht.
  const PGN = '[Event "Rep"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 3. Nc3 *\n\n'
    + '[Event "Rep"]\n[Result "*"]\n\n1. d4 d5 2. c4 c6 *\n\n'
    + '[Event "Rep"]\n[Result "*"]\n\n1. c4 e6 2. d4 d5 3. Nf3 *\n';

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    comp.id = 7;
    comp.viewerService.loadPgn(PGN);
    comp.treeService.buildTreeFromGames(comp.viewerService.games);
    (comp as any).recomputeFilter();
    comp.mode = 'tree';
    spyOn(comp, 'loadTreePopularity');
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    return { fixture, comp, nav };
  }

  it('übernimmt den Baum-Weg als Stellungsfilter, wechselt in die Linien und findet Zugumstellungen', async () => {
    const { comp, nav } = await make();
    for (const san of ['d4', 'd5', 'c4', 'e6']) comp.treeService.selectChild(san);
    comp.showTreePositionLines();
    expect(comp.mode).toBe('lines');
    expect(nav).toHaveBeenCalledWith([], { queryParams: { mode: 'lines', line: null, ply: null },
      queryParamsHandling: 'merge', replaceUrl: true });
    expect(comp.filterStack.map(f => f.san)).toEqual(['d4', 'd5', 'c4', 'e6']);
    expect(comp.filterMovesText).toBe('1.d4 d5 2.c4 e6');
    expect(comp.filterBoardActive).toBeTrue();
    expect(comp.boardFen).toBe(comp.treeService.currentFen);
    expect(comp.boardLastMove).toEqual(['e7', 'e6']);
    expect(comp.visibleLines.map(l => l.gameIndex)).toEqual([0, 2]);
    // Treffer per Zugumstellung öffnet direkt an der Stellung (nach 2. d4 d5 = Halbzug 4)
    comp.onLineSelected(comp.viewerService.lines.findIndex(l => l.gameIndex === 2));
    expect(comp.viewerService.currentMoveIndex).toBe(3);
    TestBed.inject(HttpTestingController).match('/api/repertoires/position-lookup');
  });

  it('eine offene Linie wird geschlossen; ✕ hebt den Filter wieder auf', async () => {
    const { comp } = await make();
    comp.viewerService.selectLine(1);
    comp.treeService.selectChild('d4');
    comp.showTreePositionLines();
    expect(comp.viewerService.selectedLineIndex).toBe(-1);
    expect(comp.visibleLines.map(l => l.gameIndex)).toEqual([0, 1]);   // 1. c4 e6 2. d4 ist eine andere Stellung
    comp.resetFilter();
    expect(comp.filterStack.length).toBe(0);
    expect(comp.visibleLines.length).toBe(3);
    TestBed.inject(HttpTestingController).match('/api/repertoires/position-lookup');
  });

  it('an der Wurzel tut der Knopf nichts; im Baum-Panel steht er erst ab dem ersten Zug', async () => {
    const { fixture, comp, nav } = await make();
    comp.showTreePositionLines();
    expect(comp.mode).toBe('tree');
    expect(nav).not.toHaveBeenCalled();
    fixture.detectChanges();
    comp.repertoire = { id: 7, name: 'R', files: [], isOwner: true } as any;
    comp.loading = false;
    comp.mode = 'tree';
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.filter-lines-btn')).toBeNull();
    comp.treeService.selectChild('d4');
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const btn = el.querySelector<HTMLButtonElement>('.filter-lines-btn')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain('repertoire.tree.filterLines');
    btn.click();
    expect(comp.mode).toBe('lines');
    expect(comp.filterStack.map(f => f.san)).toEqual(['d4']);
    TestBed.inject(HttpTestingController).match('/api/repertoires/position-lookup');
  });
});

/** Delta-Review 2026-11-09, F1-005: Ladefehler ergaben eine leere Seite, ein PGN-Fehler ein scheinbar leeres Repertoire. */
describe('RepertoireDetailComponent Ladefehler (F1-005)', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), el: fixture.nativeElement as HTMLElement };
  }
  const isDetail = (r: { url: string }) => /\/repertoires\/\d+$/.test(r.url);
  const isPgn = (r: { url: string }) => /\/repertoires\/\d+\/pgn$/.test(r.url);

  it('Repertoire lädt nicht → app-load-error; Wiederholen lädt neu', async () => {
    const { fixture, http, el } = await render();
    http.expectOne(isDetail).flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne(isDetail).flush({ id: 7, name: 'R', description: null, isOwner: true, files: [] });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.detail-container')).not.toBeNull();
  });

  it('PGN lädt nicht → eigener Hinweis statt leerem Repertoire; Wiederholen holt das PGN neu', async () => {
    const { fixture, http, el } = await render();
    http.expectOne(isDetail).flush({ id: 7, name: 'R', description: null, isOwner: true, files: [] });
    http.expectOne(isPgn).flush('x', { status: 503, statusText: 'err' });
    fixture.detectChanges();
    const hint = el.querySelector('app-load-error.pgn-error');
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toContain('repertoire.detail.pgnLoadFailed');
    (hint!.querySelector('button') as HTMLButtonElement).click();
    http.expectOne(isPgn).flush('');
    fixture.detectChanges();
    expect(el.querySelector('app-load-error.pgn-error')).toBeNull();
  });
});

// C-012: die Dateiverwaltung erfährt Sperre und Chessable-Herkunft.
describe('RepertoireDetailComponent Sperre', () => {
  it('reicht ownEditsLocked und Chessable an die Dateiverwaltung weiter', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    spyOn(comp as any, 'loadRepertoire');
    comp.repertoire = { id: 13, name: 'Französisch', files: [], isOwner: true, ownEditsLocked: true, chessableCourseId: '9' } as any;
    comp.loading = false;
    comp.mode = 'edit';
    fixture.detectChanges();
    const note = (fixture.nativeElement as HTMLElement).querySelector('app-repertoire-edit .lock-note');
    expect(note?.textContent).toContain('repertoire.lock.filesLocked');
    expect(note?.textContent).toContain('repertoire.lock.chessableHint');
  });
});

/** DESIGN 5.14: angezeigte Züge in den Figurenbuchstaben der Oberflächensprache. */
describe('RepertoireDetailComponent Figurenbuchstaben', () => {
  const PGN = '[Event "Rep"]\n[Result "*"]\n\n1. Nf3 Nf6 2. g3 *\n';

  async function make() {
    await TestBed.configureTestingModule({
      imports: [RepertoireDetailComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('de', { repertoire: { tree: { notInRepertoire: '{{san}} steht nicht im Repertoire' } } });
    tr.use('de');
    const fixture = TestBed.createComponent(RepertoireDetailComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();
    comp.viewerService.loadPgn(PGN);
    comp.treeService.buildTreeFromGames(comp.viewerService.games);
    comp.repertoire = { id: 7, name: 'R', description: null, isOwner: true, files: [] } as any;
    comp.loading = false;
    spyOn(comp, 'loadTreePopularity');
    return { fixture, comp };
  }

  it('Stellungsfilter: Zugfolge und Tooltip deutsch, der Filter selbst englisch', async () => {
    const { fixture, comp } = await make();
    comp.mode = 'tree';
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    for (const san of ['Nf3', 'Nf6']) comp.treeService.selectChild(san);
    comp.showTreePositionLines();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const moves = (fixture.nativeElement as HTMLElement).querySelector('.filter-moves')!;
    expect(moves.textContent).toBe('1.Sf3 Sf6');
    expect(moves.getAttribute('title')).toBe('1.Sf3 Sf6');
    expect(comp.filterStack.map(f => f.san)).toEqual(['Nf3', 'Nf6']);
  });

  it('Zug außerhalb des Repertoires: die Meldung nennt Sc3', async () => {
    const { comp } = await make();
    comp.mode = 'tree';
    const quick = spyOn((comp as any).snackbar, 'quick');
    comp.onTreeBoardMove({ from: 'b1', to: 'c3', san: 'Nc3' } as any);
    expect(quick).toHaveBeenCalledOnceWith('Sc3 steht nicht im Repertoire');
  });
});
