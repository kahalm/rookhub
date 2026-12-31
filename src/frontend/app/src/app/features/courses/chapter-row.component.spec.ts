import { DeferBlockState, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { ChapterRowComponent } from './chapter-row.component';
import { CourseLine, CourseManageChapter } from './course.types';
import { FlashcardBoardComponent } from './flashcards/flashcard-board.component';
import { PreferencesService } from '../../core/preferences.service';
import { expectWholeTileClickable } from '../../testing/tile-hit';

function chapter(over: Partial<CourseManageChapter> = {}): CourseManageChapter {
  return {
    name: 'Pins', lineCount: 3, quizCount: 2, solvedCount: 1, progressPercent: 50,
    solverIndex: 0, firstLineId: 11, ...over,
  } as CourseManageChapter;
}

function line(over: Partial<CourseLine> = {}): CourseLine {
  return { id: 11, round: '1', title: null, fen: '8/8/8/8/8/8/8/K6k w - - 0 1', comment: 'c', moveCount: 2, ...over } as CourseLine;
}

describe('ChapterRowComponent', () => {
  async function render(inputs: Record<string, unknown> = {}) {
    await TestBed.configureTestingModule({
      imports: [ChapterRowComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChapterRowComponent);
    fixture.componentRef.setInput('chapter', chapter());
    fixture.componentRef.setInput('bookId', 58);
    fixture.componentRef.setInput('label', 'Pins');
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('zeigt Name, Zähler und Balken und meldet den Aufklapper als Ereignis', async () => {
    const { fixture, el } = await render();
    expect(el.querySelector('.chapter-name')!.textContent!.trim()).toBe('Pins');
    expect(el.querySelector('.chapter-label')!.textContent!.trim()).toBe('1/2');
    let toggled = 0;
    fixture.componentInstance.expandToggle.subscribe(() => toggled++);
    (el.querySelector('button.expander') as HTMLButtonElement).click();
    expect(toggled).toBe(1);
    (el.querySelector('.chapter-name') as HTMLElement).click(); // der Name klappt ebenso auf (Durchklicken 31.12.2026)
    expect(toggled).toBe(2);
    expect(el.querySelector('button.expander')!.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('button.expander')!.getAttribute('aria-label')).toBe(el.querySelector('.chapter-name')!.textContent);
  });

  it('Stift nur, wo der Linien-Editor geht, nie an Quizfragen; gelöste Linien tragen einen Haken', async () => {
    const lines = [line({ id: 11, solved: true }), line({ id: 12, isQuiz: true })];
    const { fixture, el } = await render({ expanded: true, lines, canManage: true });
    expect(el.querySelector('.edit-line')).toBeNull();
    fixture.componentRef.setInput('canEditLines', true);
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.edit-line')).map(a => a.getAttribute('href'))).toEqual(['/courses/58/lines/11/edit']);
    expect(el.querySelectorAll('.solved').length).toBe(1);
    (el.querySelector('.chapter-actions button:last-of-type') as HTMLElement).click();
    fixture.detectChanges();
    expect(document.querySelector('.new-line')!.getAttribute('href')).toBe('/courses/58/lines/new?chapter=Pins');
    let marked = 0;
    fixture.componentInstance.markSolved.subscribe(() => marked++);
    (document.querySelector('.mark-solved') as HTMLElement).click();
    expect(marked).toBe(1);
  });

  it('aufgeklappt: Linien als Diagramm-Kacheln statt FEN-Text, Löschen nur für Verwalter', async () => {
    const { fixture, el } = await render({ expanded: true, lines: [line(), line({ id: 12, moveCount: 0 })] });
    expect(el.querySelectorAll('.line-grid .line-tile').length).toBe(2);
    // Keine FEN als Text — nur im Tooltip (title) der Kachel.
    expect(el.querySelector('.lines')!.textContent).not.toContain('K6k');
    expect(el.querySelector('.line-tile')!.getAttribute('title')).toBe(line().fen);
    expect(el.querySelector('.line-tile .danger')).toBeNull();
    fixture.componentRef.setInput('canManage', true);
    fixture.detectChanges();
    const deleted: number[] = [];
    fixture.componentInstance.deleteLine.subscribe(l => deleted.push(l.id));
    (el.querySelector('.line-tile .line-actions .danger') as HTMLButtonElement).click();
    expect(deleted).toEqual([11]);
  });

  it('Diagramm: ganze Kachel verlinkt die Linie, Brett aus Sicht der Seite am Zug im Brett-Design des Nutzers', async () => {
    const { fixture, el } = await render();
    const prefs = TestBed.inject(PreferencesService);
    prefs.boardTheme = 'green';
    prefs.pieceSet = 'merida';
    fixture.componentRef.setInput('expanded', true);
    fixture.componentRef.setInput('lines', [line({ id: 31, fen: 'k7/8/8/8/8/8/8/7K b - - 0 1' })]);
    fixture.detectChanges();
    const a = el.querySelector('.line-tile a.line-board.rh-tile-target') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/puzzles/book/31');
    for (const block of await fixture.getDeferBlocks()) await block.render(DeferBlockState.Complete);
    fixture.detectChanges();
    // Am DOM prüfen (nicht an den Eingängen des Bretts — die dürfen Signale werden): Schwarz am Zug → a8 unten rechts.
    expect(fixture.debugElement.query(By.directive(FlashcardBoardComponent))).not.toBeNull();
    const bk = el.querySelector('.line-board image[href$="/bK.svg"]')!;
    expect(bk.getAttribute('href')).toBe('/piece/merida/bK.svg');
    expect([bk.getAttribute('x'), bk.getAttribute('y')]).toEqual(['7', '7']);
    expect(el.querySelector('.line-board rect.fb-l')!.getAttribute('fill')).toBe('#eeeed2');
  });

  it('ganze Diagramm-Kachel klickbar (DESIGN 5.2): Fläche trifft den Link, Kopieren/PGN/Löschen sich selbst', async () => {
    const { fixture, el } = await render({ expanded: true, canManage: true, lines: [line()] });
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 600px;';
    for (const block of await fixture.getDeferBlocks()) await block.render(DeferBlockState.Complete);
    fixture.detectChanges();
    expectWholeTileClickable(el.querySelector('.line-tile')!, el.querySelector('.line-tile a.line-board')!);
  });

  it('Kalkulationsbuch: Diagramm führt in den Kalkulations-Modus, kein PGN-Knopf; FEN kopieren als Ereignis', async () => {
    const { fixture, el } = await render({ expanded: true, isCalculation: true, lines: [line({ id: 44 })] });
    const a = el.querySelector('.line-tile a.line-board') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/courses/58/calc?pos=44');
    expect(el.querySelectorAll('.line-actions button').length).toBe(1);
    const copied: number[] = [];
    fixture.componentInstance.copyLineFen.subscribe(l => copied.push(l.id));
    (el.querySelector('.line-actions button') as HTMLButtonElement).click();
    expect(copied).toEqual([44]);
  });

  it('Umbenennen: Feld mit zweiseitigem Entwurf, Enter speichert', async () => {
    const { fixture, el } = await render({ renaming: true, renameDraft: 'Alt' });
    await fixture.whenStable();
    const input = el.querySelector('input.rename-input') as HTMLInputElement;
    expect(input.value).toBe('Alt');
    input.value = 'Neu';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.renameDraft()).toBe('Neu');
    let committed = 0;
    fixture.componentInstance.commitRename.subscribe(() => committed++);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(committed).toBe(1);
  });

  it('Kurs ohne Aufgaben: kein Kapitelbalken', async () => {
    const { el } = await render({ isEmptyQuiz: true });
    expect(el.querySelector('.chapter-progress')).toBeNull();
  });

  it('Kapitelzähler in fester, rechtsbündiger Breite (b1-rk-kapitel-balken-versatz)', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const css = ((ChapterRowComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.chapter-label[^{]*\{[^}]*min-width: 7ch;[^}]*text-align: right/);
  });

  // d8-rk-kapitel-menue-spalte-versetzt: am Handy stand im Studienbuch der Linienzähler HINTER dem ⋮ und schob es je nach
  // Textlänge anders weit — ohne sichtbaren Balken steht der Zähler jetzt vor dem ⋮ (order 1) in fester Breite rechtsbündig.
  // Karma ist breit → Regel als CSS-Text, ihre Bedingung gegen die echten Zeilen (Studienbuch / Kurs mit Aufgaben).
  it('d8: ohne Balken steht der Linienzähler am Handy vor dem ⋮, fest breit und rechtsbündig', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const css = ((ChapterRowComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    const at = css.indexOf('@media (max-width: 599.98px)');
    const block = css.slice(at);
    expect(block).toMatch(/:not\(:has\(> ?\.chapter-progress[^)]*:not\(\.chapter-progress--none\)\)\)[^{]*> ?\.chapter-counts[^{]*\{[^}]*order: 1;[^}]*min-width: 5\.5rem;[^}]*text-align: right/);
    const rule = '.chapter-row:not(:has(> .chapter-progress:not(.chapter-progress--none))) > .chapter-counts';

    const study = await render({ chapter: chapter({ quizCount: 0, solvedCount: 0, progressPercent: 0, lineCount: 6 }) });
    expect(study.el.querySelector('.chapter-progress--none')).not.toBeNull();
    expect(study.el.querySelector('.chapter-counts')!.matches(rule)).withContext('Studienbuch').toBeTrue();
    TestBed.resetTestingModule();
    const empty = await render({ isEmptyQuiz: true });
    expect(empty.el.querySelector('.chapter-counts')!.matches(rule)).withContext('Kurs ohne Aufgaben').toBeTrue();
    TestBed.resetTestingModule();
    const quiz = await render();
    expect(quiz.el.querySelector('.chapter-counts')!.matches(rule)).withContext('mit Balken: Zeile 2 wie bisher').toBeFalse();
  });

  it('d14: am Handy hat der Zähler feste Breite — Balken enden in allen Zeilen gleich', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const css = ((ChapterRowComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css.slice(css.indexOf('@media (max-width: 599.98px)'))).toMatch(/\.chapter-counts[^{]*\{ ?order: 4; min-width: 4\.5rem; text-align: right/);
  });

  // d9-rk-kapitelzeile-leerraum-handy: der d8-Test prüfte nur den CSS-Text — die Zeile selbst brach trotzdem um (Name mit
  // Grundbreite calc(100% - 9rem) + Zähler 5.5rem + ⋮ > 366 px). Jetzt nachgestellt: Handy-Regeln ohne Media-Bedingung,
  // Zeile 366 px breit → ⋮ in derselben Zeile wie der Name; mit Balken bleibt Zeile 2 wie bisher.
  it('d9: am Handy (366 px) steht das ⋮ ohne Balken in derselben Zeile wie der Name', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = ((ChapterRowComponent as any).ɵcmp.styles as string[]).join('\n');
    expect(raw).toContain('@media (max-width: 599.98px)');
    const layout = async (inputs: Record<string, unknown>) => {
      TestBed.resetTestingModule();
      const r = await render(inputs);
      const row = r.el.querySelector<HTMLElement>('.chapter-row')!;
      const attr = Array.from(row.attributes).map(a => a.name).find(n => n.startsWith('_ngcontent-'))!;
      const style = document.createElement('style');
      style.textContent = raw.replace(/@media \(max-width: 599\.98px\)/g, '@media all').replace(/%COMP%/g, attr.slice('_ngcontent-'.length));
      document.head.appendChild(style);
      r.el.style.cssText = 'display:block;width:366px';
      document.body.appendChild(r.el);
      const top = (sel: string) => r.el.querySelector<HTMLElement>(sel)!.getBoundingClientRect().top;
      const res = { name: top('.chapter-name'), actions: top('.chapter-actions'), counts: top('.chapter-counts'), height: row.getBoundingClientRect().height };
      r.el.remove();
      style.remove();
      return res;
    };
    const longName = 'E. A. Snosko-Borovski';
    const study = await layout({ label: longName, chapter: chapter({ name: longName, quizCount: 0, solvedCount: 0, progressPercent: 0, lineCount: 6 }) });
    expect(Math.abs(study.actions - study.name)).withContext('⋮ in Zeile 1').toBeLessThan(12);
    expect(Math.abs(study.counts - study.name)).withContext('Zähler in Zeile 1').toBeLessThan(12);
    expect(study.height).withContext('eine Zeile').toBeLessThan(60);
    // Kurs ohne Aufgaben: quizCount 0 (sonst hängt „· courses.detail.quizCount“ als roher Schlüssel am Zähler).
    const empty = await layout({ isEmptyQuiz: true, chapter: chapter({ quizCount: 0, solvedCount: 0, progressPercent: 0 }) });
    expect(Math.abs(empty.actions - empty.name)).withContext('Kurs ohne Aufgaben').toBeLessThan(12);
    const quiz = await layout({});
    expect(Math.abs(quiz.actions - quiz.name)).withContext('mit Balken: ⋮ in Zeile 1').toBeLessThan(12);
    expect(quiz.counts).withContext('mit Balken: Zähler in Zeile 2').toBeGreaterThan(quiz.name + 12);
  });
  describe('Auswahlmodus (Linien ans Aufgabenblatt)', () => {
    const lines = () => [line(), line({ id: 12, moveCount: 0 }), line({ id: 13, moveCount: 0, isInfoOnly: true })];

    it('ohne Auswahlmodus keine Häkchen, die Kachel verlinkt wie gewohnt', async () => {
      const { el } = await render({ expanded: true, lines: lines() });
      expect(el.querySelector('mat-checkbox')).toBeNull();
      expect(el.querySelector('.line-tile a.line-board')).not.toBeNull();
    });

    it('Häkchen je Linie; reine Stellungen ohne Züge sind nicht wählbar; Diagramm schaltet statt zu öffnen', async () => {
      const { fixture, el } = await render({ expanded: true, lines: lines(), selecting: true, selectedIds: new Set([13]) });
      const toggled: [number, boolean][] = [];
      fixture.componentInstance.toggleLine.subscribe(e => toggled.push([e.line.id, e.on]));
      expect(el.querySelectorAll('.line-tile mat-checkbox.line-select').length).toBe(3);
      expect(el.querySelector('mat-checkbox.line-select input')!.getAttribute('aria-label')).toBe(lines()[0].round);
      expect(el.querySelector('.line-tile a.line-board')).toBeNull();
      const boards = el.querySelectorAll<HTMLButtonElement>('.line-tile button.line-board--select');
      expect(boards[1].disabled).withContext('Stellung ohne Züge').toBeTrue();
      boards[0].click();
      boards[2].click();
      expect(toggled).toEqual([[11, true], [13, false]]);
      expect(el.querySelectorAll('.line-tile--selected').length).toBe(1);
    });

    it('„Alle Linien dieses Kapitels“ meldet die wählbaren Linien und zeigt Teil-/Vollauswahl', async () => {
      const { fixture, el } = await render({ expanded: true, lines: lines(), selecting: true, selectedIds: new Set([11]) });
      const cmp = fixture.componentInstance;
      expect(cmp.someSelected()).toBeTrue();
      expect(cmp.allSelected()).toBeFalse();
      const picked: number[][] = [];
      cmp.selectAll.subscribe(e => picked.push(e.lines.map(l => l.id)));
      (el.querySelector('mat-checkbox.select-chapter input') as HTMLInputElement).click();
      expect(picked).toEqual([[11, 13]]);
      fixture.componentRef.setInput('selectedIds', new Set([11, 13]));
      fixture.detectChanges();
      expect(cmp.allSelected()).toBeTrue();
      expect(cmp.someSelected()).toBeFalse();
    });
  });

  it('d15: das ⋮ trägt nav-main-menu (am Handy eine Fläche mit „An Aufgabenblatt senden“, DESIGN 5.5)', async () => {
    const { fixture, el } = await render();
    (el.querySelector('.chapter-actions button.mat-mdc-menu-trigger') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(document.querySelector('.cdk-overlay-container .nav-main-menu.mat-mdc-menu-panel')).not.toBeNull();
  });

  it('ein Halbzug in der Einzahl', async () => {
    const { el } = await render({ expanded: true, lines: [line({ moveCount: 1 }), line({ id: 12, moveCount: 2 })] });
    expect(Array.from(el.querySelectorAll('.line-tile .pill')).map(p => p.textContent!.trim()))
      .toEqual(['courses.detail.pliesOne', 'courses.detail.plies']);
  });
});
