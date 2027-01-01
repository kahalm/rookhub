import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SnackbarService } from '../../core/snackbar.service';
import { ReconstructDetailComponent } from './reconstruct-detail.component';
import { PartKind, Reconstruction, ReconstructionPart } from './reconstruct.service';
import { inFrame } from '../../testing/phone-frame';
import { clickCenter, clickFreeSpot, expectWholeTileClickable } from '../../testing/tile-hit';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Eine Stellung mitten in der Partie (nach 1.e4 e5 2.Nf3 Nc6 3.Bc4). */
const MIDDLE = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';

function part(over: Partial<ReconstructionPart>): ReconstructionPart {
  return {
    id: 1, ordinal: 0, kind: PartKind.Moves, moves: 'e4 e5', fen: null, fromPly: null,
    continuesPrevious: false, certain: true, blackToMove: false, generated: false, note: null, anchored: true, valid: true, startFen: START,
    endFen: START, plyCount: 2, startPly: 0, firstBadMove: null, mismatch: false, ...over,
  };
}

function data(parts: ReconstructionPart[], over: Partial<Reconstruction> = {}): Reconstruction {
  return {
    id: 5, title: 'Runde 3', partCount: parts.length, knownPlies: 2, gaps: 0,
    updatedAt: '2026-09-20T10:00:00Z', parts, prefixSan: 'e4 e5', ...over,
  };
}

/**
 * Der Wortlaut, den die API WIRKLICH schickt. Die Enum-Werte kommen als Namen
 * (`JsonStringEnumConverter`) — mit einem Zahlen-Enum im Client war jede Stellung eine Zugfolge,
 * und an keiner Lücke stand ein Knopf. Deshalb steht hier die rohe Zeichenkette, nicht `PartKind`.
 */
describe('ReconstructDetailComponent Drahtformat', () => {
  it('erkennt eine Stellung an dem, was der Server sendet', () => {
    const wire = JSON.parse('{"kind":"Position"}') as { kind: PartKind };
    expect(wire.kind).toBe(PartKind.Position);
    expect(JSON.parse('{"kind":"Moves"}').kind).toBe(PartKind.Moves);
  });
});

describe('ReconstructDetailComponent', () => {
  let http: HttpTestingController;
  /** Antwort der Rückfrage — der Dialog selbst gehört nicht in jeden Test. */
  let confirmAnswer = true;
  /** Zwischenablage als Attrappe: im Testbrowser gibt es dafür keine Berechtigung. */
  let clipboard: { writeText: jasmine.Spy };

  function open(parts: ReconstructionPart[], over: Partial<Reconstruction> = {}): ReconstructDetailComponent {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data(parts, over));
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ReconstructDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '5' } } } },
        { provide: ConfirmService, useValue: { ask: () => of(confirmAnswer) } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    confirmAnswer = true;
    clipboard = { writeText: jasmine.createSpy('writeText').and.returnValue(Promise.resolve()) };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  });

  afterEach(() => { delete (navigator as unknown as Record<string, unknown>)['clipboard']; });

  it('d16: Zurück als Rahmenknopf, am Handy als Symbolknopf; „FEN anzeigen“ mit voller Tippfläche', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ kind: PartKind.Position, moves: null, fen: MIDDLE, endFen: MIDDLE })]));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    try {
      const shown = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('.header a[href="/reconstruct"]')).filter(a => a.offsetWidth > 0);
      inFrame(el, 1000, root => {
        expect(shown(root).map(a => a.className.includes('mat-mdc-outlined-button'))).toEqual([true]);
      });
      inFrame(el, 390, root => {
        const back = shown(root);
        expect(back.map(a => a.getAttribute('aria-label'))).toEqual(['reconstruct.backToList']);
        expect(back[0].querySelector<HTMLElement>('.mat-mdc-button-touch-target')!.offsetHeight).toBeGreaterThanOrEqual(44);
        expect(root.querySelector<HTMLElement>('.pos-fen summary')!.offsetHeight).toBeGreaterThanOrEqual(44);
      }, 844, true);
    } finally { el.remove(); }
  });

  it('unspielbarer Zug: Hinweis und Zugfolge in denselben Figurenbuchstaben, das Teil bleibt englisch', () => {
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('de', { reconstruct: { badMove: '{{move}} geht nicht' } });
    tr.use('de');
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ moves: 'e4 e5 Nd5', firstBadMove: 'Nd5', valid: false })]));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect([...el.querySelectorAll('.chip.bad')].map(c => c.textContent!.trim())).toContain('Sd5 geht nicht');
    expect([...el.querySelectorAll('code')].map(c => c.textContent!.trim())).toContain('e4 e5 Sd5');
    expect(fixture.componentInstance.data()!.parts[0].firstBadMove).toBe('Nd5');
  });

  // d15-rk-rekonstruktion-editor-ohne-kopf
  it('der Editor sagt oben, was bearbeitet wird', () => {
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('en', { reconstruct: { editPart: 'Edit part {{n}}', addMoves: 'Add moves', addPosition: 'Add position' } });
    tr.use('en');
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ id: 7 }), part({ id: 9, ordinal: 1 })]));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const head = () => { fixture.detectChanges(); return (fixture.nativeElement as HTMLElement).querySelector('.editor h2')?.textContent?.trim(); };
    expect(head()).toBeUndefined();
    c.edit(c.data()!.parts[1]);
    expect(head()).toBe('Edit part 2');
    c.startNew(PartKind.Moves);
    expect(head()).toBe('Add moves');
    c.startNew(PartKind.Position);
    expect(head()).toBe('Add position');
  });

  it('ein Teil ist ganz klickbar und per Tastatur erreichbar; ✓, FEN kopieren und ⋮ bleiben eigene Ziele (K14)', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([
      part({ id: 1 }), part({ id: 2, ordinal: 1, kind: PartKind.Position, moves: null, fen: MIDDLE, startFen: MIDDLE, endFen: MIDDLE, plyCount: 0 })]));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const c = fixture.componentInstance;
    const cards = Array.from(el.querySelectorAll('mat-card.part'));
    const opener = (card: Element) => card.querySelector('button.part-no') as HTMLButtonElement;
    expect(cards.length).toBe(2);
    cards.forEach(card => expectWholeTileClickable(card, opener(card)));
    expect(opener(cards[1]).getAttribute('aria-label')).toBe('2 – common.edit');

    clickCenter(cards[1].querySelector('.pos-copy')!);
    expect(clipboard.writeText).toHaveBeenCalledWith(MIDDLE);
    expect(c.editingId()).withContext('Kopieren öffnet das Teil nicht').toBeNull();
    clickFreeSpot(cards[1], opener(cards[1]));
    expect(c.editingId()).toBe(2);
  });

  it('zeigt bei 404 (fremd oder nicht vorhanden) einen Hinweis im Inhalt statt einer Snackbar', () => {
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush({ message: 'nf' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.notFound()).toBeTrue();
    expect(el.querySelector('.not-found p')?.textContent).toContain('reconstruct.notFoundPrivate');
    expect(el.querySelector('.not-found a')?.getAttribute('href')).toBe('/reconstruct');
    expect(warn).not.toHaveBeenCalled();
  });

  it('meldet andere Ladefehler (500) weiter per Snackbar, ohne den 404-Hinweis', () => {
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(fixture.componentInstance.notFound()).toBeFalse();
    expect((fixture.nativeElement as HTMLElement).querySelector('.not-found')).toBeNull();
    expect(warn).toHaveBeenCalledWith('reconstruct.loadFailed');
  });

  it('spielt die eingetippten Züge lokal mit und zeigt die Stellung danach', () => {
    const c = open([]);
    c.startNew(PartKind.Moves);
    c.onMovesInput('1. e4 e5 2. Nf3');

    expect(c.draft.boardFen()).toContain('5N2');          // Springer steht auf f3
    expect(c.draft.boardFen()).toContain(' b ');          // Schwarz ist am Zug
    expect(c.draft.badMove()).toBeNull();
  });

  it('nimmt beim BEARBEITEN eines gespeicherten Teils weiter Züge am Brett an', () => {
    // Gemeldet: nach dem Speichern und erneutem Öffnen ließ sich nur noch EIN Zug setzen.
    const afterTwo = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const saved = part({ moves: 'e4 e5', startFen: START, endFen: afterTwo });
    const c = open([saved]);

    c.edit(saved);
    // Ein angeklicktes Teil zeigt seinen ANFANG — gespielt wird am Ende.
    expect(c.draft.plyShown()).toBe(0);
    expect(c.draft.playable()).toBeFalse();

    c.goPly('end');
    const before = c.draft.boardFen();
    c.onBoardMove({ from: 'g1', to: 'f3', san: 'Nf3', fen: '' });
    const afterFirst = c.draft.boardFen();
    c.onBoardMove({ from: 'b8', to: 'c6', san: 'Nc6', fen: '' });

    expect(c.draft.text).toBe('e4 e5 Nf3 Nc6');
    expect(afterFirst).not.toBe(before);
    expect(c.draft.boardFen()).not.toBe(afterFirst);
    expect(c.draft.badMove()).toBeNull();
  });

  it('nennt den ersten unmöglichen Zug sofort, ohne den Server zu fragen', () => {
    const c = open([]);
    c.startNew(PartKind.Moves);
    c.onMovesInput('e4 e5 Qh9');

    expect(c.draft.badMove()).toBe('Qh9');
    http.expectNone({ method: 'POST' });
  });

  it('ein Zug am Brett hängt hinten an die Zugfolge an', () => {
    const c = open([]);
    c.startNew(PartKind.Moves);
    c.onMovesInput('e4');
    c.onBoardMove({ from: 'e7', to: 'e5', san: 'e5', fen: START });

    expect(c.draft.text).toBe('e4 e5');
    c.draft.undoMove();
    expect(c.draft.text).toBe('e4');
  });

  // Die Grundannahme ist LÜCKE: Bruchstücke stammen von verschiedenen Stellen der Partie.
  // Nach einer STELLUNG ist die Fortsetzung dagegen der Normalfall.
  // UI-Sweep 2026-10-11 (r2-rg-recon-fen): eine Stellung als Mini-Brett mit Seite am Zug, FEN zum Kopieren.
  it('zeigt ein Stellungs-Teil als Mini-Brett statt roher FEN', async () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5')
      .flush(data([part({ id: 2, kind: PartKind.Position, fen: MIDDLE, endFen: MIDDLE, moves: null })]));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.part-body .pos-board')).not.toBeNull();
    const c = fixture.componentInstance;
    const p = c.data()!.parts[0];
    expect(c.positionOrientation(p)).toBe('black');
    // ohne geladene Texte der Schlüssel; die Zugnummer steht hier schon im Kopf des Teils (startPly)
    expect(c.positionLine(p)).toBe('common.blackToMove');
    expect(c.positionLine({ ...p, startPly: null })).toBe('reconstruct.posToMove');
    expect(c.positionLine({ ...p, startPly: null, fen: MIDDLE.replace(/3$/, '1') })).withContext('1 ist nur die Vorgabe der FEN').toBe('common.blackToMove');
    c.copyFen(p);
    expect(clipboard.writeText).toHaveBeenCalledWith(MIDDLE);
    await new Promise(r => setTimeout(r));                                    // Hinweis erst nach dem Kopieren, noch im Test
  });

  // UI-Sweep 2026-10-11 (r2-rg-recon-actions): in der Kopfzeile nur ✓ und ⋮ — Verschieben/Löschen stehen im Menü.
  it('legt Verschieben und Löschen eines Teils ins ⋮-Menü', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ id: 1 }), part({ id: 2, ordinal: 1 })]));
    fixture.detectChanges();
    const head = (fixture.nativeElement as HTMLElement).querySelector('.part-head')!;
    const icons = Array.from(head.querySelectorAll('button mat-icon')).map(i => i.textContent?.trim());
    expect(icons).toEqual(['check_circle', 'more_vert']);
    (head.querySelector('button.part-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item')).map(e => e.textContent ?? '');
    expect(items.join('|')).toContain('reconstruct.moveDown');
    expect(items.join('|')).toContain('common.delete');
  });

  // d2-rk-recon-detail-actions: Kopieren/Teilen standen als Text-Knöpfe je in eigener Zeile vor dem ersten Teil (41 %
  // Vorlauf am Handy). Sie stehen jetzt im ⋮ des Seitenkopfs; die Chip-Zeile trägt nur noch Zahlen.
  it('legt Kopieren, Teilen und Teilen beenden ins ⋮ des Seitenkopfs', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ id: 1 })], { shareToken: 'abc' }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.chips button').length).withContext('keine Knöpfe mehr in der Chip-Zeile').toBe(0);
    (el.querySelector('.header button.head-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item')).map(e => e.textContent ?? '').join('|');
    expect(items).toContain('reconstruct.copyPrefix');
    expect(items).toContain('reconstruct.share.copyAgain');
    expect(items).toContain('reconstruct.share.stop');
    expect(el.querySelector('.add-row .lbl-short')?.textContent).toContain('reconstruct.addMovesShort');
  });

  it('schlägt den Anschluss nur nach einer Stellung vor', () => {
    const afterMoves = open([part({ id: 1, kind: PartKind.Moves })]);
    afterMoves.startNew(PartKind.Moves);
    expect(afterMoves.editContinues).toBeFalse();

    const afterPosition = open([part({ id: 2, kind: PartKind.Position, fen: MIDDLE, endFen: MIDDLE, moves: null })]);
    afterPosition.startNew(PartKind.Moves);
    expect(afterPosition.editContinues).toBeTrue();
  });

  it('speichert ein neues Teil mit Art, Zügen und Anschluss', () => {
    const c = open([part({ id: 3, kind: PartKind.Position, fen: MIDDLE, endFen: MIDDLE, moves: null })]);
    c.startNew(PartKind.Moves);
    c.onMovesInput('Bc5');
    c.editNote = '  danach Turmtausch  ';
    c.savePart();

    const req = http.expectOne({ url: '/api/reconstructions/5/parts', method: 'POST' });
    expect(req.request.body).toEqual({
      kind: PartKind.Moves, moves: 'Bc5', fen: null, fromPly: null,
      continuesPrevious: true, certain: true, blackToMove: false, note: 'danach Turmtausch',
    });
    req.flush(data([]));
    expect(c.editingId()).toBeNull();
  });

  it('das Bearbeiten eines Teils beginnt an dessen eigener Startstellung', () => {
    const c = open([part({ id: 4, moves: 'Bc5', startFen: MIDDLE, endFen: MIDDLE, continuesPrevious: true })]);
    c.edit(c.data()!.parts[0]);

    expect(c.draft.text).toBe('Bc5');
    expect(c.editContinues).toBeTrue();
    expect(c.draft.boardFen()).not.toBe(START);
  });

  it('öffnet bei einer leeren Rekonstruktion gleich den Zug-Editor', () => {
    const c = open([]);

    expect(c.editingId()).toBe(0);
    expect(c.editKind()).toBe(PartKind.Moves);
  });

  it('speichert die Züge und macht direkt mit einer Stellung weiter', () => {
    // Der Fluss beim Erinnern: Züge, bis es nicht mehr weitergeht, dann die nächste Stellung.
    const c = open([]);
    c.onMovesInput('e4 e5');
    c.toPosition();

    const req = http.expectOne({ url: '/api/reconstructions/5/parts', method: 'POST' });
    expect(req.request.body.moves).toBe('e4 e5');
    req.flush(data([part({ id: 9, moves: 'e4 e5' })]));

    expect(c.editingId()).toBe(0);                  // der Editor bleibt offen …
    expect(c.editKind()).toBe(PartKind.Position);   // … jetzt für die Stellung
  });

  it('der leere Zug-Editor wechselt zur Stellung, ohne ein Teil anzulegen', () => {
    const c = open([part({ id: 1 })]);
    c.startNew(PartKind.Moves);
    c.toPosition();

    http.expectNone({ method: 'POST' });
    expect(c.editKind()).toBe(PartKind.Position);
    expect(c.editContinues).toBeFalse();            // nach einer Zugfolge liegt eine Lücke
  });

  it('nach einer übernommenen Stellung geht es mit Zügen ab ihr weiter', () => {
    const c = open([]);
    c.startNew(PartKind.Position);
    c.onPositionApplied(MIDDLE);

    const req = http.expectOne({ url: '/api/reconstructions/5/parts', method: 'POST' });
    expect(req.request.body.fen).toBe(MIDDLE);
    req.flush(data([part({ id: 8, kind: PartKind.Position, fen: MIDDLE, endFen: MIDDLE, moves: null })]));

    expect(c.editKind()).toBe(PartKind.Moves);
    expect(c.editContinues).toBeTrue();             // Züge nach einer Stellung schließen an sie an
  });

  it('legt den Sicher-Haken eines Teils ohne den Editor um', () => {
    const saved = part({ id: 6, moves: 'e4 e5', note: 'Notiz' });
    const c = open([saved]);
    c.toggleCertain(saved);

    const req = http.expectOne({ url: '/api/reconstructions/5/parts/6', method: 'PUT' });
    expect(req.request.body).toEqual({
      kind: PartKind.Moves, moves: 'e4 e5', fen: null, fromPly: null,
      continuesPrevious: false, certain: false, blackToMove: false, note: 'Notiz',
    });
    req.flush(data([]));
  });

  it('sperrt das Brett, solange ein Zug der Eingabe nicht spielbar ist', () => {
    // Sonst landete jeder am Brett gespielte Zug hinter dem unmöglichen Zug im Text und käme nie
    // auf dem Brett an — gemeldet als „ich kann nur einen Zug machen".
    const c = open([]);
    c.startNew(PartKind.Moves);
    expect(c.draft.playable()).toBeTrue();

    c.onMovesInput('e4 Qh9');
    expect(c.draft.playable()).toBeFalse();

    c.onMovesInput('e4 e5');
    expect(c.draft.playable()).toBeTrue();
  });

  it('bietet die Lückensuche an einer Stellung an, wie der Server sie schickt', () => {
    // Genau der Fall, der in 0.487–0.493 nie funktioniert hat: „Position" statt 1.
    const rawPosition = { ...part({ id: 2, ordinal: 1, moves: null, fen: MIDDLE }), kind: 'Position' as PartKind };
    const c = open([part({ id: 1 }), rawPosition]);

    expect(c.canCloseGap(c.data()!.parts[1], 1)).toBeTrue();
  });

  it('sucht die Lücke nur vor einer STELLUNG, die nicht schon anschließt', () => {
    const moves = part({ id: 1, kind: PartKind.Moves });
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const c = open([moves, position]);

    expect(c.canCloseGap(moves, 0)).toBeFalse();                                   // erstes Teil
    expect(c.canCloseGap(position, 1)).toBeTrue();
    expect(c.canCloseGap({ ...position, continuesPrevious: true }, 1)).toBeFalse(); // keine Lücke
    expect(c.canCloseGap({ ...position, kind: PartKind.Moves }, 1)).toBeFalse();    // kein Ziel
  });

  /** z1-rk-recon-lueckentiefe: die Tiefe ist ein Umschalter (2 … 12) — er wählt nur, gesucht wird über „Lücke schließen". */
  it('wählt die Suchtiefe per Umschalter ohne Suche; erst „Lücke schließen" sucht mit ihr', () => {
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([part({ id: 1 }), position]));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggles = Array.from(el.querySelectorAll<HTMLButtonElement>('.gap-row .depth-toggle button'));
    expect(toggles.map(b => b.textContent!.trim())).toEqual(['2', '4', '6', '8', '10', '12']);
    expect(el.querySelector('.gap-row .depth-label')?.textContent).toContain('reconstruct.gap.pliesLabel');
    // z2-rk-recon-halbzuege-label: Etikett und Auswahl in einer Hülle, die als Ganzes umbricht.
    const pick = el.querySelector<HTMLElement>('.gap-row .gap-depth-pick')!;
    expect(pick.querySelector('.depth-label')).not.toBeNull();
    expect(pick.querySelector('.depth-toggle')).not.toBeNull();
    expect(getComputedStyle(pick).display).toMatch(/flex$/);   // im Flex-Elternteil wird inline-flex zu flex

    toggles[2].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.gapPlies).toBe(6);
    http.expectNone('/api/reconstructions/5/parts/2/gap/propose');

    const close = Array.from(el.querySelectorAll<HTMLButtonElement>('.gap-row > button'))
      .find(b => b.textContent!.includes('reconstruct.gap.close'))!;
    close.click();
    const req = http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/propose', method: 'POST' });
    expect(req.request.body).toEqual({ maxPlies: 6 });
  });

  it('setzt die gefundenen Wege als VORSCHLÄGE in die Liste und öffnet den ersten', () => {
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const c = open([part({ id: 1 }), position]);
    const proposal = part({ id: 9, ordinal: 1, moves: 'Nc6 Bb5', generated: true, continuesPrevious: true,
                            certain: false, startFen: null, endFen: null });
    const withProposal = data([part({ id: 1 }), proposal, { ...position, ordinal: 2 }]);

    c.closeGap(position);
    const req = http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/propose', method: 'POST' });
    expect(req.request.body).toEqual({ maxPlies: 4 });
    req.flush({ partId: 2, maxPlies: 4, nodes: 120, budgetExhausted: false, reason: null,
                inserted: 1, detail: withProposal });

    expect(c.data()!.parts.length).toBe(3);
    expect(c.editingId()).toBe(9);          // gleich zum Durchsehen geöffnet
    expect(c.editingGenerated()).toBeTrue();
    expect(c.generatedCount()).toBe(1);
  });

  it('bestätigt eine Stellung aus dem Vorschlag als eigenes Teil', () => {
    const position = part({ id: 2, ordinal: 2, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const proposal = part({ id: 9, ordinal: 1, moves: 'Nc6 Bb5', generated: true, continuesPrevious: true,
                            certain: false, startFen: START, endFen: null });
    const c = open([part({ id: 1 }), proposal, position]);

    c.edit(proposal);
    expect(c.canAcceptWaypoint()).toBeFalse();   // am Anfang steht die Stellung davor
    c.goPly(1);                                  // eine Stellung MITTEN im Vorschlag
    expect(c.canAcceptWaypoint()).toBeTrue();
    const fen = c.draft.boardFen();
    c.acceptWaypoint();

    const req = http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/waypoint', method: 'POST' });
    expect(req.request.body).toEqual({ fen, certain: true });
    req.flush(data([]));
  });

  it('übernimmt auf Wunsch die ganze vorgeschlagene Linie', () => {
    const position = part({ id: 2, ordinal: 2, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const proposal = part({ id: 9, ordinal: 1, moves: 'Nc6 Bb5', generated: true, continuesPrevious: true,
                            certain: false });
    const c = open([part({ id: 1 }), proposal, position]);

    c.edit(proposal);
    c.acceptProposal();

    const req = http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/apply', method: 'POST' });
    expect(req.request.body).toEqual({ moves: 'Nc6 Bb5' });
    req.flush(data([]));
  });

  it('blendet die Vorschläge aus, ohne sie zu löschen', () => {
    const proposal = part({ id: 9, ordinal: 1, moves: 'Nc6 Bb5', generated: true });
    const c = open([part({ id: 1 }), proposal]);

    expect(c.visibleParts().length).toBe(2);
    c.showGenerated = false;
    expect(c.visibleParts().length).toBe(1);
    expect(c.generatedCount()).toBe(1);
  });

  it('sagt beim leeren Ergebnis, WARUM es keinen Weg gibt', () => {
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const c = open([part({ id: 1 }), position]);

    c.closeGap(position);
    http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/propose', method: 'POST' })
      .flush({ partId: 2, maxPlies: 4, nodes: 9, budgetExhausted: false, reason: 'unreachable',
               inserted: 0, detail: data([part({ id: 1 }), position]) });

    // „gibt es nicht" und „nicht gefunden" sind verschiedene Auskünfte und haben eigene Texte.
    expect(c.gapMessageKey()).toBe('reconstruct.gap.unreachable');

    // Nach einer Änderung an den Teilen gilt die Auskunft nicht mehr.
    c.toggleCertain(position);
    http.expectOne({ url: '/api/reconstructions/5/parts/2', method: 'PUT' }).flush(data([part({ id: 1 }), position]));
    expect(c.gapMessageKey()).toBeNull();
  });

  it('springt am Ende einer Linie zum nächsten Teil und am Anfang zum vorigen', () => {
    const first = part({ id: 1, ordinal: 0, moves: 'e4 e5' });
    const second = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null });
    const c = open([first, second]);

    c.edit(first);
    expect(c.draft.plyShown()).toBe(0);            // Klick zeigt den Anfang
    c.goPly('end');
    c.goPly(1);                              // am Ende → nächstes Teil
    expect(c.editingId()).toBe(2);

    c.goPly(-1);                             // am Anfang → zurück ins vorige, dort ans Ende
    expect(c.editingId()).toBe(1);
    expect(c.draft.atEnd()).toBeTrue();
  });

  it('blättert mit den Pfeiltasten durch die eingetippten Züge', () => {
    const c = open([]);
    c.onMovesInput('e4 e5 Nf3');
    expect(c.draft.plyTotal()).toBe(3);
    expect(c.draft.atEnd()).toBeTrue();

    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(c.draft.plyShown()).toBe(2);
    expect(c.draft.boardFen()).not.toContain('5N2');     // der Springer steht noch auf g1
    expect(c.draft.atEnd()).toBeFalse();
    expect(c.draft.playable()).toBeFalse();             // hier wird geschaut, nicht gespielt

    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(c.draft.plyShown()).toBe(3);
    expect(c.draft.atEnd()).toBeTrue();
    expect(c.draft.playable()).toBeTrue();
  });

  it('lässt die Pfeiltasten in Textfeldern in Ruhe', () => {
    const c = open([]);
    c.onMovesInput('e4 e5');
    const input = document.createElement('textarea');
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft' });
    Object.defineProperty(event, 'target', { value: input });

    c.onKeyDown(event);

    expect(c.draft.plyShown()).toBe(2);   // der Cursor im Textfeld gehört dem Textfeld
  });

  it('schneidet mit „ab hier weiterspielen" den Rest der Zugfolge ab', () => {
    const c = open([]);
    c.onMovesInput('e4 e5 Nf3');
    c.goPly('start');
    c.goPly(1);
    c.draft.truncateHere();

    expect(c.draft.text).toBe('e4');
    expect(c.draft.atEnd()).toBeTrue();
  });

  it('stellt die Seite am Zug um und löst das Teil dabei vom vorigen', () => {
    // „Und dann schlug ER auf f7": ohne diese Umstellung ließe sich ein Bruchstück, das mit einem
    // schwarzen Zug beginnt, am Brett gar nicht eingeben.
    // MIDDLE ist die Stellung nach 3.Lc4, es steht also Schwarz am Zug.
    const c = open([part({ id: 1, kind: PartKind.Position, fen: MIDDLE, moves: null, endFen: MIDDLE })]);
    c.startNew(PartKind.Moves);
    expect(c.editContinues).toBeTrue();
    expect(c.draft.sideBlack()).toBeTrue();

    c.setSideBlack(false);

    expect(c.draft.sideBlack()).toBeFalse();
    expect(c.editContinues).toBeFalse();   // die Stellung davor sagt etwas anderes
    c.onMovesInput('d3');                  // ein weißer Zug, der vorher nicht möglich wäre
    expect(c.draft.badMove()).toBeNull();
  });

  it('schickt beim Speichern mit, wer am Zug ist', () => {
    const c = open([]);
    c.startNew(PartKind.Moves);
    c.setSideBlack(true);
    c.onMovesInput('e5');
    c.savePart();

    const req = http.expectOne({ url: '/api/reconstructions/5/parts', method: 'POST' });
    expect(req.request.body.blackToMove).toBeTrue();
    req.flush(data([]));
  });

  it('löscht ein Teil erst nach der Rückfrage', () => {
    const saved = part({ id: 7 });
    confirmAnswer = false;
    const c = open([saved]);

    c.removePart(saved);
    http.expectNone({ method: 'DELETE' });

    confirmAnswer = true;
    c.removePart(saved);
    http.expectOne({ url: '/api/reconstructions/5/parts/7', method: 'DELETE' }).flush(data([]));
  });

  it('benennt den Zustand eines Teils für die Anzeige', () => {
    const c = open([]);
    expect(c.state(part({ anchored: true, valid: true }))).toBe('ok');
    expect(c.state(part({ anchored: false, valid: false }))).toBe('floating');
    expect(c.state(part({ anchored: true, valid: false }))).toBe('broken');
    expect(c.state(part({ anchored: true, valid: false, mismatch: true }))).toBe('mismatch');
  });

  it('teilt die ganze Partie: Link holen, merken, beim zweiten Mal nur kopieren', async () => {
    const c = open([]);
    const offer = spyOn(TestBed.inject(SnackbarService), 'offerCopy');

    c.shareGame();
    http.expectOne({ url: '/api/reconstructions/5/share', method: 'POST' }).flush({ shareToken: 'tok123' });

    expect(c.data()!.shareToken).toBe('tok123');
    expect(c.shareUrl()).toBe(`${window.location.origin}/r/tok123`);
    // Frisch vom Server: angeboten (Knopf „Kopieren“), nicht ungefragt geschrieben (clipboard.util).
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(offer).toHaveBeenCalledOnceWith(`${window.location.origin}/r/tok123`, jasmine.any(String));

    // Der zweite Klick kopiert nur — synchron im Klick; ein schon verschickter Link darf nicht ungültig werden.
    c.shareGame();
    http.expectNone({ method: 'POST' });
    expect(clipboard.writeText).toHaveBeenCalledOnceWith(`${window.location.origin}/r/tok123`);
    await new Promise(r => setTimeout(r));   // Bestätigung erst nach dem Schreiben, noch im Test
  });

  it('beendet das Teilen erst nach der Rückfrage', () => {
    confirmAnswer = false;
    const c = open([], { shareToken: 'tok123' });

    c.stopSharing();
    http.expectNone({ method: 'DELETE' });

    confirmAnswer = true;
    c.stopSharing();
    http.expectOne({ url: '/api/reconstructions/5/share', method: 'DELETE' }).flush(null);
    expect(c.data()!.shareToken).toBeNull();
    expect(c.shareUrl()).toBe('');
  });

  it('rechnet Halbzüge in Zugnummern um', () => {
    const c = open([]);
    expect(c.moveNo(0)).toBe(1);
    expect(c.moveNo(1)).toBe(1);
    expect(c.moveNo(24)).toBe(13);
  });
  // d3-rk-recon-detail-leere-rechte-spalte: ohne gewähltes Teil stand rechts nur ein Satz — jetzt Vorschau-Brett mit der
  // Stellung am Ende des letzten Teils, darunter der Satz und die nächsten Schritte (bei offener Lücke „Lücke schließen").
  it('zeigt ohne gewähltes Teil eine Vorschau mit Stellung und nächsten Schritten', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    const moves = part({ id: 1, endFen: MIDDLE });
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null, endFen: MIDDLE });
    http.expectOne('/api/reconstructions/5').flush(data([moves, position]));
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.editingId()).toBeNull();
    expect(c.previewFen()).toBe(MIDDLE);
    expect(c.firstGap()?.id).toBe(2);
    const editor = (fixture.nativeElement as HTMLElement).querySelector('section.editor')!;
    expect(editor.classList).toContain('idle');
    expect(editor.querySelector('app-chess-board.preview-board')).not.toBeNull();
    const labels = Array.from(editor.querySelectorAll('.idle-actions button')).map(b => b.textContent!.trim());
    expect(labels.some(l => l.includes('reconstruct.gap.close'))).toBeTrue();
    // d5-rk-reconstruct-doppelte-aktionen: „Züge/Stellung hinzufügen“ stehen nur über der Teileliste.
    expect(labels.some(l => l.includes('reconstruct.addMoves'))).toBeFalse();
    expect(labels.some(l => l.includes('reconstruct.addPosition'))).toBeFalse();
  });

  // d5-rk-reconstruct-doppelte-aktionen: im Ruhezustand jede Aktion nur einmal sichtbar (Karma läuft ≥ 900 px breit).
  it('Ruhezustand: „Züge/Stellung hinzufügen“ und „Lücke schließen“ je nur einmal sichtbar', () => {
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    const moves = part({ id: 1, endFen: MIDDLE });
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null, endFen: MIDDLE });
    http.expectOne('/api/reconstructions/5').flush(data([moves, position]));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      expect(window.innerWidth).toBeGreaterThanOrEqual(900);
      const visible = (key: string) => Array.from(el.querySelectorAll('button'))
        .filter(b => b.textContent!.includes(key) && getComputedStyle(b).display !== 'none'
          && getComputedStyle(b.closest('section')!).display !== 'none');
      expect(visible('reconstruct.addMoves').length).toBe(1);
      expect(visible('reconstruct.addPosition').length).toBe(1);
      const close = visible('reconstruct.gap.close');
      expect(close.length).toBe(1);
      expect(close[0].closest('.idle-actions')).not.toBeNull();   // der gefüllte Hauptknopf rechts
      // Die Lückenzeile behält ihren Knopf im Code (unter 900 px fehlt der Ruhe-Block) — nur als Duplikat markiert.
      expect(el.querySelector('.gap-row .gap-close')!.classList).toContain('gap-close-dup');
    } finally {
      el.remove();
    }
  });

  it('beim Bearbeiten eines Teils bleibt „Lücke schließen“ in der Lückenzeile', () => {
    const moves = part({ id: 1, endFen: MIDDLE });
    const position = part({ id: 2, ordinal: 1, kind: PartKind.Position, fen: MIDDLE, moves: null, endFen: MIDDLE });
    const fixture = TestBed.createComponent(ReconstructDetailComponent);
    fixture.detectChanges();
    http.expectOne('/api/reconstructions/5').flush(data([moves, position]));
    fixture.detectChanges();
    fixture.componentInstance.edit(fixture.componentInstance.data()!.parts[0]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.gap-row .gap-close')!.classList).not.toContain('gap-close-dup');
  });

  describe('Fehlertexte beim Speichern (je error.reason)', () => {
    function failWith(req: { flush(body: unknown, opts: { status: number; statusText: string }): void }, reason?: string): void {
      req.flush(reason ? { reason } : {}, { status: 400, statusText: 'Bad Request' });
    }

    it('Teil speichern: invalid-fen / no-moves / too-many-parts / sonst saveFailed', () => {
      const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
      const c = open([part({ id: 1 })]);
      for (const [reason, key] of [['invalid-fen', 'reconstruct.invalidFen'], ['no-moves', 'reconstruct.noMoves'],
        ['too-many-parts', 'reconstruct.tooManyParts'], [undefined, 'reconstruct.saveFailed']] as const) {
        c.startNew(PartKind.Moves);
        c.onMovesInput('e4');
        c.savePart();
        failWith(http.expectOne({ url: '/api/reconstructions/5/parts', method: 'POST' }), reason);
        expect(warn.calls.mostRecent().args[0]).toBe(key);
        expect(c.busy()).toBeFalse();
        expect(c.editingId()).toBe(0);            // Editor bleibt offen
      }
    });

    it('Linie übernehmen: does-not-fit, sonst saveFailed; Erfolg meldet „übernommen“', () => {
      const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
      const info = spyOn(TestBed.inject(SnackbarService), 'info');
      const proposal = part({ id: 9, ordinal: 1, moves: 'Nc6 Bb5', generated: true });
      const position = part({ id: 2, ordinal: 2, kind: PartKind.Position, fen: MIDDLE, endFen: MIDDLE, moves: null });
      const c = open([part({ id: 1 }), proposal, position]);
      c.edit(proposal);
      c.acceptProposal();
      failWith(http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/apply', method: 'POST' }), 'does-not-fit');
      expect(warn.calls.mostRecent().args[0]).toBe('reconstruct.gap.doesNotFit');
      c.acceptProposal();
      failWith(http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/apply', method: 'POST' }));
      expect(warn.calls.mostRecent().args[0]).toBe('reconstruct.saveFailed');
      c.acceptProposal();
      http.expectOne({ url: '/api/reconstructions/5/parts/2/gap/apply', method: 'POST' }).flush(data([]));
      expect(info.calls.mostRecent().args[0]).toBe('reconstruct.gap.applied');
      expect(c.editingId()).toBeNull();
      expect(c.busy()).toBeFalse();
    });

    it('Kopfdaten: Fehler → saveFailed und Formular bleibt offen; Erfolg schließt es', () => {
      const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
      const c = open([part({ id: 1 })]);
      c.showHead = true;
      c.saveHead();
      failWith(http.expectOne({ url: '/api/reconstructions/5', method: 'PUT' }), 'whatever');
      expect(warn.calls.mostRecent().args[0]).toBe('reconstruct.saveFailed');
      expect(c.showHead).toBeTrue();
      c.saveHead();
      http.expectOne({ url: '/api/reconstructions/5', method: 'PUT' }).flush(data([part({ id: 1 })]));
      expect(c.showHead).toBeFalse();
    });
  });
});

/** Handy-Regeln als Text (Karma läuft breit). */
describe('ReconstructDetailComponent Layout (d3)', () => {
  const css = ((ReconstructDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/\[_ngcontent-[^\]]*\]/g, '').replace(/--%NS%/g, '--').replace(/\s+/g, ' ');

  // Halbzüge-Segmente am Handy 44 px: gemessen in gap-proposals.component.spec.ts.
  it('blendet die Vorschau einspaltig aus', () => {
    const at = css.indexOf('@media (max-width: 899.98px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, at + 120)).toMatch(/\.editor\.idle \{ ?display: none/);
  });
});
