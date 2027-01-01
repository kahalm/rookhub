import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PreferencesService } from '../../core/preferences.service';
import { AuthService } from '../../core/auth.service';
import { routes } from '../../app.routes';
import { MasterGameComponent, masterGameHeaders } from './master-game.component';
import { plyOfFen } from './explorer-game.util';
import { parseColor, resolveColor } from '../../testing/contrast';
import { useRealTranslations } from '../../testing/real-translations';
import { inFrame } from '../../testing/phone-frame';

const PGN = `[Event "7. Sinquefield Cup 2019"]
[Site "Saint Louis USA"]
[Date "2019.08.19"]
[Round "?"]
[White "Carlsen, Magnus"]
[Black "Caruana, Fabiano"]
[Result "1/2-1/2"]
[WhiteElo "2882"]
[BlackElo "2818"]

1. d4 Nf6 2. c4 e6 3. Nf3 d5 1/2-1/2`;

/** „Meisterpartie“ (0.980.0): Linkziel der Beispielpartien aus dem Explorer, ohne Anmeldung. */
describe('MasterGameComponent', () => {
  function render(id: string, query: Record<string, string> = {}, opts: { loggedIn?: boolean; source?: string } = {}) {
    TestBed.configureTestingModule({
      imports: [MasterGameComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }), queryParamMap: convertToParamMap(query),
          data: opts.source ? { source: opts.source } : {} } } },
        { provide: AuthService, useValue: { isLoggedIn: opts.loggedIn ?? false, currentUser: null, currentUser$: { subscribe: () => ({ unsubscribe() { /* leer */ } }) } } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
      ],
    });
    const fixture = TestBed.createComponent(MasterGameComponent);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), el: fixture.nativeElement as HTMLElement };
  }

  it('zeigt Spieler, Elo, Ergebnis und Turnier aus dem PGN und das Brett zum Nachspielen', () => {
    const { fixture, http, el } = render('LZBtv84I');
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN });
    fixture.detectChanges();

    const head = el.querySelector('.head-card')!.textContent!.replace(/\s+/g, ' ');
    // Abstände zwischen Name, Elo und Ergebnis macht das CSS, nicht der Text.
    expect(head).toContain('Carlsen, Magnus(2882) – Caruana, Fabiano(2818)½–½');
    expect(head).toContain('games.masterGame.title · 7. Sinquefield Cup 2019 · Saint Louis USA · 2019');
    const board = el.querySelector('app-summary-game-board')!;
    expect(board.querySelectorAll('app-move-list .move, app-move-list button').length).toBeGreaterThan(0);
    expect(el.querySelector('.nav-forward')).not.toBeNull();
  });

  it('?ply= öffnet die Stellung nach so vielen Halbzügen; Unsinn wird ignoriert, zu viel endet am Schluss', () => {
    const open = (ply: string) => {
      TestBed.resetTestingModule();
      const { fixture, http } = render('LZBtv84I', { ply });
      http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN });
      fixture.detectChanges();
      return fixture.debugElement.children[0].query(d => d.name === 'app-summary-game-board').componentInstance.ply() as number;
    };
    expect(open('3')).toBe(3);
    expect(open('abc')).toBe(0);
    expect(open('-2')).toBe(0);
    expect(open('999')).toBe(6);
  });

  it('unbekannt (404) und abgelehnte Kennung (400): „gibt es nicht“ ohne Wiederholen', () => {
    for (const status of [404, 400]) {
      TestBed.resetTestingModule();
      const { fixture, http, el } = render('XXXXXXXX');
      http.expectOne('/api/explorer-games/masters/XXXXXXXX').flush({}, { status, statusText: 'x' });
      fixture.detectChanges();
      expect(el.querySelector('.empty-state.not-found p')?.textContent).withContext(String(status)).toContain('games.masterGame.notFound');
      expect(el.querySelector('app-load-error')).toBeNull();
      expect(el.querySelector('a.to-home')?.getAttribute('href')).toBe('/');
    }
  });

  it('eine Kennung, die keine sein kann, fragt den Server gar nicht', () => {
    const { http, el } = render('../admin');
    http.expectNone(() => true);
    expect(el.querySelector('.empty-state.not-found')).not.toBeNull();
  });

  it('Explorer nicht erreichbar (503): Ladefehler mit Wiederholen, das erneut fragt', () => {
    const { fixture, http, el } = render('LZBtv84I');
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({}, { status: 503, statusText: 'x' });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.empty-state.not-found')).toBeNull();

    fixture.componentInstance.load();
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN });
    fixture.detectChanges();
    expect(el.querySelector('app-summary-game-board')).not.toBeNull();
  });

  it('masterGameHeaders: Platzhalter fehlen, maskierte Anführungszeichen werden gelesen', () => {
    expect(masterGameHeaders(PGN)).toEqual({
      Event: '7. Sinquefield Cup 2019', Site: 'Saint Louis USA', Date: '2019.08.19', White: 'Carlsen, Magnus', Black: 'Caruana, Fabiano',
      Result: '1/2-1/2', WhiteElo: '2882', BlackElo: '2818',
    });
    expect(masterGameHeaders('[Event "Der \\"Große\\" Preis"]\n\n1. e4')).toEqual({ Event: 'Der "Große" Preis' });
  });

  it('die Route ist ohne Anmeldung erreichbar (kein Guard) — die Zusammenfassung wird auch über Teilen-Links gelesen', () => {
    const route = routes.find(r => r.path === 'explorer/game/masters/:id');
    expect(route).toBeDefined();
    expect(route!.canActivate).toBeUndefined();
  });

  // ── Zug raten (1.137.0) ────────────────────────────────────────────────

  const none = { libraryGameId: null, annotated: false, gameAnalysisId: null, analysisStatus: null };

  it('schon gerechnet: „Zug raten“ führt direkt in die Punktepartie', () => {
    const { fixture, http, el } = render('LZBtv84I');
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN,
      guess: { ...none, libraryGameId: 7, gameAnalysisId: 42, analysisStatus: 'done' } });
    fixture.detectChanges();
    expect(el.querySelector('a.guess-play')?.getAttribute('href')).toBe('/guess/42');
    expect(el.querySelector('.guess-request')).toBeNull();
  });

  it('ohne Anmeldung und nicht gerechnet: Anmelden statt Anfordern', () => {
    const { fixture, http, el } = render('LZBtv84I');
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN, guess: none });
    fixture.detectChanges();
    expect(el.querySelector('a.guess-login')).not.toBeNull();
    expect(el.querySelector('.guess-request')).toBeNull();
  });

  it('angemeldet: „Zum Raten anfordern“ fragt den Server und zeigt danach den Stand', () => {
    const { fixture, http, el } = render('NqQzxGhB', {}, { loggedIn: true, source: 'lichess' });
    http.expectOne('/api/explorer-games/lichess/NqQzxGhB').flush({ id: 'NqQzxGhB', pgn: PGN, guess: none });
    fixture.detectChanges();
    expect(el.querySelector('a.external')?.getAttribute('href')).toBe('https://lichess.org/NqQzxGhB');
    expect(el.querySelector('.meta')?.textContent).toContain('games.masterGame.lichessTitle');

    (el.querySelector('button.guess-request') as HTMLButtonElement).click();
    const req = http.expectOne('/api/explorer-games/lichess/NqQzxGhB/request');
    expect(req.request.method).toBe('POST');
    req.flush({ analysis: { id: 9, status: 'pending' }, alreadyPlayable: false, libraryGameId: 3 });
    fixture.detectChanges();
    expect(el.querySelector('a.guess-list')?.getAttribute('href')).toBe('/guess');
    expect(el.querySelector('button.guess-request')).toBeNull();
  });

  it('Hinweis und Meldung nennen den Reiter, in dem die angeforderte Partie steht', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      TestBed.resetTestingModule();
      const { fixture, http, el } = render('NqQzxGhB', {}, { loggedIn: true, source: 'lichess' });
      const t = await useRealTranslations(lang);
      http.expectOne('/api/explorer-games/lichess/NqQzxGhB').flush({ id: 'NqQzxGhB', pgn: PGN, guess: none });
      fixture.detectChanges();
      const tab = t.instant('guess.ownGames');
      expect(el.querySelector('.head-card')!.parentElement!.textContent).withContext(lang).toContain(tab);
      for (const key of ['guess.library.queued', 'guess.library.intro']) expect(t.instant(key)).withContext(lang + ' ' + key).toContain(tab);
    }
  });

  it('d16: der Lichess-Link steht bei den Angaben; angemeldet ist der Kopf so hoch wie bei einer Meisterpartie, die Zugleiste im Bild', async () => {
    const measure = async (source: 'lichess' | 'masters') => {
      TestBed.resetTestingModule();
      const { fixture, http, el } = render('NqQzxGhB', {}, { loggedIn: true, source });
      await useRealTranslations('de');
      http.expectOne(`/api/explorer-games/${source}/NqQzxGhB`).flush({ id: 'NqQzxGhB', pgn: PGN, guess: none });
      fixture.detectChanges();
      if (source === 'lichess') {
        expect(el.querySelector('.guess a.external')).toBeNull();
        expect(el.querySelector('.meta-line > a.external')).not.toBeNull();
      }
      // 768 px Fenster minus 64 px App-Kopf.
      // Feste Pixelmaße des Karma-Fensters weg: im Rahmen folgt das Brett wieder seinem Kasten (aspect-ratio).
      el.querySelectorAll('cg-container').forEach(e => e.remove());
      el.querySelectorAll<HTMLElement>('.cg-square').forEach(e => { e.style.width = e.style.height = ''; });
      const wide = inFrame(el, 1366, root => ({ head: root.querySelector('.head-card')!.getBoundingClientRect().height,
        nav: root.querySelector('.nav')!.getBoundingClientRect().bottom - root.getBoundingClientRect().top }), 768);
      const phone = inFrame(el, 320, root => root.scrollWidth - root.clientWidth);
      return { ...wide, phone };
    };
    const lichess = await measure('lichess'), master = await measure('masters');
    expect(lichess.head).toBeLessThanOrEqual(master.head + 1);
    for (const m of [lichess, master]) {
      expect(m.nav).withContext(`Kopf ${m.head}`).toBeLessThanOrEqual(768 - 64);
      expect(m.phone).toBeLessThanOrEqual(0);
    }
  });

  // d13-rk-lichess-partie-rohe-url: Site ist bei Lichess immer die Adresse der Partie.
  it('Metazeile ohne rohe Adressen, ein echter Ort bleibt', () => {
    const lichess = render('NqQzxGhB', {}, { source: 'lichess' });
    lichess.http.expectOne('/api/explorer-games/lichess/NqQzxGhB').flush({ id: 'NqQzxGhB', pgn: PGN
      .replace(/\[Event "[^"]*"\]/, '[Event "Rated Blitz tournament https://lichess.org/tournament/abc"]')
      .replace(/\[Site "[^"]*"\]/, '[Site "https://lichess.org/game/NqQzxGhB"]') });
    lichess.fixture.detectChanges();
    const meta = lichess.el.querySelector('.meta')!.textContent!;
    expect(meta).toContain('Rated Blitz tournament · 2019');
    expect(meta).not.toContain('http');
    TestBed.resetTestingModule();
    const master = render('LZBtv84I');
    master.http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: PGN });
    master.fixture.detectChanges();
    expect(master.el.querySelector('.meta')!.textContent).toContain('Saint Louis USA');
  });

  it('Lichess-Kennung: auch die zwölfstellige Spieler-Adresse, aber nichts anderes', () => {
    const { http } = render('NqQzxGhBabcd', {}, { source: 'lichess' });
    http.expectOne('/api/explorer-games/lichess/NqQzxGhBabcd').flush({ id: 'NqQzxGhB', pgn: PGN });
    TestBed.resetTestingModule();
    const bad = render('NqQzxGhBab', {}, { source: 'lichess' });
    bad.http.expectNone(() => true);
  });

  it('die Lichess-Route ist ohne Anmeldung erreichbar und trägt ihre Quelle', () => {
    const route = routes.find(r => r.path === 'explorer/game/lichess/:id');
    expect(route?.canActivate).toBeUndefined();
    expect(route?.data?.['source']).toBe('lichess');
  });

  it('d14: „auf Lichess öffnen“ trägt die Akzentfarbe statt der Browser-Linkfarbe', () => {
    const { fixture, http, el } = render('NqQzxGhB', {}, { source: 'lichess' });
    http.expectOne('/api/explorer-games/lichess/NqQzxGhB').flush({ id: 'NqQzxGhB', pgn: PGN });
    http.match(() => true);
    document.body.appendChild(el);
    try {
      fixture.detectChanges();
      expect(parseColor(getComputedStyle(el.querySelector('a.external')!).color)).toEqual(resolveColor('var(--rh-accent)'));
    } finally { el.remove(); }
  });

  // d14-rk-partieseite-zugliste-abgeschnitten: die Seite ist einspaltig — die Zugliste läuft mit, kein Kasten im Kasten
  it('lange Partie: die ganze Zugliste steht in der Karte, ohne eigenen Rollkasten', () => {
    const { fixture, http, el } = render('LZBtv84I');
    const moves = Array.from({ length: 80 }, (_, i) => `${i + 1}. ${i % 2 ? 'Ng1 Ng8' : 'Nf3 Nf6'}`).join(' ');
    http.expectOne('/api/explorer-games/masters/LZBtv84I').flush({ id: 'LZBtv84I', pgn: `[White "A"]\n[Black "B"]\n[Result "*"]\n\n${moves} *` });
    document.body.appendChild(el);
    try {
      fixture.detectChanges();
      const box = el.querySelector<HTMLElement>('app-summary-game-board .moves')!;
      expect(box.scrollHeight).withContext('nichts abgeschnitten').toBeLessThanOrEqual(box.clientHeight + 1);
      expect(box.classList).not.toContain('rh-scroll-hint-y');
      const card = el.querySelector('app-summary-game-board .side-card')!.getBoundingClientRect();
      expect(card.height).toBeGreaterThan(1200);
      expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(card.bottom + 1);
    } finally { el.remove(); }
  });

  it('plyOfFen: Zugnummer und Zugrecht', () => {
    expect(plyOfFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe(0);
    expect(plyOfFen('r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9')).toBe(17);
    expect(plyOfFen('8/8/8 w - -')).toBe(0);
  });
});
