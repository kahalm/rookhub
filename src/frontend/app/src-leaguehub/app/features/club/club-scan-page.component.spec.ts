import { ExternalEngineService } from '@rh/features/analysis/external-engine.service';
import { provideTestClub } from '../../core/club-context.testing';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '@rh/core/auth.service';
import { ClubApiService, ClubClient } from '../../core/club-api.service';
import { ClubMatch, LeagueScanState } from '../../core/club.models';
import { AUTO_MINE_KEY } from '../../core/auto-my-games';
import { ClubScanPageComponent } from './club-scan-page.component';

const PLY = (w: number, written: string, san: string, uci: string, extra = {}) =>
  ({ w, written, san, uci, match: 'exact', uncertain: false, ...extra });

const STATE: LeagueScanState = {
  scan: { id: 7, status: 'done', notationLanguage: 'de', createdAt: '2026-09-28T08:00:00Z', rounds: 1, moveCount: 4,
    uncertainCount: 1, unresolvedCount: 0 },
  notationLanguage: 'de',
  written: ['e4', 'e5', 'Sf3?', 'Sc6'],
  boxes: [null, null, null, null],
  plies: [
    PLY(0, 'e4', 'e4', 'e2e4'), PLY(1, 'e5', 'e5', 'e7e5'),
    PLY(2, 'Sf3?', 'Nf3', 'g1f3', { match: 'fuzzy', uncertain: true, options: [
      { san: 'Nf3', uci: 'g1f3', match: 'fuzzy', reach: 1, preview: ['Nc6'] },
      { san: 'Nh3', uci: 'g1h3', match: 'guess', reach: 1, preview: ['Nc6'] }] }),
    PLY(3, 'Sc6', 'Nc6', 'b8c6'),
  ],
  unresolved: [], unresolvedFrom: null,
  white: 'Oberschmid', black: 'Hengl', event: 'Simultan', date: '5.6.26', result: '0-1', ownerSide: 'white',
};
const MATCH = (blackLeague: boolean): ClubMatch => ({
  white: { league: true, ambiguous: false, name: 'Oberschmid, Patrik', fide: '900', club: true, candidates: [] },
  black: blackLeague ? { league: true, ambiguous: false, name: 'Hengl, Philip', fide: '222', club: false, candidates: [] }
    : { league: false, ambiguous: false, name: null, fide: null, club: false, candidates: [] },
});

/** Auszug aus `public/i18n/de.json` → `sheetEdit` (die Werkbank-Texte, die diese Specs prüfen). */
const SHEET_DE = {
  confirm: 'Stimmt so', delete: 'Zug löschen', deleted: 'Zug gelöscht.', options: 'Mögliche Lesarten',
  showPhoto: 'Ganzes Foto zeigen', hidePhoto: 'Ganzes Foto ausblenden', photo: 'Foto {{n}}', page: 'Seite {{n}}',
  status: { waiting: 'Wartet auf den Leser', reading: 'Wird gelesen', longWait: 'Länger als üblich – der Leser läuft gerade wohl nicht.',
    sinceDaysHoursOne: 'seit\u00A01\u00A0Tag {{hours}}\u00A0Std.' },
};

describe('ClubScanPageComponent', () => {
  afterEach(() => localStorage.removeItem(AUTO_MINE_KEY));
  let fixture: ComponentFixture<ClubScanPageComponent>;
  let api: jasmine.SpyObj<ClubClient>;
  let params: Record<string, string>;
  let clubApi: { client: () => ClubClient; addToMyGames: jasmine.Spy };
  let loggedIn: boolean;
  let perms: string[] | null;
  let routeData: Record<string, unknown>;

  beforeEach(() => {
    perms = null;   // null = alle Rechte
    params = { id: '7' };
    routeData = {};
    api = jasmine.createSpyObj<ClubClient>('ClubClient', ['scan', 'photo', 'match', 'players', 'resolve', 'addGame', 'discard',
      'game', 'clubSheet', 'clubSheetPhoto', 'clubResolve', 'correctMoves', 'pairings', 'scans', 'merge', 'gameEvals']);
    api.pairings.and.resolveTo([]);
    api.gameEvals.and.rejectWith(new Error('keine Analyse'));
    api.scan.and.resolveTo(structuredClone(STATE));
    api.photo.and.rejectWith(new Error('kein Foto'));
    api.match.and.resolveTo(MATCH(true));
    api.players.and.resolveTo([]);
    clubApi = { client: () => api, addToMyGames: jasmine.createSpy('addToMyGames') };
    loggedIn = true;
  });

  function create(): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ClubScanPageComponent],
      providers: [
        provideTestClub(),
        { provide: ExternalEngineService, useValue: { listEngines: () => of({ hasCredentials: false, tokenInvalid: false, engines: [] }), analyse: () => of() } },
        provideRouter([]),
        provideTranslateService({ fallbackLang: 'de' }),
        { provide: ClubApiService, useValue: clubApi },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: routeData } } },
        { provide: AuthService, useValue: { has: (p: string) => !perms || perms.includes(p), currentUser: { username: 'patrik' }, get isLoggedIn() { return loggedIn; } } },
      ],
    });
    // Die Formular-Werkbank (0.816.0) ist geteilt und übersetzt — die Texte, auf die diese Specs schauen, wie in de.json.
    TestBed.inject(TranslateService).setTranslation('de', { sheetEdit: SHEET_DE, common: { undo: 'Rückgängig' } }, true);
    TestBed.inject(TranslateService).use('de');
    fixture = TestBed.createComponent(ClubScanPageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Korrigieren einer Vereinspartie (0.660.0): ohne aufbewahrtes Formular am Brett, Speichern ersetzt die Züge', fakeAsync(() => {
    params = { id: '12' };
    routeData = { game: true };
    api.game.and.resolveTo({ id: 12, year: 2026, white: 'Moser, Axel', black: 'Testdorf', result: '1/2-1/2', canDelete: true,
      pgn: '[White "Moser, Axel"]\n[Black "Testdorf"]\n\n1. d4 Nf6 2. c4 e6 1/2-1/2\n' } as never);
    api.clubSheet.and.rejectWith(new Error('404'));
    api.correctMoves.and.resolveTo({} as never);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(el.querySelector('h2')?.textContent).toContain('Vereinspartie korrigieren');
    expect(el.textContent).toContain('Moser, Axel – Testdorf (2026)');
    // z1-l-korrigieren-handy: der Zusatz steht hinter (i), „Speichern ↓" in der Zeile des Rücklinks, die Aktionen in der Zugzeile
    expect(el.textContent).not.toContain('korrigiert wird am Brett');
    expect(el.textContent).not.toContain('Ein Zug am Brett ersetzt');
    expect(el.querySelector('.club-intro .back-row button.to-save')?.textContent).toContain('Speichern ↓');
    // z2-l-korrigieren-kopfzeile: Partietitel in der Zeile der Überschrift
    expect(el.querySelector('.club-intro .scan-head .game-title')?.textContent).toContain('Moser, Axel – Testdorf (2026) · ½–½');
    expect(el.querySelector('.scan-check .where .where-actions')?.textContent).toContain('Stimmt so');
    (el.querySelector('.club-intro .scan-head .chk-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.club-intro .scan-hint')?.textContent).toContain('korrigiert wird am Brett');
    expect(el.querySelector('.club-intro .scan-hint')?.textContent).toContain('Ein Zug am Brett ersetzt');
    expect(c.s.plies().map(p => p.san)).toEqual(['d4', 'Nf6', 'c4', 'e6']);
    expect(api.scan).not.toHaveBeenCalled();
    expect(el.querySelector('lh-player-search')).toBeNull();                       // Namen ändert man unter „Bearbeiten"
    void c.save();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.correctMoves).toHaveBeenCalledWith(12, ['d4', 'Nf6', 'c4', 'e6'], jasmine.any(Array), null);
    expect(api.addGame).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Korrektur gespeichert.');
  }));

  // „Partie hier beenden“ (Folgefix 2026-11-22): das Ende geht als sheetEnd an PUT …/moves; nach dem Neuladen liest ein Zug am
  // Ende nicht weiter. Dazu der Fall der Partien 258/262 (per API ohne plies gekürzt: gespeicherter Stand länger als die Partie).
  const sp = (w: number, written: string, san: string, uci: string) => ({ w, written, san, uci, match: 'written', uncertain: false });
  const SHEET_PLIES = [sp(0, 'e4', 'e4', 'e2e4'), sp(1, 'e5', 'e5', 'e7e5'), sp(2, 'Sf3', 'Nf3', 'g1f3'), sp(3, 'Sc6', 'Nc6', 'b8c6'),
    sp(4, 'Lb5', 'Bb5', 'f1b5'), sp(5, 'a6', 'a6', 'a7a6')];
  const SHEET_WRITTEN = ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5', 'a6', 'Lxc6', '?'];
  function korrigieren(pgnMoves: string, sheet: object) {
    params = { id: '12' };
    routeData = { game: true };
    api.game.and.resolveTo({ id: 12, year: 2026, white: 'A', black: 'B', result: '1-0', canDelete: true, pgn: `${pgnMoves} 1-0\n` } as never);
    api.clubSheet.and.resolveTo({ scanId: 3, notationLanguage: 'de', written: SHEET_WRITTEN, pageCount: 1, ...sheet } as never);
    api.clubSheetPhoto.and.rejectWith(new Error('kein Foto'));
    api.clubResolve.and.returnValue(of({ plies: [], unresolved: [], unresolvedFrom: null }));
    api.correctMoves.and.resolveTo({} as never);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    return { el, c: fixture.componentInstance };
  }

  it('Korrigieren + „Partie hier beenden“: Speichern schickt sheetEnd mit, die offenen Einträge sind weg', fakeAsync(() => {
    const { el, c } = korrigieren('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6', { plies: SHEET_PLIES, unresolved: ['Lxc6', '?'], unresolvedFrom: 6 });
    expect(el.querySelector('.unresolved')).not.toBeNull();
    c.s.go(4);
    c.s.truncate();
    fixture.detectChanges();
    expect(el.querySelector('.unresolved')).toBeNull();
    void c.save();
    flushMicrotasks();
    expect(api.correctMoves).toHaveBeenCalledWith(12, ['e4', 'e5', 'Nf3', 'Nc6'], jasmine.any(Array), 4);
  }));

  it('Korrigieren nach dem Neuladen (sheetEnd gespeichert): ein Zug am Ende ohne Formular-Eintrag, kein Weiterlesen', fakeAsync(() => {
    const { el, c } = korrigieren('1. e4 e5 2. Nf3 Nc6', { plies: SHEET_PLIES.slice(0, 4), unresolved: [], unresolvedFrom: null, sheetEnd: 4 });
    expect(el.querySelector('.unresolved')).toBeNull();
    c.s.go(4);
    fixture.detectChanges();
    expect(el.querySelector('.end-actions .truncate')).toBeNull();          // nichts mehr zu beenden
    c.s.play('Bc4');
    expect(api.clubResolve).not.toHaveBeenCalled();
    expect(c.s.plies()[4].w).toBeNull();
    void c.save();
    flushMicrotasks();
    expect(api.correctMoves).toHaveBeenCalledWith(12, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], jasmine.any(Array), 4);
  }));

  it('Partien 258/262: per API ohne plies gekürzt — am Ende „Partie hier beenden“ legt das Ende einmal ab', fakeAsync(() => {
    // gespeicherter Stand (6 Halbzüge) länger als die Partie (4): der Abgleich zeigt die 4, der Rest des Formulars bleibt übrig
    const { el, c } = korrigieren('1. e4 e5 2. Nf3 Nc6', { plies: SHEET_PLIES, unresolved: [], unresolvedFrom: null });
    expect(c.s.plies().map(p => p.w)).toEqual([0, 1, 2, 3]);
    c.s.go(4);
    fixture.detectChanges();
    expect(c.s.restInfo()).toEqual({ count: 4 });
    expect(el.querySelector('.end-actions .truncate')).not.toBeNull();
    c.s.endHere();
    c.s.play('Bc4');
    expect(api.clubResolve).not.toHaveBeenCalled();
    void c.save();
    flushMicrotasks();
    expect(api.correctMoves).toHaveBeenCalledWith(12, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], jasmine.any(Array), 4);
  }));

  it('Korrigieren (0.756.0): zeigt die Bewertungskurve der gespeicherten Partie, ein Klick springt zum Zug', fakeAsync(() => {
    params = { id: '12' };
    routeData = { game: true };
    api.game.and.resolveTo({ id: 12, year: 2026, white: 'A', black: 'B', result: '*', canDelete: true,
      pgn: '1. d4 Nf6 2. c4 e6 *' } as never);
    api.clubSheet.and.rejectWith(new Error('404'));
    api.gameEvals.and.resolveTo({ status: 'done', analyzed: 4, total: 4, targetDepth: 20, final: { cp: 10, mate: null },
      plies: [20, 15, 900, 10].map((cp, ply) => ({ ply, cp, mate: null, depth: 20, playedUci: '' })) } as never);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(api.gameEvals).toHaveBeenCalledWith(12);
    expect(el.querySelector('.eval-curve app-eval-graph')).not.toBeNull();
    expect(c.savedSans()).toEqual(['d4', 'Nf6', 'c4', 'e6']);
    expect(el.querySelectorAll('.eval-curve .dot').length).toBeGreaterThan(0);  // das Zickzack ist markiert
  }));

  it('Korrigieren: fremde Partie (kein Recht) → „Partie nicht gefunden"', fakeAsync(() => {
    params = { id: '12' };
    routeData = { game: true };
    api.game.and.resolveTo({ id: 12, white: 'A', black: 'B', result: '*', canDelete: false, pgn: '1. e4 *' } as never);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.textContent).toContain('Partie nicht gefunden');
    // d5-l-partie-nicht-gefunden-satzbau: kein bezugloses „Sie" neben dem „du", keine schiefe Klammer.
    const gate = el.querySelector('section.gate p')!.textContent!.trim();
    expect(gate).toBe('Die Partie ist gelöscht, oder du darfst sie nicht korrigieren — das dürfen nur, wer sie hochgeladen hat, und die Verwalter.');
  }));

  it('übernimmt Kopfdaten und springt auf die unsichere Stelle; die Vorschau zeigt „Testdorf" statt meines Namens', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.s.cursor()).toBe(2);
    expect(c.f.year()).toBe(2026);
    expect(c.f.result()).toBe('0-1');
    expect(el.querySelector('.where')?.textContent).toContain('Sf3');       // deutsche Figuren
    expect(el.querySelector('.preview')?.textContent).toContain('2026 · Testdorf – Hengl, Philip · 0–1');
    expect(el.textContent).toContain('Ligaspieler: Hengl, Philip');
    expect(el.textContent).not.toContain('Kein Ligaspieler erkannt');
  }));

  it('am Handy (390 px): oben der Ausschnitt der Zeile, die Lesarten und „Stimmt so", darunter das Brett', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 600;
    const blob: Blob = await new Promise(r => canvas.toBlob(b => r(b!), 'image/png'));
    const st = structuredClone(STATE);
    st.boxes = [null, null, [100, 300, 400, 340], null];
    api.scan.and.resolveTo(st);
    api.photo.and.resolveTo(blob);
    const el = create();
    el.style.display = 'block';
    el.style.width = '390px';
    await fixture.whenStable();
    fixture.detectChanges();
    const img = el.querySelector('.scan-photo img') as HTMLImageElement;
    if (!img.complete || !img.naturalWidth) await new Promise(r => img.addEventListener('load', r, { once: true }));
    img.dispatchEvent(new Event('load'));
    fixture.detectChanges();
    const check = el.querySelector('.scan-check') as HTMLElement, board = el.querySelector('.scan-board') as HTMLElement;
    expect(check.querySelector('.crop-frame')).not.toBeNull();                        // die Zeile des Formulars
    expect(check.textContent).toContain('Mögliche Lesarten');
    expect(check.textContent).toContain('Stimmt so');
    expect(check.getBoundingClientRect().bottom).toBeLessThanOrEqual(board.getBoundingClientRect().top);
    el.style.width = '1300px';                                                       // breit: Foto | Brett | Prüfen
    expect(check.getBoundingClientRect().left).toBeGreaterThan(board.getBoundingClientRect().left);
  });

  // UX-036: am Handy lag „In die Vereins-Datenbank übernehmen" bei 2 750 von 3 022 px — hinter Zugliste und GANZEM Foto,
  // dessen Ausschnitt oben schon steht. Jetzt ist das ganze Foto am Handy eingeklappt, am PC steht es wie bisher.
  it('am Handy (390 px) ist das ganze Foto eingeklappt, „Ganzes Foto zeigen" klappt es auf; breit steht es immer da (UX-036)', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 600;
    const blob: Blob = await new Promise(r => canvas.toBlob(b => r(b!), 'image/png'));
    api.photo.and.resolveTo(blob);
    const el = create();
    el.style.display = 'block';
    el.style.width = '390px';
    await fixture.whenStable();
    fixture.detectChanges();
    const shown = (sel: string) => { const e = el.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none'; };
    expect(shown('.scan-photo .photo-scroll')).toBeFalse();
    expect(shown('.scan-photo .photo-zoom')).toBeFalse();
    const toggle = el.querySelector('.scan-photo .photo-toggle button') as HTMLButtonElement;
    expect(shown('.scan-photo .photo-toggle')).toBeTrue();
    expect(toggle.textContent?.trim()).toBe('Ganzes Foto zeigen');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(shown('.scan-photo .photo-scroll')).toBeTrue();
    expect(toggle.textContent?.trim()).toBe('Ganzes Foto ausblenden');
    toggle.click();
    fixture.detectChanges();
    el.style.width = '1300px';                                                    // PC: Foto | Brett | Prüfen, ohne Schalter
    expect(shown('.scan-photo .photo-scroll')).toBeTrue();
    expect(shown('.scan-photo .photo-toggle')).toBeFalse();
  });

  // UX-036 (Charakterisierung): am PC Foto | Brett | Prüfen nebeneinander, der Speicherteil (Namen, Übernehmen) in voller
  // Breite UNTER der ganzen Werkbank — das bleibt so.
  it('breit (1300 px): Foto | Brett | Prüfen nebeneinander, Namen und „Übernehmen" in voller Breite darunter (UX-036)', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 600;
    const blob: Blob = await new Promise(r => canvas.toBlob(b => r(b!), 'image/png'));
    api.photo.and.resolveTo(blob);
    const el = create();
    el.style.display = 'block';
    el.style.width = '1300px';
    await fixture.whenStable();
    fixture.detectChanges();
    const box = (sel: string) => (el.querySelector(sel) as HTMLElement).getBoundingClientRect();
    const photo = box('.scan-photo'), board = box('.scan-board'), check = box('.scan-check'), moves = box('.scan-moves');
    const layout = box('.scan-layout'), save = box('section.save-panel');
    expect(photo.right).toBeLessThanOrEqual(board.left);
    expect(board.right).toBeLessThanOrEqual(check.left);
    expect(check.bottom).toBeLessThanOrEqual(moves.top);
    for (const r of [photo, board, check, moves]) expect(save.top).toBeGreaterThanOrEqual(r.bottom);
    expect(Math.abs(save.left - layout.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(save.width - layout.width)).toBeLessThanOrEqual(1);
    expect(save.top - Math.max(photo.bottom, board.bottom, moves.bottom)).toBeCloseTo(28, 0);   // Abstand wie bisher
  });

  // UX-036: am Handy begann das Brett bei 741 px und ragte über den Rand; Namen und „Übernehmen" standen hinter Zugliste und
  // Foto. Jetzt: Prüfen (Ausschnitt/Lesung) → Brett in Inhaltsbreite → Speicherteil → Zugliste → Foto, ohne Seiten-Überlauf.
  it('am Handy (390 px): Lesung, Brett in voller Breite, dann Namen und „Übernehmen", erst danach Zugliste und Foto (UX-036)', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 600;
    const blob: Blob = await new Promise(r => canvas.toBlob(b => r(b!), 'image/png'));
    const st = structuredClone(STATE);
    st.boxes = [null, null, [100, 300, 400, 340], null];
    api.scan.and.resolveTo(st);
    api.photo.and.resolveTo(blob);
    const el = create();
    Object.assign(el.style, { display: 'block', width: '390px', padding: '0 16px', boxSizing: 'border-box', overflowX: 'hidden' });
    await fixture.whenStable();
    fixture.detectChanges();
    const box = (sel: string) => (el.querySelector(sel) as HTMLElement).getBoundingClientRect();
    const check = box('.scan-check'), board = box('.scan-board app-chess-board'), save = box('section.save-panel');
    const moves = box('.scan-moves'), photo = box('.scan-photo');
    expect(check.bottom).toBeLessThanOrEqual(board.top);
    expect(board.bottom).toBeLessThanOrEqual(save.top);
    expect(save.bottom).toBeLessThanOrEqual(moves.top);
    expect(moves.bottom).toBeLessThanOrEqual(photo.top);
    expect(Math.abs(board.width - 358)).toBeLessThanOrEqual(1);                       // 390 minus 2 × 16 px Seitenrand
    expect(board.height).toBeLessThanOrEqual(window.innerHeight);
    const pri = [...el.querySelectorAll('section.save-panel button')].find(b => b.textContent?.includes('In die Vereins-Datenbank übernehmen'));
    expect(pri).toBeTruthy();
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    const layout = el.querySelector('.scan-layout') as HTMLElement;
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  });

  // UI-Sweep 2026-10-11 (d2-l-korrigieren-layout): der Hinweis zu den orangen Stellen steht hinter (i)
  it('Hinweis „Orange markiert …" erst nach Tipp auf (i)', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('.club-intro')?.textContent).not.toContain('Orange markiert');
    (el.querySelector('.club-intro .scan-head .chk-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.club-intro .scan-hint')?.textContent).toContain('Orange markiert');
  }));

  it('„Weiter zu Namen & Übernehmen" oben und am Ende der Partie führen zum Speicherteil (UX-036)', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const panel = el.querySelector('section.save-panel') as HTMLElement;
    const scroll = spyOn(panel, 'scrollIntoView');
    // d2-l-korrigieren-layout: kürzer; z1-l-korrigieren-handy: rechts in der Zeile des Rücklinks
    const top = el.querySelector('.club-intro .back-row button.to-save') as HTMLButtonElement;
    expect(top.textContent).toContain('Namen & Übernehmen ↓');
    top.click();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.scan-check button.to-save')).toBeNull();            // mitten in der Partie: Prüfen geht vor
    const c = fixture.componentInstance;
    c.s.go(c.s.legalCount());                                                     // Ende der Partie (ohne Abschlussdialog)
    fixture.detectChanges();
    const end = el.querySelector('.scan-check button.to-save') as HTMLButtonElement;
    expect(end.textContent?.trim()).toBe('Weiter zu den Namen');
    end.click();
    expect(scroll).toHaveBeenCalledTimes(2);
    tick(1000);
  }));

  it('nach der letzten unsicheren Stelle kommt der Hinweis mit „Übernehmen" und „Weiter bearbeiten"', fakeAsync(() => {
    const st = structuredClone(STATE);
    st.boxes = [null, null, [100, 300, 400, 340], null];
    api.scan.and.resolveTo(st);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const dlg = el.querySelector('dialog.done-dlg') as HTMLDialogElement;
    expect(dlg.open).toBeFalse();
    expect(fixture.componentInstance.s.mark()).toEqual({ left: 10, top: 30, width: 30, height: 4, page: 1, uncertain: true });
    (Array.from(el.querySelectorAll('.scan-check button')).find(b => b.textContent?.trim() === 'Stimmt so') as HTMLButtonElement).click();
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
    expect(dlg.open).toBeTrue();
    expect(dlg.textContent).toContain('Alle unsicheren Stellen geprüft');
    (Array.from(dlg.querySelectorAll('button')).find(b => b.textContent?.includes('Weiter bearbeiten')) as HTMLButtonElement).click();
    expect(dlg.open).toBeFalse();
    tick(1000);
  }));

  it('eine andere Lesart wählen lässt den Rest neu lesen', fakeAsync(() => {
    create();
    flushMicrotasks();
    const c = fixture.componentInstance;
    api.resolve.and.returnValue(of({ plies: [PLY(3, 'Sc6', 'Nc6', 'b8c6')], unresolved: [] }));
    c.s.choose(STATE.plies[2].options![1]);
    expect(api.resolve).toHaveBeenCalledWith('7', ['e4', 'e5', 'Nh3'], 3);
    expect(c.s.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nh3', 'Nc6']);
  }));

  // UX-070: „Zug löschen" steht abgesetzt neben „Stimmt so" und lässt sich zurücknehmen.
  it('„Zug löschen" ist abgesetzt; danach holt „Rückgängig" den Zug samt Rest zurück', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const buttons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.scan-check button'));
    const del = buttons().find(b => b.textContent?.trim() === 'Zug löschen')!;
    const ok = buttons().find(b => b.textContent?.trim() === 'Stimmt so')!;
    expect(del.className).toContain('del');
    expect(del.className).not.toContain('btn-sec');
    expect(ok.className).toContain('btn-sec');
    expect(el.querySelector('.undo-line')).toBeNull();

    api.resolve.and.returnValue(of({ plies: [PLY(3, 'Sc6', 'Nc6', 'b8c6')], unresolved: [] }));
    del.click();
    fixture.detectChanges();
    expect(c.s.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nc6']);
    const undo = el.querySelector<HTMLButtonElement>('.undo-line button')!;
    expect(undo.textContent?.trim()).toBe('Rückgängig');

    undo.click();
    fixture.detectChanges();
    expect(c.s.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(c.s.cursor()).toBe(2);
    expect(el.querySelector('.undo-line')).toBeNull();
  }));

  it('ersetzt standardmäßig Testdorf-Spieler und die eigene Seite; eingreifen geht', fakeAsync(() => {
    api.match.and.resolveTo(MATCH(false));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.f.replace('white')()).toBeTrue();                             // Oberschmid: Testdorf UND ich
    expect(el.textContent).toContain('bleibt kein bekannter Gegner übrig');
    c.f.setReplace('white', false);                                         // dann bleibe ich als Ligaspieler stehen
    fixture.detectChanges();
    expect(el.textContent).not.toContain('bleibt kein Gegner');
    c.f.setOwner('black');                                                  // „angefasst" — die Wahl bleibt
    expect(c.f.replace('white')()).toBeFalse();
    expect(c.f.replace('black')()).toBeTrue();
  }));

  it('„Meintest du …": ein ähnlicher Ligaspieler unter einem unerkannten Namen, ein Klick setzt ihn (0.596.0)', fakeAsync(() => {
    const philip = { name: 'Hengl, Philip', fide: '222', teams: ['Absam'], club: false };
    const m = MATCH(false);
    m.black = { ...m.black, similar: [philip] };
    api.match.and.resolveTo(m);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const chip = el.querySelector('.quick-pick button') as HTMLButtonElement;
    expect(chip.textContent!.trim()).toBe('Hengl, Philip');
    chip.click();
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.f.name('black')()).toBe('Hengl, Philip');
    expect(c.f.matchText('black')).toBe('Ligaspieler: Hengl, Philip');
    expect(el.querySelector('.quick-pick')).toBeNull();
    tick(1000);
  }));

  it('ein Treffer der Spielersuche (auch aus der Megabase) setzt Namen und FIDE-ID', fakeAsync(() => {
    create();
    flushMicrotasks();
    const c = fixture.componentInstance;
    c.f.pickPerson('black', { name: 'Hengl, Peter', fide: '777', teams: [], club: false, league: false, source: 'mega' });
    expect(c.f.name('black')()).toBe('Hengl, Peter');
    expect(c.f.matchText('black')).toBe('nicht in Liga — aus der Megabase: Hengl, Peter (FIDE 777)');
    expect(c.f.problem()).toBeNull();
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    api.addGame.and.resolveTo({ id: 13, anonymized: true });
    void c.save();
    flushMicrotasks();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.objectContaining({ black: 'Hengl, Peter', blackFide: '777' }), '7');
    // Eine ältere Fassung blieb stehen: die Seite sagt, dass ein Verwalter entscheidet.
    const text = () => (fixture.nativeElement as HTMLElement).querySelector('.ok-text')?.textContent ?? '';
    expect(text()).not.toContain('Verwalter');
    fixture.componentInstance.possibleDuplicates.set(1);
    fixture.detectChanges();
    expect(text()).toContain('bis ein Verwalter');
    tick(1000);
  }));

  it('Übernehmen schickt Züge, Seiten und Einlesung; danach bleibt die Seite mit PGN und „Meine Partien" stehen', fakeAsync(() => {
    localStorage.setItem(AUTO_MINE_KEY, '0');                       // hier von Hand — die Automatik prüft der nächste Test
    const el = create();
    flushMicrotasks();
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    api.addGame.and.resolveTo({ id: 11, anonymized: true });
    void fixture.componentInstance.save();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.objectContaining({
      moves: ['e4', 'e5', 'Nf3', 'Nc6'], white: 'Oberschmid', black: 'Hengl', year: 2026, result: '0-1',
      whiteReplace: true, blackReplace: false,
    }), '7');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(el.textContent).toContain('In die Vereins-Datenbank übernommen.');
    expect(el.querySelector('.save-panel .btn-pri')).toBeNull();                          // kein zweites Mal

    // PGN mit den Namen wie im Formular (nicht „Testdorf"), als Text kopieren
    const written: string[] = [];
    spyOn(navigator.clipboard, 'writeText').and.callFake(async (t: string) => { written.push(t); });
    (Array.from(el.querySelectorAll('button')).find(b => b.textContent?.trim() === 'PGN kopieren') as HTMLButtonElement).click();
    flushMicrotasks();
    expect(written[0]).toContain('[White "Oberschmid"]');
    expect(written[0]).toContain('1. e4 e5 2. Nf3 Nc6 0-1');

    clubApi.addToMyGames.and.resolveTo({ imported: 1, duplicates: 0, ids: [42] });
    (Array.from(el.querySelectorAll('button')).find(b => b.textContent?.includes('Zu meinen Partien')) as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(clubApi.addToMyGames).toHaveBeenCalledWith(jasmine.stringContaining('[Black "Hengl"]'));
    expect(el.textContent).toContain('In deinen Partien gespeichert.');
    tick(1000);
  }));

  it('Ligapaarung (0.678.0): der eindeutige Vorschlag ist vorgewählt, eine Wahl setzt Spieler und Jahr und geht beim Übernehmen mit', fakeAsync(() => {
    localStorage.setItem(AUTO_MINE_KEY, '0');
    const exact = { id: 42, label: '2025/26 · Landesliga · Runde 2 · Brett 4 (04.10.2025)', white: 'Oberschmid, Patrik', whiteFide: '900',
      black: 'Hengl, Philip', blackFide: '222', result: '0 - 1', whiteOwnClub: true, blackOwnClub: false, exact: true };
    api.pairings.and.resolveTo([exact]);
    const el = create();
    flushMicrotasks();
    tick(1000); flushMicrotasks();
    fixture.detectChanges();
    expect(api.pairings).toHaveBeenCalledWith(jasmine.objectContaining({ whiteFide: '900', blackFide: '222', date: '5.6.26', year: 2026 }));
    const sel = el.querySelector('select.pairing-pick') as HTMLSelectElement;
    expect(sel.value).toBe('42');

    sel.value = '';
    sel.dispatchEvent(new Event('change'));
    sel.value = '42';
    sel.dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.f.year()).toBe(2025);              // Jahr aus dem Rundentermin
    tick(1000); flushMicrotasks();

    api.addGame.and.resolveTo({ id: 11, anonymized: true });
    void fixture.componentInstance.save();
    flushMicrotasks();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.objectContaining({ leagueGameId: 42, whiteFide: '900', blackFide: '222', whiteReplace: true }), '7');

    fixture.componentInstance.f.choosePairing('');
    expect(fixture.componentInstance.f.pairingId()).toBeNull();
    tick(1000);
  }));

  it('vorläufige Ligapaarung (0.832.0): ohne genauen Treffer vorgewählt, mit Etikett „vorläufig“, geht beim Übernehmen mit', fakeAsync(() => {
    localStorage.setItem(AUTO_MINE_KEY, '0');
    const open = (id: number, extra: object) => ({ id, label: `2026/27 · Gebietsklasse · Runde 3 · Brett ${id - 70} (24.10.2026)`,
      white: 'Sparkasse Jenbach 2', whiteFide: null, black: 'Schwaz', blackFide: null, result: '', whiteOwnClub: false,
      blackOwnClub: true, exact: true, open: true, ...extra });
    api.pairings.and.resolveTo([open(72, { provisional: true, uncertain: true }), open(74, {})]);
    const el = create();
    flushMicrotasks();
    tick(1000); flushMicrotasks();
    fixture.detectChanges();
    const sel = el.querySelector('select.pairing-pick') as HTMLSelectElement;
    expect(sel.value).toBe('72');                                       // zwei „genaue“ leere Bretter — die vorläufige gewinnt
    const label = Array.from(sel.options).find(o => o.value === '72')!.textContent!;
    expect(label).toContain('vorläufig (Aufstellung noch nicht auf chess-results)');
    expect(label).toContain('Brett geschätzt');
    expect(Array.from(sel.options).find(o => o.value === '74')!.textContent).not.toContain('vorläufig');

    api.addGame.and.resolveTo({ id: 11, anonymized: true });
    void fixture.componentInstance.save();
    flushMicrotasks();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.objectContaining({ leagueGameId: 72 }), '7');
    tick(1000);
  }));

  it('„Automatisch zu meinen Partien": standardmäßig an, legt nach dem Übernehmen die Kopie an; Abwählen merkt sich das Gerät', fakeAsync(() => {
    localStorage.removeItem(AUTO_MINE_KEY);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const box = el.querySelector('.auto-mine input') as HTMLInputElement;
    expect(box.checked).toBeTrue();
    api.addGame.and.resolveTo({ id: 11, anonymized: true });
    clubApi.addToMyGames.and.resolveTo({ imported: 1, duplicates: 0, ids: [42] });
    void fixture.componentInstance.save();
    flushMicrotasks();
    fixture.detectChanges();
    expect(clubApi.addToMyGames).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.exporter.myGameId()).toBe(42);

    fixture.componentInstance.setAutoMine(false);
    expect(localStorage.getItem(AUTO_MINE_KEY)).toBe('0');
    fixture.componentInstance.setAutoMine(true);
    expect(localStorage.getItem(AUTO_MINE_KEY)).toBeNull();
    tick(1000);
  }));

  it('ein ausgewählter Ligaspieler bringt seine Elo mit', fakeAsync(() => {
    create();
    flushMicrotasks();
    const c = fixture.componentInstance;
    c.f.pickPerson('black', { name: 'Hengl, Philip', fide: '222', teams: ['Absam'], club: false, league: true, elo: 2172 });
    expect(c.f.elo('black')()).toBe(2172);
    tick(1000);
  }));

  // 0.736.0, Wunsch 2026-10-10: zwei Fotos derselben Seite — umschalten, und getrennte Einlesungen zusammenführen
  it('weitere Fotos derselben Seite: „Foto 2" holt das zweite Foto, die Markierung gehört nur zum ersten', fakeAsync(() => {
    const st = structuredClone(STATE);
    st.viewCounts = [1];
    api.scan.and.resolveTo(st);
    api.photo.and.resolveTo(new Blob(['x'], { type: 'image/jpeg' }));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const buttons = Array.from(el.querySelectorAll('.views button')) as HTMLButtonElement[];
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Foto 1', 'Foto 2']);
    buttons[1].click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.photo).toHaveBeenCalledWith('7', 1, 1);
    expect(fixture.componentInstance.ph.shownView()).toBe(1);
    expect(el.querySelector('.photo-mark')).toBeNull();
  }));

  it('„Mit anderem Foto zusammenführen": andere offene Einlesungen zur Wahl, nach Rückfrage zusammengeführt und neu geladen', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    api.scans.and.resolveTo([
      { ref: '7', scan: { ...STATE.scan } },
      { ref: '9', scan: { ...STATE.scan, id: 9, white: 'Florian', black: 'Frank', moveCount: 70 } },
    ]);
    api.merge.and.resolveTo(structuredClone(STATE));
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
    (el.querySelector('.merge-open') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    const choices = Array.from(el.querySelectorAll('.merge-list button')) as HTMLButtonElement[];
    expect(choices.length).toBe(1);                                                  // nicht sich selbst
    expect(choices[0].textContent).toContain('#9 · Florian – Frank · 70 Halbzüge');
    const before = api.scan.calls.count();
    choices[0].click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.merge).toHaveBeenCalledWith('7', '9');
    expect(api.scan.calls.count()).toBeGreaterThan(before);
    expect(el.querySelector('.merge-list')).toBeNull();
    tick(1000);
  }));

  it('über einen Teilen-Link gibt es kein Zusammenführen', fakeAsync(() => {
    loggedIn = false;
    params = { token: 'TOK', key: 'geheim' };
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('.merge-open')).toBeNull();
    tick(1000);
  }));

  it('ohne Anmeldung gibt es „Zu meinen Partien" nicht', fakeAsync(() => {
    loggedIn = false;
    params = { token: 'TOK', key: 'geheim' };
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.textContent).toContain('PGN herunterladen');
    expect(el.textContent).not.toContain('Zu meinen Partien');
    tick(1000);
  }));

  it('über einen Teilen-Link: Schlüssel statt Nummer, zurück auf die Hochladeseite des Links', fakeAsync(() => {
    params = { token: 'TOK', key: 'geheim' };
    create();
    flushMicrotasks();
    expect(api.scan).toHaveBeenCalledWith('geheim');
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    api.addGame.and.resolveTo({ id: 12, anonymized: true });
    void fixture.componentInstance.save();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.any(Object), 'geheim');
    expect(router.navigate).not.toHaveBeenCalled();
    const back = (fixture.nativeElement as HTMLElement).querySelector('.ok-text a') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toContain('/s/TOK/hochladen');                      // zurück auf die Hochladeseite des Links
    tick(1000);
  }));

  // UX-034 (a): früher bei JEDEM Fehler außer 404 still alle 3 s nachfragen und „Lade …" — ohne Meldung, ohne Rückweg.
  it('Serverfehler (500): gleich Klartext mit „Neu laden" und „← Deine Formulare", kein stilles Nachfragen', fakeAsync(() => {
    api.scan.and.rejectWith(new HttpErrorResponse({ status: 500 }));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Lade …');
    const gate = el.querySelector('section.gate')!;
    expect(gate.textContent).toContain('Das Formular lässt sich gerade nicht laden');
    expect(gate.textContent).toContain('Der Server hatte ein Problem (500)');
    expect(gate.querySelector('a')?.getAttribute('href')).toBe('/verein/neu?art=formular');
    tick(9000);
    flushMicrotasks();
    expect(api.scan).toHaveBeenCalledTimes(1);

    api.scan.and.resolveTo(structuredClone(STATE));
    (gate.querySelector('button') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.scan).toHaveBeenCalledTimes(2);
    expect(el.querySelector('section.gate')).toBeNull();
    expect(el.textContent).toContain('Partieformular prüfen');
  }));

  it('vorübergehend nicht erreichbar: nach drei Fehlversuchen ein Hinweis, das Nachfragen läuft weiter und heilt', fakeAsync(() => {
    api.scan.and.rejectWith(new HttpErrorResponse({ status: 502 }));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('section.gate')).toBeNull();          // ein Aussetzer bleibt still
    tick(3000); flushMicrotasks();
    tick(3000); flushMicrotasks();
    fixture.detectChanges();
    expect(api.scan).toHaveBeenCalledTimes(3);
    expect(el.querySelector('section.gate')?.textContent).toContain('nicht erreichbar');
    expect(el.querySelector('section.gate')?.textContent).toContain('im Hintergrund weiter');

    api.scan.and.resolveTo(structuredClone(STATE));
    tick(3000); flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('section.gate')).toBeNull();
    expect(el.textContent).toContain('Partieformular prüfen');
  }));

  // Nacharbeit UX-034: „Neu laden" mitten in einem laufenden Abruf (der retryInterceptor hält einen 502 über 3 s offen)
  // startete eine ZWEITE Nachfrage-Kette — doppelte Last, und nach dem Lesen liefen loadSheet/Namen/Foto zweimal.
  it('„Neu laden" während eines laufenden Abrufs: danach genau ein Abruf je Takt, das fertige Formular kommt einmal an', fakeAsync(() => {
    const pending: { res: (v: LeagueScanState) => void; rej: (e: unknown) => void }[] = [];
    const bad = () => new HttpErrorResponse({ status: 502 });
    api.scan.and.callFake(() => new Promise<LeagueScanState>((res, rej) => pending.push({ res, rej })));
    const el = create();
    const fail = (n: number) => { pending[n].rej(bad()); flushMicrotasks(); };
    const clickReload = () => {
      fixture.detectChanges();
      const btn = Array.from(el.querySelectorAll('section.gate button')).find(b => b.textContent?.includes('Neu laden'));
      (btn as HTMLButtonElement).click();
      flushMicrotasks();
    };
    // drei Fehlversuche → Karte
    fail(0); tick(3000); fail(1); tick(3000); fail(2);
    fixture.detectChanges();
    expect(el.querySelector('section.gate')?.textContent).toContain('im Hintergrund weiter');
    tick(3000);                                                   // 4. Abruf hängt (Backoff des Interceptors)
    expect(api.scan).toHaveBeenCalledTimes(4);
    spyOnProperty(document, 'visibilityState', 'get').and.returnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));        // zurück auf der Seite: wartet auf den laufenden Abruf
    flushMicrotasks();
    expect(api.scan).toHaveBeenCalledTimes(4);
    clickReload();                                                // 5. Abruf — der 4. ist überholt
    expect(api.scan).toHaveBeenCalledTimes(5);
    fail(3);                                                      // der überholte scheitert: plant NICHTS
    fail(4);                                                      // der aktuelle scheitert: plant den nächsten Takt
    tick(3000); flushMicrotasks();
    expect(api.scan).toHaveBeenCalledTimes(6);                    // eine Kette, nicht zwei
    fail(5); tick(3000); flushMicrotasks();
    expect(api.scan).toHaveBeenCalledTimes(7);
    fail(6);                                                      // wieder drei in Folge → Karte
    tick(3000);                                                   // 8. Abruf hängt
    expect(api.scan).toHaveBeenCalledTimes(8);
    clickReload();                                                // 9. Abruf
    pending[8].res(structuredClone(STATE)); flushMicrotasks();    // der aktuelle liefert das fertige Formular
    pending[7].res(structuredClone(STATE)); flushMicrotasks();    // der überholte auch — darf nichts mehr tun
    fixture.detectChanges();
    expect(el.textContent).toContain('Partieformular prüfen');
    expect(api.photo).toHaveBeenCalledTimes(1);
    expect(api.match).toHaveBeenCalledTimes(1);
    tick(9000); flushMicrotasks();
    expect(api.scan).toHaveBeenCalledTimes(9);                    // fertig gelesen: kein Nachfragen mehr
  }));

  // UX-033: die Formular-Sperre hatte weder „Angemeldet als" noch einen Weg weiter.
  it('ohne Beitragsrecht: „Angemeldet als", fehlendes Recht, Anfrage und zurück zu den Vereinspartien — kein Abruf', () => {
    perms = ['league.view'];
    const el = create();
    const gate = el.querySelector('lh-access-gate')!;
    expect(gate.textContent).toContain('Angemeldet als patrik.');
    expect(gate.textContent).toContain('Zum Einlesen von Partieformularen fehlt dir noch die Freigabe');
    expect(gate.textContent).toContain('Freischaltung anfragen');
    expect(Array.from(gate.querySelectorAll('a')).find(a => a.textContent?.includes('Zu den Vereinspartien'))?.getAttribute('href')).toBe('/verein');
    expect(api.scan).not.toHaveBeenCalled();
  });

  it('ganz ohne Recht: der allgemeine Satz, ohne Rückweg zu den Vereinspartien', () => {
    perms = [];
    const el = create();
    const gate = el.querySelector('lh-access-gate')!;
    expect(gate.textContent).toContain('Partieformulare einlesen dürfen Admins und die Vereinsgruppen der teilnehmenden Vereine.');
    expect(gate.textContent).toContain('Angemeldet als patrik.');
    expect(gate.textContent).not.toContain('Zu den Vereinspartien');
  });

  // d7-l-gate-korrigieren-text-passt-nicht: gesperrt ist dort das Korrigieren, nicht das Einlesen von Formularen
  it('Korrigieren ohne Beitragsrecht: Sperrkarte spricht vom Korrigieren, die Anfrage auch', () => {
    perms = ['league.view'];
    routeData = { game: true };
    const el = create();
    const gate = el.querySelector('lh-access-gate')!;
    expect(gate.textContent).toContain('Zum Korrigieren von Vereinspartien fehlt dir noch die Freigabe');
    expect(gate.textContent).not.toContain('Partieformular');
    const req = gate.querySelector('a[href^="mailto:"]')!.getAttribute('href')!;
    expect(decodeURIComponent(req)).toContain('für das Korrigieren von Vereinspartien frei');
    expect(api.game).not.toHaveBeenCalled();
  });

  it('Korrigieren ganz ohne Recht: „Vereinspartien korrigieren dürfen …“', () => {
    perms = [];
    routeData = { game: true };
    const el = create();
    expect(el.querySelector('lh-access-gate')!.textContent)
      .toContain('Vereinspartien korrigieren dürfen Admins und die Vereinsgruppen der teilnehmenden Vereine.');
  });
  // 0.817.0 (Wunsch 2026-10-21): erst „Wartet auf den Leser" mit Uhr, nach dem Abholen ✓ dahinter und „Wird gelesen" mit Uhr
  it('wartendes Formular: „Wartet auf den Leser" mit Uhr, nach langer Wartezeit ein Hinweis', fakeAsync(() => {
    const created = new Date(Date.now() - (42 * 3600 + 18 * 60 + 30) * 1000).toISOString();
    api.scan.and.callFake(async () => ({ ...structuredClone(STATE), scan: { ...structuredClone(STATE).scan, status: 'pending', createdAt: created } }));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const st = el.querySelector('app-sheet-reading-status')!;
    expect(st.textContent).toContain('Wartet auf den Leser');
    expect(st.querySelector('.rs-clock')?.textContent?.trim()).toBe('seit\u00A01\u00A0Tag 18\u00A0Std.');   // d6: ab einem Tag in Tagen
    expect(st.querySelector('.rs-check')).toBeNull();
    expect(st.querySelector('.rs-long')?.textContent).toContain('Länger als üblich');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('abgeholtes Formular: ✓ hinter „Wartet auf den Leser", darunter „Wird gelesen" mit eigener Uhr', fakeAsync(() => {
    const created = new Date(Date.now() - 90_000).toISOString();
    const started = new Date(Date.now() - 20_000).toISOString();
    api.scan.and.callFake(async () => ({ ...structuredClone(STATE), scan: { ...structuredClone(STATE).scan, status: 'running', createdAt: created, startedAt: started } }));
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const lines = Array.from(el.querySelectorAll('app-sheet-reading-status .rs-line')) as HTMLElement[];
    expect(lines.length).toBe(2);
    expect(lines[0].querySelector('.rs-check')?.textContent).toBe('✓');
    expect(lines[0].querySelector('.rs-time')?.textContent?.trim()).toBe('1:10');          // so lange hat es gewartet
    expect(lines[1].textContent).toContain('Wird gelesen');
    expect(lines[1].querySelector('.rs-clock')?.textContent?.trim()).toMatch(/^0:2\d$/);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  // Charakterisierung vor der Zerlegung Z31: hochgeladen → gelesen (nachgefragt) → korrigiert → übernommen.
  it('Ablauf: wartet, wird nach dem Lesen geladen, eine Korrektur geht beim Übernehmen mit', fakeAsync(() => {
    localStorage.setItem(AUTO_MINE_KEY, '0');
    const pending = { ...structuredClone(STATE), scan: { ...structuredClone(STATE).scan, status: 'pending' as const, createdAt: new Date().toISOString() } };
    api.scan.and.resolveTo(pending);
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('app-sheet-reading-status')).not.toBeNull();
    expect(el.querySelector('.save-panel')).toBeNull();
    api.scan.and.resolveTo(structuredClone(STATE));
    tick(3000);                                                                   // nächster Abruf
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.scan).toHaveBeenCalledTimes(2);
    expect(el.querySelector('app-sheet-reading-status')).toBeNull();
    expect(el.querySelector('h2')?.textContent).toContain('Partieformular prüfen');
    expect(el.querySelector('.club-intro .back-row button.to-save')?.textContent).toContain('Namen & Übernehmen ↓');
    const c = fixture.componentInstance;
    expect(c.s.cursor()).toBe(2);                                                 // auf der unsicheren Stelle
    api.resolve.and.returnValue(of({ plies: [PLY(3, 'Sc6', 'Nc6', 'b8c6')], unresolved: [] }));
    c.s.choose(STATE.plies[2].options![1]);
    fixture.detectChanges();
    api.addGame.and.resolveTo({ id: 11, anonymized: true });
    (el.querySelector('.save-panel .btn-pri') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.addGame).toHaveBeenCalledWith(jasmine.objectContaining({ moves: ['e4', 'e5', 'Nh3', 'Nc6'], scanId: null }), '7');
    expect(el.textContent).toContain('In die Vereins-Datenbank übernommen.');
    expect(el.querySelector('.save-panel a')?.getAttribute('href')).toBe('/verein/neu?art=formular');
    tick(1000);
    fixture.destroy();
    discardPeriodicTasks();
  }));
});
