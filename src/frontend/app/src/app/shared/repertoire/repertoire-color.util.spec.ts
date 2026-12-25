import {
  autoChapterColors, chapterColorsOf, readChapterColorOverrides, readRepertoireColor, resolveChapterColors, rootSideOf,
  mergeChapterColorsFromServer, setChapterColorOverride, setChapterColorSink, sideOfLastMove, storeRepertoireColor,
} from './repertoire-color.util';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('repertoire-color.util', () => {
  it('rootSideOf reads the side to move', () => {
    expect(rootSideOf(START)).toBe('w');
    expect(rootSideOf('8/8/8/8/8/8/8/8 b - - 0 1')).toBe('b');
  });

  it('sideOfLastMove: parity from the root side', () => {
    expect(sideOfLastMove(START, 0)).toBeNull();
    expect(sideOfLastMove(START, 1)).toBe('w');   // e4
    expect(sideOfLastMove(START, 2)).toBe('b');   // e4 e5
    expect(sideOfLastMove(START, 3)).toBe('w');   // e4 e5 Nf3
    expect(sideOfLastMove(START, 4)).toBe('b');   // e4 e6 d4 d5
  });

  it('autoChapterColors: majority of last-move sides per chapter', () => {
    const auto = autoChapterColors([
      { chapter: 'White', side: 'w', rootSide: 'w' },
      { chapter: 'White', side: 'b', rootSide: 'w' },   // 2:1 → Weiß
      { chapter: 'White', side: 'w', rootSide: 'w' },
      { chapter: 'Black', side: 'b', rootSide: 'w' },
      { chapter: 'Black', side: 'b', rootSide: 'w' },
    ]);
    expect(auto.get('White')).toBe('w');
    expect(auto.get('Black')).toBe('b');
  });

  it('autoChapterColors: tie falls back to the opposite of the root side', () => {
    const auto = autoChapterColors([
      { chapter: 'Caro', side: 'w', rootSide: 'w' },
      { chapter: 'Caro', side: 'b', rootSide: 'w' },   // 1:1 → Fallback = Gegenseite von Weiß = Schwarz
    ]);
    expect(auto.get('Caro')).toBe('b');
  });

  describe('overrides (localStorage)', () => {
    afterEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_42'));

    it('reads back a written override, ignoring garbage values', () => {
      setChapterColorOverride(42, 'French', 'b');
      localStorage.setItem('rookhub_rep_train_chaptercolor_42',
        JSON.stringify({ French: 'b', Bogus: 'x' }));
      const ovr = readChapterColorOverrides(42);
      expect(ovr['French']).toBe('b');
      expect(ovr['Bogus']).toBeUndefined();
    });

    it('resolveChapterColors: overrides win over auto-detection', () => {
      const auto = new Map<string, 'w' | 'b'>([['Caro', 'b'], ['Sicilian', 'w']]);
      setChapterColorOverride(42, 'Caro', 'w');
      const resolved = resolveChapterColors(42, auto);
      expect(resolved.get('Caro')).toBe('w');      // Override
      expect(resolved.get('Sicilian')).toBe('w');  // unverändert aus Auto
    });

    it('returns {} on missing / corrupt storage', () => {
      expect(readChapterColorOverrides(999)).toEqual({});
      localStorage.setItem('rookhub_rep_train_chaptercolor_42', '{not json');
      expect(readChapterColorOverrides(42)).toEqual({});
    });
  });

  // Codereview F3-016: Chessable-PGNs tragen [ChessableColor] — der Header schlägt die Heuristik.
  describe('chapterColorsOf mit [ChessableColor]', () => {
    beforeEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_77'));
    afterEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_77'));

    const line = (chapter: string, plies: number, color?: string) => ({
      headers: (color === undefined ? { Black: chapter } : { Black: chapter, ChessableColor: color }) as Record<string, string>,
      fens: [START],
      moves: new Array(plies).fill('x'),
    });

    it('nimmt die Mehrheit der Header je Kapitel, auch gegen die Heuristik', () => {
      // Alle Linien enden mit Weiß (ungerade Halbzüge) → Heuristik sagt Weiß; der Header sagt Schwarz.
      const map = chapterColorsOf(77, [
        line('French', 3, 'black'), line('French', 5, 'Black'), line('French', 7, 'white'),
      ]);
      expect(map.get('French')).toBe('b');
    });

    it('fällt ohne Header auf die Heuristik zurück', () => {
      const map = chapterColorsOf(77, [line('Sicilian', 3), line('Sicilian', 5), line('Caro', 4, 'white')]);
      expect(map.get('Sicilian')).toBe('w');   // Heuristik: letzter Halbzug Weiß
      expect(map.get('Caro')).toBe('w');       // Header, obwohl die Linie mit Schwarz endet
    });

    it('ignoriert unbekannte Header-Werte und eigene Festlegungen gewinnen weiter', () => {
      setChapterColorOverride(77, 'French', 'w');
      const map = chapterColorsOf(77, [line('French', 4, 'black'), line('Pirc', 4, '???')]);
      expect(map.get('French')).toBe('w');     // Override
      expect(map.get('Pirc')).toBe('b');       // Heuristik (letzter Halbzug Schwarz)
    });
  });
});

describe('Kapitelfarben im Konto (1.020.2)', () => {
  const KEY = 'rookhub_rep_train_chaptercolor_77';
  let sent: { repId: number; colors: Record<string, string> }[];
  beforeEach(() => { localStorage.removeItem(KEY); sent = []; setChapterColorSink((repId, colors) => sent.push({ repId, colors })); });
  afterEach(() => { localStorage.removeItem(KEY); setChapterColorSink(null); });

  it('eine Festlegung geht auch ins Konto', () => {
    setChapterColorOverride(77, 'Sizilianisch', 'b');
    expect(sent).toEqual([{ repId: 77, colors: { Sizilianisch: 'b' } }]);
  });

  it('Konto gewinnt je Kapitel; nur am Gerät Bekanntes geht hoch; nach dem Abmelden kommt alles zurück', () => {
    localStorage.setItem(KEY, JSON.stringify({ A: 'w', B: 'w' }));
    expect(mergeChapterColorsFromServer(77, { A: 'b' })).toBeTrue();
    expect(readChapterColorOverrides(77)).toEqual({ A: 'b', B: 'w' });
    expect(sent).toEqual([{ repId: 77, colors: { B: 'w' } }]);
    localStorage.removeItem(KEY);   // Abmelden räumt das Gerät
    sent = [];
    expect(mergeChapterColorsFromServer(77, { A: 'b', B: 'w' })).toBeTrue();
    expect(readChapterColorOverrides(77)).toEqual({ A: 'b', B: 'w' });
    expect(sent).toEqual([]);
    expect(mergeChapterColorsFromServer(77, { A: 'b', B: 'w' })).toBeFalse();   // nichts Neues
  });

  it('zurück auf Automatisch: gilt auf beiden Geräten, die alte Wahl kommt nicht wieder', () => {
    setChapterColorOverride(77, 'A', 'b');
    setChapterColorOverride(77, 'A', 'auto');
    expect(sent.at(-1)).toEqual({ repId: 77, colors: { A: 'auto' } });
    expect(readChapterColorOverrides(77)).toEqual({});

    // Zweites Gerät mit alter Wahl: übernimmt „auto“ und lädt nichts hoch.
    sent = [];
    localStorage.setItem(KEY, JSON.stringify({ A: 'b' }));
    expect(mergeChapterColorsFromServer(77, { A: 'auto' })).toBeTrue();
    expect(readChapterColorOverrides(77)).toEqual({});
    expect(mergeChapterColorsFromServer(77, { A: 'auto' })).toBeFalse();
    expect(mergeChapterColorsFromServer(77, null)).toBeFalse();
    expect(sent).toEqual([]);

    localStorage.removeItem(KEY);   // frisches Gerät: kein Eintrag, also keine Änderung
    expect(mergeChapterColorsFromServer(77, { A: 'auto' })).toBeFalse();
  });
});

describe('Farbe des Repertoires', () => {
  const KEYS = ['rookhub_rep_train_chaptercolor_77', 'rookhub_rep_color_77'];
  const clear = () => KEYS.forEach(k => localStorage.removeItem(k));
  beforeEach(clear);
  afterEach(clear);

  it('storeRepertoireColor: fehlend ändert nichts, auto löscht', () => {
    expect(storeRepertoireColor(77, 'b')).toBeTrue();
    expect(storeRepertoireColor(77, 'b')).toBeFalse();
    expect(storeRepertoireColor(77, undefined)).toBeFalse();
    expect(readRepertoireColor(77)).toBe('b');
    expect(storeRepertoireColor(77, null)).toBeTrue();
    expect(readRepertoireColor(77)).toBeNull();
  });

  // Rangfolge mit Repertoire-Farbe: dieselben Werte wie `Of_ChapterBeatsRepertoireBeatsDetected` am Server (1. e4 e5 2. Nf3).
  const CASES: [chapter: 'w' | 'b' | null, repertoire: 'w' | 'b' | null, header: string | null, expected: 'w' | 'b'][] = [
    [null, null, null, 'w'], [null, null, 'black', 'b'], [null, 'b', null, 'b'], [null, 'b', 'white', 'b'],
    [null, 'w', 'black', 'w'], ['w', 'b', null, 'w'], ['w', 'b', 'black', 'w'], ['b', null, 'white', 'b'],
  ];
  for (const [chapter, repertoire, header, expected] of CASES) {
    it(`Kapitel ${chapter} · Repertoire ${repertoire} · Kopf ${header} → ${expected}`, () => {
      if (chapter) setChapterColorOverride(77, 'K', chapter);
      storeRepertoireColor(77, repertoire);
      const headers: Record<string, string> = { Black: 'K', ...(header ? { ChessableColor: header } : {}) };
      expect(chapterColorsOf(77, [{ headers, fens: [START], moves: ['e4', 'e5', 'Nf3'] }]).get('K')).toBe(expected);
    });
  }
});
