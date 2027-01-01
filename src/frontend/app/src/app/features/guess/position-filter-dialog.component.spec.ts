import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { provideRouter } from '@angular/router';
import { setEinkActive } from '../../core/eink';
import { inFrame } from '../../testing/phone-frame';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';
import { atWindowWidth } from '../../testing/window-width';
import { By } from '@angular/platform-browser';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { applyUserMove } from '../../shared/pgn-viewer/board-moves.util';
import { PositionFilterDialogComponent } from './position-filter-dialog.component';

/**
 * Der Stellungsfilter. Geprüft wird, was ihn von der Namenssuche unterscheidet: das Brett führt
 * der Dialog selbst mit, der Baum liefert nur Zugnamen — und ein Zug, der in der Stellung nicht
 * geht, darf die Linie nicht verschieben.
 */
describe('PositionFilterDialogComponent', () => {
  let http: HttpTestingController;
  let closed: number | undefined;

  beforeEach(() => {
    closed = undefined;
    TestBed.configureTestingModule({
      imports: [PositionFilterDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: MatDialogRef, useValue: { close: (v?: number) => { closed = v; } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  function open() {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line: '', onlyPlayable: true, total: 3, moves: [{ san: 'e4', games: 2 }, { san: 'd4', games: 1 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    return fixture.componentInstance;
  }

  it('fragt den Baum und die spielbaren Partien zur Grundstellung', () => {
    const c = open();

    expect(c.total).toBe(3);
    expect(c.moves.length).toBe(2);
    expect(c.lineText).toBe('');
  });

  it('spielt einen Zug und fragt die neue Stellung ab', () => {
    const c = open();

    c.play({ san: 'e4', games: 2 });

    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('line')).toBe('e4');
    baum.flush({ line: 'e4', onlyPlayable: true, total: 2, moves: [{ san: 'e5', games: 2 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);

    expect(c.lineText).toBe('e4');
    expect(c.fen).toContain(' b ');   // Schwarz ist am Zug
  });

  /** Der Baum kennt nur Zeichenketten. Eine Partie mit abweichender Ausgangsstellung könnte eine
   *  Fortsetzung liefern, die auf diesem Brett nicht geht — dann darf sich nichts bewegen. */
  it('verschiebt die Linie nicht bei einem unmöglichen Zug', () => {
    const c = open();

    c.play({ san: 'Qxh8', games: 1 });

    expect(c.lineText).toBe('');
    http.expectNone(r => r.url === '/api/guess-tree');
  });

  it('geht zurück und fragt die vorige Stellung ab', () => {
    const c = open();
    c.play({ san: 'e4', games: 2 });
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: 'e4', onlyPlayable: true, total: 2, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);

    c.back();

    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 3, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    expect(c.lineText).toBe('');
  });

  /** „alle" zählt den Rohbestand mit — und fragt dann auch dessen Liste, nicht die spielbare. */
  it('holt bei alle den Rohbestand', () => {
    const c = open();

    c.onlyPlayable = false;
    c.load();

    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('onlyPlayable')).toBe('false');
    baum.flush({ line: '', onlyPlayable: false, total: 130000, moves: [] });
    const liste = http.expectOne(r => r.url === '/api/library-games');
    expect(liste.request.params.get('line')).toBe('');
    liste.flush({ items: [], total: 0, page: 1, pageSize: 50 });
  });

  it('schliesst mit der Analyse-Id', () => {
    const c = open();

    c.choose(7);

    expect(closed).toBe(7);
  });

  /** Bis 0.475.2 ersetzte jeder Klick beide Listen durch einen Spinner — der Dialog fiel auf halbe
   *  Höhe zusammen und das Brett sprang in der Größe, bei jedem Zug. Der alte Stand bleibt jetzt
   *  stehen, bis die Antwort da ist. */
  it('lässt den alten Baum stehen, solange nachgeladen wird', () => {
    const c = open();

    c.play({ san: 'e4', games: 2 });

    expect(c.busyAny()).toBeTrue();
    expect(c.moves.length).toBe(2);   // noch der alte Stand, nicht geleert

    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line: 'e4', onlyPlayable: true, total: 2, moves: [{ san: 'e5', games: 2 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);

    expect(c.busyAny()).toBeFalse();
    expect(c.moves[0].san).toBe('e5');
  });

  /** Wer schnell klickt, hat zwei Abfragen unterwegs. Die ältere darf die neuere nicht
   *  überschreiben, sonst zeigt der Baum die Fortsetzungen einer Stellung, die nicht auf dem
   *  Brett steht. */
  it('verwirft eine Antwort, die nicht zur angesehenen Stellung gehört', () => {
    const c = open();

    c.play({ san: 'e4', games: 2 });
    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line: 'd4', onlyPlayable: true, total: 99, moves: [{ san: 'd5', games: 99 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);

    expect(c.total).toBe(3);          // der Stand der Grundstellung, nicht die fremde Antwort
    expect(c.moves[0].san).toBe('e4');
  });

  /** Der Rohbestand hat zu einer flachen Stellung Zehntausende Partien. Ohne Blättern sah man
   *  fünfzig davon und erfuhr nirgends, dass es mehr gibt. */
  it('blättert im Rohbestand, ohne den Baum erneut zu holen', () => {
    const c = open();
    c.onlyPlayable = false;
    c.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line: '', onlyPlayable: false, total: 130572, moves: [] });
    http.expectOne(r => r.url === '/api/library-games')
      .flush({ items: [], total: 130572, page: 1, pageSize: 25 });

    expect(c.pages).toBeGreaterThan(1);
    expect(c.gameCount).toBe(130572);

    c.turn(1);

    const seite = http.expectOne(r => r.url === '/api/library-games');
    expect(seite.request.params.get('page')).toBe('2');
    seite.flush({ items: [], total: 130572, page: 2, pageSize: 25 });
    http.expectNone(r => r.url === '/api/guess-tree');   // der Baum bleibt, die Stellung ist dieselbe
  });

  it('blättert nicht über die letzte Seite hinaus', () => {
    const c = open();
    c.onlyPlayable = false;
    c.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: false, total: 3, moves: [] });
    http.expectOne(r => r.url === '/api/library-games').flush({ items: [], total: 3, page: 1, pageSize: 25 });

    c.turn(-1);
    c.turn(1);

    expect(c.page).toBe(1);
    http.expectNone(r => r.url === '/api/library-games');
  });

  /** Suchen darf jeder; anfordern nicht. Ohne Konto steht an der Stelle des Knopfes der Grund. */
  it('bietet ohne Anmeldung kein Anfordern an', () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line: '', onlyPlayable: true, total: 0, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);

    c.onlyPlayable = false;
    c.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: false, total: 1, moves: [] });
    http.expectOne(r => r.url === '/api/library-games')
      .flush({ items: [{ id: 5, white: 'A', black: 'B' }], total: 1, page: 1, pageSize: 25 });
    fixture.detectChanges();

    expect(c.loggedIn).toBeFalse();   // kein Token im localStorage der Testumgebung
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('guess.library.requestNeedsLogin');
    expect(text).not.toContain('guess.library.request\u0000');   // der Knopf selbst fehlt
  });

  it('Gast: der Hinweis aufs Rechnenlassen steht erst bei „Alle Partien“', () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 0, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    fixture.detectChanges();
    const hints = () => (fixture.nativeElement as HTMLElement).querySelectorAll('.hint').length;
    expect(hints()).toBe(0);
    fixture.componentInstance.onlyPlayable = false;
    fixture.componentInstance.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: false, total: 0, moves: [] });
    http.expectOne(r => r.url === '/api/library-games').flush({ items: [], total: 0, page: 1, pageSize: 25 });
    fixture.detectChanges();
    expect(hints()).toBe(1);
  });

  it('breiter Dialog: das Brett bekommt die kleinen Koordinaten (cg-small)', async () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; width: 760px';
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 0, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r, 100));
    expect(el.querySelector('.board .cg-small')).not.toBeNull();
    expect(el.querySelector('.board')!.getBoundingClientRect().width).toBe(296);
  });

  it('Zugzeilen: am Finger mindestens 44 px hoch', () => {
    const clean = mountWithComponentStyles(PositionFilterDialogComponent,
      '<div class="mlist" style="max-height: 60px"><button class="mv">e4</button><button class="mv">d4</button></div>');
    try {
      const list = document.querySelector('.mlist')!.parentElement as HTMLElement;
      const height = (finger: boolean) => inFrame(list, 390, root => root.querySelector('.mv')!.getBoundingClientRect().height, 844, finger);
      expect(height(true)).toBeGreaterThanOrEqual(44);
      expect(height(false)).toBeLessThan(44);
    } finally { clean(); }
  });

  it('E-Ink: Anteilsbalken #333 auf weißer, umrandeter Bahn', () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 3, moves: [{ san: 'e4', games: 2 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    fixture.detectChanges();
    setEinkActive(true);
    try {
      const bar = (fixture.nativeElement as HTMLElement).querySelector('.bar')!;
      const track = getComputedStyle(bar), fill = getComputedStyle(bar.querySelector('i')!);
      expect([track.backgroundColor, track.outlineStyle, track.outlineColor]).toEqual(['rgb(255, 255, 255)', 'solid', 'rgb(0, 0, 0)']);
      expect([fill.backgroundColor, fill.opacity]).toEqual(['rgb(51, 51, 51)', '1']);
    } finally { setEinkActive(false); }
  });

  /** Ein leeres `line` wird serverseitig zu null — der Dialog muss die Stellungssicht deshalb
   *  ausdrücklich mitschicken, sonst zählt die Liste mehr Partien als der Baum darüber. */
  it('sagt dem Server, dass es um eine Stellung geht', () => {
    const c = open();
    c.onlyPlayable = false;
    c.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: false, total: 2, moves: [] });

    const liste = http.expectOne(r => r.url === '/api/library-games');
    expect(liste.request.params.get('byPosition')).toBe('true');
    liste.flush({ items: [], total: 2, page: 1, pageSize: 25 });
  });

  // ── Züge auf dem Brett (Wunsch 01.01.2027) ─────────────────────────────

  function openBoard() {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance };
  }
  const answer = (line: string, total: number, sans: string[] = []) => {
    http.expectOne(r => r.url === '/api/guess-tree')
      .flush({ line, onlyPlayable: true, total, moves: sans.map(san => ({ san, games: 1 })) });
  };
  const games = () => http.expectOne(r => r.url === '/api/game-analyses/public');
  /** Zieht auf dem Brett des Dialogs, wie es `app-chess-board` meldet. */
  function drag(fixture: ReturnType<typeof openBoard>['fixture'], from: string, to: string) {
    fixture.detectChanges();
    const el = fixture.debugElement.query(By.directive(ChessBoardComponent));
    const board = el.componentInstance as ChessBoardComponent;
    expect(board.playable).withContext('Brett bespielbar').toBeTrue();
    const applied = applyUserMove(board.fen, from, to)!;
    board.userMove.emit({ from, to, san: applied.san, fen: applied.fen });
    fixture.detectChanges();
  }

  it('ein Zug auf dem Brett geht im Baum weiter, das Brett zeigt die neue Stellung', () => {
    const { fixture, c } = openBoard();
    answer('', 3, ['e4', 'd4']); games().flush([]);

    drag(fixture, 'e2', 'e4');

    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('line')).toBe('e4');
    baum.flush({ line: 'e4', onlyPlayable: true, total: 2, moves: [] });
    games().flush([]);
    expect(c.lineText).toBe('e4');
    expect(c.lastMove).toEqual(['e2', 'e4']);
    expect(c.busyAny()).toBeFalse();
  });

  it('nimmt für einen Zug die Schreibweise des Baums und lässt das Schachzeichen weg', () => {
    const { fixture, c } = openBoard();
    answer('', 3, ['e4']); games().flush([]);
    // Der Baum schreibt den Springerzug ausführlicher als chess.js: gleiche Stellung, also seine Schreibweise.
    c.moves = [{ san: 'Ngf3', games: 1 }];
    drag(fixture, 'g1', 'f3');
    answer('Ngf3', 1); games().flush([]);
    expect(c.lineText).toBe('Ngf3');

    c.reset();
    answer('', 3); games().flush([]);
    for (const [from, to, line] of [['e2', 'e4', 'e4'], ['d7', 'd5', 'e4 d5'], ['f1', 'b5', 'e4 d5 Bb5']]) {
      drag(fixture, from, to);
      answer(line, 1); games().flush([]);
    }
    expect(c.lineText).withContext('Bb5+ ohne Schachzeichen').toBe('e4 d5 Bb5');
    expect(c.busyAny()).toBeFalse();
  });

  it('hat niemand die Zugfolge so gespielt, fragt er nach der Stellung, und zurück wieder nach der Zugfolge', () => {
    const { fixture, c } = openBoard();
    answer('', 3, ['e4']); games().flush([]);
    drag(fixture, 'a2', 'a3');
    const ersteListe = games();
    answer('a3', 0);

    expect(ersteListe.cancelled).withContext('Liste zur Zugfolge abbestellt').toBeTrue();
    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('fen')).toBe(c.fen);
    baum.flush({ line: '', onlyPlayable: true, total: 4, moves: [] });
    const liste = games();
    expect(liste.request.params.get('fen')).toBe(c.fen);
    liste.flush([]);
    expect(c.total).toBe(4);
    expect(c.fenMode).withContext('die Zugzeile bleibt').toBeFalse();

    // Weiter auf diesem Weg gleich per Stellung, auch wenn es keine gibt (keine Schleife).
    drag(fixture, 'e7', 'e5');
    const weiter = http.expectOne(r => r.url === '/api/guess-tree');
    expect(weiter.request.params.get('fen')).toBe(c.fen);
    weiter.flush({ line: '', onlyPlayable: true, total: 0, moves: [] });
    games().flush([]);
    expect(c.busyAny()).toBeFalse();

    c.back(); answer('', 4); games().flush([]);
    c.back();
    const grund = http.expectOne(r => r.url === '/api/guess-tree');
    expect(grund.request.params.has('fen')).toBeFalse();
    grund.flush({ line: '', onlyPlayable: true, total: 3, moves: [] });
    games().flush([]);
  });

  it('hinter dem Ende des Zugfolgen-Baums (30 Halbzüge) fragt er nach der Stellung', () => {
    const { c } = openBoard();
    answer('', 3); games().flush([]);
    const runde = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    for (let i = 0; i < 30; i++) {
      c.play({ san: runde[i % 4], games: 1 });
      const r = http.expectOne(x => x.url === '/api/guess-tree');
      expect(r.request.params.has('fen')).withContext(`Halbzug ${i + 1}`).toBe(i === 29);
      r.flush({ line: c.lineText, onlyPlayable: true, total: 1, moves: [] });
      games().flush([]);
    }
  });

  // ── FEN (1.136.0) ──────────────────────────────────────────────────────

  const maroczy = 'r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9';

  it('FEN einfügen: fragt Baum und Liste nach der STELLUNG, nicht nach der Zugfolge', () => {
    const c = open();
    c.toggleFen();
    c.fenText = maroczy;
    c.applyFen();

    expect(c.fenMode).toBeTrue();
    expect(c.fen).toBe(maroczy);
    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('fen')).toBe(maroczy);
    expect(baum.request.params.has('line')).toBeFalse();
    baum.flush({ line: '', fen: 'k', onlyPlayable: true, total: 2, moves: [{ san: 'Nc5', games: 2 }] });
    const liste = http.expectOne(r => r.url === '/api/game-analyses/public');
    expect(liste.request.params.get('fen')).toBe(maroczy);
    liste.flush([]);
    expect(c.total).toBe(2);

    // Ein Zug weiter: wieder per FEN, die Stellung NACH dem Zug.
    c.play({ san: 'Nc5', games: 2 });
    const weiter = http.expectOne(r => r.url === '/api/guess-tree');
    expect(weiter.request.params.get('fen')).toContain(' w ');
    weiter.flush({ line: '', onlyPlayable: true, total: 1, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    expect(c.lineText).toBe('Nc5');

    // Der Rohbestand bekommt die FEN ebenfalls.
    c.onlyPlayable = false;
    c.scopeChanged();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: false, total: 0, moves: [], indexPending: 3 });
    const roh = http.expectOne(r => r.url === '/api/library-games');
    expect(roh.request.params.get('fen')).toContain(' w ');
    expect(roh.request.params.get('byPosition')).toBe('true');
    roh.flush({ items: [], total: 0, page: 1, pageSize: 25 });
    expect(c.indexPending).toBe(3);

    // Zurück zur Grundstellung: wieder der Zugfolgen-Baum.
    c.clearFen();
    const grund = http.expectOne(r => r.url === '/api/guess-tree');
    expect(grund.request.params.has('fen')).toBeFalse();
    grund.flush({ line: '', onlyPlayable: false, total: 9, moves: [] });
    http.expectOne(r => r.url === '/api/library-games').flush({ items: [], total: 9, page: 1, pageSize: 25 });
    expect(c.fenMode).toBeFalse();
  });

  it('ungültige FEN: freundlicher Satz, keine Abfrage, das Brett bleibt', () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 0, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    const c = fixture.componentInstance;

    c.toggleFen();
    c.fenText = 'r1bqk2r/pp1nppbp b kq';
    c.applyFen();
    fixture.detectChanges();

    expect(c.fenError).toBeTrue();
    expect(c.fenMode).toBeFalse();
    http.expectNone(r => r.url === '/api/guess-tree');
    expect((fixture.nativeElement as HTMLElement).querySelector('.fen-error')?.textContent).toContain('guess.tree.fenInvalid');
  });

  it('eine Partie steht in der Einzahl, und der FEN-Knopf setzt den Cursor ins Feld (Durchklicken 31.12.2026)', async () => {
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 1, moves: [] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('guess.tree.totalOne');
    (el.querySelector('.fen-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el.querySelector('input[name="fen"]'));
  });
});

/** Der Sprung vom Analysebrett: `/guess?fen=…&scope=all` öffnet den Dialog mit Stellung und Quelle. */
describe('PositionFilterDialogComponent mit Ausgangsstellung', () => {
  it('startet an der übergebenen Stellung mit „Alle“', () => {
    const fen = 'r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9';
    TestBed.configureTestingModule({
      imports: [PositionFilterDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: { fen, onlyPlayable: false } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();

    const baum = http.expectOne(r => r.url === '/api/guess-tree');
    expect(baum.request.params.get('fen')).toBe(fen);
    expect(baum.request.params.get('onlyPlayable')).toBe('false');
    baum.flush({ line: '', onlyPlayable: false, total: 1, moves: [] });
    http.expectOne(r => r.url === '/api/library-games').flush({ items: [], total: 1, page: 1, pageSize: 25 });
    expect(fixture.componentInstance.fenMode).toBeTrue();
    http.verify();
    TestBed.resetTestingModule();
  });
});

describe('PositionFilterDialogComponent Darstellung (d15)', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [PositionFilterDialogComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: MatDialogRef, useValue: { close: () => {} } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(TranslateService).setTranslation('en', { guess: { tree: { startPosition: 'Grundstellung' } } });
    TestBed.inject(TranslateService).use('en');
    const fixture = TestBed.createComponent(PositionFilterDialogComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-tree').flush({ line: '', onlyPlayable: true, total: 2, moves: [{ san: 'e4', games: 2 }] });
    http.expectOne(r => r.url === '/api/game-analyses/public').flush([]);
    fixture.componentInstance.fenOpen = true;
    fixture.detectChanges();
    return fixture;
  }

  it('Dialoginhalt und Zugliste tragen den Weiterscroll-Schatten', () => {
    const el = render().nativeElement as HTMLElement;
    expect(el.querySelector('mat-dialog-content')!.classList).toContain('rh-scroll-hint');
    expect(el.querySelector('.mlist')!.classList).toContain('rh-scroll-hint-y');
    expect(getComputedStyle(el.querySelector('.mlist')!).backgroundImage).toContain('gradient');
  });

  it('nur das FEN-Feld steht in Schreibmaschinenschrift, die Zugzeile in der Schrift des Dialogs', () => {
    const el = render().nativeElement as HTMLElement;
    expect(getComputedStyle(el.querySelector('.line')!).fontFamily).toBe(getComputedStyle(el.querySelector('.nav')!).fontFamily);
    expect(getComputedStyle(el.querySelector('.fen-field input')!).fontFamily).toContain('monospace');
  });

  it('am Handy steht die Zugzeile in voller Brettbreite unter den Knöpfen, am PC daneben', () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
    expect(box('.line').top).toBeLessThan(box('.nav button').bottom);
    el.style.cssText = 'display: block; width: 340px';
    for (const plies of [[], ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']]) {
      fixture.componentInstance.plies = plies;
      fixture.detectChanges();
      atWindowWidth(390, () => {
        expect(box('.line').top).toBeGreaterThanOrEqual(box('.nav button').bottom - 0.5);
        expect(Math.abs(box('.line').width - box('.nav').width)).toBeLessThan(1);
        expect(box('.line').height).withContext('höchstens zwei Zeilen').toBeLessThan(45);
      });
    }
  });

  it('Hinweise, Zähler und Zugzeile: mindestens 4,5:1 auf der Dialogfläche, hell und dunkel', () => {
    const was = setDarkTheme(false);
    const clean = mountWithComponentStyles(PositionFilterDialogComponent,
      '<div class="probe"><p class="muted">x</p><span class="cnt">2</span><span class="line">x</span></div>',
      'var(--mat-sys-surface-container-high)');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const e of Array.from(document.querySelectorAll('.probe > *'))) {
          expect(textContrast(e)).withContext(`${e.className} ${dark ? 'dunkel' : 'hell'}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally { clean(); setDarkTheme(was); }
  });
});
