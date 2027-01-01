import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { coarseRuleFor } from '../../testing/coarse-pointer-rules';
import { parseColor, resolveColor } from '../../testing/contrast';
import { inFrame } from '../../testing/phone-frame';
import { WorksheetDetailComponent } from './worksheet-detail.component';
import { Worksheet, WorksheetService } from './worksheet.service';

const item = (id: number, sourceThemes = '') => ({
  id, sortOrder: id, fen: `8/8/8/8/8/8/8/8 w - - 0 ${id}`, orientation: 'white' as const,
  heading: '', text: '', solutionMoves: '', sourceThemes, source: 'Book' as const, sourceId: id, bookId: 1,
});

const sheet = (over: Partial<Worksheet> = {}): Worksheet => ({
  id: 4, name: 'Mittwoch', isClipboard: false, perPage: 6, itemCount: 3, shareToken: null, themes: [],
  createdAt: '', updatedAt: '', items: [item(1), item(2), item(3)], ...over,
});

describe('WorksheetDetailComponent', () => {
  it('d14: „Hinzufügen“ bleibt mittig zum Feld, auch mit Hinweis darunter', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const css = ((WorksheetDetailComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.wd-save-row[^{ ]* \{ ?display: flex; align-items: flex-start/);
    expect(css).toMatch(/\.wd-save-row[^{]*> button[^{]*\{ ?margin-top: 8px/);
  });

  let worksheets: any;
  let router: { navigate: jasmine.Spy };
  /** Die Route ist ein STROM: „Als Blatt speichern" wechselt die Id, ohne die Komponente neu zu bauen. */
  let params: BehaviorSubject<any>;
  /** Antwort der Rückfrage (ConfirmService) — je Test umstellbar, Vorgabe „ja". */
  let confirmAnswer: boolean;
  let snackbar: { warn: jasmine.Spy; info: jasmine.Spy };

  const paramMap = (id: string) => ({ get: (k: string) => (k === 'id' ? id : null) });

  function make(loaded: Worksheet = sheet()): WorksheetDetailComponent {
    confirmAnswer = true;
    snackbar = { warn: jasmine.createSpy('warn'), info: jasmine.createSpy('info') };
    worksheets = {
      get: jasmine.createSpy('get').and.returnValue(of(loaded)),
      reorder: jasmine.createSpy('reorder').and.callFake((_id: number, ids: number[]) =>
        of({ ...loaded, items: ids.map(i => item(i)) })),
      updateItem: jasmine.createSpy('updateItem').and.returnValue(of(item(1))),
      removeItem: jasmine.createSpy('removeItem').and.returnValue(of(undefined)),
      update: jasmine.createSpy('update').and.callFake((_id: number, patch: any) =>
        of({ ...loaded, ...patch, themes: patch.themes ?? loaded.themes })),
      clear: jasmine.createSpy('clear').and.returnValue(of({ ...loaded, items: [] })),
      remove: jasmine.createSpy('remove').and.returnValue(of(undefined)),
      addItems: jasmine.createSpy('addItems').and.returnValue(of({ added: 1 })),
      saveClipboardAs: jasmine.createSpy('saveClipboardAs').and.returnValue(of({ ...loaded, id: 9 })),
      share: jasmine.createSpy('share').and.returnValue(of('Ux7f2K')),
      unshare: jasmine.createSpy('unshare').and.returnValue(of(undefined)),
      leave: jasmine.createSpy('leave').and.returnValue(of(undefined)),
      collaborators: jasmine.createSpy('collaborators').and.returnValue(of([])),
      shareUrl: (token: string) => `https://rookhub.test/w/${token}`,
    };
    router = { navigate: jasmine.createSpy('navigate') };
    params = new BehaviorSubject<any>(paramMap('4'));
    TestBed.resetTestingModule();   // mehrere Blätter je Test (Zwischenablage vs. benanntes Blatt)
    TestBed.configureTestingModule({
      providers: [
        { provide: WorksheetService, useValue: worksheets },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { paramMap: paramMap('4') } } },
        { provide: SnackbarService, useValue: snackbar },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(confirmAnswer) } },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new WorksheetDetailComponent());
    c.ngOnInit();
    return c;
  }

  it('lädt das Blatt seiner Route', () => {
    const c = make();
    expect(worksheets.get).toHaveBeenCalledWith(4);
    expect(c.sheet!.items.length).toBe(3);
  });

  it('„Alle Stellungen: Weiß am Zug“: zeigt Schwarz-am-Zug gespiegelt und speichert nur den Schalter', () => {
    const black = { ...item(1), fen: 'r3k2r/8/8/8/8/8/8/R3K2R b Kk - 0 1', orientation: 'black' as const };
    const c = make(sheet({ items: [black] }));
    expect(c.view(c.sheet!.items[0]).fen).toBe(black.fen);
    expect(c.whiteToMove(c.sheet!.items[0])).toBeFalse();

    c.setAllWhiteToMove(true);

    expect(worksheets.update).toHaveBeenCalledWith(4, { allWhiteToMove: true });
    const v = c.view(c.sheet!.items[0]);
    expect(v.fen).toBe('r3k2r/8/8/8/8/8/8/R3K2R w Kk - 0 1');
    expect(v.orientation).toBe('white');
    expect(c.whiteToMove(c.sheet!.items[0])).toBeTrue();
    expect(c.sheet!.items[0].fen).toBe(black.fen);   // Original unverändert
  });

  it('ein Wechsel der Adresse lädt das neue Blatt — die Komponente bleibt dieselbe', () => {
    const c = make();
    expect(worksheets.get).toHaveBeenCalledWith(4);

    params.next(paramMap('9'));

    expect(worksheets.get).toHaveBeenCalledWith(9);
    expect(c.id).toBe(9);
  });

  it('beim Blattwechsel bleiben keine Entwürfe des vorigen stehen', () => {
    const c = make(sheet({ isClipboard: true, name: '' }));
    c.saveName = 'Mittwoch';
    c.settingsOpen.set(true);
    c.newFen = '8/8/8/8/8/8/8/8 w - - 0 1';
    c.newTheme = 'fork';

    params.next(paramMap('9'));

    expect(c.saveName).toBe('');
    expect(c.newFen).toBe('');
    expect(c.newTheme).toBe('');
    expect(c.settingsOpen()).toBeFalse();
  });

  it('Ziehen sortiert um und schreibt die neue Reihenfolge weg', () => {
    const c = make();
    c.drop({ previousIndex: 0, currentIndex: 2 } as any);
    expect(worksheets.reorder).toHaveBeenCalledWith(4, [2, 3, 1], undefined);   // ohne bekannten Stand: keine Prüfung
  });

  it('zweimal schnell verschoben: die Antwort auf das erste Mal stellt die Anzeige nicht zurück', () => {
    const c = make(sheet({ version: 5 }));
    const answers: Subject<Worksheet>[] = [];
    worksheets.reorder.and.callFake(() => { const s = new Subject<Worksheet>(); answers.push(s); return s; });
    const shown = () => c.sheet!.items.map(i => i.id);
    c.move(0, 1);
    c.move(1, 1);
    expect(shown()).toEqual([2, 3, 1]);

    answers[0].next(sheet({ version: 6, items: [item(2), item(1), item(3)] })); answers[0].complete();
    expect(shown()).toEqual([2, 3, 1]);

    c.move(0, 1);
    expect(worksheets.reorder.calls.mostRecent().args[1]).toEqual([3, 2, 1]);
    answers[1].next(sheet({ version: 7, items: [item(2), item(3), item(1)] })); answers[1].complete();
    expect(shown()).toEqual([3, 2, 1]);
    answers[2].next(sheet({ version: 8, items: [item(3), item(2), item(1)] })); answers[2].complete();
    expect(shown()).toEqual([3, 2, 1]);
    expect(c.sheet!.version).toBe(8);
  });

  it('Ziehen an dieselbe Stelle schreibt nichts', () => {
    const c = make();
    c.drop({ previousIndex: 1, currentIndex: 1 } as any);
    expect(worksheets.reorder).not.toHaveBeenCalled();
  });

  it('hoch/runter bewegt dasselbe ohne Maus, am Rand passiert nichts', () => {
    const c = make();
    c.move(2, -1);
    expect(worksheets.reorder).toHaveBeenCalledWith(4, [1, 3, 2], undefined);

    worksheets.reorder.calls.reset();
    c.move(0, -1);
    expect(worksheets.reorder).not.toHaveBeenCalled();
  });

  it('Überschrift und Begleittext gehen beim Verlassen des Feldes zum Server', () => {
    const c = make();
    const first = c.sheet!.items[0];
    first.heading = 'Grundreihe';
    first.text = 'Wie verteidigt Schwarz?';
    c.saveItem(first);
    expect(worksheets.updateItem).toHaveBeenCalledWith(4, 1, { heading: 'Grundreihe', text: 'Wie verteidigt Schwarz?' });
  });

  it('Brett drehen wirkt sofort und fällt bei Serverfehler zurück', () => {
    const c = make();
    const first = c.sheet!.items[0];
    worksheets.updateItem.and.returnValue(throwError(() => new Error('nope')));

    c.flip(first);

    expect(first.orientation).toBe('white');   // zurückgerollt
  });

  it('entfernte Aufgaben verschwinden aus der Liste', () => {
    const c = make();
    c.removeItem(c.sheet!.items[1]);
    expect(c.sheet!.items.map(i => i.id)).toEqual([1, 3]);
    expect(c.sheet!.itemCount).toBe(2);
  });

  it('die Zwischenablage heißt übersetzt, ein Blatt nach seinem Namen', () => {
    expect(make().title).toBe('Mittwoch');
    expect(make(sheet({ isClipboard: true, name: '' })).title).toBe('worksheets.clipboard');
  });

  it('die Zwischenablage lässt sich nicht umbenennen', () => {
    const c = make(sheet({ isClipboard: true, name: '' }));
    c.startRename();
    expect(c.renaming).toBeFalse();
  });

  it('gesichert wird die Ablage unter Namen und Dichte — danach steht man im neuen Blatt', () => {
    const c = make(sheet({ isClipboard: true, name: '', perPage: 2 }));
    c.saveName = '  Mittwochstraining  ';
    c.saveAsSheet();
    expect(worksheets.saveClipboardAs).toHaveBeenCalledWith('Mittwochstraining', 2);
    expect(router.navigate).toHaveBeenCalledWith(['/worksheets', 9]);
  });

  it('Beschreibung: aus dem Blatt vorbelegt, beim Verlassen nur bei Änderung gespeichert, leer löscht', () => {
    const c = make(sheet({ description: 'Aus Kurs „X“ (#452), Kapitel „Y“' }));
    expect(c.descriptionDraft).toBe('Aus Kurs „X“ (#452), Kapitel „Y“');

    c.saveDescription();                                // unverändert
    expect(worksheets.update).not.toHaveBeenCalled();

    c.descriptionDraft = '  Für U12  ';
    c.saveDescription();
    expect(worksheets.update).toHaveBeenCalledWith(4, { description: 'Für U12' });
    expect(c.sheet!.description).toBe('Für U12');

    c.descriptionDraft = '';
    c.saveDescription();
    expect(worksheets.update).toHaveBeenCalledWith(4, { description: '' });
    expect(c.sheet!.description).toBeNull();
  });

  it('Info-Linien: einzeln und alle zusammen schaltbar; Fehlschlag nimmt es zurück', () => {
    const info = (id: number) => ({ ...item(id), isInfoLine: true, isDisabled: true });
    const c = make(sheet({ items: [info(1), item(2), info(3)] }));
    expect(c.hasInfoLines).toBeTrue();
    expect(c.infoLinesOn).toBeFalse();

    c.toggleItem(c.sheet!.items[0]);
    expect(worksheets.updateItem).toHaveBeenCalledWith(4, 1, { isDisabled: false });
    expect(c.sheet!.items[0].isDisabled).toBeFalse();
    expect(c.infoLinesOn).toBeFalse();                  // Nr. 3 ist noch aus

    c.setInfoLines(true);
    expect(worksheets.update).toHaveBeenCalledWith(4, { infoLinesEnabled: true });
    expect(c.sheet!.items.map(i => !!i.isDisabled)).toEqual([false, false, false]);
    expect(c.infoLinesOn).toBeTrue();

    worksheets.update.and.returnValue(throwError(() => ({ status: 500 })));
    c.setInfoLines(false);
    expect(c.sheet!.items.map(i => !!i.isDisabled)).toEqual([false, false, false]);

    worksheets.updateItem.and.returnValue(throwError(() => ({ status: 500 })));
    c.toggleItem(c.sheet!.items[1]);
    expect(c.sheet!.items[1].isDisabled).toBeFalse();
  });

  it('ohne Info-Linien kein Sammelschalter', () => {
    expect(make().hasInfoLines).toBeFalse();
  });

  it('Brett-Thema: ohne gespeichertes schwarzweiß, Wahl wird gespeichert, Fehlschlag nimmt sie zurück', () => {
    const c = make();
    expect(c.boardTheme).toBe('bw');
    expect(c.boardThemeLabelKey('bw')).toBe('worksheets.boardTheme.bw');
    expect(c.boardThemeLabelKey('green')).toBe('puzzles.theme.board.green');
    expect(c.perPageChoices).toContain(16);

    c.setBoardTheme('green');
    expect(worksheets.update).toHaveBeenCalledWith(4, { boardTheme: 'green' });
    expect(c.boardTheme).toBe('green');

    worksheets.update.calls.reset();
    c.setBoardTheme('green');                           // unverändert: kein Aufruf
    expect(worksheets.update).not.toHaveBeenCalled();

    worksheets.update.and.returnValue(throwError(() => ({ status: 500 })));
    c.setBoardTheme('bwgray');
    expect(c.boardTheme).toBe('green');
  });

  it('schlägt die Themen der Aufgaben vor, häufigste zuerst', () => {
    const c = make(sheet({
      items: [item(1, 'fork backRankMate'), item(2, 'fork'), item(3, 'pin')],
    }));

    expect(c.themeSuggestions.map(s => s.theme)).toEqual(['fork', 'backRankMate', 'pin']);
    expect(c.themeSuggestions[0].count).toBe(2);
  });

  it('ein bereits gesetztes Thema wird nicht nochmal vorgeschlagen', () => {
    const c = make(sheet({ themes: ['fork'], items: [item(1, 'fork pin')] }));

    expect(c.themeSuggestions.map(s => s.theme)).toEqual(['pin']);
  });

  it('ein Thema hinzufügen schreibt die Liste weg und leert das Eingabefeld', () => {
    const c = make();
    c.newTheme = '  Turmendspiel  ';

    c.addTheme(c.newTheme);

    expect(worksheets.update).toHaveBeenCalledWith(4, { themes: ['Turmendspiel'] });
    expect(c.newTheme).toBe('');
  });

  it('dasselbe Thema in anderer Schreibweise kommt nicht zweimal aufs Blatt', () => {
    const c = make(sheet({ themes: ['Gabel'] }));

    c.addTheme('gabel');

    expect(worksheets.update).not.toHaveBeenCalled();
    expect(c.themes).toEqual(['Gabel']);
  });

  it('ein Thema entfernen schickt die verbleibende Liste', () => {
    const c = make(sheet({ themes: ['fork', 'pin'] }));

    c.removeTheme('fork');

    expect(worksheets.update).toHaveBeenCalledWith(4, { themes: ['pin'] });
  });

  it('Teilen einschalten holt das Token und baut die Adresse für den QR-Code', () => {
    const c = make();
    c.toggleShare(true);
    expect(worksheets.share).toHaveBeenCalledWith(4);
    expect(c.sheet!.shareToken).toBe('Ux7f2K');
    expect(c.shareUrl).toBe('https://rookhub.test/w/Ux7f2K');
  });

  it('Teilen beenden fragt nach — und ein Nein lässt den Link stehen', () => {
    const c = make(sheet({ shareToken: 'Ux7f2K' }));
    confirmAnswer = false;

    c.toggleShare(false);

    expect(worksheets.unshare).not.toHaveBeenCalled();
    expect(c.sheet!.shareToken).toBe('Ux7f2K');
  });

  it('bestätigtes Beenden nimmt den Link weg', () => {
    const c = make(sheet({ shareToken: 'Ux7f2K' }));

    c.toggleShare(false);

    expect(worksheets.unshare).toHaveBeenCalledWith(4);
    expect(c.sheet!.shareToken).toBeNull();
    expect(c.shareUrl).toBe('');
  });

  // mat-slide-toggle kippt beim Klick SELBST um; bleibt der gebundene Wert gleich, schreibt Angular
  // [checked] nicht neu. Die Attrappe steht deshalb schon auf dem neuen Wert, wie der echte Schalter.
  it('Abbrechen beim Beenden stellt den Schalter zurück auf „an" — der Link ist ja noch öffentlich', () => {
    const c = make(sheet({ shareToken: 'Ux7f2K' }));
    confirmAnswer = false;
    const toggle = { checked: false };

    c.toggleShare(false, toggle);

    expect(toggle.checked).toBeTrue();
    expect(c.sheet!.shareToken).toBe('Ux7f2K');
  });

  it('gescheitertes Teilen stellt den Schalter zurück auf „aus"', () => {
    const c = make();
    worksheets.share.and.returnValue(throwError(() => new Error('500')));
    const toggle = { checked: true };

    c.toggleShare(true, toggle);

    expect(toggle.checked).toBeFalse();
    expect(c.sheet!.shareToken).toBeNull();
  });

  it('gescheitertes Beenden stellt den Schalter zurück auf „an"', () => {
    const c = make(sheet({ shareToken: 'Ux7f2K' }));
    worksheets.unshare.and.returnValue(throwError(() => new Error('500')));
    const toggle = { checked: false };

    c.toggleShare(false, toggle);

    expect(toggle.checked).toBeTrue();
    expect(c.sheet!.shareToken).toBe('Ux7f2K');
  });

  it('eine Stellung von Hand kommt als FEN mit passender Ausrichtung', () => {
    const c = make();
    c.newFen = ' 8/8/8/8/8/8/8/8 b - - 0 1 ';
    c.addFen();
    expect(worksheets.addItems).toHaveBeenCalledWith(4, [{ fen: '8/8/8/8/8/8/8/8 b - - 0 1', orientation: 'black' }]);
  });

  it('abgelehnte Stellung: die Eingabe bleibt zum Verbessern stehen, übernommen wird sie geleert (1.243.4)', () => {
    const c = make();
    worksheets.addItems.and.returnValue(of({ added: 0 }));
    c.newFen = 'quatsch';
    c.addFen();
    expect(c.newFen).toBe('quatsch');
    worksheets.addItems.and.returnValue(of({ added: 1 }));
    c.addFen();
    expect(c.newFen).toBe('');
  });

  // ===== Mitbearbeiter + Schutz vor stillem Überschreiben (1.144.0) =====

  it('Texte schicken den Stand mit; zwei schnell verlassene Felder melden sich nicht gegenseitig als Fremdänderung', () => {
    const c = make(sheet({ version: 7 }));
    c.saveItem(c.sheet!.items[0]);
    c.saveItem(c.sheet!.items[1]);
    expect(worksheets.updateItem.calls.argsFor(0)[2].baseVersion).toBe(7);
    expect(worksheets.updateItem.calls.argsFor(1)[2].baseVersion).toBe(8);
    expect(c.sheet!.version).toBe(9);
  });

  it('Schalter ohne Überschreib-Gefahr zählen den Stand mit, damit der nächste Text nicht abgelehnt wird', () => {
    const c = make(sheet({ version: 3 }));
    c.flip(c.sheet!.items[0]);
    expect(worksheets.updateItem.calls.argsFor(0)[2].baseVersion).toBeUndefined();
    c.saveItem(c.sheet!.items[0]);
    expect(worksheets.updateItem.calls.argsFor(1)[2].baseVersion).toBe(4);
  });

  it('hat ein Mitbearbeiter dazwischen geändert (409), sagt es die Seite und lädt neu', () => {
    const c = make(sheet({ version: 2 }));
    worksheets.updateItem.and.returnValue(throwError(() => ({ status: 409, error: { code: 'worksheet_conflict', message: 'x' } })));
    worksheets.get.calls.reset();
    c.saveItem(c.sheet!.items[0]);
    expect(snackbar.warn).toHaveBeenCalledWith('x');   // Rückfall auf message (Übersetzung im Test = Schlüssel)
    expect(worksheets.get).toHaveBeenCalledWith(4);
  });

  // ===== Texte bleiben erhalten =====

  const failing = (status: number) => throwError(() => status === 409
    ? { status, error: { code: 'worksheet_conflict', message: 'x' } } : { status });
  /** Der Server-Stand, den das nächste `get` liefert — immer als eigene Kopie. */
  const serve = (s: Worksheet) => worksheets.get.and.callFake(() => of(structuredClone(s)));
  const saved = (version: number) => of({ ...item(1), sheetVersion: version });

  it('gescheitertes Speichern: der Text bleibt, der nächste Speichervorgang holt den Stand und schickt beide Texte', () => {
    const c = make(sheet({ version: 7 }));
    serve(sheet({ version: 7 }));
    const [first, second] = c.sheet!.items;
    worksheets.updateItem.and.returnValue(failing(500));
    first.text = 'Lange Erklärung';
    c.saveItem(first);
    expect(first.text).toBe('Lange Erklärung');
    expect(snackbar.warn).toHaveBeenCalledOnceWith('worksheets.detail.saveError');

    snackbar.warn.calls.reset();
    worksheets.updateItem.calls.reset();
    worksheets.updateItem.and.callFake((_s: number, _i: number, p: any) => saved(p.baseVersion + 1));
    second.text = 'Zweiter Text';
    c.saveItem(second);
    expect(worksheets.updateItem.calls.allArgs().map((x: any[]) => [x[1], x[2].text, x[2].baseVersion]))
      .toEqual([[1, 'Lange Erklärung', 7], [2, 'Zweiter Text', 8]]);
    expect(snackbar.warn).not.toHaveBeenCalled();
    expect(c.sheet!.items.map(i => i.text)).toEqual(['Lange Erklärung', 'Zweiter Text', '']);
    expect(c.sheet!.version).toBe(9);
  });

  it('zwei Felder unterwegs, das erste scheitert: kein Hinweis auf einen Mitbearbeiter, beide Texte kommen an', () => {
    const c = make(sheet({ version: 7 }));
    serve(sheet({ version: 7 }));
    const [first, second] = c.sheet!.items;
    const answers: Subject<any>[] = [];
    worksheets.updateItem.and.callFake(() => { const a = new Subject<any>(); answers.push(a); return a; });
    first.text = 'A'; c.saveItem(first);
    second.text = 'B'; c.saveItem(second);
    answers[0].error({ status: 0 });
    answers[1].error({ status: 409, error: { code: 'worksheet_conflict', message: 'x' } });   // der erste Text fehlte
    expect(snackbar.warn.calls.allArgs()).toEqual([['worksheets.detail.saveError']]);
    expect(c.sheet!.items.map(i => i.text)).toEqual(['A', 'B', '']);
    expect(worksheets.updateItem.calls.allArgs().slice(2).map((x: any[]) => [x[1], x[2].text, x[2].baseVersion]))
      .toEqual([[1, 'A', 7], [2, 'B', 8]]);
  });

  it('Konflikt ohne Überschneidung: fremde Änderung kommt dazu, der eigene Text bleibt und geht einmal erneut hinaus', () => {
    const c = make(sheet({ version: 2 }));
    serve(sheet({ version: 5, items: [item(1), { ...item(2), text: 'von der anderen Seite' }, item(3)] }));
    const first = c.sheet!.items[0];
    let n = 0;
    worksheets.updateItem.and.callFake((_s: number, _i: number, p: any) => (++n === 1 ? failing(409) : saved(p.baseVersion + 1)));
    first.text = 'Meiner';
    c.saveItem(first);
    expect(c.sheet!.items[0]).withContext('dasselbe Objekt, das Feld bleibt gebunden').toBe(first);
    expect(c.sheet!.items.map(i => i.text)).toEqual(['Meiner', 'von der anderen Seite', '']);
    expect(worksheets.updateItem.calls.mostRecent().args[2]).toEqual({ heading: '', text: 'Meiner', baseVersion: 5 });
    expect(snackbar.warn).toHaveBeenCalledOnceWith('worksheets.detail.conflictKept');
  });

  it('echter Konflikt am selben Text: der eigene bleibt, der andere steht daneben, erst die Wahl speichert', () => {
    const c: any = make(sheet({ version: 2 }));
    serve(sheet({ version: 5, items: [{ ...item(1), text: 'Andere Fassung' }, item(2), item(3)] }));
    const first = c.sheet!.items[0];
    worksheets.updateItem.and.returnValue(failing(409));
    first.text = 'Meiner';
    c.saveItem(first);
    expect(first.text).toBe('Meiner');
    expect(c.conflicts.get(1)).toEqual({ text: 'Andere Fassung' });
    expect(worksheets.updateItem).toHaveBeenCalledTimes(1);
    c.saveItem(first);                                        // Feld verlassen: noch nichts entschieden
    expect(worksheets.updateItem).toHaveBeenCalledTimes(1);

    worksheets.updateItem.and.callFake((_s: number, _i: number, p: any) => saved(p.baseVersion + 1));
    c.keepMine(first);
    expect(worksheets.updateItem.calls.mostRecent().args[2]).toEqual({ heading: '', text: 'Meiner', baseVersion: 5 });
    expect(c.conflicts.size).toBe(0);
  });

  it('echter Konflikt: „andere Fassung nehmen“ übernimmt sie, ohne zu speichern', () => {
    const c: any = make(sheet({ version: 2 }));
    serve(sheet({ version: 5, items: [{ ...item(1), text: 'Andere Fassung' }, item(2), item(3)] }));
    const first = c.sheet!.items[0];
    worksheets.updateItem.and.returnValue(failing(409));
    first.text = 'Meiner';
    c.saveItem(first);
    c.takeOther(first);
    expect(first.text).toBe('Andere Fassung');
    expect(c.conflicts.size).toBe(0);
    expect(worksheets.updateItem).toHaveBeenCalledTimes(1);
  });

  it('Aufgabe inzwischen entfernt: mit eigenem, ungespeichertem Text bleibt sie stehen; behalten legt sie neu an', () => {
    const c: any = make(sheet({ version: 2 }));
    serve(sheet({ version: 5, items: [item(2), item(3)] }));
    const first = c.sheet!.items[0];
    worksheets.updateItem.and.returnValue(failing(409));
    first.text = 'Meiner';
    c.saveItem(first);
    expect(c.sheet!.items.map((i: any) => i.id)).toEqual([2, 3, 1]);
    expect(c.conflicts.get(1)).toEqual({ removed: true });
    serve(sheet({ version: 6, items: [item(2), item(3), { ...item(8), text: 'Meiner' }] }));
    c.keepMine(first);
    expect(worksheets.addItems).toHaveBeenCalledWith(4, [jasmine.objectContaining({ fen: first.fen, text: 'Meiner', orientation: 'white' })]);
    expect(c.sheet!.items.map((i: any) => i.id)).toEqual([2, 3, 8]);
  });

  it('Umsortieren lässt gerade getippten, noch nicht gespeicherten Text stehen', () => {
    const c = make(sheet({ version: 7 }));
    const third = c.sheet!.items[2];
    third.text = 'gerade getippt';
    c.move(0, 1);
    expect(c.sheet!.items.map(i => i.id)).toEqual([2, 1, 3]);
    expect(c.sheet!.items[2].text).toBe('gerade getippt');
  });

  it('kam eine fremde Änderung dazwischen (Stand springt), wird vor dem nächsten Text erst abgeglichen', () => {
    const c = make(sheet({ version: 7 }));
    worksheets.updateItem.and.returnValue(saved(12));         // erwartet: 8
    c.flip(c.sheet!.items[1]);
    serve(sheet({ version: 12, items: [{ ...item(1), text: 'Andere Fassung' }, item(2), item(3)] }));
    worksheets.updateItem.calls.reset();
    worksheets.updateItem.and.callFake((_s: number, _i: number, p: any) => saved(p.baseVersion + 1));
    const first = c.sheet!.items[0];
    first.heading = 'Matt in 2';
    c.saveItem(first);
    expect(worksheets.updateItem.calls.mostRecent().args[2]).toEqual({ heading: 'Matt in 2', text: 'Andere Fassung', baseVersion: 12 });
  });

  it('Beschreibung, Name und Thema: nach einem Fehler bleibt die Eingabe stehen', () => {
    const c = make(sheet({ version: 7, description: 'alt' }));
    serve(sheet({ version: 7, description: 'alt' }));
    worksheets.update.and.returnValue(failing(500));
    c.descriptionDraft = 'lange Notiz';
    c.saveDescription();
    expect(c.descriptionDraft).toBe('lange Notiz');
    c.startRename();
    c.renameDraft = 'Donnerstag';
    c.applyRename();
    expect(c.renaming).toBeTrue();
    expect(c.renameDraft).toBe('Donnerstag');
    c.newTheme = 'Gabel';
    c.addTheme(c.newTheme);
    expect(c.newTheme).toBe('Gabel');
    expect(c.themes).toEqual([]);

    worksheets.update.calls.reset();
    worksheets.update.and.callFake((_id: number, patch: any) => of(sheet({ ...patch, version: patch.baseVersion + 1 })));
    c.saveDescription();
    expect(worksheets.update).toHaveBeenCalledOnceWith(4, { description: 'lange Notiz', baseVersion: 7 });
  });

  // ===== Was auf den Abgleich wartet, setzt auf dem frischen Blatt auf =====

  /** Blatt laden und einen Text scheitern lassen — die Seite ist danach nicht mehr abgeglichen. */
  function outOfSync(loaded: Partial<Worksheet> = {}, status = 500): any {
    const c: any = make(sheet({ version: 7, ...loaded }));
    worksheets.updateItem.and.returnValue(failing(status));
    c.sheet.items[0].text = 'Satz eins.';
    c.saveItem(c.sheet.items[0]);
    snackbar.warn.calls.reset();
    worksheets.updateItem.calls.reset();
    worksheets.updateItem.and.callFake((_s: number, _i: number, p: any) => saved(p.baseVersion + 1));
    return c;
  }

  it('Leeren: kam eine fremde Aufgabe oder ein fremder Text dazu, bleibt das Blatt stehen und es wird gemeldet', () => {
    for (const items of [[item(1), item(2), item(3), item(10)], [item(1), { ...item(2), text: 'Fremd' }, item(3)]]) {
      const c = outOfSync();
      serve(sheet({ version: 9, items }));
      c.clearSheet();
      expect(worksheets.clear).not.toHaveBeenCalled();
      expect(snackbar.warn).toHaveBeenCalledOnceWith('apiErrors.worksheet_conflict');
      expect(c.sheet.items.map((i: any) => i.id)).toEqual(items.map(i => i.id));

      // Neu gefragt, jetzt mit allem im Blick: es wird geleert.
      c.clearSheet();
      expect(worksheets.clear).toHaveBeenCalledTimes(1);
    }
  });

  it('Leeren: eigene, noch nicht bestätigte Texte halten es nicht auf', () => {
    const c = outOfSync({}, 0);
    serve(sheet({ version: 8, items: [{ ...item(1), text: 'Satz eins.' }, item(2), item(3)] }));
    c.clearSheet();
    expect(worksheets.clear).toHaveBeenCalledOnceWith(4, 8);
    expect(snackbar.warn).not.toHaveBeenCalled();
  });

  it('Leeren: was während der Rückfrage dazukommt, zählt als ungesehen', () => {
    const c: any = make(sheet({ version: 7 }));
    const answer = new Subject<boolean>();
    (TestBed.inject(ConfirmService) as any).ask = () => answer;
    c.clearSheet();
    serve(sheet({ version: 8, items: [item(1), item(2), item(3), item(10)] }));
    c.resync();
    answer.next(true);
    expect(worksheets.clear).not.toHaveBeenCalled();
  });

  it('Themen: Hinzufügen und Entfernen gelten für die frische Liste, fremde Themen bleiben', () => {
    const c = outOfSync({ themes: ['Alt', 'Weg'] });
    serve(sheet({ version: 9, themes: ['Alt', 'Weg', 'Fremd'] }));
    c.addTheme('Gabel');
    expect(worksheets.update.calls.mostRecent().args[1]).toEqual({ themes: ['Alt', 'Weg', 'Fremd', 'Gabel'], baseVersion: 10 });

    const d = outOfSync({ themes: ['Alt', 'Weg'] });
    serve(sheet({ version: 9, themes: ['Alt', 'Weg', 'Fremd'] }));
    d.removeTheme('Weg');
    expect(worksheets.update.calls.mostRecent().args[1]).toEqual({ themes: ['Alt', 'Fremd'], baseVersion: 10 });
  });

  it('Thema entfernen scheitert: es steht wieder an seiner Stelle', () => {
    const c = make(sheet({ version: 7, themes: ['A', 'B', 'C'] }));
    worksheets.update.and.returnValue(failing(500));
    c.removeTheme('B');
    expect(c.themes).toEqual(['A', 'B', 'C']);
  });

  it('Beschreibung: auch anderswo geändert → beide Fassungen stehen da, erst die Wahl speichert', () => {
    const c = outOfSync({ description: 'alt' });
    serve(sheet({ version: 9, description: 'anderswo' }));
    c.descriptionDraft = 'meine';
    c.saveDescription();
    expect(worksheets.update).not.toHaveBeenCalled();
    expect(c.descriptionDraft).toBe('meine');
    expect(c.openFields).toEqual([{ field: 'description', label: 'worksheets.description.label', other: 'anderswo' }]);
    c.saveDescription();                                      // Feld erneut verlassen: noch nichts entschieden
    expect(worksheets.update).not.toHaveBeenCalled();

    c.keepField('description');
    expect(worksheets.update).toHaveBeenCalledOnceWith(4, { description: 'meine', baseVersion: 10 });
    expect(c.openFields).toEqual([]);
  });

  it('Name: auch anderswo geändert → die andere Fassung nehmen schließt das Feld ohne zu speichern', () => {
    const c = outOfSync();
    serve(sheet({ version: 9, name: 'Freitag' }));
    c.startRename();
    c.renameDraft = 'Donnerstag';
    c.applyRename();
    expect(worksheets.update).not.toHaveBeenCalled();
    expect(c.renaming).toBeTrue();
    expect(c.openFields.map((f: any) => f.other)).toEqual(['Freitag']);
    c.takeField('name');
    expect(c.renaming).toBeFalse();
    expect(c.title).toBe('Freitag');
    expect(worksheets.update).not.toHaveBeenCalled();
  });

  it('Beschreibung und Name nach 409: die andere Fassung wird nicht mit dem nächsten Verlassen überschrieben', () => {
    const c: any = make(sheet({ version: 7, description: 'alt' }));
    serve(sheet({ version: 8, description: 'anderswo' }));
    worksheets.update.and.returnValue(failing(409));
    c.descriptionDraft = 'meine';
    c.saveDescription();
    c.saveDescription();
    expect(worksheets.update).toHaveBeenCalledTimes(1);
    expect(c.fieldConflicts).toEqual({ description: 'anderswo' });
  });

  it('nur die Antwort ging verloren, danach weitergeschrieben: kein Konflikt, der neue Text geht hinaus', () => {
    const c = outOfSync({}, 0);
    serve(sheet({ version: 8, items: [{ ...item(1), text: 'Satz eins.' }, item(2), item(3)] }));
    const first = c.sheet.items[0];
    first.text = 'Satz eins. Satz zwei.';
    c.saveItem(first);
    expect(c.conflicts.size).toBe(0);
    expect(snackbar.warn).not.toHaveBeenCalled();
    expect(worksheets.updateItem.calls.allArgs()).toEqual([[4, 1, { heading: '', text: 'Satz eins. Satz zwei.', baseVersion: 8 }]]);

    // Auf den Anfangsstand zurückgenommen: auch das ist eine eigene Änderung.
    const d = outOfSync({}, 0);
    serve(sheet({ version: 8, items: [{ ...item(1), text: 'Satz eins.' }, item(2), item(3)] }));
    d.sheet.items[0].text = '';
    d.saveItem(d.sheet.items[0]);
    expect(worksheets.updateItem.calls.mostRecent().args[2].text).toBe('');
  });

  it('nur die Antwort ging verloren, danach hat jemand anderes geschrieben: das bleibt ein Konflikt', () => {
    const c = outOfSync({}, 0);
    serve(sheet({ version: 9, items: [{ ...item(1), text: 'Fremd' }, item(2), item(3)] }));
    c.sheet.items[0].text = 'Satz eins. Satz zwei.';
    c.saveItem(c.sheet.items[0]);
    expect(c.conflicts.get(1)).toEqual({ text: 'Fremd' });
    expect(worksheets.updateItem).not.toHaveBeenCalled();
  });

  it('Beschreibung: nur die Antwort ging verloren, danach weitergeschrieben → kein Konflikt', () => {
    const c: any = make(sheet({ version: 7, description: 'alt' }));
    worksheets.update.and.returnValue(failing(0));
    c.descriptionDraft = 'Teil eins';
    c.saveDescription();
    serve(sheet({ version: 8, description: 'Teil eins' }));
    worksheets.update.and.callFake((_id: number, patch: any) => of(sheet({ ...patch, version: patch.baseVersion + 1 })));
    c.descriptionDraft = 'Teil eins und zwei';
    c.saveDescription();
    expect(worksheets.update.calls.mostRecent().args[1]).toEqual({ description: 'Teil eins und zwei', baseVersion: 8 });
    expect(c.openFields).toEqual([]);
    expect(c.sheet.description).toBe('Teil eins und zwei');
  });

  it('Mitbearbeiter: kein Besitzer, Verlassen nimmt ihn heraus und führt zur Übersicht', () => {
    const c = make(sheet({ isOwner: false, ownerName: 'Trainer' }));
    expect(c.isOwner).toBeFalse();
    c.openCollaborators();   // nur Besitzer — still nichts
    expect(worksheets.collaborators).not.toHaveBeenCalled();
    c.leaveSheet();
    expect(worksheets.leave).toHaveBeenCalledWith(4);
    expect(router.navigate).toHaveBeenCalledWith(['/worksheets']);
  });

  it('der Besitzer kann nicht „verlassen“', () => {
    const c = make();
    expect(c.isOwner).toBeTrue();
    c.leaveSheet();
    expect(worksheets.leave).not.toHaveBeenCalled();
  });
});

// d2-rk-ws-detail-lead: Themen- und Teilen-Karte standen vor allen Stellungen (Handy: keine einzige sichtbar). Jetzt EINE
// Zeile „Themen: … ＋ Thema · Teilen · Link kopieren · QR ▾"; Feld, Vorschläge und QR-Code klappen erst auf Tipp auf.
describe('WorksheetDetailComponent Themen + Teilen als eine Zeile', () => {
  async function render(loaded: Worksheet) {
    const worksheets = {
      get: () => of(loaded),
      shareUrl: (token: string) => `https://rookhub.test/w/${token}`,
    };
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [WorksheetDetailComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: worksheets },
        { provide: ActivatedRoute, useValue: { paramMap: of({ get: (k: string) => (k === 'id' ? '4' : null) }),
          snapshot: { paramMap: { get: () => '4' } } } },
        { provide: SnackbarService, useValue: { warn: () => {}, info: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(true) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetDetailComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt Themen und Teilen als Zeile vor der Liste; Feld und QR erst nach Tipp', async () => {
    const fixture = await render(sheet({ shareToken: 'Ux7f2K', themes: ['Gabel'] }));
    const el = fixture.nativeElement as HTMLElement;
    const row = el.querySelector('.wd-meta-row') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('Gabel');
    expect(row.compareDocumentPosition(el.querySelector('.wd-list')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(el.querySelector('.wd-themes')).withContext('Themen-Feld zu').toBeNull();
    expect(el.querySelector('app-qr-code')).withContext('QR zu').toBeNull();
    // d6-rk-blatt-qr-karte-fliesstext: die Erklärung steht hinter dem ? der Teilen-Zeile; die kurze Lösungs-Warnung bleibt
    // sichtbar, solange das Blatt geteilt ist — auch bei zugeklapptem QR-Code (die Lösungen hängen am Link).
    expect(el.querySelector('.wd-warn')?.textContent).withContext('Lösungs-Warnung sichtbar').toContain('worksheets.share.solutionWarning');
    expect(row.querySelector('app-help-hint.wd-share-help')).not.toBeNull();

    (el.querySelector('.wd-theme-toggle') as HTMLButtonElement).click();
    (el.querySelector('.wd-qr-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.wd-themes input')).not.toBeNull();
    expect(el.querySelector('app-qr-code')).not.toBeNull();
    expect(getComputedStyle(el.querySelector('.wd-share-url')!).textOverflow).toBe('ellipsis');   // d15-rk-aufgabenblatt-link-ohne-auslassung
    expect(parseColor(getComputedStyle(el.querySelector('.wd-share-url')!).borderTopColor)).toEqual(resolveColor('var(--mat-sys-outline)'));   // d16: in E-Ink schwarz
    // QR-Karte: kein Fließtext-Absatz mehr; die Warnung steht genau einmal, unter der Karte.
    const card = el.querySelector('.wd-share') as HTMLElement;
    expect(card.querySelectorAll('.wd-share-lines p').length).toBe(0);
    expect(el.querySelectorAll('.wd-warn').length).toBe(1);
    expect(card.compareDocumentPosition(el.querySelector('.wd-warn')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // 0.808.x · Boox 200 % Falz: im niedrigen Fenster stehen Drucken und Link kopieren nur als Symbol — der Name muss
  // deshalb im aria-label/title bleiben, die Beschriftung in einem eigenen Span (den die Abfrage ausblendet).
  it('Drucken und Link kopieren tragen ihren Namen im aria-label, die Beschriftung im ausblendbaren Span', async () => {
    const fixture = await render(sheet({ shareToken: 'Ux7f2K' }));
    const el = fixture.nativeElement as HTMLElement;
    for (const sel of ['.wd-print', '.wd-copy']) {
      const b = el.querySelector(sel) as HTMLElement;
      expect(b).withContext(sel).not.toBeNull();
      expect(b.getAttribute('aria-label')).withContext(sel).toBeTruthy();
      expect(b.getAttribute('title')).withContext(sel).toBe(b.getAttribute('aria-label'));
      expect(b.querySelector('mat-icon')).withContext(sel).not.toBeNull();
      expect(b.querySelector('.wd-btn-label')?.textContent?.trim()).withContext(sel).toBe(b.getAttribute('aria-label')!);
    }
  });

  // d13-rk-ws-editor-einstellungen-vor-stellungen
  it('d13: Blatt-Einstellungen sind beim Öffnen zu, daneben die Kurzfassung; ein Tipp zeigt alle vier Felder', async () => {
    const fixture = await render(sheet({ allWhiteToMove: true }));
    const el = fixture.nativeElement as HTMLElement;
    const fields = ['.wd-description', '.wd-density', '.wd-board-theme', '.wd-white-to-move'];
    for (const f of fields) expect(el.querySelector(f)).withContext(f + ' zu').toBeNull();
    expect(Array.from(el.querySelectorAll('.wd-sum')).map(x => x.textContent!.trim()))
      .toEqual(['worksheets.perPage.short', 'worksheets.boardTheme.bw', 'common.whiteToMove']);
    const toggle = el.querySelector('.wd-settings-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    for (const f of fields) expect(el.querySelector('#wd-settings ' + f)).withContext(f + ' offen').not.toBeNull();
  });

  // d13-rk-ws-brett-auswahl-abgeschnitten: Material schneidet die Gruppe mit overflow: hidden ab — sie muss umbrechen.
  it('d13: bei 390 px liegt jedes Segment der Einstellungen innerhalb seiner Gruppe', async () => {
    const fixture = await render(sheet());
    const el = fixture.nativeElement as HTMLElement;
    el.style.display = 'block';
    el.style.width = '390px';
    fixture.componentInstance.settingsOpen.set(true);
    fixture.detectChanges();
    const groups = el.querySelectorAll('.wd-density mat-button-toggle-group');
    expect(groups.length).toBe(2);
    for (const g of Array.from(groups)) {
      const box = g.getBoundingClientRect();
      for (const t of Array.from(g.querySelectorAll('mat-button-toggle'))) {
        const r = t.getBoundingClientRect();
        expect(r.right).withContext(t.textContent!.trim()).toBeLessThanOrEqual(box.right + 0.5);
        expect(r.bottom).withContext(t.textContent!.trim()).toBeLessThanOrEqual(box.bottom + 0.5);
      }
      // d16: am Anfang einer weiteren Zeile liegt die Trennlinie unter dem Gruppenrand.
      const tops = Array.from(g.querySelectorAll('mat-button-toggle')).map(t => t.getBoundingClientRect());
      for (const r of tops.filter((r, i) => i > 0 && r.top > tops[i - 1].top + 5)) expect(Math.round(r.left - box.left - g.clientLeft)).toBe(-1);
    }
  });

  it('d16: „Überschrift“ klebt nicht am Zugrecht (Laptop und Handy), „+ Thema“ ist am Touchgerät 44 px hoch', async () => {
    const el = (await render(sheet())).nativeElement as HTMLElement;
    for (const width of [390, 1366]) inFrame(el, width, root => {
      const turn = root.querySelector('.wd-turn')!.getBoundingClientRect(), field = root.querySelector('.wd-field--heading')!.getBoundingClientRect();
      expect(field.top - turn.bottom).withContext(width + ' px').toBeGreaterThanOrEqual(16);
    });
    expect(coarseRuleFor('.wd-chip--add')?.style.minHeight).toBe('44px');
  });

  // d13-rk-ws-meta-trennpunkt-zeilenende: Trennpunkt nur aus .rh-dots, QR-Knopf und ? in einer Hülle.
  it('d13: Meta-Zeile besteht aus drei Gruppen ohne eigenes „·“-Element', async () => {
    const fixture = await render(sheet({ shareToken: 'Ux7f2K' }));
    const row = (fixture.nativeElement as HTMLElement).querySelector('.wd-meta-row')!;
    expect(row.classList).toContain('rh-dots');
    expect(Array.from(row.children).every(c => c.classList.contains('wd-meta-group'))).toBeTrue();
    expect(row.children.length).toBe(3);
    expect(row.textContent).not.toContain('·');
    expect(row.querySelector('.wd-qr-group > .wd-qr-toggle + app-help-hint')).not.toBeNull();
  });

  it('d5-rk-blattbrett-koordinaten-winzig: Vorschaubretter im Editor ohne (winzige) Koordinaten', async () => {
    const fixture = await render(sheet());
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-flashcard-board.wd-board').length).toBe(3);
    expect(el.querySelector('app-flashcard-board.wd-board text.fb-coord')).toBeNull();
    expect(el.querySelector('app-flashcard-board.wd-board svg')!.getAttribute('viewBox')).toBe('0 0 8 8');
  });

  it('ungeteilt: kein Kopieren, kein QR, keine Warnung', async () => {
    const fixture = await render(sheet());
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.wd-qr-toggle')).toBeNull();
    expect(el.querySelector('.wd-warn')).toBeNull();
    expect(el.querySelector('.wd-share-toggle')).not.toBeNull();
  });

  it('a1-rk-ws-hinzufuegen-gesperrt: leeres FEN-Feld nennt den Grund für den gesperrten Knopf darunter', async () => {
    const fixture = await render(sheet());
    const el = fixture.nativeElement as HTMLElement;
    const add = el.querySelector('.wd-add') as HTMLElement;
    expect(add.querySelector('button[disabled]')).withContext('Knopf gesperrt').not.toBeNull();
    expect(add.querySelector('.wd-add-hint')?.textContent).toContain('worksheets.detail.addFenHint');

    fixture.componentInstance.newFen = '8/8/8/8/8/8/8/8 w - - 0 1';
    fixture.detectChanges();
    expect(add.querySelector('.wd-add-hint')).withContext('mit FEN kein Hinweis').toBeNull();
  });
});

/** UI-Sweep z3 (z3-rk-ws-detail-vorschau): am Handy Brett 140 px, Knöpfe 2-spaltig daneben, Felder darunter. */
describe('WorksheetDetailComponent Handy-Karte', () => {
  const css = ((WorksheetDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('setzt unter 600 px Brett 140 px, Knöpfe neben das Brett und die Felder darunter', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 599.98px)'));
    expect(phone).toMatch(/\.wd-board[^{]*\{ ?width: 140px/);
    expect(phone).toMatch(/\.wd-item-actions[^{]*\{ ?order: 1;[^}]*display: grid; grid-template-columns: repeat\(2, auto\)/);
    expect(phone).toMatch(/\.wd-fields[^{]*\{ ?order: 2; flex-basis: 100%/);
  });
  // Falz-Runde 16.10.: Vorlauf 40,5 % → Dichte-Zeile enger, Lösungs-Hinweis kleiner
  it('unter 600 px Dichte-Zeile mit 0.25rem Abstand und Lösungs-Hinweis in 0.8rem', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 599.98px)'));
    expect(phone).toMatch(/\.wd-density[^{]*\{ ?margin: 0\.25rem 0/);
    expect(phone).toMatch(/\.wd-warn[^{]*\{ ?font-size: 0\.8rem/);
  });
});

/** UI-Sweep a1 (a1-rk-ws-detail-bretter-klein): Diagramme 168 px, Tablet 140 px (nie kleiner als am Handy), ab 2400 px 220 px. */
describe('WorksheetDetailComponent Diagrammgröße', () => {
  const css = ((WorksheetDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/%NS%/g, '').replace(/\s+/g, ' ');
  const block = (q: string) => { const i = css.indexOf(q); return i < 0 ? '' : css.slice(i, css.indexOf('@media', i + 6) >>> 0); };

  it('Grundgröße 168 px statt 132 px', () => {
    expect(css).toMatch(/\.wd-board[^{]*\{ ?width: 168px/);
    expect(css).not.toContain('width: 132px');
  });

  it('Tablet (≤ 768 px) 140 px statt 88 px', () => {
    expect(block('@media (max-width: 768px)')).toMatch(/\.wd-board[^{]*\{ ?width: 140px/);
    expect(css).not.toContain('width: 88px');
  });

  it('ab 2400 px breite Spalte und 220-px-Diagramme', () => {
    const wide = block('@media (min-width: 2400px)');
    expect(wide).toMatch(/\.wd-page[^{]*\{ ?max-width: min\(var\(--page-max-width-wide, 1880px\), 96vw\)/);
    expect(wide).toMatch(/\.wd-board[^{]*\{ ?width: 220px/);
  });
});

describe('WorksheetDetailComponent als Mitbearbeiter (1.144.0)', () => {
  async function render(loaded: Worksheet) {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [WorksheetDetailComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { get: () => of(loaded), shareUrl: (t: string) => `https://rookhub.test/w/${t}` } },
        { provide: ActivatedRoute, useValue: { paramMap: of({ get: (k: string) => (k === 'id' ? '4' : null) }),
          snapshot: { paramMap: { get: () => '4' } } } },
        { provide: SnackbarService, useValue: { warn: () => {}, info: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(true) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetDetailComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Mitbearbeiter sieht den Besitzer, aber weder Notiz noch Teilen-Schalter noch Mitbearbeiter-Knopf', async () => {
    const el = await render(sheet({ isOwner: false, ownerName: 'Trainer', shareToken: 'Ux7f2K' }));
    expect(el.querySelector('[data-testid="wd-owner"]')).not.toBeNull();
    expect(el.querySelector('.wd-description')).toBeNull();
    expect(el.querySelector('.wd-share-toggle')).toBeNull();
    expect(el.querySelector('[data-testid="wd-collab"]')).toBeNull();
    expect(el.querySelector('.wd-copy')).withContext('Link kopieren bleibt').not.toBeNull();
  });

  it('d16: Löschen bzw. Verlassen steht als letzter ⋮-Eintrag in der gemeinsamen Gefahrform', async () => {
    for (const [isOwner, icon] of [[true, 'delete'], [false, 'logout']] as const) {
      const el = await render(sheet({ isOwner }));
      (el.querySelector('.mat-mdc-menu-trigger') as HTMLButtonElement).click();
      await new Promise(r => setTimeout(r));
      const last = Array.from(document.querySelectorAll('.mat-mdc-menu-panel .mat-mdc-menu-item')).at(-1)!;
      expect(last.querySelector('mat-icon')!.textContent).toBe(icon);
      expect(last.classList).toContain('delete-item');
    }
  });

  it('der Besitzer sieht den Mitbearbeiter-Knopf samt Zahl, keine Besitzer-Zeile', async () => {
    const el = await render(sheet({ collaboratorCount: 2 }));
    expect(el.querySelector('[data-testid="wd-owner"]')).toBeNull();
    expect(el.querySelector('[data-testid="wd-collab"]')).not.toBeNull();
    expect(el.querySelector('.wd-share-toggle')).not.toBeNull();
  });
});
