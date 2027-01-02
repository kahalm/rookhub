import { ChosenKeys, KeyChange, SHORTCUTS, applyChosenKeys, available, changeKey, isFirstKey, isShortcut, keysOf, parseChosenKeys, pressedKey, shortcutOf } from './shortcuts';

describe('Tastenliste', () => {
  const id = (key: string, more: Partial<KeyboardEvent> = {}) => shortcutOf({ key, ...more });

  it('jede Taste hat genau eine Bedeutung', () => {
    const keys = SHORTCUTS.flatMap(s => 'own' in s ? [] : [...s.keys]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Bewertungen auf w, eigene Variante löschen auf Entf', () => {
    expect([id('w'), id('Delete')]).toEqual(['evals', 'removeLine']);
    expect(['z', 'x', '1', '2', '3', 'o'].map(k => id(k))).toEqual(['split', 'pin', 'tabMoves', 'tabReview', 'tabLookup', 'customize']);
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

describe('Eigene Tasten', () => {
  const id = (key: string, more: Partial<KeyboardEvent> = {}) => shortcutOf({ key, ...more });
  const applied = (c: KeyChange): ChosenKeys => { if (c.kind === 'blocked') throw new Error('belegt'); applyChosenKeys(c.next); return c.next; };
  beforeEach(() => applyChosenKeys({}));
  afterEach(() => applyChosenKeys({}));

  it('ersetzt die Vorgabe, die zusätzliche Taste bleibt', () => {
    expect(applied(changeKey('first', 'g'))).toEqual({ first: 'g' });
    expect([id('g'), id('Home'), id('ArrowLeft', { shiftKey: true })]).toEqual(['first', 'first', null]);
    expect(applied(changeKey('first', 'Shift+ArrowLeft'))).withContext('Vorgabe steht nicht im Speicher').toEqual({});
  });

  it('belegt: tauscht mit der anderen Aktion', () => {
    const c = changeKey('hint', 's');
    expect(c).toEqual({ kind: 'swap', next: { hint: 's', skip: 'h' }, other: 'skip', gets: 'h' });
    applied(c);
    expect([id('s'), id('h')]).toEqual(['hint', 'skip']);
    expect(applied(changeKey('hint', 'h'))).withContext('zurück').toEqual({});
  });

  it('eine zusätzliche Taste nimmt der anderen Aktion nur diese', () => {
    const c = changeKey('hint', 'Enter');
    expect(c).toEqual({ kind: 'extra', next: { hint: 'Enter' }, other: 'advance', gets: ' ' });
    applied(c);
    expect([id('Enter'), keysOf('advance')]).toEqual(['hint', [' ']]);
  });

  it('Tasten einzelner Seiten: im Training darf dieselbe etwas anderes tun, sonst nicht', () => {
    const p = { key: 'p' };
    expect([shortcutOf(p), isShortcut(p, 'privateTry'), isShortcut({ ...p, ctrlKey: true }, 'privateTry')]).toEqual(['pause', true, false]);
    expect(changeKey('photo', 'p').kind).toBe('free');
    expect(changeKey('star', 'f').kind).toBe('swap');
    expect(changeKey('star', 'p').kind).withContext('gehört zwei Aktionen').toBe('blocked');
  });

  it('nach jeder Änderung hat jede Aktion eine Taste und keine zwei dieselbe', () => {
    for (const a of SHORTCUTS) for (const b of SHORTCUTS) {
      applyChosenKeys({});
      const c = changeKey(a.id, b.keys[0]);
      if (c.kind === 'blocked') continue;
      applied(c);
      expect(keysOf(a.id)[0]).withContext(a.id + ' ← ' + b.id).toBe(b.keys[0]);
      expect(SHORTCUTS.filter(s => !keysOf(s.id).length).map(s => s.id)).withContext(a.id + ' ← ' + b.id).toEqual([]);
      const shared = SHORTCUTS.flatMap(s => 'own' in s ? [] : [...keysOf(s.id)]);
      expect(new Set(shared).size).withContext(a.id + ' ← ' + b.id).toBe(shared.length);
    }
  });

  it('isFirstKey lässt Enter den Knöpfen', () => {
    expect([isFirstKey({ key: ' ' }, 'advance'), isFirstKey({ key: 'Enter' }, 'advance')]).toEqual([true, false]);
  });

  it('beim Einstellen: Umschalt allein wartet, Esc, Tab, F-Tasten und Strg gehen nicht', () => {
    const p = (key: string, more: KeyboardEventInit = {}) => pressedKey(new KeyboardEvent('keydown', { key, ...more }));
    expect([p('Shift'), p('Escape'), p('Tab'), p('F5'), p('s', { ctrlKey: true })]).toEqual([null, 'unusable', 'unusable', 'unusable', 'unusable']);
    expect([p('ArrowUp', { shiftKey: true }), p('Ö')]).toEqual([{ key: 'Shift+ArrowUp' }, { key: 'ö' }]);
  });

  it('Gespeichertes: Unbekanntes und Unbrauchbares zählt nicht', () => {
    expect(parseChosenKeys({ hint: 't', skip: 'Tab', gibtsNicht: 'x', pause: 7, star: '*' })).toEqual({ hint: 't' });
    expect(parseChosenKeys('kaputt')).toEqual({});
  });
});
