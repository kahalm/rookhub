import { of, throwError } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuTrigger } from '@angular/material/menu';
import { RepertoireListComponent } from './repertoire-list.component';
import { RepertoireService } from '../../core/repertoire.service';
import { SnackbarService } from '../../core/snackbar.service';
import { RepertoireTrainingService } from './repertoire-training.service';
import { saveRepertoireOffline, hasRepertoireOffline, getRepertoireOffline } from './repertoire-offline.util';
import { GOLD_ICONS } from '../../shared/gold-icon/gold-icons';
import { TrainOrderDialogComponent } from './train-order-dialog.component';
import { REPERTOIRE_OFFLINE_PREFIX } from '../../core/offline.service';
import { Router } from '@angular/router';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { clickCenter, clickFreeSpot, expectWholeTileClickable } from '../../testing/tile-hit';

/**
 * Reiner Test des Such-Filters (filteredRepertoires) — Name + Beschreibung, case-insensitive.
 * Ohne TestBed: der Getter hängt nur an `repertoires` + `search`.
 */
describe('RepertoireListComponent search filter', () => {
  function make(): RepertoireListComponent {
    const comp = new RepertoireListComponent({} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    comp.repertoires = [
      { id: 1, name: 'Sicilian Najdorf', description: 'Sharp lines', kind: 0, fileCount: 2, isPublic: false },
      { id: 2, name: 'London System', description: 'Solid setup', kind: 1, fileCount: 1, isPublic: false },
      { id: 3, name: 'Caro-Kann', description: 'vs e4 (najdorf-free)', kind: 0, fileCount: 1, isPublic: false },
    ] as any;
    return comp;
  }

  it('returns all repertoires when the search is empty', () => {
    const comp = make();
    expect(comp.filteredRepertoires.length).toBe(3);
  });

  it('matches on the name, case-insensitive', () => {
    const comp = make();
    comp.search = 'LONDON';
    expect(comp.filteredRepertoires.map(r => r.id)).toEqual([2]);
  });

  it('also matches on the description', () => {
    const comp = make();
    comp.search = 'najdorf';
    expect(comp.filteredRepertoires.map(r => r.id).sort()).toEqual([1, 3]);
  });

  it('returns nothing for a non-matching query', () => {
    const comp = make();
    comp.search = 'zzz';
    expect(comp.filteredRepertoires.length).toBe(0);
  });
});

/**
 * „In Kurs umwandeln": der 400er hat zwei Ursachen, die der Nutzer unterscheiden können muss.
 * Leeres Repertoire (Server schickt code 'repertoire_empty') -> Hinweis auf den fehlenden Import;
 * PGN ohne Puzzle-Marker -> Hinweis auf die fehlenden Puzzle-Linien.
 * (Fund aus den Prod-Logs vom 2026-09-05, siehe docs/todo-archiv.md.)
 */
describe('RepertoireListComponent convertToCourse Fehlermeldungen', () => {
  function make(error: unknown) {
    const confirm = { ask: () => of(true) } as any;   // Rückfrage bestätigt (eigener Test unten)
    const shown: string[] = [];
    const repertoireService = { convertToCourse: () => throwError(() => error) } as any;
    const snackbar = { info: (msg: string) => shown.push(msg) } as any;
    const translate = { instant: (key: string) => key } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, snackbar, translate, confirm);
    comp.repertoires = [{ id: 7, name: 'Nimzo', kind: 1, fileCount: 0, isPublic: false }] as any;
    return { comp, shown };
  }

  it('leeres Repertoire (code repertoire_empty) nennt den fehlenden Import', () => {
    const { comp, shown } = make({ status: 400, error: { code: 'repertoire_empty' } });
    comp.convertToCourse({ id: 7 } as any);
    expect(shown).toEqual(['repertoire.list.convertToCourseEmpty']);
    expect(comp.converting).toBeNull();
  });

  it('PGN ohne Puzzle-Marker bleibt bei der bisherigen Meldung', () => {
    const { comp, shown } = make({ status: 400, error: { message: 'No playable lines found in the PGN.' } });
    comp.convertToCourse({ id: 7 } as any);
    expect(shown).toEqual(['repertoire.list.convertToCourseNoPuzzles']);
  });

  it('anderer Fehler fällt auf die allgemeine Meldung zurück', () => {
    const { comp, shown } = make({ status: 500, error: {} });
    comp.convertToCourse({ id: 7 } as any);
    expect(shown).toEqual(['repertoire.list.convertToCourseFailed']);
  });

  it('die Karte bleibt bei einem Fehler in der Liste', () => {
    const { comp } = make({ status: 400, error: { code: 'repertoire_empty' } });
    comp.convertToCourse({ id: 7 } as any);
    expect(comp.repertoires.map(r => r.id)).toEqual([7]);
  });
});

/**
 * Offline-Verhalten der Liste: Download-Toggle (PGN + SR-Zustände + Intervalle cachen) und
 * Fallback auf heruntergeladene Repertoires, wenn der Server nicht erreichbar ist.
 */
/**
 * „In Kurs umwandeln" VERSCHIEBT: der Server löscht das Repertoire danach samt Trainingsstand und
 * Freigaben aller Nutzer — deshalb dieselbe Rückfrage wie beim Löschen.
 */
describe('RepertoireListComponent convertToCourse Rückfrage', () => {
  function make(answer: boolean) {
    const ask = jasmine.createSpy('ask').and.returnValue(of(answer));
    const confirm = { ask } as any;
    const shown: string[] = [];
    const repertoireService = {
      convertToCourse: jasmine.createSpy('convertToCourse').and.returnValue(of({ bookId: 11, displayName: 'Nimzo' })),
    } as any;
    const snackbar = { info: (msg: string) => shown.push(msg) } as any;
    const translate = { instant: (key: string) => key } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, snackbar, translate, confirm);
    comp.repertoires = [{ id: 7, name: 'Nimzo', kind: 1, fileCount: 1, isPublic: false }] as any;
    return { comp, repertoireService, shown, ask };
  }

  it('ohne Bestätigung wird nichts umgewandelt und das Repertoire bleibt', () => {
    const { comp, repertoireService, ask } = make(false);
    comp.convertToCourse(comp.repertoires[0]);
    expect(ask).toHaveBeenCalledWith('repertoire.list.convertMoveConfirm', { name: 'Nimzo' }, { confirm: 'common.convert' });
    expect(repertoireService.convertToCourse).not.toHaveBeenCalled();
    expect(comp.repertoires.map(r => r.id)).toEqual([7]);
    expect(comp.converting).toBeNull();
  });

  it('nach Bestätigung umgewandelt und aus der Liste genommen', () => {
    const { comp, repertoireService, shown } = make(true);
    comp.convertToCourse(comp.repertoires[0]);
    expect(repertoireService.convertToCourse).toHaveBeenCalledWith(7);
    expect(comp.repertoires.length).toBe(0);
    expect(shown).toEqual(['repertoire.list.convertedToCourse']);
  });

  it('Repertoire mit eigenen Zügen (repertoireKept) bleibt in der Liste, eine Meldung sagt warum', () => {
    const { comp, repertoireService, shown } = make(true);
    repertoireService.convertToCourse.and.returnValue(of({ bookId: 11, displayName: 'Nimzo', repertoireKept: true }));
    comp.convertToCourse(comp.repertoires[0]);
    expect(comp.repertoires.map(r => r.id)).toEqual([7]);
    expect(comp.converting).toBeNull();
    expect(shown).toEqual(['repertoire.list.convertedToCourseKept']);
  });
});

describe('RepertoireListComponent offline', () => {
  /** Herunterladen endet, wenn die PGN in IndexedDB liegt. */
  const settled = async (c: { savingOffline: unknown }) => { while (c.savingOffline !== null) await new Promise(r => setTimeout(r)); };

  const rep = (id: number, name: string): any =>
    ({ id, name, description: null, kind: 0, fileCount: 1, isPublic: false, useForExtension: false, createdAt: '', updatedAt: '', chessableCourseId: null });

  function clearOffline(): void {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(REPERTOIRE_OFFLINE_PREFIX)) localStorage.removeItem(k);
    }
  }
  beforeEach(clearOffline);
  afterEach(clearOffline);

  it('toggleOffline downloads pgn + states + config into the offline cache', async () => {
    const repertoireService: any = { getPgnText: () => of('1. e4 *') };
    const training: any = {
      getLineStates: () => of([{ lineKey: 'k', level: 2, reps: 1, lapses: 0, dueAt: '2026-01-01T00:00:00Z', lastReviewedAt: null, inPool: true, paused: false }]),
      getConfig: () => of({ effective: [{ value: 4, unit: 'h' }], user: [], repertoire: null, source: 'default' }),
    };
    const comp = new RepertoireListComponent(repertoireService, training, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.toggleOffline(rep(7, 'Sizilianisch'));
    await settled(comp);
    expect(hasRepertoireOffline(7)).toBeTrue();
    expect(comp.isOffline(rep(7, 'Sizilianisch'))).toBeTrue();
    // zweiter Toggle entfernt die Kopie wieder
    comp.toggleOffline(rep(7, 'Sizilianisch'));
    expect(hasRepertoireOffline(7)).toBeFalse();
  });

  it('toggleOffline merkt Farbe des Repertoires und der Kapitel, sonst fragte der Trainer ohne Netz die falsche Seite ab', async () => {
    const training: any = { getLineStates: () => of([]),
      getConfig: () => of({ effective: [], user: [], repertoire: null, source: 'default', repertoireColor: 'b', chapterColors: { Najdorf: 'w' } }) };
    const comp = new RepertoireListComponent({ getPgnText: () => of('1. e4 *') } as any, training, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.toggleOffline(rep(7, 'Sizilianisch'));
    await settled(comp);
    expect(localStorage.getItem('rookhub_rep_color_7')).toBe('"b"');
    expect(JSON.parse(localStorage.getItem('rookhub_rep_train_chaptercolor_7')!)).toEqual({ Najdorf: 'w' });
    localStorage.removeItem('rookhub_rep_color_7');
    localStorage.removeItem('rookhub_rep_train_chaptercolor_7');
  });

  it('toggleOffline nimmt die gewählte Trainings-Reihenfolge mit in die Kopie — offline gilt dieselbe wie online', async () => {
    const repertoireService: any = { getPgnText: () => of('1. e4 *') };
    const training: any = {
      getLineStates: () => of([]),
      getConfig: () => of({ effective: [{ value: 4, unit: 'h' }], user: [], repertoire: null, source: 'default', lineOrder: 'mostTrained' }),
    };
    const comp = new RepertoireListComponent(repertoireService, training, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.toggleOffline(rep(7, 'Sizilianisch'));
    await settled(comp);
    expect(getRepertoireOffline(7)!.lineOrder).toBe('mostTrained');
    expect(getRepertoireOffline(7)!.config).toEqual([{ value: 4, unit: 'h' }]);
  });

  it('toggleOffline ohne abrufbare Einstellungen: Kopie trotzdem da, Reihenfolge „nichts gewählt“ (der Trainer nimmt die Vorgabe)', async () => {
    const repertoireService: any = { getPgnText: () => of('1. e4 *') };
    const training: any = { getLineStates: () => of([]), getConfig: () => throwError(() => new Error('500')) };
    const comp = new RepertoireListComponent(repertoireService, training, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.toggleOffline(rep(7, 'Sizilianisch'));
    await settled(comp);
    expect(hasRepertoireOffline(7)).toBeTrue();
    expect(getRepertoireOffline(7)!.lineOrder).toBeNull();
    expect(getRepertoireOffline(7)!.config).toBeNull();
  });

  it('falls back to downloaded repertoires when the list request fails (offline)', async () => {
    await saveRepertoireOffline({ meta: rep(3, 'Caro-Kann'), pgn: '1. e4 c6 *', states: [], config: null, savedAt: '2026-07-18T00:00:00Z' });
    const repertoireService: any = { list: () => throwError(() => new Error('offline')) };
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.loadRepertoires();
    expect(comp.offlineList).toBeTrue();
    expect(comp.repertoires.map(r => r.id)).toEqual([3]);
  });

  it('keeps the plain error hint when nothing is downloaded', () => {
    const info = jasmine.createSpy('info');
    const repertoireService: any = { list: () => throwError(() => new Error('offline')) };
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, { info } as any, { instant: (k: string) => k } as any, {} as any);
    comp.loadRepertoires();
    expect(comp.offlineList).toBeFalse();
    expect(comp.repertoires.length).toBe(0);
    expect(info).toHaveBeenCalled();
  });

  it('a successful load leaves offline mode again', async () => {
    await saveRepertoireOffline({ meta: rep(3, 'Caro-Kann'), pgn: '*', states: [], config: null, savedAt: '' });
    const svc: any = { list: jasmine.createSpy().and.returnValues(throwError(() => new Error('x')), of([rep(1, 'Live')])) };
    const comp = new RepertoireListComponent(svc, {} as any, {} as any, { info: () => {} } as any, { instant: (k: string) => k } as any, {} as any);
    comp.loadRepertoires();
    expect(comp.offlineList).toBeTrue();
    comp.loadRepertoires();
    expect(comp.offlineList).toBeFalse();
    expect(comp.repertoires.map(r => r.id)).toEqual([1]);
  });
});

/**
 * Karten-Aktionen sind gebündelt (UI-Dichte-Regel): sichtbar bleiben nur „Öffnen" +
 * Offline-Toggle; PGN-Download, Umwandeln, Teilen, Bearbeiten, Löschen liegen im ⋮-Menü —
 * beim geteilten Repertoire nur der Download (keine Besitzer-Aktionen).
 */
describe('RepertoireListComponent Karten-Aktionen (⋮-Menü)', () => {
  const rep = (id: number, extra: object = {}): any =>
    ({ id, name: `Rep ${id}`, description: null, kind: 0, fileCount: 1, isPublic: false,
       useForExtension: false, isShared: false, ...extra });

  async function render(repertoires: unknown[]) {
    await TestBed.configureTestingModule({
      imports: [RepertoireListComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireService, useValue: { list: () => of(repertoires), cachedList: () => null } },
        { provide: RepertoireTrainingService, useValue: {} },
        { provide: MatDialog, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireListComponent);
    fixture.detectChanges();
    return fixture;
  }

  function menuItemLabels(): string[] {
    return Array.from(document.querySelectorAll('.mat-mdc-menu-item'))
      .map(el => (el.textContent ?? '').trim());
  }

  afterEach(() => TestBed.resetTestingModule());

  it('eigene Karte: Aktionen im Menü statt als Button-Reihe', async () => {
    const fixture = await render([rep(1)]);
    const card = fixture.nativeElement as HTMLElement;

    // Sichtbar in der Aktionszeile: genau EIN Text-Button (Öffnen), der Rest ist gebündelt.
    expect(card.textContent).toContain('repertoire.list.open');
    expect(card.textContent).not.toContain('common.delete');
    expect(card.textContent).not.toContain('common.downloadPgn');

    const trigger = fixture.debugElement.query(By.directive(MatMenuTrigger));
    expect(trigger).withContext('⋮-Menü-Trigger auf der Karte').toBeTruthy();
    (trigger.nativeElement as HTMLElement).click();
    fixture.detectChanges();

    // Einstellungen vor Export vor Teilen, Löschen zuletzt (DESIGN 5.5)
    const order = ['repertoire.trainOrder.title', 'common.edit', 'repertoire.lock.toggle', 'repertoire.list.convertToCourse',
      'common.downloadLines', 'common.downloadTree', 'repertoire.share.action', 'common.delete'];
    const labels = menuItemLabels();
    expect(labels.length).toBe(order.length);
    order.forEach((key, i) => expect(labels[i]).toContain(key));
  });

  it('Handy: ohne Repertoire trägt „Neu“ seinen Kurztext, neben „Gesamtbaum“ nur das Symbol', async () => {
    const shortText = (el: HTMLElement) => inFrame(el, 390, root => getComputedStyle(root.querySelector('.new-short')!).display);
    expect(shortText((await render([])).nativeElement)).toBe('inline');
    TestBed.resetTestingModule();
    expect(shortText((await render([rep(1)])).nativeElement)).toBe('none');
  });

  // UI-Sweep 2026-10-11 (r2-rg-rep-cards): die API schickt die Art als NAMEN — „None" zeigt keine Marke mehr,
  // „Opening" die gemeinsame getönte (.overview-card-chip); eine Datei heißt „1 Datei" (eigener Einzahl-Schlüssel).
  it('Art-Marke nur bei echter Art (auch als Name aus der API), Einzahl bei einer Datei', async () => {
    const fixture = await render([rep(1, { kind: 'None' }), rep(2, { kind: 'Opening', fileCount: 3 })]);
    const cards = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('mat-card'));
    expect(cards.length).toBe(2);
    expect(cards[0].querySelector('.kind-chip')).toBeNull();
    expect(cards[0].textContent).toContain('repertoire.list.fileCountOne');
    const chip = cards[1].querySelector('.kind-chip');
    expect(chip?.classList).toContain('overview-card-chip');
    expect(chip?.textContent).toContain('repertoire.kind.opening');
    expect(cards[1].textContent).not.toContain('repertoire.list.fileCountOne');
  });

  // b1-rk-keine-beschreibung: ohne Beschreibung keine Füllzeile.
  it('Beschreibung nur mit Inhalt, keine Zeile „Keine Beschreibung“', async () => {
    const fixture = await render([rep(1), rep(2, { description: 'Meine Eröffnungen' })]);
    const cards = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('mat-card'));
    expect(cards[0].querySelector('mat-card-content')).toBeNull();
    expect(cards[1].querySelector('mat-card-content')?.textContent).toContain('Meine Eröffnungen');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('noDescription');
    // d14: leise Unterzeile, höchstens zwei Zeilen, voller Text im Tooltip
    const desc = cards[1].querySelector<HTMLElement>('p.rep-desc.overview-card-meta')!;
    expect(desc.title).toBe('Meine Eröffnungen');
    expect(getComputedStyle(desc).webkitLineClamp).toBe('2');
  });

  it('geteilte Karte: im Menü nur die eigene Trainings-Reihenfolge und die beiden PGN-Downloads — keine Besitzer-Aktionen', async () => {
    const fixture = await render([rep(2, { isShared: true, sharedByUsername: 'noel' })]);
    const trigger = fixture.debugElement.query(By.directive(MatMenuTrigger));
    (trigger.nativeElement as HTMLElement).click();
    fixture.detectChanges();

    const labels = menuItemLabels();
    expect(labels.length).toBe(3);
    // auch wer ein fremdes Repertoire trainiert, stellt SEINE Reihenfolge ein (je Nutzer und Repertoire)
    expect(labels[0]).toContain('repertoire.trainOrder.title');
    expect(labels[1]).toContain('common.downloadLines');
    expect(labels[2]).toContain('common.downloadTree');
  });

  it('„Reihenfolge im Training“ öffnet den geteilten Dialog für genau dieses Repertoire (mit Namen)', async () => {
    const fixture = await render([rep(7, { name: 'Weiß: Italienisch' })]);
    // Der Dialog-Dienst der Komponente selbst (MatDialogModule in ihren imports stellt einen eigenen bereit).
    const open = spyOn((fixture.componentInstance as unknown as { dialog: MatDialog }).dialog, 'open')
      .and.returnValue({ afterClosed: () => of(undefined) } as never);
    (fixture.debugElement.query(By.directive(MatMenuTrigger)).nativeElement as HTMLElement).click();
    fixture.detectChanges();

    (document.querySelector('.mat-mdc-menu-item.train-order-item') as HTMLElement).click();

    expect(open).toHaveBeenCalledTimes(1);
    const [component, cfg] = open.calls.mostRecent().args;
    expect(component).toBe(TrainOrderDialogComponent);
    // ohne `current`: die Liste kennt die gewählte Reihenfolge nicht — der Dialog holt sie selbst
    expect(cfg?.data).toEqual({ repertoireId: 7, repertoireName: 'Weiß: Italienisch' });
  });
});

/**
 * PGN-Download: derselbe Endpunkt beliefert Viewer und Trainer (die brauchen [%alt]). Beim Speichern werden
 * die internen Marker entfernt — ChessBase zeigte „[%alt c5 e5 …]" sonst als Kommentartext.
 */
describe('RepertoireListComponent PGN-Download', () => {
  it('entfernt [%alt] vor dem Speichern und benennt die Datei nach dem Repertoire', async () => {
    let saved: Blob | undefined;
    spyOn(URL, 'createObjectURL').and.callFake((b: Blob | MediaSource) => { saved = b as Blob; return 'blob:test'; });
    spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    const repertoireService = {
      getPgnText: () => of('[Event "R"]\n\n1. e4 e6 {[%cal Gd7d5][%alt c5 e5]Französisch} 2. d4 *\n'),
    } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any,
      { info: () => undefined } as any, { instant: (k: string) => k } as any, {} as any);

    comp.downloadPgn({ id: 3, name: 'Französisch Rep' } as any);

    expect((click.calls.mostRecent().object as HTMLAnchorElement).download).toBe('Franz_sisch_Rep.pgn');
    expect(await saved!.text()).toBe('[Event "R"]\n\n1. e4 e6 {[%cal Gd7d5]Französisch} 2. d4 *\n');
  });

  it('„Als Baum herunterladen“ holt format=tree und speichert …_tree.pgn', async () => {
    let saved: Blob | undefined;
    spyOn(URL, 'createObjectURL').and.callFake((b: Blob | MediaSource) => { saved = b as Blob; return 'blob:test'; });
    spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click');
    const asked: string[] = [];
    const repertoireService = {
      getPgnText: (_id: number, format: string, scope: string) => { asked.push(format + ':' + scope); return of('[Event "R"]\n\n1. e4 e5 (1... c5) *\n'); },
    } as any;
    // 1.175.0: vor dem Baum die Frage „ganzes Repertoire oder je Kapitel“ — hier „ganzes Repertoire“
    let answer: unknown = 'course';
    const dialog = { open: () => ({ afterClosed: () => of(answer) }) } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, dialog,
      { info: () => undefined } as any, { instant: (k: string) => k } as any, {} as any);

    comp.downloadPgn({ id: 3, name: 'Mein Rep' } as any, 'tree');

    expect(asked).toEqual(['tree:course']);
    expect((click.calls.mostRecent().object as HTMLAnchorElement).download).toBe('Mein_Rep_tree.pgn');
    expect(await saved!.text()).toContain('(1... c5)');

    answer = 'chapter';
    comp.downloadPgn({ id: 3, name: 'Mein Rep' } as any, 'tree');
    expect(asked).toEqual(['tree:course', 'tree:chapter']);
    expect((click.calls.mostRecent().object as HTMLAnchorElement).download).toBe('Mein_Rep_chapters_tree.pgn');

    answer = undefined;   // abgebrochen → nichts geladen
    comp.downloadPgn({ id: 3, name: 'Mein Rep' } as any, 'tree');
    expect(asked.length).toBe(2);
  });

  it('meldet einen fehlgeschlagenen Download', () => {
    const shown: string[] = [];
    const comp = new RepertoireListComponent({ getPgnText: () => throwError(() => new Error('x')) } as any,
      {} as any, {} as any, { info: (m: string) => shown.push(m) } as any, { instant: (k: string) => k } as any, {} as any);
    comp.downloadPgn({ id: 3, name: 'R' } as any);
    expect(shown).toEqual(['common.downloadFailed']);
  });
});

describe('RepertoireListComponent Leerzustand', () => {
  it('goldenes Symbol über dem Satz: Zugbaum ohne Repertoires, leere Lupe bei erfolgloser Suche', () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireService, useValue: { list: () => of([]), cachedList: () => null } },
        { provide: RepertoireTrainingService, useValue: {} }, { provide: MatDialog, useValue: {} }, { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    });
    const icon = (search: string) => {
      const f = TestBed.createComponent(RepertoireListComponent);
      f.componentInstance.search = search;
      f.detectChanges();
      const empty = (f.nativeElement as HTMLElement).querySelector('.empty-state')!;
      expect(empty.firstElementChild!.tagName).toBe('APP-GOLD-ICON');
      return empty.querySelector('path')!.getAttribute('d')!;
    };
    expect(icon('')).toBe(GOLD_ICONS.repertoire.d);
    expect(icon('zzz')).toBe(GOLD_ICONS['search-empty'].d);
  });
});

/** UI-Sweep 2026-10-11 (d2-rk-rep-list-lead): RepCheck-Tipp + Abschnittserklärung hinter EINEM ⓘ statt vor der Liste. */
describe('RepertoireListComponent Vorlauf', () => {
  const rep = (id: number, extra: object = {}): any =>
    ({ id, name: `Rep ${id}`, description: null, kind: 0, fileCount: 1, isPublic: false,
       useForExtension: false, isShared: false, ...extra });

  async function render(repertoires: unknown[]) {
    await TestBed.configureTestingModule({
      imports: [RepertoireListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireService, useValue: { list: () => of(repertoires), cachedList: () => null } },
        { provide: RepertoireTrainingService, useValue: {} },
        { provide: MatDialog, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireListComponent);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => TestBed.resetTestingModule());

  it('RepCheck-Tipp zugeklappt am Seitentitel; ⓘ klappt ihn mit Hilfe-Link auf', async () => {
    const fixture = await render([rep(1, { useForExtension: true })]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('repertoire.list.extHint');
    const toggle = el.querySelector('h1 .info-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    const panel = el.querySelector('.info-panel')!;
    expect(panel.textContent).toContain('repertoire.list.extHint');
    expect(panel.querySelector('a[href="/help#extension"]')).not.toBeNull();
  });

  const heads = (el: HTMLElement) => [...el.querySelectorAll('.overview-section-head')];

  it('Abschnitte nach Zweck, jeder erklärt sich im ⓘ; die Ablage ist zu', async () => {
    const fixture = await render([
      rep(1), rep(2, { useForReview: false, useForExtension: true }), rep(3, { useForReview: false, useForPreparation: true }),
      rep(4, { useForReview: false }), rep(5, { isShared: true, createdAt: new Date().toISOString() }),
    ]);
    const el = fixture.nativeElement as HTMLElement;
    const names = ['Recent', 'Review', 'Alternatives', 'SharedWithMe', 'Archive'].map(n => 'repertoire.list.section' + n);
    expect(heads(el).map(h => names.find(n => h.querySelector('h2')!.textContent!.includes(n)))).toEqual(names);
    expect(heads(el).map(h => h.querySelector('app-help-hint button')!.getAttribute('aria-label'))).toEqual(names.map(n => n + 'Hint'));
    const cards = (section: string) => [...el.querySelectorAll(`.${section}-section .rep-name`)].map(n => n.textContent);
    expect(cards('review')).toEqual(['Rep 1']);
    expect(cards('alternatives')).toEqual(['Rep 2', 'Rep 3']);
    const toggle = el.querySelector<HTMLButtonElement>('.archive-toggle')!;
    expect([toggle.getAttribute('aria-expanded'), cards('archive').length]).toEqual(['false', 0]);
    toggle.click();
    fixture.detectChanges();
    expect(cards('archive')).toEqual(['Rep 4']);
  });

  it('die Suche findet auch in der Ablage', async () => {
    const fixture = await render([rep(1), rep(2, { useForReview: false })]);
    fixture.componentInstance.search = 'rep 2';
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.archive-section .rep-name')?.textContent).toBe('Rep 2');
  });

  it('jede Karte führt ins Training, mit der Zahl fälliger Linien nur, wenn etwas fällig ist', async () => {
    const fixture = await render([rep(1, { dueCount: 3 }), rep(2, { dueCount: 0 }), rep(3, { dueCount: null, useForReview: false, useForExtension: true })]);
    const due = [...fixture.nativeElement.querySelectorAll('.rep-due')] as HTMLAnchorElement[];
    expect(due.map(a => a.getAttribute('href'))).toEqual([1, 2, 3].map(id => `/repertoires/${id}/train`));
    expect(due.map(a => a.textContent!.includes('repertoire.list.due'))).toEqual([true, false, false]);
  });

  it('Farbfilter: „beide“ gehört zu jeder Farbe; ohne Auswahl an Farben fehlt er', async () => {
    const fixture = await render([rep(1, { lineColor: 'w' }), rep(2, { lineColor: 'b' }), rep(3, { lineColor: 'both' }), rep(4)]);
    const comp = fixture.componentInstance, el = fixture.nativeElement as HTMLElement;
    const pick = (i: number) => { el.querySelectorAll<HTMLButtonElement>('.color-filter button')[i].click(); fixture.detectChanges(); return comp.filteredRepertoires.map(r => r.id); };
    expect(pick(1)).toEqual([1, 3]);
    expect(pick(2)).toEqual([2, 3]);
    expect(pick(0)).toEqual([1, 2, 3, 4]);
    comp.colorFilter = 'b';
    comp.repertoires = [rep(1, { lineColor: 'w' })];
    expect([comp.hasBothColors, comp.filteredRepertoires.length]).withContext('verschwundener Filter filtert nicht').toEqual([false, 1]);
  });
});

/** b1-rk-repertoire-karten-ultrawide-300: die Breitbild-Spalten ab 2400 px — seit d12 im gemeinsamen .overview-grid
 *  (src/_overview.scss), geprüft in overview-consistency.spec.ts (Reihenfolge Grund- vor Breitbild-Regel dort). */
describe('RepertoireListComponent Kartenraster ab 2400 px', () => {
  it('das Raster kommt aus .overview-grid, keine eigene Kopie in der Komponente', () => {
    const css = ((RepertoireListComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, '');
    expect(css).not.toContain('minmax(');
  });
});

/** b1-rk-repertoire-karten-ultrawide-300 (Nachprüfung): lange Kartentitel brechen ab 2400 px auf zwei Zeilen um. */
describe('RepertoireListComponent Kartentitel ab 2400 px', () => {
  it('zweizeilig (line-clamp 2) nur in der Breitbild-Stufe, darunter einzeilig mit „…“', () => {
    const css = ((RepertoireListComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, '');
    expect(css).toMatch(/\.rep-name(\[[^\]]*\])?\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;?\}/);
    expect(css).toMatch(/@media\(min-width:2400px\)\{\.rep-name(\[[^\]]*\])?\{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;?\}/);
  });
});

describe('Repertoire-Liste: Bereich „Letzte Woche"', () => {
  const now = Date.parse('2026-11-07T12:00:00Z');
  const day = 24 * 3600 * 1000;
  const rep = (id: number, created: number, trained: number | null) => ({
    id, name: `R${id}`, description: null, isPublic: false, kind: 0, fileCount: 1, useForExtension: true,
    createdAt: new Date(now - created * day).toISOString(), updatedAt: new Date(now).toISOString(), chessableCourseId: null,
    lastTrainedAt: trained == null ? null : new Date(now - trained * day).toISOString(),
  }) as any;

  it('zeigt trainierte oder neu angelegte der letzten 7 Tage, jüngste Aktivität zuerst', async () => {
    const { recentRepertoires } = await import('./repertoire-list.component');
    const list = [rep(1, 100, 3), rep(2, 2, null), rep(3, 100, null), rep(4, 100, 8), rep(5, 100, 0.5)];
    expect(recentRepertoires(list, now).map(r => r.id)).toEqual([5, 2, 1]);
  });

  it('höchstens RECENT_MAX', async () => {
    const { recentRepertoires, RECENT_MAX } = await import('./repertoire-list.component');
    const list = Array.from({ length: RECENT_MAX + 3 }, (_, i) => rep(i + 1, 100, i * 0.1));
    expect(recentRepertoires(list, now).length).toBe(RECENT_MAX);
  });
});

/**
 * Ganze Karte klickbar (DESIGN 5.2, Nutzerwunsch 19.11.): die Fläche gehört „Öffnen“ — ein echter Link, damit auch
 * Mittelklick/„in neuem Tab“ gehen —, Offline-Schalter, ⋮ und die Marken mit Tooltip bleiben eigene Ziele. Gemessen per
 * Treffertest am gerenderten Element (`testing/tile-hit`), nicht an Klassen.
 */
describe('RepertoireListComponent: ganze Karte klickbar', () => {
  const rep = (id: number, extra: object = {}): any =>
    ({ id, name: `Prep: Schett, Franz 2026 (${id})`, description: 'Trainingslinien gegen Schett, Franz – er hat Schwarz, ich spiele Weiß',
       kind: 'Opening', fileCount: 1, isPublic: false, useForExtension: true, needsReimport: true, isShared: false, ...extra });

  async function render(list: () => any) {
    const training = { getLineStates: jasmine.createSpy('getLineStates').and.returnValue(of([])), getConfig: () => of(null) };
    const service = { list, cachedList: () => null, getPgnText: jasmine.createSpy('getPgnText').and.returnValue(of('1. e4 *')) };
    await TestBed.configureTestingModule({
      imports: [RepertoireListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireService, useValue: service },
        { provide: RepertoireTrainingService, useValue: training },
        { provide: MatDialog, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireListComponent);
    fixture.detectChanges();
    const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const went = () => navigate.calls.allArgs().map(a => TestBed.inject(Router).serializeUrl(a[0] as any));
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.rep-card')!;
    return { fixture, card, went, service, training };
  }

  function clearOffline(): void {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(REPERTOIRE_OFFLINE_PREFIX)) localStorage.removeItem(k);
    }
  }
  beforeEach(clearOffline);
  afterEach(() => { clearOffline(); TestBed.resetTestingModule(); });

  it('Fläche, Titel und Beschreibung treffen „Öffnen“; Offline-Schalter, ⋮ und Marken treffen sich selbst', async () => {
    const { card } = await render(() => of([rep(1)]));
    const open = card.querySelector<HTMLElement>('a.rep-open')!;
    expect(open.getAttribute('href')).withContext('echter Link: Mittelklick und „in neuem Tab öffnen“').toBe('/repertoires/1');
    expect(card.querySelectorAll('.offline-toggle, .ext-badge, .stale-badge, [aria-haspopup="menu"]').length).toBe(4);
    expectWholeTileClickable(card, open);
  });

  it('Klick auf eine leere Stelle der Karte öffnet das Repertoire', async () => {
    const { card, went } = await render(() => of([rep(1)]));
    clickFreeSpot(card, card.querySelector('a.rep-open')!);
    clickCenter(card.querySelector('.rep-name')!);
    clickCenter(card.querySelector('mat-card-content p')!);
    expect(went()).toEqual(['/repertoires/1', '/repertoires/1', '/repertoires/1']);
  });

  it('⋮ öffnet nur das Menü, der Offline-Schalter speichert nur offline — kein Öffnen', async () => {
    const { fixture, card, went, training } = await render(() => of([rep(1)]));
    clickCenter(card.querySelector('[aria-haspopup="menu"]')!);
    fixture.detectChanges();
    expect(document.querySelectorAll('.mat-mdc-menu-item').length).withContext('Menü offen').toBe(8);
    // Auch der Menüpunkt „Reihenfolge im Training“ (0.996.0) ist ein Nebenelement: er liegt (im Overlay) über der Karte und
    // öffnet seinen Dialog, nicht das Repertoire.
    const openTrainOrder = spyOn(fixture.componentInstance, 'openTrainOrder');
    const item = document.querySelector<HTMLElement>('.mat-mdc-menu-item.train-order-item')!;
    const box = item.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) as HTMLElement | null;
    expect(!!hit && item.contains(hit)).withContext('Menüeintrag liegt über der Karte').toBeTrue();
    hit!.click();
    expect(openTrainOrder).toHaveBeenCalledTimes(1);
    expect(went()).toEqual([]);
    clickCenter(card.querySelector('.offline-toggle')!);
    expect(training.getLineStates).toHaveBeenCalledWith(1);
    while (fixture.componentInstance.savingOffline !== null) await new Promise(r => setTimeout(r));
    expect(hasRepertoireOffline(1)).toBeTrue();
    clickCenter(card.querySelector('.ext-badge')!);
    clickCenter(card.querySelector('.stale-badge')!);
    expect(went()).toEqual([]);
  });

  it('offline: die Fläche gehört „Öffnen“, „Trainieren“ bleibt eigenes Ziel', async () => {
    await saveRepertoireOffline({ meta: rep(3, { needsReimport: false }), pgn: '1. e4 c6 *', states: [], config: null, savedAt: '2026-11-19T00:00:00Z' });
    const { card, went } = await render(() => throwError(() => new Error('offline')));
    const open = card.querySelector<HTMLElement>('a.rep-open')!;
    expectWholeTileClickable(card, open);
    clickFreeSpot(card, open);
    clickCenter(card.querySelector('.rep-train')!);
    expect(went()).toEqual(['/repertoires/3', '/repertoires/3/train']);
  });
});

/** Zurück aus einem Repertoire (gemeldet 30.11.2026, /api/repertoires bis 4,5 s): die Übersicht zeigt den
 *  zuletzt geladenen Stand sofort, ohne Ladekreis, und ersetzt ihn still durch die frische Antwort. */
describe('RepertoireListComponent Stale-while-revalidate', () => {
  it('zeigt die zwischengespeicherte Liste sofort und lädt ohne Ladekreis nach', () => {
    const cached = [{ id: 1, name: 'Alt' }] as any[];
    const fresh = [{ id: 1, name: 'Alt' }, { id: 2, name: 'Neu' }] as any[];
    let emit!: (v: any[]) => void;
    const repertoireService = {
      cachedList: () => cached,
      list: () => ({ subscribe: (o: { next: (v: any[]) => void }) => { emit = o.next; } }),
    } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, {} as any, {} as any, {} as any);
    comp.ngOnInit();
    expect(comp.loading).toBeFalse();
    expect(comp.repertoires).toEqual(cached);
    emit(fresh);
    expect(comp.repertoires).toEqual(fresh);
    expect(comp.loading).toBeFalse();
  });

  it('ohne Zwischenstand (erstes Öffnen) mit Ladekreis', () => {
    const repertoireService = { cachedList: () => null, list: () => ({ subscribe: () => undefined }) } as any;
    const comp = new RepertoireListComponent(repertoireService, {} as any, {} as any, {} as any, {} as any, {} as any);
    comp.ngOnInit();
    expect(comp.loading).toBeTrue();
  });
});

/** C-012: „Eigene Änderungen sperren“ — ⋮-Menü, Schloss an der Karte, Verlust der Schreibziel-Rolle. */
describe('RepertoireListComponent Sperre eigener Änderungen', () => {
  const rep = (extra: object = {}): any =>
    ({ id: 1, name: 'Italienisch', description: null, kind: 0, fileCount: 1, isPublic: false, useForExtension: false,
       isShared: false, chessableCourseId: null, createdAt: '', updatedAt: '', ownEditsLocked: false, writeTarget: 'none', ...extra });

  async function render(first: unknown) {
    const info = jasmine.createSpy('info');
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [RepertoireListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireTrainingService, useValue: {} },
        { provide: SnackbarService, useValue: { info } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireListComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(r => r.method === 'GET' && r.url === '/api/repertoires').flush([first]);
    fixture.detectChanges();
    return { fixture, http, info, comp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  function openMenu(fixture: { debugElement: any; detectChanges(): void }): HTMLElement | null {
    (fixture.debugElement.query(By.directive(MatMenuTrigger)).nativeElement as HTMLElement).click();
    fixture.detectChanges();
    return document.querySelector<HTMLElement>('.mat-mdc-menu-item.lock-item');
  }

  function lockVia(r: Awaited<ReturnType<typeof render>>, after: unknown): void {
    openMenu(r.fixture)!.click();
    const put = r.http.expectOne(q => q.method === 'PUT' && q.url === '/api/repertoires/1');
    expect(put.request.body).toEqual({ ownEditsLocked: true, ownLinesAllowed: true });
    put.flush({});
    r.http.expectOne(q => q.method === 'GET' && q.url === '/api/repertoires').flush([after]);
    r.fixture.detectChanges();
  }

  // Die Liste merkt sich die Farbe je Repertoire am Gerät — sonst trainieren spätere Specs Repertoire 1 mit Schwarz.
  afterEach(() => { localStorage.clear(); TestBed.resetTestingModule(); });

  it('⋮-Menü sperrt per PUT, danach Schloss an der Karte', async () => {
    const r = await render(rep());
    expect(r.el.querySelector('.lock-badge')).toBeNull();
    lockVia(r, rep({ ownEditsLocked: true }));
    const badge = r.el.querySelector('.lock-badge')!;
    expect(badge.textContent!.trim()).toBe('lock');
    expect(badge.getAttribute('aria-label')).toBe('repertoire.lock.badge');
    expect(badge.getAttribute('aria-hidden')).toBe('false');
    expect(r.info).not.toHaveBeenCalled();
    r.http.match('/api/repertoires/reprocess/status'); // Banner, hier ohne Belang
    r.http.verify();
  });

  it('Menüpunkt zeigt den Zustand und entsperrt wieder', async () => {
    const r = await render(rep({ ownEditsLocked: true }));
    const item = openMenu(r.fixture)!;
    expect(item.getAttribute('role')).toBe('menuitemcheckbox');
    expect(item.getAttribute('aria-checked')).toBe('true');
    item.click();
    const put = r.http.expectOne(q => q.method === 'PUT');
    expect(put.request.body).toEqual({ ownEditsLocked: false });
    put.flush({});
    r.http.expectOne('/api/repertoires').flush([rep()]);
  });

  it('war es Schreibziel, sagt die Oberfläche den Verlust', async () => {
    const r = await render(rep({ writeTarget: 'w' }));
    lockVia(r, rep({ ownEditsLocked: true }));
    expect(r.info).toHaveBeenCalledTimes(1);
    expect(r.info.calls.mostRecent().args[0]).toBe('repertoire.lock.lostTarget');
  });

  it('Chessable-Repertoire: Hinweis auf weiter ankommende Aktualisierungen', async () => {
    const r = await render(rep({ chessableCourseId: '123' }));
    lockVia(r, rep({ chessableCourseId: '123', ownEditsLocked: true }));
    expect(r.info.calls.mostRecent().args[0]).toBe('repertoire.lock.chessableHint');
  });

  it('geteiltes Repertoire: weder Menüpunkt noch Schloss', async () => {
    const r = await render(rep({ isShared: true, ownEditsLocked: true }));
    expect(r.el.querySelector('.lock-badge')).toBeNull();
    expect(openMenu(r.fixture)).toBeNull();
  });

  it('Bearbeiten-Dialog: Sperre über den Dialog meldet den Verlust ebenso', async () => {
    const r = await render(rep({ writeTarget: 'both' }));
    // Die Komponente bringt über MatDialogModule ihren eigenen MatDialog mit.
    spyOn((r.comp as any).dialog, 'open').and.returnValue({ afterClosed: () => of({ ownEditsLocked: true }) });
    r.comp.openEditDialog(r.comp.repertoires[0]);
    r.http.expectOne(q => q.method === 'PUT').flush({});
    r.http.expectOne('/api/repertoires').flush([rep({ ownEditsLocked: true })]);
    expect(r.info.calls.mostRecent().args[0]).toBe('repertoire.lock.lostTarget');
  });

  // [Ziel vorher, Farbe vorher, Ziel nachher, Farbe nachher, Meldung]
  const COLOR_CASES: [string, string | null, string, string | null, string | null][] = [
    ['both', null, 'w', 'w', 'repertoire.dialog.colorLostTargetBlack'],
    ['both', null, 'b', 'b', 'repertoire.dialog.colorLostTargetWhite'],
    ['b', null, 'none', 'w', 'repertoire.dialog.colorLostTargetBlack'],
    ['w', 'w', 'none', 'b', 'repertoire.dialog.colorLostTargetWhite'],
    ['w', null, 'w', 'w', null],
    ['none', null, 'none', 'b', null],
    ['w', 'w', 'w', null, null],
  ];
  for (const [target, color, newTarget, newColor, message] of COLOR_CASES) {
    it(`Farbwechsel ${color} → ${newColor}, Schreibziel ${target} → ${newTarget}: ${message ?? 'keine Meldung'}`, async () => {
      const r = await render(rep({ writeTarget: target, color }));
      spyOn((r.comp as any).dialog, 'open').and.returnValue({ afterClosed: () => of({ color: newColor ?? 'auto', ownEditsLocked: false }) });
      r.comp.openEditDialog(r.comp.repertoires[0]);
      r.http.expectOne(q => q.method === 'PUT').flush({});
      r.http.expectOne('/api/repertoires').flush([rep({ writeTarget: newTarget, color: newColor })]);
      expect(r.info.calls.allArgs().map(a => a[0])).toEqual(message ? [message] : []);
    });
  }
});

/** Design-Check d14: Kopf am Handy in einer Zeile, Offline-Liste ohne Server-Aktionen. */
describe('RepertoireListComponent Design-Check d14', () => {
  let list: () => any;
  const rep = (over: Record<string, unknown> = {}) => ({ id: 1, name: 'Caro-Kann', kind: 1, fileCount: 1, isPublic: false, ...over });
  async function render() {
    await TestBed.configureTestingModule({
      imports: [RepertoireListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'de' }),
        { provide: RepertoireService, useValue: { list: () => list(), cachedList: () => null } },
        { provide: RepertoireTrainingService, useValue: {} },
        { provide: MatDialog, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    }).compileComponents();
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(RepertoireListComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  afterEach(() => { localStorage.clear(); TestBed.resetTestingModule(); });

  for (const ext of [false, true]) {
    it(`Handy 390 px, RepCheck ${ext ? 'an' : 'aus'}: Titel mit ⓘ und beide Knöpfe in einer Zeile`, async () => {
      list = () => of([rep({ useForExtension: ext })]);
      const { el } = await render();
      expect(el.querySelector('.title-row .info-toggle')).not.toBeNull();
      inFrame(el, 390, root => {
        const h1 = root.querySelector<HTMLElement>('.overview-head h1')!;
        h1.style.letterSpacing = '-0.65px';   // die Ersatzschrift im Test läuft 10 px breiter als Roboto
        const title = h1.getBoundingClientRect();
        const actions = root.querySelector('.header-actions')!.getBoundingClientRect();
        expect(actions.top).toBeLessThan(title.bottom);
        expect(actions.right).toBeLessThanOrEqual(390);
        const buttons = Array.from(root.querySelectorAll('.header-actions .mat-mdc-button-base'))
          .filter(b => b.getClientRects().length);   // „Partien prüfen“ steht am Handy nur im ☰
        expect(buttons.length).toBe(2);
        for (const b of buttons) expect(b.getBoundingClientRect().width).toBeGreaterThanOrEqual(48);
      });
      const create = el.querySelector('.new-btn')!;
      expect(create.getAttribute('title')).toBe(create.getAttribute('aria-label'));
    });
  }

  it('Offline-Liste: kein „Neues Repertoire“, kein Aktualisieren-Banner', async () => {
    localStorage.clear();
    await saveRepertoireOffline({ meta: rep() as any, pgn: '1. e4 *', states: [], config: null, savedAt: '' });
    list = () => throwError(() => ({ status: 504 }));
    const { el } = await render();
    expect(el.querySelector('.offline-banner')).not.toBeNull();
    expect(el.querySelectorAll('.header-actions .mat-mdc-button-base').length).toBe(0);
    expect(el.querySelector('app-reprocess-banner')).toBeNull();
  });
});
