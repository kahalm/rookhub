import { Type } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { AnalysisState } from './analysis/analysis-engine.service';
import { MaiaSparringCardComponent } from './analysis/maia/maia-sparring-card.component';
import { MaiaEngineService } from './analysis/maia/maia-engine.service';
import { GAMES_DEBOUNCE_MS, PositionGamesComponent } from './analysis/position-lookup/position-games.component';
import { TablebasePanelComponent } from './analysis/tablebase-panel.component';
import { CalcAnnotateCardComponent } from './courses/calc/calc-annotate-card.component';
import { CalcGradeDialogComponent } from './courses/calc/calc-grade-dialog.component';
import { CalcLinesComponent } from './courses/calc/calc-lines.component';
import { CalcResultCardComponent } from './courses/calc/calc-result-card.component';
import { addMove, createTree } from './courses/calc/calc-tree.util';
import { LiveEnginePanelComponent } from './games/live-engine-panel.component';
import { LiveEngineSession } from './games/live-engine-session';
import { MISTAKE_LIVE_ENGINE, MistakeLiveEvalComponent } from './games/mistake-live-eval.component';
import { SimilarGamesComponent } from './games/similar-games.component';
import { PositionFilterDialogComponent } from './guess/position-filter-dialog.component';
import { BookBoardHintComponent } from './puzzles/book-board-hint.component';
import { buildStagedHints } from './puzzles/puzzle-hints.util';
import { MoveTreeService } from './repertoire/move-tree.service';
import { PositionTreeComponent } from './repertoire/position-tree.component';
import { RepertoireHolesComponent } from './repertoire/repertoire-holes.component';
import { RepertoireTreeComponent } from './repertoire/repertoire-tree.component';
import { SharedLineComponent } from './repertoire/shared-line.component';
import { SimilarPositionsComponent } from './repertoire/similar-positions.component';

/**
 * Angezeigte Züge folgen der Oberflächensprache (DESIGN 5.14), auch dort, wo sie bisher englisch standen. Je Stelle: die
 * Anzeige auf Deutsch („Sf3“); wo die Komponente den Zug weitergibt, zusätzlich, dass er dort englisch bleibt („Nf3“).
 * Bewusst auch auf Ungarisch: dort ist „B“ der Turm und „F“ der Läufer, ein doppelt umgewandelter Zug fiele auf.
 */
describe('Figurenbuchstaben der Oberflächensprache', () => {
  type Lang = 'en' | 'de' | 'hu';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  /** Nach 1.e4 e5 — Weiß am Zug. */
  const NACH_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

  /** `texts`: nur die Schlüssel, deren Parameter der Test sehen will. */
  function make<T>(type: Type<T>, lang: Lang, inputs: Record<string, unknown> = {}, texts: Record<string, unknown> = {},
    providers: unknown[] = []): { fixture: ComponentFixture<T>; c: T; el: HTMLElement; http: HttpTestingController } {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [type],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), ...providers as []],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation(lang, texts as never);
    t.use(lang);
    const fixture = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, http: TestBed.inject(HttpTestingController) };
  }
  const text = (el: Element, sel: string) => (el.querySelector(sel)?.textContent ?? `(kein ${sel})`).replace(/\s+/g, ' ').trim();
  const texts = (el: Element, sel: string) => [...el.querySelectorAll(sel)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());

  describe('Repertoire', () => {
    const tree = () => {
      const s = new MoveTreeService();
      s.buildTree('[Event "a"]\n\n1. Nf3 d5 2. Rg1 *\n\n[Event "b"]\n\n1. Nf3 Nf6 *\n');
      return s;
    };

    it('Baum: Zugpfad und Zugliste; gemeldet wird der englische Zug', () => {
      const s = tree();
      s.selectChild('Nf3');
      const { c, el } = make(RepertoireTreeComponent, 'de', { breadcrumbs: s.breadcrumbs, children: s.children });
      expect(texts(el, '.crumb').slice(1)).toEqual(['Sf3']);
      expect(texts(el, '.child-san').sort()).toEqual(['Sf6', 'd5']);
      const chosen: string[] = [];
      c.nodeSelected.subscribe((san: string) => chosen.push(san));
      const items = [...el.querySelectorAll<HTMLElement>('.child-item')];
      items.find(i => text(i, '.child-san') === 'Sf6')!.click();
      expect(chosen).toEqual(['Nf6']);
    });

    it('Baum auf Ungarisch: Turm „B“, Springer „H“, je einmal umgewandelt; Englisch bleibt, wie es war', () => {
      const s = tree();
      s.selectChild('Nf3');
      s.selectChild('d5');
      const inputs = { breadcrumbs: s.breadcrumbs, children: s.children };
      const hu = make(RepertoireTreeComponent, 'hu', inputs).el;
      expect(texts(hu, '.crumb').slice(1)).toEqual(['Hf3', 'd5']);
      expect(texts(hu, '.child-san')).toEqual(['Bg1']);
      const en = make(RepertoireTreeComponent, 'en', inputs).el;
      expect(texts(en, '.crumb').slice(1)).toEqual(['Nf3', 'd5']);
      expect(texts(en, '.child-san')).toEqual(['Rg1']);
    });

    it('„In welchen Repertoires?“: der Baum zeigt Sf3, spielt aber Nf3', () => {
      const { c, el } = make(PositionTreeComponent, 'de', {
        nodes: [{ san: 'Nf3', count: 1, isEnd: true, children: [] }], canPlay: true });
      expect(text(el, '.pt-move')).toBe('1.Sf3');
      const paths: string[][] = [];
      c.playPath.subscribe(p => paths.push(p));
      el.querySelector<HTMLButtonElement>('.pt-move')!.click();
      expect(paths).toEqual([['Nf3']]);
    });

    it('Ähnliche Stellungen: erkannter Zug, Schalter und Treffer; die Eingabe bleibt, wie sie getippt wurde', () => {
      const similar = { onlyWithMove: 'nur {{move}}', noneWithMove: 'nichts mit {{move}}', moveHitExact: 'hier {{move}}', moveHitSameTarget: 'ähnlich {{move}}' };
      const match = { repertoireId: 7, repertoireName: 'R', chapter: '', lineName: 'L', gameIndex: 0, ply: 3, fen: START, score: 80,
        positionScore: 70, mirrored: false, pawnScore: 1, materialScore: 1, pieceScore: 1, kingScore: 1 };
      const { fixture, el } = make(SimilarPositionsComponent, 'de', { moveText: 'Nd5', moveSan: 'Nd5', matches: [
        { ...match, moveSan: 'Nd5', moveFrom: 'c3', moveTo: 'd5', moveMatch: 'exact' },
        { ...match, moveSan: 'Nd5', moveFrom: 'f4', moveTo: 'd5', moveMatch: 'sameTarget' }] }, { positionInReps: { similar } });
      expect(text(el, '.sp-move-ok')).toBe('Sd5');
      expect(el.querySelector<HTMLInputElement>('.sp-move-input')!.value).toBe('Nd5');
      expect(el.textContent).toContain('nur Sd5');
      expect(texts(el, '.sp-movehit')).toEqual(['hier Sd5', 'ähnlich Sf4-d5']);
      fixture.componentRef.setInput('matches', []);
      fixture.componentRef.setInput('onlyWithMove', true);
      fixture.detectChanges();
      expect(el.textContent).toContain('nichts mit Sd5');
    });

    it('Lochfinder: fehlender Zug und Weg dorthin', () => {
      const { fixture, c, el } = make(RepertoireHolesComponent, 'de');
      c.result.set({ complete: true, positionsAnalyzed: 2, positionsPending: 0, rateLimited: false, retryAfterSeconds: null,
        tokenMissing: false, tokenInvalid: false, fetchFailed: false, lineFrequencies: null, holes: [{
          color: 'b', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', startFen: null,
          path: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bb5', uci: 'f1b5', share: 0.3, games: 300, positionGames: 1000,
          frequency: 0.15, opening: 'Ruy Lopez', eco: 'C60' }] } as never);
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      expect(text(el, '.hole .move')).toBe('3. Lb5');
      expect(text(el, '.hole-path')).toBe('1. e4 e5 2. Sf3 Sc6');
    });

    it('geteilte Linie: letzter Zug in der Linienauswahl; ein Zug im Titel bleibt stehen', () => {
      const { c } = make(SharedLineComponent, 'de');
      c.service.loadPgn('[Event "Najdorf 6.Bg5"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "B"]\n\n1. e4 Nf6 *\n');
      expect(c.lineLabel(0)).toBe('1. Najdorf 6.Bg5 — 2. Sf3');
      expect(c.lineLabel(1)).toBe('2. B — 1…Sf6');
    });
  });

  describe('Analyse', () => {
    it('Endspiel-Datenbank: Anzeige Db5+, gespielt wird Qb5+', fakeAsync(() => {
      const { fixture, c, el, http } = make(TablebasePanelComponent, 'de', { fen: '8/8/8/4k3/8/8/8/KQ6 w - - 0 1' });
      tick(200);
      http.expectOne(r => r.url === '/api/tablebase').flush({ status: 'ok', category: 'win', dtz: 17, dtm: 19, checkmate: false,
        stalemate: false, insufficientMaterial: false, moves: [{ uci: 'b1b5', san: 'Qb5+', category: 'win', dtz: 15, dtm: 17,
          zeroing: false, checkmate: false, stalemate: false }] });
      fixture.detectChanges();
      expect(text(el, '.move .san')).toBe('Db5+');
      const played: string[] = [];
      c.playSan.subscribe(s => played.push(s));
      el.querySelector<HTMLButtonElement>('.move')!.click();
      expect(played).toEqual(['Qb5+']);
    }));

    it('Maia-Sparring: Warnung vor dem schwachen Zug', () => {
      const maia = { status: () => 'idle', progress: () => 0, error: () => null, canStore: () => true };
      const { el } = make(MaiaSparringCardComponent, 'de', { active: true,
        warning: { san: '12...Nf6', before: {}, beforeText: '+0.2', node: {}, afterText: '+1.8' } },
        { analysis: { maia: { badMove: '{{move}}: {{before}} → {{after}}' } } }, [{ provide: MaiaEngineService, useValue: maia }]);
      expect(text(el, '.maia-warning-text')).toBe('12...Sf6: +0.2 → +1.8');
    });

    it('„In welchen Partien?“: der nächste Zug in der Meta-Zeile', fakeAsync(() => {
      localStorage.removeItem('rookhub_position_games_source');
      const { fixture, el, http } = make(PositionGamesComponent, 'de', { fen: NACH_E5 });
      tick(GAMES_DEBOUNCE_MS);
      http.expectOne(r => r.url.includes('position-search')).flush({ total: 1, totalCapped: false, hasMore: false, games: [{
        id: 5, white: 'A', black: 'B', whiteElo: null, blackElo: null, result: '1-0', year: 1990, event: 'Turnier', ply: 2,
        nextSan: 'Nf3', path: null }] });
      fixture.detectChanges();
      expect(text(el, '.pg-meta')).toBe('1–0 · 1990 · Turnier · 2. Sf3');
    }));

    it('„In welchen Partien?“: „Rd1“ im Turniernamen ist eine Runde und bleibt stehen', fakeAsync(() => {
      localStorage.removeItem('rookhub_position_games_source');
      const { fixture, el, http } = make(PositionGamesComponent, 'hu', { fen: NACH_E5 });
      tick(GAMES_DEBOUNCE_MS);
      const game = { id: 5, white: 'A', black: 'B', whiteElo: null, blackElo: null, result: '1-0', year: 1990, event: 'Open Rd1', ply: 2, path: null };
      http.expectOne(r => r.url.includes('position-search')).flush({ total: 3, totalCapped: false, hasMore: false, games: [
        { ...game, nextSan: 'Bb5' }, { ...game, id: 6, nextSan: null },
        { ...game, id: 7, result: null, year: null, event: null, nextSan: 'Rg1' }] });
      fixture.detectChanges();
      expect(texts(el, '.pg-meta')).toEqual(['1–0 · 1990 · Open Rd1 · 2. Fb5', '1–0 · 1990 · Open Rd1', '2. Bg1']);
    }));
  });

  describe('Kalkulations-Modus', () => {
    it('Linien: Anzeige Sf3', () => {
      const tree = createTree(NACH_E5);
      addMove(tree, tree.rootId, { san: 'Nf3', uci: 'g1f3', fen: 'x' });
      const { el } = make(CalcLinesComponent, 'de', { tree, startFen: NACH_E5 });
      expect(text(el, '.cl-move')).toBe('2.Sf3');
    });

    it('Anmerkungskarte: einzelner Zug und Zug mit Nummer (Analysebrett ohne Engine)', () => {
      expect(text(make(CalcAnnotateCardComponent, 'de', { san: 'Nxe5' }).el, '.calc-annotate-target')).toBe('Sxe5');
      expect(text(make(CalcAnnotateCardComponent, 'hu', { san: '12...Rd8' }).el, '.calc-annotate-target')).toBe('12...Bd8');
    });

    it('Ergebniskarte: Festlegung; ohne Festlegung weiter der Hinweis', () => {
      expect(text(make(CalcResultCardComponent, 'de', { chosenSan: 'Nd5' }).el, '.calc-review-chip')).toContain('Sd5');
      expect(text(make(CalcResultCardComponent, 'de', { chosenSan: null }).el, '.calc-review-chip')).toContain('calc.review.noChoice');
    });

    it('Ergebnis-Dialog: Festlegung im Satz', () => {
      const { el } = make(CalcGradeDialogComponent, 'de', {}, { calc: { review: { dialog: { choice: 'Gewählt: {{move}}' } } } },
        [{ provide: MAT_DIALOG_DATA, useValue: { grade: null, chosenSan: 'Nd5' } }, { provide: MatDialogRef, useValue: { close: () => {} } }]);
      expect(text(el, '.cg-choice')).toContain('Gewählt: Sd5');
    });
  });

  describe('Partien und Punktepartie', () => {
    it('Live-Engine: die eigene Nebenvariante als ganze Zugfolge', () => {
      const session = {
        fallback: () => false, engineName: () => null, depth: () => 0, isLc0: () => false, nodes: () => 0,
        variation: () => [{ san: 'Nf3' }], canRedo: () => false, variationSan: () => '2. Nf3 Nc6 3. Bb5', activeLine: () => null,
        lines: () => [], fen: (g: string) => g, lineSlots: () => 1,
      } as unknown as LiveEngineSession;
      const { el } = make(LiveEnginePanelComponent, 'de', { session, gameFen: 'start' });
      expect(text(el, '.variation-san')).toBe('2. Sf3 Sc6 3. Lb5');
    });

    it('Fehlertrainer, Live-Bewertung: die Antwort', () => {
      const state = new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 });
      const engine = { analysis$: state, engineFatalError$: new BehaviorSubject(null), analyze: () => Promise.resolve(),
        setMultiPv: () => {}, setDepth: () => {}, stop: () => {}, destroy: () => {} };
      const { fixture, el } = make(MistakeLiveEvalComponent, 'de', { fen: NACH_E5 }, { games: { mistakes: { liveEvalReply: 'Antwort {{move}}' } } },
        [{ provide: MISTAKE_LIVE_ENGINE, useValue: () => engine }]);
      state.next({ fen: NACH_E5, depth: 9, running: true, nodes: 1, nps: 1, lines: [
        { multipv: 1, depth: 9, scoreType: 'cp', score: 20, evalText: '+0.20', pvUci: ['g1f3'] }] });
      fixture.detectChanges();
      expect(text(el, '.reply')).toBe('· Antwort 2. Sf3');
    });

    it('Ähnliche Meisterpartien: gemeinsame Züge und Abzweigung', () => {
      const { fixture, el, http } = make(SimilarGamesComponent, 'de', { url: '/api/games/4/similar' }, { games: { similar: {
        sharedLine: 'Gemeinsam: {{line}}', branch: 'nach {{last}}: {{master}} statt {{game}}', sameEnd: 'bis {{last}}' } } });
      const details = el.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      const item = { game: { id: 7, white: 'A', black: 'B', plyCount: 70 }, sharedPlies: 3, lastSharedMove: '2.Nf3' };
      http.expectOne('/api/games/4/similar').flush({ opening: null, sharedPlies: 3, sharedLine: '1.e4 e5 2.Nf3',
        items: [{ ...item, masterMove: '2...Nc6', gameMove: '2...Bd6' }, { ...item, masterMove: null, gameMove: null }] });
      fixture.detectChanges();
      expect(text(el, '.shared')).toBe('Gemeinsam: 1.e4 e5 2.Sf3');
      expect(texts(el, '.branch')).toEqual(['nach 2.Sf3: 2...Sc6 statt 2...Ld6', 'bis 2.Sf3']);
    });

    it('Stellungsfilter: Zugliste und Weg; gefragt wird mit dem englischen Zug', () => {
      const { fixture, c, el, http } = make(PositionFilterDialogComponent, 'de', {}, {}, [{ provide: MatDialogRef, useValue: { close: () => {} } }]);
      const flush = (line: string, san: string) => {
        const req = http.expectOne(r => r.url === '/api/guess-tree');
        expect(req.request.params.get('line') ?? '').toBe(line);
        req.flush({ line, onlyPlayable: true, total: 1, moves: [{ san, games: 1 }] });
        http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
        fixture.changeDetectorRef.markForCheck();
        fixture.detectChanges();
      };
      flush('', 'Nf3');
      expect(text(el, '.mlist .san')).toBe('Sf3');
      el.querySelector<HTMLButtonElement>('.mlist .mv')!.click();
      flush('Nf3', 'Nf6');
      expect(c.lineText).toBe('Nf3');
      expect(texts(el, '.line')).toContain('Sf3');
      expect(text(el, '.mlist .san')).toBe('Sf6');
    });
  });

  describe('Puzzles', () => {
    it('dritter Tipp nennt den Zug in der Sprache', () => {
      const t = (k: string, p?: object) => (p ? `${k} ${JSON.stringify(p)}` : k);
      const hint = { type: 'quiet' as const, pieceType: 'r', san: 'Rd1' };
      expect(buildStagedHints(hint as never, t, 'de')[2]).toBe('puzzles.hints.t3Move {"move":"Td1"}');
      expect(buildStagedHints(hint as never, t, 'hu')[2]).toBe('puzzles.hints.t3Move {"move":"Bd1"}');
      expect(buildStagedHints(hint as never, t, 'en')[2]).toBe('puzzles.hints.t3Move {"move":"Rd1"}');
    });

    it('Blind-Modus: Vorspielzüge in der Sprache, Gegnerzüge bleiben fett', () => {
      const { el } = make(BookBoardHintComponent, 'de', { moveHtml: '12. Nf3 <strong>Bxc3+</strong> 13. Rd1' });
      expect(el.textContent).toContain('12. Sf3 Lxc3+ 13. Td1');
      expect(text(el, 'strong')).toBe('Lxc3+');
    });
  });
});
