import { TrainingLessonComponent } from './training-lesson.component';

/** d15-rk-trainerstunde-zusammenfassung-zeilenlaenge: höchstens ~75 Zeichen je Zeile (DESIGN 4.6). */
describe('TrainingLessonComponent Gestaltung', () => {
  it('die Zusammenfassung bricht nach 75 Zeichen um', () => {
    const css = (TrainingLessonComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.summary[^{]*\{[^}]*max-width: 75ch/);
  });
});
