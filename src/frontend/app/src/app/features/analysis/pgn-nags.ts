/** Zug-Symbole und Stellungsbewertungen als NAG: schreiben (`treeToPgn`) und lesen (`parsePgnTree`). Beim Lesen gelten auch die
 *  Nummern, die dasselbe Symbol für die andere Seite oder eine andere Phase haben. Symbole wie in `CALC_GLYPHS`/`CALC_EVALS`. */
export const GLYPH_NAG: Record<string, number> = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
export const EVAL_NAG: Record<string, number> = {
  '=': 10, '∞': 13, '⩲': 14, '⩱': 15, '±': 16, '∓': 17, '+−': 18, '−+': 19,
  '⨀': 22, '↑': 36, '→': 40, '⯹': 44, '⇆': 132,
};

const invert = (map: Record<string, number>) => new Map(Object.entries(map).map(([symbol, nag]) => [nag, symbol]));
export const NAG_GLYPH: ReadonlyMap<number, string> = invert(GLYPH_NAG);
export const NAG_EVAL: ReadonlyMap<number, string> = new Map([...invert(EVAL_NAG),
  [11, '='], [12, '='], [20, '+−'], [21, '−+'], [23, '⨀'], [37, '↑'], [41, '→'], [45, '⯹'], [46, '⯹'], [47, '⯹'], [133, '⇆']]);
