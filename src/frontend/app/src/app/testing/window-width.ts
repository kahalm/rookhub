/**
 * Layout wie in einem Fenster der Breite `w` messen, ohne das Testfenster zu ändern: jede Media-Regel mit min-/max-width wird
 * für `w` entschieden (an/aus), danach steht alles wieder wie vorher. Den Kasten selbst macht der Aufrufer `w` px breit.
 */
export function atWindowWidth<T>(w: number, measure: () => T): T {
  const changed: [CSSMediaRule, string][] = [];
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule && /^(\s*(and\s*)?\((min|max)-width:\s*[\d.]+px\))+\s*$/.test(rule.media.mediaText)) {
        const text = rule.media.mediaText;
        const on = Array.from(text.matchAll(/(min|max)-width:\s*([\d.]+)px/g)).every(m => (m[1] === 'min' ? w >= +m[2] : w <= +m[2]));
        changed.push([rule, text]);
        rule.media.mediaText = on ? 'all' : 'not all';
      }
      const inner = (rule as CSSGroupingRule).cssRules as CSSRuleList | undefined;
      if (inner?.length) visit(inner);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try { visit(sheet.cssRules); } catch { /* fremde Herkunft */ }
  }
  try { return measure(); } finally { changed.forEach(([rule, text]) => rule.media.mediaText = text); }
}
