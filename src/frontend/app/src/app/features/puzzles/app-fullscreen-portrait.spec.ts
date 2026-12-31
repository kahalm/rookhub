import { Type } from '@angular/core';
import { EndlessPuzzleComponent } from './endless-puzzle.component';
import { PuzzleComponent } from './puzzle.component';
import { RepertoireTrainerComponent } from '../repertoire/repertoire-trainer.component';

/**
 * App-Vollbild hochkant ab 900 px (Boox Tab X C, 2026-12-13) für Standard-Puzzle, Endlos und Repertoire-Trainer: Brett
 * über die volle Breite, alles Weitere darunter. Kurs-Seiten: `courses/course-app-fullscreen.spec.ts`. Gelesen werden die
 * KOMPILIERTEN Stile (Karma läuft quer).
 */
const css = (cmp: Type<unknown>) => ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
  .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, '');
const COND = '@media(min-width:900px)and(orientation:portrait)';

function portrait(cmp: Type<unknown>): string {
  const s = css(cmp), at = s.indexOf(COND);
  if (at < 0) return '';
  const open = s.indexOf('{', at);
  let depth = 1, i = open + 1;
  for (; i < s.length && depth > 0; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
  return s.slice(open + 1, i - 1);
}

describe('App-Vollbild hochkant: Brett über die volle Breite', () => {
  for (const [name, cmp, layout] of [['Standard-Puzzle', PuzzleComponent, '.puzzle-layout'], ['Endlos', EndlessPuzzleComponent, '.play-screen'],
    ['Repertoire-Trainer', RepertoireTrainerComponent, '.play']] as [string, Type<unknown>, string][]) {
    it(`${name}: einspaltig, nur im App-Vollbild, nach den Quer-Regeln`, () => {
      const b = portrait(cmp);
      for (const sel of b.match(/[^{}]+(?=\{)/g) ?? ['fehlt']) expect(sel).toContain('.app-fullscreen');
      expect(b).toContain(`${layout}{flex-direction:column`);
      expect(b).toMatch(/((\.board-section|app-puzzle-board)\{width|--trainer-board):min\(100%,/);
      const all = css(cmp);
      expect(all.indexOf(COND)).toBeGreaterThan(all.lastIndexOf('100vh-1rem'));
    });
  }

  it('Standard-Puzzle und Endlos: Statistik neben der Status-Karte, Tipps unter dem Brett', () => {
    for (const cmp of [PuzzleComponent, EndlessPuzzleComponent]) {
      const b = portrait(cmp);
      expect(b).toMatch(/\.info-section\{width:100%;display:grid/);
      expect(b).toMatch(/\.stats-card\{grid-area:3\/2/);
      expect(b).toMatch(/\.hint-list--board\{display:block/);
      expect(b).toMatch(/\.hint-list--side\{display:none/);
    }
  });

  it('Repertoire-Trainer: die Seitenspalte rollt nicht mehr für sich', () => {
    expect(portrait(RepertoireTrainerComponent)).toMatch(/\.side\{[^}]*max-height:none;overflow:visible/);
  });
});
