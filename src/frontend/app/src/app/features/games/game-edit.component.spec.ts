import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { GameEditComponent } from './game-edit.component';
import { SnackbarService } from '../../core/snackbar.service';

describe('GameEditComponent', () => {
  /** Die Fotos lädt `ScanPhotos` nacheinander über Promises — kurz warten, bis die nächste Anfrage steht. */
  const settle = () => new Promise(r => setTimeout(r));

  async function setup() {
    await TestBed.configureTestingModule({
      imports: [GameEditComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '5' }), data: {} } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(GameEditComponent);
    return { fixture, c: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }

  const pgn = '[Event "Klub"]\n[Site "?"]\n[Date "2026.06.05"]\n[Round "2"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *';
  const detail = (extra: object = {}) => ({
    id: 5, source: 'lichess', white: 'A', black: 'B', result: '*', moveCount: 5, shareToken: 't',
    createdAt: '2026-09-25T00:00:00Z', pgn, ...extra,
  });

  // Codereview F4-011: ein Ladefehler (Netz/5xx) ist kein „gibt es nicht" — Meldung + „Erneut versuchen".
  it('a failed load offers a retry instead of „not found"; a 404 stays „not found"', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(null, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('games.edit.notFound');
    expect(el.querySelector('app-load-error')).toBeTruthy();

    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne('/api/games/5').flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.textContent).toContain('games.edit.notFound');
    expect(c.loading()).toBeFalse();
  });

  it('an ordinary game: loads moves and headers, a board move replaces the move and keeps what stays legal', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();

    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(c.header.event).toBe('Klub');
    expect(c.header.date).toBe('2026-06-05');
    expect(c.isScoresheet()).toBeFalse();
    // Meine Seite umstellen dreht das Brett gleich mit.
    c.header.ownerSide = 'black';
    c.onSide('black');
    expect(c.flipped()).toBeTrue();

    // 2. Nf3 → 2. Bc4: …Nc6 bleibt legal, und 3. Bb5 ist jetzt der Läufer von c4 — der Rest bleibt stehen.
    c.go(2);
    c.onBoardMove({ from: 'f1', to: 'c4', san: 'Bc4', fen: '' });
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Bb5']);
    expect(c.plies().map(p => p.illegal)).toEqual([false, false, false, false, false]);
    expect(c.cursor()).toBe(3);

    // 3. Bb5 wegnehmen und am Ende 3. Nf3 anhängen.
    c.go(4);
    c.remove();
    expect(c.plies().length).toBe(4);
    c.go(4);
    c.onBoardMove({ from: 'g1', to: 'f3', san: 'Nf3', fen: '' });
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Nf3']);
  });

  // d2-rk-edit-handy-angaben: am Handy verdrängten die offenen Kopffelder das Brett (68 % Vorlauf). Die Angaben sind eine
  // zugeklappte Zeile „Angaben: Weiß – Schwarz · Ergebnis"; offen nur, wenn ein Name fehlt. Der Hinweis steht hinter dem ⓘ.
  it('folds the header card into one summary line, open only when a name is missing', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector('.headers-toggle') as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(c.headersOpen()).toBeFalse();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toContain('games.edit.headersSummary');
    // z2-rk-edit-angaben-ergebnis: Ergebnis als eigener, nicht gekürzter Teil neben den (gekürzten) Namen.
    expect(toggle.querySelector('.ht-names')).not.toBeNull();
    expect(toggle.querySelector('.ht-result')?.textContent?.trim()).toBe(c.header.result);
    expect(el.querySelector('.class-hint')).withContext('Hinweis nicht mehr als eigene Zeile').toBeNull();
    expect(el.querySelector('.header app-help-hint button')?.getAttribute('aria-label')).toContain('games.edit.classifierHint');
    toggle.click();
    fixture.detectChanges();
    expect(c.headersOpen()).toBeTrue();
    expect(el.querySelector('.headers')!.classList).toContain('open');
  });

  // d3-rk-edit-seite-liga-beschriftung: das Feld heißt „Plattform / Liga“ (nicht „Seite“ wie „Meine Seite“); ohne
  // abgeleiteten Wert steht ein Beispiel als Platzhalter, sonst der abgeleitete Wert.
  it('d3: Einordnungs-Felder zeigen den abgeleiteten Wert oder ein Beispiel als Platzhalter', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ classifier1: 'chess.com', classifier1Set: null, classifier2: null, classifier2Set: null }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const c1 = el.querySelector('input[name="classifier1"]') as HTMLInputElement;
    const c2 = el.querySelector('input[name="classifier2"]') as HTMLInputElement;
    expect(c1.placeholder).toBe('chess.com');
    expect(c2.placeholder).toBe('games.classifier.secondPlaceholder');
    const labels = Array.from(el.querySelectorAll('.class-row mat-label')).map(l => l.textContent!.trim());
    expect(labels).toContain('games.classifier.first');
  });

  it('opens the header card right away when white or black is missing', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ black: null }));
    fixture.detectChanges();
    expect(c.headersOpen()).toBeTrue();
  });

  // UI-Sweep 2026-10-11 (r2-rg-notation): die Zugliste zeigt die Figurenbuchstaben der Sprache, gespeichert bleibt englisch.
  it('shows the moves in the user\'s piece letters (German: Sf3, Lb5) but keeps English SAN inside', async () => {
    const { fixture, c, http } = await setup();
    TestBed.inject(TranslateService).use('de');
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const shown = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.moves .ply:not(.end)')].map(b => b.textContent!.trim());
    expect(shown).toEqual(['e4', 'e5', 'Sf3', 'Sc6', 'Lb5']);
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    c.go(2);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.where .san')!.textContent!.trim()).toBe('Sf3');
  });

  it('shows the evaluation curve of the saved moves (shared sheet workbench), and stops it where the moves change', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    http.match(r => r.url.startsWith('/api/games/5/evals')).forEach(r => r.flush({ status: 'done', analyzed: 5, total: 5, targetDepth: 20,
      final: { cp: 10, mate: null }, plies: [20, 15, 30, 900, 10].map((cp, ply) => ({ ply, cp, mate: null, depth: 20, playedUci: '' })) }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-sheet-workbench .eval-curve app-eval-graph')).not.toBeNull();
    // d5-rk-edit-native-engine-select: in RookHub Engine-Häkchen + -Auswahl als Material-Felder, kein natives select.
    expect(el.querySelector('app-sheet-engine mat-checkbox')).not.toBeNull();
    expect(el.querySelector('app-sheet-engine mat-select')).not.toBeNull();
    expect(el.querySelector('app-sheet-engine select')).toBeNull();

    c.go(2);
    c.onBoardMove({ from: 'f1', to: 'c4', san: 'Bc4', fen: '' });
    fixture.detectChanges();
    expect(c.movesChanged()).toBeTrue();
    expect(el.querySelector('.eval-curve')?.textContent).toContain('sheetEdit.curveChanged');
  });

  // UX-070: „Zug löschen" ist von „Stimmt" abgesetzt (Textknopf in Warnfarbe) und lässt sich zurücknehmen.
  it('after deleting a move, “Undo” brings it back', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    c.go(2);
    fixture.detectChanges();
    expect(el.querySelector('.where-actions .del')).not.toBeNull();
    expect(el.querySelector('.undo-line')).toBeNull();
    c.remove();
    fixture.detectChanges();
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nc6', 'Bb5']);

    el.querySelector<HTMLButtonElement>('.undo-line button')!.click();
    fixture.detectChanges();
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(c.cursor()).toBe(2);
    expect(el.querySelector('.undo-line')).toBeNull();
  });

  // W3 F4-002: vorher rechnete die Korrekturseite immer ab der Grundstellung — das Brett zeigte bei einer Partie mit
  // FEN-Kopf für jeden Halbzug die Grundstellung, und ein Zug daran machte den Rest illegal.
  it('a game with a FEN header: the board starts from that position, a move there keeps the rest legal', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    http.expectOne('/api/games/5').flush(detail({ source: 'pgn', moveCount: 4,
      pgn: `[Event "Studie"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n1. Kd2 Kd7 2. e4 Ke6 *` }));
    fixture.detectChanges();

    expect(c.plies().map(p => p.san)).toEqual(['Kd2', 'Kd7', 'e4', 'Ke6']);
    expect(c.cursorFen()).toBe(fen);
    c.go(2);
    expect(c.cursorFen()).toBe('8/3k4/8/8/8/8/3KP3/8 w - - 2 2');
    // 1. Kd2 → 1. Kf2: der Rest bleibt legal.
    c.go(0);
    c.onBoardMove({ from: 'e1', to: 'f2', san: 'Kf2', fen: '' });
    expect(c.plies().map(p => p.san)).toEqual(['Kf2', 'Kd7', 'e4', 'Ke6']);
    expect(c.illegalCount()).toBe(0);
  });

  // W3 F4-003: `dirty` wurde geführt, aber nie gelesen — Zurück-Pfeil oder Browser-Zurück verwarfen alle Korrekturen.
  it('asks before leaving with unsaved corrections, and not after saving', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));
    // Direkt statt per window.dispatchEvent — ein echtes beforeunload hält Karma für ein Neuladen der Testseite.
    const unload = () => { const e = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent; c.onBeforeUnload(e); return e; };

    expect(c.canLeave()).toBeTrue();                       // nur angesehen: ohne Rückfrage
    expect(unload().defaultPrevented).toBeFalse();
    expect(ask).not.toHaveBeenCalled();

    c.go(2);
    c.onBoardMove({ from: 'f1', to: 'c4', san: 'Bc4', fen: '' });
    let answer: boolean | undefined;
    (c.canLeave() as any).subscribe((ok: boolean) => answer = ok);
    expect(ask).toHaveBeenCalledOnceWith('games.edit.discardChanges', undefined, { confirm: 'games.edit.discard' });
    expect(answer).toBeFalse();                            // „Abbrechen" = bleiben
    expect(unload().defaultPrevented).toBeTrue();          // Neu laden/Tab schließen: der Browser fragt

    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    c.save();
    http.expectOne({ method: 'PUT', url: '/api/games/5' }).flush({});
    expect(c.canLeave()).toBeTrue();                       // gespeichert: das Weiterleiten fragt nicht mehr
  });

  // Gemeldet 2026-09-28: am Handy wanderte das Brett beim Durchklicken nach oben — scrollIntoView rollte die ganze Seite.
  it('stepping through the moves never scrolls the page, only the move list itself', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const spy = spyOn(Element.prototype, 'scrollIntoView');
    for (const i of [1, 2, 3, 4, 0]) { c.go(i); fixture.detectChanges(); }
    await new Promise(r => setTimeout(r, 20));                                 // revealCursor läuft im nächsten Takt
    expect(spy).not.toHaveBeenCalled();
  });

  it('an ordinary game: an insert that breaks the rest marks it illegal, saving drops it after asking', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    c.go(0);
    c.mode.set('insert');
    c.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: '' });
    // Nach 1. d4 steht Weiß nicht mehr am Zug — „e4" ist jetzt Schwarz' Zug und geht nicht.
    expect(c.plies()[0].san).toBe('d4');
    expect(c.illegalCount()).toBe(5);
  });

  it('a scanned game: shows the sheet state and rebuilds the rest after choosing a reading', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'de', written: ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5'], unresolved: [], unresolvedFrom: null,
      plies: [
        { w: 0, written: 'e4', san: 'e4', uci: 'e2e4', match: 'written', uncertain: false },
        { w: 1, written: 'e5', san: 'e5', uci: 'e7e5', match: 'written', uncertain: false },
        { w: 2, written: 'Sf3', san: 'Nf3', uci: 'g1f3', match: 'fuzzy', uncertain: true, options: [
          { san: 'Nf3', uci: 'g1f3', match: 'fuzzy', reach: 2, preview: ['Nc6', 'Bb5'] },
          { san: 'Nc3', uci: 'b1c3', match: 'fuzzy', reach: 1, preview: ['Nc6'] },
        ] },
        { w: 3, written: 'Sc6', san: 'Nc6', uci: 'b8c6', match: 'written', uncertain: false },
        { w: 4, written: 'Lb5', san: 'Bb5', uci: 'f1b5', match: 'written', uncertain: false },
      ],
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await settle();
    fixture.detectChanges();

    expect(c.isScoresheet()).toBeTrue();
    expect(c.cursor()).toBe(2); // springt auf die erste unsichere Stelle
    expect(c.uncertainLeft()).toBe(1);

    c.choose(c.current()!.options![1]);
    const req = http.expectOne({ method: 'POST', url: '/api/games/5/scoresheet/resolve' });
    expect(req.request.body).toEqual({ prefix: ['e4', 'e5', 'Nc3'], writtenFrom: 3 });
    req.flush({ plies: [{ w: 3, written: 'Sc6', san: 'Nc6', uci: 'b8c6', match: 'written', uncertain: false }],
      unresolved: ['Lb5'], unresolvedFrom: 4 });

    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nc3', 'Nc6']);
    expect(c.plies()[2].confirmed).toBeTrue();
    expect(c.unresolved()).toEqual(['Lb5']);
    expect(c.cursor()).toBe(3);

    // Speichern: Züge, Kopfdaten, Formular-Hinweis für den offenen Eintrag, Stand je Halbzug.
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    c.save();
    const put = http.expectOne({ method: 'PUT', url: '/api/games/5' });
    const body = put.request.body;
    expect(body.moves.map((m: { san: string }) => m.san)).toEqual(['e4', 'e5', 'Nc3', 'Nc6']);
    expect(body.moves[3].comment).toBe('sheet, not resolved: Lb5');
    expect(body.scoresheetPlies.length).toBe(4);
    expect(body.round).toBe('2');
    expect(body.ownerSide).toBe('');
    put.flush(detail());
    expect(router.navigate).toHaveBeenCalledWith(['/games', 5]);
  });

  // „Partie hier beenden“ (Folgefix 2026-11-22): das Ende geht als sheetEnd mit — keine „Offen: …“-Notiz am letzten Zug, und
  // nach dem Neuladen liest ein Zug am Ende das Formular nicht weiter.
  const sheetPly = (w: number, written: string, san: string, uci: string) => ({ w, written, san, uci, match: 'written', uncertain: false });
  const sheetPlies = [sheetPly(0, 'e4', 'e4', 'e2e4'), sheetPly(1, 'e5', 'e5', 'e7e5'), sheetPly(2, 'Sf3', 'Nf3', 'g1f3'),
    sheetPly(3, 'Sc6', 'Nc6', 'b8c6'), sheetPly(4, 'Lb5', 'Bb5', 'f1b5')];
  const written = ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5', 'a6', '?'];

  it('„Partie hier beenden“: saves sheetEnd, drops the open entries and adds no „open“ note', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({ scanId: 9, notationLanguage: 'de', written, plies: sheetPlies,
      unresolved: ['a6', '?'], unresolvedFrom: 5 });
    http.match(r => r.url.startsWith('/api/games/5/photo')).forEach(r => r.flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' })));
    await settle();
    expect(c.unresolved()).toEqual(['a6', '?']);

    c.go(4);                                                              // 3. Bb5 ist schon Kritzelei
    c.session.truncate();
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    c.save();
    const body = http.expectOne({ method: 'PUT', url: '/api/games/5' }).request.body;
    expect(body.moves.map((m: { san: string }) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(body.moves[3].comment).toBeNull();                             // vorher „sheet, not resolved: a6 ?“
    expect(body.scoresheetPlies.length).toBe(4);
    expect(body.sheetEnd).toBe(4);
  });

  it('after reloading a game ended early: no open entries, a move at the end is appended without a sheet entry', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9,
      pgn: '[Event "Klub"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *' }));
    http.expectOne('/api/games/5/scoresheet').flush({ scanId: 9, notationLanguage: 'de', written, plies: sheetPlies.slice(0, 4),
      unresolved: [], unresolvedFrom: null, sheetEnd: 4 });
    http.match(r => r.url.startsWith('/api/games/5/photo')).forEach(r => r.flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' })));
    await settle();
    fixture.detectChanges();
    expect(c.unresolved()).toEqual([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.unresolved')).toBeNull();

    c.go(4);
    c.onBoardMove({ from: 'f1', to: 'c4', san: 'Bc4', fen: '' });
    http.expectNone({ method: 'POST', url: '/api/games/5/scoresheet/resolve' });   // das Formular wird nicht weitergelesen
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);

    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    c.save();
    const body = http.expectOne({ method: 'PUT', url: '/api/games/5' }).request.body;
    expect(body.scoresheetPlies.map((p: { w: number | null }) => p.w)).toEqual([0, 1, 2, 3, null]);
    expect(body.moves[4].comment).toBeNull();
    expect(body.sheetEnd).toBe(4);
  });

  it('a scanned game whose edit state fails to load: shows the error and saves without scoresheetPlies (F2-020)', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush(null, { status: 500, statusText: 'Server Error' });
    http.match(r => r.url.startsWith('/api/games/5/photo')).forEach(r => r.flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' })));
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(c.isScoresheet()).toBeTrue();
    expect(el.querySelector('.sheet-state-error app-load-error')).toBeTruthy();

    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    c.save();
    const put = http.expectOne({ method: 'PUT', url: '/api/games/5' });
    expect(put.request.body.scoresheetPlies).toBeNull();
    expect(put.request.body.moves.length).toBe(5);
    put.flush(detail());
  });

  it('a scanned game without an edit state (404) keeps the old behaviour: no error, plies are sent (F2-020)', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush(null, { status: 404, statusText: 'Not Found' });
    http.match(r => r.url.startsWith('/api/games/5/photo')).forEach(r => r.flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' })));
    await settle();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.sheet-state-error')).toBeNull();
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    c.save();
    const put = http.expectOne({ method: 'PUT', url: '/api/games/5' });
    expect(put.request.body.scoresheetPlies.length).toBe(5);
    put.flush(detail());
  });

  it('a failed save warns with the translated API error, not the raw message (F2-021)', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail());
    fixture.detectChanges();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { apiErrors: { rate_limited: 'Slow down, please.' } }, true);
    translate.use('en');
    const snackbar = TestBed.inject(SnackbarService);
    const warn = spyOn(snackbar, 'warn');
    const info = spyOn(snackbar, 'info');
    c.save();
    http.expectOne({ method: 'PUT', url: '/api/games/5' }).flush({ message: 'Too many requests', code: 'rate_limited' }, { status: 429, statusText: 'Too Many' });
    expect(warn).toHaveBeenCalledOnceWith('Slow down, please.');
    expect(info).not.toHaveBeenCalled();
  });

  it('a scanned game: confirming a move clears the mark', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'de', written: ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5'], unresolved: [],
      plies: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'].map((san, i) => ({
        w: i, written: san, san, uci: '', match: i === 1 ? 'fuzzy' : 'written', uncertain: i === 1,
      })),
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])]));
    await settle();
    expect(c.cursor()).toBe(1);
    c.confirm();
    expect(c.uncertainLeft()).toBe(0);
    expect(c.plies()[1].confirmed).toBeTrue();
  });

  it('a scanned game: shows the entry of the selected move cut out of the photo, and nothing without a box', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'de', written: ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5'], unresolved: [],
      boxes: [[100, 50, 180, 80], [400, 50, 470, 80], null, [400, 90, 480, 120], [100, 130, 190, 160]],
      plies: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'].map((san, i) => ({
        w: i, written: san, san, uci: '', match: i === 1 ? 'fuzzy' : 'written', uncertain: i === 1,
      })),
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await settle();
    // Das Foto hat im Test keine echten Pixel — die Maße meldet sonst das load-Ereignis.
    c.photoSize.set({ w: 1500, h: 2000 });
    fixture.detectChanges();

    expect(c.cursor()).toBe(1);
    expect(c.crop()?.written).toBe('e5');
    expect(c.crop()?.uncertain).toBeTrue();
    const frame = fixture.nativeElement.querySelector('.crop-frame') as HTMLElement;
    expect(frame).not.toBeNull();
    expect(frame.classList).toContain('uncertain');
    expect(frame.querySelector('.crop-mark')).not.toBeNull();

    c.go(2);                                   // Sf3: kein Kasten
    fixture.detectChanges();
    expect(c.crop()).toBeNull();
    expect(fixture.nativeElement.querySelector('.crop-frame')).toBeNull();

    c.go(3);                                   // Sc6: Kasten, sicher gelesen
    expect(c.crop()?.written).toBe('Sc6');
    expect(c.crop()?.uncertain).toBeFalse();
  });

  // Wunsch 2026-09-29: Formular über mehrere Blätter. Jeder Eintrag kennt seine Seite; der Ausschnitt kommt aus DIESER
  // Seite, und die Seite oben blättert mit dem gewählten Zug.
  it('a scanned game over two sheets: loads both photos, the crop and the shown page follow the move', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'de', written: ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5'], unresolved: [],
      pageCount: 2, pages: [1, 1, 1, 2, 2],
      boxes: [[100, 50, 180, 80], [400, 50, 470, 80], [100, 90, 180, 120], [100, 50, 180, 80], [400, 50, 470, 80]],
      plies: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'].map((san, i) => ({
        w: i, written: san, san, uci: '', match: i === 3 ? 'fuzzy' : 'written', uncertain: i === 3,
      })),
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await settle();
    http.expectOne('/api/games/5/photo?page=2').flush(new Blob([new Uint8Array([2])], { type: 'image/jpeg' }));
    await settle();
    // Keine echten Pixel im Test — die Maße melden sonst die geladenen Bilder.
    c.session.setPageSize(1, 1500, 2000);
    c.session.setPageSize(2, 1500, 1800);
    fixture.detectChanges();

    expect(c.ph.pageCount()).toBe(2);
    expect(c.cursor()).toBe(3);                 // die unsichere Stelle steht auf Seite 2 …
    expect(c.crop()?.page).toBe(2);
    expect(c.ph.shownPage()).toBe(2);              // … also blättert die Seite oben dorthin
    expect(c.ph.photoUrl()).toBe(c.ph.pageUrl(2));
    const cropImg = fixture.nativeElement.querySelector('.crop-frame img') as HTMLImageElement;
    expect(cropImg.getAttribute('src')).toBe(c.ph.pageUrl(2));
    expect(fixture.nativeElement.querySelector('.pager')).not.toBeNull();

    c.go(0);                                    // zurück auf Seite 1
    fixture.detectChanges();
    expect(c.crop()?.page).toBe(1);
    expect(c.ph.shownPage()).toBe(1);
  });

  // Gewünscht 2026-09-27: nach dem Bestätigen/Wählen einer Lesart gleich zur nächsten unsicheren Stelle.
  it('a scanned game: choosing a reading jumps to the next uncertain move, clicking the chosen one just confirms', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    const opts = [
      { san: 'Nf3', uci: 'g1f3', match: 'fuzzy', reach: 2, preview: [] },
      { san: 'Nc3', uci: 'b1c3', match: 'fuzzy', reach: 1, preview: [] },
    ];
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'de', written: ['e4', 'e5', 'Sf3', 'Sc6', 'Lb5'], unresolved: [], unresolvedFrom: null,
      plies: [
        { w: 0, written: 'e4', san: 'e4', uci: 'e2e4', match: 'written', uncertain: false },
        { w: 1, written: 'e5', san: 'e5', uci: 'e7e5', match: 'written', uncertain: true },
        { w: 2, written: 'Sf3', san: 'Nf3', uci: 'g1f3', match: 'fuzzy', uncertain: true, options: opts },
        { w: 3, written: 'Sc6', san: 'Nc6', uci: 'b8c6', match: 'written', uncertain: false },
        { w: 4, written: 'Lb5', san: 'Bb5', uci: 'f1b5', match: 'fuzzy', uncertain: true },
      ],
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await settle();
    fixture.detectChanges();
    expect(c.cursor()).toBe(1);

    c.go(2);
    c.choose(opts[0]);                                     // die schon gewählte Lesart = passt so
    http.expectNone('/api/games/5/scoresheet/resolve');
    expect(c.plies()[2].confirmed).toBeTrue();
    expect(c.cursor()).toBe(4);                            // nächste offene nach vorn

    c.go(2);
    c.choose(opts[1]);                                     // eine andere Lesart → Rest neu aufbereitet
    http.expectOne({ method: 'POST', url: '/api/games/5/scoresheet/resolve' }).flush({
      plies: [
        { w: 3, written: 'Sc6', san: 'Nc6', uci: 'b8c6', match: 'written', uncertain: false },
        { w: 4, written: 'Lb5', san: 'Bb5', uci: 'f1b5', match: 'fuzzy', uncertain: true },
      ],
      unresolved: [], unresolvedFrom: null,
    });
    expect(c.plies()[2].san).toBe('Nc3');
    expect(c.cursor()).toBe(4);                            // nicht bloß 3 (der nächste Halbzug)
  });

  // Gemeldet 2026-09-27 (Prod-Partie 27, Zug 36): ein vergessener Zug, vom Auflöser eingefügt. Etwas an ihm zu tun, las
  // den Rest einen Eintrag zu spät weiter — der nächste Eintrag fiel weg und die Partie verrutschte.
  it('a scanned game: redoing an inserted move keeps the next sheet entry, and the move stays without one', async () => {
    const { fixture, c, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/5').flush(detail({ source: 'scoresheet', scanId: 9 }));
    http.expectOne('/api/games/5/scoresheet').flush({
      scanId: 9, notationLanguage: 'en', written: ['e4', 'e5', 'Nf3', 'Bb5'], unresolved: [], unresolvedFrom: null,
      plies: [
        { w: 0, written: 'e4', san: 'e4', uci: 'e2e4', match: 'written', uncertain: false },
        { w: 1, written: 'e5', san: 'e5', uci: 'e7e5', match: 'written', uncertain: false },
        { w: 2, written: 'Nf3', san: 'Nf3', uci: 'g1f3', match: 'written', uncertain: false },
        { w: null, written: '', san: 'Nc6', uci: 'b8c6', match: 'inserted', uncertain: true },
        { w: 3, written: 'Bb5', san: 'Bb5', uci: 'f1b5', match: 'written', uncertain: false },
      ],
    });
    http.expectOne('/api/games/5/photo').flush(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    await settle();
    fixture.detectChanges();
    expect(c.cursor()).toBe(3);

    c.onBoardMove({ from: 'b8', to: 'c6', san: 'Nc6', fen: '' });
    const req = http.expectOne({ method: 'POST', url: '/api/games/5/scoresheet/resolve' });
    expect(req.request.body).toEqual({ prefix: ['e4', 'e5', 'Nf3', 'Nc6'], writtenFrom: 3 });   // vorher 4
    req.flush({ plies: [{ w: 3, written: 'Bb5', san: 'Bb5', uci: 'f1b5', match: 'written', uncertain: false }],
      unresolved: [], unresolvedFrom: null });
    expect(c.plies().map(p => p.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(c.plies()[3].w).toBeNull();
  });

  it('e1-rk-edit-round-cut: PC-Kopfzeile bei 1 366 px — Runde mindestens 88 px, Ergebnis weiter 112 px', () => {
    const css = ((GameEditComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
    const m = /@media \(min-width: 1101px\) \{[^{}]*?\.headers(?:\[[^\]]*\])? \{ grid-template-columns: ([^;]+);/.exec(css);
    expect(m).withContext('Raster der PC-Kopfzeile').not.toBeNull();
    // Inhaltsbreite der Kopfzeile bei 1 366 px: Seite 98vw − 2×16 Polster, Kopfzeile − 2×12 Polster
    const grid = document.createElement('div');
    grid.style.cssText = `display: grid; gap: 8px 12px; width: ${Math.round(1366 * 0.98) - 32 - 24}px; grid-template-columns: ${m![1]}`;
    for (let i = 0; i < 8; i++) grid.appendChild(document.createElement('div'));
    document.body.appendChild(grid);
    try {
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').map(parseFloat);
      expect(cols.length).toBe(8);
      expect(cols[2]).withContext('Ergebnis').toBeGreaterThanOrEqual(112);
      expect(cols[5]).withContext('Runde').toBeGreaterThanOrEqual(88);
    } finally {
      grid.remove();
    }
  });

  // d14-rk-korrektur-hilfe-neben-umbruch (DESIGN 5.11): das ? hängt am Titelende, nicht lose daneben.
  it('d14: das ? steht im Titel in .rh-nowrap, am Handy in der letzten Titelzeile direkt hinter dem Text', async () => {
    const { fixture, http } = await setup();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { games: { edit: { title: 'Partie korrigieren' } }, common: { save: 'Speichern' } });
    translate.use('en');
    const el = fixture.nativeElement as HTMLElement;
    el.style.width = '300px';
    document.body.appendChild(el);
    try {
      fixture.detectChanges();
      http.expectOne('/api/games/5').flush(detail({ result: '1/2-1/2' }));
      fixture.detectChanges();
      const h1 = el.querySelector('.header h1') as HTMLElement;
      const hint = h1.querySelector('.rh-nowrap app-help-hint') as HTMLElement;
      expect(hint).not.toBeNull();
      const range = document.createRange();
      range.selectNodeContents(h1.firstChild!);
      const lines = Array.from(range.getClientRects());
      expect(lines.length).withContext('Titel umbrochen').toBeGreaterThan(1);
      const last = lines[lines.length - 1], q = hint.getBoundingClientRect();
      expect(q.top + q.height / 2).toBeGreaterThan(last.top);
      expect(q.top + q.height / 2).toBeLessThan(last.bottom);
      expect(q.left - last.right).toBeLessThan(16);
      expect(el.querySelector('.ht-result')!.textContent).toBe('½–½');   // Anzeige, der Formularwert bleibt PGN
      expect(fixture.componentInstance.header.result).toBe('1/2-1/2');
    } finally { el.remove(); }
  });
});
