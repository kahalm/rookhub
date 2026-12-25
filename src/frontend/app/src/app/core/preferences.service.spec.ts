import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PreferencesService } from './preferences.service';
import { AuthService } from './auth.service';
import { sanNotation, setSanNotation } from '../shared/chess/san-notation';

describe('PreferencesService', () => {
  let httpMock: HttpTestingController;
  const auth = { isLoggedIn: false };

  function make(): PreferencesService {
    TestBed.configureTestingModule({
      providers: [
        PreferencesService,
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    return TestBed.inject(PreferencesService);
  }

  beforeEach(() => {
    localStorage.clear();
    auth.isLoggedIn = false;
  });

  afterEach(() => { httpMock?.verify(); localStorage.clear(); setSanNotation('language'); });

  it('Zugschreibweise: Gerätewert beim Start, ungültiger = wie die Sprache', () => {
    localStorage.setItem('rookhub_move_notation', 'figurine');
    expect(make().moveNotation).toBe('figurine');
    TestBed.resetTestingModule();
    localStorage.setItem('rookhub_move_notation', 'quatsch');
    expect(make().moveNotation).toBe('language');
    expect(sanNotation()).toBe('language');
  });

  it('setMoveNotation schreibt Signal und Gerät, angemeldet auch das Profil', () => {
    const svc = make();
    svc.setMoveNotation('english');
    expect(sanNotation()).toBe('english');
    expect(localStorage.getItem('rookhub_move_notation')).toBe('english');
    httpMock.expectNone('/api/profile');
    auth.isLoggedIn = true;
    svc.setMoveNotation('figurine');
    const req = httpMock.expectOne('/api/profile');
    expect(req.request.body).toEqual({ moveNotation: 'figurine' });
    req.flush(null, { status: 500, statusText: 'x' });
    expect(svc.moveNotation).toBe('figurine');
  });

  it('loadFromServer übernimmt die Zugschreibweise; null im Profil überschreibt den Gerätewert', () => {
    auth.isLoggedIn = true;
    localStorage.setItem('rookhub_move_notation', 'english');
    const svc = make();
    svc.loadFromServer();
    httpMock.expectOne('/api/profile').flush({ moveNotation: 'figurine' });
    expect(svc.moveNotation).toBe('figurine');
    svc.loadFromServer();
    httpMock.expectOne('/api/profile').flush({ moveNotation: null });
    expect(svc.moveNotation).toBe('language');
    expect(localStorage.getItem('rookhub_move_notation')).toBe('language');
  });

  it('Neuladen (serverProfile ohne Anmelden) übernimmt die Zugschreibweise des Kontos', () => {
    auth.isLoggedIn = true;
    localStorage.setItem('rookhub_move_notation', 'english');
    const svc = make();
    svc.serverProfile().subscribe();
    httpMock.expectOne('/api/profile').flush({ moveNotation: 'figurine' });
    expect(sanNotation()).toBe('figurine');
    expect(localStorage.getItem('rookhub_move_notation')).toBe('figurine');
  });

  it('wer während der Anfrage umstellt, behält seine Wahl', () => {
    auth.isLoggedIn = true;
    const svc = make();
    svc.serverProfile().subscribe();
    const get = httpMock.expectOne(r => r.method === 'GET');
    svc.setMoveNotation('english');
    httpMock.expectOne(r => r.method === 'PUT').flush({});
    get.flush({ moveNotation: 'figurine' });
    expect(sanNotation()).toBe('english');
  });

  it('uses defaults when localStorage is empty', () => {
    const svc = make();
    expect(svc.boardTheme).toBe('brown');
    expect(svc.pieceSet).toBe('cburnett');
    expect(svc.stockfishDepth).toBe(16);
    expect(svc.visualization).toBe(1);
    expect(svc.vizArrow).toBeTrue();
  });

  it('boardLook-Signal folgt setBoardTheme/setPieceSet (Bretter zeichnen sofort neu, 1.090.0)', () => {
    const svc = make();
    expect(svc.boardLook()).toEqual({ boardTheme: 'brown', pieceSet: 'cburnett' });
    svc.setBoardTheme('blue');
    svc.setPieceSet('merida');
    expect(svc.boardLook()).toEqual({ boardTheme: 'blue', pieceSet: 'merida' });
    expect(svc.boardTheme).toBe('blue');
    expect(localStorage.getItem('rookhub_board_theme')).toBe('blue');
    expect(localStorage.getItem('rookhub_piece_set')).toBe('merida');
  });

  it('reads existing values from localStorage on construction', () => {
    localStorage.setItem('rookhub_board_theme', 'blue');
    localStorage.setItem('rookhub_visualization', '3');
    localStorage.setItem('rookhub_viz_arrow', 'false');
    const svc = make();
    expect(svc.boardTheme).toBe('blue');
    expect(svc.visualization).toBe(3);
    expect(svc.vizArrow).toBeFalse();
  });

  it('setVisualization clamps to 0..4 and persists', () => {
    const svc = make();
    svc.setVisualization(9);
    expect(svc.visualization).toBe(4);
    expect(localStorage.getItem('rookhub_visualization')).toBe('4');
    svc.setVisualization(-2);
    expect(svc.visualization).toBe(0);
  });

  // Codereview F2-016: „Gelöste ausschließen" stand nach jedem Neuladen wieder auf aus.
  it('merkt „Gelöste ausschließen" lokal und liest es beim nächsten Start', () => {
    const svc = make();
    expect(svc.puzzleExcludeSolved).toBeFalse();
    svc.setPuzzleExcludeSolved(true);
    expect(JSON.parse(localStorage.getItem('rookhub_puzzle_config')!).excludeSolved).toBeTrue();
    TestBed.resetTestingModule();
    expect(make().puzzleExcludeSolved).toBeTrue();
    httpMock.verify(); // nur lokal, kein PUT
  });

  it('setStockfishDepth clamps to 1..24 (logged out → no server call)', () => {
    const svc = make();
    svc.setStockfishDepth(99);
    expect(svc.stockfishDepth).toBe(24);
    svc.setStockfishDepth(0);
    expect(svc.stockfishDepth).toBe(1);
    httpMock.verify(); // kein PUT, da ausgeloggt
  });

  it('setBoardTheme sends a PUT only when logged in', () => {
    auth.isLoggedIn = true;
    const svc = make();
    svc.setBoardTheme('green');
    const req = httpMock.expectOne('/api/profile');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ boardTheme: 'green' });
    req.flush({});
    expect(svc.boardTheme).toBe('green');
    expect(localStorage.getItem('rookhub_board_theme')).toBe('green');
  });

  it('loadFromServer is a no-op when logged out', () => {
    const svc = make();
    svc.loadFromServer();
    httpMock.verify(); // kein GET
  });

  it('loadFromServer overwrites local values when logged in', () => {
    auth.isLoggedIn = true;
    const svc = make();
    svc.loadFromServer();
    httpMock.expectOne('/api/profile').flush({
      boardTheme: 'wood', pieceSet: 'merida', stockfishDepth: 50,
      puzzleDifficulty: 'hard', bookStockfishDepth: 8,
    });
    expect(svc.boardTheme).toBe('wood');
    expect(svc.pieceSet).toBe('merida');
    expect(svc.stockfishDepth).toBe(24);     // serverseitig 50 → geklemmt
    expect(svc.puzzleDifficulty).toBe('hard');
    expect(svc.bookStockfishDepth).toBe(8);
  });
});
