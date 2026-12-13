import { Type } from '@angular/core';
import { BookPuzzleComponent } from '../puzzles/book-puzzle.component';
import { CalculationComponent } from './calc/calculation.component';
import { CourseBrowseComponent } from './course-browse.component';

/**
 * Kurs im App-Vollbild (Nutzermeldung 2026-12-13, Boox Tab X C 960 × 1280 / 1280 × 960): hochkant blieb das Brett neben
 * der Seitenspalte klein und die untere Hälfte leer. Gelesen werden die KOMPILIERTEN Stile (Karma läuft quer);
 * Sass löst `calc()` innerhalb von `min()` auf.
 */
const PORTRAIT = '(min-width: 900px) and (orientation: portrait)';
const LANDSCAPE = '(min-width: 900px) and (orientation: landscape)';

function block(cmp: Type<unknown>, cond: string): string {
  const s = ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, '');
  const at = s.indexOf(`@media${cond.replace(/\s+/g, '')}`);
  if (at < 0) return '';
  const open = s.indexOf('{', at);
  let depth = 1, i = open + 1;
  for (; i < s.length && depth > 0; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
  return s.slice(open + 1, i - 1);
}

describe('Kurs-Seiten im App-Vollbild: Brett so groß wie die Fläche', () => {
  for (const [name, cmp] of [['Löser', BookPuzzleComponent], ['Kalkulation', CalculationComponent],
    ['Durchblättern', CourseBrowseComponent]] as [string, Type<unknown>][]) {
    it(`${name}: die Hochkant-Regeln gelten nur im App-Vollbild`, () => {
      const rules = block(cmp, PORTRAIT).match(/[^{}]+(?=\{)/g) ?? [];
      expect(rules.length).toBeGreaterThan(3);
      for (const r of rules) expect(r).toContain('.app-fullscreen');
    });
  }

  it('Löser hochkant: Brett über die volle Breite, Karten darunter nebeneinander', () => {
    const b = block(BookPuzzleComponent, PORTRAIT);
    expect(b).toMatch(/\.puzzle-layout\{flex-direction:column/);
    expect(b).toMatch(/\.board-section\{width:min\(100%,/);
    expect(b).toMatch(/\.info-section\{width:100%;display:grid/);
  });

  it('Kalkulation hochkant: eine Spalte, Befehlszeile oben statt in der Seitenspalte', () => {
    const b = block(CalculationComponent, PORTRAIT);
    expect(b).toMatch(/\.calc-layout\{grid-template-columns:minmax\(0,1fr\)/);
    expect(b).toMatch(/\.calc-bar--side\{display:none/);
    expect(b).toMatch(/\.calc-settings-bar\{display:inline-flex/);
    expect(b).toMatch(/\.calc-side-col\{max-height:none;overflow:visible/);
  });

  it('Durchblättern: hochkant einspaltig, quer Brett an der Höhe und alles Weitere daneben', () => {
    expect(block(CourseBrowseComponent, PORTRAIT)).toMatch(/\.browse-body\{flex-direction:column/);
    const q = block(CourseBrowseComponent, LANDSCAPE);
    expect(q).toMatch(/\.board-wrap\{[^}]*width:min\(100vh-1rem,100vw-370px\)/);
    expect(q).toMatch(/\.board-side\{[^}]*grid-column:2/);
    expect(q).toMatch(/\.line-list\{[^}]*grid-column:2/);
  });
});
