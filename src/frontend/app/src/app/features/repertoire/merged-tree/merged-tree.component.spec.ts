import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { Subject, map, of, throwError } from 'rxjs';
import { MergedTreeMark, MergedTreeMove, MergedTreeRepertoire, MergedTreeResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { PositionEvaluationService } from '../../../core/position-evaluation.service';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { PrepApiService } from '../../prep/prep-api.service';
import { unsavedChangesGuard } from '../../../core/unsaved-changes.guard';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { ViewStateService } from '../../../core/view-state.service';
import { ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { PENDING_POLL_MAX, PENDING_POLL_MS, PositionRepertoiresComponent } from '../position-repertoires.component';
import { PositionCommentsComponent } from './position-comments.component';
import { RepertoireExplorerService } from '../repertoire-explorer.service';
import { setSanNotation } from '../../../shared/chess/san-notation';
import { MergedTreeComponent } from './merged-tree.component';
import { PositionNotesService } from './position-notes.service';
import { TreeBottomBarComponent } from './tree-bottom-bar.component';
import { BOARD_ENGINE_SESSION } from '../../games/board-engine.service';
import { LiveEngineSession } from '../../games/live-engine-session';
import { ExternalEngineService } from '../../analysis/external-engine.service';
import { TREE_BAR_HEIGHT, TREE_FRAME, TREE_NARROW, TreeFrameBarDirective } from './tree-frame';
import { applyTranslations, loadTranslations } from '../../../testing/real-translations';

let resyncs = 0, turns = 0, fullscreens = 0;
/** Handybreite; steht für die bisherigen Tests auf breit, egal wie groß das Karma-Fenster ist. */
const narrow = signal(false);
const UNDO = { pgn: '1. e4 e5 *', updatedAt: '2026-12-23T10:00:00Z' };

@Component({ selector: 'app-chess-board', standalone: true, template: '' })
class FakeBoardComponent {
  readonly fen = input(''); readonly lastMove = input<unknown>(); readonly flipped = input(false);
  readonly playable = input(false); readonly arrows = input<unknown[]>([]); readonly fullscreenMode = input('board');
  turn(): void { turns++; }
  enterFullscreen(): void { fullscreens++; }
  readonly fullscreenChange = output<boolean>(); readonly userMove = output<UserBoardMove>();
  resync(): void { resyncs++; }
}

@Component({ selector: 'app-position-repertoires', standalone: true, template: '' })
class FakeLinesComponent {
  readonly appearance = input(''); readonly labelKey = input(''); readonly fen = input(''); readonly scope = input<unknown>(null);
  readonly embedded = input(false);
}

@Component({ selector: 'app-position-comments', standalone: true, template: '' })
class FakeCommentsComponent { readonly fen = input(''); readonly scope = input<unknown>(null); readonly embedded = input(false); readonly lazy = input(false); }

const rep = (id: number, over: Partial<MergedTreeRepertoire> = {}): MergedTreeRepertoire =>
  ({ id, name: `Rep ${id}`, shared: false, prep: false, selected: true, pending: false, mainlineCount: 0, ...over });
const mv = (san: string, uci: string, over: Partial<MergedTreeMove> = {}): MergedTreeMove =>
  ({ san, uci, lineCount: 2, transposition: false, variationOnly: false, own: false, ownFile: false, repertoires: [{ id: 1, lineCount: 2, transposition: false }], ...over });
const GAME = (key: string, line: readonly string[]) => ({ key, date: '2025.03.01', event: 'Testliga', vs: 'Beispiel, Robin', vs_elo: '2100', color: 's', score: 1,
  opening: null, result: '1/2-1/2', online: false, partial: false, ply: line.length, pgn: '[Event "Testliga"]\n[Result "1/2-1/2"]\n\n1. e4 c5 2. Nf3 d6 1/2-1/2' });
const res = (moves: MergedTreeMove[], over: Partial<MergedTreeResult> = {}): MergedTreeResult =>
  ({ known: true, moves, repertoires: [rep(1), rep(2)], ...over });

describe('MergedTreeComponent', () => {
  let mergedTree: jasmine.Spy, save: jasmine.Spy, quick: jasmine.Spy, warn: jasmine.Spy, dialogOpen: jasmine.Spy;
  let ownLineNote: jasmine.Spy, setOwnLineNote: jasmine.Spy;
  let saveOwnLine: jasmine.Spy, setWriteTarget: jasmine.Spy;
  let removeOwnLine: jasmine.Spy, restoreOwnLines: jasmine.Spy, ask: jasmine.Spy, show: jasmine.Spy, undo: Subject<void>;
  let fixture: ComponentFixture<unknown>, harness: RouterTestingHarness, page: MergedTreeComponent;

  /** Weiß e4/d4, danach c5; alles Weitere ohne Fortsetzung. */
  const answer = (fen: string): MergedTreeResult =>
    fen.includes('PPPPPPPP') ? res([mv('e4', 'e2e4'), mv('d4', 'd2d4')]) : fen.includes(' b ') ? res([mv('c5', 'c7c5')]) : res([]);

  let clearNotes: jasmine.Spy;
  let position: () => unknown;
  let recentPosition: jasmine.Spy;
  let settings: () => object;
  let lookup: jasmine.Spy;
  let liveEngine: jasmine.SpyObj<any>, engineState: Subject<unknown>;
  let mayPrep: boolean, playerTree: jasmine.Spy, treeGames: jasmine.Spy;

  function setup(saved: unknown = null): void {
    position = () => of({ status: 'ok', total: 0, moves: [] });
    recentPosition = jasmine.createSpy('recentPosition').and.returnValue(of({ status: 'rateLimited', total: 0, moves: [] }));
    settings = () => ({ source: 'local', database: 'masters', ratings: [], speeds: [], thresholdPercent: 1 });
    lookup = jasmine.createSpy('lookup').and.callFake((fens: string[]) => of(fens.map(fen => ({ fen, cp: 20, depth: 30, source: 'analysis' }))));
    clearNotes = jasmine.createSpy('clear');
    engineState = new Subject();
    liveEngine = jasmine.createSpyObj('engine', ['setMultiPv', 'setDepth', 'analyze', 'stop', 'destroy']);
    liveEngine.analysis$ = engineState;
    mayPrep = false;
    playerTree = jasmine.createSpy('tree$').and.callFake((_id: number, _o: unknown, color: string) =>
      of({ color, total: 4, moves: [{ san: 'e4', n: 4, w: 1, d: 1, l: 2 }] }));
    treeGames = jasmine.createSpy('treeGames$').and.callFake((_id: number, _o: unknown, _c: string, line: string[], _f: unknown, skip: number) =>
      of({ total: 3, skip, games: skip ? [GAME('c', line)] : [GAME('a', line), { ...GAME('b', line), partial: true, pgn: null }] }));
    resyncs = turns = fullscreens = 0;
    narrow.set(false);
    mergedTree = jasmine.createSpy('mergedTree').and.callFake((fen: string) => of(answer(fen)));
    save = jasmine.createSpy('save').and.returnValue(of(true));
    quick = jasmine.createSpy('quick');
    warn = jasmine.createSpy('warn');
    saveOwnLine = jasmine.createSpy('saveOwnLine').and.returnValue(of({ result: 'added', lineKey: 'k' }));
    ownLineNote = jasmine.createSpy('ownLineNote').and.returnValue(of({ sign: null, evaluation: null, comment: null }));
    setOwnLineNote = jasmine.createSpy('setOwnLineNote').and.returnValue(of({}));
    setWriteTarget = jasmine.createSpy('setWriteTarget').and.returnValue(of(null));
    dialogOpen = jasmine.createSpy('open');
    removeOwnLine = jasmine.createSpy('removeOwnLine').and.callFake((_id: number, _body: unknown, dryRun?: boolean) =>
      of(dryRun ? { removedLines: 3 } : { removedLines: 3, undo: UNDO }));
    restoreOwnLines = jasmine.createSpy('restoreOwnLines').and.returnValue(of(null));
    ask = jasmine.createSpy('ask').and.returnValue(of(true));
    undo = new Subject<void>();
    show = jasmine.createSpy('show').and.returnValue({ onAction: () => undo });
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(), provideTranslateService(),
        { provide: TREE_NARROW, useValue: narrow },
        provideRouter([
          { path: 'repertoires/tree', component: MergedTreeComponent, canDeactivate: [unsavedChangesGuard] },
          { path: 'other', component: FakeLinesComponent },
        ]),
        { provide: PositionEvaluationService, useValue: { lookup, save: () => of(undefined) } },
        { provide: ConfirmService, useValue: { ask } },
        { provide: BOARD_ENGINE_SESSION, useValue: () => new LiveEngineSession(() => liveEngine) },
        { provide: ExternalEngineService, useValue: { listEngines: () => of({ engines: [] }) } },
        { provide: AuthService, useValue: { has: (p: string) => mayPrep && p === 'prep.view' } },
        { provide: PrepApiService, useValue: { tree$: playerTree, treeGames$: treeGames } },
        { provide: RepertoireService, useValue: { mergedTree, saveOwnLine, setWriteTarget, removeOwnLine, restoreOwnLines, ownLineNote, setOwnLineNote, list: () => of([]) } },
        { provide: ViewStateService, useValue: { get: () => of(saved), save } },
        { provide: SnackbarService, useValue: { quick, warn, show } },
        { provide: RepertoireExplorerService, useValue: {
          sources: () => of({ online: true, local: false, localRatings: [], localSpeeds: [] }),
          effectiveSettings: () => of(settings()),
          position: () => position(),
          recentPosition,
        } },
      ],
    });
    TestBed.overrideComponent(MergedTreeComponent, {
      remove: { imports: [ChessBoardComponent, PositionRepertoiresComponent, PositionCommentsComponent] },
      add: { imports: [FakeBoardComponent, FakeLinesComponent, FakeCommentsComponent], providers: [
        { provide: MatDialog, useValue: { open: dialogOpen } }, { provide: PositionNotesService, useValue: { clear: clearNotes } }] },
    });
  }

  function open(query = ''): void {
    RouterTestingHarness.create().then(h => (harness = h));
    tick();
    harness.navigateByUrl('/repertoires/tree' + query, MergedTreeComponent).then(c => (page = c));
    settle();
    fixture = harness.fixture;
  }
  function settle(): void { tick(); harness.detectChanges(); tick(); harness.detectChanges(); }
  const el = () => fixture.nativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  const items = () => [...el().querySelectorAll<HTMLElement>('.child-item')];
  const lastCall = () => mergedTree.calls.mostRecent().args as [string, RepertoireScope];

  afterEach(() => { localStorage.removeItem('rh.repertoire.treeArrows'); localStorage.removeItem('rh.repertoire.treeSort');
    localStorage.removeItem('rh.repertoire.treeDatabaseMoves'); localStorage.removeItem('rh.repertoire.treeTrainMode');
    localStorage.removeItem('rookhub_explorer_settings'); });

  describe('Statistik eines Spielers', () => {
    const player = { id: 7, name: 'Muster, Kim', allYears: false, role: 'opponent' };
    const saved = { color: 'w', include: [], exclude: [], player };

    it('ohne Recht fehlt die Auswahl, ein gemerkter Spieler gilt nicht', fakeAsync(() => {
      setup(saved); open();
      expect(el().querySelector('.choose-player')).toBeNull();
      expect(el().querySelector('app-tree-player-row')).toBeNull();
      expect(playerTree).not.toHaveBeenCalled();
    }));

    it('wählen, Zeitraum umschalten und wieder abwählen', fakeAsync(() => {
      setup(); mayPrep = true; open();
      expect(playerTree).not.toHaveBeenCalled();
      dialogOpen.and.returnValue({ afterClosed: () => of({ id: 7, name: 'Muster, Kim' }) });
      el().querySelector<HTMLElement>('.choose-player')!.click(); settle();
      expect(save.calls.mostRecent().args[1]).toEqual(saved);
      expect(el().querySelector('.player-name')!.textContent).toContain('Muster, Kim');
      expect(el().querySelector('.pop-settings')).withContext('Elo gilt hier nicht').toBeNull();
      expect(page.playerText()).toBe('repertoire.mergedTree.player.against');
      expect(items()[0].querySelector('.child-pop')!.textContent).toContain('100');
      expect(items()[0].querySelector('.child-results .white .short')!.textContent!.trim()).withContext('er spielt Schwarz und gewann eine von vier').toBe('50');

      items()[0].click(); settle();
      expect(playerTree.calls.mostRecent().args[3]).toEqual(['e4']);
      expect(page.playerText()).toBe('repertoire.mergedTree.player.by');
      expect(url()).not.toContain('Muster');

      el().querySelector<HTMLElement>('.all-years')!.click(); settle();
      expect(playerTree.calls.mostRecent().args[4].years).toBeNull();
      page.setColor('b'); settle();
      expect(playerTree.calls.mostRecent().args[2]).toBe('w');

      el().querySelector<HTMLElement>('.clear-player')!.click(); settle();
      expect(save.calls.mostRecent().args[1]).toEqual({ color: 'b', include: [], exclude: [] });
      expect(el().querySelector('app-tree-player-row')).toBeNull();
      expect(el().querySelector('.pop-settings')).not.toBeNull();
    }));

    describe('Partien zur Stellung', () => {
      const rows = () => el().querySelectorAll<HTMLElement>('app-tree-player-games .game');
      const click = (sel: string) => { el().querySelector<HTMLElement>(sel)!.click(); settle(); settle(); };
      const replay = () => el().querySelector('app-tree-game-replay');
      /** Ohne Start der Anwendung hört der Router sonst nicht auf „Zurück“ im Verlauf. */
      function start(query = '?moves=e4&color=w'): void { setup(saved); mayPrep = true; TestBed.inject(Router).setUpLocationChangeListener(); open(query); settle(); }

      it('die Zeile öffnet die Liste statt der Züge, „Züge“ führt zurück', fakeAsync(() => {
        start();
        expect(treeGames).withContext('erst auf Zuruf').not.toHaveBeenCalled();
        click('.pop-open');
        expect(url()).toContain('games=1');
        expect(treeGames.calls.mostRecent().args[3]).toEqual(['e4']);
        expect(items().length).toBe(0);
        expect(el().querySelectorAll('.row-back').length).withContext('nur ein Zurück').toBe(1);
        expect(rows().length).toBe(2);
        expect(rows()[0].textContent).toContain('½–½');
        expect(rows()[0].textContent).toContain('2025 · Testliga');
        expect(rows()[1].tagName).withContext('Teilpartie ist kein Knopf').toBe('DIV');
        click('.more');
        expect(rows().length).toBe(3);
        click('.to-moves');
        expect(url()).not.toContain('games');
        expect(url()).toContain('moves=e4');
        expect(items().length).toBeGreaterThan(0);
      }));

      it('schmale Spalte: die Partienliste behält 220 px (mit Engine 160 px) und rollt innen, der Kasten wächst mit', fakeAsync(() => {
        start();
        const many = Array.from({ length: 40 }, (_, i) => GAME(`g${i}`, ['e4']));
        treeGames.and.returnValue(of({ total: 40, skip: 0, games: many }));
        page.engine.toggle(); settle();
        click('.pop-open');
        el().querySelector<HTMLElement>('.side')!.style.cssText = 'flex: none; width: 345px;';
        const list = el().querySelector<HTMLElement>('app-tree-player-games .list')!;
        const tree = el().querySelector<HTMLElement>('app-repertoire-tree')!;
        const panel = el().querySelector<HTMLElement>('.tree-panel')!;
        expect(rows().length).toBe(40);
        expect(tree.offsetHeight).withContext('mit Engine').toBeGreaterThanOrEqual(160);
        expect(tree.offsetHeight).withContext('nicht auf die ganze Liste gedehnt').toBeLessThan(900);
        expect(list.clientHeight).toBeGreaterThan(56);
        expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
        expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
        page.engine.toggle(); settle();
        expect(tree.offsetHeight).withContext('ohne Engine').toBeGreaterThanOrEqual(220);
        expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
      }));

      it('eine Partie ersetzt die Seite, „Zurück“ zeigt Liste und Blätterstand wieder', fakeAsync(() => {
        start(); click('.pop-open'); click('.more');
        fixture.autoDetectChanges();   // wie in der Anwendung: erst zeichnen, dann den Fokus setzen
        click('button.game[data-key="c"]');
        expect(url()).toContain('game=c');
        expect(replay()).not.toBeNull();
        expect(el().querySelector('.merged-tree')!.classList).toContain('replaying');
        expect(el().querySelector('.m.active')!.textContent).withContext('steht an der Stellung').toContain('e4');
        page.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' })); settle();
        expect(url()).withContext('Pfeil links gehört der Partie').toContain('moves=e4');
        const asked = treeGames.calls.count();
        click('.close-game');
        expect(replay()).toBeNull();
        expect(rows().length).toBe(3);
        expect(treeGames.calls.count()).toBe(asked);
        expect(document.activeElement!.getAttribute('data-key')).toBe('c');
        flush();
      }));

      it('Zug und Farbe laden die Liste neu, abgewählt ist sie zu', fakeAsync(() => {
        start(); click('.pop-open');
        page.onBoardMove({ from: 'c7', to: 'c5', san: 'c5' } as UserBoardMove); settle();
        expect(url()).toContain('games=1');
        expect(treeGames.calls.mostRecent().args[3]).toEqual(['e4', 'c5']);
        page.setColor('b'); settle();
        expect(treeGames.calls.mostRecent().args[2]).toBe('w');
        click('.clear-player'); settle();
        expect(url()).not.toContain('games');
        expect(el().querySelector('app-tree-player-games')).toBeNull();
      }));

      it('eine Partie aus der Adresse, die es nicht gibt, führt zur Liste', fakeAsync(() => {
        start('?moves=e4&color=w&games=1&game=weg'); settle();
        expect(url()).not.toContain('game=');
        expect(url()).toContain('games=1');
        expect(replay()).toBeNull();
        expect(rows().length).withContext('bis zum Ende gesucht').toBe(3);
      }));

      it('eine Partie der zweiten Seite bleibt nach dem Neuladen offen', fakeAsync(() => {
        start('?moves=e4&color=w&games=1&game=c'); settle();
        expect(url()).toContain('game=c');
        expect(replay()).not.toBeNull();
      }));

      it('ohne Recht bleibt der Baum, auch mit der Adresse der Liste', fakeAsync(() => {
        setup(saved); open('?moves=e4&color=w&games=1'); settle();
        expect(treeGames).not.toHaveBeenCalled();
        expect(items().length).toBeGreaterThan(0);
      }));

      it('Fehler: Hinweis und „Züge“ gehen', fakeAsync(() => {
        start(); treeGames.and.returnValue(throwError(() => ({ status: 500 })));
        click('.pop-open');
        expect(el().querySelector('app-tree-player-games app-load-error')).not.toBeNull();
        click('.to-moves');
        expect(items().length).toBeGreaterThan(0);
      }));
    });

    it('am Handy steht die Auswahl im Reiter Optionen, Elo und Bedenkzeit sind dann gesperrt', fakeAsync(() => {
      setup(saved); mayPrep = true; narrow.set(true); open();
      expect(el().querySelector('app-tree-player-row')).not.toBeNull();
      expect(el().querySelector('.header .choose-player')).toBeNull();
      page.tab.set('options'); settle();
      expect(el().querySelector('.opt-player')!.textContent).toContain('Muster, Kim');
      expect(el().querySelector<HTMLButtonElement>('.opt-stats')!.disabled).toBeTrue();
      dialogOpen.and.returnValue({ afterClosed: () => of('everyone') });
      el().querySelector<HTMLElement>('.opt-player')!.click(); settle();
      expect(el().querySelector<HTMLButtonElement>('.opt-stats')!.disabled).toBeFalse();
    }));

    it('„von“ oder „gegen“ richtet sich nach Rolle, eigener Farbe und Seite am Zug', fakeAsync(() => {
      setup(saved); mayPrep = true; open();
      const text = () => page.playerText()!.split('.').at(-1);
      const role = (r: 'opponent' | 'model') => { page.setRole(r); settle(); };
      // Weiß am Zug
      expect(text()).toBe('against');
      role('model');
      expect(text()).toBe('by');
      page.setColor('b'); settle();
      expect(text()).toBe('against');
      role('opponent');
      expect(text()).toBe('by');
      // Schwarz am Zug
      items()[0].click(); settle();
      expect(text()).toBe('against');
      role('model');
      expect(text()).toBe('by');
    }));

    it('breit schaltet der Schalter in der Zeile die Rolle um, ein anderer Spieler beginnt als Gegner', fakeAsync(() => {
      setup(saved); mayPrep = true; open();
      expect(playerTree.calls.mostRecent().args[2]).toBe('s');
      el().querySelector<HTMLElement>('app-tree-player-row mat-button-toggle:nth-of-type(2) button')!.click(); settle();
      expect(playerTree.calls.mostRecent().args[2]).toBe('w');
      expect(save.calls.mostRecent().args[1]).toEqual({ ...saved, player: { ...player, role: 'model' } });
      dialogOpen.and.returnValue({ afterClosed: () => of({ id: 7, name: 'Muster, Kim' }) });
      el().querySelector<HTMLElement>('.choose-player')!.click(); settle();
      expect(page.player()!.role).withContext('derselbe Spieler behält seine Rolle').toBe('model');
      dialogOpen.and.returnValue({ afterClosed: () => of({ id: 8, name: 'Beispiel, Alex' }) });
      el().querySelector<HTMLElement>('.choose-player')!.click(); settle();
      expect(page.player()).toEqual({ id: 8, name: 'Beispiel, Alex', allYears: false, role: 'opponent' });
    }));

    it('am Handy zeigt die Zeile nur den Stand und führt zum Schalter in den Optionen', fakeAsync(() => {
      setup({ ...saved, player: { ...player, role: 'model' } }); mayPrep = true; narrow.set(true); open();
      document.body.appendChild(el());   // Fokus gibt es nur im Dokument
      const status = () => el().querySelector<HTMLButtonElement>('app-tree-player-row .status')!;
      expect(status().textContent).toContain('player.asModel');
      expect(status().textContent).toContain('player.statusLastYears');
      expect(el().querySelector('app-tree-player-row mat-button-toggle')).toBeNull();
      status().click(); settle();
      expect(page.shownTab()).toBe('options');
      expect(document.activeElement!.closest('.player-role')).not.toBeNull();
      el().querySelector<HTMLElement>('.player-role mat-button-toggle:nth-of-type(1) button')!.click(); settle();
      expect(page.player()!.role).toBe('opponent');
      el().querySelector<HTMLElement>('app-tree-options .all-years')!.click(); settle();
      expect(page.player()!.allYears).toBeTrue();
      page.tab.set('moves'); settle();
      expect(status().textContent).toContain('player.asOpponent');
      expect(status().textContent).toContain('player.statusAllYears');
      el().querySelector<HTMLElement>('app-tree-player-row .clear-player')!.click(); settle();
      expect(el().querySelector('app-tree-player-row')).toBeNull();
    }));

    it('sagt an der Zeile und am Ende der Liste, wenn ältere Partien fehlen', fakeAsync(() => {
      setup(saved); mayPrep = true;
      const part = { limited: true, loaded: 3000, games: 8530, since: '2015.10.11' };
      playerTree.and.returnValue(of({ color: 's', total: 4, moves: [{ san: 'e4', n: 4, w: 1, d: 1, l: 2 }], ...part }));
      treeGames.and.callFake((_id: number, _o: unknown, _c: string, line: string[], _f: unknown, skip: number) =>
        of({ total: 2, skip, limited: true, since: part.since, games: [GAME(skip ? 'b' : 'a', line)] }));
      open();
      expect(el().querySelector('.player-limited')!.textContent).toContain('player.limited');
      el().querySelector<HTMLElement>('.pop-open')!.click(); settle(); settle();
      expect(el().querySelector('.player-limited')).not.toBeNull();
      expect(el().querySelector('app-tree-player-games .limited')).withContext('es gibt noch weitere Seiten').toBeNull();
      el().querySelector<HTMLElement>('app-tree-player-games .more')!.click(); settle();
      expect(el().querySelector('app-tree-player-games .limited')!.textContent).toContain('player.games.limited');
      narrow.set(true); settle();
      expect(el().querySelector('.player-limited')).withContext('am Handy').not.toBeNull();
      el().querySelector<HTMLElement>('.clear-player')!.click(); settle();
      expect(el().querySelector('.player-limited')).toBeNull();
    }));

    it('ohne Kürzung steht nichts davon da', fakeAsync(() => {
      setup(saved); mayPrep = true; open();
      expect(el().querySelector('app-tree-player-row')).not.toBeNull();
      expect(el().querySelector('.player-limited')).toBeNull();
    }));

    it('an der Tiefengrenze steht der Hinweis statt eines Strichs neben jedem Zug', fakeAsync(() => {
      setup(saved); mayPrep = true;
      playerTree.and.returnValue(of({ color: 's', total: 12, moves: [], tooDeep: true })); open();
      expect(el().querySelector('.pop-text')!.textContent).toContain('player.tooDeep');
      expect(items().length).toBeGreaterThan(0);
      expect(el().querySelector('.child-pop')).toBeNull();
      expect(el().querySelector('.pop-open')).toBeNull();
    }));

    it('nach einem Farbwechsel passt „von/gegen“ zur neuen Zahl, auch solange der Baum noch lädt', fakeAsync(() => {
      setup(saved); mayPrep = true; open();
      expect(page.playerText()).toContain('player.against');
      mergedTree.and.returnValue(new Subject<MergedTreeResult>());
      page.setColor('b'); settle();
      expect(page.stale()).toBeTrue();
      expect(playerTree.calls.mostRecent().args[2]).toBe('w');
      expect(page.playerText()).toContain('player.by');
    }));

    it('mit games=1 in der Adresse beginnt ein neu gewählter Spieler trotzdem mit den Zügen', fakeAsync(() => {
      setup(); mayPrep = true; open('?moves=e4&color=w&games=1');
      dialogOpen.and.returnValue({ afterClosed: () => of({ id: 7, name: 'Muster, Kim' }) });
      el().querySelector<HTMLElement>('.choose-player')!.click(); settle(); settle();
      expect(el().querySelector('app-tree-player-row')).not.toBeNull();
      expect(items().length).toBeGreaterThan(0);
      expect(treeGames).not.toHaveBeenCalled();
      expect(url()).not.toContain('games');
      expect(url()).toContain('moves=e4');
    }));

    it('ohne Partien sagt es die Zeile', fakeAsync(() => {
      setup(saved); mayPrep = true;
      playerTree.and.returnValue(of({ color: 's', total: 0, moves: [] })); open();
      expect(el().querySelector('.pop-text')!.textContent).toContain('player.none');
      playerTree.and.returnValue(of({ color: 's', total: 0, moves: [], tooDeep: true }));
      items()[0].click(); settle();
      expect(el().querySelector('.pop-text')!.textContent).toContain('player.tooDeep');
    }));
  });

  it('öffnet mit der Grundstellung, ein Klick spielt den Zug und schreibt ihn in die Adresse', fakeAsync(() => {
    setup(); open();
    expect(lastCall()[1]).toEqual({ color: 'w', include: [], exclude: [] });
    expect(items().length).toBe(2);
    items()[0].click(); settle();
    expect(url()).toBe('/repertoires/tree?moves=e4&color=w');
    expect(page.fen()).toContain('4P3');
    expect(items().length).toBe(1);
  }));

  it('stellt den Pfad aus der Adresse her und kürzt ihn beim ersten ungültigen Zug', fakeAsync(() => {
    setup(); open('?moves=e4,c5,Qh8,d4');
    expect(page.crumbs().map(c => c.san)).toEqual(['e4', 'c5']);
    expect(url()).toContain('moves=e4,c5');
    expect(url()).not.toContain('Qh8');
  }));

  it('behält die Farbe der Adresse, auch wenn der Pfad gekürzt wird, bevor der gespeicherte Stand da ist', fakeAsync(() => {
    setup();
    const saved = new Subject<unknown>();
    TestBed.overrideProvider(ViewStateService, { useValue: { get: () => saved, save } });
    open('?moves=e4,Qh8&color=b');
    expect(mergedTree).withContext('erst mit der Auswahl laden').not.toHaveBeenCalled();
    expect(url()).toBe('/repertoires/tree?moves=e4&color=b');
    saved.next({ color: 'w', include: [], exclude: [2] }); settle();
    expect(mergedTree).withContext('die Stellung und die davor').toHaveBeenCalledTimes(2);
    for (const { args } of mergedTree.calls.all()) expect(args[1]).toEqual({ color: 'b', include: [], exclude: [2] });
  }));

  it('Zurück geht einen Zug zurück, auch zweimal schnell hintereinander und mit Pfeil links', fakeAsync(() => {
    setup(); open('?moves=e4,c5,Nf3');
    page.back(); page.back(); settle();
    expect(page.steps().length).toBe(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true })); settle();
    expect(page.steps().length).toBe(0);
    expect(url()).toBe('/repertoires/tree?color=w');
  }));

  it('Farbwechsel behält die Stellung, speichert und lädt neu', fakeAsync(() => {
    setup(); open('?moves=e4');
    page.setColor('b'); settle();
    expect(page.steps().length).toBe(1);
    expect(url()).toBe('/repertoires/tree?moves=e4&color=b');
    expect(lastCall()[1].color).toBe('b');
    expect(save).toHaveBeenCalledOnceWith('repertoire.mergedTree', { color: 'b', include: [], exclude: [] });
  }));

  it('ein Verlaufseintrag mit anderer Farbe dreht die gewählte Farbe nicht zurück', fakeAsync(() => {
    setup(); open('?moves=e4&color=w');
    page.setColor('b'); settle();
    TestBed.inject(Router).navigateByUrl('/repertoires/tree?color=w'); settle();
    expect(page.steps().length).toBe(0);
    expect(page.scope()!.color).toBe('b');
    expect(url()).toBe('/repertoires/tree?color=b');
  }));

  const board = (from: string, to: string, san: string) => ({ from, to, san, fen: 'x' }) as UserBoardMove;
  /** Antworten mit Schreibziel Rep 1; unbekannte Stellungen wie `a3` kennt der Baum nicht. */
  const withTarget = (over: Partial<MergedTreeRepertoire> = {}) => mergedTree.and.callFake((fen: string) => {
    const known = !fen.includes('/P7/');
    const moves = fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4')] : [];
    return of(res(moves, { known, repertoires: [rep(1, { writeTarget: 'w', ...over }), rep(2)] }));
  });
  const bar = () => el().querySelector<HTMLElement>('.draft-bar');

  it('Zug auf dem Brett: bekannt wird gespielt, unbekannt wird Entwurf, heller im Pfad und ohne Trainingsangebote', fakeAsync(() => {
    setup(); withTarget(); open();
    page.onBoardMove(board('e2', 'e4', 'e4')); settle();
    expect(page.draft()).toBeNull();
    expect(bar()).toBeNull();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    expect(url()).toContain('moves=e4,a6');
    expect(page.draft()).toEqual({ knownUntil: 1, newMoves: ['a6'], replyMissing: true, moves: ['e4', 'a6'] });
    expect([...el().querySelectorAll('app-tree-move-row .move')].map(c => c.classList.contains('draft'))).toEqual([false, false, true]);
    expect(bar()!.textContent).toContain('repertoire.mergedTree.draftOne');
    expect(bar()!.textContent).toContain('repertoire.mergedTree.replyMissing');
    expect(el().querySelector('app-position-repertoires')).toBeNull();
    expect(el().querySelector('app-position-comments')).toBeNull();
    expect(el().querySelector('.train-here')).toBeNull();
    page.back(); settle();
    expect(page.draft()).toBeNull();
    expect(el().querySelector('app-position-comments')).not.toBeNull();
    expect(el().querySelector('app-position-repertoires')).not.toBeNull();
  }));

  describe('mit echten Texten', () => {
    let en: Awaited<ReturnType<typeof loadTranslations>>, de: typeof en;
    let fonts: HTMLLinkElement;
    beforeAll(async () => {
      en = await loadTranslations('en');
      de = await loadTranslations('de');
      // Mit der echten Schrift: die Ersatzschrift ist schmaler, die Zeile passte dann immer.
      fonts = document.createElement('link');
      fonts.rel = 'stylesheet';
      fonts.href = '/fonts/fonts.css';
      const loaded = new Promise(r => { fonts.onload = r; fonts.onerror = r; });
      document.head.appendChild(fonts);
      await loaded;
      await Promise.all([document.fonts.load('14px Roboto'), document.fonts.load('500 14px Roboto')]);
    });
    afterAll(() => fonts.remove());

    it('Handy 390 × 844, keine Linie in der Grundstellung: der zweizeilige Satz und der Knopf stehen mit Engine ganz über den Reitern (d16)', fakeAsync(() => {
      localStorage.setItem('rh.repertoire.treeEngine', '1');
      try {
        setup(); narrow.set(true); mergedTree.and.returnValue(of(res([]))); open();
        applyTranslations('de', de); settle();
        engineState.next({ fen: page.fen(), depth: 21, nodes: 1, lines: [1, 2, 3].map(multipv => ({ multipv, scoreType: 'cp', score: 30, pvUci: ['e2e4', 'e7e5', 'g1f3'] })) });
        settle();
        // Seite unter der 56 px hohen Kopfleiste; das Brett ist hier ein Platzhalter und bekommt sein Maß von Hand.
        const host = el().querySelector<HTMLElement>('app-merged-tree')!;
        host.style.cssText = 'width: 390px; height: 788px';
        el().querySelector<HTMLElement>('.board-section')!.style.cssText = 'width: 366px; height: 366px';
        const rect = (s: string) => el().querySelector(s)!.getBoundingClientRect();
        expect(el().querySelector('app-board-engine-panel')).not.toBeNull();
        const text = el().querySelector<HTMLElement>('.empty-state p')!;
        expect(text.textContent).toContain('beginnt keine Linie für Weiß');
        expect(text.offsetHeight).withContext('zweizeilig').toBeGreaterThan(parseFloat(getComputedStyle(text).fontSize) * 2);
        const tabs = rect('app-tree-bottom-bar');
        expect(tabs.bottom).toBeCloseTo(host.getBoundingClientRect().bottom, 0);
        expect(rect('.empty-state button').bottom).toBeLessThanOrEqual(tabs.top);
      } finally { localStorage.removeItem('rh.repertoire.treeEngine'); }
    }));

    it('Englisch ohne Schreibziel: am PC mit 1920 px (Spalte 584 px) und am Laptop alles in einer Zeile (d15)', fakeAsync(() => {
      setup(); open('?moves=e4');
      page.onBoardMove(board('a7', 'a6', 'a6')); settle();
      applyTranslations('en', en); settle();
      const side = el().querySelector<HTMLElement>('.side')!;
      for (const width of [584, 756]) {
        side.style.cssText = `flex: none; width: ${width}px`;
        const middles = ['.draft-text', '.draft-note', '.draft-discard', '.draft-save'].map(s => {
          const r = bar()!.querySelector(s)!.getBoundingClientRect();
          return r.top + r.height / 2;
        });
        expect(Math.max(...middles) - Math.min(...middles)).withContext(`${width} px: ${middles}`).toBeLessThanOrEqual(1);
        expect(bar()!.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(bar()!.clientWidth);
      }
    }));

    for (const target of [false, true]) {
      it(`Deutsch ${target ? 'mit' : 'ohne'} Schreibziel: der Hauptknopf steht nie allein in einer Zeile, bei 584 px ist es nur eine (d16)`, fakeAsync(() => {
        setup(); if (target) withTarget(); open('?moves=e4');
        page.onBoardMove(board('a7', 'a6', 'a6')); settle();
        applyTranslations('de', de); settle();
        expect(bar()!.querySelector('.draft-save')!.textContent).toContain(target ? 'Speichern' : 'Ziel wählen');
        const side = el().querySelector<HTMLElement>('.side')!;
        const middle = (s: string) => { const r = bar()!.querySelector(s)!.getBoundingClientRect(); return r.top + r.height / 2; };
        for (const width of [344, 584]) {
          side.style.cssText = `flex: none; width: ${width}px`;
          const where = `${width} px`;
          expect(Math.abs(middle('.draft-discard') - middle('.draft-save'))).withContext(where).toBeLessThanOrEqual(1);
          expect(Math.abs(middle('.draft-text') - middle('.draft-note'))).withContext(where).toBeLessThanOrEqual(1);
          if (width === 584) expect(Math.abs(middle('.draft-text') - middle('.draft-save'))).withContext(where).toBeLessThanOrEqual(1);
          else expect(middle('.draft-save')).withContext(where).toBeGreaterThan(middle('.draft-note') + 20);
          expect(bar()!.scrollWidth).withContext(where).toBeLessThanOrEqual(bar()!.clientWidth);
        }
      }));
    }
  });

  it('mehrere neue Züge sind ein Entwurf; „Verwerfen“ geht zur letzten bekannten Stellung', fakeAsync(() => {
    setup(); withTarget(); open();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    expect(page.draft()!.newMoves).toEqual(['a3', 'a6']);
    el().querySelector<HTMLButtonElement>('.draft-discard')!.click(); settle();
    expect(page.steps().length).toBe(0);
    expect(page.draft()).toBeNull();
  }));

  it('unbekannte Stellung aus der Adresse: kein Entwurf, ein unbekannter Zug meldet sich wie bisher', fakeAsync(() => {
    setup(); withTarget(); open('?moves=a3');
    expect(page.draft()).toBeNull();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    expect(resyncs).toBe(1);
    expect(quick).toHaveBeenCalledTimes(1);
    expect(page.steps().length).toBe(1);
  }));

  /** e4 ist bekannt; `a6` steht erst nach dem Speichern im Baum, und auch das nur mit `shown`. */
  const withSaving = (shown: boolean, target: () => Partial<MergedTreeRepertoire> = () => ({})) => mergedTree.and.callFake((fen: string) => {
    const saved = shown && saveOwnLine.calls.any() && !target().pending;
    const moves = fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4')] : fen.includes(' b ') && saved ? [mv('a6', 'a7a6', { own: true, ownFile: true })] : [];
    return of(res(moves, { known: fen.includes(' b ') || fen.includes('PPPPPPPP') || saved, repertoires: [rep(1, { writeTarget: 'w', ...target() }), rep(2)] }));
  });
  const NOT_SHOWN = 'repertoire.mergedTree.savedNotShown';

  it('Speichern schickt den ganzen Pfad an das Ziel und lädt neu; danach steht der Zug als eigener im Baum', fakeAsync(() => {
    setup(); withSaving(true); open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    mergedTree.calls.reset();
    el().querySelector<HTMLButtonElement>('.draft-save')!.click(); settle();
    expect(saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: ['e4', 'a6'], color: 'w' });
    expect(mergedTree).withContext('gemerkte Antworten sind überholt').toHaveBeenCalled();
    expect(bar()).toBeNull();
    expect(page.draft()).toBeNull();
    expect(page.canRemove()).toBeTrue();
    page.back(); settle();
    expect(sanList()).toEqual(['a6']);
    expect(warn).not.toHaveBeenCalled();
    expect(page.saveBusy()).toBeFalse();
  }));

  it('fehlt der gespeicherte Zug auch im fertigen Baum, sagt es eine Meldung', fakeAsync(() => {
    setup(); withSaving(false); open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    page.saveDraft(); settle();
    expect(warn).toHaveBeenCalledOnceWith(NOT_SHOWN);
    expect(page.draft()).toBeNull();
    expect(page.saveBusy()).toBeFalse();
    page.back(); settle();
    expect(items().length).toBe(0);
    expect(warn).withContext('nur einmal').toHaveBeenCalledTimes(1);
  }));

  it('Speichern scheitert: der Entwurf bleibt, eine Meldung sagt es', fakeAsync(() => {
    setup(); withTarget(); open();
    saveOwnLine.and.returnValue(throwError(() => ({ status: 409, error: { code: 'not_write_target' } })));
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.saveDraft(); settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(page.draft()).not.toBeNull();
    expect(page.saveBusy()).toBeFalse();
  }));

  const leave = () => { TestBed.inject(Router).navigateByUrl('/other'); settle(); };
  const unloadAsks = () => {
    const e = new Event('beforeunload', { cancelable: true });
    page.onBeforeUnload(e as BeforeUnloadEvent);
    return e.defaultPrevented;
  };

  it('gespeichert, Ziel wird noch eingelesen: eigener Text ohne „Verwerfen“, Verlassen fragt nicht', fakeAsync(() => {
    setup(); let pending = false; withSaving(true, () => ({ pending })); open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    pending = true;
    page.saveDraft(); settle();
    expect(bar()!.textContent).toContain('repertoire.mergedTree.savedWaiting');
    expect(bar()!.querySelector('button')).toBeNull();
    expect(page.saveBusy()).toBeTrue();
    expect(unloadAsks()).toBeFalse();
    page.back(); settle();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    expect(page.draft()).withContext('noch einmal gespielt ist er immer noch gespeichert').toBeNull();
    pending = false;
    tick(PENDING_POLL_MS); settle();
    expect(bar()).toBeNull();
    expect(page.saveBusy()).toBeFalse();
    expect(warn).not.toHaveBeenCalled();
    leave();
    expect(ask).not.toHaveBeenCalled();
    expect(url()).toBe('/other');
  }));

  it('weitere Züge auf einem gespeicherten, noch nicht eingelesenen sind wieder ein Entwurf', fakeAsync(() => {
    setup(); let pending = false; withSaving(true, () => ({ pending })); open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    pending = true;
    page.saveDraft(); settle();
    page.onBoardMove(board('b2', 'b3', 'b3')); settle();
    expect(page.draft()!.newMoves).toEqual(['b3']);
    expect(unloadAsks()).toBeTrue();
    page.discardDraft(); settle();
    expect(page.steps().map(x => x.san)).toEqual(['e4', 'a6']);
    expect(bar()!.textContent).toContain('repertoire.mergedTree.savedWaiting');
    pending = false; tick(PENDING_POLL_MS); settle();
    expect(bar()).toBeNull();
  }));

  it('hört das Nachfragen auf oder scheitert das Laden, ist Speichern wieder frei', fakeAsync(() => {
    setup(); let pending = false; withSaving(true, () => ({ pending })); open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    pending = true;
    page.saveDraft(); settle();
    tick(PENDING_POLL_MS * (PENDING_POLL_MAX + 1)); settle();
    expect(page.saveBusy()).withContext('aufgegeben').toBeFalse();
    page.back(); settle();
    expect(page.saveBusy()).withContext('fragt wieder nach').toBeTrue();
    mergedTree.and.returnValue(throwError(() => ({ status: 500 })));
    page.goTo(0); settle();
    expect(page.saveBusy()).withContext('gescheitert').toBeFalse();
  }));

  /** Bis `ready` fehlt alles, was der Index noch einliest: e4 und danach c5. */
  const withLateIndex = (ready: () => boolean) => mergedTree.and.callFake((fen: string) => {
    const start = fen.includes('PPPPPPPP');
    const moves = !ready() ? [] : start ? [mv('e4', 'e2e4')] : fen.includes('4P3') && fen.includes(' b ') ? [mv('c5', 'c7c5')] : [];
    return of(res(moves, { known: start || (ready() && !fen.includes('/P7/')), repertoires: [rep(1, { pending: !ready(), writeTarget: 'w' })] }));
  });

  it('Züge, die nur der unfertige Index nicht kannte, sind danach kein Entwurf mehr', fakeAsync(() => {
    setup(); let ready = false; withLateIndex(() => ready); open();
    page.onBoardMove(board('e2', 'e4', 'e4')); settle();
    page.onBoardMove(board('c7', 'c5', 'c5')); settle();
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(page.steps().map(x => x.san)).toEqual(['e4', 'c5']);
    expect(page.draft()).toBeNull();
    expect(unloadAsks()).toBeFalse();
  }));

  it('wirklich neue Züge bleiben Entwurf, wenn der Index fertig ist', fakeAsync(() => {
    setup(); let ready = false; withLateIndex(() => ready); open();
    page.onBoardMove(board('e2', 'e4', 'e4')); settle();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(page.draft()).toEqual({ knownUntil: 1, newMoves: ['a6'], replyMissing: true, moves: ['e4', 'a6'] });
  }));

  it('Stellung aus der Adresse, Index noch unfertig: der gespielte Zug geht nicht verloren', fakeAsync(() => {
    setup(); let ready = false; withLateIndex(() => ready); open('?moves=e4');
    page.onBoardMove(board('c7', 'c5', 'c5')); settle();
    expect(page.steps().length).toBe(2);
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(page.draft()).toBeNull();
  }));

  it('ohne Ziel zuerst die Auswahl, dann wird gespeichert', fakeAsync(() => {
    setup(); open();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    expect(bar()!.textContent).toContain('repertoire.mergedTree.saveChoose');
    dialogOpen.and.returnValue({ afterClosed: () => of(2) });
    page.saveDraft(); settle();
    expect(setWriteTarget).toHaveBeenCalledOnceWith(2, 'w');
    expect(saveOwnLine).toHaveBeenCalledOnceWith(2, { moves: ['a3'], color: 'w' });
  }));

  it('das Schreibziel steht in der Filterzeile und zählt immer zur Auswahl', fakeAsync(() => {
    setup({ color: 'w', include: [], exclude: [1] }); withTarget(); open();
    expect(el().querySelector('.write-target')!.textContent).toContain('repertoire.mergedTree.writeIn');
    expect(page.writeTarget()!.id).toBe(1);
    expect([...page.selectedIds()]).toEqual([1, 2]);
    page.setColor('b'); settle();
    expect(page.writeTarget()).toBeNull();
    expect(el().querySelector('.write-target')!.textContent).toContain('repertoire.mergedTree.writeNone');
  }));

  it('ein langer Name im Schreibziel macht die Seite am Handy nicht breiter', fakeAsync(() => {
    setup(); mergedTree.and.callFake((fen: string) => of({ ...answer(fen),
      repertoires: [rep(1, { writeTarget: 'w', name: 'Sehr langer Name eines Repertoires '.repeat(3) })] }));
    open();
    el().style.width = '375px';
    expect(el().querySelector('.write-target')!.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(el().querySelector('.header-actions')!.getBoundingClientRect().width).toBeLessThanOrEqual(375);
  }));

  it('beim Laden bleibt der alte Baum stehen, nimmt aber keine Züge an', fakeAsync(() => {
    setup(); open();
    const slow = new Subject<MergedTreeResult>();
    mergedTree.and.returnValue(slow);
    page.play('e4'); settle();
    expect(items().length).withContext('alte Liste').toBe(2);
    expect(page.arrows()).toEqual([]);
    page.play('d4'); settle();
    expect(page.steps().length).toBe(1);
    slow.next(res([mv('c5', 'c7c5')])); settle();
    expect(items().length).toBe(1);
  }));

  it('fragt eine schon gesehene Stellung nicht noch einmal', fakeAsync(() => {
    setup(); open();
    page.play('e4'); settle();
    page.back(); settle();
    expect(mergedTree).toHaveBeenCalledTimes(2);
    expect(items().length).toBe(2);
  }));

  it('fragt nach, solange Repertoires fehlen, und hört nach PENDING_POLL_MAX auf', fakeAsync(() => {
    setup();
    mergedTree.and.returnValue(of(res([], { repertoires: [rep(1), rep(2, { pending: true })] })));
    open();
    expect(page.pendingCount()).toBe(1);
    expect(page.view()).withContext('nichts behaupten, solange etwas fehlt').toBeNull();
    tick(PENDING_POLL_MS * (PENDING_POLL_MAX + 5));
    expect(mergedTree).toHaveBeenCalledTimes(1 + PENDING_POLL_MAX);
    flush();
  }));

  it('Nachfragen: die vollständige Antwort ersetzt die unvollständige', fakeAsync(() => {
    setup();
    mergedTree.and.returnValues(of(res([mv('e4', 'e2e4')], { repertoires: [rep(1, { pending: true })] })), of(res([mv('e4', 'e2e4'), mv('d4', 'd2d4')])));
    open();
    tick(PENDING_POLL_MS); settle();
    expect(items().length).toBe(2);
    expect(page.pendingCount()).toBe(0);
  }));

  it('verlassene Seite fragt nicht weiter nach', fakeAsync(() => {
    setup();
    mergedTree.and.returnValue(of(res([], { repertoires: [rep(1, { pending: true })] })));
    open();
    fixture.destroy();
    tick(PENDING_POLL_MS * 3);
    expect(mergedTree).toHaveBeenCalledTimes(1);
  }));

  it('Ladefehler steht im Baum, „Erneut versuchen“ lädt neu', fakeAsync(() => {
    setup();
    mergedTree.and.returnValues(throwError(() => ({ status: 500 })), of(res([mv('e4', 'e2e4')])));
    open();
    expect(page.view()).toBe('error');
    expect(el().querySelector('app-load-error')).not.toBeNull();
    page.retry(); settle();
    expect(page.view()).toBe('moves');
  }));

  const views: [string, string, MergedTreeResult][] = [
    ['noRepertoires', '', res([], { repertoires: [] })],
    ['noneSelected', '', res([], { repertoires: [rep(1, { selected: false })] })],
    ['noLines', '', res([])],
    ['end', '?moves=e4', res([])],
    ['unknown', '?moves=a3', res([], { known: false })],
    ['unknownWithMoves', '?moves=a3', res([mv('e5', 'e7e5')], { known: false })],
  ];
  for (const [view, query, result] of views) {
    it(`Zustand „${view}“`, fakeAsync(() => {
      setup();
      mergedTree.and.returnValue(of(result));
      open(query);
      expect(page.view()).toBe(view as never);
      expect(el().querySelector('.tree-panel .empty-state, .tree-panel .note')).not.toBeNull();
    }));
  }

  it('Auswahl übernehmen speichert nur Abweichungen, ohne gelöschte Repertoires', fakeAsync(() => {
    setup({ color: 'w', include: [77], exclude: [88] });
    open();
    dialogOpen.and.returnValue({ afterClosed: () => of(new Set([1])) });
    page.chooseRepertoires(); settle();
    expect(save).toHaveBeenCalledOnceWith('repertoire.mergedTree', { color: 'w', include: [], exclude: [2] });
    expect(lastCall()[1].exclude).toEqual([2]);
  }));

  it('Abbrechen im Auswahlfenster ändert nichts', fakeAsync(() => {
    setup(); open();
    dialogOpen.and.returnValue({ afterClosed: () => of(undefined) });
    page.chooseRepertoires(); settle();
    expect(save).not.toHaveBeenCalled();
    expect(mergedTree).toHaveBeenCalledTimes(1);
  }));

  it('Sortierung wechselt sofort zwischen Linien und Beliebtheit, ohne neu zu laden, und bleibt gemerkt', fakeAsync(() => {
    setup();
    position = () => of({ status: 'ok', total: 10, moves: [{ san: 'd4', games: 9 }, { san: 'e4', games: 1 }] });
    open();
    const sans = () => items().map(i => i.querySelector('.child-san')!.textContent!.trim());
    const toggle = (i: number) => { el().querySelectorAll<HTMLButtonElement>('.sort mat-button-toggle button')[i].click(); settle(); };
    expect(el().querySelector('.sort')!.getAttribute('aria-label')).withContext('ohne sichtbare Beschriftung').toBe('repertoire.mergedTree.sortBy');
    expect(sans()).withContext('Vorgabe: Reihenfolge des Servers').toEqual(['e4', 'd4']);
    toggle(1);
    expect(sans()).toEqual(['d4', 'e4']);
    expect(localStorage.getItem('rh.repertoire.treeSort')).toBe('popularity');
    toggle(0);
    expect(sans()).toEqual(['e4', 'd4']);
    expect(mergedTree).toHaveBeenCalledTimes(1);
  }));

  it('gemerkte Sortierung nach Beliebtheit: ohne Statistik gilt die Reihenfolge nach Linien', fakeAsync(() => {
    localStorage.setItem('rh.repertoire.treeSort', 'popularity');
    setup();
    position = () => of({ status: 'failed', total: 0, moves: [] });
    open();
    expect(page.display.sort()).toBe('popularity');
    expect(page.shownMoves().map(m => m.san)).toEqual(['e4', 'd4']);
  }));

  const STATS = { status: 'ok', total: 1000, moves: [{ san: 'd4', games: 500 }, { san: 'c4', games: 300 }, { san: 'e4', games: 100 }, { san: 'a3', games: 9 }] };
  const sansShown = () => items().map(i => i.querySelector('.child-san')!.textContent!.trim());

  it('Datenbankzüge: auf Knopfdruck ab dem Grenzwert, nach Linien am Ende, nach Beliebtheit einsortiert, gemerkt', fakeAsync(() => {
    setup(); position = () => of(STATS); open();
    expect(sansShown()).withContext('Vorgabe aus').toEqual(['e4', 'd4']);
    el().querySelector<HTMLButtonElement>('.database-toggle')!.click(); settle();
    expect(sansShown()).withContext('a3 unter 1 %').toEqual(['e4', 'd4', 'c4']);
    expect(items()[2].classList).toContain('database-only');
    expect(items()[2].parentElement!.textContent).toContain('repertoire.tree.databaseOnly');
    page.display.setSort('popularity'); settle();
    expect(sansShown()).toEqual(['d4', 'c4', 'e4']);
    expect(localStorage.getItem('rh.repertoire.treeDatabaseMoves')).toBe('1');
    expect(mergedTree).toHaveBeenCalledTimes(1);
  }));

  it('Jeder Schalter steht dort, wo er wirkt: Symbolknöpfe mit Namen, an ist sichtbar hinterlegt', fakeAsync(() => {
    setup(); open();
    const names = (sel: string) => [...el().querySelectorAll(sel + ' button[aria-pressed]')].map(b => b.className.match(/\w+-toggle(?= |$)/)?.[0]).filter(Boolean);
    expect(names('.board-bar')).toEqual(['arrows-toggle']);
    expect(names('.path-row')).toEqual(['comments-toggle', 'engine-toggle']);
    expect(names('.view-toggles')).toEqual(['database-toggle', 'results-toggle', 'trend-toggle', 'evaluation-toggle']);
    expect(el().querySelector('.header .sort')).toBeNull();
    const toggles = [...el().querySelectorAll<HTMLButtonElement>('.board-bar [aria-pressed], .path-row [aria-pressed], .view-toggles [aria-pressed]')];
    for (const b of toggles) {
      expect(b.getAttribute('aria-label')).withContext(b.className).toMatch(/^repertoire\./);
      if (b.getAttribute('aria-pressed') !== 'true') b.click();
    }
    settle();
    const plain = getComputedStyle(el().querySelector('.board-bar')!).backgroundColor;
    for (const b of toggles) {
      expect(b.getAttribute('aria-pressed')).withContext(b.className).toBe('true');
      expect(getComputedStyle(b).backgroundColor).withContext(b.className).not.toBe(plain);
    }
    toggles.forEach(b => b.click()); settle();
    Object.keys(localStorage).filter(k => k.startsWith('rh.repertoire.tree')).forEach(k => localStorage.removeItem(k));
  }));

  it('Ziehhinweis nur, wenn ein Repertoire gewählt ist', fakeAsync(() => {
    setup(); open();
    const hint = () => el().querySelector('.drag-hint')!.textContent!.trim();
    expect(hint()).toBe('repertoire.tree.dragHint');
    const middle = (sel: string) => { const r = el().querySelector(sel)!.getBoundingClientRect(); return r.top + r.height / 2; };
    expect(Math.abs(middle('.drag-hint') - middle('.arrows-toggle'))).withContext('auf einer Höhe mit dem Schalter').toBeLessThanOrEqual(1);
    mergedTree.and.callFake((fen: string) => of({ ...answer(fen), repertoires: [] }));
    page.reload(); settle();
    expect(hint()).toBe('');
  }));

  describe('Kommentarkasten neben dem Brett', () => {
    const box = () => el().querySelector<HTMLElement>('.move-box');
    const toggle = () => { el().querySelector<HTMLButtonElement>('.comments-toggle')!.click(); settle(); };
    const own = (fen: string) => { const r = answer(fen);
      return of({ ...r, moves: r.moves.map(m => ({ ...m, own: true, ownFile: true })), repertoires: [rep(1, { writeTarget: 'w' }), rep(2)] }); };
    afterEach(() => { localStorage.removeItem('rh.repertoire.treeComments'); localStorage.removeItem('rh.board.layout'); });

    it('Vorgabe an, abschaltbar und gemerkt; in der Grundstellung fragt er nicht von selbst', fakeAsync(() => {
      setup(); open();
      const comments = () => fixture.debugElement.query(d => d.componentInstance instanceof FakeCommentsComponent)?.componentInstance as FakeCommentsComponent;
      expect(comments().lazy()).toBeTrue();
      expect(el().querySelector('.info + app-height-handle')).not.toBeNull();
      page.play('e4'); settle();
      expect(comments().lazy()).toBeFalse();
      toggle();
      expect(el().querySelector('app-height-handle')).withContext('nichts zu verteilen').toBeNull();
      expect(box()).withContext('ohne Knöpfe zum Zug ganz weg').toBeNull();
      expect(localStorage.getItem('rh.repertoire.treeComments')).toBe('0');
      toggle();
      expect(box()).not.toBeNull();
    }));

    it('steht je nach Aufteilung neben, unter dem Brett oder in der mittleren Spalte', fakeAsync(() => {
      spyOn(window, 'matchMedia').and.callFake((q: string) => ({ matches: q.includes('min-width: 900px') || q.includes('min-width: 1180px'), media: q,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
      setup(); open('?moves=e4');
      const at = () => box()!.closest('.info, .board-section, .middle')!.className;
      expect(at()).toBe('info');
      page.layouts.choose('below'); settle();
      expect(at()).toBe('board-section');
      expect(el().querySelector('app-height-handle')).toBeNull();
      page.layouts.choose('columns'); settle();
      expect(at()).toBe('middle');
    }));

    it('der Text trägt den Weiterscroll-Schatten, der Hauptknopf des Entwurfs steht auch umgebrochen rechts', fakeAsync(() => {
      setup(); open('?moves=e4');
      page.play('e5'); settle();
      const text = box()!.querySelector('.move-text')!;
      expect(text.classList).toContain('rh-scroll-hint-y');
      expect(getComputedStyle(text).backgroundImage).toContain('gradient');
      for (const width of [344, 584]) {
        box()!.style.width = `${width}px`;
        const right = (sel: string) => box()!.querySelector(sel)!.getBoundingClientRect().right;
        expect(Math.abs(right('.draft-save') - right('.draft-bar'))).withContext(`${width} px`).toBeLessThanOrEqual(1);
      }
    }));

    it('die Knöpfe zum eigenen Zug stehen darin und bleiben, wenn die Kommentare ausgeblendet sind', fakeAsync(() => {
      setup(); mergedTree.and.callFake(own); open('?moves=e4');
      expect(box()!.querySelector('.own-move')).not.toBeNull();
      expect(box()!.querySelector('.note-own')).not.toBeNull();
      expect(box()!.querySelector('.remove-own')!.getAttribute('aria-label')).toBe('repertoire.mergedTree.remove');
      toggle();
      expect(box()!.querySelector('.move-text')).toBeNull();
      expect(box()!.querySelector('.note-own')).not.toBeNull();
      expect(box()!.querySelector('.remove-own')).not.toBeNull();
    }));

    it('gleich hoch mit und ohne eigenen Zug, die Zugliste springt nicht', fakeAsync(() => {
      setup(); open();
      const empty = box()!.offsetHeight;
      mergedTree.and.callFake(own);
      page.reload(); page.play('e4'); settle();
      expect(box()!.querySelector('.note-own')).not.toBeNull();
      expect(box()!.offsetHeight).toBe(empty);
    }));

    it('ein neuer Zug ohne Kommentar sagt das, Verwerfen steht vor Speichern', fakeAsync(() => {
      setup(); open('?moves=e4');
      page.play('e5'); settle();
      expect(box()!.querySelector('.own-note')!.textContent).toBe('repertoire.mergedTree.comments.none');
      expect(getComputedStyle(box()!.querySelector('.own-note.none')!).fontSize).withContext('leise wie in den Kommentaren').toBe('13.6px');
      expect([...box()!.querySelectorAll('.draft-bar button')].map(b => b.className.match(/draft-\w+/)![0])).toEqual(['draft-note', 'draft-discard', 'draft-save']);
    }));
  });

  it('Siege und Remis: Vorgabe an, abschaltbar und gemerkt', fakeAsync(() => {
    localStorage.removeItem('rh.repertoire.treeResults');
    setup(); position = () => of({ ...STATS, moves: [{ san: 'd4', games: 500, white: 200, draws: 200, black: 100 }] }); open();
    const bars = () => el().querySelectorAll('.child-results').length;
    expect(bars()).toBe(1);
    el().querySelector<HTMLButtonElement>('.results-toggle')!.click(); settle();
    expect(bars()).toBe(0);
    expect(localStorage.getItem('rh.repertoire.treeResults')).toBe('0');
    localStorage.removeItem('rh.repertoire.treeResults');
  }));

  it('Trend: Vorgabe an, erscheint unter dem Zug, abschaltbar und gemerkt', fakeAsync(() => {
    localStorage.removeItem('rh.repertoire.treeTrend');
    setup(); position = () => of({ ...STATS, total: 1000, moves: [{ san: 'd4', games: 190 }, { san: 'e4', games: 500 }] });
    recentPosition.and.returnValue(of({ status: 'ok', total: 100, moves: [{ san: 'd4', games: 28 }, { san: 'e4', games: 51 }] }));
    open(); tick(600); settle();
    const trends = () => [...el().querySelectorAll('.child-trend')].map(t => t.textContent!.trim().charAt(0));
    expect(trends()).toEqual(['↑']);
    expect(page.trends().get('d4')).toEqual({ from: 19, to: 28 });
    el().querySelector<HTMLButtonElement>('.trend-toggle')!.click(); settle();
    expect(trends()).toEqual([]);
    expect(localStorage.getItem('rh.repertoire.treeTrend')).toBe('0');
    recentPosition.calls.reset();
    page.onBoardMove({ from: 'e2', to: 'e4', san: 'e4' } as UserBoardMove); settle(); tick(1000);
    expect(recentPosition).not.toHaveBeenCalled();
    localStorage.removeItem('rh.repertoire.treeTrend');
  }));

  it('Zeichen aus den Repertoires stehen gleich mit der Liste am Zug, auch in der Grundstellung', fakeAsync(() => {
    setup(); mergedTree.and.callFake((fen: string) => {
      const r = answer(fen);
      return of({ ...r, moves: r.moves.map((m, i) => (i ? m : { ...m, marks: [{ sign: '!', evaluation: '=', repertoireIds: [1] }] })) });
    });
    open();
    expect([...items()].map(i => i.querySelector('.child-san')!.textContent)).toEqual(['e4!', 'd4']);
    items()[0].click(); settle();
    expect(items()[0].querySelector('.child-san')!.textContent).toBe('c5!');
    expect(el().querySelector('.child-judgement')!.textContent).toBe('=');
    expect(el().querySelector('app-tree-move-row .move:last-child')!.textContent).toBe('e4! =');
    page.reload(); settle();
    expect(clearNotes).toHaveBeenCalledTimes(1);
  }));

  it('Bewertung: Vorgabe aus, fragt je Stellung einmal, abschaltbar und gemerkt', fakeAsync(() => {
    localStorage.removeItem('rh.repertoire.treeEvaluation');
    setup(); open();
    expect(lookup).not.toHaveBeenCalled();
    el().querySelector<HTMLButtonElement>('.evaluation-toggle')!.click(); settle(); tick(1000); settle();
    expect(localStorage.getItem('rh.repertoire.treeEvaluation')).toBe('1');
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.calls.mostRecent().args[0].length).toBe(2);
    expect(el().querySelectorAll('.child-eval').length).toBe(2);
    page.display.toggleArrows(); page.display.setSort('popularity'); settle(); tick(1000);
    expect(lookup).toHaveBeenCalledTimes(1);
    page.onBoardMove({ from: 'e2', to: 'e4', san: 'e4' } as UserBoardMove); settle(); tick(1000); settle();
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(page.evaluations()!.get('c5')!.cp).toBe(20);
    page.display.toggleEvaluation(); settle();
    expect(el().querySelector('.child-eval')).toBeNull();
    expect(localStorage.getItem('rh.repertoire.treeEvaluation')).toBe('0');
    localStorage.removeItem('rh.repertoire.treeEvaluation');
    localStorage.removeItem('rh.repertoire.treeSort');
  }));

  it('Sortierung nach Bewertung: schaltet sie ein, bester Zug für die Seite am Zug oben, ohne Bewertungen wieder nach Linien', fakeAsync(() => {
    localStorage.removeItem('rh.repertoire.treeEvaluation');
    setup();
    // Nach 1.d4 steht Weiß besser als nach 1.e4; die Werte gelten aus Sicht von Weiß
    lookup.and.callFake((fens: string[]) => of(fens.map((fen, i) => ({ fen, cp: 10 + 50 * i, depth: 30, source: 'analysis' }))));
    open();
    const before = page.shownMoves().map(m => m.san);
    el().querySelectorAll<HTMLButtonElement>('.sort mat-button-toggle button')[2].click(); settle(); tick(1000); settle();
    expect(page.display.evaluationOn()).toBeTrue();
    expect(localStorage.getItem('rh.repertoire.treeSort')).toBe('evaluation');
    expect(items().map(i => i.querySelector('.child-san')!.textContent!.trim())).toEqual([...before].reverse());
    expect(lookup).withContext('Umsortieren fragt nicht neu').toHaveBeenCalledTimes(1);
    page.onBoardMove({ from: 'e2', to: 'e4', san: 'e4' } as UserBoardMove); settle(); tick(1000); settle();
    const values = page.shownMoves().map(m => page.evaluations()!.get(m.san)!.cp!);
    expect(values).withContext('Schwarz am Zug: kleinster Wert zuerst').toEqual([...values].sort((a, b) => a - b));
    page.display.toggleEvaluation(); settle();
    expect(page.display.sort()).toBe('lines');
    localStorage.removeItem('rh.repertoire.treeEvaluation');
    localStorage.removeItem('rh.repertoire.treeSort');
  }));

  describe('Zeichen und Kommentar', () => {
    const closeWith = (note: unknown) => dialogOpen.and.returnValue({ afterClosed: () => of(note) });
    const target = (over: Partial<MergedTreeMove>) => (fen: string) => {
      const r = answer(fen);
      return of({ ...r, moves: r.moves.map(m => ({ ...m, ...over })), repertoires: [rep(1, { writeTarget: 'w' }), rep(2)] });
    };

    it('am Entwurf: steht am Zug und geht mit dem Speichern hinaus; Verwerfen vergisst sie', fakeAsync(() => {
      setup(); mergedTree.and.callFake(target({}));
      open('?moves=e4');
      page.play('e5'); settle();
      closeWith({ sign: '!?', evaluation: '=', comment: 'Idee' });
      el().querySelector<HTMLButtonElement>('button.draft-note')!.click(); settle();
      expect(el().querySelector('.move-text .own-note')!.textContent).toBe('!? = Idee');
      expect(el().querySelector('.move-text .own-note')!.classList).not.toContain('none');
      expect(el().querySelector('.move.draft')!.textContent).toBe('e5!? =');
      page.discardDraft(); settle();
      page.play('e5'); settle();
      expect(page.draftNote()).toBeNull();
      page.editNote(); settle();
      page.play('Nf3'); settle();
      expect(page.draftNote()).toBeNull();
      page.saveDraft(); settle();
      expect(saveOwnLine.calls.mostRecent().args[1]).toEqual({ moves: ['e4', 'e5', 'Nf3'], color: 'w',
        notes: [{ ply: 2, sign: '!?', evaluation: '=', comment: 'Idee' }] });
    }));

    it('am gespeicherten eigenen Zug: zeigt den Stand des Servers und schreibt nur eine Änderung', fakeAsync(() => {
      setup(); mergedTree.and.callFake(target({ own: true, ownFile: true }));
      ownLineNote.and.returnValue(of({ sign: '!', evaluation: null, comment: null }));
      open('?moves=e4');
      closeWith({ sign: '!', evaluation: null, comment: null });
      el().querySelector<HTMLButtonElement>('.note-own')!.click(); settle();
      expect(ownLineNote).toHaveBeenCalledWith(1, ['e4'], 'w');
      expect(dialogOpen.calls.mostRecent().args[1].data).toEqual({ san: 'e4', note: { sign: '!', evaluation: null, comment: null } });
      expect(setOwnLineNote).not.toHaveBeenCalled();
      const before = mergedTree.calls.count();
      closeWith({ sign: null, evaluation: null, comment: 'Raum' });
      page.editNote(); settle();
      expect(setOwnLineNote).toHaveBeenCalledOnceWith(1, { moves: ['e4'], color: 'w', note: { sign: null, evaluation: null, comment: 'Raum' } });
      expect(mergedTree.calls.count()).toBeGreaterThan(before);
      expect(clearNotes).toHaveBeenCalled();
    }));

    it('nach dem Speichern bleiben Zeichen und Bewertung am Zug, auch am ersten: im Zugpfad und in der Liste davor', fakeAsync(() => {
      setup(); mergedTree.and.callFake((fen: string) => target({ own: true, ownFile: true })(fen).pipe(map(r => ({
        ...r, moves: r.moves.map(m => (m.san === 'e4' ? { ...m, marks: [{ sign: '!?', evaluation: '±', repertoireIds: [1] }] } : m)) }))));
      ownLineNote.and.callFake((_id: number, moves: string[]) => of(moves.join() === 'e4' ? { sign: '!?', evaluation: '±', comment: null } : {}));
      open('?moves=e4');
      expect(el().querySelector('app-tree-move-row .move:last-child')!.textContent).toBe('e4!? ±');
      page.back(); settle();
      expect([...items()].map(i => i.querySelector('.child-san')!.textContent)).toEqual(['e4!?', 'd4']);
      expect(el().querySelector('.child-judgement')!.textContent).toBe('±');
      const asked = ownLineNote.calls.count();
      page.play('e4'); settle();
      expect(ownLineNote.calls.count()).toBe(asked);
      page.reload(); settle();
      expect(ownLineNote.calls.count()).toBe(asked + 1);
    }));

    it('der Zugpfad zeigt an jedem Zug die Zeichen: eigene mit einer Anfrage, die der Kurse wie in der Liste', fakeAsync(() => {
      setup(); mergedTree.and.callFake(target({ own: true, ownFile: true }));
      ownLineNote.and.returnValue(of({ sign: '?', evaluation: '−+', path: [{ ply: 1, sign: '!?' }, { ply: 2, sign: '?', evaluation: '−+' }] }));
      open('?moves=e4,c5');
      const crumbs = () => [...el().querySelectorAll('app-tree-move-row .move')].slice(1).map(c => c.textContent);
      expect(crumbs()).toEqual(['e4!?', 'c5? −+']);
      expect(ownLineNote).toHaveBeenCalledTimes(1);
      const listed = (marks: MergedTreeMark[]) => {
        mergedTree.and.callFake((fen: string) => target({ own: true, ownFile: true, marks })(fen));
        page.reload(); page.back(); settle(); page.play('c5'); settle();
      };
      listed([{ sign: '!', evaluation: '=', repertoireIds: [2] }]);
      expect(crumbs()[1]).toBe('c5! =');
      listed([{ sign: '!', repertoireIds: [1] }, { sign: '?', repertoireIds: [2] }]);
      expect(crumbs()[1]).toBe('c5');
    }));

    it('beim Durchklicken kennen die Listen die Zeichen schon: keine Anfrage je Zug', fakeAsync(() => {
      setup(); mergedTree.and.callFake(target({ own: true, ownFile: true, marks: [{ sign: '!', repertoireIds: [1] }] }));
      open();
      page.play('e4'); settle(); page.play('c5'); settle();
      expect(el().querySelector('app-tree-move-row .move:last-child')!.textContent).toBe('c5!');
      expect(ownLineNote).not.toHaveBeenCalled();
    }));

    it('an einem Kurszug: in die Ergänzungen des Repertoires; bei mehreren wählt man, geteilte und umgestellte nehmen nichts auf', fakeAsync(() => {
      const from = (...ids: number[]) => ids.map(id => ({ id, lineCount: 1, transposition: id === 5 }));
      const tree = (ids: number[]) => mergedTree.and.callFake((fen: string) => { const r = answer(fen);
        return of({ ...r, moves: r.moves.map(m => ({ ...m, own: false, ownFile: false, repertoires: from(...ids) })),
          repertoires: [rep(1), rep(2), rep(3, { shared: true }), rep(4, { prep: true }), rep(5)] }); });
      setup(); tree([1, 3, 4, 5]);
      ownLineNote.and.returnValue(of({}));
      open('?moves=e4');
      expect(el().querySelector('.note-own')).toBeNull();
      page.editNote(); settle();
      expect(ownLineNote).not.toHaveBeenCalled();
      closeWith({ sign: null, evaluation: null, comment: 'Raum' });
      el().querySelector<HTMLButtonElement>('.note-course')!.click(); settle();
      expect(ownLineNote).toHaveBeenCalledWith(1, ['e4'], 'w', true);
      expect(setOwnLineNote).toHaveBeenCalledOnceWith(1, { moves: ['e4'], color: 'w', note: { sign: null, evaluation: null, comment: 'Raum' }, supplement: true });

      tree([1, 2]); page.reload(); page.back(); settle(); page.play('e4'); settle();
      el().querySelector<HTMLButtonElement>('.note-course')!.click(); settle();
      const items = [...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-item')];
      expect(items.length).toBe(2);
      items[1].click(); settle();
      expect(setOwnLineNote.calls.mostRecent().args[0]).toBe(2);

      tree([3, 4, 5]); page.reload(); page.back(); settle(); page.play('e4'); settle();
      expect(el().querySelector('.note-course')).toBeNull();
    }));
  });

  describe('Engine-Ansicht', () => {
    const panel = () => el().querySelector('app-live-engine-panel');
    const rate = (fen: string, pvUci: string[]) => {
      engineState.next({ fen, depth: 21, nodes: 1, lines: [{ multipv: 1, scoreType: 'cp', score: 30, pvUci }] }); settle();
    };
    beforeEach(() => localStorage.removeItem('rh.repertoire.treeEngine'));
    afterEach(() => { localStorage.removeItem('rh.repertoire.treeEngine'); localStorage.removeItem('rh.repertoire.treeEvaluation'); });

    it('Vorgabe aus, zuschaltbar und gemerkt; folgt dem Brett und zeigt den besten Zug als Pfeil', fakeAsync(() => {
      setup(); open();
      expect(panel()).toBeNull();
      expect(liveEngine.analyze).not.toHaveBeenCalled();
      el().querySelector<HTMLButtonElement>('.engine-toggle')!.click(); settle();
      expect(panel()).not.toBeNull();
      expect(localStorage.getItem('rh.repertoire.treeEngine')).toBe('1');
      rate(page.fen(), ['e2e4', 'c7c5']);
      expect(page.arrows()).toEqual([{ from: 'e2', to: 'e4', brush: 'blue' }]);
      page.play('e4'); settle();
      expect(liveEngine.analyze.calls.mostRecent().args[0]).toBe(page.fen());
      expect(page.arrows()).toEqual([]);
      panel()!.querySelector<HTMLButtonElement>('.close')!.click(); settle();
      expect(panel()).toBeNull();
      expect(liveEngine.destroy).toHaveBeenCalled();
      expect(localStorage.getItem('rh.repertoire.treeEngine')).toBe('0');
    }));

    it('ein Zug der Linie führt im Baum bis dorthin; Entwurf ist erst, was er nicht kennt', fakeAsync(() => {
      localStorage.setItem('rh.repertoire.treeEngine', '1');
      setup(); open();
      rate(page.fen(), ['e2e4', 'c7c5', 'g1f3']);
      const moves = el().querySelectorAll<HTMLButtonElement>('app-engine-line .mv');
      moves[2].click(); settle();
      expect(url()).toContain('moves=e4,c5,Nf3');
      expect(page.draft()!.knownUntil).toBe(2);
      expect(page.draft()!.newMoves.length).toBe(1);
    }));

    it('beim Verlassen endet sie, und die Bewertung der Züge fragt weiter nur den Server', fakeAsync(() => {
      localStorage.setItem('rh.repertoire.treeEngine', '1');
      localStorage.setItem('rh.repertoire.treeEvaluation', '1');
      setup(); open(); tick(1000); settle();
      expect(page.evaluations()!.get('e4')!.cp).toBe(20);
      harness.navigateByUrl('/other'); settle();
      expect(liveEngine.destroy).toHaveBeenCalled();
    }));

    it('am Handy steht sie über der Zugliste und hält in den anderen Reitern an', fakeAsync(() => {
      localStorage.setItem('rh.repertoire.treeEngine', '1');
      setup(); narrow.set(true); open();
      expect(panel()!.closest('app-board-engine-panel')!.nextElementSibling!.classList).toContain('tree-panel');
      liveEngine.stop.calls.reset();
      page.tab.set('options'); settle();
      expect(panel()).toBeNull();
      expect(liveEngine.stop).toHaveBeenCalled();
      el().querySelector<HTMLButtonElement>('.engine-toggle')!.click(); settle();
      expect(page.engine.on()).toBeFalse();
    }));
  });

  it('ein Datenbankzug in der Liste oder auf dem Brett wird Entwurf', fakeAsync(() => {
    setup(); position = () => of(STATS); open();
    const c4 = { from: 'c2', to: 'c4', san: 'c4', fen: 'x' } as UserBoardMove;
    page.display.toggleDatabaseMoves(); settle();
    page.onBoardMove(c4); settle();
    expect(url()).toContain('moves=c4');
    page.back(); settle();
    items()[2].click(); settle();
    expect(url()).toContain('moves=c4');
    expect(page.draft()!.newMoves).toEqual(['c4']);
  }));

  it('ohne ausgewähltes Repertoire keine Datenbankzüge', fakeAsync(() => {
    localStorage.setItem('rh.repertoire.treeDatabaseMoves', '1');
    setup(); position = () => of(STATS);
    mergedTree.and.returnValue(of(res([], { repertoires: [rep(1, { selected: false })] })));
    open('');
    page.scope.set({ color: 'w', include: [], exclude: [1] }); settle();
    expect(items().length).toBe(0);
  }));

  it('⚙ speichert die neue Statistik-Auswahl und lädt nur die Statistik neu', fakeAsync(() => {
    setup(); const calls = jasmine.createSpy('position').and.callFake(() => of(STATS)); position = calls; open();
    const next = { source: 'online', database: 'lichess', ratings: [1800, 2000], speeds: ['blitz'], thresholdPercent: 5 };
    dialogOpen.and.returnValue({ afterClosed: () => { settings = () => next; return of(next); } });
    el().querySelector<HTMLButtonElement>('.pop-settings')!.click(); settle();
    const entry = document.querySelector<HTMLButtonElement>('.mat-mdc-menu-panel .stats-open')!;
    expect(entry.textContent).withContext('nennt die Quelle').toContain('repertoire.tree.popFrom');
    expect(el().querySelector('.pop-source')).withContext('keine eigene Zeile').toBeNull();
    entry.click(); settle();
    expect(JSON.parse(localStorage.getItem('rookhub_explorer_settings')!)).toEqual(next);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(mergedTree).toHaveBeenCalledTimes(1);
    el().querySelector<HTMLButtonElement>('.pop-settings')!.click(); settle();
    expect(document.querySelector('.mat-mdc-menu-panel .pop-filter')!.textContent).toBe('repertoire.holes.summary.elo · repertoire.holes.speed.blitz');
  }));

  it('⚙ abgebrochen ändert nichts', fakeAsync(() => {
    setup(); const calls = jasmine.createSpy('position').and.callFake(() => of(STATS)); position = calls; open();
    dialogOpen.and.returnValue({ afterClosed: () => of(undefined) });
    page.chooseStatistics(); settle();
    expect(localStorage.getItem('rookhub_explorer_settings')).toBeNull();
    expect(calls).toHaveBeenCalledTimes(1);
  }));

  /** Öffnet „Ab hier trainieren“ (falls nötig) und liefert den Eintrag dieser Art. */
  function modeItem(mode: 'lines' | 'positions'): HTMLButtonElement | null {
    if (!document.querySelector('.mat-mdc-menu-panel')) {
      const trigger = el().querySelector<HTMLButtonElement>('.train-here');
      if (!trigger) return null;
      trigger.click(); settle();
    }
    return document.querySelector<HTMLButtonElement>(`.mat-mdc-menu-panel .train-${mode}`);
  }
  const repeatButton = () => modeItem('lines');
  const menuModes = () => { modeItem('positions');
    return [...document.querySelectorAll('.mat-mdc-menu-panel button')].map(b => b.classList.contains('train-lines') ? 'lines' : 'positions'); };
  const withLines = (...counts: number[]) => () =>
    of(res([mv('e4', 'e2e4')], { repertoires: counts.map((mainlineCount, i) => rep(i + 1, { mainlineCount })) }));
  /** Navigationen erst ab hier mitschreiben: die Seite selbst navigiert auch. */
  const spyNavigate = () => spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

  it('„Linien wiederholen“: ein Repertoire mit Linien startet den Trainer direkt, mit Stellung, Farbe und Zugpfad', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(0, 4));
    open('?moves=e4&color=b');
    const navigate = spyNavigate();
    repeatButton()!.click(); settle();
    expect(dialogOpen).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledOnceWith(['/repertoires', 2, 'train'],
      { queryParams: { position: page.fen(), color: 'b', next: null, moves: 'e4' } });
  }));

  it('„Linien wiederholen“: an der Grundstellung ohne Zugpfad', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(3));
    open();
    const navigate = spyNavigate();
    repeatButton()!.click();
    expect(navigate.calls.mostRecent().args[1]!.queryParams!['moves']).toBeNull();
  }));

  it('„Linien wiederholen“: bei mehreren wählt man, das gewählte zuerst, die übrigen in „next“', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(12, 3, 0, 1));
    open('?moves=e4');
    const navigate = spyNavigate();
    dialogOpen.and.returnValue({ afterClosed: () => of(2) });
    repeatButton()!.click(); settle();
    expect(dialogOpen.calls.mostRecent().args[1].data.map((r: MergedTreeRepertoire) => r.id)).toEqual([1, 2, 4]);
    expect(navigate.calls.mostRecent().args[0]).toEqual(['/repertoires', 2, 'train']);
    expect(navigate.calls.mostRecent().args[1]!.queryParams!['next']).toBe('1,4');
  }));

  it('„Linien wiederholen“: Abbrechen in der Auswahl bleibt im Baum', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(2, 2));
    open();
    const navigate = spyNavigate();
    dialogOpen.and.returnValue({ afterClosed: () => of(undefined) });
    repeatButton()!.click(); settle();
    expect(navigate).not.toHaveBeenCalled();
  }));

  it('ohne Hauptlinie oder ohne gewähltes Repertoire gibt es den Knopf nicht', fakeAsync(() => {
    setup();
    mergedTree.and.returnValue(of(res([mv('e4', 'e2e4')], { repertoires: [rep(1), rep(2, { selected: false, mainlineCount: 5 })] })));
    open();
    expect(repeatButton()).toBeNull();
  }));

  it('während die neue Stellung lädt, gelten die alten Zahlen nicht', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(4));
    open();
    expect(repeatButton()).not.toBeNull();
    const slow = new Subject<MergedTreeResult>();
    mergedTree.and.returnValue(slow);
    page.play('e4'); settle();
    const navigate = spyNavigate();
    expect(repeatButton()).toBeNull();
    page.repeatLines();
    expect(navigate).not.toHaveBeenCalled();
    slow.next(res([], { repertoires: [rep(1, { mainlineCount: 2 })] })); settle();
    expect(repeatButton()).not.toBeNull();
  }));

  it('„Ab hier trainieren“ bietet beide Arten, die zuletzt benutzte vorn', fakeAsync(() => {
    setup();
    mergedTree.and.callFake(withLines(4));
    open('?moves=e4&color=b');
    expect(menuModes()).toEqual(['positions', 'lines']);
    spyNavigate();
    modeItem('lines')!.click(); settle();
    expect(localStorage.getItem('rh.repertoire.treeTrainMode')).toBe('lines');
    expect(menuModes()).toEqual(['lines', 'positions']);
  }));

  it('„Stellungen üben“ öffnet die Übungsseite mit Zugpfad und Farbe', fakeAsync(() => {
    setup(); open('?moves=e4&color=b');
    expect(menuModes()).withContext('keine Hauptlinie: nur diese Art').toEqual(['positions']);
    const navigate = spyNavigate();
    modeItem('positions')!.click(); settle();
    expect(navigate).toHaveBeenCalledOnceWith(['/repertoires/tree/train'], { queryParams: { moves: 'e4', color: 'b' } });
  }));

  it('ohne übbaren Zug bleibt nur „Linien wiederholen“, ohne beides fehlt der Knopf', fakeAsync(() => {
    setup();
    mergedTree.and.returnValue(of(res([mv('e4', 'e2e4', { variationOnly: true })], { repertoires: [rep(1, { mainlineCount: 2 })] })));
    open();
    expect(menuModes()).toEqual(['lines']);
  }));

  it('am Ende des Baums ohne Hauptlinie gibt es „Ab hier trainieren“ nicht', fakeAsync(() => {
    setup();
    mergedTree.and.returnValue(of(res([])));
    open('?moves=e4');
    expect(el().querySelector('.train-here')).toBeNull();
  }));

  it('„Linien dieser Stellung“ erst nach dem ersten Zug', fakeAsync(() => {
    setup(); open();
    expect(el().querySelector('app-position-repertoires')).toBeNull();
    page.play('e4'); settle();
    expect(el().querySelector('app-position-repertoires')).not.toBeNull();
  }));

  it('Speichern: ein Doppelklick speichert einmal; wechselt inzwischen die Farbe, bleibt nichts hängen', fakeAsync(() => {
    setup(); withTarget(); open();
    const slow = new Subject<unknown>();
    saveOwnLine.and.returnValue(slow);
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.saveDraft(); page.saveDraft();
    expect(saveOwnLine).toHaveBeenCalledTimes(1);
    page.setColor('b'); settle();
    slow.next({ result: 'added', lineKey: 'k' }); slow.complete(); settle();
    expect(page.saveBusy()).toBeFalse();
    expect(page.scope()!.color).toBe('b');
  }));

  it('ohne Ziel: ändert sich die Farbe während der Wahl, wird nicht gespeichert', fakeAsync(() => {
    setup(); open();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    const chosen = new Subject<number>();
    dialogOpen.and.returnValue({ afterClosed: () => chosen });
    page.saveDraft(); settle();
    page.setColor('b'); settle();
    chosen.next(2); chosen.complete(); settle();
    expect(saveOwnLine).not.toHaveBeenCalled();
  }));

  /** Rep 1 ist Schreibziel; `own`/`ownFile` stehen an den Zügen der Grundstellung. */
  const withOwn = (ownFile: boolean, own = ownFile) => mergedTree.and.callFake((fen: string) => of(res(
    fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4', { own, ownFile })] : [], { repertoires: [rep(1, { writeTarget: 'w' }), rep(2)] })));
  const removeButton = () => el().querySelector<HTMLButtonElement>('.remove-own');

  it('„Entfernen“: die Rückfrage nennt den Zug bei Figurensymbolen mit Buchstaben', fakeAsync(() => {
    setSanNotation('figurine');
    setup();
    mergedTree.and.callFake((fen: string) => of(res(fen.includes('PPPPPPPP') ? [mv('Nf3', 'g1f3', { own: true, ownFile: true })] : [],
      { repertoires: [rep(1, { writeTarget: 'w' }), rep(2)] })));
    open('?moves=Nf3');
    removeButton()!.click(); settle();
    expect(ask.calls.mostRecent().args[1].san).toBe('Nf3');
    setSanNotation('language');
  }));

  it('„Entfernen“: auch beim Öffnen aus der Adresse, mit Probelauf, Rückfrage, Schritt zurück und „Rückgängig“', fakeAsync(() => {
    setup(); withOwn(true); open('?moves=e4');
    mergedTree.calls.reset();
    removeButton()!.click(); settle();
    const body = { moves: ['e4'], color: 'w' };
    expect(removeOwnLine.calls.allArgs()).toEqual([[1, body, { dryRun: true }], [1, body]]);
    expect(ask.calls.mostRecent().args[0]).toBe('repertoire.mergedTree.removeAsk');
    expect(ask.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ count: 3 }));
    expect(url()).toBe('/repertoires/tree?color=w');
    expect(mergedTree).withContext('gemerkte Antworten sind überholt').toHaveBeenCalled();
    expect(show.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ action: 'common.undo' }));
    mergedTree.calls.reset();
    undo.next(); settle();
    expect(restoreOwnLines).toHaveBeenCalledOnceWith(1, UNDO);
    expect(mergedTree).toHaveBeenCalled();
  }));

  it('„Entfernen“: Nein in der Rückfrage löscht nichts', fakeAsync(() => {
    setup(); withOwn(true); open('?moves=e4');
    ask.and.returnValue(of(false));
    removeButton()!.click(); settle();
    expect(removeOwnLine).toHaveBeenCalledTimes(1);
    expect(page.removal.busy()).toBeFalse();
    expect(url()).toContain('moves=e4');
  }));

  it('„Entfernen“: ein später Probelauf nach dem Weitergehen fragt nicht mehr', fakeAsync(() => {
    setup(); withOwn(true); open('?moves=e4');
    const slow = new Subject<unknown>();
    removeOwnLine.and.returnValue(slow);
    removeButton()!.click(); removeButton()!.click();
    expect(removeOwnLine).toHaveBeenCalledTimes(1);
    page.back(); settle();
    slow.next({ removedLines: 1 }); slow.complete(); settle();
    expect(ask).not.toHaveBeenCalled();
    expect(page.removal.busy()).toBeFalse();
  }));

  it('„Entfernen“: not_own_line und „Rückgängig“ mit changed_since melden sich', fakeAsync(() => {
    setup(); withOwn(true); open('?moves=e4');
    restoreOwnLines.and.returnValue(throwError(() => ({ status: 409, error: { code: 'changed_since' } })));
    removeButton()!.click(); settle();
    undo.next(); settle();
    expect(warn).toHaveBeenCalledTimes(1);
    page.play('e4'); settle();
    removeOwnLine.and.returnValue(throwError(() => ({ status: 409, error: { code: 'not_own_line' } })));
    removeButton()!.click(); settle();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(url()).toContain('moves=e4');
  }));

  it('Zug nur aus einer hochgeladenen Datei des Ziels: kein Knopf, ein Hinweis erklärt es', fakeAsync(() => {
    setup(); withOwn(false); open('?moves=e4');
    expect(removeButton()).toBeNull();
    expect(el().querySelector('.uploaded-only')!.textContent).toContain('repertoire.mergedTree.uploadedOnly');
    page.back(); settle();
    expect(el().querySelector('.uploaded-only')).withContext('Grundstellung').toBeNull();
  }));

  it('hochgeladener Zug eines normalen Ziels (own ohne ownFile): kein Knopf, der Hinweis', fakeAsync(() => {
    setup(); withOwn(false, true); open('?moves=e4');
    expect(removeButton()).toBeNull();
    expect(el().querySelector('.uploaded-only')).not.toBeNull();
  }));

  /** Rep 1 ist Schreibziel mit eigenem d4; e4 (Rep 2) und c4 sind Kurszüge. */
  const withDisplaced = () => mergedTree.and.callFake((fen: string) => of(res(
    fen.includes('PPPPPPPP') ? [
      mv('e4', 'e2e4', { lineCount: 9, repertoires: [{ id: 2, lineCount: 9, transposition: false }] }),
      mv('d4', 'd2d4', { own: true, ownFile: true }),
      mv('c4', 'c2c4', { lineCount: 1 }),
    ] : [], { repertoires: [rep(1, { writeTarget: 'w' }), rep(2)] })));
  const sanList = () => items().map(i => i.querySelector('.child-san')!.textContent!.trim());
  const playAlso = () => [...el().querySelectorAll<HTMLButtonElement>('.play-also')];

  it('verdrängte Kurszüge stehen leiser unter dem eigenen, mit Herkunft und „Auch spielen“; Pfeile nur für eigene', fakeAsync(() => {
    setup(); withDisplaced(); open();
    expect(sanList()).toEqual(['d4', 'e4', 'c4']);
    expect(items().map(i => i.classList.contains('displaced'))).toEqual([false, true, true]);
    expect(playAlso().length).toBe(2);
    expect(playAlso()[0].closest('.child-item')).withContext('kein Knopf im Knopf').toBeNull();
    expect(playAlso()[0].closest('.child-origin')!.textContent).toContain('Rep 2');
    expect(playAlso()[0].getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    page.display.toggleArrows(); settle();
    expect(page.arrows().map(a => a.to)).toEqual(['d4']);
    page.display.toggleArrows();
  }));

  it('Sortierung: verdrängte Züge auch nach Beliebtheit hinter den eigenen, untereinander sortiert', fakeAsync(() => {
    setup(); withDisplaced();
    position = () => of({ status: 'ok', total: 1000, moves: [{ san: 'c4', games: 500 }, { san: 'e4', games: 300 }, { san: 'd4', games: 100 }, { san: 'a3', games: 90 }] });
    open();
    page.display.toggleDatabaseMoves(); settle();
    expect(sanList()).withContext('nach Linien: Datenbankzug am Ende').toEqual(['d4', 'e4', 'c4', 'a3']);
    page.display.setSort('popularity'); settle();
    expect(sanList()).toEqual(['d4', 'a3', 'c4', 'e4']);
    page.display.toggleDatabaseMoves(); page.display.setSort('lines');
  }));

  it('„Auch spielen“ speichert den Pfad samt Zug ins Schreibziel, einmal je Klickfolge, und lädt neu', fakeAsync(() => {
    setup(); withDisplaced(); open();
    const slow = new Subject<unknown>();
    saveOwnLine.and.returnValue(slow);
    playAlso()[0].click(); playAlso()[0].click(); playAlso()[1].click(); settle();
    expect(saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: ['e4'], color: 'w' });
    expect(playAlso().every(b => b.disabled)).toBeTrue();
    expect(url()).withContext('der Knopf spielt den Zug nicht').not.toContain('moves=');
    mergedTree.calls.reset();
    slow.next({ result: 'added', lineKey: 'k' }); slow.complete(); settle();
    expect(mergedTree).toHaveBeenCalled();
    expect(quick.calls.mostRecent().args[0]).toBe('repertoire.mergedTree.saved');
    expect(playAlso()[0].disabled).toBeFalse();
  }));

  it('„Auch spielen“ scheitert: der Zug bleibt Alternative, eine Meldung erscheint', fakeAsync(() => {
    setup(); withDisplaced(); open();
    saveOwnLine.and.returnValue(throwError(() => ({ status: 500 })));
    playAlso()[0].click(); settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(sanList()).toEqual(['d4', 'e4', 'c4']);
    expect(playAlso()[0].disabled).toBeFalse();
  }));

  it('Gegnerzüge und ein Ziel ohne eigenen Zug: nichts wird verdrängt', fakeAsync(() => {
    setup(); withDisplaced(); open('?color=b');
    expect(sanList()).withContext('Gegnerstellung').toEqual(['e4', 'd4', 'c4']);
    expect(playAlso()).toEqual([]);
  }));

  it('leeres Ziel: die Kurszüge bleiben gleichrangig', fakeAsync(() => {
    setup(); withTarget(); open();
    expect(el().querySelector('.child-item.displaced')).toBeNull();
    expect(playAlso()).toEqual([]);
  }));

  it('Verlassen mit Entwurf fragt; Züge auf der Seite und Verlassen ohne Entwurf nicht', fakeAsync(() => {
    setup(); withTarget(); open();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    page.back(); settle();
    expect(ask).not.toHaveBeenCalled();
    const unload = new Event('beforeunload', { cancelable: true });
    page.onBeforeUnload(unload as BeforeUnloadEvent);
    expect(unload.defaultPrevented).toBeTrue();
    ask.and.returnValue(of(false));
    TestBed.inject(Router).navigateByUrl('/other'); settle();
    expect(ask.calls.mostRecent().args[0]).toBe('repertoire.mergedTree.leaveAsk');
    expect(url()).toContain('/repertoires/tree');
    page.discardDraft(); settle();
    ask.calls.reset();
    TestBed.inject(Router).navigateByUrl('/other'); settle();
    expect(ask).not.toHaveBeenCalled();
    expect(url()).toBe('/other');
  }));

  it('Verlassen fragt auch, wenn der Entwurf zur anderen Farbe gehört', fakeAsync(() => {
    setup(); withTarget(); open();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.setColor('b'); settle();
    expect(page.draft()).toBeNull();
    expect(unloadAsks()).toBeTrue();
    ask.and.returnValue(of(false));
    leave();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(url()).toContain('/repertoires/tree');
  }));

  it('„Auch spielen“: Verlassen bricht das Speichern nicht ab, Erfolg und Fehler melden sich', fakeAsync(() => {
    setup(); withDisplaced(); open();
    for (const fails of [false, true]) {
      const slow = new Subject<unknown>();
      saveOwnLine.and.returnValue(slow);
      playAlso()[0].click();
      leave();
      expect(slow.observed).withContext('läuft weiter').toBeTrue();
      mergedTree.calls.reset();
      if (fails) slow.error({ status: 500 }); else { slow.next({ result: 'added', lineKey: 'k' }); slow.complete(); }
      settle();
      expect(mergedTree).withContext('die verlassene Seite lädt nichts').not.toHaveBeenCalled();
      if (!fails) { harness.navigateByUrl('/repertoires/tree', MergedTreeComponent).then(c => (page = c)); settle(); }
    }
    expect(quick).toHaveBeenCalledOnceWith('repertoire.mergedTree.saved');
    expect(warn).toHaveBeenCalledTimes(1);
  }));

  it('„Schreiben in“: Verlassen bricht das Setzen des Ziels nicht ab, ein Fehler meldet sich', fakeAsync(() => {
    setup(); open();
    const slow = new Subject<unknown>();
    setWriteTarget.and.returnValue(slow);
    dialogOpen.and.returnValue({ afterClosed: () => of(2) });
    page.chooseTarget(); settle();
    leave();
    expect(slow.observed).toBeTrue();
    slow.error({ status: 500 }); settle();
    expect(warn).toHaveBeenCalledTimes(1);
  }));

  it('„Rückgängig“ nach Verlassen und Wiederkommen frischt die offene Seite auf', fakeAsync(() => {
    setup(); withOwn(true); open('?moves=e4');
    removeButton()!.click(); settle();
    leave();
    harness.navigateByUrl('/repertoires/tree', MergedTreeComponent).then(c => (page = c)); settle();
    mergedTree.calls.reset();
    undo.next(); settle();
    expect(restoreOwnLines).toHaveBeenCalledTimes(1);
    expect(mergedTree).toHaveBeenCalledTimes(1);
  }));

  it('„Entfernen“: die Rückfrage nennt den Zug in der Oberflächensprache, die Anfrage bleibt englisch', fakeAsync(() => {
    setup();
    mergedTree.and.callFake((fen: string) => of(res(fen.includes('PPPPPPPP') ? [mv('Nf3', 'g1f3', { own: true, ownFile: true })] : [],
      { repertoires: [rep(1, { writeTarget: 'w' })] })));
    TestBed.inject(TranslateService).use('de');
    open('?moves=Nf3');
    removeButton()!.click(); settle();
    expect(ask.calls.mostRecent().args[1].san).toBe('Sf3');
    expect(removeOwnLine.calls.mostRecent().args[1].moves).toEqual(['Nf3']);
  }));

  it('Zug des Ziels nur über eine andere Zugfolge: kein Knopf, der Hinweis nennt die Zugfolge statt einer hochgeladenen Datei', fakeAsync(() => {
    setup();
    mergedTree.and.callFake((fen: string) => of(res(
      fen.includes(' b ') ? [mv('c5', 'c7c5', { own: true, transposition: true, repertoires: [{ id: 1, lineCount: 1, transposition: true }] })] : [],
      { repertoires: [rep(1, { writeTarget: 'w' })] })));
    open('?moves=e4,c5');
    expect(removeButton()).toBeNull();
    expect(el().querySelector('.uploaded-only')!.textContent).toContain('repertoire.mergedTree.otherOrderOnly');
  }));

  /** Nach dem Speichern scheitert die Frage nach der Stellung vor dem gespeicherten Zug, solange `fails` gilt. */
  function saveWithFailingLookup(fails: () => boolean): void {
    withSaving(true);
    const normal = mergedTree;
    TestBed.inject(RepertoireService).mergedTree = ((fen: string) =>
      saveOwnLine.calls.any() && fen.includes(' b ') && fails() ? throwError(() => ({ status: 503 })) : normal(fen)) as RepertoireService['mergedTree'];
    open('?moves=e4');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    page.saveDraft(); settle();
  }

  it('scheitert das Nachsehen nach dem Speichern, wird es wiederholt', fakeAsync(() => {
    setup(); let fails = true; saveWithFailingLookup(() => fails);
    expect(bar()!.textContent).toContain('repertoire.mergedTree.savedWaiting');
    fails = false;
    tick(PENDING_POLL_MS); settle();
    expect(bar()).toBeNull();
    expect(page.saveBusy()).toBeFalse();
  }));

  it('hört das Nachsehen auf, behauptet die Leiste keine Aktualisierung mehr; „Neu laden“ versucht es wieder', fakeAsync(() => {
    setup(); let fails = true; saveWithFailingLookup(() => fails);
    expect(page.canShowLines()).toBeFalse();
    tick(PENDING_POLL_MS * (PENDING_POLL_MAX + 1)); settle();
    expect(bar()!.textContent).toContain('repertoire.mergedTree.savedStale');
    expect(bar()!.textContent).not.toContain('repertoire.mergedTree.savedWaiting');
    expect(page.canShowLines()).toBeTrue();
    fails = false;
    bar()!.querySelector('button')!.click(); settle();
    expect(bar()).toBeNull();
  }));

  it('während gespeichert wird: „Verwerfen“ gesperrt, Verlassen in der App fragt nicht, Neuladen schon', fakeAsync(() => {
    setup(); withTarget(); open();
    const slow = new Subject<unknown>();
    saveOwnLine.and.returnValue(slow);
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    page.saveDraft(); settle();
    expect(el().querySelector<HTMLButtonElement>('.draft-discard')!.disabled).toBeTrue();
    expect(unloadAsks()).toBeTrue();
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    ask.and.returnValue(of(false));
    leave();
    expect(ask).withContext('a6 wird nicht mitgespeichert').toHaveBeenCalledTimes(1);
    page.back(); settle();
    leave();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(url()).toBe('/other');
    slow.error({ status: 500 }); settle();
    expect(warn).toHaveBeenCalledTimes(1);
  }));

  it('Entwurf auf unbekannter Stellung aus der Adresse: ist der Index fertig, zählt er ab dem ersten unbekannten Zug', fakeAsync(() => {
    setup(); let ready = false; withLateIndex(() => ready); open('?moves=a3');
    page.onBoardMove(board('a7', 'a6', 'a6')); settle();
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(page.draft()!.knownUntil).toBe(0);
    expect(page.draft()!.newMoves).toEqual(['a3', 'a6']);
  }));

  it('vorläufige Marken der anderen Farbe verschwinden, wenn der Index fertig ist; wirklich neue Züge zählen weiter', fakeAsync(() => {
    setup(); let ready = false; withLateIndex(() => ready); open();
    page.onBoardMove(board('e2', 'e4', 'e4')); settle();
    page.setColor('b'); settle();
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(unloadAsks()).toBeFalse();
    ready = false; page.setColor('w'); settle(); page.goTo(0); settle();
    page.onBoardMove(board('a2', 'a3', 'a3')); settle();
    expect(page.draft()!.newMoves).toEqual(['a3']);
    page.setColor('b'); settle();
    ready = true; tick(PENDING_POLL_MS); settle();
    expect(unloadAsks()).toBeTrue();
  }));

  describe('am Handy', () => {
    const openNarrow = (query = '') => { narrow.set(true); open(query); };
    const click = (selector: string) => { el().querySelector<HTMLButtonElement>(selector)!.click(); settle(); };
    const tab = (id: string) => click(`.tab-${id}`);
    const pressed = () => [...el().querySelectorAll('.tab[aria-pressed="true"]')].map(b => b.classList[1]);

    it('vier Reiter, die Zugzeile statt der im Baum und keine Werkzeuge über und unter dem Brett', fakeAsync(() => {
      setup(); openNarrow('?moves=e4');
      expect(el().querySelectorAll('.tab').length).toBe(4);
      expect(pressed()).toEqual(['tab-moves']);
      expect(el().querySelector('.breadcrumbs, .tree-actions, .board-bar, .train-here, .lines-panel, .move-box, app-tree-list-bar, .comments-toggle')).toBeNull();
      expect(el().querySelector('.header .sort, .header .choose')).toBeNull();
      expect(el().querySelector('.header .color')).not.toBeNull();
      expect([...el().querySelectorAll('app-tree-move-row .move')].map(b => b.textContent!.trim())).toEqual(['repertoire.tree.start', 'e4']);
    }));

    it('Leerzustand ohne Statistikzeile; mit Zügen steht sie da (d16)', fakeAsync(() => {
      setup(); openNarrow();
      expect(el().querySelector('.pop-source')).not.toBeNull();
      mergedTree.and.returnValue(of(res([])));
      page.reload(); settle();
      expect(page.view()).toBe('noLines');
      expect(el().querySelector('.pop-source')).toBeNull();
    }));

    it('ein Reiter ersetzt die Zugliste; Zug, „Zurück“ und Zugzeile führen zu „Züge“', fakeAsync(() => {
      setup(); openNarrow('?moves=e4');
      tab('options');
      expect(pressed()).toEqual(['tab-options']);
      expect(el().querySelector('app-tree-options')).not.toBeNull();
      expect(el().querySelector('.tree-panel')).toBeNull();
      page.play('c5'); settle();
      expect(pressed()).toEqual(['tab-moves']);
      tab('train');
      click('.row-back');
      expect(page.steps().length).toBe(1);
      expect(pressed()).toEqual(['tab-moves']);
      tab('lines');
      click('app-tree-move-row .move');
      expect(page.steps().length).toBe(0);
      expect(pressed()).toEqual(['tab-moves']);
    }));

    it('Entwurf: die Leiste wird zu Zurück, Verwerfen, Speichern und danach wieder zu den Reitern', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      page.onBoardMove(board('e2', 'e4', 'e4')); settle();
      tab('options');
      const playUnknown = () => { page.onBoardMove(board('a7', 'a6', 'a6')); settle(); };
      playUnknown();
      expect(el().querySelector('.tab')).toBeNull();
      expect(bar()!.textContent).toContain('repertoire.mergedTree.draftOne');
      expect(bar()!.textContent).toContain('repertoire.mergedTree.replyMissing');
      expect(bar()!.textContent).toContain('repertoire.mergedTree.writeIn');
      expect(el().querySelector('.tree-panel')).not.toBeNull();
      expect([...el().querySelectorAll('app-tree-move-row .move')].map(b => b.classList.contains('draft'))).toEqual([false, false, true]);
      click('app-tree-bottom-bar .draft-discard');
      expect(page.steps().length).toBe(1);
      expect(el().querySelectorAll('.tab').length).toBe(4);
      playUnknown();
      click('.bar-back');
      expect(page.steps().length).toBe(1);
      playUnknown();
      click('app-tree-bottom-bar .draft-save');
      expect(saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: ['e4', 'a6'], color: 'w' });
      expect(el().querySelectorAll('.tab').length).toBe(4);
    }));

    it('Speichern scheitert: Entwurf und Leiste bleiben', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      saveOwnLine.and.returnValue(throwError(() => ({ status: 500 })));
      page.onBoardMove(board('a2', 'a3', 'a3')); settle();
      click('app-tree-bottom-bar .draft-save');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(el().querySelector('app-tree-bottom-bar .draft-save')).not.toBeNull();
    }));

    it('„Linien“: eingebettete Auskunft, an der Grundstellung ein Satz', fakeAsync(() => {
      setup(); openNarrow();
      tab('lines');
      expect(el().querySelector('app-position-repertoires')).toBeNull();
      expect(el().querySelector('app-position-comments')).not.toBeNull();
      expect(el().querySelector('.lines-title')).toBeNull();
      expect(el().querySelector('.tab-empty')!.textContent).toContain('repertoire.mergedTree.noLinesHere');
      page.play('e4'); settle();
      tab('lines');
      expect(el().querySelector('app-position-repertoires')).not.toBeNull();
      expect([...el().querySelectorAll('.stack > *')].map(x => x.tagName.toLowerCase())).toEqual(['app-position-comments', 'button', 'h2', 'app-position-repertoires']);
      expect(el().querySelector('.tab-empty')).toBeNull();
    }));

    it('„Trainieren“: je möglicher Art ein Knopf, sonst ein Satz', fakeAsync(() => {
      setup();
      mergedTree.and.callFake((fen: string) => of(fen.includes('PPPPPPPP')
        ? res([mv('e4', 'e2e4')], { repertoires: [rep(1, { mainlineCount: 4 })] }) : res([])));
      openNarrow();
      tab('train');
      expect(el().querySelectorAll('.train-mode').length).toBe(2);
      const navigate = spyNavigate();
      click('.train-mode.train-positions');
      expect(navigate).toHaveBeenCalledOnceWith(['/repertoires/tree/train'], { queryParams: { moves: null, color: 'w' } });
      navigate.and.callThrough();
      page.play('e4'); settle();
      tab('train');
      expect(el().querySelector('.train-mode')).toBeNull();
      expect(el().querySelector('.tab-empty')!.textContent).toContain('repertoire.mergedTree.noTraining');
    }));

    it('„Linien“ und „Trainieren“ zeigen beim Laden, nach einem Fehler und beim Index-Aufbau den Zustand statt einer Auskunft', fakeAsync(() => {
      setup();
      const first = new Subject<MergedTreeResult>();
      mergedTree.and.returnValue(first);
      openNarrow();
      const states = (selector: string) => ['lines', 'train'].map(id => {
        tab(id);
        expect(el().querySelector('.tab-empty')).withContext(`${id} ${selector}`).toBeNull();
        return el().querySelectorAll(`.side ${selector}`).length;
      });
      expect(states('app-loading-spinner')).withContext('Laden').toEqual([1, 1]);
      first.error({ status: 500 }); settle();
      expect(states('app-load-error')).withContext('Fehler').toEqual([1, 1]);
      mergedTree.and.returnValue(of(res([], { repertoires: [rep(1, { pending: true })] })));
      click('app-load-error button');
      expect(states('.note.pending')).withContext('Index').toEqual([1, 1]);
      mergedTree.and.callFake((fen: string) => of(answer(fen)));
      tick(PENDING_POLL_MS); settle();
      expect(el().querySelector('.note.pending')).toBeNull();
      expect(el().querySelector('.train-mode')).not.toBeNull();
    }));

    it('nach dem Speichern behauptet „Trainieren“ nichts, bis der Baum die Züge zeigt', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      page.onBoardMove(board('a2', 'a3', 'a3')); settle();
      mergedTree.and.callFake((fen: string) => of({ ...answer(fen), repertoires: [rep(1, { writeTarget: 'w', pending: true })] }));
      click('app-tree-bottom-bar .draft-save');
      tab('train');
      expect(page.savedWaiting()).toBeTrue();
      expect(bar()!.textContent).toContain('repertoire.mergedTree.savedWaiting');
      expect(el().querySelector('.tab-empty')).toBeNull();
      fixture.destroy();
    }));

    it('Entwurf: die Zeile „Schreiben in“ öffnet die Wahl des Ziels', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      page.onBoardMove(board('a2', 'a3', 'a3')); settle();
      dialogOpen.and.returnValue({ afterClosed: () => of(undefined) });
      const row = el().querySelector<HTMLElement>('.draft-target')!;
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      click('.draft-target');
      expect(dialogOpen).toHaveBeenCalledTimes(1);
      expect(page.draft()).not.toBeNull();
    }));

    it('„nicht gespeichert“ steht auch in „Optionen“', fakeAsync(() => {
      setup(); openNarrow();
      page.prefs.notSaved.set(true);
      tab('options');
      expect(el().querySelector('.side .note')!.textContent).toContain('repertoire.mergedTree.notSaved');
    }));

    it('schmal bei 320 px und großer Schrift: der Kopf bricht um, „Speichern“ bleibt lesbar', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      page.onBoardMove(board('a2', 'a3', 'a3')); settle();
      el().style.width = '320px';
      const rect = (selector: string) => el().querySelector(selector)!.getBoundingClientRect();
      const save = el().querySelector<HTMLElement>('app-tree-bottom-bar .draft-save')!;
      const label = save.querySelector<HTMLElement>('.mdc-button__label')!;
      el().querySelectorAll<HTMLElement>('.draft-actions button, .header h1, .header .color').forEach(e => e.style.fontSize = '28px');
      expect(rect('.header .color').top).toBeGreaterThanOrEqual(rect('.title-wrap').bottom - 1);
      expect(save.clientWidth).toBeGreaterThanOrEqual(label.scrollWidth);
      expect(rect('app-tree-bottom-bar .draft-save').right).toBeLessThanOrEqual(rect('app-tree-bottom-bar').right);
    }));

    it('niedriger Rahmen (320 × 512) mit Entwurf, auch bei großer Schrift: Weiß/Schwarz liegt nicht unter dem Brett', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      page.onBoardMove(board('a2', 'a3', 'a3')); settle();
      const frame = el().querySelector<HTMLElement>('app-merged-tree')!;
      frame.style.cssText = 'width: 320px; height: 512px';
      const fakeBoard = el().querySelector<HTMLElement>('app-chess-board')!;
      fakeBoard.style.aspectRatio = '1';
      el().querySelector<HTMLElement>('.board-section')!.style.width = '240px';   // die Mindestbreite, unabhängig vom Testfenster
      const check = (size: string) => {
        const toggle = el().querySelector('.header .color')!.getBoundingClientRect(), square = fakeBoard.getBoundingClientRect();
        expect(square.height).withContext(size).toBeCloseTo(240, 0);
        expect(toggle.bottom).withContext(size).toBeLessThanOrEqual(square.top);
      };
      check('100 %');
      el().querySelectorAll<HTMLElement>('.header h1, .header .color').forEach(e => e.style.fontSize = '32px');
      check('200 %');
    }));

    it('nach einem Zug aus der Liste steht der Fokus auf der ersten Fortsetzung, nicht auf „Zurück“', fakeAsync(() => {
      setup(); openNarrow();
      items()[0].focus();
      items()[0].click(); settle();
      expect(items().length).toBe(1);
      expect(document.activeElement).toBe(items()[0]);
    }));

    it('der Tastaturfokus geht am Linienende und mit der Entwurfsleiste nicht verloren', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      el().querySelector<HTMLElement>('.child-item')!.focus();
      page.play('e4'); settle();
      expect(items().length).toBe(0);
      expect(document.activeElement).withContext('Linienende').toBe(el().querySelector('.row-back'));
      page.onBoardMove(board('a7', 'a6', 'a6')); settle();
      el().querySelector<HTMLElement>('app-tree-bottom-bar .draft-discard')!.focus();
      click('app-tree-bottom-bar .draft-discard');
      expect(document.activeElement).withContext('Leiste').toBe(el().querySelector('.tab-moves'));
    }));

    it('die Leiste hat einen Namen und meldet ihre Höhe für die Meldungen', async () => {
      narrow.set(true);
      const bar = TestBed.configureTestingModule({
        imports: [TreeBottomBarComponent, TreeFrameBarDirective], providers: [provideTranslateService()],
      }).overrideComponent(TreeBottomBarComponent, { add: { hostDirectives: [TreeFrameBarDirective] } }).createComponent(TreeBottomBarComponent);
      bar.detectChanges();
      expect(bar.nativeElement.querySelector('nav').getAttribute('aria-label')).toBe('repertoire.mergedTree.tabsLabel');
      const height = () => document.body.style.getPropertyValue(TREE_BAR_HEIGHT);
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(parseFloat(height())).toBeGreaterThanOrEqual(56);
      bar.destroy();
      expect(height()).toBe('');
    });

    it('eine Meldung über der Leiste fängt deren Tipps nicht ab, ihr Knopf bleibt antippbar', async () => {
      narrow.set(true);
      TestBed.configureTestingModule({
        imports: [TreeBottomBarComponent, TreeFrameBarDirective], providers: [provideNoopAnimations(), provideTranslateService()],
      }).overrideComponent(TreeBottomBarComponent, { add: { hostDirectives: [TreeFrameBarDirective] } });
      const bar = TestBed.createComponent(TreeBottomBarComponent), snackbar = TestBed.inject(MatSnackBar);
      const host = bar.nativeElement as HTMLElement;
      host.style.cssText = 'position: fixed; left: 0; right: 0; bottom: 0';
      document.body.classList.add(TREE_FRAME);
      try {
        bar.detectChanges();
        await new Promise(resolve => setTimeout(resolve, 100));
        snackbar.open('Meldung', 'Rückgängig');
        await new Promise(resolve => setTimeout(resolve, 100));
        const middle = (e: Element) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] as const; };
        const pane = document.querySelector('.cdk-overlay-pane:has(.mat-mdc-snack-bar-container)')!;
        const [x] = middle(pane), [, y] = middle(host);
        expect(pane.getBoundingClientRect().bottom).withContext('der Rahmen liegt über der Leiste').toBeGreaterThan(y);
        expect(host.contains(document.elementFromPoint(x, y))).withContext('Leiste').toBeTrue();
        const action = pane.querySelector('.mat-mdc-snack-bar-action')!;
        expect(action.contains(document.elementFromPoint(...middle(action)))).withContext('Knopf der Meldung').toBeTrue();
      } finally {
        snackbar.dismiss();
        document.body.classList.remove(TREE_FRAME);
      }
    });

    it('„Optionen“ rufen die Aktionen der Seite auf', fakeAsync(() => {
      setup(); withTarget(); openNarrow();
      tab('options');
      click('.opt-flip');
      click('.opt-fullscreen');
      expect([turns, fullscreens]).toEqual([1, 1]);
      dialogOpen.and.returnValue({ afterClosed: () => of(undefined) });
      for (const selector of ['.opt-look', '.choose', '.write-target', '.opt-stats']) {
        dialogOpen.calls.reset();
        click(selector);
        expect(dialogOpen).withContext(selector).toHaveBeenCalledTimes(1);
      }
      click('.database-toggle');
      expect(page.display.databaseMovesOn()).toBeTrue();
      const results = page.display.resultsOn();
      click('.results-toggle');
      expect(page.display.resultsOn()).toBe(!results);
      click('.results-toggle');
      const trend = page.display.trendOn();
      click('.trend-toggle');
      expect(page.display.trendOn()).toBe(!trend);
      click('.trend-toggle');
      click('.evaluation-toggle');
      expect(page.display.evaluationOn()).toBeTrue();
      click('.evaluation-toggle');
      const arrows = page.display.arrowsOn();
      click('.arrows-toggle');
      expect(page.display.arrowsOn()).toBe(!arrows);
      click('.arrows-toggle');
      click('app-tree-options .sort mat-button-toggle:nth-of-type(2) button');
      expect(page.display.sort()).toBe('popularity');
    }));

    it('Ladefehler steht im Inhaltsbereich, die Reiter bleiben bedienbar', fakeAsync(() => {
      setup();
      mergedTree.and.returnValue(throwError(() => ({ status: 500 })));
      openNarrow();
      expect(el().querySelector('.side app-load-error')).not.toBeNull();
      tab('options');
      expect(el().querySelector('app-tree-options')).not.toBeNull();
    }));

    it('die Body-Klasse gilt nur schmal und nur, solange die Seite offen ist', fakeAsync(() => {
      const framed = () => document.body.classList.contains(TREE_FRAME);
      setup(); openNarrow();
      expect(framed()).toBeTrue();
      narrow.set(false); settle();
      expect(framed()).toBeFalse();
      expect(el().querySelector('app-tree-bottom-bar')).toBeNull();
      expect(el().querySelector('.side app-tree-move-row')).not.toBeNull();
      narrow.set(true); settle();
      leave();
      expect(framed()).toBeFalse();
    }));

    it('die Zugzeile zeigt das Ende', fakeAsync(() => {
      setup(); openNarrow('?moves=e4,e5,Nf3,Nc6,Bb5,a6,Ba4,Nf6,O-O,Be7');
      const row = el().querySelector<HTMLElement>('app-tree-move-row .moves')!;
      row.style.width = '150px';
      row.style.flex = 'none';
      page.play('Re1'); settle(); TestBed.tick();
      expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
      expect(Math.abs(row.scrollLeft + row.clientWidth - row.scrollWidth)).toBeLessThanOrEqual(1);
    }));
  });
});
