import { TestBed, fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ANALYSIS_POLL_MS, GamesListComponent, fullMoves, SEARCH_DEBOUNCE_MS, SEARCH_TAKE } from './games-list.component';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { MatDialog } from '@angular/material/dialog';
import { inFrame } from '../../testing/phone-frame';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { SnackbarService } from '../../core/snackbar.service';
import { GameRoastDialogComponent } from './game-roast-dialog.component';
import { ScoresheetPhotoDialogComponent } from './scoresheet-photo-dialog.component';

describe('GamesListComponent', () => {
  // d15: schmale Liste in echter Breite, mit und ohne Genauigkeit.
  describe('schmale Liste (d15)', () => {
    async function page() {
      const de = await loadTranslations('de');
      const { fixture, http } = await setup();
      applyTranslations('de', de);
      fixture.detectChanges();
      const row = (id: number, over: object) => ({ id, source: 'pgn', white: 'Weißspieler, Anna', black: 'Schwarzspieler, Ben', result: '1-0', moveCount: 85,
        shareToken: 't', createdAt: '2026-07-16T00:00:00Z', classifier1: 'Liga', classifier2: '2026', ...over });
      http.expectOne(r => r.method === 'GET' && r.url.startsWith('/api/games') && !r.url.startsWith('/api/games/'))
        .flush([row(1, { analysis: { status: 'done', accuracyWhite: 85.2, accuracyBlack: 79.1 } }), row(2, { mistakes: { solved: 1, total: 2, open: 1 } })]);
      http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: false, ownEngine: false, openGames: 0, maxGames: 5 });
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('Angaben beginnen unter den Namen, kein nackter Strich, nichts läuft über', async () => {
      const el = await page();
      expect(getComputedStyle(el.querySelector('.no-analysis')!.parentElement!).display).withContext('breite Tabelle').not.toBe('none');
      for (const w of [320, 360, 390, 480]) {
        inFrame(el, w, root => {
          const [done, bare] = Array.from(root.querySelectorAll<HTMLElement>('.row.game'));
          const box = (r: HTMLElement, s: string) => r.querySelector(s)!.getBoundingClientRect();
          expect(box(bare, '.no-analysis').width).withContext(`${w}: Strich`).toBe(0);
          for (const [r, first] of [[done, '.accuracy'], [bare, '.moves']] as const) {
            const names = box(r, '.players');
            expect(Math.abs(box(r, first).left - names.left)).withContext(`${w}: ${first} an der Namenskante`).toBeLessThanOrEqual(1);
            for (const s of ['.moves', '.date']) expect(box(r, s).left).withContext(`${w}: ${s} nie links der Namen`).toBeGreaterThanOrEqual(names.left - 1);
            expect(box(r, first).top).withContext(`${w}: ${first} unter den Namen`).toBeGreaterThanOrEqual(names.bottom);
            expect(box(r, '.score').top).withContext(`${w}: Ergebnis neben den Namen`).toBeLessThan(names.bottom);
            expect(r.scrollWidth).toBeLessThanOrEqual(r.clientWidth);
          }
          expect(Math.abs(box(bare, '.mistakes').left - box(bare, '.players').left)).withContext(`${w}: Fußzeile`).toBeLessThanOrEqual(1);
        });
      }
    });

    it('480 × 640: Häkchen unter Suche und „Filter“, Suchfeld breit genug, Liste beginnt über 40 % der Höhe', async () => {
      // Rahmen der App: die gemeinsamen Maße niedriger Fenster (styles.scss) hängen an „app-navbar ~ main“.
      const shell = document.createElement('div');
      shell.innerHTML = '<app-navbar></app-navbar><main></main>';
      shell.lastElementChild!.appendChild((await page()).cloneNode(true));
      const m = inFrame(shell, 480, root => {
        root.ownerDocument.body.style.margin = '0';
        const box = (s: string) => root.querySelector(s)!.getBoundingClientRect();
        return { search: box('.games-search'), mine: box('.only-mine'), filter: box('.filters-toggle'), row: box('.row.game').top - root.getBoundingClientRect().top };
      }, 640);
      expect(m.search.width).toBeGreaterThan(250);
      expect(m.mine.top).toBeGreaterThanOrEqual(m.search.bottom);
      expect(m.filter.top).toBeLessThan(m.search.bottom);
      expect(m.row + 56).toBeLessThanOrEqual(256);
    });
  });

  async function setup() {
    await TestBed.configureTestingModule({
      imports: [GamesListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    // Prozent in der Schreibweise der Oberfläche (e1-rk-percent-space-en): englisch „25%“ ohne Leerzeichen.
    TestBed.inject(TranslateService).use('en');
    return { fixture: TestBed.createComponent(GamesListComponent), http: TestBed.inject(HttpTestingController) };
  }

  it('creates (template AOT-compiles + DI resolves)', async () => {
    const { fixture } = await setup();
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('a failed load shows app-load-error with retry, not the empty state (F2-006)', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    const isList = (req: { method: string; url: string }) => req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/');
    http.expectOne(isList).flush(null, { status: 500, statusText: 'Server Error' });
    http.match('/api/game-analyses/guess/status').forEach(r => r.flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).toBeTruthy();
    expect(el.querySelector('.empty-state')).toBeNull();
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne(isList).flush([]);
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.empty-state')).toBeTruthy();
  });

  // Reihenfolge (1.081.1): der SERVER sortiert nach dem Datum der Spalte (playedAt, sonst createdAt; neueste zuerst) VOR
  // dem Deckel `take` — die Seite fragt ohne Sortier-Parameter, sortiert nicht um und merkt sich keine Sortierung.
  it('shows the games in server order (date desc) and the date column uses playedAt, falling back to createdAt', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    const req = http.expectOne(r => r.method === 'GET' && r.url.startsWith('/api/games') && !r.url.startsWith('/api/games/'));
    expect(req.request.url).not.toMatch(/sort|order/i);
    req.flush([
      { id: 1, source: 'pgn', white: 'a', black: 'b', result: '1-0', moveCount: 3, shareToken: 't1',
        playedAt: '2026-11-20T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
      { id: 2, source: 'pgn', white: 'c', black: 'd', result: '0-1', moveCount: 3, shareToken: 't2',
        createdAt: '2025-06-15T00:00:00Z' },
      { id: 3, source: 'pgn', white: 'e', black: 'f', result: '1/2-1/2', moveCount: 3, shareToken: 't3',
        playedAt: '2019-05-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' },
    ]);
    http.match('/api/game-analyses/guess/status').forEach(r => r.flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 }));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.shownGames().map(g => g.id)).toEqual([1, 2, 3]);
    const dates = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.date')).map(d => d.textContent!.trim());
    expect(dates.length).toBe(3);
    expect(dates[0]).toContain('2026');
    expect(dates[0]).toContain('Nov');
    expect(dates[1]).toContain('2025');
    expect(dates[2]).toContain('2019');
  });

  // d2-rk-games-kopfaktionen: „PGN hochladen" schwebte mitten in der Kopfzeile — beide Knöpfe stehen gruppiert rechts
  // in .header-actions (DESIGN 5.1), sekundär zuerst.
  it('groups the header buttons in .header-actions next to the title', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/'))
      .flush([{ id: 4, source: 'lichess', white: 'a', black: 'b', result: '1-0', moveCount: 3, shareToken: 't', createdAt: '2026-07-16T00:00:00Z' }]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    const header = fixture.nativeElement.querySelector('.header') as HTMLElement;
    expect(header.querySelector(':scope > h1')).not.toBeNull();
    const actions = Array.from(header.querySelectorAll(':scope > .header-actions > *')) as HTMLElement[];
    expect(actions.map(a => a.className.includes('pgn-upload') ? 'pgn' : a.className.includes('mistakes-collection') ? 'mistakes' : '?'))
      .toEqual(['mistakes', 'pgn']);
    // d15: genau ein gefüllter Hauptknopf, ganz rechts wie bei Kursen und E-Books.
    expect(actions.map(a => a.classList.contains('mat-mdc-unelevated-button'))).toEqual([false, true]);
  });

  // „Partie analysieren" in der Liste (seit 0.512.0): kein PGN mehr nachladen — der Server hat es —, und man
  // bleibt auf der Seite; die Kurve steht danach im Nachspiel-Dialog. Vorher ging es auf /guess, wo eine
  // solche Analyse gar nicht mehr erscheint.
  it('analyze: posts to the game\'s analyze endpoint, loads no PGN and stays on the page', async () => {
    const { fixture, http } = await setup();
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.detectChanges(); // ngOnInit: Liste, Profil, Status
    http.expectOne(req => req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/'))
      .flush([{ id: 4, source: 'lichess', white: 'a', black: 'b', result: '1-0', moveCount: 3, shareToken: 't', createdAt: '2026-07-16T00:00:00Z' }]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).click();

    http.expectNone('/api/games/4');
    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });   // Vorgabe „mit Engine“ (0.855.0)
    const post = http.expectOne({ method: 'POST', url: '/api/games/4/analyze' });
    // Die Sprache der Seite reist mit — darin schreibt der Server danach Erklärungen und Roasts (0.540.0).
    expect(post.request.body).toEqual({ lang: 'en' });
    post.flush({ analysis: { id: 9 }, reused: true });
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.componentInstance.analyzingId).toBeNull();
    // Danach holt die Liste den Stand — der Knopf wird zum Fortschritt.
    http.expectOne(req => req.method === 'GET' && req.url.startsWith('/api/games?')).flush([]);
  });

  const game = (analysis: object | null) => ({
    id: 4, source: 'lichess', white: 'a', black: 'b', result: '1-0', moveCount: 40, shareToken: 't',
    createdAt: '2026-07-16T00:00:00Z', analysis,
  });
  const listRequest = (req: { method: string; url: string }) =>
    req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/');

  // Gewünscht 2026-09-24: „anstelle des Icons die % stehen, die schon analysiert sind (und sich aktualisieren)".
  it('running analysis: shows the percentage instead of the analyze button and refreshes every 10 s while it runs', fakeAsync(async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([game({ status: 'running', analyzed: 10, total: 40 })]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 1, maxGames: 5 });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('button.analyze')).toBeNull();
    expect(el.querySelector('.progress')!.textContent!.trim()).toBe('25%');
    expect(el.querySelector('.accuracy')).toBeNull();

    tick(ANALYSIS_POLL_MS);
    http.expectOne(listRequest).flush([game({ status: 'running', analyzed: 30, total: 40 })]);
    fixture.detectChanges();
    expect(el.querySelector('.progress')!.textContent!.trim()).toBe('75%');

    // Fertig: kein Nachfragen mehr, kein Knopf, die Genauigkeit beider Seiten bei den Partie-Daten.
    tick(ANALYSIS_POLL_MS);
    http.expectOne(listRequest).flush([game({ status: 'done', analyzed: 40, total: 40, accuracyWhite: 87.4, accuracyBlack: 71.6 })]);
    fixture.detectChanges();
    expect(el.querySelector('.progress')).toBeNull();
    expect(el.querySelector('button.analyze')).toBeNull();
    // Je Seite eine Zeile, auf Höhe des Spielernamens daneben.
    // Farbquadrate wie vor den Namen: ♚ sähe in heller Schrift auf dunklem Grund wie Weiß aus.
    const sides = Array.from(el.querySelectorAll('.accuracy > span'));
    expect(sides.map(e => e.textContent!.trim())).toEqual(['games.review.white 87%', 'games.review.black 72%']);
    expect(sides.map(e => e.querySelector('.dot')!.className)).toEqual(['dot white', 'dot black']);
    expect(el.querySelector('.accuracy')!.textContent).not.toMatch(/[♔♚]/);
    tick(ANALYSIS_POLL_MS);
    http.expectNone(listRequest);
    discardPeriodicTasks();
  }));

  it('no or failed analysis: the analyze button stays; a side without a rated move shows a dash', fakeAsync(async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([
      game(null),
      { ...game({ status: 'failed', analyzed: 3, total: 40 }), id: 5 },
      { ...game({ status: 'done', analyzed: 1, total: 1, accuracyWhite: 100, accuracyBlack: null }), id: 6 },
    ]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('button.analyze').length).toBe(2);
    expect(el.querySelectorAll('.progress').length).toBe(0);
    expect(Array.from(el.querySelectorAll('.accuracy > span')).map(e => e.textContent!.trim())).toEqual(['games.review.white 100%', 'games.review.black —']);
    // Am Handy (ohne Spaltenkopf) stehen Genauigkeit als Etikett mit Trenner und die Zugzahl mit Einheit da.
    expect(el.querySelector('.accuracy .sep')!.textContent).toBe('·');
    expect(el.querySelectorAll('.moves .moves-num').length).toBe(3);
    // „Züge“ sind ganze Züge, nicht Halbzüge (Durchklicken 1.245.1: eine Partie mit 4 Zügen zeigte 8).
    expect([7, 8, 1].map(fullMoves)).toEqual([4, 4, 1]);
    expect(el.querySelectorAll('.moves .moves-label').length).toBe(3);
    tick(ANALYSIS_POLL_MS);
    http.expectNone(listRequest);   // nichts läuft → kein Nachfragen
    discardPeriodicTasks();
  }));

  it('opens a game as a page: name and play button link to /games/:id (no dialog since 0.513.0)', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/'))
      .flush([{ id: 4, source: 'lichess', white: 'a', black: 'b', result: '1-0', moveCount: 3, shareToken: 't', createdAt: '2026-07-16T00:00:00Z' }]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();

    const links = Array.from(fixture.nativeElement.querySelectorAll('a[href="/games/4"]')) as HTMLAnchorElement[];
    expect(links.length).toBe(2);   // Spielernamen + Abspiel-Knopf
    http.expectNone('/api/games/4');
  });

  // Fehler-Training auf der Übersicht (0.524.0): „4 von 7 gefunden · 3 offen" je Partie, plus der Filter,
  // der genau die Partien übrig lässt, an denen noch Arbeit liegt.
  async function setupMitPartien(partien: unknown[]) {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.method === 'GET' && req.url.startsWith('/api/games') && !req.url.startsWith('/api/games/')).flush(partien);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    return { fixture, http };
  }

  const partie = (id: number, mistakes: unknown = null) => ({
    id, source: 'chess.com', white: 'a', black: 'b', result: '1-0', moveCount: 40,
    shareToken: 't' + id, createdAt: '2026-09-24T00:00:00Z', mistakes,
  });

  it('zeigt je Partie den Stand des Fehler-Trainings', async () => {
    const { fixture } = await setupMitPartien([partie(1, { total: 7, solved: 4, open: 3, solvedPlies: [2, 4, 6, 8], lastTrainedAt: '2026-09-24T10:00:00Z' })]);

    // Im Test sind keine Übersetzungen geladen (die Vorlage zeigt die Schlüssel). Seit 0.526.3 steht in der Zeile nur
    // noch „Fehler nachgespielt" (gewünscht 2026-09-24) — die Zahlen wandern in den Tooltip.
    const el = (fixture.nativeElement as HTMLElement).querySelector('.mistakes.open');

    expect(el).toBeTruthy();
    expect(el!.textContent).toContain('games.mistakes.replayed');
    expect(el!.textContent).not.toContain('games.mistakes.progressShort');
    expect(fixture.componentInstance.games[0].mistakes).toEqual(jasmine.objectContaining({ solved: 4, total: 7, open: 3 }));
  });

  // Die Liste im Schnitt der chess.com-Uebersicht (0.526.0): Spieler mit Wertung, Punkte untereinander,
  // Bedenkzeit neben dem Quellen-Symbol.
  it('zeigt Wertung, Punkte und Bedenkzeit wie die Uebersicht auf chess.com', async () => {
    const { fixture } = await setupMitPartien([{
      ...partie(1), whiteElo: 1632, blackElo: 1667, timeControl: '180+2',
    }]);
    const el = fixture.nativeElement as HTMLElement;

    expect(Array.from(el.querySelectorAll('.elo')).map(e => e.textContent!.trim())).toEqual(['(1632)', '(1667)']);
    // Ergebnis 1-0: die Punkte stehen untereinander, die Gewinnerseite hervorgehoben.
    expect(Array.from(el.querySelectorAll('.score span')).map(e => e.textContent!.trim())).toEqual(['1', '0']);
    expect(el.querySelector('.score .win')!.textContent!.trim()).toBe('1');
    // Uebersetzungen sind im Test nicht geladen — geprueft wird der gewaehlte Schluessel.
    expect(el.querySelector('.tc')!.textContent).toContain('games.tc.plus');
  });

  // 1.009.0: FIDE-Titel vor dem Namen, nur wo der Server einen liefert.
  it('zeigt den FIDE-Titel vor dem Namen', async () => {
    const { fixture } = await setupMitPartien([{ ...partie(1), white: 'Oberschmid, Patrik', black: 'Grötz, Harald', blackTitle: 'IM' }]);
    const el = fixture.nativeElement as HTMLElement;

    const names = Array.from(el.querySelectorAll('.players .name')).map(e => e.textContent!.trim());
    expect(names).toEqual(['Oberschmid, Patrik', 'IM\u00a0Grötz, Harald']);
    expect(el.querySelectorAll('.ptitle').length).toBe(1);
  });

  it('ohne Wertung und ohne Bedenkzeit bleiben die Stellen leer', async () => {
    const { fixture } = await setupMitPartien([{ ...partie(1), result: '*' }]);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.elo')).toBeNull();
    expect(el.querySelector('.tc')).toBeNull();
    expect(Array.from(el.querySelectorAll('.score span')).map(e => e.textContent!.trim())).toEqual(['', '']);
  });

  it('ohne Training steht dort nichts', async () => {
    const { fixture } = await setupMitPartien([partie(2)]);

    expect((fixture.nativeElement as HTMLElement).querySelector('.mistakes')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('.only-open')).toBeNull();
  });

  it('der Filter lässt nur die Partien mit offenen Fehlern übrig', async () => {
    const { fixture } = await setupMitPartien([
      partie(1, { total: 7, solved: 4, open: 3, solvedPlies: [], lastTrainedAt: '2026-09-24T10:00:00Z' }),
      partie(2, { total: 2, solved: 2, open: 0, solvedPlies: [], lastTrainedAt: '2026-09-24T10:00:00Z' }),
      partie(3),
    ]);
    const c = fixture.componentInstance;

    expect(c.withOpenMistakes()).toBe(1);
    expect(c.shownGames().length).toBe(3);

    c.onlyOpen = true;
    fixture.detectChanges();

    expect(c.shownGames().map(g => g.id)).toEqual([1]);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.game').length).toBe(1);
  });

  // v1-rk-games-mobile-fold-lead-filters-open: am Handy liegen die Filter hinter „Filter ▾"; gesetzte Filter als Chips mit ✕.
  it('zeigt gesetzte Filter als Chips neben „Filter ▾" und nimmt sie per ✕ zurück', async () => {
    const { fixture } = await setupMitPartien([
      { ...partie(1), classifier1: 'Liga A', classifier2: '2025' },
      { ...partie(2), classifier1: 'Liga B', classifier2: '2026' },
    ]);
    const c = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    expect(c.filtersOpen()).toBeFalse();
    expect(el.querySelector('.classifier-filters.open')).toBeNull();
    expect(el.querySelectorAll('.filter-chip').length).toBe(0);
    c.filter1 = 'Liga A';
    fixture.detectChanges();
    const chips = Array.from(el.querySelectorAll('.filter-chip')) as HTMLButtonElement[];
    expect(chips.map(x => x.textContent!.trim())).toEqual(['Liga A ✕']);
    chips[0].click();
    fixture.detectChanges();
    expect(c.filter1).toBe('');
    expect(el.querySelectorAll('.filter-chip').length).toBe(0);
    (el.querySelector('.filters-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.classifier-filters.open')).not.toBeNull();
    expect(el.querySelector('.filters-toggle')!.getAttribute('aria-expanded')).toBe('true');
  });

  // d13-rk-gespeicherte-partien-vorlauf (Karma-Fenster 1400 px): Suche, „Nur meine Partien“ und die Filterfelder in EINER Zeile.
  it('d13: am Laptop stehen Suche, Häkchen und Filterfelder in einer Zeile; „nur offene Fehler“ wird am Handy zum Chip', async () => {
    const { fixture } = await setupMitPartien([
      { ...partie(1, { total: 3, solved: 1, open: 2 }), classifier1: 'Liga A', classifier2: '2025' },
      { ...partie(2), classifier1: 'Liga B', classifier2: '2026' },
    ]);
    const el = fixture.nativeElement as HTMLElement;
    const mid = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return r.top + r.height / 2; };
    const line = mid('.controls .games-search');
    for (const sel of ['.only-mine', '.only-open', 'mat-form-field:has(.filter1)', 'mat-form-field:has(.filter2)']) {
      expect(Math.abs(mid('.controls ' + sel) - line)).withContext(sel).toBeLessThan(6);
    }
    expect(getComputedStyle(el.querySelector('p.hint')!).display).toBe('none');
    const c = fixture.componentInstance;
    c.onlyOpen = true;
    expect(c.activeFilters().map(f => f.which)).toEqual(['onlyOpen']);
    c.clearFilter('onlyOpen');
    expect(c.onlyOpen).toBeFalse();
  });

  it('d13: die Kopfknöpfe tragen ihren vollen Namen im aria-label/title (niedrige Fenster zeigen nur das Symbol)', async () => {
    const { fixture } = await setupMitPartien([partie(1)]);
    const el = fixture.nativeElement as HTMLElement;
    for (const [sel, key] of [['.pgn-upload', 'games.pgnUpload.button'], ['.mistakes-collection', 'games.mistakes.collection.button']]) {
      expect(el.querySelector(sel)!.getAttribute('aria-label')).toBe(key);
      expect(el.querySelector(sel)!.getAttribute('title')).toBe(key);
    }
  });

  // a1-rk-games-native-auswahl: dieselben Filter wie auf /games/mistakes als mat-select (DESIGN 5.8), kein natives <select>.
  it('zeigt die Klassifizierer- und Tag-Filter als Material-Auswahl mit sichtbarem „Alle“', async () => {
    const { fixture } = await setupMitPartien([
      { ...partie(1), classifier1: 'Liga A', classifier2: '2025', tags: ['x'] },
      { ...partie(2), classifier1: 'Liga B', classifier2: '2026' },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.classifier-filters select')).toBeNull();
    const fields = el.querySelectorAll('.classifier-filters mat-form-field.mat-form-field-appearance-outline');
    expect(fields.length).toBe(3);
    expect(el.querySelectorAll('.classifier-filters mat-select').length).toBe(3);
    expect(el.querySelector('.filter1 .mat-mdc-select-value')!.textContent!.trim()).toBe('games.classifier.all');
  });

  // a1-rk-games-leer-zwei-saetze: Leerkarte mit einem Satz und genau einer Aktion (DESIGN 5.10).
  it('leer: ein Satz und „PGN hochladen“ als einzige Aktion in der Karte', async () => {
    const { fixture } = await setupMitPartien([]);
    const card = (fixture.nativeElement as HTMLElement).querySelector('.empty-state') as HTMLElement;
    expect(card.querySelectorAll('p').length).toBe(1);
    const buttons = card.querySelectorAll('button');
    expect(buttons.length).toBe(1);
    const upload = spyOn(fixture.componentInstance, 'uploadPgn');
    (buttons[0] as HTMLButtonElement).click();
    expect(upload).toHaveBeenCalled();
  });

  // d5-rk-games-erster-blick-vorlauf: das ⓘ am Titel trägt den Erklärsatz (seit d13 auf jeder Breite) — nur bei
  // gefüllter Liste; im Leerzustand bleibt der Satz stehen und es gibt kein ⓘ.
  it('gefüllt: ⓘ am Titel mit dem Erklärsatz, der Satz darunter ist als „has-games“ markiert', async () => {
    const { fixture } = await setupMitPartien([partie(1)]);
    const el = fixture.nativeElement as HTMLElement;
    const info = el.querySelector('.header h1 app-help-hint.hint-i');
    expect(info).toBeTruthy();
    expect(info!.querySelector('button')!.getAttribute('aria-label')).toBe('games.hint');
    expect(el.querySelector('p.hint')!.classList).toContain('has-games');
  });

  it('leer: kein ⓘ am Titel, der Erklärsatz bleibt sichtbar (nennt den RepCheck-Weg)', async () => {
    const leer = (await setupMitPartien([])).fixture.nativeElement as HTMLElement;
    expect(leer.querySelector('app-help-hint.hint-i')).toBeNull();
    expect(leer.querySelector('p.hint')!.classList).not.toContain('has-games');
  });

  // d3-rk-games-leer-pgn-doppelt: im Leerzustand stand „PGN hochladen“ oben UND in der Karte — jetzt nur in der Karte.
  it('leer: genau ein Knopf „PGN hochladen“ auf der Seite (kein Kopfknopf)', async () => {
    const { fixture } = await setupMitPartien([]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.header .pgn-upload')).toBeNull();
    const uploads = Array.from(el.querySelectorAll('button')).filter(b => b.textContent!.includes('games.pgnUpload.button'));
    expect(uploads.length).toBe(1);
  });

  // d3-rk-games-analyse-symbol-blass: ohne Engine kein grauer, gesperrter Knopf je Zeile, sondern einmal der Grund.
  it('ohne Engine: ein Hinweissatz über der Liste und keine Analyse-Knöpfe in den Zeilen', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([game(null), { ...game(null), id: 5 }]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: false, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.no-engine').length).toBe(1);
    // d4: eigener Schlüssel statt des Punktepartie-Texts, Info-Symbol davor, „–“ der Spalte verweist auf den Satz.
    expect(el.querySelector('.no-engine')!.textContent).toContain('games.listNoEngine');
    expect(el.querySelector('.no-engine')!.textContent).not.toContain('guess.upload');
    expect(el.querySelector('.no-engine mat-icon')).not.toBeNull();
    expect(parseFloat(getComputedStyle(el.querySelector('.no-engine')!).marginTop)).withContext('Abstand zu den Filtern').toBeGreaterThanOrEqual(8);
    // Der Strich der Spalte trägt denselben Satz als Tooltip (MatTooltip hängt ihn per aria-describedby an).
    await fixture.whenStable(); // MatTooltip beschreibt asynchron; mit dem Suchfeld (mat-form-field) im selben Lauf erst danach
    expect(el.querySelector('.acc-cell .no-analysis')!.getAttribute('aria-describedby')).toMatch(/cdk-describedby-message/);
    expect(el.querySelectorAll('button.analyze').length).toBe(0);
    expect(el.querySelectorAll('.acc-cell .no-analysis').length).toBe(2);
  });

  it('mit Engine: Analyse-Knopf mit Beschriftung (aria-label), kein Hinweissatz', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([game(null)]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.no-engine')).toBeNull();
    expect(el.querySelector('button.analyze')!.getAttribute('aria-label')).toBe('games.analyze');
  });

  // d3-rk-spielmenue-reihenfolge-uneinheitlich: ⋮ der Zeile wie das der Partieseite — Öffnen/Bearbeiten → Aktion →
  // Teilen/Export → Löschen (DESIGN 5.5).
  it('⋮ der Zeile: Öffnen und Bearbeiten zuerst, Teilen danach, Löschen zuletzt', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([{ ...game(null), sourceUrl: 'https://lichess.org/abc', scanId: 3 }]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    ((fixture.nativeElement as HTMLElement).querySelector('.actions button[mat-icon-button]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-panel .mat-mdc-menu-item-text')).map(x => x.textContent!.trim());
    // d4-rk-partie-menue-loeschen-fehlt-partieseite: PGN kopieren/herunterladen wie auf der Partieseite.
    expect(items).toEqual(['games.openInAnalysis', 'games.openOriginal', 'games.edit.menu', 'games.roast.menu', 'games.share', 'games.revokeShare',
      'games.pgnCopy', 'common.downloadPgn', 'games.photo.show', 'games.photo.download', 'common.delete']);
  });

  /** Loeschen fragt ueber den Material-Dialog (ConfirmService) statt window.confirm: die native Rueckfrage
   *  liegt im Vollbild hinter der Seite und laesst sich vom Browser stummschalten (Codereview W5 F4-013). */
  it('remove: asks via ConfirmService — declined sends no DELETE, confirmed deletes', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(listRequest).flush([game(null)]);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    const native = spyOn(window, 'confirm').and.returnValue(true);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));
    const c = fixture.componentInstance;

    c.remove(c.games[0]);
    expect(ask).toHaveBeenCalledWith('games.deleteConfirm', { name: jasmine.stringContaining(' – ') });
    http.expectNone(r => r.method === 'DELETE');
    expect(c.games.length).toBe(1);

    ask.and.returnValue(of(true));
    c.remove(c.games[0]);
    http.expectOne({ method: 'DELETE', url: '/api/games/4' }).flush(null);
    expect(c.games.length).toBe(0);
    expect(native).not.toHaveBeenCalled();
  });

  /** Charakterisierung der ⋮-Aktionen der Liste (V33): die Liste hat das PGN nicht und lädt es je Aktion nach;
   *  scheitert das Nachladen, meldet sie „games.loadError". Texte, Dialoge und Ziele wie auf der Partieseite. */
  describe('⋮-Aktionen (V33)', () => {
    async function loaded() {
      const env = await setup();
      env.fixture.detectChanges();
      env.http.expectOne(listRequest).flush([{ ...game(null), white: 'Weiss', black: 'Schwarz', playedAt: '2026-07-16T10:00:00Z' }]);
      env.http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
      const snack = TestBed.inject(SnackbarService);
      return { ...env, c: env.fixture.componentInstance, copy: spyOn(snack, 'copy'), warn: spyOn(snack, 'warn') };
    }
    const detail = { ...game(null), white: 'Weiss', black: 'Schwarz', playedAt: '2026-07-16T10:00:00Z', pgn: '1. e4 e5' };

    it('PGN kopieren: lädt die Partie nach und bietet ihr PGN mit „Kopieren“ an (erst der Klick schreibt)', async () => {
      const { c, http, warn } = await loaded();
      const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
      const offer = spyOn(TestBed.inject(SnackbarService), 'offerCopy');
      c.copyPgn(c.games[0]);
      http.expectOne({ method: 'GET', url: '/api/games/4' }).flush(detail);
      await Promise.resolve();
      expect(write).not.toHaveBeenCalled();
      expect(offer).toHaveBeenCalledOnceWith('1. e4 e5', 'games.pgnCopied', 'common.readyToCopy');
      c.copyPgn(c.games[0]);
      http.expectOne('/api/games/4').flush('x', { status: 500, statusText: 'err' });
      expect(warn).toHaveBeenCalledOnceWith('games.loadError');
    });

    it('PGN herunterladen: lädt nach und speichert „Weiss_Schwarz_Datum.pgn" mit Zeilenende', async () => {
      const { c, http, warn } = await loaded();
      const names: string[] = [];
      let blob: Blob | null = null;
      spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) { names.push(this.download); });
      spyOn(URL, 'createObjectURL').and.callFake((b: Blob | MediaSource) => { blob = b as Blob; return 'blob:x'; });
      c.downloadPgn(c.games[0]);
      http.expectOne({ method: 'GET', url: '/api/games/4' }).flush(detail);
      expect(names).toEqual(['Weiss_Schwarz_2026_07_16.pgn']);
      expect(blob!.size).toBe('1. e4 e5\n'.length);
      c.downloadPgn(c.games[0]);
      http.expectOne('/api/games/4').flush('x', { status: 500, statusText: 'err' });
      expect(warn).toHaveBeenCalledOnceWith('games.loadError');
    });

    it('Im Analysebrett öffnen: lädt nach, übergibt das PGN im Router-State, „Zurück" führt nach /games', async () => {
      const { c, http, warn } = await loaded();
      const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      c.openInAnalysis(c.games[0]);
      http.expectOne({ method: 'GET', url: '/api/games/4' }).flush(detail);
      expect(nav).toHaveBeenCalledOnceWith(['/analysis'], { state: { pgn: '1. e4 e5' }, queryParams: { from: '/games' } });
      c.openInAnalysis(c.games[0]);
      http.expectOne('/api/games/4').flush('x', { status: 500, statusText: 'err' });
      expect(warn).toHaveBeenCalledOnceWith('games.loadError');
      expect(nav).toHaveBeenCalledTimes(1);
    });

    it('Teilen kopiert den Teilen-Link; scheitert die Zwischenablage, steht der Link in der Meldung', async () => {
      const { c, copy, warn } = await loaded();
      const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
      c.share(c.games[0]);
      expect(write).toHaveBeenCalledOnceWith(`${window.location.origin}/g/t`);   // synchron im Klick
      await new Promise(r => setTimeout(r));
      expect(copy).toHaveBeenCalledOnceWith('games.shareCopied');
      write.and.rejectWith(new Error('x'));
      c.share(c.games[0]);
      await new Promise(r => setTimeout(r));
      expect(warn).toHaveBeenCalledOnceWith(`${window.location.origin}/g/t`);
    });

    it('Roast und Formular-Foto öffnen ihre Dialoge; Foto herunterladen meldet einen Ladefehler', async () => {
      const { c, http, fixture, warn } = await loaded();
      const open = spyOn(fixture.debugElement.injector.get(MatDialog), 'open').and.returnValue({ afterClosed: () => of(undefined) } as never);
      c.roast(c.games[0]);
      expect(open.calls.mostRecent().args[0]).toBe(GameRoastDialogComponent);
      expect(open.calls.mostRecent().args[1]).toEqual({
        data: { gameId: 4, shareUrl: `${window.location.origin}/g/t`, shareToken: 't', canAnalyze: true }, maxWidth: '94vw' });
      c.photo(c.games[0], false);
      expect(open.calls.mostRecent().args[0]).toBe(ScoresheetPhotoDialogComponent);
      expect(open.calls.mostRecent().args[1]!.data).toEqual({ gameId: 4, page: 1 });
      c.photo(c.games[0], true);
      http.expectOne(r => r.method === 'GET' && r.url.includes('/4/') && r.responseType === 'blob')
        .flush(new Blob(['x']), { status: 500, statusText: 'err' });
      expect(warn).toHaveBeenCalledOnceWith('games.photo.loadError');
    });

    it('Löschen-Fehler meldet „games.deleteError" und lässt die Zeile stehen', async () => {
      const { c, http, warn } = await loaded();
      spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
      c.remove(c.games[0]);
      http.expectOne({ method: 'DELETE', url: '/api/games/4' }).flush('x', { status: 500, statusText: 'err' });
      expect(warn).toHaveBeenCalledOnceWith('games.deleteError');
      expect(c.games.length).toBe(1);
    });
  });
});

/** v1-rk-games-mobile-fold-lead-filters-open: Handy-Regeln (Karma läuft mit 1400 px, die Media-Query greift dort nicht). */
describe('GamesListComponent Freitextsuche', () => {
  const partie = (id: number, extra: object = {}) => ({ id, source: 'pgn', white: 'a', black: 'b', result: '1-0', moveCount: 3, shareToken: `t${id}`, createdAt: '2026-07-16T00:00:00Z', ...extra });
  const istListe = (r: { method: string; url: string }) => r.method === 'GET' && r.url.startsWith('/api/games?');

  async function setup() {
    await TestBed.configureTestingModule({
      imports: [GamesListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    TestBed.inject(TranslateService).use('en');
    return { fixture: TestBed.createComponent(GamesListComponent), http: TestBed.inject(HttpTestingController) };
  }

  /** Startet die Seite mit der ungesuchten Liste. */
  function start(fixture: { detectChanges(): void }, http: HttpTestingController, partien: unknown[]) {
    fixture.detectChanges();
    http.expectOne('/api/games?take=200').flush(partien);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
  }

  it('debounces typing, sends one encoded request for the last value and shows the hits', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1), partie(2)]);
    const c = fixture.componentInstance;

    c.onSearch('car');
    tick(SEARCH_DEBOUNCE_MS - 1);
    http.expectNone(istListe);
    c.onSearch('  carlsen & wijk ');
    tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=carlsen%20%26%20wijk`).flush([partie(9)]);
    fixture.detectChanges();

    expect(c.shownGames().map(g => g.id)).toEqual([9]);
    expect(fixture.nativeElement.querySelector('.games-search')).not.toBeNull();
  }));

  it('a late answer of an older search does not replace the current hits', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1)]);
    const c = fixture.componentInstance;

    c.onSearch('alt'); tick(SEARCH_DEBOUNCE_MS);
    const alt = http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=alt`);
    c.onSearch('neu'); tick(SEARCH_DEBOUNCE_MS);
    expect(alt.cancelled).toBeTrue();
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=neu`).flush([partie(5)]);
    expect(c.games.map(g => g.id)).toEqual([5]);
  }));

  it('no hits: keeps the search field, says so, and clearing loads the full list again', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1)]);
    const c = fixture.componentInstance;

    c.onSearch('xyz'); tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=xyz`).flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.no-hits')).not.toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();
    expect(el.querySelector('.games-search')).not.toBeNull();

    (el.querySelector('.no-hits-clear') as HTMLButtonElement).click();
    tick(SEARCH_DEBOUNCE_MS);
    http.expectOne('/api/games?take=200').flush([partie(1)]);
    fixture.detectChanges();
    expect(el.querySelector('.no-hits')).toBeNull();
    expect(c.shownGames().length).toBe(1);
  }));

  it('combines with a classifier filter even if the hits do not contain its value', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1, { classifier1: 'Landesliga' }), partie(2, { classifier1: 'Blitz' })]);
    const c = fixture.componentInstance;
    c.filter1 = 'Landesliga';

    c.onSearch('x'); tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=x`).flush([partie(2, { classifier1: 'Blitz' })]);
    expect(c.firstOptions()).toContain('Landesliga');
    expect(c.shownGames()).toEqual([]);
  }));

  it('polling keeps the active search', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1)]);
    const c = fixture.componentInstance;

    c.onSearch('x'); tick(SEARCH_DEBOUNCE_MS);
    const laufend = partie(2, { analysis: { status: 'running', analyzed: 1, total: 2 } });
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=x`).flush([laufend]);
    tick(ANALYSIS_POLL_MS);
    const nachgefragt = http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=x`);
    expect(nachgefragt.request.url).toContain('q=x');
    nachgefragt.flush([partie(2)]);
    discardPeriodicTasks();
  }));

  it('a failed search shows the error with retry and the next search still works', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1)]);
    const c = fixture.componentInstance;

    c.onSearch('x'); tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=x`).flush('boom', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).not.toBeNull();

    c.onSearch('y'); tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=y`).flush([partie(3)]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-load-error')).toBeNull();
    expect(c.games.map(g => g.id)).toEqual([3]);
  }));

  it('at the server cap it asks to narrow the search', fakeAsync(() => {
    let ctx!: Awaited<ReturnType<typeof setup>>;
    setup().then(c => ctx = c); tick();
    const { fixture, http } = ctx;
    start(fixture, http, [partie(1)]);
    const c = fixture.componentInstance;

    c.onSearch('x'); tick(SEARCH_DEBOUNCE_MS);
    http.expectOne(`/api/games?take=${SEARCH_TAKE}&q=x`).flush(Array.from({ length: SEARCH_TAKE }, (_, i) => partie(i + 1)));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.search-truncated')).not.toBeNull();
  }));
});

describe('GamesListComponent Layout', () => {
  const css = ((GamesListComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  const phone = css.slice(css.indexOf('@media (max-width: 600px)'));
  const desk = css.slice(0, css.indexOf('@media (max-width: 600px)'));
  it('klappt die Filter am Handy zu und zeigt dort Kurztexte in den Kopfknöpfen', () => {
    expect(desk).toMatch(/\.filters-bar \{ ?display: none/);
    expect(phone).toMatch(/\.filters-bar \{ ?display: contents/);
    expect(phone).toMatch(/\.classifier-filters:not\(\.open\) \{ ?display: none/);
    expect(phone).toMatch(/\.label-long \{ ?display: none/);
    expect(phone).toMatch(/\.label-short \{ ?display: inline/);
  });

  // d3-rk-games-liste-mobile-namen-versetzt: feste Typspalte am Handy, Tempo unter dem Symbol.
  it('setzt am Handy die Typspalte fest auf 56 px, das Tempo darunter', () => {
    const mobile = css.slice(css.indexOf('@media (max-width: 768px)'));
    expect(mobile).toMatch(/\.kind \{ ?flex: 0 0 56px; margin-left: -66px; flex-direction: column;/);
    expect(mobile).toMatch(/\.tc \{ ?font-size: 0\.7rem;/);
  });

  // a1-rk-games-handy-filter-abstand: 12 px zwischen „Filter ▾“ bzw. offenen Filtern und der ersten Partie; Einleitung ohne Waisenwort.
  it('lässt am Handy 12 px Luft unter der Filterzeile und bricht die Einleitung ausgewogen um', () => {
    expect(phone).toMatch(/\.controls \{[^}]*margin: 4px 0 12px/);
    expect(desk).toMatch(/\.hint \{[^}]*text-wrap: pretty/);
  });

  // d13-rk-gespeicherte-partien-vorlauf: EINE Leiste statt drei Zeilen, Erklärsatz auf jeder Breite im ⓘ, Engine-Zeile am
  // Handy unter der Liste.
  it('d13: Erklärsatz im ⓘ auf allen Breiten, Filter ab 900 px in der Suchzeile, Engine-Zeile am Handy unter der Liste', () => {
    expect(desk).toMatch(/\.hint\.has-games \{ ?display: none/);
    expect(desk).toMatch(/\.hint-i \{ ?display: inline-flex/);
    expect(desk).toMatch(/@media \(min-width: 900px\) \{ ?\.classifier-filters \{ ?display: contents/);
    expect(phone).toMatch(/\.games-search \{ ?flex: 1 1 calc\(100% - 140px\); max-width: none; order: -2/);
    // „Filter ▾“ neben der Suche: die Chips passen neben das Häkchen, kein eigener Streifen (sonst 43 % Vorlauf).
    expect(phone).toMatch(/\.filters-toggle \{ ?margin-left: auto; order: -1/);
    expect(phone).toMatch(/\.list-panel > \.no-engine \{ ?order: 1/);
  });
});
