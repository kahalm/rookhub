import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { ClubGameSummaryComponent } from './club-game-summary.component';
import { ClubGameSummaryService } from './club-game-summary.service';
import { GamesService } from '../games.service';
import { AuthService } from '../../../core/auth.service';
import { MenuService } from '../../../core/menu.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { PreferencesService } from '../../../core/preferences.service';
import { mountWithComponentStyles } from '../../../testing/contrast';
import { inFrame } from '../../../testing/phone-frame';
import { setSanNotation } from '../../../shared/chess/san-notation';

/**
 * UI-Sweep 10.11.2026: `/cg/<ungültig>/summary` zeigte „konnte nicht geladen werden“ + „Wiederholen“. Ein 404 heißt
 * „den Link gibt es nicht“ — Wiederholen brächte dasselbe. Andere Fehler (5xx, Netz) behalten den Knopf.
 */
describe('ClubGameSummaryComponent — ungültiger Link', () => {
  const err = (status: number) => throwError(() => new HttpErrorResponse({ status }));

  function render(mode: string, params: Record<string, string>, status: number) {
    const games = {
      linkedClubGame: () => err(status), getShared: () => err(status), sharedClubGame: () => err(status),
      get: () => err(status), clubGame: () => err(status),
    };
    const summaries = {
      evals: () => EMPTY, getLinked: () => of({}), getSharedOwn: () => of({}), getShared: () => of({}), getOwn: () => of({}), get: () => of({}),
    };
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: { mode } } } },
        { provide: GamesService, useValue: games },
        { provide: ClubGameSummaryService, useValue: summaries },
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Vereinspartie-Link /cg/:token: 404 → „Link gibt es nicht“ ohne Wiederholen', () => {
    const el = render('club-link', { token: 'kaputt' }, 404);
    expect(el.querySelector('app-share-unavailable p')?.textContent).toContain('games.shared.notFound');
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.gate-actions a.to-home')?.getAttribute('href')).toBe('/');
  });

  it('Teilen-Link /s/:token/club-games/:id: 404 → derselbe Zustand', () => {
    const el = render('club-share', { token: 'kaputt', id: '5' }, 404);
    expect(el.querySelector('app-share-unavailable')).not.toBeNull();
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('eigene Partie /games/:id: 404 → „Partie gibt es nicht“ mit Weg zu „Meine Partien“', () => {
    const el = render('own', { id: '5' }, 404);
    expect(el.querySelector('app-share-unavailable p')?.textContent).toContain('games.notFound');
    expect(el.querySelector('.gate-actions a.to-games')?.getAttribute('href')).toBe('/games');
  });

  it('Serverfehler (500) behält „Wiederholen“', () => {
    const el = render('club-link', { token: 'x' }, 500);
    expect(el.querySelector('app-share-unavailable')).toBeNull();
    expect(el.querySelector('app-load-error')).not.toBeNull();
  });

  it('Netzfehler (0) behält „Wiederholen“', () => {
    const el = render('own-share', { token: 'x' }, 0);
    expect(el.querySelector('app-load-error')).not.toBeNull();
  });
});

/** Wunsch 2026-11-14 („summary um den (+) knopf erweitern“): das Seitenbrett bekommt je Ansicht dieselbe Herkunft wie die Partieseite. */
describe('ClubGameSummaryComponent — Herkunft für den „+“-Knopf', () => {
  function render(mode: string | undefined, params: Record<string, string>) {
    const game = () => of({ pgn: '1. e4 e5 2. Nf3 Nc6', ownerSide: 'white' });
    const text = () => of({ markdown: 'Text.' });
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: mode ? { mode } : {} } } },
        { provide: GamesService, useValue: { linkedClubGame: game, getShared: game, sharedClubGame: game, get: game, clubGame: game } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, getLinked: text, getSharedOwn: text, getShared: text, getOwn: text, get: text,
          suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser: null, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-summary-game-board .nav-mark button.mark')).not.toBeNull();
    return fixture.componentInstance.sideBoard()!.markSource();
  }

  it('Vereinspartie /club-games/:id: ihre Id', () => {
    expect(render(undefined, { id: '245' })).toEqual({ clubGameId: 245 });
  });

  it('LeagueHub-Teilen-Link /s/:token/club-games/:id: die Vereinspartie, wie auf der Partieseite', () => {
    expect(render('club-share', { token: 'abc', id: '245' })).toEqual({ clubGameId: 245 });
  });

  it('eigene Partie /games/:id: ihre Id', () => {
    expect(render('own', { id: '12' })).toEqual({ savedGameId: 12 });
  });

  it('Teilen-Link /g/:token: der Link', () => {
    expect(render('own-share', { token: 'tok' })).toEqual({ shareToken: 'tok' });
  });

  it('Link einer Vereinspartie /cg/:token: keine Partie als Herkunft (nur lesen), der Knopf bleibt', () => {
    expect(render('club-link', { token: 'tok' })).toEqual({});
  });
});

/** Partie 243 (10.11.2026): Züge in der Literatur-Begründung klickbar, kein Leerzeichen zwischen „(“ und einem Zug-Knopf. */
describe('ClubGameSummaryComponent — Zug-Knöpfe im Text', () => {
  const md = [
    '- Erst den Turm aktivieren (2.Nf3 vor Lxd5). Danach 2...Sc6.', '',
    '## Empfohlene Literatur', '', '```book', 'id: 7', 'why: Mit 2.Nf3 und 2...Sc6 sofort entwickelt.', '```',
  ].join('\n');

  afterEach(() => setSanNotation('language'));

  function render() {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '243' }), data: {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6', ownerSide: 'white' }) } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY,
          get: () => of({ markdown: md }), suggestions: () => of([{ id: 7, title: 'Buch', accessible: false, blocked: false }]),
          exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Listenpunkt: Text klebt am Knopf, der Zug ohne Nummer bleibt Text', () => {
    const li = render().querySelector('li')!;
    expect(Array.from(li.querySelectorAll('button.mv')).map(b => b.textContent)).toEqual(['2.Nf3', '2...Nc6']);
    expect(li.textContent).toBe('Erst den Turm aktivieren (2.Nf3 vor Lxd5). Danach 2...Nc6.');
  });

  // d12-rk-zusammenfassung-englische-notation: der Text kommt mit englischer SAN (Verlinkung hängt daran), angezeigt wird
  // er in den Figurenbuchstaben der Oberfläche (DESIGN 5.14) — Brettunterschrift und Zugliste sind ja auch deutsch.
  it('zeigt die Zug-Knöpfe in den Figurenbuchstaben der Oberfläche (de: Sf3), englisch unverändert', () => {
    const el = render();
    expect(el.querySelector('li button.mv')!.textContent).toBe('2.Nf3');
    TestBed.inject(TranslateService).use('de');
    const f = TestBed.createComponent(ClubGameSummaryComponent);
    f.detectChanges();
    const de = f.nativeElement as HTMLElement;
    expect(Array.from(de.querySelectorAll('li button.mv')).map(b => b.textContent)).toEqual(['2.Sf3', '2...Sc6']);
  });

  it('Figurensymbole: auch deutsch geschriebene Züge, für Vorleser mit Buchstaben', () => {
    setSanNotation('figurine');
    render();
    TestBed.inject(TranslateService).use('de');
    const f = TestBed.createComponent(ClubGameSummaryComponent);
    f.detectChanges();
    const moves = Array.from((f.nativeElement as HTMLElement).querySelectorAll('li button.mv'));
    expect(moves.map(b => b.textContent)).toEqual(['2.♘f3', '2...♘c6']);
    expect(moves.map(b => b.getAttribute('aria-label'))).toEqual(['2.Sf3', '2...Sc6']);
  });

  it('Begründung des Buchs mit Zug-Knöpfen', () => {
    const why = render().querySelector('.book-why')!;
    expect(Array.from(why.querySelectorAll('button.mv')).map(b => b.textContent)).toEqual(['2.Nf3', '2...Nc6']);
    expect(why.textContent).toBe('Mit 2.Nf3 und 2...Nc6 sofort entwickelt.');
  });
});

/** Wunsch 2026-11-14: „Die Partie“ als ein Text — Partiezüge im Fließtext, Varianten in Klammern; alte Texte behalten die Zugliste. */
describe('ClubGameSummaryComponent — verschmolzener Abschnitt „Die Partie“', () => {
  const merged = [
    '# A – B', '', 'Kopf.', '', '## Die Partie', '',
    'Die Partie begann spanisch: 1.e4 e5 2.Sf3 Sc6 3.Lb5 a6! (statt 3...Sf6 4.0-0 mit der Berliner Mauer, 0,0) und Schluss (0,0).', '',
    '## Was man mitnehmen kann', '', '- Nach 2.Sf3 entwickeln.',
  ].join('\n');
  const old = ['# A – B', '', 'Kopf.', '', '## Zusammenfassung', '', 'Nach 1.e4 e5 stand es gleich.', '', '## Fazit', '', 'x'].join('\n');

  function render(md: string) {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '244' }), data: {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1/2-1/2', ownerSide: 'white', result: '1/2-1/2' }) } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, get: () => of({ markdown: md }), suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('verschmolzen: ein Fließtext, Partiezüge fett, Variante in eigener Klammer-Spanne, keine eingesetzte Zugliste', () => {
    const el = render(merged).nativeElement as HTMLElement;
    expect(el.querySelector('.game-moves')).toBeNull();
    expect(Array.from(el.querySelectorAll('h2')).map(h => h.textContent)).toEqual(['Die Partie', 'Was man mitnehmen kann']);
    const p = el.querySelector('p.game-text')!;
    expect(p.textContent).toBe('Die Partie begann spanisch: 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6!½–½ (statt 3...Nf6 4.O-O mit der Berliner Mauer, 0,0) und Schluss (0,0).');
    expect(Array.from(p.querySelectorAll('button.gt-mv.gt-game')).map(b => b.textContent)).toEqual(['1.e4', 'e5', '2.Nf3', 'Nc6', '3.Bb5', 'a6!']);
    const variation = p.querySelector('.gt-var')!;
    expect(variation.textContent).toBe('(statt 3...Nf6 4.O-O mit der Berliner Mauer, 0,0)');
    expect(Array.from(variation.querySelectorAll('button.gt-mv')).map(b => b.className.includes('gt-game'))).toEqual([false, false]);
    expect(p.querySelectorAll('.gt-var').length).toBe(1);
    expect(p.querySelector('button.gt-good')!.textContent).toBe('a6!');
    expect(p.querySelector('.gt-result')!.textContent).toBe('½–½');
    expect(el.querySelector('.players .result')!.textContent).toBe('½–½');   // d14: Kopf in derselben Form
    // übrige Abschnitte wie bisher: Zug-Knopf im Listenpunkt
    expect(el.querySelector('li button.mv')!.textContent).toBe('2.Nf3');
  });

  it('Klick: Partiezug springt als Halbzug (und wird hervorgehoben), Variantenzug als Zugfolge', () => {
    const fixture = render(merged);
    const el = fixture.nativeElement as HTMLElement;
    const calls: unknown[] = [];
    spyOn(fixture.componentInstance, 'showOnBoard').and.callFake(j => { calls.push(j); });
    (el.querySelectorAll('button.gt-mv.gt-game')[2] as HTMLButtonElement).click();
    (el.querySelector('.gt-var button.gt-mv') as HTMLButtonElement).click();
    expect(calls[0]).toEqual({ ply: 3 });
    const v = calls[1] as { line: { san: string }[]; at: number };
    expect(v.at).toBe(6);
    expect(v.line.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O']);
  });

  it('alte Zusammenfassung ohne den Abschnitt: Zugliste wie bisher hinter „Zusammenfassung“, kein verschmolzener Text', () => {
    const el = render(old).nativeElement as HTMLElement;
    expect(el.querySelector('p.game-text')).toBeNull();
    expect(el.querySelectorAll('.game-moves button.gm').length).toBe(6);
    expect(Array.from(el.querySelectorAll('h2')).map(h => h.textContent)).toEqual(['Zusammenfassung', 'games.summary.theGame', 'Fazit']);
  });

  it('d12: Abschnitt „Die Partie“ erzählt nur wenige Züge → Zugliste ohne eigene Überschrift darunter, genau ein „Die Partie“', () => {
    const partial = ['# A – B', '', '## Zusammenfassung', '', 'Kurz.', '', '## Die Partie', '', 'Es begann mit 1.e4 und endete remis.', '', '## Fazit', '', 'x'].join('\n');
    const el = render(partial).nativeElement as HTMLElement;
    const h2 = Array.from(el.querySelectorAll('h2')).map(h => h.textContent!.trim());
    expect(h2).toEqual(['Zusammenfassung', 'Die Partie', 'Fazit']);
    const moves = el.querySelector('.game-moves') as HTMLElement;
    expect(moves.querySelector('h2')).toBeNull();
    expect(moves.querySelectorAll('button.gm').length).toBe(6);
    // direkt unter der Überschrift des Textes, vor dessen Absatz
    expect(moves.previousElementSibling?.textContent?.trim()).toBe('Die Partie');
  });
});

/** UI-Sweep 2026-11-10 (d10): Sperrkarte bei 403, Kartenpolster und Leerzustand mit Anfordern als Hauptknopf. */
describe('ClubGameSummaryComponent — Design-Runde d10', () => {
  const err = (status: number) => throwError(() => new HttpErrorResponse({ status }));

  function render(mode: string, params: Record<string, string>, games: object, summary: object = {}) {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: { mode } } } },
        { provide: GamesService, useValue: games },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, get: () => of(summary), getOwn: () => of(summary) } },
        { provide: AuthService, useValue: { isLoggedIn: true, isAdmin: false, has: () => false } },
        { provide: MenuService, useValue: { visible$: of(new Set<string>()) } },   // angemeldet liest die Seite die Menü-Sichtbarkeit
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return fixture;
  }

  // d10-rk-zusammenfassung-ladefehler-sackgasse
  it('Vereinspartie ohne Zugang (403): Sperrkarte mit Grund und Weg zur Startseite, kein „Wiederholen“', () => {
    const f = render('club', { id: '5' }, { clubGame: () => err(403) });
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.empty-state mat-icon')?.textContent).toContain('lock');
    expect(el.querySelector('.empty-state p')?.textContent).toContain('games.clubNoAccess');
    const home = el.querySelector('.gate-actions a.to-home')!;
    expect(home.getAttribute('href')).toBe('/');
    // d13-rk-zusammenfassung-sperrkarte-eigene-form: gemeinsame Karte — umrandeter Knopf, 40-px-Symbol wie auf der Partieseite.
    expect(home.classList).toContain('mat-mdc-outlined-button');
    expect(getComputedStyle(el.querySelector('app-share-unavailable mat-icon')!).width).toBe('40px');
    // d14: so breit wie die Karte der Partieseite (Seitenbreite 1240 px), nicht 860 px wie der Text.
    expect(el.querySelector('app-share-unavailable')!.getBoundingClientRect().width).toBeCloseTo(1240, 0);
    f.nativeElement.remove();
  });

  it('Serverfehler (500) bei der Vereinspartie: weiter app-load-error', () => {
    const f = render('club', { id: '5' }, { clubGame: () => err(500) });
    expect((f.nativeElement as HTMLElement).querySelector('app-load-error')).not.toBeNull();
    f.nativeElement.remove();
  });

  // d10-rk-zusammenfassung-karte-ohne-polster + d10-rk-zusammenfassung-anfordern-textknopf
  it('ohne Zusammenfassung: Karte mit Polster, Leersatz in .empty-state, Anfordern als Hauptknopf darunter', () => {
    const game = { id: 5, white: 'Weiss, Erfunden', black: 'Schwarz, Erfunden', result: '1-0', pgn: '1. e4 e5 1-0' };
    const f = render('own', { id: '5' }, { get: () => of(game) }, { status: 'none', markdown: null });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const card = el.querySelector('.summary-card') as HTMLElement;
    expect(parseFloat(getComputedStyle(card).paddingLeft)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(getComputedStyle(card).paddingTop)).toBeGreaterThanOrEqual(12);
    const empty = el.querySelector('.summary-card .empty-state') as HTMLElement;
    expect(empty.textContent).toContain('games.summary.none');
    expect(getComputedStyle(empty).textAlign).toBe('center');
    const req = empty.querySelector('button.summary-request')!;
    expect(req.classList).toContain('mat-mdc-unelevated-button');
    // Im Kopf steht dann nur „Zur Partie“.
    expect(el.querySelector('.head-actions .summary-request')).toBeNull();
    f.nativeElement.remove();
  });
});

/**
 * Übersicht „Empfohlene Übungen“ entfällt (0.973.0, Wunsch 2026-11-14: „train am ende der summary gefällt mir, aber übersicht darüber
 * kann weg“): auf keiner Fassung der Seite mehr Überschrift, Stellen, Karten, Buchangaben oder Löser — auch wenn die Partie Aufgaben hat.
 */
describe('ClubGameSummaryComponent — keine Übersicht der Aufgaben mehr', () => {
  const group = { ply: 28, white: true, reason: 'missedMate', mateIn: 4, alsoPlies: [], exercises: [
    { id: 11, fen: '6k1/p4p1p/5P2/6Q1/8/8/8/K7 b - - 0 1', moves: ['a7a6', 'g5g7'], rating: 1500, themes: ['mateIn1'], match: 'strict' },
    { id: 5, fen: '6k1/5p1p/5P1Q/8/8/8/8/K7 w - - 0 1', moves: ['h6g7'], rating: 0, themes: [], match: 'family', source: 'book',
      book: { ebookId: 683, title: 'The Chess Toolbox', author: 'Thomas Willemze', chapter: null, page: 24, pdfPage: true, label: null, solvable: true } }] };
  const md = '# Titel\n\nText.';
  const WAYS: { name: string; data: Record<string, string>; params: Record<string, string>; src: unknown }[] = [
    { name: 'Vereinspartie', data: {}, params: { id: '5' }, src: { kind: 'club', id: 5 } },
    { name: 'eigene Partie', data: { mode: 'own' }, params: { id: '5' }, src: { kind: 'own', id: 5 } },
    { name: 'Liga-Teilen-Link', data: { mode: 'club-share' }, params: { token: 'abc', id: '5' }, src: { kind: 'club-share', token: 'abc', id: 5 } },
    { name: 'Link der Vereinspartie', data: { mode: 'club-link' }, params: { token: 'abc' }, src: { kind: 'club-link', token: 'abc' } },
    { name: 'Teilen-Link der eigenen Partie', data: { mode: 'own-share' }, params: { token: 'abc' }, src: { kind: 'own-share', token: 'abc' } },
  ];

  function render(way: typeof WAYS[number], loggedIn: boolean) {
    const calls: unknown[] = [];
    const game = () => of({ white: 'Weiss, Erfunden', black: 'Schwarz, Erfunden', pgn: '1. e4 e5', ownerSide: 'white' });
    const summary = () => of({ markdown: md });
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(way.params), data: way.data } } },
        { provide: GamesService, useValue: { clubGame: game, get: game, sharedClubGame: game, linkedClubGame: game, getShared: game } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY,
          get: summary, getOwn: summary, getShared: summary, getLinked: summary, getSharedOwn: summary,
          exercises: (src: unknown) => { calls.push(src); return of([group]); } } },
        { provide: AuthService, useValue: { isLoggedIn: loggedIn, currentUser$: of(null), has: () => false } },
        { provide: MenuService, useValue: { visible$: of(new Set(['courses'])) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, calls };
  }

  function expectNoOverview(el: HTMLElement): void {
    expect(el.querySelector('.summary-text')).not.toBeNull();   // die Seite steht, es fehlt nur die Übersicht
    for (const sel of ['app-summary-exercises', 'app-summary-exercise-solver', '.exercises', '.group', '.cards', '.card', 'a.book', 'button.more', 'button.ply', '.inline-solver']) {
      expect(el.querySelector(sel)).withContext(sel).toBeNull();
    }
    // Brett gibt es nur noch als Seitenbrett, keine Aufgaben-Bretter im Text.
    expect(el.querySelectorAll('.summary-card app-chess-board').length).toBe(0);
    const text = el.textContent ?? '';
    for (const key of ['exercises.title', 'exercises.intro', 'exercises.reason', 'exercises.match', 'exercises.bookExample', 'The Chess Toolbox']) {
      expect(text).withContext(key).not.toContain(key);
    }
  }

  for (const way of WAYS) {
    it(`${way.name}, nicht angemeldet: keine Übersicht, kein Knopf — und die Aufgaben werden gar nicht mehr abgerufen`, () => {
      const { el, calls } = render(way, false);
      expectNoOverview(el);
      expect(el.querySelector('.train')).toBeNull();
      expect(el.textContent).not.toContain('games.summary.exercises');
      expect(calls).toEqual([]);
    });

    it(`${way.name}, angemeldet mit Kursen: keine Übersicht, nur der Knopf (Abruf auf dem Weg der Seite)`, () => {
      const { el, calls } = render(way, true);
      expectNoOverview(el);
      expect(el.querySelectorAll('.train .train-btn').length).toBe(1);
      expect(calls).toEqual([way.src]);
    });
  }
});

/** „Taktiken trainieren“ (Wunsch 2026-11-14): für sich am Ende des Texts, nur angemeldet; legt das Kapitel an und springt in den Kurs-Löser. */
describe('ClubGameSummaryComponent — „Taktiken trainieren“', () => {
  const group = { ply: 36, white: false, reason: 'allowedTactic', theme: 'fork', mateIn: null, alsoPlies: [], exercises: [
    { id: 11, fen: 'r3k3/p7/8/3N4/8/8/8/4K3 b - - 0 1', moves: ['a7a6', 'd5c7', 'e8d7', 'c7a8'], rating: 1500, themes: ['fork'], match: 'strict' }] };
  // Nur „Beispiel im Buch“: Buchdiagramm ohne bestätigte Lösung — daraus entstünde kein Kapitel.
  const onlyExample = { ply: 10, white: true, reason: 'missedMate', mateIn: 1, alsoPlies: [], exercises: [
    { id: 7, fen: '6k1/5p1p/5P1Q/8/8/8/8/K7 w - - 0 1', moves: [], rating: 0, themes: [], match: 'family', source: 'book',
      book: { ebookId: 683, title: 'The Chess Toolbox', author: null, chapter: null, page: 24, pdfPage: true, label: null, solvable: false } }] };

  function render(opts: { loggedIn: boolean; menu?: string[]; train?: () => unknown; exercises?: () => unknown; markdown?: string | null;
    data?: Record<string, string>; params?: Record<string, string> }) {
    const calls: unknown[] = [];
    const exerciseCalls: unknown[] = [];
    const warn = jasmine.createSpy('warn');
    const markdown = opts.markdown === undefined ? '# Titel\n\nText.\n\n## Literatur\n\nLetzter Absatz.' : opts.markdown;
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(opts.params ?? { id: '247' }), data: opts.data ?? {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: '1. e4 e5', ownerSide: 'white' }), linkedClubGame: () => of({ pgn: '1. e4 e5' }) } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY,
          get: () => of({ markdown, model: 'claude' }), getLinked: () => of({ markdown }),
          exercises: (src: unknown) => { exerciseCalls.push(src); return (opts.exercises ?? (() => of([group])))(); },
          trainTactics: (src: unknown, lang: string) => { calls.push([src, lang]); return (opts.train ?? (() => of({ bookId: 9, chapterIndex: 2, chapter: 'x', created: true, lines: 1 })))(); } } },
        { provide: AuthService, useValue: { isLoggedIn: opts.loggedIn, isAdmin: false, currentUser$: of(null), has: () => false } },
        { provide: MenuService, useValue: { visible$: of(new Set(opts.menu ?? ['courses'])) } },
        { provide: SnackbarService, useValue: { warn, info: () => undefined } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, calls, exerciseCalls, navigate, warn, button: () => el.querySelector('.summary-card .train .train-btn') as HTMLButtonElement | null };
  }
  afterEach(() => document.querySelectorAll('app-club-game-summary, [ng-version]').forEach(n => n.remove()));

  it('angemeldet: Knopf mit Hinweiszeile; Klick legt das Kapitel an und öffnet es sequenziell im Kurs-Löser', () => {
    const { el, button, calls, navigate } = render({ loggedIn: true });
    expect(button()).not.toBeNull();
    expect(button()!.textContent).toContain('games.summary.exercises.train');
    expect(button()!.querySelector('mat-icon')?.textContent).toBe('school');
    expect(button()!.classList).toContain('mat-mdc-outlined-button');
    expect(el.querySelector('.train .train-hint')?.textContent).toContain('games.summary.exercises.trainHint');
    button()!.click();
    expect(calls).toEqual([[{ kind: 'club', id: 247 }, 'en']]);
    expect(navigate).toHaveBeenCalledOnceWith(['/courses', 9, 'chapter', 2, 'sequential']);
  });

  it('steht für sich am Ende: hinter dem Text, vor dem Modellvermerk, mit Trennlinie und Abstand nach oben, ohne eigene Überschrift', () => {
    const { el } = render({ loggedIn: true });
    const train = el.querySelector('.train') as HTMLElement;
    const article = el.querySelector('.summary-text')!;
    expect(article.compareDocumentPosition(train) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(article.contains(train)).toBeFalse();
    expect(train.compareDocumentPosition(el.querySelector('.note.model')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(train.querySelector('h1, h2, h3')).toBeNull();
    const cs = getComputedStyle(train);
    expect(parseFloat(cs.borderTopWidth)).toBeGreaterThanOrEqual(1);
    expect(cs.borderTopStyle).toBe('solid');
    expect(parseFloat(cs.marginTop)).toBeGreaterThanOrEqual(16);
    expect(parseFloat(cs.paddingTop)).toBeGreaterThanOrEqual(12);
  });

  it('während des Anlegens gesperrt (zweiter Klick legt nichts doppelt an)', () => {
    const pending = new Subject<unknown>();
    const { fixture, button, calls } = render({ loggedIn: true, train: () => pending });
    button()!.click();
    fixture.detectChanges();
    expect(button()!.disabled).toBeTrue();
    fixture.componentInstance.trainTactics();
    expect(calls.length).toBe(1);
  });

  it('ohne Anmeldung (auch über einen Teilen-Link): kein Knopf, nichts von den Aufgaben, kein Abruf', () => {
    const a = render({ loggedIn: false });
    expect(a.button()).toBeNull();
    expect(a.el.querySelector('.train')).toBeNull();
    expect(a.exerciseCalls).toEqual([]);
    TestBed.resetTestingModule();
    const b = render({ loggedIn: false, data: { mode: 'club-link' }, params: { token: 'abc' } });
    expect(b.el.querySelector('.train')).toBeNull();
    expect(b.exerciseCalls).toEqual([]);
  });

  it('angemeldet über den Link einer Vereinspartie: derselbe Weg wie der Abruf der Aufgaben', () => {
    const { button, calls, exerciseCalls } = render({ loggedIn: true, data: { mode: 'club-link' }, params: { token: 'abc' } });
    expect(exerciseCalls).toEqual([{ kind: 'club-link', token: 'abc' }]);
    button()!.click();
    expect(calls).toEqual([[{ kind: 'club-link', token: 'abc' }, 'en']]);
  });

  it('angemeldet, aber ohne den Menüpunkt „Kurse“: kein Knopf (der Löser wiese ab), kein Abruf', () => {
    const { button, exerciseCalls } = render({ loggedIn: true, menu: ['puzzles'] });
    expect(button()).toBeNull();
    expect(exerciseCalls).toEqual([]);
  });

  it('Partie ohne Aufgaben: kein Knopf, kein Platzhalter', () => {
    const { el } = render({ loggedIn: true, exercises: () => of([]) });
    expect(el.querySelector('.train')).toBeNull();
    expect(el.textContent).not.toContain('games.summary.exercises');
  });

  it('nur „Beispiel im Buch“ (nichts zu lösen): kein Knopf', () => {
    expect(render({ loggedIn: true, exercises: () => of([onlyExample]) }).button()).toBeNull();
    TestBed.resetTestingModule();
    expect(render({ loggedIn: true, exercises: () => of([onlyExample, group]) }).button()).not.toBeNull();
  });

  it('Fehler beim Abruf der Aufgaben: still kein Knopf, kein Ladefehler', () => {
    const { el } = render({ loggedIn: true, exercises: () => throwError(() => new HttpErrorResponse({ status: 500 })) });
    expect(el.querySelector('.train')).toBeNull();
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('ohne fertigen Text: kein Abruf, kein Knopf', () => {
    const { el, exerciseCalls } = render({ loggedIn: true, markdown: null });
    expect(exerciseCalls).toEqual([]);
    expect(el.querySelector('.train')).toBeNull();
  });

  it('Kapitel ohne abfragbare Linie: auf die Kursseite', () => {
    const { button, navigate } = render({ loggedIn: true, train: () => of({ bookId: 9, chapterIndex: null, chapter: null, created: false, lines: 1 }) });
    button()!.click();
    expect(navigate).toHaveBeenCalledOnceWith(['/courses', 9]);
  });

  it('Fehler: Hinweis, kein Sprung, Knopf wieder frei', () => {
    const { fixture, button, navigate, warn } = render({ loggedIn: true, train: () => throwError(() => new HttpErrorResponse({ status: 400 })) });
    button()!.click();
    fixture.detectChanges();
    expect(warn).toHaveBeenCalledOnceWith('games.summary.exercises.trainFailed');
    expect(navigate).not.toHaveBeenCalled();
    expect(button()!.disabled).toBeFalse();
  });
});

describe('ClubGameSummaryService.trainTactics', () => {
  it('schickt die Partie auf dem Weg der Seite und die Sprache', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(ClubGameSummaryService).trainTactics({ kind: 'club-share', token: 't', id: 5 }, 'de').subscribe();
    const req = http.expectOne('/api/courses/personal-tactics/from-game');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ kind: 'club-share', token: 't', id: 5, lang: 'de' });
    req.flush({ bookId: 1, chapterIndex: 0, chapter: 'x', created: true, lines: 3 });
    http.verify();
  });
});

/** Wunsch 2026-11-15: Beispielpartien aus dem Explorer als Link (0.980.0) — nur Ziele der Erlaubt-Liste werden Links. */
describe('ClubGameSummaryComponent — Links auf Meisterpartien', () => {
  const md = [
    'Vorbild [Kosakowski – Nie (2025)](/explorer/game/masters/Ab3dE6gh?ply=14) nach 1.e4, online [A – B](https://lichess.org/Hf9GLZwj),',
    'aber [böse](javascript:alert(1)) und [fremd](https://evil.example/x) bleiben Text.', '',
    '## Die Partie', '', 'Es begann 1.e4 e5 2.Sf3 Sc6 (wie **[Meier – Huber (2019)](/explorer/game/masters/Zz9yX8wv)**) und endete.',
  ].join('\n');

  function render(mode: string, params: Record<string, string>) {
    const game = () => of({ pgn: '1. e4 e5 2. Nf3 Nc6', ownerSide: 'white', white: 'W', black: 'B' });
    const text = () => of({ markdown: md });
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: { mode } } } },
        { provide: GamesService, useValue: { linkedClubGame: game, getShared: game, sharedClubGame: game, get: game, clubGame: game } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, getLinked: text, getSharedOwn: text, getShared: text, getOwn: text, get: text,
          suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser: null, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Meisterpartie über den Router (absolut, mit Halbzug), lichess.org in neuem Tab ohne Referrer; Unerlaubtes bleibt Text', () => {
    const el = render('club-link', { token: 'geheimesToken' });
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.summary-text a.lnk'));
    expect(links.map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])).toEqual([
      ['Kosakowski – Nie (2025)', '/explorer/game/masters/Ab3dE6gh?ply=14', null, null],
      ['A – B', 'https://lichess.org/Hf9GLZwj', '_blank', 'noopener noreferrer'],
      ['Meier – Huber (2019)', '/explorer/game/masters/Zz9yX8wv', null, null],
    ]);
    expect(links[2].classList.contains('lnk-b')).toBeTrue();
    const p = el.querySelector('.summary-text p')!.textContent!;
    expect(p).toContain('[böse](javascript:alert(1))');
    expect(p).toContain('[fremd](https://evil.example/x)');
    // Das Linkziel verrät nichts über die Partie, von der man kommt.
    expect(links.some(a => (a.getAttribute('href') ?? '').includes('geheimesToken'))).toBeFalse();
    // Züge daneben bleiben klickbar, im verschmolzenen Abschnitt ebenso.
    expect(Array.from(el.querySelectorAll('.summary-text p:not(.game-text) button.mv')).map(b => b.textContent)).toEqual(['1.e4']);
    expect(Array.from(el.querySelectorAll('.game-text button.gt-mv')).map(b => b.textContent)).toEqual(['1.e4', 'e5', '2.Nf3', 'Nc6']);
    expect(el.querySelector('.game-text a.lnk')).not.toBeNull();
  });

  it('dieselben Ziele von jedem Weg auf die Seite aus', () => {
    for (const [mode, params] of [['own', { id: '5' }], ['own-share', { token: 't' }], ['club-share', { token: 't', id: '5' }]] as const) {
      TestBed.resetTestingModule();
      const el = render(mode, params);
      expect(el.querySelector('.summary-text a.lnk')?.getAttribute('href')).withContext(mode).toBe('/explorer/game/masters/Ab3dE6gh?ply=14');
    }
  });
});

/**
 * ⋮-Menü der Zusammenfassung (Wunsch 2026-11-15: „da fehlt mir ein teilen link (der auch anonym teilt)“): eigene Partie →
 * „Link teilen“ (`/g/{token}/summary`), „Anonym teilen“ (`/ga/{token}/summary`, Token vom Server) und „Widerrufen“;
 * Vereinspartie → „Link teilen“ (`/cg/{token}/summary`); über einen Link geöffnet gibt es kein Menü.
 */
describe('ClubGameSummaryComponent — Teilen-Menü', () => {
  let snack: jasmine.SpyObj<SnackbarService>;
  let written: string[];
  let http: HttpTestingController;

  function render(mode: string | undefined, params: Record<string, string>, opts: { summary?: object; perms?: string[]; loggedIn?: boolean } = {}) {
    snack = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['copy', 'warn', 'success', 'info', 'offerCopy']);
    written = [];
    const game = { source: 'pgn', white: 'Kobold, Jonathan', black: 'Monz, Dieter', result: '1-0', pgn: '1. e4 e5 1-0', createdAt: '', shareToken: 'tok' };
    const summary = { status: 'done', markdown: '# Titel\n\nText', doneAt: null, stale: false, model: null, ...opts.summary };
    const summaries = jasmine.createSpyObj<ClubGameSummaryService>('ClubGameSummaryService',
      ['get', 'getOwn', 'getShared', 'getSharedOwn', 'getLinked', 'getAnonOwn', 'suggestions', 'exercises', 'evals']);
    summaries.evals.and.returnValue(EMPTY);
    for (const m of ['get', 'getOwn', 'getShared', 'getSharedOwn', 'getLinked', 'getAnonOwn'] as const) (summaries[m] as jasmine.Spy).and.returnValue(of(summary));
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: mode ? { mode } : {} } } },
        { provide: ClubGameSummaryService, useValue: summaries },
        { provide: AuthService, useValue: { isLoggedIn: opts.loggedIn ?? true, has: (p: string) => (opts.perms ?? []).includes(p) } },
        { provide: MenuService, useValue: { visible$: of(new Set<string>()) } },
        { provide: SnackbarService, useValue: snack },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    spyOn(navigator.clipboard, 'writeText').and.callFake((t: string) => { written.push(t); return Promise.resolve(); });
    // Kein Teilen-Blatt im Test: grobes Zeigegerät ausschalten, damit kopiert wird.
    spyOn(window, 'matchMedia').and.returnValue({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined } as unknown as MediaQueryList);
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    const url = mode === 'own' ? '/api/games/5' : mode === 'own-anon' ? '/api/games/anon/anon1' : mode === 'own-share' ? '/api/games/shared/tok' : '/api/league/club/games/5';
    http.expectOne(url).flush(mode === 'own-anon' ? { pgn: '1. e4 e5 1-0', result: '1-0', ownerSide: 'black' }
      : mode ? game : { id: 5, white: 'A', black: 'B', result: '1-0', pgn: '1. e4 e5 1-0', canDelete: false });
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  function openMenu(fixture: { detectChanges(): void }, el: HTMLElement): HTMLElement[] {
    (el.querySelector('button.summary-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel [mat-menu-item]'));
  }
  const labels = (items: HTMLElement[]) => items.map(i => i.querySelector('span')?.textContent?.trim());

  // Das Seitenbrett fragt nebenher die markierten Stellungen ab — gehört nicht zum Teilen.
  const marked = () => http.match(r => r.url.startsWith('/api/positions/marked'));
  afterEach(() => { marked(); http.verify(); document.querySelectorAll('.cdk-overlay-container').forEach(c => (c.innerHTML = '')); });

  it('eigene Partie: Menü mit „Zur Partie“, „Link teilen“, „Anonym teilen“, „Widerrufen“ in dieser Reihenfolge', () => {
    const { fixture, el } = render('own', { id: '5' });
    expect(el.querySelector('button.summary-menu')?.getAttribute('aria-label')).toBe('common.moreActions');
    expect(el.querySelector('.head > .head-end > button.summary-menu')).not.toBeNull();
    expect(labels(openMenu(fixture, el))).toEqual(['games.summary.toGame', 'games.summary.shareLink', 'games.summary.shareAnon', 'games.revokeShare']);
    // Der Kopfknopf „Zur Partie“ bleibt (am Handy blendet ihn CSS aus, weil der Eintrag im Menü steht).
    expect(el.querySelector('a.to-game.in-menu')).not.toBeNull();
  });

  it('„Link teilen“ kopiert /g/{token}/summary — ohne Serveraufruf, das Token hat die Partie schon', async () => {
    const { fixture, el } = render('own', { id: '5' });
    openMenu(fixture, el).find(i => i.classList.contains('share-item'))!.click();
    expect(written).toEqual([`${window.location.origin}/g/tok/summary`]);   // synchron im Klick (clipboard.util)
    await new Promise(r => setTimeout(r));
    expect(written).toEqual([`${window.location.origin}/g/tok/summary`]);
    expect(snack.copy).toHaveBeenCalledWith('games.shareCopied');
  });

  it('„Anonym teilen“ holt das Token vom Server und bietet /ga/{token}/summary zum Kopieren an (nicht ungefragt)', async () => {
    const { fixture, el } = render('own', { id: '5' });
    openMenu(fixture, el).find(i => i.classList.contains('share-anon-item'))!.click();
    const req = http.expectOne('/api/games/5/summary/anon-share');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 'anon1', summaryAvailable: true });
    await Promise.resolve();
    const url = `${window.location.origin}/ga/anon1/summary`;
    expect(written).toEqual([]);
    expect(snack.offerCopy).toHaveBeenCalledWith(url, 'games.summary.anonCopied', url);
    expect(snack.warn).not.toHaveBeenCalled();
  });

  it('„Anonym teilen“: zeigt der Link keinen Text, sagt die Rückmeldung das; ein Serverfehler wird gemeldet', async () => {
    const { fixture, el } = render('own', { id: '5' });
    openMenu(fixture, el).find(i => i.classList.contains('share-anon-item'))!.click();
    http.expectOne('/api/games/5/summary/anon-share').flush({ token: 'anon1', summaryAvailable: false });
    await Promise.resolve();
    const url = `${window.location.origin}/ga/anon1/summary`;
    expect(written).toEqual([]);
    expect(snack.offerCopy).toHaveBeenCalledWith(url, 'games.summary.anonCopied', `games.summary.anonNoText ${url}`);
    fixture.componentInstance.shareAnon();
    http.expectOne('/api/games/5/summary/anon-share').flush('', { status: 500, statusText: 'x' });
    expect(snack.warn).toHaveBeenCalledWith('games.summary.shareFailed');
    expect(fixture.componentInstance.sharing()).toBeFalse();
  });

  it('am Handy (grobes Zeigegerät + Teilen-Blatt) geht der Link ins Teilen-Blatt statt in die Zwischenablage', () => {
    const { fixture } = render('own', { id: '5' });
    (window.matchMedia as jasmine.Spy).and.returnValue({ matches: true } as MediaQueryList);
    const shared: ShareData[] = [];
    const nav = navigator as unknown as { share?: (d: ShareData) => Promise<void> };
    const before = nav.share;
    nav.share = (d: ShareData) => { shared.push(d); return Promise.resolve(); };
    try { fixture.componentInstance.share(); } finally { if (before) nav.share = before; else delete nav.share; }
    expect(shared).toEqual([{ url: `${window.location.origin}/g/tok/summary` }]);
    expect(written).toEqual([]);
  });

  it('ohne Text gibt es kein Menü — der Link zeigte nichts', () => {
    expect(render('own', { id: '5' }, { summary: { markdown: null, status: 'none' } }).el.querySelector('button.summary-menu')).toBeNull();
  });

  it('nur der Text der verbundenen Vereinspartie (source club): kein Menü — die Links der eigenen Partie zeigen ihn nicht', () => {
    expect(render('own', { id: '5' }, { summary: { source: 'club', clubGameId: 9 } }).el.querySelector('button.summary-menu')).toBeNull();
  });

  it('Vereinspartie mit league.view: „Link teilen“ legt den Link an und kopiert /cg/{token}/summary; kein „Anonym teilen“', async () => {
    const { fixture, el } = render(undefined, { id: '5' }, { perms: ['league.view'] });
    const items = openMenu(fixture, el);
    expect(labels(items)).toEqual(['games.summary.toGame', 'games.summary.shareLink']);
    items[1].click();
    const req = http.expectOne('/api/league/club/games/5/share');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 'cgtok' });
    await Promise.resolve();
    const url = `${window.location.origin}/cg/cgtok/summary`;
    expect(written).toEqual([]);
    expect(snack.offerCopy).toHaveBeenCalledWith(url, 'games.shareCopied', url);
  });

  it('d14: Vereinspartie nur mit ⋮ (kein Admin): die leere Knopfzeile entfällt am Handy', () => {
    const { el } = render(undefined, { id: '5' }, { perms: ['league.view'] });
    expect(el.querySelector('.head-actions')!.classList).toContain('menu-only');
    expect(el.querySelector('.head-actions a.summary-link, .head-actions .summary-request')).toBeNull();
  });

  it('Vereinspartie ohne league.view: kein Menü', () => {
    expect(render(undefined, { id: '5' }).el.querySelector('button.summary-menu')).toBeNull();
  });

  it('über den Teilen-Link geöffnet: kein Menü', () => {
    expect(render('own-share', { token: 'tok' }, { loggedIn: false }).el.querySelector('button.summary-menu')).toBeNull();
  });

  it('anonymer Link /ga/:token/summary: „Weiß – Schwarz“ statt Namen, kein Weg zur Partie, kein Menü, nichts anzufordern', () => {
    const { el } = render('own-anon', { token: 'anon1' }, { loggedIn: false });
    expect(Array.from(el.querySelectorAll('.players strong')).map(x => x.textContent)).toEqual(['games.review.white', 'games.review.black']);
    expect(el.textContent).not.toContain('Kobold');
    expect(el.querySelector('a.back')).toBeNull();
    expect(el.querySelector('a.to-game')).toBeNull();
    expect(el.querySelector('button.summary-menu')).toBeNull();
    expect(el.querySelector('app-club-summary-link')).toBeNull();
    expect(el.querySelector('.summary-text h1')?.textContent).toContain('Titel');
  });

  it('anonymer Link: Diagramme ohne „In der Partie zeigen“; markiert wird nur die Stellung', () => {
    const { fixture, el } = render('own-anon', { token: 'anon1' }, { loggedIn: false, summary: { markdown: '# T\n\n```diagram\nply: 1\n```' } });
    expect(el.querySelector('figure.diagram')).not.toBeNull();
    expect(el.querySelector('a.to-ply')).toBeNull();
    expect(fixture.componentInstance.markSource).toEqual({});
  });

  it('anonymer Link, 404 → „geteilte Partie gibt es nicht“', () => {
    snack = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['warn']);
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: 'weg' }), data: { mode: 'own-anon' } } } },
        { provide: AuthService, useValue: { isLoggedIn: false } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/games/anon/weg').flush('', { status: 404, statusText: 'Not Found' });
    http.match(r => r.url === '/api/games/anon/weg/summary');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-share-unavailable p')?.textContent).toContain('games.shared.notFound');
  });
});

/**
 * Wunsch 2026-11-25: „der rote Faden in der Summary wäre ganz oben toll“. Welcher Absatz es ist, sagt der Server (`redThread`); die
 * Seite stellt ihn unter den Titel des Texts und lässt ihn am Ende von „Die Partie“ weg — angemeldet wie über den Teilen-Link.
 */
describe('ClubGameSummaryComponent — roter Faden oben', () => {
  const thread = 'Der rote Faden ist das **Läuferpaar**. Schwarz bekam es\nim siebten Zug.';
  const md = [
    '# A – B', '', '## Die Partie', '',
    'Die Partie begann spanisch: 1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 und Schluss.', '',
    'Der rote Faden ist das **Läuferpaar**. Schwarz bekam es', 'im siebten Zug.', '',
    '## Was man mitnehmen kann', '', '- Läufer brauchen Linien.',
  ].join('\n');

  function render(mode: string | undefined, params: Record<string, string>, summary: object) {
    const game = () => of({ pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0', ownerSide: 'white', result: '1-0' });
    const text = () => of(summary);
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: mode ? { mode } : {} } } },
        { provide: GamesService, useValue: { clubGame: game, sharedClubGame: game, linkedClubGame: game, getShared: game, get: game } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, get: text, getShared: text, getLinked: text, getSharedOwn: text, getOwn: text,
          suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const ways: { name: string; mode: string | undefined; params: Record<string, string> }[] = [
    { name: 'angemeldet /club-games/:id', mode: undefined, params: { id: '264' } },
    { name: 'Teilen-Link /s/:token/club-games/:id', mode: 'club-share', params: { token: 'abc', id: '264' } },
    { name: 'Link der Vereinspartie /cg/:token', mode: 'club-link', params: { token: 'abc' } },
  ];
  for (const way of ways) {
    it(`${way.name}: direkt unter dem Titel, abgesetzt, und nicht mehr am Ende von „Die Partie“`, () => {
      const el = render(way.mode, way.params, { status: 'done', markdown: md, redThread: thread });
      const article = el.querySelector('article.summary-text')!;
      const children = Array.from(article.children);
      expect(children[0].tagName).toBe('H1');
      expect(children[1].matches('aside.red-thread')).toBeTrue();
      const box = children[1];
      expect(box.textContent!.trim()).toBe('Der rote Faden ist das Läuferpaar. Schwarz bekam es im siebten Zug.');
      expect(box.querySelector('strong')!.textContent).toBe('Läuferpaar');
      expect(article.querySelectorAll('aside.red-thread').length).toBe(1);
      // an der alten Stelle weg: in „Die Partie“ steht nur noch der Zugtext
      expect(Array.from(article.querySelectorAll('p')).filter(p => p.textContent!.includes('rote Faden')).length).toBe(1);
      expect(el.querySelector('p.game-text')!.textContent).toContain('Die Partie begann spanisch');
      expect(Array.from(el.querySelectorAll('h2')).map(h => h.textContent)).toEqual(['Die Partie', 'Was man mitnehmen kann']);
    });
  }

  it('ohne Titel im Text: als Erstes', () => {
    const el = render(undefined, { id: '264' }, { status: 'done', markdown: md.replace('# A – B\n\n', ''), redThread: thread });
    expect(el.querySelector('article.summary-text')!.firstElementChild!.matches('aside.red-thread')).toBeTrue();
  });

  it('alter Text ohne roten Faden (redThread fehlt): keine Box, Text unverändert', () => {
    const el = render(undefined, { id: '264' }, { status: 'done', markdown: md });
    expect(el.querySelector('aside.red-thread')).toBeNull();
    expect(Array.from(el.querySelectorAll('article p')).some(p => p.textContent!.includes('Der rote Faden ist das Läuferpaar'))).toBeTrue();
  });

  it('redThread ohne passenden Absatz im Text: Box oben, der Text bleibt ganz (nichts geht verloren)', () => {
    const el = render(undefined, { id: '264' }, { status: 'done', markdown: md, redThread: 'Der rote Faden ist etwas anderes.' });
    expect(el.querySelector('aside.red-thread')!.textContent!.trim()).toBe('Der rote Faden ist etwas anderes.');
    expect(Array.from(el.querySelectorAll('article p')).some(p => p.textContent!.includes('Läuferpaar'))).toBeTrue();
  });
});

/** Wunsch 2026-11-29 (1.051.0): gleich oben die Elo beider Spieler — „Binder, Moriz (2212) – Shengelia, David (2503)“; ohne Elo
 *  nichts; auch bei einer anonymisierten Vereinspartie (die „Schwaz“-Seite eingeschlossen). */
describe('ClubGameSummaryComponent — Elo im Kopf', () => {
  function render(game: Record<string, unknown>, data: Record<string, string> = {}, params: Record<string, string> = { id: '292' }): HTMLElement {
    const g = () => of({ pgn: '1. d4 Nf6 0-1', result: '0-1', ...game });
    const s = () => of({ status: 'done', markdown: '```diagram\nply: 0\n```', doneAt: '2026-12-01T10:00:00Z' });
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data } } },
        { provide: GamesService, useValue: { clubGame: g, linkedClubGame: g, sharedClubGame: g, getShared: g, get: g, getAnonShared: g } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY, get: s, getLinked: s, getShared: s, getSharedOwn: s, getOwn: s, getAnonOwn: s,
          exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null), has: () => false } },
        { provide: MenuService, useValue: { visible$: of(new Set<string>()) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const players = (el: HTMLElement) => el.querySelector('.players')!.textContent!.replace(/\s+/g, ' ').trim();

  it('zeigt beide Elo hinter den Namen', () => {
    const el = render({ white: 'Binder, Moriz', black: 'Shengelia, David', whiteElo: 2212, blackElo: 2503 }, { mode: 'club-link' }, { token: 'abc' });
    expect(players(el)).toContain('Binder, Moriz (2212) – Shengelia, David (2503)');
  });

  it('ein umgebrochenes Ergebnis beginnt an der Kante der Namen, daneben bleibt Abstand (d16)', () => {
    const el = render({ white: 'Mustermann', black: 'Musterfrau', result: '1-0' });
    document.body.appendChild(el);
    try {
      const box = el.querySelector<HTMLElement>('.players')!;
      box.style.display = 'block';
      const [white, black] = Array.from(box.querySelectorAll('.pl'));
      const result = box.querySelector('.result')!;
      const at = (e: Element) => e.getBoundingClientRect();
      box.style.width = '800px';
      expect(at(result).top).toBeCloseTo(at(black).top, 0);
      expect(at(result).left - at(black).right).toBeGreaterThanOrEqual(8);
      box.style.width = `${at(black).right - at(white).left + 12}px`;
      expect(at(black).top).toBeCloseTo(at(white).top, 0);
      expect(at(result).top).toBeGreaterThanOrEqual(at(black).bottom - 1);
      expect(at(result).left).toBeCloseTo(at(white).left, 0);
    } finally { el.remove(); }
  });

  it('am Tablet stehen die Knöpfe samt ⋮ unter den einzeiligen Namen, ein einzelner Knopf am Laptop daneben (d16)', () => {
    const head = (buttons: string) => `<div class="summary-page"><div class="summary-card"><div class="head"><a class="back" style="display:block;width:48px;height:48px"></a>
      <div class="head-main"><span class="players"><span class="pl"><strong>spielerin1</strong> (1706)</span> – <span class="pl"><strong>langername20</strong> (1689)</span>
        <span class="result">1–0</span></span><span class="meta">Zusammenfassung</span></div>
      <div class="head-end"><div class="head-actions">${buttons}</div><button class="summary-menu" style="width:48px;height:48px"></button></div></div></div></div>`;
    const btn = (w: number) => `<button style="width:${w}px;height:40px"></button>`;
    const at = (width: number, buttons: string) => {
      const cleanup = mountWithComponentStyles(ClubGameSummaryComponent, head(buttons));
      try {
        return inFrame(document.querySelector('.summary-page')!.parentElement as HTMLElement, width, root => {
          root.style.fontFamily = 'Arial';
          const r = (s: string) => root.querySelector(s)!.getBoundingClientRect();
          return { players: r('.players'), main: r('.head-main'), actions: r('.head-actions'), menu: r('.summary-menu'), white: r('.pl'), result: r('.result') };
        });
      } finally { cleanup(); }
    };
    const tablet = at(820, btn(125) + btn(260));
    expect(tablet.result.top).toBeCloseTo(tablet.white.top, 0);
    expect(tablet.actions.top).toBeGreaterThanOrEqual(tablet.main.bottom);
    expect(tablet.menu.top).toBeGreaterThanOrEqual(tablet.main.bottom);
    const laptop = at(1366, btn(125));
    expect(laptop.actions.top).toBeLessThan(laptop.main.bottom);
    // Auch dort, wo nur noch das ⋮ nicht mehr in die Zeile passte, bleibt es neben den Knöpfen.
    const middle = (r: DOMRect) => (r.top + r.bottom) / 2;
    for (const [width, buttons] of [[610, btn(125)], [620, btn(125)], [850, btn(125) + btn(260)], [880, btn(125) + btn(260)]] as const) {
      const r = at(width, buttons);
      expect(Math.abs(middle(r.menu) - middle(r.actions))).withContext(`${width} px`).toBeLessThanOrEqual(1);
      expect(r.menu.left).withContext(`${width} px`).toBeGreaterThanOrEqual(r.actions.right);
    }
    const phone = at(390, btn(125) + btn(200));
    expect(phone.menu.top).toBeLessThan(phone.main.bottom);
    expect(phone.actions.top).toBeGreaterThanOrEqual(phone.main.bottom);
  });

  it('Knöpfe und ⋮ stecken in der gemeinsamen Hülle des Kopfs (d16)', () => {
    const el = render({ white: 'Mustermann', black: 'Musterfrau' });
    expect(el.querySelector('.head > .head-end > .head-actions')).not.toBeNull();
    expect(el.querySelector('.head > .head-actions, .head > .summary-menu')).toBeNull();
  });

  it('Name und Elo brechen nur zusammen um, Titel und Datum über rh-dots (d15)', () => {
    const el = render({ white: 'Mustermann, Weiss', black: 'Musterfrau, Schwarz', whiteElo: 2212, blackElo: 2503 });
    document.body.appendChild(el);
    const box = el.querySelector<HTMLElement>('.players')!;
    const pl = Array.from(box.querySelectorAll('.pl'));
    expect(pl.length).toBe(2);
    for (let w = 180; w <= 420; w += 20) {
      box.style.width = `${w}px`;
      for (const p of pl) {
        const name = Array.from(p.querySelector('strong')!.getClientRects()).at(-1)!;
        const elo = p.querySelector('.elo')!.getClientRects();
        expect(elo.length).withContext(`${w} px`).toBe(1);
        if (p.getBoundingClientRect().width < w) expect(Math.abs(name.bottom - elo[0].bottom)).withContext(`${w} px`).toBeLessThan(4);
      }
    }
    const meta = el.querySelector('.meta')!;
    expect(meta.classList).toContain('rh-dots');
    expect(meta.children.length).toBe(2);
    expect(meta.textContent).not.toContain('·');
    el.remove();
  });

  it('„In der Partie zeigen“ und „Am Brett zeigen“ in derselben Farbe (d15)', () => {
    const el = render({ white: 'A', black: 'B' });
    document.body.appendChild(el);
    const color = (sel: string) => getComputedStyle(el.querySelector(sel)!).color;
    expect(color('.to-ply')).toBe(color('.to-board'));
    el.remove();
  });

  it('ohne Elo nichts, auch keine leeren Klammern', () => {
    const el = render({ white: 'Binder, Moriz', black: 'Huber, Benedikt', whiteElo: 2212, blackElo: null });
    expect(players(el)).toContain('Binder, Moriz (2212) – Huber, Benedikt');
    expect(players(el)).not.toContain('()');
  });

  it('anonymisierte Vereinspartie: Elo auch der „Schwaz“-Seite', () => {
    const el = render({ white: 'Schwaz', black: 'Huber, Benedikt', whiteElo: 1850, blackElo: 2308, anonymized: true, ownerSide: 'white' });
    expect(players(el)).toContain('Schwaz (1850) – Huber, Benedikt (2308)');
  });
});

/** Figurensymbole im verschmolzenen Text: jeder erkannte Zug kommt aus dem Zug selbst, nicht aus den Buchstaben des Texts. */
describe('ClubGameSummaryComponent — Zugschreibweise im Text (deutsch, ungarisch)', () => {
  afterEach(() => setSanNotation('language'));

  const PGN = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Ke7 5. Ke2 Rb8';
  const DE = '## Die Partie\n\n1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 4.La4 Ke7 5.Ke2 Tb8!?';
  const HU = '## A játszma\n\n1.e4 e5 2.Hf3 Hc6 3.Fb5 a6 4.Fa4 Ke7 5.Ke2 Bb8!?';

  function render(lang: string, markdown: string): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '243' }), data: {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: PGN, ownerSide: 'white' }) } },
        { provide: ClubGameSummaryService, useValue: { evals: () => EMPTY,
          get: () => of({ markdown, lang }), suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    TestBed.inject(TranslateService).use(lang);
    const f = TestBed.createComponent(ClubGameSummaryComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  const moves = (lang: string, markdown: string): Element[] =>
    Array.from(render(lang, markdown).querySelectorAll('.game-text button.gt-mv'));

  const FIGURINES = ['1.e4', 'e5', '2.♘f3', '♘c6', '3.♗b5', 'a6', '4.♗a4', '♔e7', '5.♔e2', '♖b8!?'];

  it('deutsch', () => {
    setSanNotation('figurine');
    const de = moves('de', DE);
    expect(de.map(b => b.textContent)).toEqual(FIGURINES);
    expect(de.at(-1)!.getAttribute('aria-label')).toBe('Tb8!?');
  });

  it('ungarisch: „Bb8“ ist der Turm', () => {
    setSanNotation('figurine');
    const hu = moves('hu', HU);
    expect(hu.map(b => b.textContent)).toEqual(FIGURINES);
    expect(hu.at(-1)!.getAttribute('aria-label')).toBe('Bb8!?');
    TestBed.resetTestingModule();
    setSanNotation('language');
    expect(moves('hu', HU).at(-1)!.textContent).toBe('Bb8!?');
  });

  it('Bildunterschrift eines Diagramms in der gewählten Schreibweise', () => {
    const label = (lang: string) => {
      TestBed.resetTestingModule();
      return render(lang, '```diagram\nply: 3\n```').querySelector('figcaption strong')!.textContent;
    };
    expect(label('de')).toBe('2.Sf3');
    setSanNotation('figurine');
    expect(label('de')).toBe('2.♘f3');
    setSanNotation('english');
    expect(label('de')).toBe('2.Nf3');
  });
});
