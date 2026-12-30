import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BreakpointObserver } from '@angular/cdk/layout';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ClubGameSummaryComponent } from './club-game-summary.component';
import { ClubGameSummaryService } from './club-game-summary.service';
import { GamesService } from '../games.service';
import { GameEvals } from '../game-review.util';
import { AuthService } from '../../../core/auth.service';
import { PreferencesService } from '../../../core/preferences.service';
import { SummaryInlineBoardComponent } from './summary-inline-board.component';
import { inlineBoardLayout, inlineBoardPlan } from './summary-inline-board.util';
import { MD_3121, PGN_3121 } from './summary-inline-board.fixture';
import { gamePositions, linkSummaryMoves, parseSummary, positionsOf } from './summary-markdown.util';
import { mergeGameSection } from './summary-game-text.util';

/**
 * Wunsch 2026-11-28: „wenn die summary so schmal ist dass das brett nicht da ist … im fließtext immer wieder ein diagramm
 * einblenden das die stellung zeigt die du gerade beschreibst … mit <> tasten zum durchklicken“.
 */
const PGN = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6';
const MD = [
  '# A – B', '',
  'Nach 1.e4 e5 kam 2.Nf3 und 2...Nc6.', '',
  'Mit 3.Bb5 a6? und 4.Ba4 ging es weiter.', '',
  'Hier stand schon 4.Ba4 auf dem Brett.', '',
  '```diagram', 'ply: 7', '```', '',
  'Statt dessen wäre 3...Nf6 die Berliner Verteidigung gewesen.', '',
  'Zum Schluss 4...Nf6.',
].join('\n');

describe('inlineBoardPlan', () => {
  const positions = positionsOf(PGN);
  const game = gamePositions(positions).at(-1)!.path;
  const blocks = linkSummaryMoves(parseSummary(MD), positions);

  it('je Absatz mit Partiezug ein Brett mit dem letzten Partiezug davor; nicht vor einem Diagramm, nicht nur für Varianten', () => {
    const plan = inlineBoardPlan(blocks, game);
    // 0 Titel, 1 Absatz, 2 Absatz, 3 Absatz vor Diagramm, 4 Diagramm, 5 nur Variante, 6 Absatz
    expect([...plan.keys()]).toEqual([1, 2, 6]);
    expect(plan.get(1)!.at).toBe(4);   // 2...Nc6, letzter Partiezug
    // 3...a6? hat ein Zugzeichen, aber „und 4.Ba4 ging es weiter“ ist ein Satz — das Brett dahinter zeigt, wo der Text steht
    expect(plan.get(2)!.at).toBe(7);
    expect(plan.get(6)!.at).toBe(8);
    expect(plan.get(1)!.line.length).toBe(8);   // ◀ ▶ blättern durch die ganze Partie
  });

  it('kein zweites Brett mit derselben Stellung direkt dahinter, keins hinter einem Diagramm derselben Stellung', () => {
    const md = ['Erst 2.Nf3.', '', 'Wieder 2.Nf3.', '', '```diagram', 'ply: 5', '```', '', 'Dann 3.Bb5.'].join('\n');
    const plan = inlineBoardPlan(linkSummaryMoves(parseSummary(md), positions), game);
    expect([...plan.entries()].map(([i, j]) => [i, j.at])).toEqual([[0, 3]]);
  });

  it('verschmolzener Abschnitt „Die Partie“: Absätze mit Partiezügen, Varianten in Klammern zählen nicht', () => {
    const md = ['## Die Partie', '', 'Spanisch: 1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 (3...Sf6!) 4.La4 Sf6 und Schluss.'].join('\n');
    const merged = mergeGameSection(parseSummary(md), positions);
    expect(merged.merged).toBeTrue();
    const plan = inlineBoardPlan(merged.blocks, game);
    expect([...plan.entries()].map(([i, j]) => [i, j.at])).toEqual([[1, 8]]);
  });
});

describe('inlineBoardLayout — Brett dort, wo der Text die Stellung bespricht (Fehler 2026-12-11, Partie 3121)', () => {
  const positions = positionsOf(PGN_3121);
  const game = gamePositions(positions).at(-1)!.path;
  const merged = mergeGameSection(parseSummary(MD_3121), positions);
  const layout = inlineBoardLayout(merged.blocks, game);
  const text = (b: unknown) => (b as { segments: { parts: { text: string; glyph?: string }[] }[] }).segments
    .flatMap(s => s.parts.map(p => p.text + (p.glyph ?? ''))).join('');
  const boards = [...layout.plan.entries()].map(([i, j]) => ({ at: j.at, before: text(layout.blocks[i]), after: layout.blocks[i + 1] ? text(layout.blocks[i + 1]) : '' }));

  it('der Text vor jedem Brett endet beim gezeigten Zug, nicht Züge später', () => {
    expect(merged.merged).toBeTrue();
    // vorher: Bretter 9/19/28/33 jeweils hinter dem ganzen Absatz (Text schon bei 7…De7, 12…bxc6, 16…Ld7, 21.Sxc5)
    expect(boards.map(b => b.at)).toEqual([9, 19, 28, 33, 67]);
    // Brett 1 (5.b3): hinter der Besprechung von 5.b3?!, vor 5...c5
    expect(boards[0].before).toMatch(/5\.b3\?! Mit diesem Zug .*\(2016\)\.$/);
    expect(boards[0].after).toMatch(/^5\.\.\.c5 Schwarz nimmt/);
    // Brett 2 (10.Lb2): vor 10...0-0
    expect(boards[1].before).toMatch(/auf c5\.$/);
    expect(boards[1].after).toMatch(/^10\.\.\.0-0 11\.0-0-0/);
    // Brett 3 (14...Tb8): hinter der Klammer mit der richtigen Fortsetzung, vor 15.d3
    expect(boards[2].before).toMatch(/bevor er zum Ziel wird\.\)$/);
    expect(boards[2].after).toMatch(/^15\.d3/);
    // Brett 4 (17.g4): hinter der Klammer, vor 17...Ld6??
    expect(boards[3].before).toMatch(/nur noch \+1,8\.\)$/);
    expect(boards[3].after).toMatch(/^17\.\.\.Ld6\?\?/);
    // letzter Absatz ohne Zugzeichen: Brett am Ende mit dem letzten Partiezug
    expect(boards[4].before).toMatch(/Turm und einen Bauern mehr\.$/);
  });

  it('kein gezeigter Partiezug liegt hinter dem Brett im Text davor', () => {
    for (const [i, j] of layout.plan) {
      const b = layout.blocks[i] as { segments: { parts: { move?: { ply?: number } }[] }[] };
      const plies = b.segments.flatMap(s => s.parts.flatMap(p => p.move?.ply !== undefined ? [p.move.ply] : []));
      expect(Math.max(...plies)).toBe(j.at);
    }
  });

  it('beide Hälften eines geteilten Absatzes steuern dasselbe Brett', () => {
    const [first] = layout.plan.keys();
    expect(layout.owner.get(first)).toBe(first);
    expect(layout.owner.get(first + 1)).toBe(first);
  });

  it('Satzgrenze im gewöhnlichen Absatz; Klammerinhalt teilt nie', () => {
    const pos = positionsOf('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6');
    const g = gamePositions(pos).at(-1)!.path;
    const md = 'Nach 1.e4 e5 2.Nf3? (Hier ginge auch der Läufer nach c4. Das ist ruhiger.) Das war ungenau. Dann 2...Nc6 3.Bb5 a6.';
    const l = inlineBoardLayout(linkSummaryMoves(parseSummary(md), pos), g);
    expect([...l.plan.entries()].map(([i, j]) => [i, j.at])).toEqual([[0, 3]]);
    const t = (b: unknown) => (b as { parts: { text: string }[] }).parts.map(p => p.text).join('');
    expect(t(l.blocks[0])).toBe('Nach 1.e4 e5 2.Nf3? (Hier ginge auch der Läufer nach c4. Das ist ruhiger.) Das war ungenau.');
    expect(t(l.blocks[1])).toBe('Dann 2...Nc6 3.Bb5 a6.');
  });
});

describe('ClubGameSummaryComponent — Bretter im Fließtext (schmal)', () => {
  // Bewertung je Stellung, damit die Leiste neben jedem Brett steht.
  const evals = of({ total: 8, plies: Array.from({ length: 8 }, (_, ply) => ({ ply, cp: 20 })), final: { cp: 30 } } as unknown as GameEvals);

  function render(narrow: boolean) {
    TestBed.configureTestingModule({
      imports: [ClubGameSummaryComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '285' }), data: {} } } },
        { provide: GamesService, useValue: { clubGame: () => of({ pgn: PGN, ownerSide: 'white' }) } },
        { provide: ClubGameSummaryService, useValue: { evals: () => evals, get: () => of({ markdown: MD }), suggestions: () => of([]), exercises: () => of([]) } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: of(null) } },
        { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } },
        { provide: BreakpointObserver, useValue: { isMatched: () => narrow, observe: () => of({ matches: narrow, breakpoints: {} }) } },
      ],
    });
    const fixture = TestBed.createComponent(ClubGameSummaryComponent);
    fixture.detectChanges();
    return fixture;
  }
  const label = (el: Element) => el.querySelector('.ib-move')!.textContent!.trim();

  it('breit: keine Bretter im Text', () => {
    const el = render(false).nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-summary-inline-board').length).toBe(0);
    expect(el.querySelector('app-summary-game-board')).not.toBeNull();
  });

  it('schmal: ein Brett hinter jedem Absatz mit Partiezug, direkt hinter dem Absatz, mit dem gewählten Zug', () => {
    const el = render(true).nativeElement as HTMLElement;
    const boards = Array.from(el.querySelectorAll('app-summary-inline-board'));
    expect(boards.length).toBe(3);
    expect(boards.map(label)).toEqual(['2…Nc6', '4.Ba4', '4…Nf6']);
    expect(boards[0].previousElementSibling!.textContent).toContain('Nach 1.e4 e5');
    // vor dem Diagramm-Block kein eigenes Brett
    expect(el.querySelector('figure.diagram')!.previousElementSibling!.tagName).toBe('P');
  });

  it('◀ ▶ blättern durch die Partie, am Ende/Anfang gesperrt', () => {
    const fixture = render(true);
    const board = (fixture.nativeElement as HTMLElement).querySelectorAll('app-summary-inline-board')[0];
    (board.querySelector('.ib-forward') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(label(board)).toBe('3.Bb5');
    for (let i = 0; i < 5; i++) { (board.querySelector('.ib-back') as HTMLButtonElement).click(); fixture.detectChanges(); }
    expect(label(board)).toBe('gameAnalysis.startPosition');
    expect((board.querySelector('.ib-back') as HTMLButtonElement).disabled).toBeTrue();
    const last = (fixture.nativeElement as HTMLElement).querySelectorAll('app-summary-inline-board')[2];
    expect((last.querySelector('.ib-forward') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('Klick auf einen Zug im Absatz stellt dessen Brett um und öffnet kein Blatt; der Knopf daneben öffnet das große Brett', () => {
    const fixture = render(true);
    const el = fixture.nativeElement as HTMLElement;
    const calls: unknown[] = [];
    spyOn(fixture.componentInstance, 'showOnBoard').and.callFake(j => { calls.push(j); });
    (el.querySelector('p button.mv') as HTMLButtonElement).click();   // 1.e4
    fixture.detectChanges();
    const board = el.querySelectorAll('app-summary-inline-board')[0];
    expect(label(board)).toBe('1.e4');
    expect(calls).toEqual([]);
    (board.querySelector('.ib-open') as HTMLButtonElement).click();
    expect(calls).toEqual([{ ply: 1 }]);
  });

  it('„Brett drehen“ dreht nur dieses Brett samt Bewertungsleiste, bleibt beim Blättern und geht ins große Brett mit', () => {
    const fixture = render(true);
    const el = fixture.nativeElement as HTMLElement;
    const calls: unknown[] = [];
    spyOn(fixture.componentInstance, 'showOnBoard').and.callFake(j => { calls.push(j); });
    const [board, other] = Array.from(el.querySelectorAll('app-summary-inline-board'));
    const black = (b: Element) => [b.querySelector('.cg-wrap')!.classList.contains('orientation-black'),
      b.querySelector('.ef-bar')!.classList.contains('ef-flipped')];
    expect(board.querySelectorAll('[data-testid="board-flip"]').length).toBe(1);
    expect(black(board)).toEqual([false, false]);
    (board.querySelector('.ib-flip') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(black(board)).toEqual([true, true]);
    expect(black(other)).toEqual([false, false]);
    (board.querySelector('.ib-back') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(black(board)).toEqual([true, true]);
    (board.querySelector('.ib-open') as HTMLButtonElement).click();
    expect(calls).toEqual([{ ply: 3, flipped: true }]);
  });

  it('Leiste unter dem Brett passt in 280 px, der Zug bleibt lesbar', async () => {
    const fixture = render(true);
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      const nav = el.querySelector('.ib-nav') as HTMLElement;
      expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth);
      expect(nav.clientWidth).toBeLessThanOrEqual(280);
      const move = nav.querySelector('.ib-move') as HTMLElement;
      expect(move.scrollWidth).toBeLessThanOrEqual(move.clientWidth);
      expect((nav.querySelector('.ib-flip') as HTMLElement).offsetWidth).toBe(36);
      expect((nav.querySelector('.ib-back') as HTMLElement).offsetWidth).toBe(40);   // Material-Größe, Trefferfläche 48 px
    } finally { el.remove(); }
  });

  it('Variante: der Zug bleibt neben vier Knöpfen ganz lesbar, die Leiste gleich hoch', () => {
    const fen = (turn: string, n: number) => `4k3/8/8/8/8/8/8/4K3 ${turn} - - 0 ${n}`;
    for (const [n, san] of [[10, 'Ndxe5'], [37, 'Qxg1#'], [41, 'exd8=Q+']] as const) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [SummaryInlineBoardComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ lang: 'de' }),
          { provide: PreferencesService, useValue: { boardTheme: 'brown', pieceSet: 'cburnett' } }],
      });
      TestBed.inject(TranslateService).setTranslation('de', { games: { summary: { variation: 'Variante' } }, gameAnalysis: { startPosition: 'Ausgangsstellung' } });
      const fixture = TestBed.createComponent(SummaryInlineBoardComponent);
      fixture.componentRef.setInput('rootFen', fen('b', n));
      fixture.componentRef.setInput('jump', { line: [{ san, uci: 'e8e7', from: 'e8', to: 'e7', fen: fen('w', n + 1) }], at: 1 });
      const el = fixture.nativeElement as HTMLElement;
      el.style.width = '280px';
      document.body.appendChild(el);
      try {
        fixture.detectChanges();
        const nav = el.querySelector<HTMLElement>('.ib-nav')!, move = el.querySelector<HTMLElement>('.ib-move')!;
        expect(move.textContent).toContain('Variante');
        expect(move.scrollWidth).withContext(move.textContent!).toBeLessThanOrEqual(move.clientWidth);
        const height = nav.offsetHeight;
        el.querySelector<HTMLButtonElement>('.ib-back')!.click();
        fixture.detectChanges();
        expect(move.textContent).toContain('Ausgangsstellung');
        expect(move.scrollWidth).withContext('Ausgangsstellung').toBeLessThanOrEqual(move.clientWidth);
        expect(nav.offsetHeight).toBe(height);
      } finally { el.remove(); }
    }
  });

  it('Variantenzug ohne eigenes Brett im Absatz öffnet wie bisher das Blatt', () => {
    const fixture = render(true);
    const el = fixture.nativeElement as HTMLElement;
    const calls: { line?: { san: string }[] }[] = [];
    spyOn(fixture.componentInstance, 'showOnBoard').and.callFake(j => { calls.push(j as never); });
    const p = Array.from(el.querySelectorAll('p')).find(x => x.textContent!.includes('Berliner'))!;
    (p.querySelector('button.mv') as HTMLButtonElement).click();
    expect(calls.length).toBe(1);
    expect(calls[0].line!.at(-1)!.san).toBe('Nf6');
  });
});
