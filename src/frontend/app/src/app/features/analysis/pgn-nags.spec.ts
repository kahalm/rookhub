import { CALC_EVALS, CALC_GLYPHS } from '../courses/calc/calc-tree.util';
import { EVAL_NAG, GLYPH_NAG, NAG_EVAL, NAG_GLYPH } from './pgn-nags';

/** Dieselben Nummern wie am Server (`SavedGameImportAnalysisTests.Nags_CoverEverySymbolOfTheBoard`). */
describe('pgn-nags', () => {
  it('jedes Symbol des Bretts hat eine Nummer und kommt über sie zurück', () => {
    expect(Object.keys(GLYPH_NAG).sort()).toEqual([...CALC_GLYPHS].sort());
    expect(Object.keys(EVAL_NAG).sort()).toEqual([...CALC_EVALS].sort());
    for (const g of CALC_GLYPHS) expect(NAG_GLYPH.get(GLYPH_NAG[g])).toBe(g);
    for (const e of CALC_EVALS) expect(NAG_EVAL.get(EVAL_NAG[e])).toBe(e);
    expect(Object.entries(EVAL_NAG).map(([s, n]) => s + n).join(' ')).toBe('=10 ∞13 ⩲14 ⩱15 ±16 ∓17 +−18 −+19 ⨀22 ↑36 →40 ⯹44 ⇆132');
  });
});
