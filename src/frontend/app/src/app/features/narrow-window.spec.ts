import { Component, Type } from '@angular/core';
import { OverlayContainer } from '@angular/cdk/overlay';
import { firstValueFrom } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BoardLookFieldsComponent } from '../shared/board-look/board-look-fields.component';
import { EbookBoardComponent } from './ebooks/ebook-board.component';
import { EbookReaderComponent } from './ebooks/ebook-reader.component';
import { ClubGameSummaryComponent } from './games/summary/club-game-summary.component';
import { CreateSubsetDialogComponent } from './repertoire/create-subset-dialog.component';
import { SrConfigDialogComponent } from './repertoire/sr-config-dialog.component';
import { AnalysisComponent } from './analysis/analysis.component';
import { AnalysisEngineCardComponent } from './analysis/analysis-engine-card.component';
import { GameAnalysisDetailComponent } from './analysis/game-analysis-detail.component';
import { MoveComparisonComponent } from './analysis/move-comparison.component';
import { ChapterRowComponent } from './courses/chapter-row.component';
import { CourseBrowseComponent } from './courses/course-browse.component';
import { CourseCardComponent } from './courses/course-card.component';
import { FlashcardsComponent } from './courses/flashcards/flashcards.component';
import { EbookListComponent } from './ebooks/ebook-list.component';
import { GameEditComponent } from './games/game-edit.component';
import { SharedGameComponent } from './games/shared-game.component';
import { SummaryGameBoardComponent } from './games/summary/summary-game-board.component';
import { GuessListComponent } from './guess/guess-list.component';
import { NotificationsComponent } from './notifications/notifications.component';
import { BookPuzzleComponent } from './puzzles/book-puzzle.component';
import { EndlessPuzzleComponent } from './puzzles/endless-puzzle.component';
import { PuzzleSettingsDialogComponent } from './puzzles/puzzle-settings-dialog.component';
import { PuzzleComponent } from './puzzles/puzzle.component';
import { GapProposalsComponent } from './reconstruct/gap-proposals.component';
import { RepertoireDetailComponent } from './repertoire/repertoire-detail.component';
import { RepertoireLinesComponent } from './repertoire/repertoire-lines.component';
import { RepertoireTrainerComponent } from './repertoire/repertoire-trainer.component';
import { WorksheetListComponent } from './worksheets/worksheet-list.component';
import { atWindowWidth } from '../testing/window-width';

/**
 * Handy mit UI-Größe 125–200 % (DESIGN 3.7): 390 px Bildschirm rechnen 312, 260 bzw. 195 CSS-px. Feste Mindestbreiten und
 * nicht umbrechende Leisten machten 40 Seiten breiter als das Fenster (UI-Sweep 08.12.2026: 272–382 px bei 260 px). Die
 * Mindestbreiten werden in einem Kasten von 220 px gemessen, die Leisten brechen unter 320 px um (kompilierte Stile).
 */
const css = (cmp: Type<unknown>) => ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
  .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');

@Component({
  standalone: true, imports: [MatDialogModule],
  template: `<h2 mat-dialog-title>Titel</h2><mat-dialog-content><div style="height:3000px">x</div></mat-dialog-content>
    <mat-dialog-actions><button class="last">Speichern</button></mat-dialog-actions>`,
})
class TallDialogComponent {}

describe('Schmales Fenster (Handy mit großer UI-Größe)', () => {
  const MIN: [string, Type<unknown>, string][] = [
    ['Puzzle Brett', PuzzleComponent, 'board-section'], ['Puzzle Info', PuzzleComponent, 'info-section'],
    ['Buchpuzzle Brett', BookPuzzleComponent, 'board-section'], ['Buchpuzzle Info', BookPuzzleComponent, 'info-section'],
    ['Endlos Brett', EndlessPuzzleComponent, 'board-section'], ['Endlos Info', EndlessPuzzleComponent, 'info-section'],
    ['Analyse Seitenspalte', AnalysisComponent, 'side-col'], ['Repertoire-Trainer Seitenspalte', RepertoireTrainerComponent, 'side'],
  ];
  for (const [name, cmp, cls] of MIN) {
    it(`${name}: Mindestbreite höchstens die Breite des Kastens, bei 400 px wie bisher`, () => {
      const rule = new RegExp(`\\.${cls} ?\\{[^}]*?min-width: ?([^;}]+)`).exec(css(cmp));
      expect(rule).withContext('Regel gefunden').not.toBeNull();
      const box = document.createElement('div');
      const inner = box.appendChild(document.createElement('div'));
      document.body.appendChild(box);
      inner.style.cssText = `width: 0; min-width: ${rule![1]}`;
      box.style.width = '220px';
      const narrow = inner.offsetWidth;
      box.style.width = '400px';
      const normal = inner.offsetWidth;
      box.remove();
      expect(narrow).toBe(220);
      expect([250, 280, 300]).toContain(normal);
    });
  }

  const WRAP: [string, Type<unknown>, string][] = [
    ['Partieseite', SharedGameComponent, '.nav'], ['Zusammenfassung', SummaryGameBoardComponent, '.nav'],
    ['Partie-Analyse', GameAnalysisDetailComponent, '.nav'],
    ['Lernkarten', FlashcardsComponent, '.fc-study-nav'], ['Partie korrigieren', GameEditComponent, '.header'],
    ['Punktepartie', GuessListComponent, '.header'], ['Repertoire', RepertoireDetailComponent, '.header-actions'],
    ['Lückensuche', GapProposalsComponent, '.gap-row .gap-depth-pick'],
  ];
  // Analyse und „Kurs blättern“ brechen auf jeder Breite um; gemessen in ihren eigenen Specs („Zugleiste im Fenster“).
  const at = (text: string, selector: string, from = 0) => text.indexOf(`${selector} {`, from);
  for (const [name, cmp, selector] of WRAP) {
    it(`${name}: ${selector} bricht unter 320 px um, nach der letzten gegenteiligen Regel`, () => {
      const text = css(cmp).replace(/ ?\{ ?/g, ' {').replace(/ ?; ?/g, ';').replace(/: /g, ':');
      const block = text.lastIndexOf('(max-width:319.98px)');
      expect(block).toBeGreaterThan(-1);
      const rule = at(text, selector, text.indexOf('(max-width:319.98px)'));
      expect(text.slice(rule, text.indexOf('}', rule))).toContain('flex-wrap:wrap');
      for (let i = at(text, selector, rule + 1); i >= 0; i = at(text, selector, i + 1)) {
        expect(text.slice(i, text.indexOf('}', i))).withContext('spätere Regel').not.toContain('flex-wrap:nowrap');
      }
    });
  }

  it('Engine-Karte: Tiefe und Linien teilen sich unter 320 px die Zeile', () => {
    expect(css(AnalysisEngineCardComponent)).toMatch(/max-width: ?319\.98px\) ?\{ ?\.num-pair ?\{ ?flex: ?1 1 100%/);
  });

  // 150–200 % (260–195 px): Zeilen aus Text + Knöpfen — der Text bekommt die Zeile, sonst stand er buchstabenweise untereinander.
  // Gemessen mit den echten Stilen: Kasten 170 px, der Text braucht wenigstens 100 px; bei 390 px greift die Regel nicht.
  const ROWS: [string, Type<unknown>, string, string][] = [
    ['Benachrichtigungen', NotificationsComponent, '.row', '.row-text'], ['Repertoire-Linien', RepertoireLinesComponent, '.line-item', '.line-main'],
    ['Kurs blättern', CourseBrowseComponent, '.line-row', '.line-item'], ['Kapitelzeile', ChapterRowComponent, '.chapter-row', '.chapter-name'],
    ['Aufgabenblätter', WorksheetListComponent, '.wl-sheet', '.wl-meta'], ['E-Books als Gast', EbookListComponent, '.eb-anon', 'span'],
    ['Kurskarte', CourseCardComponent, '.action-row', '.primary-actions'], ['Punktepartie', GuessListComponent, '.sec-head', '.search'],
    ['Endlos-Lauf Stockfish-Tiefe', EndlessPuzzleComponent, '.depth-control', '.depth-label'],
    ['Puzzle-Einstellungen', PuzzleSettingsDialogComponent, '.psd-row', '.psd-label'],
    ['Brett-Optik', BoardLookFieldsComponent, '.blf-row', '.blf-label'], ['Repertoire aus Auswahl', CreateSubsetDialogComponent, '.pick-bar', '.count'],
    ['Übungszyklen', SrConfigDialogComponent, '.row', '.lv'], ['E-Book-Brett Kopf', EbookReaderComponent, '.rd-panel-head', '.rd-panel-pos'],
    ['E-Book-Brett Modi', EbookBoardComponent, '.eb-modes', '.eb-mode'], ['Zusammenfassung Kopf', ClubGameSummaryComponent, '.head', '.head-main'],
    ['Zugvergleich', MoveComparisonComponent, '.cand-row', '.san'],
  ];
  for (const [name, cmp, row, text] of ROWS) {
    it(`${name}: ${row} bricht bei 195 px um, ${text} behält eine lesbare Breite`, () => {
      const style = document.head.appendChild(document.createElement('style'));
      style.textContent = css(cmp);
      const box = document.body.appendChild(document.createElement('div'));
      const tag = text === 'span' ? 'span' : 'div';
      box.innerHTML = `<div class="${row.slice(1)}" style="width:170px"><${tag} class="${text === 'span' ? '' : text.slice(1)}">Ein Name mit Wort</${tag}>`
        + '<b style="flex:none;width:130px">x</b></div>';
      const el = box.firstElementChild as HTMLElement;
      const child = el.firstElementChild as HTMLElement;
      const [wrap, width] = atWindowWidth(195, () => [getComputedStyle(el).flexWrap, child.getBoundingClientRect().width] as const);
      box.remove();
      style.remove();
      expect(wrap).toBe('wrap');
      expect(width).toBeGreaterThanOrEqual(100);
    });
  }

  it('gemeinsame Regeln (_narrow.scss): Knopftext bricht bei 195 px um, bei 390 px bleibt er einzeilig', () => {
    const btn = document.body.appendChild(document.createElement('button'));
    btn.className = 'mat-mdc-button-base mat-mdc-unelevated-button';
    btn.style.whiteSpace = '';
    const state = (w: number) => atWindowWidth(w, () => { const c = getComputedStyle(btn); return [c.minHeight, c.maxWidth]; });
    const [narrow, normal] = [state(195), state(390)];
    btn.remove();
    expect(narrow).toEqual(['40px', '100%']);
    expect(normal[1]).toBe('none');
  });

  it('gemeinsame Regeln (_narrow.scss): Dialoge haben unter 300 px keine Mindestbreite, Listenknöpfe stehen unter dem Text', () => {
    const box = document.body.appendChild(document.createElement('div'));
    box.innerHTML = `<div class="cdk-overlay-pane mat-mdc-dialog-panel" style="min-width:400px"><div class="mat-mdc-dialog-container">
      <div class="mat-mdc-dialog-content"><form style="min-width:340px"></form></div></div></div>
      <div class="mat-mdc-list-item mdc-list-item" style="display:flex;width:150px"><span class="mdc-list-item__content">Name</span>
      <span class="mdc-list-item__end">x</span></div>`;
    const min = (sel: string) => getComputedStyle(box.querySelector(sel)!).minWidth;
    const top = (sel: string) => box.querySelector(sel)!.getBoundingClientRect().top;
    const state = (w: number) => atWindowWidth(w, () => [min('.mat-mdc-dialog-panel'), min('form'), top('.mdc-list-item__end') > top('.mdc-list-item__content')]);
    const [narrow, normal] = [state(195), state(390)];
    box.remove();
    expect(narrow).toEqual(['0px', '0px', true]);
    expect(normal).toEqual(['400px', '340px', false]);
  });

  // 200 %: Titel + 65 vh Inhalt + umgebrochene Knöpfe waren höher als das Fenster (422 px), „Speichern“ lag unerreichbar darunter.
  it('Dialog: scrollt unter 320 px als Ganzes, der letzte Knopf ist erreichbar', async () => {
    TestBed.configureTestingModule({ imports: [MatDialogModule], providers: [provideNoopAnimations()] });
    const ref = TestBed.inject(MatDialog).open(TallDialogComponent);
    ref.componentRef!.changeDetectorRef.detectChanges();
    const surface = document.querySelector<HTMLElement>('.mat-mdc-dialog-surface')!;
    const last = document.querySelector<HTMLElement>('.mat-mdc-dialog-surface .last')!;
    const state = atWindowWidth(312, () => {
      surface.scrollTop = 99999;
      return { fits: surface.offsetHeight <= window.innerHeight, scrolled: surface.scrollTop > 1000,
        reachable: last.getBoundingClientRect().bottom <= surface.getBoundingClientRect().bottom + 1 };
    });
    const closed = firstValueFrom(ref.afterClosed());
    ref.close();
    await closed;
    TestBed.inject(OverlayContainer).ngOnDestroy();
    expect(state).toEqual({ fits: true, scrolled: true, reachable: true });
  });
});
