/**
 * Die Layout- und Treffertest-Specs (`tile-hit.ts`, Breiten, Media-Queries bis 900 px) setzen das Testfenster aus
 * `karma.conf.js` voraus (1400 × 900, im Karma-Rahmen gemessen 1385 × 900). Läuft der Browser kleiner — früher bei
 * `--browsers=ChromeHeadless` mit Chromes Vorgabe 800 × 600 —, fallen Dutzende Specs mit irreführenden Meldungen
 * („Ecke oben links trifft …“, „Expected '12px' to be '17px'“). Dieser Spec nennt die eigentliche Ursache.
 * Die Höhe ist großzügig: Chrome 158 in der CI zieht vom 900er-Fenster die Fensterleisten ab (gemessen 1385 × 757,
 * 1.076.1 machte master damit rot); 800 × 600 fällt trotzdem auf.
 */
describe('Testfenster', () => {
  it('hat die feste Größe aus karma.conf.js (mindestens 1300 × 700 px)', () => {
    expect([window.innerWidth >= 1300, window.innerHeight >= 700])
      .withContext(`Fenster ${window.innerWidth} × ${window.innerHeight} px — Chrome ohne --window-size gestartet? `
        + 'Launcher in karma.conf.js prüfen (SizedChromeHeadless).')
      .toEqual([true, true]);
  });
});
