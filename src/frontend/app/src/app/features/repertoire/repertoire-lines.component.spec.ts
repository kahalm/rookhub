import { ucisTo } from '../../shared/reading/reading.util';
import { splitLineComment } from './reading-comment.util';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { RepertoireTrainingService } from './repertoire-training.service';
import { RepertoireLinesComponent } from './repertoire-lines.component';
import { RepertoireLine, RepertoireViewerService, linePlayers } from './repertoire-viewer.service';
import { setChapterColorSink } from '../../shared/repertoire/repertoire-color.util';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function line(chapter: string, gameIndex: number, lastMoveSide: 'w' | 'b' | null = 'w'): RepertoireLine {
  return {
    gameIndex, summary: '1. e4', opening: '', white: 'W', black: chapter,
    result: '*', moveCount: 1, chapter, lineKey: 'k' + gameIndex,
    startFen: START, lastMoveSide,
  };
}

function makeComponent(): RepertoireLinesComponent {
  const training: any = {
    getLineStates: () => of([]),
    getFlashcardMarks: () => of({ lineKeys: [] }),
    setFlashcardMark: () => of({ marked: true }),
    promote: () => of({ affected: 1 }),
    makeDue: () => of({ affected: 1 }),
    setPaused: () => of({ affected: 1 }),
  };
  return new RepertoireLinesComponent(training);
}

describe('RepertoireLinesComponent chapterGroups reactivity', () => {
  it('recomputes chapterGroups when lines are set AFTER init (async load)', () => {
    const c = makeComponent();
    // Erstzugriff mit leeren Linien (wie beim Öffnen, bevor loadPgn fertig ist).
    expect(c.chapterGroups().length).toBe(0);

    // Linien laden asynchron nach — das computed MUSS jetzt reagieren (Regression:
    // vorher blieb es leer, bis die Komponente neu aufgebaut wurde).
    c.lines = [line('Chapter A', 0), line('Chapter A', 1), line('Chapter B', 2)];

    const groups = c.chapterGroups();
    expect(groups.length).toBe(2);
    expect(groups[0].chapter).toBe('Chapter A');
    expect(groups[0].lines.length).toBe(2);
    expect(groups[1].chapter).toBe('Chapter B');
  });

  it('toggleChapter collapses/expands a group', () => {
    const c = makeComponent();
    c.lines = [line('Chapter A', 0)];
    expect(c.chapterGroups()[0].expanded).toBeTrue();
    c.toggleChapter('Chapter A');
    expect(c.chapterGroups()[0].expanded).toBeFalse();
    c.toggleChapter('Chapter A');
    expect(c.chapterGroups()[0].expanded).toBeTrue();
  });

  it('promote calls the service with the given line keys and reloads', () => {
    const training: any = {
      getLineStates: jasmine.createSpy('get').and.returnValue(of([])),
      getFlashcardMarks: () => of({ lineKeys: [] }),
      promote: jasmine.createSpy('promote').and.returnValue(of({ affected: 2 })),
    };
    const c = new RepertoireLinesComponent(training);
    c.repertoireId = 7;
    c.promote(['a', 'b']);
    expect(training.promote).toHaveBeenCalledWith(7, ['a', 'b']);
    expect(training.getLineStates).toHaveBeenCalled();   // Reload nach der Aktion
  });

  it('status reflects the loaded line state', () => {
    const past = new Date(Date.now() - 3600_000).toISOString();
    const training: any = {
      getLineStates: () => of([
        { lineKey: 'k0', level: 3, reps: 3, lapses: 0, dueAt: past, lastReviewedAt: past, inPool: true, paused: false },
        { lineKey: 'k1', level: 1, reps: 1, lapses: 0, dueAt: past, lastReviewedAt: past, inPool: true, paused: true },
      ]),
      getFlashcardMarks: () => of({ lineKeys: [] }),
    };
    const c = new RepertoireLinesComponent(training);
    c.repertoireId = 7;
    c.ngOnInit();
    expect(c.status(line('A', 0))).toBe('due');       // k0, in pool, due
    expect(c.status(line('A', 1))).toBe('paused');    // k1, paused
    expect(c.status(line('A', 2))).toBe('new');       // k2, kein Zustand
    expect(c.badge(line('A', 0))).toBe('S3');
  });

  it('lineTitle lässt den Kapitelnamen weg, den Chessable als Schwarz-Kopf wiederholt', () => {
    const c = makeComponent();
    expect(c.lineTitle({ ...line('1) Weiß spielt ohne 2.d4', 0), white: '1A | 2.Sf3' })).toBe('1A | 2.Sf3');
    expect(c.lineTitle({ ...line('', 0), white: 'Carlsen', black: 'Nepo' })).toBe('Carlsen vs Nepo');
    expect(c.lineTitle({ ...line('Kap', 0), white: '', black: 'Kap' })).toBe('Kap');
  });

  // UI-Sweep 2026-10-11 (r2-rg-rep-question): „?"-Kopfzeilen werden nicht als Name angezeigt.
  it('„?" als Kapitel/Spieler zählt als fehlend', () => {
    const c = makeComponent();
    expect(c.lineTitle({ ...line('?', 0), white: '?', black: '?' })).withContext('→ „Linie n" in der Vorlage').toBe('');
    expect(c.lineTitle({ ...line('?', 0), white: 'Italienisch', black: '?' })).toBe('Italienisch');
    expect(c.chapterLabel('?')).toBe('');
    expect(c.chapterLabel('Kap')).toBe('Kap');
    expect(linePlayers({ ...line('?', 0), white: '?', black: '?' })).toBe('');
  });

  it('lädt persistente Flashcard-Marks und toggelt optimistisch über den Service', () => {
    const training: any = {
      getLineStates: () => of([]),
      getFlashcardMarks: () => of({ lineKeys: ['k1'] }),
      setFlashcardMark: jasmine.createSpy('setMark').and.returnValue(of({ marked: true })),
    };
    const c = new RepertoireLinesComponent(training);
    c.repertoireId = 7;
    c.ngOnInit();
    expect([...c.marked]).toEqual(['k1']);

    c.toggleMark(line('A', 0), new Event('click'));   // k0 → markieren
    expect(c.marked.has('k0')).toBeTrue();
    expect(training.setFlashcardMark).toHaveBeenCalledWith(7, 'k0', true);

    c.toggleMark(line('A', 1), new Event('click'));   // k1 → entmarkieren
    expect(c.marked.has('k1')).toBeFalse();
    expect(training.setFlashcardMark).toHaveBeenCalledWith(7, 'k1', false);
  });

  it('rollt die Markierung bei Server-Fehler zurück', () => {
    const training: any = {
      getLineStates: () => of([]),
      getFlashcardMarks: () => of({ lineKeys: [] }),
      setFlashcardMark: () => throwError(() => new Error('down')),
    };
    const c = new RepertoireLinesComponent(training);
    c.repertoireId = 7;
    c.ngOnInit();
    c.toggleMark(line('A', 0), new Event('click'));
    expect(c.marked.has('k0')).toBeFalse();
  });
});

describe('RepertoireLinesComponent trained color per chapter', () => {
  afterEach(() => ['rookhub_rep_train_chaptercolor_7', 'rookhub_rep_color_7'].forEach(k => localStorage.removeItem(k)));

  it('Farbe des Repertoires gilt für jedes Kapitel ohne eigene Wahl, „Automatisch“ führt dorthin zurück', () => {
    localStorage.setItem('rookhub_rep_color_7', '"b"');
    const c = makeComponent();
    c.repertoireId = 7;
    c.ngOnInit();
    c.lines = [line('W', 0, 'w')];
    const group = c.chapterGroups()[0];
    expect([c.chapterChoice(group), c.chapterColor(group)]).toEqual(['auto', 'b']);
    expect(c.colorTooltip(group)).toBe('repertoire.lines.color.tooltipRepertoire');
    c.setChapterColor(group, 'w');
    expect([c.chapterChoice(group), c.chapterColor(group)]).toEqual(['w', 'w']);
    expect(c.colorTooltip(group)).toBe('repertoire.lines.color.tooltipOwn');
    c.setChapterColor(group, 'auto');
    expect([c.chapterChoice(group), c.chapterColor(group)]).toEqual(['auto', 'b']);
  });

  it('ändert die Seite den Gerätestand vor der Antwort der Konfiguration, zeigt die Marke den neuen Stand', () => {
    const KEY = 'rookhub_rep_train_chaptercolor_7';
    localStorage.setItem(KEY, JSON.stringify({ X: 'w' }));
    localStorage.setItem('rookhub_rep_color_7', '"b"');
    const config = new Subject<any>();
    const c = makeComponent();
    (c as any).training.getConfig = () => config;
    const emitted = spyOn(c.chapterColorChanged, 'emit');
    c.repertoireId = 7;
    c.ngOnInit();
    c.lines = [line('X', 0)];
    localStorage.setItem(KEY, JSON.stringify({ X: 'auto' }));   // ?trainColor=b auf der Detailseite
    config.next({ repertoireColor: 'b', chapterColors: { X: 'auto' } });
    const group = c.chapterGroups()[0];
    expect([c.chapterColor(group), c.colorTooltip(group)]).toEqual(['b', 'repertoire.lines.color.tooltipRepertoire']);
    expect(emitted).not.toHaveBeenCalled();
  });

  it('auto-detects color from the chapter majority of last-move sides', () => {
    const c = makeComponent();
    c.repertoireId = 7;
    c.ngOnInit();
    // Kapitel „W": beide Linien enden auf Weiß → Weiß. Kapitel „B": beide auf Schwarz → Schwarz.
    c.lines = [line('W', 0, 'w'), line('W', 1, 'w'), line('B', 2, 'b'), line('B', 3, 'b')];
    const groups = c.chapterGroups();
    expect(c.colorTooltip(groups[0])).toBe('repertoire.lines.color.tooltip');
    expect(c.chapterColor(groups.find(g => g.chapter === 'W')!)).toBe('w');
    expect(c.chapterColor(groups.find(g => g.chapter === 'B')!)).toBe('b');
  });

  it('[ChessableColor] schlägt den letzten Halbzug, eigene Festlegung schlägt beides (wie im Trainer)', () => {
    const viewer = new RepertoireViewerService();
    // endet mit Schwarz → ohne Kopf Schwarz
    viewer.loadPgn('[Event "x"]\n[White "?"]\n[Black "Kopf"]\n[ChessableColor "white"]\n\n1. e4 e5 *\n\n'
      + '[Event "x"]\n[White "?"]\n[Black "Ohne"]\n\n1. e4 e5 *\n');
    const c = makeComponent();
    c.repertoireId = 7;
    c.ngOnInit();
    c.lines = viewer.lines;
    const group = (chapter: string) => c.chapterGroups().find(g => g.chapter === chapter)!;
    expect(c.chapterColor(group('Kopf'))).toBe('w');
    expect(c.chapterColor(group('Ohne'))).toBe('b');
    c.setChapterColor(group('Kopf'), 'b');
    expect(c.chapterColor(group('Kopf'))).toBe('b');
  });

  it('die Wahl im Menü geht als Nutzeraktion ins Konto (Fehlschlag wird gemeldet)', () => {
    const sink = jasmine.createSpy('sink');
    setChapterColorSink(sink);
    const c = makeComponent();
    c.repertoireId = 7;
    c.lines = [line('Caro', 0)];
    c.setChapterColor(c.chapterGroups()[0], 'b');
    setChapterColorSink(null);
    expect(sink).toHaveBeenCalledOnceWith(7, { Caro: 'b' }, true);
  });

  it('setChapterColor persists an override that wins over auto-detection', () => {
    const c = makeComponent();
    c.repertoireId = 7;
    c.ngOnInit();
    c.lines = [line('Caro', 0, 'w'), line('Caro', 1, 'b')];   // Gleichstand → Auto-Fallback
    const group = c.chapterGroups()[0];
    c.setChapterColor(group, 'w');
    expect(c.chapterColor(group)).toBe('w');
    expect(JSON.parse(localStorage.getItem('rookhub_rep_train_chaptercolor_7')!)['Caro']).toBe('w');
  });
});

const REAL_LINE = '[Event "Lifetime Repertoires: Martinovićs Französisch"]\n[Round "004.002"]\n'
  + '[White "1A | 2.Sf3 | Weiß spielt 6.Lxa3"]\n[Black "1) Weiß spielt ohne 2.d4"]\n'
  + '[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]\n[Result "*"]\n\n'
  + '{Liebe Schachfreunde. Es gibt nichts weniger kritisches als wenn unser Gegner nicht ausnutzt, dass er \n2.d4\n'
  + 'spielen kann.} 1. e4 {[%tqu "En","find the move","","","e7e6","",10]} e6 {[%cal Gd7d5][%alt c5 e5]Bereits '
  + 'nach diesem Zug.} 2. Nf3 {Dieser Zug hat fast keine eigenständige Bedeutung.} d5 3. e5 (3.Nc3 Nf6 4.e5 Nfd7 5.d4 '
  + '{werden wir später sehen.}) (3.exd5 exd5 4.d4 {geht über in die Abtauschvariante.}) (3.d3 {ist hier in der '
  + 'Zugfolge }) {2.d3 d5 3.Nf3 analysiert.} c5 4. b4 {[%cal Bb4c5][%csl Rc5]} ({Dieses Gambit nach 2.Sf3.} 4.c3 '
  + '{ist besser:} 4...Nc6 5.d4 {würde überleiten.}) cxb4 {[%alt b6]Es gibt auch gute Alternativen.} 5. a3 *\n';

describe('Repertoire-Linie in der Leseansicht', () => {
  it('echte Chessable-Linie: Einleitung mit antippbarem Zug, Varianten als eigene Linien, Kommentare vollständig', () => {
    const viewer = new RepertoireViewerService();
    viewer.loadPgn(REAL_LINE);
    viewer.selectLine(0);
    const lines = viewer.reading.lines();
    expect(lines.slice(1).map(l => [l.at, l.moves.map(m => m.san).join(' ')])).toEqual([
      [4, 'Nc3 Nf6 e5 Nfd7 d4'], [4, 'exd5 exd5 d4'], [4, 'd3'], [6, 'c3 Nc6 d4']]);
    expect(lines[0].moves[4].comment).toBe('2.d3 d5 3.Nf3 analysiert.');
    // „2.d4" aus der Einleitung zeigt die Stellung nach 1.e4 e6 2.d4 (wie auf Chessable)
    const chips = splitLineComment(lines[0].intro, lines[0].startFen, ucisTo(lines, 0), 0).filter(p => p.move);
    expect(chips.map(p => p.move)).toEqual(['2.d4']);
    expect(chips[0].fen!.split(' ').slice(0, 2).join(' ')).toBe('rnbqkbnr/pppp1ppp/4p3/8/3PP3/8/PPP2PPP/RNBQKBNR b');
  });
});

/** UI-Sweep z1 (z1-rk-rep-abfragen-doppelt): „Abfragen“ ist der Hauptknopf der Linienleiste. */
describe('RepertoireLinesComponent Abfragen-Knopf', () => {
  it('zeigt „Abfragen“ als gefüllten Hauptknopf neben „Lernen“', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { RepertoireTrainingService } = await import('./repertoire-training.service');
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireTrainingService, useValue: { getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }) } }],
    });
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    fixture.componentInstance.repertoireId = 3;
    fixture.componentInstance.lines = [line('A', 0)];
    fixture.detectChanges();
    const quiz = fixture.nativeElement.querySelectorAll('.course-bar a[href="/repertoires/3/train"]');
    expect(quiz.length).toBe(1);
    expect(quiz[0].hasAttribute('mat-flat-button')).toBeTrue();
    expect(quiz[0].textContent).toContain('repertoire.lines.sr.reviewShort');
  });
});

/** 0.996.0: „Reihenfolge im Training“ im ⋮ der Linienleiste (Detailseite) — der geteilte Dialog. */
describe('RepertoireLinesComponent ⋮ „Reihenfolge im Training“', () => {
  it('der Menüpunkt steht im ⋮ der Linienleiste und öffnet den Dialog für dieses Repertoire', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { MatDialog } = await import('@angular/material/dialog');
    const { RepertoireTrainingService } = await import('./repertoire-training.service');
    const { TrainOrderDialogComponent } = await import('./train-order-dialog.component');
    const open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialog, useValue: { open } },
        { provide: RepertoireTrainingService, useValue: { getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }) } }],
    });
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    fixture.componentInstance.repertoireId = 3;
    fixture.componentInstance.lines = [line('A', 0)];
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.course-bar button[mat-icon-button]') as HTMLElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-menu-item'));
    const item = items.find(i => i.classList.contains('train-order-item'))!;
    expect(item).withContext('Menüpunkt im ⋮').toBeTruthy();
    expect(item.textContent).toContain('repertoire.trainOrder.title');
    // Einstellung nach den Pool-Aktionen, vor „Teil-Repertoire“ (Export/Ableitung)
    expect(items.indexOf(item)).toBe(items.length - 2);

    item.click();

    expect(open).toHaveBeenCalledTimes(1);
    const [component, cfg] = open.calls.mostRecent().args;
    expect(component).toBe(TrainOrderDialogComponent);
    expect(cfg.data).toEqual({ repertoireId: 3 });        // der Dialog holt den Stand selbst
    document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = '');
  });

  it('mit `new` gebaut (ohne Injektor) öffnet nichts und wirft nicht', () => {
    const c = makeComponent();
    c.repertoireId = 3;
    expect(() => c.openTrainOrder()).not.toThrow();
  });
});

/** b1-rk-repertoire-linien-handy-lang: großes Repertoire startet gegliedert statt ≈ 14 Bildschirme lang. */
describe('RepertoireLinesComponent viele Linien', () => {
  const many = (perChapter: number[]): RepertoireLine[] => {
    const out: RepertoireLine[] = [];
    perChapter.forEach((n, ci) => { for (let i = 0; i < n; i++) out.push(line('K' + ci, out.length)); });
    return out;
  };

  it('über 20 Linien in mehreren Kapiteln: nur das erste Kapitel offen', () => {
    const c = makeComponent();
    c.lines = many([2, 40, 9]);
    expect(c.chapterGroups().map(g => g.expanded)).toEqual([true, false, false]);
    c.toggleChapter('K1');
    expect(c.chapterGroups()[1].expanded).toBeTrue();
    // Neuer Linienstand (z. B. Filter zurückgesetzt) setzt den Zustand des Nutzers nicht zurück.
    c.lines = many([2, 40, 9]);
    expect(c.chapterGroups().map(g => g.expanded)).toEqual([true, true, false]);
  });

  it('wenige Linien oder ein einziges Kapitel: alles offen', () => {
    const a = makeComponent();
    a.lines = many([5, 10, 5]);
    expect(a.chapterGroups().every(g => g.expanded)).toBeTrue();
    const b = makeComponent();
    b.lines = many([60]);
    expect(b.chapterGroups()[0].expanded).toBeTrue();
  });

  it('je Kapitel höchstens 15 Linien, „Weitere …“ zeigt den Rest; bei aktivem Filter alles offen', () => {
    const c = makeComponent();
    c.lines = many([40, 3]);
    const g = c.chapterGroups()[0];
    expect(c.shownLines(g).length).toBe(15);
    expect(c.hiddenCount(g)).toBe(25);
    c.showAll('K0');
    expect(c.shownLines(c.chapterGroups()[0]).length).toBe(40);

    const f = makeComponent();
    f.lines = many([40, 3]);
    f.filtered = true;
    expect(f.chapterGroups().every(gr => gr.expanded)).toBeTrue();
    expect(f.hiddenCount(f.chapterGroups()[0])).toBe(0);
  });

  it('rendert „Weitere N Linien anzeigen“ (Einzahl bei einer) und das Kästchen in 44-px-Trefferfläche', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { RepertoireTrainingService } = await import('./repertoire-training.service');
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireTrainingService, useValue: { getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }) } }],
    });
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    fixture.componentInstance.repertoireId = 3;
    fixture.componentInstance.lines = many([16, 1]);   // 17 Linien → nicht zugeklappt
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const more = el.querySelectorAll('.show-more');
    expect(more.length).toBe(1);
    expect(more[0].textContent).toContain('repertoire.lines.showMoreOne');
    expect(el.querySelectorAll('.line-item').length).toBe(16);

    const hit = el.querySelector('.line-pick-hit') as HTMLElement;
    expect(hit.querySelector('input.line-pick')).not.toBeNull();
    const r = hit.getBoundingClientRect();
    expect(r.width).toBeGreaterThanOrEqual(44);
    expect(r.height).toBeGreaterThanOrEqual(44);

    (more[0] as HTMLElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.line-item').length).toBe(17);
    expect(el.querySelector('.show-more')).toBeNull();
  });
});

// d4-rk-line-add-plus-unlabeled: „in den Übungspool“ ist ein beschrifteter Knopf (Symbol + „Üben“), nicht ein „+“ im
// Stil der Status-Abzeichen, und hat eine 44-px-Trefferfläche.
describe('RepertoireLinesComponent „Üben“-Knopf an neuen Linien (d4)', () => {
  it('Symbol + Wort, kein Abzeichen, 44 × 44 px, nimmt die Linie in den Pool', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { RepertoireTrainingService } = await import('./repertoire-training.service');
    const promote = jasmine.createSpy('promote').and.returnValue(of({ affected: 1 }));
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireTrainingService, useValue: {
          getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }), promote,
        } }],
    });
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    fixture.componentInstance.repertoireId = 3;
    fixture.componentInstance.lines = [line('A', 0)];
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      const add = el.querySelector('button.sr-add') as HTMLButtonElement;
      expect(add).not.toBeNull();
      expect(add.querySelector('.sr-badge')).toBeNull();
      expect(add.querySelector('mat-icon')!.textContent!.trim()).toBe('playlist_add');
      expect(add.querySelector('.sr-add-text')!.textContent!.trim()).toBe('repertoire.lines.sr.addShort');
      expect(add.getAttribute('aria-label')).toBe('repertoire.lines.sr.addToPool');
      const r = add.getBoundingClientRect();
      expect(r.width).toBeGreaterThanOrEqual(44);
      expect(r.height).toBeGreaterThanOrEqual(44);
      add.click();
      expect(promote).toHaveBeenCalled();
    } finally {
      el.remove();
    }
  });
});

// K8: Fortschritt eines Kapitels zurücksetzen — nur dessen Linien, nur nach Rückfrage, Fehlschlag wird gemeldet.
describe('RepertoireLinesComponent „Fortschritt zurücksetzen" im Kapitelmenü', () => {
  async function make(answer: boolean, fail = false) {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter } = await import('@angular/router');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { RepertoireTrainingService } = await import('./repertoire-training.service');
    const { ConfirmService } = await import('../../shared/confirm-dialog/confirm-dialog.component');
    const { SnackbarService } = await import('../../core/snackbar.service');
    const training = {
      getLineStates: jasmine.createSpy('getLineStates').and.returnValue(of([])),
      getFlashcardMarks: () => of({ lineKeys: [] }),
      resetLines: jasmine.createSpy('resetLines').and.returnValue(fail ? throwError(() => new Error('500')) : of({ deleted: 2 })),
    };
    const ask = jasmine.createSpy('ask').and.returnValue(of(answer));
    const warn = jasmine.createSpy('warn');
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireTrainingService, useValue: training },
        { provide: ConfirmService, useValue: { ask } }, { provide: SnackbarService, useValue: { warn } }],
    });
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    const c = fixture.componentInstance;
    c.repertoireId = 3;
    c.lines = [line('A', 0), line('A', 1), { ...line('A', 2), isInfo: true }, line('B', 3)];
    fixture.detectChanges();
    training.getLineStates.calls.reset();
    return { fixture, c, training, ask, warn };
  }

  it('fragt nach und schickt nur die übbaren Linien dieses Kapitels', async () => {
    const { fixture, training, ask } = await make(true);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.chapter-head button[mat-icon-button]')!.click();
    fixture.detectChanges();
    document.querySelector<HTMLElement>('.chapter-reset')!.click();
    expect(ask).toHaveBeenCalledOnceWith('repertoire.lines.sr.resetChapterConfirm', { chapter: 'A', count: 2 }, { confirm: 'common.reset' });
    expect(training.resetLines).toHaveBeenCalledOnceWith(3, ['k0', 'k1']);
    expect(training.getLineStates).withContext('Zustände neu geladen').toHaveBeenCalled();
  });

  it('ohne Bestätigung und ohne übbare Linien passiert nichts', async () => {
    const { c, training, ask } = await make(false);
    c.resetChapter(c.chapterGroups()[1]);
    expect(ask).toHaveBeenCalledOnceWith('repertoire.lines.sr.resetChapterConfirmOne', { chapter: 'B', count: 1 }, { confirm: 'common.reset' });
    c.resetChapter({ chapter: 'leer', lines: [{ ...line('leer', 9), isInfo: true }], expanded: true });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(training.resetLines).not.toHaveBeenCalled();
  });

  it('meldet einen Fehlschlag und gibt das Menü wieder frei', async () => {
    const { c, warn } = await make(true, true);
    c.resetChapter(c.chapterGroups()[0]);
    expect(warn).toHaveBeenCalledWith('repertoireTrainer.resetFailed');
    expect(c.busy).toBeFalse();
  });
});

/** Design-Check d14: Linienleiste am Handy ohne überlaufende Symbole, ⋮ der Linie: Üben vor Teilen/Export (DESIGN 5.5). */
describe('RepertoireLinesComponent Design-Check d14', () => {
  async function render() {
    TestBed.configureTestingModule({
      imports: [RepertoireLinesComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        { provide: RepertoireTrainingService, useValue: { getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }) } }],
    });
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(RepertoireLinesComponent);
    fixture.componentInstance.repertoireId = 3;
    fixture.componentInstance.lines = [line('A', 0)];
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  for (const width of [390, 360]) {
    it(`Handy ${width} px: Inhalt der Leisten-Knöpfe hält Abstand zum Rand`, async () => {
      const { el } = await render();
      el.style.cssText = `display:block;width:${width - 32}px`;
      inFrame(el, width, root => {
        const buttons = Array.from(root.querySelectorAll<HTMLElement>('.course-bar .bar-btn'));
        expect(buttons.length).toBeGreaterThan(1);
        const bar = root.querySelector('.course-bar')!.getBoundingClientRect();
        for (const b of buttons) {
          const r = b.getBoundingClientRect();
          expect(r.right).toBeLessThanOrEqual(bar.right);
          for (const c of Array.from(b.querySelectorAll('mat-icon, .bar-label')).map(x => x.getBoundingClientRect()).filter(x => x.width > 0)) {
            expect(c.left - r.left).toBeGreaterThanOrEqual(7);
            expect(r.right - c.right).toBeGreaterThanOrEqual(7);
          }
        }
      });
    });
  }

  it('⋮ einer Linie: Üben zuerst, Teilen und Herunterladen am Schluss', async () => {
    const { fixture, el } = await render();
    el.querySelector<HTMLElement>('.line-item button.mat-mdc-menu-trigger')!.click();
    fixture.detectChanges();
    const icons = Array.from(document.querySelectorAll('.mat-mdc-menu-item mat-icon')).map(i => i.textContent!.trim());
    expect(icons).toEqual(['school', 'playlist_add', 'bolt', 'pause_circle', 'library_add', 'share', 'download']);
    document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = '');
  });
});

describe('RepertoireLinesComponent Design-Durchsicht d15', () => {
  it('Zugvorschau unter dem Liniennamen hat hell und dunkel mindestens 4,5:1', () => {
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      const cleanup = mountWithComponentStyles(RepertoireLinesComponent, '<div class="line-summary d15">1. e4 e5</div>', 'var(--mat-sys-surface)');
      try {
        expect(textContrast(document.querySelector('.line-summary.d15')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      } finally { cleanup(); setDarkTheme(was); }
    }
  });
});
