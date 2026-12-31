import { SharedGameComponent } from './shared-game.component';

// u1-rk-partie-brett: bei 3440 × 1440 blieb das Brett bei 760 px. Karma läuft 1 400 px breit — geprüft wird die Regel selbst.
describe('SharedGameComponent Breitbild-Stufe (u1-rk-partie-brett)', () => {
  it('ab 2400 px: Seite bis 2 560 px, Brett bis 1 080 px; darunter höchstens 760 px', () => {
    const css = ((SharedGameComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ')
      .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/--%NS%/g, '--');
    expect(css).toMatch(/@media \(min-width: 2400px\) \{ ?\.shared-page \{ ?max-width: min\(2560px, 96vw\); ?\} \.viewer \{ ?--board-max: 1080px; ?\} ?\}/);
    expect(css).toMatch(/--board-size: ?clamp\(360px, min\(.*?\), var\(--board-max, 760px\)\)/);
  });
});
