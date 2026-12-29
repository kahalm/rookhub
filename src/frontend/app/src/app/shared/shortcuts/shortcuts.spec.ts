import { SHORTCUTS, available, shortcutOf } from './shortcuts';

describe('Tastenliste', () => {
  const id = (key: string, more: Partial<KeyboardEvent> = {}) => shortcutOf({ key, ...more });

  it('jede Taste hat genau eine Bedeutung', () => {
    const keys = SHORTCUTS.flatMap(s => 'own' in s ? [] : [...s.keys]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Umschalt+Pfeil steht neben Pos1/Ende und Bild↑/Bild↓', () => {
    const shift = { shiftKey: true };
    expect([id('ArrowLeft', shift), id('ArrowRight', shift), id('ArrowUp', shift), id('ArrowDown', shift)]).toEqual(['first', 'last', 'previousLine', 'nextLine']);
    expect([id('Home'), id('End'), id('PageUp'), id('PageDown')]).toEqual(['first', 'last', 'previousLine', 'nextLine']);
  });

  it('Zeichen zählen, ob mit oder ohne Umschalt; bei nichtlateinischer Tastatur hilft die Lage', () => {
    expect([id('*', { shiftKey: true }), id('?', { shiftKey: true }), id('?'), id('S', { shiftKey: true }), id('s')]).toEqual(['star', 'help', 'help', 'skip', 'skip']);
    expect([id('у', { code: 'KeyE' }), id('ö', { code: 'Semicolon' })]).toEqual(['engine', null]);
  });

  it('Strg, Alt und Cmd gehören dem Browser', () => {
    expect([id('s', { ctrlKey: true }), id('ArrowLeft', { altKey: true }), id('ArrowLeft', { metaKey: true })]).toEqual([null, null, null]);
  });

  it('available nimmt nur, was gerade geht', () => {
    expect(available([true, 'previous', 'first'], [false, 'next'])).toEqual(['previous', 'first']);
  });
});
