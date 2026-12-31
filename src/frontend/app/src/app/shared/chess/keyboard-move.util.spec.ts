import { englishMoves, localizeSan, localizeSanText, parseKeyboardMove, pieceLettersFor } from './keyboard-move.util';
import { setSanNotation } from './san-notation';

/** Codereview F2-004: getippte Züge — literale Stellungen, literale Erwartungen. */
describe('parseKeyboardMove', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  // Weiß: Kg1, Sb1, Sf3, Ta1; Schwarz: Ke8, Bauer d5; e4-Bauer kann d5 schlagen. Beide Springer erreichen d2.
  const TWO_KNIGHTS = '4k3/8/8/3p4/4P3/5N2/8/RN4K1 w - - 0 1';
  const PROMO = '8/P6k/8/8/8/8/7K/8 w - - 0 1';
  const CASTLE = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';

  it('liest englische SAN und Koordinaten', () => {
    expect(parseKeyboardMove(START, 'Nf3')).toEqual({ orig: 'g1', dest: 'f3', needsPromotion: false } as any);
    expect(parseKeyboardMove(START, 'e4')).toEqual({ orig: 'e2', dest: 'e4', needsPromotion: false } as any);
    expect(parseKeyboardMove(START, 'g1f3')).toEqual({ orig: 'g1', dest: 'f3', needsPromotion: false } as any);
    expect(parseKeyboardMove(START, ' g1-f3 ')).toEqual({ orig: 'g1', dest: 'f3', needsPromotion: false } as any);
    expect(parseKeyboardMove(START, 'Ng1-f3')).toEqual({ orig: 'g1', dest: 'f3', needsPromotion: false } as any);
  });

  it('versteht deutsche/kroatische und ungarische Figurenbuchstaben je Sprache', () => {
    expect(parseKeyboardMove(START, 'Sf3', 'de')?.orig).toBe('g1');
    expect(parseKeyboardMove(START, 'Sf3', 'hr')?.orig).toBe('g1');
    expect(parseKeyboardMove(START, 'Hf3', 'hu')?.orig).toBe('g1');
    expect(parseKeyboardMove(START, 'Sf3', 'en')).toBeNull();   // englisch gibt es kein S
    // Ungarisch heißt B der Turm: in CASTLE zieht „Bb1" den Turm a1, nicht einen Läufer.
    expect(parseKeyboardMove(CASTLE, 'Bb1', 'hu')).toEqual({ orig: 'a1', dest: 'b1', needsPromotion: false } as any);
    expect(parseKeyboardMove(CASTLE, 'Bb1', 'en')).toBeNull();  // englisch: kein Läufer da
    expect(pieceLettersFor('de-AT')['D']).toBe('Q');
    expect(pieceLettersFor('fr')['D']).toBeUndefined();
  });

  it('Schlagzeichen und Schachzeichen sind egal', () => {
    expect(parseKeyboardMove(TWO_KNIGHTS, 'exd5')).toEqual({ orig: 'e4', dest: 'd5', needsPromotion: false } as any);
    expect(parseKeyboardMove(TWO_KNIGHTS, 'ed5')).toEqual({ orig: 'e4', dest: 'd5', needsPromotion: false } as any);
    expect(parseKeyboardMove(TWO_KNIGHTS, 'e4xd5+')).toEqual({ orig: 'e4', dest: 'd5', needsPromotion: false } as any);
  });

  it('mehrdeutig ist null — mit Zusatz oder Koordinaten eindeutig', () => {
    expect(parseKeyboardMove(TWO_KNIGHTS, 'Nd2')).toBeNull();
    expect(parseKeyboardMove(TWO_KNIGHTS, 'Nbd2')).toEqual({ orig: 'b1', dest: 'd2', needsPromotion: false } as any);
    expect(parseKeyboardMove(TWO_KNIGHTS, 'Sfd2', 'de')).toEqual({ orig: 'f3', dest: 'd2', needsPromotion: false } as any);
    expect(parseKeyboardMove(TWO_KNIGHTS, 'f3d2')).toEqual({ orig: 'f3', dest: 'd2', needsPromotion: false } as any);
  });

  it('Rochade in allen üblichen Schreibweisen', () => {
    expect(parseKeyboardMove(CASTLE, 'O-O')).toEqual({ orig: 'e1', dest: 'g1', needsPromotion: false } as any);
    expect(parseKeyboardMove(CASTLE, '0-0')).toEqual({ orig: 'e1', dest: 'g1', needsPromotion: false } as any);
    expect(parseKeyboardMove(CASTLE, '0-0-0')).toEqual({ orig: 'e1', dest: 'c1', needsPromotion: false } as any);
    expect(parseKeyboardMove(CASTLE, 'e1g1')).toEqual({ orig: 'e1', dest: 'g1', needsPromotion: false } as any);
  });

  it('Umwandlung: mit Figur fertig, ohne Figur fragt die Auswahl', () => {
    expect(parseKeyboardMove(PROMO, 'a8=Q')).toEqual({ orig: 'a7', dest: 'a8', promotion: 'q', needsPromotion: false });
    expect(parseKeyboardMove(PROMO, 'a8N')).toEqual({ orig: 'a7', dest: 'a8', promotion: 'n', needsPromotion: false });
    expect(parseKeyboardMove(PROMO, 'a8=S', 'de')).toEqual({ orig: 'a7', dest: 'a8', promotion: 'n', needsPromotion: false });
    expect(parseKeyboardMove(PROMO, 'a7a8r')).toEqual({ orig: 'a7', dest: 'a8', promotion: 'r', needsPromotion: false });
    expect(parseKeyboardMove(PROMO, 'a8')).toEqual({ orig: 'a7', dest: 'a8', needsPromotion: true } as any);
    expect(parseKeyboardMove(PROMO, 'a7a8')).toEqual({ orig: 'a7', dest: 'a8', needsPromotion: true } as any);
    expect(parseKeyboardMove(PROMO, 'a8=K')).toBeNull();
  });

  it('illegal, unlesbar oder leer ist null — auch der Null-Zug', () => {
    expect(parseKeyboardMove(START, 'e5')).toBeNull();
    expect(parseKeyboardMove(START, 'e2e5')).toBeNull();
    expect(parseKeyboardMove(START, 'e2e4q')).toBeNull();      // keine Umwandlung
    expect(parseKeyboardMove(START, 'Bg1f3')).toBeNull();      // Figur passt nicht zum Zug
    expect(parseKeyboardMove(START, '--')).toBeNull();
    expect(parseKeyboardMove(START, 'Xf3')).toBeNull();
    expect(parseKeyboardMove(START, '   ')).toBeNull();
    expect(parseKeyboardMove('kein fen', 'e4')).toBeNull();
    expect(parseKeyboardMove('8/8/8/8/8/8/8/8 w - - 0 1', 'e4')).toBeNull();   // Info-Diagramm ohne Könige
  });
});

/** Anzeige in der Oberflächensprache — die Gegenrichtung zur Eingabe. */
describe('localizeSan', () => {
  it('schreibt deutsch/kroatisch S L T D, ungarisch H F B V, sonst englisch', () => {
    expect(['Nf3', 'Bb5', 'Rxe1+', 'Qd8#', 'Ke2', 'O-O', 'exd5', 'e8=Q'].map(s => localizeSan(s, 'de')))
      .toEqual(['Sf3', 'Lb5', 'Txe1+', 'Dd8#', 'Ke2', 'O-O', 'exd5', 'e8=D']);
    expect(localizeSan('Nbd2', 'hr')).toBe('Sbd2');
    expect(['Nf3', 'Bb5', 'Rd1', 'Qh5', 'b8=N'].map(s => localizeSan(s, 'hu'))).toEqual(['Hf3', 'Fb5', 'Bd1', 'Vh5', 'b8=H']);
    expect(localizeSan('Nf3', 'en')).toBe('Nf3');
    expect(localizeSan('Nf3', 'fr')).toBe('Nf3');
    expect(localizeSan('Nf3', null)).toBe('Nf3');
  });
});

// UI-Sweep 2026-10-11 (r2-rg-notation): ganze Zugfolgen als Text.
describe('localizeSanText', () => {
  it('übersetzt jedes Wort, Zugnummern bleiben', () => {
    expect(localizeSanText('1. e4 e5 2. Nf3 Nc6 3. Bb5 ...', 'de')).toBe('1. e4 e5 2. Sf3 Sc6 3. Lb5 ...');
    expect(localizeSanText('12.Nf3 a6 13.Qxd8+', 'de')).toBe('12.Sf3 a6 13.Dxd8+');
    expect(localizeSanText('5…Nc6 6.O-O', 'hr')).toBe('5…Sc6 6.O-O');
    expect(localizeSanText('1. e4 e5 2. Nf3', 'en')).toBe('1. e4 e5 2. Nf3');
    expect(localizeSanText('', 'de')).toBe('');
  });

  // Saisonbericht 2026-11-29: jedes Wort mit Q/R/B/N + a–h/1–8/x wurde umgestellt („Bauer" → „Lauer").
  it('Prosa: Wörter und Bezeichnungen bleiben stehen', () => {
    for (const w of ['Bauer', 'Nach', 'Remis', 'Restbedenkzeit', 'Bennet', 'R4', 'Bauernzug', 'Brett', 'Qualität', 'Nb', 'Ra', 'B12'])
      expect(localizeSanText(w, 'de')).withContext(w).toBe(w);
    expect(localizeSanText('Der Bauer auf e5 stand nach R4 bei Remis, Bennet hatte wenig Restbedenkzeit.', 'de'))
      .toBe('Der Bauer auf e5 stand nach R4 bei Remis, Bennet hatte wenig Restbedenkzeit.');
  });

  it('Prosa: echte Züge mit Nummer, Klammer, Satzzeichen, Rochade und Umwandlung', () => {
    expect(localizeSanText('Nach 12.Nf3 Bxd5 13.Rxd5 stand Weiß besser.', 'de')).toBe('Nach 12.Sf3 Lxd5 13.Txd5 stand Weiß besser.');
    expect(localizeSanText('Stark war (23.Nxg6) statt des Partiezugs.', 'de')).toBe('Stark war (23.Sxg6) statt des Partiezugs.');
    expect(localizeSanText('…mit 31...Qc1+ und Dauerschach.', 'de')).toBe('…mit 31...Dc1+ und Dauerschach.');
    expect(localizeSanText('Nbd7, R1e2 und exd5!? — dann O-O bzw. 14.O-O-O.', 'de')).toBe('Sbd7, T1e2 und exd5!? — dann O-O bzw. 14.O-O-O.');
    expect(localizeSanText('Nach e8=Q+ oder 40.e8=N# ist es vorbei.', 'de')).toBe('Nach e8=D+ oder 40.e8=S# ist es vorbei.');
    expect(localizeSanText('12...Qxd5+ ist erzwungen; 5…Nc6 auch.', 'de')).toBe('12...Dxd5+ ist erzwungen; 5…Sc6 auch.');
    expect(localizeSanText('„Bb5“ und [Ng5]', 'de')).toBe('„Lb5“ und [Sg5]');
    expect(localizeSanText('Rxd5 (Turm)', 'hu')).toBe('Bxd5 (Turm)');
  });

  it('U+2060 vor gefährdeten Wörtern bleibt erhalten und stört Züge nicht', () => {
    expect(localizeSanText('Der \u2060Bauer, \u2060R4 und \u2060Nach 12.Nf3', 'de')).toBe('Der \u2060Bauer, \u2060R4 und \u2060Nach 12.Sf3');
    expect(localizeSanText('\u2060Bxd5', 'de')).toBe('\u2060Lxd5');
  });
});

/** Zugschreibweise: Figurensymbole und Englisch neben „wie die Sprache". */
describe('Zugschreibweise', () => {
  afterEach(() => setSanNotation('language'));

  it('Figurensymbole: alle fünf Figuren samt König und Umwandlung, in jeder Sprache gleich', () => {
    for (const lang of ['de', 'hu', 'en', null]) {
      expect(['Ke2', 'Qd8#', 'Rxe1+', 'Bb5', 'Nbd2', 'e8=Q+', 'exd5', 'O-O-O'].map(s => localizeSan(s, lang, 'figurine')))
        .toEqual(['♔e2', '♕d8#', '♖xe1+', '♗b5', '♘bd2', 'e8=♕+', 'exd5', 'O-O-O']);
    }
  });

  it('Figurensymbole im Text: nur vollständige Züge, Prosa bleibt', () => {
    expect(localizeSanText('1. e4 e5 2. Nf3 Nc6 3. Ke2', 'de', 'figurine')).toBe('1. e4 e5 2. ♘f3 ♘c6 3. ♔e2');
    expect(localizeSanText('40.e8=N# und Kxe2.', 'de', 'figurine')).toBe('40.e8=♘# und ♔xe2.');
    for (const w of ['Bauer', 'Remis', 'R4', 'König', 'Kb', 'K.o.', 'O-O'])
      expect(localizeSanText(w, 'de', 'figurine')).withContext(w).toBe(w);
  });

  it('getippte Zugfolge wird englisch', () => {
    expect(englishMoves('1. e4 e5 2. Sf3 Lc5 3.Dxf7+ Sbd7 e8=D Txa8D', 'de')).toBe('1. e4 e5 2. Nf3 Bc5 3.Qxf7+ Nbd7 e8=Q Rxa8Q');
    expect(englishMoves('Nf3 O-O 1-0', 'de')).toBe('Nf3 O-O 1-0');
    expect(englishMoves('♘f3', 'de')).toBe('Nf3');
    expect(englishMoves('Be1 Fc4 Hf3', 'hu')).toBe('Re1 Bc4 Nf3');
    expect(englishMoves('Bc4 Hf3', 'hu', 'english')).toBe('Bc4 Nf3');
    expect(englishMoves('Der Bauer', 'de')).toBe('Der Bauer');
  });

  it('Englisch lässt alles stehen', () => {
    expect(localizeSan('Nf3', 'de', 'english')).toBe('Nf3');
    expect(localizeSanText('12.Nf3 e8=Q', 'hu', 'english')).toBe('12.Nf3 e8=Q');
  });

  it('ohne dritten Parameter gilt die Einstellung; die Eingabe liest sie nicht', () => {
    setSanNotation('figurine');
    expect(localizeSan('Nf3', 'de')).toBe('♘f3');
    expect(localizeSanText('2. Nf3', 'de')).toBe('2. ♘f3');
    expect(pieceLettersFor('de')['S']).toBe('N');
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(parseKeyboardMove(start, 'Sf3', 'de')?.orig).toBe('g1');
  });
});
