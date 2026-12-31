import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BreakpointObserver } from '@angular/cdk/layout';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { PreferencesService } from '../../../core/preferences.service';
import { GamesService } from '../games.service';
import type { GameEvals } from '../game-review.util';
import { ClubGameSummaryComponent } from './club-game-summary.component';
import { ClubGameSummaryService } from './club-game-summary.service';
import { SummaryGameBoardComponent } from './summary-game-board.component';
import { SummaryInlineBoardComponent } from './summary-inline-board.component';
import { SummaryEvalFrameComponent } from './summary-eval-frame.component';
import { boardEvalOf, evalAt, positionKey, summaryEvalIndex } from './summary-evals.util';
import { gamePositions, positionsOf } from './summary-markdown.util';

/** Wunsch 2026-11-30: an JEDEM Brett der Zusammenfassung die Bewertung der tiefen Analyse — Leiste rechts, Zahl darunter. */
const PGN = '1. e4 e5 2. Nf3 Nc6 *';
const positions = positionsOf(PGN);
/** Vier Halbzüge: Zeilen 0–3 (Stellung VOR dem Halbzug), `final` = nach 2...Nc6. */
function evals(over: Partial<GameEvals> = {}): GameEvals {
  return {
    status: 'done', analyzed: 4, total: 4, targetDepth: 20,
    plies: [
      { ply: 0, cp: 30, depth: 20, playedUci: 'e2e4' },
      { ply: 1, cp: 25, depth: 20, playedUci: 'e7e5' },
      // Halbzug 2 nicht gerechnet → keine Bewertung für die Stellung nach 1...e5
      { ply: 3, mate: -3, depth: 20, playedUci: 'b8c6' },
    ],
    final: { cp: -125 },
    ...over,
  };
}

describe('summaryEvalIndex — Halbzug/FEN → Bewertung', () => {
  it('Zeile k = Stellung nach k Halbzügen, Endstellung aus final; Lücken bleiben Lücken', () => {
    const idx = summaryEvalIndex(positions.fens, evals());
    expect(evalAt(idx, positions.fens[0])!.text).toBe('+0.30');
    expect(evalAt(idx, positions.fens[1])!.text).toBe('+0.25');
    expect(evalAt(idx, positions.fens[2])).toBeNull();
    expect(evalAt(idx, positions.fens[3])).toEqual({ text: '#-3', whiteHeight: 0 });
    expect(evalAt(idx, positions.fens[4])!.text).toBe('-1.25');
  });

  it('FEN-Vergleich ohne Zugzähler und e.p.-Feld; eine fremde Stellung (Nebenlinie) hat keine', () => {
    const idx = summaryEvalIndex(positions.fens, evals());
    const [board, side, castling] = positions.fens[1].split(' ');
    expect(evalAt(idx, `${board} ${side} ${castling} e3 7 42`)!.text).toBe('+0.25');
    expect(positionKey('8/8/8/8/8/8/8/K6k w - - 3 50')).toBe('8/8/8/8/8/8/8/K6k w -');
    expect(evalAt(idx, 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1')).toBeNull();
    expect(evalAt(idx, null)).toBeNull();
  });

  it('keine Analyse oder eine andere Fassung der Partie (andere Halbzugzahl) → nichts', () => {
    expect(summaryEvalIndex(positions.fens, null).size).toBe(0);
    expect(summaryEvalIndex(positions.fens, evals({ total: 6 })).size).toBe(0);
  });

  it('Matt auf dem Brett zeigt das Ergebnis statt einer Zahl', () => {
    const mate = positionsOf('1. f3 e5 2. g4 Qh4# 0-1');
    const idx = summaryEvalIndex(mate.fens, { status: 'done', analyzed: 4, total: 4, targetDepth: 20, plies: [], final: { mate: 1 } });
    expect(evalAt(idx, mate.fens[4])).toEqual({ text: '0-1', whiteHeight: 0 });
  });

  it('Anzeige: Zentibauern über die Sigmoide der Analysebrett-Leiste, Matt ganz', () => {
    expect(boardEvalOf({ cp: 0 })!.whiteHeight).toBe(50);
    expect(boardEvalOf({ cp: 300 })!.whiteHeight).toBeGreaterThan(70);
    expect(boardEvalOf({ cp: -5000 })!.whiteHeight).toBe(2);
    expect(boardEvalOf({ mate: 2 })).toEqual({ text: '#2', whiteHeight: 100 });
    expect(boardEvalOf({})).toBeNull();
    expect(boardEvalOf(null)).toBeNull();
  });
});

describe('SummaryEvalFrameComponent', () => {
  function render(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({ imports: [SummaryEvalFrameComponent] });
    const f = TestBed.createComponent(SummaryEvalFrameComponent);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('mit Wert: Leiste mit weißem Anteil und Zahl darunter', () => {
    const el = render({ value: { text: '+1.25', whiteHeight: 70 } });
    expect(el.querySelector<HTMLElement>('.ef-white')!.style.height).toBe('70%');
    expect(el.querySelector('.ef-num')!.textContent!.trim()).toBe('+1.25');
  });

  it('ohne Wert: weder Leiste noch Zahl — mit reserve nur unsichtbarer Platzhalter', () => {
    let el = render({ value: null });
    expect(el.querySelector('.ef-bar')).toBeNull();
    expect(el.querySelector('.ef-num')).toBeNull();
    TestBed.resetTestingModule();
    el = render({ value: null, reserve: true });
    expect(el.querySelector('.ef-bar.ef-empty')).not.toBeNull();
    expect(el.querySelector('.ef-white')).toBeNull();
    expect(getComputedStyle(el.querySelector('.ef-bar')!).visibility).toBe('hidden');
  });
});

describe('Bewertung an den Brettern der Zusammenfassung', () => {
  const prefs = { boardTheme: 'brown', pieceSet: 'cburnett' };
  const num = (el: Element) => el.querySelector('.ef-num')?.textContent?.trim() ?? null;

  it('Seitenbrett: die Zahl folgt dem Blättern, eine Variante ohne Partiestellung zeigt keine', () => {
    TestBed.configureTestingModule({
      imports: [SummaryGameBoardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { currentUser: null, isLoggedIn: false } }, { provide: PreferencesService, useValue: prefs }],
    });
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));   // Rückfrage vor Anfang/Ende (1.243.4)
    const f = TestBed.createComponent(SummaryGameBoardComponent);
    f.componentRef.setInput('pgn', PGN);
    f.componentRef.setInput('evals', summaryEvalIndex(positions.fens, evals()));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(num(el)).toBe('+0.30');
    el.querySelector<HTMLButtonElement>('.nav-forward')!.click(); f.detectChanges();
    expect(num(el)).toBe('+0.25');
    el.querySelector<HTMLButtonElement>('.nav-end')!.click(); f.detectChanges();
    expect(num(el)).toBe('-1.25');
    // Variante 1.d4 statt 1.e4: kommt in der Partie nicht vor → keine Zahl, der Platz der Leiste bleibt
    const line = gamePositions(positionsOf('1. d4 *')).at(-1)!.path;
    f.componentInstance.showLine(line, 1); f.detectChanges();
    expect(num(el)).toBe('');
    expect(el.querySelector('.ef-white')).toBeNull();
    expect(el.querySelector('.ef-bar.ef-empty')).not.toBeNull();
  });

  it('kleines Brett im Text: schmale Leiste ohne Vollbild-Versatz, ◀ ▶ aktualisieren', () => {
    TestBed.configureTestingModule({
      imports: [SummaryInlineBoardComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: PreferencesService, useValue: prefs }],
    });
    const f = TestBed.createComponent(SummaryInlineBoardComponent);
    const game = gamePositions(positions).at(-1)!.path;
    f.componentRef.setInput('rootFen', positions.fens[0]);
    f.componentRef.setInput('jump', { line: game, at: 1 });
    f.componentRef.setInput('game', game);
    f.componentRef.setInput('evals', summaryEvalIndex(positions.fens, evals()));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('app-summary-eval-frame.compact')).not.toBeNull();
    expect(el.querySelector('.ef-bar.ef-fs')).toBeNull();
    expect(num(el)).toBe('+0.25');
    el.querySelector<HTMLButtonElement>('.ib-forward')!.click(); f.detectChanges();
    expect(num(el)).toBe('');   // Halbzug 2 nicht gerechnet
    el.querySelector<HTMLButtonElement>('.ib-forward')!.click(); f.detectChanges();
    expect(num(el)).toBe('#-3');
  });

  function page(md: string, narrow: boolean, evalsUrl: string[] = []) {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '285' }), data: {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: PGN, ownerSide: 'white' }) } },
        { provide: ClubGameSummaryService, useValue: {
          evals: (src: { kind: string }) => { evalsUrl.push(src.kind); return of(evals()); },
          get: () => of({ markdown: md }), suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: prefs },
        { provide: BreakpointObserver, useValue: { isMatched: () => narrow, observe: () => of({ matches: narrow, breakpoints: {} }) } },
      ],
    });
    const f = TestBed.createComponent(ClubGameSummaryComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('Diagramme: Partiestellung (ply oder gleiche FEN) mit Bewertung, Stellung einer Nebenlinie ohne', () => {
    const fenAfterE4 = positions.fens[1].split(' ').slice(0, 4).join(' ') + ' 0 1';
    const md = ['# A – B', '', 'Text.', '', '```diagram', 'ply: 4', '```', '', '```diagram', `fen: ${fenAfterE4}`, '```', '',
      '```diagram', 'fen: rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', '```'].join('\n');
    const kinds: string[] = [];
    const el = page(md, false, kinds);
    expect(kinds).toEqual(['club']);
    const diagrams = Array.from(el.querySelectorAll('figure.diagram'));
    expect(diagrams.length).toBe(3);
    expect(diagrams.map(num)).toEqual(['-1.25', '+0.25', null]);
    expect(diagrams[2].querySelector('.ef-bar')).toBeNull();
    // Seitenbrett daneben steht am Anfang: Stellung vor 1.e4
    expect(num(el.querySelector('app-summary-game-board')!)).toBe('+0.30');
  });

  it('schmal: auch die Bretter im Fließtext tragen die Bewertung ihrer Stellung', () => {
    const md = ['# A – B', '', 'Nach 1.e4 kam 1...e5.', '', 'Dann 2.Nf3 Nc6.'].join('\n');
    const el = page(md, true);
    const boards = Array.from(el.querySelectorAll('app-summary-inline-board'));
    expect(boards.length).toBe(2);
    expect(boards.map(num)).toEqual(['', '-1.25']);   // nach 1...e5 nicht gerechnet, nach 2...Nc6 final
  });
});
