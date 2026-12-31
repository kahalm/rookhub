import { AnalysisEngineCardComponent } from './analysis-engine-card.component';
import { AnalysisComponent } from './analysis.component';
import { AnalysisJobsComponent } from './analysis-jobs.component';
import { AnalysisJobViewDialogComponent } from './analysis-job-view-dialog.component';
import { AnalysisMoveTreeComponent } from './analysis-move-tree.component';
import { setEinkActive } from '../../core/eink';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

const CARD = 'var(--mat-sys-surface-container-low)';
const DIALOG = 'var(--mat-sys-surface-container-high)';

/**
 * Kontrast der Engine-Bewertungen (Codereview 2026-09-29, UX-015). `.line-eval` trug die Material-900-Toene
 * #1b5e20 / #b71c1c fest — fuer helle Flaechen gemacht, auf der dunklen Karte 2,2:1 bzw. 2,6:1, und der Dunkelmodus
 * ist die Vorgabe. Dieselbe Form (#2e7d32 / #c62828) stand in der Auftragsliste und im Auftrags-Dialog. Gemessen
 * werden die gekapselten Stile der Komponenten auf ihrer Flaeche, hell und dunkel.
 */
describe('Engine-Bewertungen in Theme-Farben: Analysebrett, Auftragsliste, Auftrags-Dialog (UX-015)', () => {
  let wasDark: boolean;
  let dispose: (() => void) | undefined;
  beforeEach(() => { wasDark = document.documentElement.classList.contains('dark-theme'); });
  afterEach(() => { dispose?.(); dispose = undefined; setDarkTheme(wasDark); });

  const LINES = '<div class="lines"><div class="line-row"><span class="line-eval">+0.33</span>'
    + '<span class="line-san">e4 e5</span></div><div class="line-row"><span class="line-eval neg">-1.20</span>'
    + '<span class="line-san">d4</span></div></div>';
  const cases: { name: string; cmp: unknown; surface: string; html: string }[] = [
    { name: 'Analysebrett', cmp: AnalysisEngineCardComponent, surface: CARD, html: LINES },
    { name: 'Auftragsliste', cmp: AnalysisJobsComponent, surface: CARD,
      html: LINES + '<div class="job-meta"><span class="eval">+0.33</span> <span class="eval neg">-1.20</span></div>' },
    { name: 'Auftrags-Dialog', cmp: AnalysisJobViewDialogComponent, surface: DIALOG, html: LINES },
  ];

  for (const dark of [false, true]) {
    for (const c of cases) {
      it(`${c.name}: Plus- und Minus-Bewertung erreichen 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
        setDarkTheme(dark);
        dispose = mountWithComponentStyles(c.cmp, c.html, c.surface);
        const evals = Array.from(document.querySelectorAll('.line-eval, .eval'));
        expect(evals.length).toBeGreaterThanOrEqual(2);
        for (const el of evals) {
          const ratio = textContrast(el);
          expect(ratio).withContext(`${el.className} „${el.textContent}": ${ratio.toFixed(2)}:1`)
            .toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
});

describe('Leise Texte am Analysebrett: Hinweiszeilen, Zugnummern, Klammern (d15)', () => {
  let wasDark: boolean;
  let dispose: (() => void) | undefined;
  beforeEach(() => { wasDark = document.documentElement.classList.contains('dark-theme'); });
  afterEach(() => { dispose?.(); dispose = undefined; setEinkActive(false); setDarkTheme(wasDark); });

  const cases: { name: string; cmp: unknown; html: string; sel: string }[] = [
    { name: '„Noch keine Züge“', cmp: AnalysisComponent, html: '<p class="muted">x</p>', sel: '.muted' },
    { name: '„Engine aus“', cmp: AnalysisEngineCardComponent, html: '<p class="muted">x</p>', sel: '.muted' },
    { name: 'Zugbaum', cmp: AnalysisMoveTreeComponent, sel: '.no, .gap, .paren',
      html: '<div class="tree"><div class="row"><span class="no">1</span><span class="cell gap">…</span></div>'
        + '<div class="vars"><span class="paren">(</span></div></div>' },
  ];
  for (const c of cases) {
    for (const [mode, min] of [['hell', 4.5], ['dunkel', 4.5], ['E-Ink', 7]] as const) {
      it(`${c.name} (${mode}): mindestens ${min}:1`, () => {
        setDarkTheme(mode === 'dunkel');
        setEinkActive(mode === 'E-Ink');
        dispose = mountWithComponentStyles(c.cmp, c.html, CARD);
        const els = Array.from(document.querySelectorAll(c.sel));
        expect(els.length).toBe(c.sel.split(',').length);
        for (const el of els) expect(textContrast(el)).withContext(el.className).toBeGreaterThanOrEqual(min);
      });
    }
  }
});
