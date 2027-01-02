import { AnalysisComponent } from './analysis.component';

// Den Rahmen prüft shared-game-layout.spec.ts; hier steht nur, was allein das Analysebrett hat.
describe('AnalysisComponent Maße', () => {
  const css = ((AnalysisComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s/g, '');

  it('Stellungs-Editor: höchstens 560 px und mittig, ab 769 px nach der Fensterhöhe', () => {
    expect(css).toMatch(/\.editor-full(\[[^\]]*\])?\{display:block;width:100%;max-width:560px;margin-inline:auto/);
    expect(css).toMatch(/--ps-board-size:min\(100%,max\(20rem,(calc)?\(*100vh-17rem\)\*0?\.75\)/);
    expect(css).toMatch(/--ps-tools-size:var\(--ps-board-size\)/);
  });

  it('Zugwahl beginnt unter der Knopfzeile über dem Brett, im App-Vollbild bei 8 px', () => {
    const top = (px: number) => css.search(new RegExp(`\\.fs-row(\\[[^\\]]*\\])?\\.next-choice(\\[[^\\]]*\\])?\\{top:${px}px`));
    expect(top(28)).toBeGreaterThan(-1);
    expect(top(8)).toBeGreaterThan(top(28));
  });
});

// a1-rk-evalbar-hell: im hellen Design verschwand der weiße Teil der Bewertungsleiste auf der hellen Seite.
describe('AnalysisComponent Bewertungsleiste (a1-rk-evalbar-hell)', () => {
  const css = ((AnalysisComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s/g, '');

  it('hat einen Rahmen aus dem Umriss-Token (trägt hell und dunkel)', () => {
    const m = /\.eval-bar(?:\[[^\]]*\])?\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('border:1pxsolidvar(--mat-sys-outline)');
    expect(m![1]).toContain('box-sizing:border-box');
  });
});
