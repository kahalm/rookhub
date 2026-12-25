import { showAccountView } from '@rh/core/account-view';

// Gilt für ALLE Specs dieser Oberfläche: „Als Nutzer ansehen“ tauscht den `localStorage` des Fensters aus. Ein Test, der die
// Ansicht offen lässt, gäbe dem nächsten (die Reihenfolge ist zufällig) sonst den Bereich des angesehenen Kontos.
afterEach(() => { showAccountView(null); });

describe('Ansicht nach jedem Test zurückgesetzt', () => {
  for (const n of [1, 2]) {
    it(`der Gerätespeicher gilt wieder (${n})`, () => {
      expect(window.localStorage).toBeInstanceOf(Storage);
      expect(showAccountView('device')).toBeTrue();
      expect(window.localStorage instanceof Storage).toBeFalse();
    });
  }
});
