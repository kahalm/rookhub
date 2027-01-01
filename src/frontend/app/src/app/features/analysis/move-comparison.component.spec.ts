import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { MoveComparisonComponent, arrowOf, play } from './move-comparison.component';
import { numberedLine } from './move-comparison.service';
import { setSanNotation } from '../../shared/chess/san-notation';

/** 1.e4 d5 — Weiß am Zug: exd5 (bester) gegen Nc3. */
const SCANDI = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';

const comparison = (extra: object = {}) => ({
  id: 7, fen: SCANDI, title: null, depth: 22, status: 'done', error: null, whiteToMove: true, bestUci: 'e4d5',
  language: 'de', explanationsAvailable: true, pending: 0, total: 4, createdAt: '2026-09-29T18:00:00Z', finishedAt: null,
  candidates: [
    { uci: 'e4d5', san: 'exd5', state: 'done', depth: 22, evalText: '+0.45', isBest: true, explanation: null, tests: [],
      replies: [{ uci: 'd8d5', san: 'Qxd5', evalText: '+0.45', line: ['Qxd5', 'Nc3', 'Qa5'] }] },
    { uci: 'b1c3', san: 'Nc3', state: 'done', depth: 22, evalText: '+0.20', isBest: false,
      explanation: 'Nach Sc3 nimmt dein Gegner mit dxe4 den Bauern.',
      replies: [
        { uci: 'd5e4', san: 'dxe4', evalText: '+0.20', line: ['dxe4', 'Nxe4'] },
        { uci: 'g8f6', san: 'Nf6', evalText: '+0.35', line: ['Nf6', 'e5'] },
      ],
      tests: [
        { replyUci: 'd5e4', replySan: 'dxe4', state: 'illegal', depth: 0, evalText: null, line: [] },
        { replyUci: 'g8f6', replySan: 'Nf6', state: 'done', depth: 22, evalText: '+0.70', line: ['c4', 'c6'] },
      ] },
  ],
  ...extra,
});

describe('MoveComparisonComponent', () => {
  afterEach(() => setSanNotation('language'));

  function make() {
    TestBed.configureTestingModule({
      imports: [MoveComparisonComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '7' })) } }],
    });
    const fixture = TestBed.createComponent(MoveComparisonComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }

  it('helpers play moves, draw arrows and number lines', () => {
    expect(play(SCANDI, ['e4d5', 'Qxd5'])?.last).toEqual(['d8', 'd5']);
    expect(play(SCANDI, ['e4d5', 'dxe4'])).toBeNull();
    expect(arrowOf(SCANDI, 'Nc3', 'green')).toEqual({ from: 'b1', to: 'c3', brush: 'green' });
    expect(numberedLine(SCANDI, ['exd5', 'Qxd5', 'Nc3'])).toBe('2.exd5 Qxd5 3.Nc3');
    expect(numberedLine(play(SCANDI, ['b1c3'])!.fen, ['dxe4', 'Nxe4'])).toBe('2...dxe4 3.Nxe4');
  });

  it('shows the ranking, the explanation and why the reply fails against the best move', fakeAsync(() => {
    const { fixture, c, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();

    expect(getComputedStyle(fixture.nativeElement.querySelector('.caption')).fontFamily).withContext('Worte in Textschrift (d16)').not.toContain('Mono');
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('moveCompare.page.best');
    expect(text).toContain('Nach Sc3 nimmt dein Gegner mit dxe4 den Bauern.');
    expect(text).toContain('moveCompare.page.notPossible');
    expect(text).toContain('3.c4 c6');
    expect(c.weaker().map(w => w.san)).toEqual(['Nc3']);
    // Ohne Auswahl: je Kandidat ein Pfeil, der beste grün
    expect(c.boardArrows()).toEqual([
      { from: 'e4', to: 'd5', brush: 'green', label: '1' }, { from: 'b1', to: 'c3', brush: 'paleBlue', lineWidth: 10, label: '2' },
    ]);
    // Ohne fertige Rangfolge keine Ziffer (die Liste zeigt dort „·“)
    c.data.set({ ...c.data()!, bestUci: null });
    expect(c.boardArrows().some(a => 'label' in a)).toBeFalse();
    c.data.set(comparison() as never);

    // Klick auf „Nf6 gegen exd5": Stellung nach 2.exd5 Nf6, Pfeil für die eigene Erwiderung c4
    const best = c.best()!;
    c.showTest(best, best === c.data()!.candidates[0] ? c.data()!.candidates[1].tests[1] : best.tests[0]);
    expect(c.boardFen()).toBe(play(SCANDI, ['e4d5', 'g8f6'])!.fen);
    expect(c.boardArrows()).toEqual([{ from: 'c2', to: 'c4', brush: 'green' }]);
    c.reset();
    expect(c.boardFen()).toBe(SCANDI);

    // Fertig: kein weiteres Nachfragen
    tick(10_000);
    http.verify();
    discardPeriodicTasks();
  }));

  // v1-rk-san-english-in-de-ui: auf Deutsch „Sc3"/„2...Sf6" statt „Nc3"/„2...Nf6" — die Pfeile bleiben auf englischem SAN.
  it('shows the moves in the piece letters of the UI language, arrows unaffected', fakeAsync(() => {
    const { fixture, c, http } = make();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', {});
    t.use('de');
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();

    expect(c.moveLabel('Nc3')).toBe('2.Sc3');
    const sans = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.cand-row .san')).map(x => x.textContent!.trim());
    expect(sans).toEqual(['2.exd5', '2.Sc3']);
    expect(fixture.nativeElement.textContent).toContain('2...Sf6');
    expect(fixture.nativeElement.textContent).not.toContain('Nf6');
    expect(c.boardArrows()).toContain({ from: 'b1', to: 'c3', brush: 'paleBlue', lineWidth: 10, label: '2' });
    tick(10_000);
    discardPeriodicTasks();
  }));

  it('Figurensymbole: Kandidaten, Antworten und Erwiderungen für Vorleser mit den Buchstaben der Sprache', fakeAsync(() => {
    const { fixture, http } = make();
    setSanNotation('figurine');   // erst jetzt: der PreferencesService der Seite setzt beim Anlegen den Gerätewert
    TestBed.inject(TranslateService).use('de');
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const row = el.querySelectorAll('button.cand-row')[1];
    expect(row.textContent).toContain('2.♘c3');
    expect(row.getAttribute('aria-label')).toBe('2 2.Sc3 +0.20');
    const cells = Array.from(el.querySelectorAll('button.cell')).map(b => b.getAttribute('aria-label'));
    expect(cells).toContain('2...Sf6 +0.35');
    expect(cells).toContain('+0.70 moveCompare.page.yourReply 3.c4 c6');
    tick(10_000);
    discardPeriodicTasks();
  }));

  const WHAT_IFS = [
    { kind: 'defence', path: ['dxe4'], san: 'd3', evalText: '-0.40', line: ['exd3', 'Bxd3'] },
    { kind: 'bestMoveTry', path: [], san: 'Nf6', evalText: '+0.70', line: ['c4', 'c6'] },
    { kind: 'defence', path: ['dxe4'], san: 'Qh8', evalText: '-9.00', line: [] },   // geht nicht → fehlt
  ];
  const withWhatIfs = () => {
    const base = comparison();
    return { ...base, candidates: [base.candidates[0], { ...base.candidates[1], whatIfs: WHAT_IFS }] };
  };

  it('Was, wenn …?: ab Werk zu, aufgeklappt je Gruppe die Linien; jeder Zug stellt seine Stellung aufs Brett', fakeAsync(() => {
    const { fixture, c, http } = make();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', {});
    t.use('de');
    http.expectOne('/api/move-comparisons/7').flush(withWhatIfs());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector<HTMLButtonElement>('.wi-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#' + toggle.getAttribute('aria-controls'))).not.toBeNull();
    expect(el.querySelector('.wi-row')).toBeNull();

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = Array.from(el.querySelectorAll('.wi-row'));
    expect(rows.map(r => r.textContent!.replace(/\s+/g, ' ').trim()))
      .toEqual(['2...dxe4 3.d3 exd3 4.Lxd3 -0.40', '2...Sf6 3.c4 c6 +0.70']);
    expect(Array.from(el.querySelectorAll('.wi .mv.key')).map(b => b.textContent!.trim())).toEqual(['3.d3', '2...Sf6']);

    const click = (row: number, i: number) => { (rows[row].querySelectorAll('.mv')[i] as HTMLButtonElement).click(); fixture.detectChanges(); };
    click(0, 1);   // 3.d3: danach schlägt der Gegner — roter Pfeil
    expect(c.boardFen()).toBe(play(SCANDI, ['b1c3', 'dxe4', 'd3'])!.fen);
    expect(c.boardArrows()).toEqual([{ from: 'e4', to: 'd3', brush: 'red' }]);
    expect(c.view()!.caption).toBe('2.Sc3 dxe4 3.d3');
    expect(rows[0].querySelectorAll('.mv')[1].classList).toContain('active');
    click(1, 0);   // andere Antwort auf den BESTEN Zug
    expect(c.boardFen()).toBe(play(SCANDI, ['e4d5', 'g8f6'])!.fen);
    expect(c.boardArrows()).toEqual([{ from: 'c2', to: 'c4', brush: 'green' }]);

    toggle.click();
    fixture.detectChanges();
    expect(el.querySelector('.wi-row')).toBeNull();
    tick(10_000);
    discardPeriodicTasks();
  }));

  it('Was, wenn …?: ohne Zusatzlinien (alte Vergleiche, alter Server) kein Abschnitt', fakeAsync(() => {
    const { fixture, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.wi-toggle')).toBeNull();
    discardPeriodicTasks();
  }));

  it('polls while the comparison is running and stops once it is done', fakeAsync(() => {
    const { fixture, c, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(comparison({ status: 'candidates', bestUci: null, pending: 2 }));
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect(c.running()).toBeTrue();
    expect(c.weaker()).toEqual([]);

    tick(3_000);
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);   // fertig geworden → Liste frisch
    fixture.detectChanges();
    expect(c.running()).toBeFalse();
    tick(9_000);
    http.verify();
    discardPeriodicTasks();
  }));

  // b1-rk-zuege-vergleichen-zwei-knoepfe: zwei gleiche Knöpfe zum Analysebrett, darunter allein „Fertig.". Jetzt ein
  // Rücklink (Textknopf) über dem Titel, im Kopf nur „Im Analysebrett öffnen"; die Statuszeile nur solange gerechnet wird.
  it('heads the page with a back link and one action; the status line only while not done', fakeAsync(() => {
    const { fixture, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(comparison({ status: 'candidates', bestUci: null, pending: 2 }));
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const back = el.querySelector('a.back-link')!;
    expect(back.textContent).toContain('moveCompare.page.back');
    expect(back.hasAttribute('mat-button')).toBeTrue();
    expect(back.compareDocumentPosition(el.querySelector('h1')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const actions = el.querySelectorAll('.header a[mat-stroked-button]');
    expect(actions.length).toBe(1);
    expect(actions[0].textContent).toContain('moveCompare.page.openInBoard');
    expect(el.querySelector('.status')?.textContent).toContain('moveCompare.page.status.candidates');

    tick(3_000);
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect(el.querySelector('.status')).toBeNull();
    discardPeriodicTasks();
  }));

  it('keeps the status line when the comparison failed', fakeAsync(() => {
    const { fixture, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(comparison({ status: 'failed', error: 'boom' }));
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.status.failed')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('says so when the comparison is gone', fakeAsync(() => {
    const { fixture, c, http } = make();
    http.expectOne('/api/move-comparisons/7').flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect(c.notFound()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('moveCompare.page.notFound');
    discardPeriodicTasks();
  }));

  // d3-rk-vergleich-vorzeichen-widerspruch: Schwarz am Zug — die Werte kommen aus Sicht von Schwarz (wie die Begründung),
  // die Seite sagt das einmal, und der beste Zug ist nie rot (auch wenn Schwarz schlecht steht).
  it('names the point of view and never colours the best move red', fakeAsync(() => {
    const { fixture, http } = make();
    const base = comparison() as ReturnType<typeof comparison> & { candidates: { evalText: string | null }[] };
    base.candidates[0].evalText = '-0.30';
    base.candidates[1].evalText = '-1.20';
    http.expectOne('/api/move-comparisons/7').flush({ ...base, whiteToMove: false });
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.perspective')?.textContent).toContain('moveCompare.page.perspectiveBlack');
    const evs = Array.from(el.querySelectorAll('.cand-row .ev'));
    expect(evs.map(e => e.textContent!.trim())).toEqual(['-0.30', '-1.20']);
    expect(evs[0].classList).not.toContain('neg');
    expect(evs[1].classList).toContain('neg');
    expect(el.querySelector('.pair .evals .ev')!.classList).not.toContain('neg');
    discardPeriodicTasks();
  }));

  // d3-rk-vergleich-leere-seite-balken: 502 nach den Wiederholungen ließ den Ladebalken für immer stehen.
  it('switching to another comparison while the first still loads shows the new one, not the old (F2-023)', fakeAsync(() => {
    const params = new BehaviorSubject(convertToParamMap({ id: '7' }));
    TestBed.configureTestingModule({
      imports: [MoveComparisonComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { paramMap: params } }],
    });
    const fixture = TestBed.createComponent(MoveComparisonComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const slowA = http.expectOne('/api/move-comparisons/7');
    http.expectOne('/api/move-comparisons').flush([]);
    params.next(convertToParamMap({ id: '8' }));            // Wechsel zu B, A läuft noch
    expect(slowA.cancelled).toBeTrue();
    http.expectOne('/api/move-comparisons/8').flush(comparison({ id: 8 }));
    http.match('/api/move-comparisons').forEach(r => r.flush([]));
    expect(c.data()?.id).toBe(8);
    discardPeriodicTasks();
  }));

  it('shows a load error with retry instead of an endless bar when loading fails', fakeAsync(() => {
    const { fixture, c, http } = make();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-loading-spinner')).not.toBeNull();
    expect(el.querySelector('mat-progress-bar')).toBeNull();
    http.expectOne('/api/move-comparisons/7').flush(null, { status: 502, statusText: 'Bad Gateway' });
    http.expectOne('/api/move-comparisons').flush([]);
    fixture.detectChanges();
    expect(c.notFound()).toBeFalse();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('mat-progress-bar')).toBeNull();

    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne('/api/move-comparisons/7').flush(comparison());
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.cand-row')).not.toBeNull();
    discardPeriodicTasks();
  }));

  // b1-rk-analyse-unterseiten-brett-1920: bei 1920 × 1080 blieb das Brett auf 376 px. Karma läuft 1 400 px breit → Regel als Text.
  it('ab 1200 px wächst das Brett bis 620 px bzw. Fensterhöhe', () => {
    const css = (((MoveComparisonComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
    const at = css.indexOf('@media(min-width:1200px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/^@media\(min-width:1200px\)\{\.body(\[[^\]]*\])?\{grid-template-columns:minmax\(260px,min\(620px,(calc\()?100vh-260px\)?\)\)1fr/);
  });
  it('club game (?clubGame=): reads through the game, back to the game, no history, hides „not possible“ tests', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [MoveComparisonComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: {
          paramMap: of(convertToParamMap({ id: '7' })), snapshot: { queryParamMap: convertToParamMap({ clubGame: '236' }) } } }],
    });
    const fixture = TestBed.createComponent(MoveComparisonComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/league/club/games/236/comparisons/7').flush(comparison());
    http.expectNone('/api/move-comparisons');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('moveCompare.page.backToGame');
    expect(el.textContent).not.toContain('moveCompare.page.notPossible');
    expect(el.textContent).toContain('3.c4 c6');
    expect(fixture.componentInstance.shownReplies(fixture.componentInstance.weaker()[0]).map(r => r.san)).toEqual(['Nf6']);
    http.verify();
    discardPeriodicTasks();
  }));
});
