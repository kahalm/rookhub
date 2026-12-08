import { Type } from '@angular/core';
import { AnalysisComponent } from './analysis/analysis.component';
import { AnalysisEngineCardComponent } from './analysis/analysis-engine-card.component';
import { GameAnalysisDetailComponent } from './analysis/game-analysis-detail.component';
import { CourseBrowseComponent } from './courses/course-browse.component';
import { FlashcardsComponent } from './courses/flashcards/flashcards.component';
import { GameEditComponent } from './games/game-edit.component';
import { SharedGameComponent } from './games/shared-game.component';
import { SummaryGameBoardComponent } from './games/summary/summary-game-board.component';
import { GuessListComponent } from './guess/guess-list.component';
import { BookPuzzleComponent } from './puzzles/book-puzzle.component';
import { EndlessPuzzleComponent } from './puzzles/endless-puzzle.component';
import { PuzzleComponent } from './puzzles/puzzle.component';
import { GapProposalsComponent } from './reconstruct/gap-proposals.component';
import { RepertoireDetailComponent } from './repertoire/repertoire-detail.component';
import { RepertoireTrainerComponent } from './repertoire/repertoire-trainer.component';

/**
 * Handy mit UI-Größe 125–200 % (DESIGN 3.7): 390 px Bildschirm rechnen 312, 260 bzw. 195 CSS-px. Feste Mindestbreiten und
 * nicht umbrechende Leisten machten 40 Seiten breiter als das Fenster (UI-Sweep 08.12.2026: 272–382 px bei 260 px). Die
 * Mindestbreiten werden in einem Kasten von 220 px gemessen, die Leisten brechen unter 320 px um (kompilierte Stile).
 */
const css = (cmp: Type<unknown>) => ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
  .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');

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
    ['Analyse', AnalysisComponent, '.controls'], ['Partieseite', SharedGameComponent, '.nav'], ['Zusammenfassung', SummaryGameBoardComponent, '.nav'],
    ['Partie-Analyse', GameAnalysisDetailComponent, '.nav'], ['Kurs blättern', CourseBrowseComponent, '.controls'],
    ['Lernkarten', FlashcardsComponent, '.fc-study-nav'], ['Partie korrigieren', GameEditComponent, '.header'],
    ['Punktepartie', GuessListComponent, '.header'], ['Repertoire', RepertoireDetailComponent, '.header-actions'],
    ['Lückensuche', GapProposalsComponent, '.gap-row .gap-depth-pick'],
  ];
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
});
