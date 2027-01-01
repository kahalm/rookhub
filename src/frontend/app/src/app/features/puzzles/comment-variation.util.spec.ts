import { Chess } from 'chess.js';
import { extractSanTokens, resolveVariation, buildCommentSegments, splitBranches, nullMoveFen } from './comment-variation.util';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('comment-variation.util', () => {
  it('extractSanTokens: liest nur die reinen Züge (ohne Zugnummern)', () => {
    expect(extractSanTokens('Besser war 2.Nf3 und dann 2...Nc6.')).toEqual(['Nf3', 'Nc6']);
    expect(extractSanTokens('… 2…Kc7 …')).toEqual(['Kc7']);   // typografisches Ellipsis
    expect(extractSanTokens('kein Zug hier')).toEqual([]);
  });

  it('„+-“ am Zugende ist eine Bewertung, kein Schach (Buch-Puzzle 35188, 0.825.1)', () => {
    expect(extractSanTokens('But not 2...Qxf2+?? 3.Kxf2 Nd3+ 4.Ke3 Nxc1 5.Rxc1+- .'))
      .toEqual(['Qxf2+', 'Kxf2', 'Nd3+', 'Ke3', 'Nxc1', 'Rxc1']);
    expect(extractSanTokens('12.Nf3+= und 13.Bc4+/- sowie 14.Qh5+')).toEqual(['Nf3', 'Bc4', 'Qh5+']);
    // Im Segment bleibt die Bewertung als Text hinter dem Zug.
    const segs = buildCommentSegments('Danach 2.Nf3+- klar.', START, ['e2e4', 'e7e5']);
    expect(segs.find(x => x.move)?.move).toBe('2.Nf3');
    expect(segs.map(x => x.move ?? x.text).join('')).toBe('Danach 2.Nf3+- klar.');
  });

  it('Bewertungszeichen direkt am Zug (+-, -+, +=, =+, ±, ∓, !?, ?!) bleiben Text, der Zug wird erkannt', () => {
    for (const sym of ['+-', '-+', '+=', '=+', '±', '∓', '!?', '?!', '+/-', '-/+']) {
      expect(extractSanTokens(`2.Nf3${sym} und 3.Qg5`)).withContext(sym).toEqual(['Nf3', 'Qg5']);
      const segs = buildCommentSegments(`Danach 2.Nf3${sym}`, START, ['e2e4', 'e7e5']);
      expect(segs.find(x => x.move)?.move).withContext(sym).toBe('2.Nf3');
    }
    // Schach plus Bewertung ohne führendes -/=/ bleibt Schach („+-+“ o. Ä. ist mehrdeutig und wird als Bewertung gelesen).
    for (const sym of ['±', '∓', '!?', '?!', '!', '??']) {
      expect(extractSanTokens(`3.Qg5+${sym}`)).withContext(sym).toEqual(['Qg5+']);
    }
  });

  // Woodpecker Exercise 245 (Buch-Puzzle 35104, gemeldet 2026-11-23): „3...Ref8 4.Qg5+-“ ist die äußere Variante
  // hinter 3.Qb5 (PGN: 3.Qb5 (3.Qd3) (3.Qd1) 3...Ref8 4.Qg5) — 4.Qg5 geht von d1 nicht und blieb Text.
  it('Rückkehr in die äußere Variante nach eingeschobenen Alternativen („C. 3.Qd1 3...Ref8 4.Qg5+-“)', () => {
    const fen = '4rr1k/1ppb3p/2q1n1p1/p7/3b4/1BP1B3/PP3PP1/2KR1Q1R w - - 0 1';
    const line = 'd1d4 e6d4 h1h7 h8h7 f1h1 h7g7 e3h6 g7f6 h1h4 f6e5 h4d4'.split(' ');
    const text = 'Forcing mate, but not obligatory to see since the alternative is easy enough: 2.Bxd4+ Rf6 and White is '
      + 'winning if the queen hurries towards h6 with a threat along the way. There are three ways: A. 3.Qb5 B. 3.Qd3 and '
      + 'C. 3.Qd1 3...Ref8 4.Qg5+-';
    const segs = buildCommentSegments(text, fen, line);
    const moves = segs.filter(x => x.move);
    expect(moves.map(x => x.move)).toEqual(['2.Bxd4+', 'Rf6', '3.Qb5', '3.Qd3', '3.Qd1', '3...Ref8', '4.Qg5']);
    const qg5 = moves[moves.length - 1];
    expect(qg5.from).toBe('b5');
    expect(qg5.to).toBe('g5');
    expect(qg5.fen?.split(' ')[0]).toBe('5r1k/1ppb3p/2q2rp1/p5Q1/3B4/1BP5/PP3PP1/2K4R');
    expect(segs.map(x => x.move ?? x.text).join('')).toBe(text);
  });

  // Buch-Aufgabe 85366 (gemeldet 2026-12-24): PGN 4.Rh8+ Kg7 (4...Ke7 5.Re8#) 5.Rg8# — „Kg7“ fiel als Erwähnung weg,
  // „5.Rg8“ stand danach hinter 4...Ke7.
  it('flachgeklopfte Alternative ohne Signalwort: „4.Rh8+ Kg7 4...Ke7 5.Re8 5.Rg8“', () => {
    const fen = '8/5r1k/3b4/6KN/6R1/8/8/8 w - - 0 1';
    const line = 'h5f6 h7g7 g5f5 g7f8 g4g8 f8e7 g8e8'.split(' ');
    const text = '1...Rxf6 2.Kxf6 . We already know that this is a win, since we are about to trap the king in the wrong '
      + 'corner with 3.Rg6. 1...Kh8 2.Rh4+ Kg7 3.Rh7+ Kf8 4.Rh8+ Kg7 4...Ke7 5.Re8 5.Rg8 .';
    const segs = buildCommentSegments(text, fen, line, { anchor: 2 });
    const tail = segs.filter(x => x.move).slice(-5);
    expect(tail.map(x => x.move)).toEqual(['4.Rh8+', 'Kg7', '4...Ke7', '5.Re8', '5.Rg8']);
    const [, kg7, ke7, re8, rg8] = tail;
    expect([kg7.from, kg7.to]).toEqual(['f8', 'g7']);
    expect([ke7.from, ke7.to]).toEqual(['f8', 'e7']);
    expect(rg8.fen!.split(' ')[0]).toBe('6R1/5rk1/3b1N2/6K1/8/8/8/8');
    expect(new Chess(re8.fen!).isCheckmate()).toBeTrue();
    expect(new Chess(rg8.fen!).isCheckmate()).toBeTrue();
    expect(segs.map(x => x.move ?? x.text).join('')).toBe(text.replace(/ (?=[.,)](?!\.))/g, ''));
  });

  it('flachgeklopfte Alternative in der eigenen Zugzählung des Buchs („54.Rh8+ Kg7 54...Ke7 55.Re8“)', () => {
    const line = 'h5f6 h7g7 g5f5 g7f8 g4g8 f8e7 g8e8'.split(' ');
    const segs = buildCommentSegments('51...Kh8 52.Rh4+ Kg7 53.Rh7+ Kf8 54.Rh8+ Kg7 54...Ke7 55.Re8 .',
      '8/5r1k/3b4/6KN/6R1/8/8/8 w - - 0 1', line, { anchor: 2 });
    const [kg7, ke7, re8] = segs.filter(x => x.move).slice(-3);
    expect([kg7.move, ke7.move, re8.move]).toEqual(['Kg7', '54...Ke7', '55.Re8']);
    expect([ke7.from, ke7.to]).toEqual(['f8', 'e7']);
    expect(new Chess(re8.fen!).isCheckmate()).toBeTrue();
  });

  it('Prosa vor dem numerlosen Zug: er bleibt eine Erwähnung', () => {
    expect(extractSanTokens('2.Nf3 Nc6 preventing Bb5 3.Bc4')).toEqual(['Nf3', 'Nc6', 'Bc4']);
  });

  it('resolveVariation: findet die Hauptlinien-Stellung, aus der die Folge legal ist', () => {
    // Hauptlinie 1.e4 e5 → nach e5 (Weiß am Zug, Vollzug 2) sind Nf3 (Weiß) + Nc6 (Schwarz) legal.
    const steps = resolveVariation(START, ['e2e4', 'e7e5'], ['Nf3', 'Nc6']);
    expect(steps.map(s => s.san)).toEqual(['Nf3', 'Nc6']);
    expect(steps[0].from).toBe('g1');
    expect(steps[0].to).toBe('f3');
    expect(steps[1].from).toBe('b8');
    expect(steps[1].to).toBe('c6');
    // FEN nach Nf3 hat den Springer auf f3 und Schwarz am Zug.
    expect(steps[0].fen.split(' ')[1]).toBe('b');
  });

  it('resolveVariation: illegaler Zug bricht den Präfix ab', () => {
    // Nf3 legal, dann „Kd4" (illegal) → nur der erste Schritt zählt.
    const steps = resolveVariation(START, ['e2e4', 'e7e5'], ['Nf3', 'Kd4']);
    expect(steps.map(s => s.san)).toEqual(['Nf3']);
  });

  it('resolveVariation: nirgends spielbar → leer', () => {
    expect(resolveVariation(START, ['e2e4', 'e7e5'], ['Kd4'])).toEqual([]);
  });

  it('buildCommentSegments: kein Leerzeichen zwischen Zug und Komma, Auslassungspunkte bleiben', () => {
    const join = (t: string) => buildCommentSegments(t, START, ['e2e4', 'e7e5']).map(s => s.move ?? s.text).join('');
    expect(join('Auch 2.Nf3 , dann 2...Nc6 .')).toBe('Auch 2.Nf3, dann 2...Nc6.');
    expect(join('Auch 2.Nf3 ... und mehr')).toBe('Auch 2.Nf3 ... und mehr');
  });

  it('buildCommentSegments: klickbare Zug-Chips + Text; nicht spielbare Züge bleiben Text', () => {
    const segs = buildCommentSegments('Besser war 2.Nf3 dann 2...Nc6.', START, ['e2e4', 'e7e5']);
    // Reihenfolge: Text, Zug, Text, Zug, Text
    expect(segs[0].text).toBe('Besser war ');
    expect(segs[1].move).toBe('2.Nf3');
    expect(segs[1].fen).toBeTruthy();
    expect(segs[1].from).toBe('g1');
    expect(segs[2].text).toBe(' dann ');
    expect(segs[3].move).toBe('2...Nc6');
    expect(segs[4].text).toBe('.');

    // Nicht spielbarer „Zug" bleibt Text (kein move-Segment).
    const segs2 = buildCommentSegments('Nicht Kd4 spielbar.', START, ['e2e4', 'e7e5']);
    expect(segs2.every(s => !s.move)).toBeTrue();
    expect(segs2.map(s => s.text).join('')).toBe('Nicht Kd4 spielbar.');
  });

  it('splitBranches: teilt an Zugnummer-Rücksprüngen (das „2. 39" ist ein neuer Zweig)', () => {
    // Zweig A endet bei Zug 43; „40.b5" springt zurück → neuer Zweig B.
    expect(splitBranches('39...d4 40.Kf4 43.h4 a4 . White wins after 40.b5 a3'))
      .toEqual([['d4', 'Kf4', 'h4', 'a4'], ['b5', 'a3']]);
    // Ein einzelner durchgehender Zweig bleibt einer.
    expect(splitBranches('2.Nf3 Nc6 3.Bb5')).toEqual([['Nf3', 'Nc6', 'Bb5']]);
  });

  it('buildCommentSegments: ein zweiter, unabhängiger Zweig wird ebenfalls klickbar', () => {
    // Flach würde „2.Bc4" als Fortsetzung nach 3.Nxe5 illegal (Schwarz am Zug) und ginge als Text verloren.
    const segs = buildCommentSegments('2.Nf3 Nc6 3.Nxe5 sonst 2.Bc4.', START, ['e2e4', 'e7e5']);
    const moves = segs.filter(s => s.move).map(s => s.move);
    expect(moves).toEqual(['2.Nf3', 'Nc6', '3.Nxe5', '2.Bc4']);
    // Der Zweig-B-Zug hat eine echte Vorschau-Stellung.
    const bc4 = segs.find(s => s.move === '2.Bc4')!;
    expect(bc4.fen).toBeTruthy();
    expect(bc4.from).toBe('f1');
    expect(bc4.to).toBe('c4');
  });

  it('deutsche Notation (D/T/L/S) wird erkannt und normalisiert', () => {
    // Sf3 = Nf3, Sc6 = Nc6.
    const segs = buildCommentSegments('Besser 2.Sf3 Sc6.', START, ['e2e4', 'e7e5']);
    const moves = segs.filter(s => s.move);
    expect(moves.map(s => s.move)).toEqual(['2.Sf3', 'Sc6']);   // Chip zeigt den Original-Wortlaut
    expect(moves[0].from).toBe('g1');
    expect(moves[0].to).toBe('f3');
    // Deutsche Umwandlung a8=D → a8=Q.
    const promo = resolveVariation('8/P7/8/8/8/8/8/k6K w - - 0 1', [], ['a8=D']);
    expect(promo.map(s => s.san)).toEqual(['a8=D']);
    expect(promo[0].fen.split(' ')[0]).toContain('Q');   // Dame steht auf dem Brett
  });

  it('Alternativen („c5, oder a5") sind getrennte Zweige, KEINE Weiß-dann-Schwarz-Folge', () => {
    expect(splitBranches('a move like c5, or a5 as neither')).toEqual([['c5'], ['a5']]);

    // Weiß am Zug, Bauern a4+c4 (plus schwarzer a7-Bauer, der die alte Fehl-Deutung erlaubte).
    const fen = '7k/p7/8/8/P1P5/8/8/7K w - - 0 1';
    const segs = buildCommentSegments('… nach einem Zug wie c5, oder a5 …', fen, []);
    const c5 = segs.find(s => s.move === 'c5')!;
    const a5 = segs.find(s => s.move === 'a5')!;
    expect(c5.from).toBe('c4');
    expect(a5.from).toBe('a4');   // Weißzug a4–a5 (NICHT der schwarze a7-Bauer)
  });

  it('Feldangaben („auf d6", „on d6", „e5-Feld") sind keine Züge', () => {
    const main = ['e2e4', 'e7e5'];
    const chips = (t: string) => buildCommentSegments(t, START, main).filter(s => s.move).map(s => s.move);
    for (const t of ['Der Springer auf d6 stört nicht.', 'The knight on d6 is strong.', 'Das e5-Feld ist schwach.',
      'the d6 square', 'Der d6-Bauer bleibt rückständig.', 'Über d5 kommt der Springer auf f4.']) {
      expect(chips(t)).withContext(t).toEqual([]);
      expect(buildCommentSegments(t, START, main).map(s => s.move ?? s.text).join('')).withContext(t).toBe(t);
    }
    expect(extractSanTokens('Springer auf d6, danach d5')).toEqual(['d5']);
    // Züge bleiben Züge: ohne Präposition, mit Zugnummer, und nach „nach" (= „nach dem Zug").
    expect(chips('Schwarz spielt d6.')).toEqual(['d6']);
    expect(chips('Auf 2.d4 folgt exd4.')).toEqual(['2.d4', 'exd4']);
    expect(chips('nach d4 steht Weiß gut')).toEqual(['d4']);
  });

  it('Komma vor nummeriertem Zug ist Fortsetzung, kein Zweig-Bruch', () => {
    expect(splitBranches('40.b5 a3, 41.b6 a2')).toEqual([['b5', 'a3', 'b6', 'a2']]);
  });

  it('ILLEGALE Diagramm-FEN (Chessable-Muster ohne König): kein Wurf, alles bleibt Text', () => {
    // Echte Info-Linie „📝64" aus Buch 16 (Stellung ohne Könige) samt Original-Kommentar. chess.js
    // verwirft die FEN — der Kommentar MUSS trotzdem als Text herauskommen (vorher warf der Parser
    // in den commentBlocks-Getter und riss die halbe Solver-Ansicht mit).
    const fen = 'rn6/pp6/1P6/8/Q7/8/8/8 w - - 0 1';
    const text = 'If the rook captures the queen, 1...Rxa7 2.bxa7 comes with a double threat of 3.a8=Q and 3.axb8=Q .';
    const segs = buildCommentSegments(text, fen, []);
    expect(segs.every(s => !s.move)).toBeTrue();          // nichts klickbar (nicht validierbar)
    expect(segs.map(s => s.text).join('')).toBe(text);    // aber der volle Text ist da
    expect(resolveVariation(fen, [], ['Rxa7', 'bxa7'])).toEqual([]);
  });
});

describe('comment-variation.util — echte Chessable-Linie (Kurs 128648, oid 20733162)', () => {
  // Hauptlinie + Kommentare, wie der RookHub-Import sie ab Pipeline 19 speichert. Die Soll-Stellungen
  // sind Chessables EIGENE data-fen je klickbarem Variantenzug (aus der Kursseite mitgeschnitten).
  const MAIN = ('e2e4 e7e6 g1f3 d7d5 e4e5 c7c5 b2b4 c5b4 a2a3 b4a3 c1a3 f8a3 b1a3 g8e7 a3b5 e8g8 b5a7 c8d7')
    .split(' ');
  // chess.js und Chessable setzen das En-passant-Feld unterschiedlich; verglichen wird ohne es.
  const noEp = (fen: string | undefined) => { const f = (fen ?? '').split(' '); f[3] = '-'; return f.join(' '); };
  const moves = (text: string) => buildCommentSegments(text, START, MAIN).filter(s => s.move);

  it('Varianten zu 3.e5: alle Züge klickbar, Stellungen wie auf Chessable', () => {
    const text = '3.Nc3 Nf6 4.e5 Nfd7 5.d4 werden wir in einem späteren Kapitel der Steinitz Variante sehen. '
      + '3.exd5 exd5 4.d4 geht über in die Abtauschvariante, mit der wir uns später beschäftigen werden. '
      + '3.d3 ist hier in der Zugfolge 2.d3 d5 3.Nf3 analysiert.';
    const m = moves(text);
    expect(m.map(s => s.move)).toEqual(
      ['3.Nc3', 'Nf6', '4.e5', 'Nfd7', '5.d4', '3.exd5', 'exd5', '4.d4', '3.d3', '2.d3', 'd5', '3.Nf3']);
    expect(m.map(s => noEp(s.fen))).toEqual([
      'rnbqkbnr/ppp2ppp/4p3/3p4/4P3/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 1 3',
      'rnbqkb1r/ppp2ppp/4pn2/3p4/4P3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 2 4',
      'rnbqkb1r/ppp2ppp/4pn2/3pP3/8/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 0 4',
      'rnbqkb1r/pppn1ppp/4p3/3pP3/8/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 1 5',
      'rnbqkb1r/pppn1ppp/4p3/3pP3/3P4/2N2N2/PPP2PPP/R1BQKB1R b KQkq - 0 5',
      'rnbqkbnr/ppp2ppp/4p3/3P4/8/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 3',
      'rnbqkbnr/ppp2ppp/8/3p4/8/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 4',
      'rnbqkbnr/ppp2ppp/8/3p4/3P4/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 4',
      'rnbqkbnr/ppp2ppp/4p3/3p4/4P3/3P1N2/PPP2PPP/RNBQKB1R b KQkq - 0 3',
      'rnbqkbnr/pppp1ppp/4p3/8/4P3/3P4/PPP2PPP/RNBQKBNR b KQkq - 0 2',
      'rnbqkbnr/ppp2ppp/4p3/3p4/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 0 3',
      'rnbqkbnr/ppp2ppp/4p3/3p4/4P3/3P1N2/PPP2PPP/RNBQKB1R b KQkq - 1 3',
    ]);
  });

  it('Variante zu 4.b4: nach dem Verweis „2.Sf3" wird „4.c3 … 5.d4" an Zug 4 aufgelöst', () => {
    const text = 'Dieses Gambit ist die einzige unabhängige Variante, die nach 2.Sf3 entstehen kann. '
      + '4.c3 ist ein viel besserer Zug, aber führt auch nur zu einer Transposition: '
      + '4...Nc6 5.d4 würde zur Vorstoßvariante überleiten, die wir uns später in eigenen Kapiteln anschauen werden.';
    const m = moves(text);
    expect(m.map(s => s.move)).toEqual(['2.Sf3', '4.c3', '4...Nc6', '5.d4']);
    expect(m.map(s => noEp(s.fen))).toEqual([
      'rnbqkbnr/pppp1ppp/4p3/8/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',   // Hauptzug 2.Nf3 (deutsch „Sf3")
      'rnbqkbnr/pp3ppp/4p3/2ppP3/8/2P2N2/PP1P1PPP/RNBQKB1R b KQkq - 0 4',
      'r1bqkbnr/pp3ppp/2n1p3/2ppP3/8/2P2N2/PP1P1PPP/RNBQKB1R w KQkq - 1 5',
      'r1bqkbnr/pp3ppp/2n1p3/2ppP3/3P4/2P2N2/PP3PPP/RNBQKB1R b KQkq - 0 5',
    ]);
  });

  it('Einleitung: „2.d4" ist wie auf Chessable klickbar', () => {
    const m = moves('Es gibt sicher nichts weniger kritisches als wenn unser Gegner nicht ausnutzt, dass er 2.d4 spielen kann.');
    expect(m.map(s => s.move)).toEqual(['2.d4']);
    expect(noEp(m[0].fen)).toBe(noEp('rnbqkbnr/pppp1ppp/4p3/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq d3 0 2'));
  });

  it('„Springer auf d6" ist eine Feldangabe, kein klickbarer Zug', () => {
    const t = 'Wir haben keine Angst vor dem Springer auf d6, denn wir werden mit unserem typischen ...f7-f6-Hebel immer das Zentrum sprengen können.';
    expect(moves(t)).toEqual([]);
  });

  it('die Zweigbildung selbst bleibt unverändert (Folge mit Nummernlücke ist EIN Zweig)', () => {
    expect(splitBranches('nach 2.Sf3 kann 4.c3 4...Sc6 5.d4')).toEqual([['Sf3', 'c3', 'Sc6', 'd4']]);
  });

  it('Vorwärts-Sprung außerhalb der Hauptlinie wird nicht geraten', () => {
    // Hauptlinie nur 1.e4 e5: „9.Lb5" hat keine Stellung → bleibt Text, auch wenn Lb5 anderswo ginge.
    const segs = buildCommentSegments('erst 2.Sf3 und später 9.Lb5', START, ['e2e4', 'e7e5']);
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual(['2.Sf3']);
    expect(segs.map(s => s.move ?? s.text).join('')).toBe('erst 2.Sf3 und später 9.Lb5');
  });

  it('Vorwärts-Sprung, dessen Rest an seiner Stellung illegal ist, bleibt Text', () => {
    // „4.Dh5" ist nach 3...c5 kein legaler Zug (Läufer/Bauern im Weg) → kein Chip.
    const m = moves('nach 2.Sf3 wäre 4.Dh5 Unsinn');
    expect(m.map(s => s.move)).toEqual(['2.Sf3']);
  });
});

describe('comment-variation.util — in Prosa ERWÄHNTER Zug (Kurs 421, oid 73000259)', () => {
  // Echte Linie „Mapuranga vs. Dehtiarov" samt Kommentar, wie importiert. Nach 70…c6 waere „Rd5+"
  // der Halbzug 140 — den beansprucht „71.Rc3+" selbst, also ist Rd5+ nur erwaehnt („Preventing
  // Rd5+ runs into mate!"). Frueher haengte der Parser Rd5+ an die Variante; danach war Schwarz am
  // Zug, 71.Rc3+ wurde illegal, und die Mattfuehrung blieb unklickbar (gemeldet 2026-09-18).
  const FEN = '8/2p5/5Kp1/2k4p/5R1n/2R2P1r/8/8 b - - 0 68';
  const MAIN = 'c5d5 c3d3 d5c5 f6e6 h3h1 d3d5 c5c6 f4c4 c6b6 e6d7'.split(' ');
  const TEXT = '70...c6 Preventing Rd5+ runs into mate! 71.Rc3+ Kb5 72.Rb3+ Kc5 73.Rbb4!! '
    + 'Do your puzzles and you can find incredible mating patterns!';

  it('setzt die Variante bei 71.Rc3+ fort und laesst die Erwaehnung Text', () => {
    const segs = buildCommentSegments(TEXT, FEN, MAIN);
    expect(segs.filter(s => s.move).map(s => s.move))
      .toEqual(['70...c6', '71.Rc3+', 'Kb5', '72.Rb3+', 'Kc5', '73.Rbb4']);
    // Rd5+ bleibt im Fliesstext stehen (nicht klickbar), der Wortlaut aendert sich nicht.
    expect(segs.filter(s => s.text).map(s => s.text).join('')).toContain('Preventing Rd5+ runs into mate!');
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('die Vorschau endet in der Mattstellung nach 73.Rbb4', () => {
    const last = buildCommentSegments(TEXT, FEN, MAIN).filter(s => s.move).at(-1);
    expect(last?.fen?.split(' ')[0]).toBe('8/8/2p1K1p1/2k4p/1R3R1n/5P1r/8/8');
  });

  it('ohne widersprechende Zugnummer bleibt ein numerloser Zug klickbar', () => {
    // „besser war Rd5+" ohne folgende Nummer: nichts widerlegt ihn → weiterhin ein Chip.
    const segs = buildCommentSegments('70...c6 besser war Rd5+', FEN, MAIN);
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual(['70...c6', 'Rd5+']);
  });
});

describe('comment-variation.util — lange Prosa-Variante (Kurs 421, oid 73000260)', () => {
  // Echte Linie „Alhassadi vs. Shirov": Der Kommentar zum Partiezug 36.g4 zeigt die Alternative
  // 36.Nxe5+ samt kompletter Widerlegung. Mittendrin steht „Mistake. g4 was best." — das nackte g4
  // ist der PARTIEzug (eine Erwaehnung), keine Fortsetzung; frueher hing es an der Variante und
  // riss sie nach dem ersten Zug ab. Alle 15 Zuege der Variante sind ab dem Anker legal.
  const FEN = '1n4k1/p3bB2/7p/2p1p1p1/2N5/2P3P1/PP1N1P2/6K1 b - - 0 35';
  const MAIN = 'g8f7 g3g4 b8d7 g1g2 d7f6 g2f3 f7e6 d2e4 f6d5 e4g3 d5f4 f3e4'.split(' ');
  const TEXT = "Making the e7 bishop miserable and preventing Black's counterplay. 36.Nxe5+? Mistake. g4 was best. "
    + '36...Ke6 37.Nec4 h5!! Black creates a far away passer and this way enough counterplay is created. '
    + '38.Kg2 Nd7 39.Kf3 Nf6 40.Ne3 Bd6 41.Kg2 Be7 42.a3 Nd5 43.Nec4 White didn\'t even try further as the '
    + 'progression is much harder having the h pawn ready to promote once you leave. Another heads up for a +2600 player!';

  it('macht die ganze Widerlegung klickbar, das erwaehnte g4 bleibt Text', () => {
    const segs = buildCommentSegments(TEXT, FEN, MAIN);
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual([
      '36.Nxe5+', '36...Ke6', '37.Nec4', 'h5', '38.Kg2', 'Nd7', '39.Kf3', 'Nf6',
      '40.Ne3', 'Bd6', '41.Kg2', 'Be7', '42.a3', 'Nd5', '43.Nec4',
    ]);
    expect(segs.filter(s => s.text).map(s => s.text).join('')).toContain('Mistake. g4 was best.');
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('die Vorschau des letzten Zuges steht in der Endstellung der Variante', () => {
    const last = buildCommentSegments(TEXT, FEN, MAIN).filter(s => s.move).at(-1);
    expect(last?.fen?.split(' ')[0]).toBe('8/p3b3/4k3/2pn2pp/2N5/P1P3P1/1P1N1PK1/8');
  });
});

describe('comment-variation.util — mehrdeutiger Zug (Kurs Lifetime Repertoires KID Part 2, gemeldet 2026-09-23)', () => {
  // ----- Mehrdeutige Züge (gemeldet 2026-09-23) -----
  //
  // Kurs „Lifetime Repertoires: King's Indian Defense - Part 2", Linie „Fianchetto Variation: 7.d5 e6
  // 8.O-O with 9.Ng5 #6": nach 15…Sc6 stehen Springer auf c3 UND c5, beide können nach e4. Der
  // Kommentar zu 16.Dxd6 sagt „16.Ne4 is a better try …" — ohne Angabe, welcher. An Zug 16 war der Zug
  // damit nicht spielbar, und der Resolver suchte weiter, bis er eine Stellung fand, in der „Ne4" geht:
  // 1.d4 Sf6 2.c4 — Schwarz' Springer von f6. Ein Klick zeigte also Zug 2 statt Zug 16.

  /** Die Hauptlinie der gemeldeten Linie bis 16.Dxd6 als UCI. */
  function kidLine(): string[] {
    const c = new Chess();
    const sans = 'd4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 c5 d5 e6 O-O Re8 Ng5 exd5 Bxd5 Nxd5 Qxd5 Re7 '
      + 'Nge4 Be6 Qd3 h6 Nxc5 Bh3 Rd1 Nc6 Qxd6';
    return sans.split(' ').map(san => {
      const m = c.move(san);
      return m.from + m.to + (m.promotion ?? '');
    });
  }

  it('springt mit einem nummerierten Zug NIE an eine andere Stelle der Partie', () => {
    const segs = buildCommentSegments(
      '16.Ne4 is a better try, although we have full compensation after Bf5.', START, kidLine());

    // Mehrdeutig, und der Rest („Bf5" geht nach beiden) entscheidet nicht → kein Klick, statt zu raten.
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual([]);
    // Vor allem: keine Vorschau aus der Eröffnung (1.d4 Sf6 2.c4 Se4).
    expect(segs.some(s => s.fen?.startsWith('rnbqkb1r/pppppppp/8/8/2PPn3'))).toBeFalse();
  });

  it('löst einen mehrdeutigen Zug auf, wenn die Folge es entscheidet', () => {
    // Nach 16.S3e4 steht der Springer auf c5 noch und kann 17.Sxb7 spielen; nach 16.S5e4 nicht mehr.
    const segs = buildCommentSegments('16.Ne4 Bf5 17.Nxb7', START, kidLine());

    const moves = segs.filter(s => s.move);
    expect(moves.map(s => s.move)).toEqual(['16.Ne4', 'Bf5', '17.Nxb7']);
    expect(moves[0].from).toBe('c3');
    expect(moves[0].to).toBe('e4');
    expect(moves[2].from).toBe('c5');
  });

  it('eine eindeutig geschriebene Fassung desselben Zugs geht wie immer', () => {
    const segs = buildCommentSegments('16.N3e4 is a better try.', START, kidLine());

    expect(segs.find(s => s.move)?.from).toBe('c3');
  });

  it('liest numerlose Züge nach einer Zugnummer als Alternativen DIESES Zuges', () => {
    // Alle drei sind Züge von Weiß anstelle von 16.Dxd6 — nicht irgendwo in der Partie.
    const moves = buildCommentSegments('16.Rd2, Bf4 or Bg5', START, kidLine()).filter(s => s.move);

    expect(moves.map(s => [s.move, s.from, s.to])).toEqual([
      ['16.Rd2', 'd1', 'd2'], ['Bf4', 'c1', 'f4'], ['Bg5', 'c1', 'g5'],
    ]);
  });

  it('liest einen numerlosen Zug hinter einer Zugnummer als Fortsetzung, wenn nur das passt', () => {
    // „after Bf5" gehört hinter 16.Td2 (Schwarz am Zug), nicht zu 10…Lf5 in der Eröffnung.
    const moves = buildCommentSegments('16.Rd2 is fine, after Bf5 17.e4', START, kidLine()).filter(s => s.move);

    expect(moves.map(s => [s.move, s.from, s.to])).toEqual([
      ['16.Rd2', 'd1', 'd2'], ['Bf5', 'h3', 'f5'], ['17.e4', 'e2', 'e4'],
    ]);
  });
});

describe('comment-variation.util — nummerierter Zweig setzt eine Untervariante fort (Woodpecker, Aufgabe 345, gemeldet 2026-11-12)', () => {
  const FEN = '5r2/6k1/p1r3p1/5PQ1/2q1PN2/1p6/P6P/5R1K w - - 0 1';
  const UCIS = ['f5f6', 'f8f6', 'f4h5', 'g7h7', 'h5f6', 'h7g7', 'f6h5', 'g7h7', 'g5e7', 'h7h6', 'h5g3'];
  const TEXT = 'No better is 2...Kh8 3.Qh6+ Kg8 4.Qg7# \u2714 Black had to play 2...Kf7 3.Rxf6+ Rxf6 4.Qxf6+ Ke8. '
    + 'Without rooks, he threatens both 5...bxa2 and a lot of checks. The trick is to take on g6, defend the '
    + 'f1-square and the e4-pawn with check, and then take on b3: 5.Qxg6+ \u2714 Kd8 6.Qf6+ Kc7 7.Qf4+ Kb7 8.axb3+-';
  const segs = buildCommentSegments(TEXT, FEN, UCIS);
  const move = (m: string) => segs.find(s => s.move === m);

  it('„5.Qxg6+" steht hinter 4…Ke8, nicht in der Partie (dort stünde der König auf h7)', () => {
    const ke8 = move('Ke8')!;
    const c = new Chess(ke8.fen!);
    const mv = c.move('Qxg6+');
    expect(move('5.Qxg6+')!.fen).toBe(c.fen());
    expect(mv.from).toBe('f6');
    expect(move('5.Qxg6+')!.fen).toContain('4k3');   // schwarzer König auf e8
  });

  it('die ganze Fortsetzung bis 8.axb3 ist klickbar und endet mit dem König auf b7', () => {
    for (const m of ['Kd8', '6.Qf6+', 'Kc7', '7.Qf4+', 'Kb7', '8.axb3']) expect(move(m)).withContext(m).toBeTruthy();
    expect(move('8.axb3')!.fen!.split(' ')[0]).toBe('8/1k6/p7/7N/2q1PQ2/1P6/7P/7K');
  });

  it('die erwähnte Drohung „5...bxa2" bleibt Text; der Text bleibt vollständig', () => {
    expect(move('5...bxa2')).toBeUndefined();
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('eine Zugnummer, die keine Untervariante erreicht hat, bleibt an der Hauptlinie', () => {
    // „2...Kf7" ist Alternative zum Partiezug 2…Kh7 — die erste Untervariante begann genau dort.
    const kf7 = move('2...Kf7')!;
    const c = new Chess(FEN);
    for (const san of ['f6+', 'Rfxf6', 'Nh5+', 'Kf7']) c.move(san);
    expect(kf7.fen).toBe(c.fen());
  });

  it('nach einer eingeschobenen Nebenvariante geht es am Ende der ÄUSSEREN weiter', () => {
    // PGN-Schachtelung als Prosa: 1.e4 e5 2.Nf3 (2.Nc3 Nf6 3.f4) 2...Nc6 — „2...Nc6" gehört hinter 2.Nf3
    // (Zweig-Ende), nicht hinter 2.Nc3 (dort ist der Halbzug mit Nf6 schon vergeben). Partie: 1.d4 d5 2.c4 e6.
    const s2 = buildCommentSegments('Or 1.e4 e5 2.Nf3 2.Nc3 Nf6 3.f4 2...Nc6 3.Bb5', START, ['d2d4', 'd7d5', 'c2c4', 'e7e6']);
    const c = new Chess();
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) c.move(san);
    expect(s2.find(x => x.move === '2...Nc6')!.fen).toBe(c.fen());
    c.move('Bb5');
    expect(s2.find(x => x.move === '3.Bb5')!.fen).toBe(c.fen());
  });
});

describe('comment-variation.util — „Qd5/g4" ist Kurzschrift, kein Bauernzug (Buch-Aufgabe 35965, gemeldet 2026-11-12)', () => {
  it('das Feld hinter dem Schrägstrich bleibt Text; zwei Bauernzüge „c5/a5" bleiben Züge', () => {
    expect(extractSanTokens('with Rfe1 and Qd5/g4. B 1...Qa5 2.Ng5!+–')).toEqual(['Rfe1', 'Qd5', 'Qa5', 'Ng5']);
    expect(extractSanTokens('entweder c5/a5')).toEqual(['c5', 'a5']);
  });

  it('die Variante danach steht wieder an ihrer Zugnummer in der Partie', () => {
    const FEN = 'rn2kb1r/pp1n1pp1/4p3/5q2/2PpNB1p/5Q1P/PP2BPP1/R4RK1 w kq - 0 1';
    const UCIS = ['e2d3', 'f5h5', 'e4f6', 'g7f6', 'f3b7'];
    const segs = buildCommentSegments('White has a winning attack with Rfe1 and Qd5/g4. B 1...Qa5 2.Ng5!+– Double threat.', FEN, UCIS);
    const c = new Chess(FEN);
    c.move('Bd3'); c.move('Qa5');
    expect(segs.find(s => s.move === '1...Qa5')!.fen).toBe(c.fen());
    c.move('Ng5');
    expect(segs.find(s => s.move === '2.Ng5')!.fen).toBe(c.fen());
  });
});

describe('comment-variation.util — Feld-Aufzählung „on g5 or e4" ist Ortsangabe (Buch-Aufgabe 35167, gemeldet 2026-11-18)', () => {
  // Capablanca – Tennenwurzel, New York 1911. Der Kommentar ist die aus dem PGN geklopfte Schachtelung
  // 2...Bc8 3.f5 dxe4 (3...Bxg5 4.Qh5+) 4.Bc4+ Be6 5.Qxh7 … — „4.Bc4+" setzt 3...dxe4 fort.
  const FEN = 'r2qrnk1/1b2bppp/pp6/2ppN1B1/3PnP2/2PB1N1Q/PP4PP/4RRK1 w - - 0 1';
  const UCIS = ['e5f7', 'g8f7', 'e1e4', 'd5e4', 'd3c4', 'b7d5', 'h3f5', 'f7g8', 'c4d5', 'g8h8', 'f3e5'];
  const TEXT = 'Tennenwurzel played 2...Bc8 ✔ and Capablanca had several ways to win. The easiest is 3.f5, '
    + 'when Black still can\'t take on g5 or e4, and other moves are just losing. 3...dxe4 3...Bxg5 4.Qh5++- and '
    + 'White picks up almost everything. 4.Bc4+ Be6 5.Qxh7! Not the only winning move, but the prettiest and '
    + 'strongest. 5...Nxh7 6.Ne5+ Kg8 7.Bxe6+ Kh8 8.Ng6#';
  const ALL = ['2...Bc8', '3.f5', '3...dxe4', '3...Bxg5', '4.Qh5+', '4.Bc4+', 'Be6', '5.Qxh7', '5...Nxh7', '6.Ne5+',
    'Kg8', '7.Bxe6+', 'Kh8', '8.Ng6#'];
  const segs = buildCommentSegments(TEXT, FEN, UCIS);
  const move = (m: string) => segs.find(s => s.move === m);

  it('alle 14 Züge sind klickbar, die Felder „g5" und „e4" bleiben Text', () => {
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual(ALL);
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('„3...dxe4" hängt an 3.f5 — das „or" zwischen den Feldern trennt keinen Zweig', () => {
    expect(splitBranches(TEXT)).toEqual([
      ['Bc8', 'f5', 'dxe4'],
      ['Bxg5', 'Qh5+'],
      ['Bc4+', 'Be6', 'Qxh7', 'Nxh7', 'Ne5+', 'Kg8', 'Bxe6+', 'Kh8', 'Ng6#'],
    ]);
    const c = new Chess(move('3.f5')!.fen!);
    c.move('dxe4');
    expect(move('3...dxe4')!.fen).toBe(c.fen());
  });

  it('„4.Bc4+" steht hinter 3...dxe4 (Bauer e4, Läufer e7), nicht hinter 3...Bxg5', () => {
    const c = new Chess(move('3...dxe4')!.fen!);
    c.move('Bc4+');
    expect(move('4.Bc4+')!.fen).toBe(c.fen());
    expect(move('4.Bc4+')!.fen!.split(' ')[0]).toBe('r1bqrn2/4bkpp/pp6/2p2PB1/2BPp3/2P2N1Q/PP4PP/5RK1');
    expect(new Chess(move('4.Bc4+')!.fen!).isCheck()).toBeTrue();
    // Die eingeschobene Nebenvariante bleibt an 3.f5 hängen.
    const side = new Chess(move('3.f5')!.fen!);
    side.move('Bxg5'); side.move('Qh5+');
    expect(move('4.Qh5+')!.fen).toBe(side.fen());
  });

  it('die Variante endet matt nach 8.Ng6#', () => {
    const end = new Chess(move('8.Ng6#')!.fen!);
    expect(end.isCheckmate()).toBeTrue();
    expect(move('8.Ng6#')!.fen!.split(' ')[0]).toBe('r2qr2k/4b1pn/pp2B1N1/2p2PB1/3Pp3/2P5/PP4PP/5RK1');
  });

  it('Aufzählungen hinter einer Präposition sind keine Züge (englisch und deutsch)', () => {
    for (const t of ['✔ either immediately, or after capturing on a8, e7 or e4.', 'Black can\'t take on g5 or e4.',
      'Schwarz kann weder auf g5 oder e4 nehmen.', 'Nach dem Schlagen auf a8, e7 und e4 ist es aus.',
      'The squares e4, d5, and c6 are weak.', 'Der Springer kommt von f3 bzw. d2.']) {
      expect(extractSanTokens(t)).withContext(t).toEqual([]);
    }
    // Hinter der Aufzählung geht die Variante als EIN Zweig weiter.
    expect(splitBranches('3.f5 when Black can\'t take on g5 or e4. dxe4 4.Bc4+')).toEqual([['f5', 'dxe4', 'Bc4+']]);
  });

  it('Komma OHNE Liste dahinter bleibt ein Zug; „oder" zwischen ZÜGEN trennt weiter', () => {
    expect(extractSanTokens('With the pawn on e5, e4 is a strong move.')).toEqual(['e4']);
    expect(extractSanTokens('Der Bauer steht auf e5, d4 gewinnt.')).toEqual(['d4']);
    expect(splitBranches('ein Zug wie c5, oder a5')).toEqual([['c5'], ['a5']]);
    expect(splitBranches('3.f5 or 3.Bc4')).toEqual([['f5'], ['Bc4']]);
  });
});

describe('comment-variation.util — Prosa mit Feld-Aufzählung vor einem nummerierten Zug (Bestandsprüfung 2026-11-18)', () => {
  // Solange das zweite Feld einer Aufzählung als (unspielbarer) Bauernzug gelesen wurde, riss es die Folge an
  // dieser Stelle zufällig ab. Ohne Regel (c) in branches() hingen die erwähnten Pläne davor und die
  // nummerierte Variante danach an EINER gemeinsam erratenen Stellung — an der Zugnummer vorbei.
  const board = (fen: string) => fen.split(' ')[0];
  const moveNo = (fen: string) => fen.split(' ')[1] + fen.split(' ')[5];

  it('erwähnter Plan („...Nf6-g4") + Aufzählung: die Variante danach steht an IHRER Zugnummer (Aufgabe 119938)', () => {
    const ucis = ('d2d4 g8f6 g1f3 e7e6 e2e3 b7b6 f1d3 c8b7 e1g1 f8e7 c2c4 e8g8 b2b3 d7d5 c1b2 b8d7 d1e2 a7a6 f1d1 f6e4 '
      + 'f3e1 f7f5 f2f3 e7d6 f3e4 f5e4 d3c2 d8g5 b1d2 d7f6').split(' ');
    const text = 'A very strong move, preparing ...Nf6-g4 to which White does not have a satisfactory defence despite '
      + 'having an extra piece. Black’s pawns on d5 and e4 are the key as they restrict the mobility of White’s '
      + 'forces. It is possible that White expected 14...Qh4? 15.g3 but not 15.h3?? Qg3 followed by...Qh2# 15...Qh3 '
      + 'threatening to double rooks.';
    const segs = buildCommentSegments(text, START, ucis);
    const qh4 = segs.find(s => s.move === '14...Qh4')!;
    expect(moveNo(qh4.fen!)).toBe('w15');
    expect(board(qh4.fen!)).toBe('r4rk1/1bpn2pp/pp1bp3/3p4/2PPp2q/1P2P3/PBB1Q1PP/RN1RN1K1');
    expect(board(segs.find(s => s.move === '15.g3')!.fen!)).toBe('r4rk1/1bpn2pp/pp1bp3/3p4/2PPp2q/1P2P1P1/PBB1Q2P/RN1RN1K1');
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(text);
  });

  it('erwähnter Zug („with Qf3 on the next move") hinter der Aufzählung reißt die Variante nicht mit (Aufgabe 101243)', () => {
    const fen = 'rnb1kbnr/1p3ppp/p3p3/2q5/2NN1B2/3B4/P1P3PP/R2Q1R1K b kq - 0 14';
    const segs = buildCommentSegments('An ultra-important move, securing a decent advantage after the double attack on b7 and '
      + 'f7 with Qf3 on the next move. For example, 17...Be5 18.Qf3! Nf6 19.Bxb7. White is much better.',
      fen, ['c5d4', 'c4d6', 'd4d6', 'f4d6', 'f8d6', 'd3e4']);
    for (const m of ['17...Be5', '18.Qf3', 'Nf6', '19.Bxb7']) expect(segs.find(s => s.move === m)).withContext(m).toBeTruthy();
    expect(moveNo(segs.find(s => s.move === '18.Qf3')!.fen!)).toBe('b18');
    expect(board(segs.find(s => s.move === '19.Bxb7')!.fen!)).toBe('rnb1k2r/1B3ppp/p3pn2/4b3/8/5Q2/P1P3PP/R4R1K');
  });

  it('weiterzählende Nummer, die NICHT fortsetzt: „5...Be7 … 6.g3 … 6...Be5" gehört in die Partie', () => {
    // Nach 5...Be7 ginge 6...Be5 nicht — der Läufer steht in der Partie auf d6.
    const segs = buildCommentSegments('Not 5...Be7. The knight heads via a6 to c5 or c7. The immediate 6.g3 runs into 6...Be5.',
      START, ['d2d4', 'e7e6', 'c2c4', 'b7b6', 'a2a3', 'c8b7', 'b1c3', 'g8f6', 'd4d5', 'f8d6']);
    expect(board(segs.find(s => s.move === '6.g3')!.fen!)).toBe('rn1qk2r/pbpp1ppp/1p1bpn2/3P4/2P5/P1N3P1/1P2PP1P/R1BQKBNR');
    expect(board(segs.find(s => s.move === '6...Be5')!.fen!)).toBe('rn1qk2r/pbpp1ppp/1p2pn2/3Pb3/2P5/P1N3P1/1P2PP1P/R1BQKBNR');
  });

  it('eigene Zugzählung des Buchs: die Folge über die Aufzählung hinweg bleibt EIN Zweig (Aufgabe 51332)', () => {
    // Start-FEN zählt ab 1, der Kommentar ab 11 — „12.Qd3+" findet seine Stellung nur als Fortsetzung von 11...Kg6.
    const fen = 'rnbqr1k1/ppp1bppp/4p3/3pP3/3P3P/2NB1N2/PPP2PP1/R2QK2R b KQkq - 0 1';
    const text = '11...Kg6 would be hopeless here; the formation comprising rook on h1 and pawns on h4 and e5 is a '
      + 'formidable weapon against it, e.g. 12.Qd3+ f5 13.h5+ Kxg5 14.Qg3+ Kh6 15.Qg6#.';
    const segs = buildCommentSegments(text, fen, 'c7c5 d3h7 g8h7 f3g5 h7g8 d1h5 e7g5 h4g5 g8f8 g5g6 f8e7 g6f7'.split(' '));
    expect(segs.filter(s => s.move).map(s => s.move))
      .toEqual(['11...Kg6', '12.Qd3+', 'f5', '13.h5+', 'Kxg5', '14.Qg3+', 'Kh6', '15.Qg6#']);
    expect(new Chess(segs.find(s => s.move === '15.Qg6#')!.fen!).isCheckmate()).toBeTrue();
  });
});

describe('comment-variation.util — Antwort hinter einem Komma, Buch zählt die Partiezüge (Buch-Aufgabe 34900, gemeldet 2026-11-18)', () => {
  // „The Woodpecker Method", Exercise 41: die Aufgaben-FEN beginnt bei Zug 1, der Kommentar zitiert die Partie mit
  // IHREN Zugnummern („36.Nxf7+ … was played in the game, but Black had Rxf7 37.g6 …"). Klickbar war nur
  // „36.Nxf7+": das Komma trennt „Rxf7 …" als eigenen Zweig ab (Aufzählungs-Regel), und weil die 36 außerhalb der
  // Linie liegt, bekam dieser Zweig keinen Rahmen — er suchte die ganze Linie ab und fand die Antwort auf den eben
  // gezeigten Zug nirgends. Jetzt ist die per Suche gefundene Stellung von 36.Nxf7+ der Ort, an dem es weitergeht.
  const FEN = '3k4/p1p2prr/1p5N/3PRPP1/b1P5/4B3/P4K2/8 w - - 0 1';
  const UCIS = ['f5f6', 'g7g6', 'e3f4'];
  const TEXT = '36.Nxf7+?! looks like a combination and was played in the game, but Black had Rxf7 37.g6 Rxf5+! '
    + '38.Rxf5 Rg7 when he collects the g-pawn with a draw. The key in this exercise is to avoid this line! '
    + 'Instead normal moves give two points.';
  const board = (fen: string) => fen.split(' ')[0];
  const chips = (t: string, fen = FEN, ucis = UCIS) =>
    buildCommentSegments(t, fen, ucis).filter(s => s.move).map(s => [s.move, board(s.fen!)]);

  it('alle sechs Züge sind klickbar, als EINE Folge ab der Ausgangsstellung', () => {
    expect(splitBranches(TEXT)).toEqual([['Nxf7+'], ['Rxf7', 'g6', 'Rxf5+', 'Rxf5', 'Rg7']]);
    expect(chips(TEXT)).toEqual([
      ['36.Nxf7+', '3k4/p1p2Nrr/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
      ['Rxf7', '3k4/p1p2r1r/1p6/3PRPP1/b1P5/4B3/P4K2/8'],     // Antwort auf Nxf7+: Turm f7, kein Springer mehr
      ['37.g6', '3k4/p1p2r1r/1p4P1/3PRP2/b1P5/4B3/P4K2/8'],
      ['Rxf5+', '3k4/p1p4r/1p4P1/3PRr2/b1P5/4B3/P4K2/8'],
      ['38.Rxf5', '3k4/p1p4r/1p4P1/3P1R2/b1P5/4B3/P4K2/8'],
      ['Rg7', '3k4/p1p3r1/1p4P1/3P1R2/b1P5/4B3/P4K2/8'],
    ]);
    // Der volle Wortlaut bleibt erhalten.
    expect(buildCommentSegments(TEXT, FEN, UCIS).map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('der Rahmen zählt mit: eine Zugnummer, die nicht zur Fortsetzung passt, wird nicht als Fortsetzung gespielt', () => {
    // Hinter 36.Nxf7+ wäre Rxf7 Halbzug 71 und der nächste weiße Zug „37." — „38.g6" passt nicht dazu. Ohne die
    // Prüfung spielte Weiß nach Rxf7 einfach g6 und zeigte es unter der Nummer 38 (Bestandsprüfung, Aufgabe 91401:
    // dort zog SCHWARZ „36.Nc4"). „38.g6" liegt außerhalb der Linie und bleibt Text.
    expect(chips('36.Nxf7+ loses, Rxf7 38.g6 was the idea.')).toEqual([
      ['36.Nxf7+', '3k4/p1p2Nrr/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
      ['Rxf7', '3k4/p1p2r1r/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
    ]);
  });

  it('Aufzählungen bleiben Aufzählungen (die Komma-Regel selbst ist unverändert)', () => {
    expect(splitBranches('16.Ne4, Nd5 or Bf4 17.Rd1')).toEqual([['Ne4'], ['Nd5'], ['Bf4', 'Rd1']]);
    expect(splitBranches('16.Rd2, Bf4 or Bg5')).toEqual([['Rd2'], ['Bf4'], ['Bg5']]);
    expect(splitBranches('c5, a5, Kd4')).toEqual([['c5'], ['a5'], ['Kd4']]);
  });

  it('Zugnummer außerhalb der Linie: der gefundene Ort gilt auch für den numerlosen Zweig danach', () => {
    // Fortsetzung OHNE spätere Nummer: „Rxf7" antwortet auf den per Suche gefundenen 36.Nxf7+.
    expect(chips('36.Nxf7+ is bad, Rxf7 wins a piece.')).toEqual([
      ['36.Nxf7+', '3k4/p1p2Nrr/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
      ['Rxf7', '3k4/p1p2r1r/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
    ]);
    // Alternative: „37.Nf5" geht erst nach 1.f6 Rg6 (vorher steht dort der eigene Bauer) — „Kf3" ist die
    // Alternative in DIESER Stellung (Bauer f6, Turm g6), nicht in der Ausgangsstellung, wo Kf3 auch ginge.
    expect(chips('37.Nf5 or Kf3 was possible.')).toEqual([
      ['37.Nf5', '3k4/p1p2p1r/1p3Pr1/3PRNP1/b1P5/4B3/P4K2/8'],
      ['Kf3', '3k4/p1p2p1r/1p3PrN/3PR1P1/b1P5/4BK2/P7/8'],
    ]);
  });

  it('der gesuchte Ort ist ein Angebot: passt der numerlose Zug dort nicht, gilt die freie Suche wie bisher', () => {
    // „Rg6" geht weder anstelle von 36.Nxf7+ noch als Antwort darauf (Schwarz steht im Schach), wohl aber in der
    // Linie nach 1.f6 — dort stand der Zug schon vor dem Fix, und dort bleibt er.
    expect(chips('36.Nxf7+ is bad, whereas Rg6 defends.')).toEqual([
      ['36.Nxf7+', '3k4/p1p2Nrr/1p6/3PRPP1/b1P5/4B3/P4K2/8'],
      ['Rg6', '3k4/p1p2p1r/1p3PrN/3PR1P1/b1P5/4B3/P4K2/8'],
    ]);
  });
});

describe('comment-variation.util — numerloser Zug vor seiner ausdrücklichen Alternative „Ke8 or 2...Nd5" (Buch-Aufgabe 35205, gemeldet 2026-11-18)', () => {
  // „The Woodpecker Method", Exercise 346 (Capablanca – Glicco). Der Kommentar ist eine flachgeklopfte Schachtelung:
  // 1...Kxf7 2.Qb3+ Ke8 (2...Nd5 3.exd5 … 6.Nxe5+-) 3.Qe6+ Qe7 4.Qxe7#. „2...Nd5" beansprucht den Halbzug von „Ke8" —
  // als die ANDERE Antwort („or"), nicht als Beleg, dass Ke8 nur erwähnt wäre. Bis 0.994.1 flog „Ke8" als Erwähnung
  // raus; damit endete die äußere Variante bei 2.Qb3+, und „3.Qe6+ Qe7 4.Qxe7#" fand keine Stellung mehr.
  const FEN = 'r1br1qk1/pp1n1p2/2p2npp/4pN2/2BPP3/5N2/PP3PPP/2RQR1K1 w - - 0 1';
  const UCIS = 'c4f7 g8h7 f7g6 h7g6 d4e5'.split(' ');
  const TEXT = '1...Qxf7 2.Nxh6++- ✔ A fork. 1...Kxf7 2.Qb3+ Ke8 or 2...Nd5 3.exd5 gxf5 4.dxc6+ ✔ Kg7 5.cxd7 Bxd7 '
    + '6.Nxe5+- with two pawns more 3.Qe6+ Qe7 4.Qxe7# ✔';
  const segs = buildCommentSegments(TEXT, FEN, UCIS);
  const move = (m: string) => segs.find(s => s.move === m);
  const after = (...sans: string[]) => { const c = new Chess(FEN); for (const san of sans) c.move(san); return c; };
  const chips = (t: string, fen = FEN, ucis = UCIS) => buildCommentSegments(t, fen, ucis).filter(s => s.move).map(s => s.move);

  it('alle 16 Züge sind klickbar (vorher 12), der Wortlaut bleibt vollständig', () => {
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual([
      '1...Qxf7', '2.Nxh6+', '1...Kxf7', '2.Qb3+', 'Ke8', '2...Nd5', '3.exd5', 'gxf5', '4.dxc6+', 'Kg7', '5.cxd7', 'Bxd7',
      '6.Nxe5', '3.Qe6+', 'Qe7', '4.Qxe7#']);
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('„Ke8" steht hinter 2.Qb3+, „2...Nd5" ist die Alternative dazu (König bleibt auf f7)', () => {
    expect(move('Ke8')!.fen).toBe(after('Bxf7+', 'Kxf7', 'Qb3+', 'Ke8').fen());
    expect(move('2...Nd5')!.fen).toBe(after('Bxf7+', 'Kxf7', 'Qb3+', 'Nd5').fen());
  });

  it('„3.Qe6+ Qe7 4.Qxe7#" setzt hinter Ke8 fort und endet matt', () => {
    expect(move('3.Qe6+')!.fen).toBe(after('Bxf7+', 'Kxf7', 'Qb3+', 'Ke8', 'Qe6+').fen());
    const mate = after('Bxf7+', 'Kxf7', 'Qb3+', 'Ke8', 'Qe6+', 'Qe7', 'Qxe7#');
    expect(move('4.Qxe7#')!.fen).toBe(mate.fen());
    expect(mate.isCheckmate()).toBeTrue();
  });

  it('auch mit Satz- und Bewertungszeichen um das „or" („Ke8! (or 2...Nd5 …) 3.Qe6+")', () => {
    expect(chips('1...Kxf7 2.Qb3+ Ke8! (or 2...Nd5 3.exd5) 3.Qe6+ Qe7 4.Qxe7#'))
      .toEqual(['1...Kxf7', '2.Qb3+', 'Ke8', '2...Nd5', '3.exd5', '3.Qe6+', 'Qe7', '4.Qxe7#']);
  });

  it('PROSA zwischen Zug und Alternative: der numerlose Zug bleibt eine Erwähnung (wie bisher)', () => {
    // „Ke8" ist hier nur genannt („… would allow Ke8 – or so it seems"), die Nummer danach widerlegt ihn weiter.
    expect(chips('1...Kxf7 2.Qb3+ would allow Ke8, or so it seems. 2...Nd5 3.exd5'))
      .toEqual(['1...Kxf7', '2.Qb3+', '2...Nd5', '3.exd5']);
  });

  it('die Erwähnungs-Regel selbst greift weiter („70...c6 Preventing Rd5+ runs into mate! 71.Rc3+")', () => {
    const fen = '8/2p5/5Kp1/2k4p/5R1n/2R2P1r/8/8 b - - 0 68';
    const main = 'c5d5 c3d3 d5c5 f6e6 h3h1 d3d5 c5c6 f4c4 c6b6 e6d7'.split(' ');
    expect(chips('70...c6 Preventing Rd5+ runs into mate! 71.Rc3+ Kb5 72.Rb3+ Kc5 73.Rbb4!!', fen, main))
      .toEqual(['70...c6', '71.Rc3+', 'Kb5', '72.Rb3+', 'Kc5', '73.Rbb4']);
  });

  it('die Alternative steht an der Stellung VOR dem Zug, den sie ersetzt — nicht am Ende einer älteren Variante', () => {
    // Bestandsprüfung, Aufgabe 51263 (verkürzt): zwei Varianten erreichen 3.Qxh6 (nach 1...Qxb4 und nach 1...Qc7).
    // „3...f6" hinter „3.Qxh6 Re8 or" gehört in die ZWEITE (Dame c7) — seit „Re8" bleibt, ist die Stellung nach
    // 3.Qxh6 dort kein Zweig-Ende mehr, das Ende der ersten Variante hätte sonst Vorrang.
    const fen = 'r1n2rk1/1b2qpp1/p6p/1p2P2Q/1P1p4/3B4/1P3PPP/R1B1R1K1 b - - 0 1';
    const s2 = buildCommentSegments(
      '1...Qxb4 2.Bxh6 gxh6 3.Qxh6 wins. Or 1...Qc7 2.Bxh6 gxh6 3.Qxh6 Re8 or 3...f6 4.exf6 4.Rac1', fen, ['c8b6']);
    const f6 = s2.find(s => s.move === '3...f6')!;
    expect(f6.fen!.split(' ')[0]).toBe('r1n2rk1/1bq5/p4p1Q/1p2P3/1P1p4/3B4/1P3PPP/R3R1K1');   // Dame c7, Bauer b4
    // … und die äußere Variante geht hinter „Re8" weiter.
    expect(s2.find(s => s.move === '4.Rac1')!.fen!.split(' ')[0]).toBe('r1n1r1k1/1bq2p2/p6Q/1p2P3/1P1p4/3B4/1P3PPP/2R1R1K1');
  });
});

describe('comment-variation.util — Verneinung trennt Zweige: „Qxe7! not 3...Bxg6" (Buch-Aufgabe 35105, Woodpecker Exercise 246)', () => {
  // Der Kommentar spielt eine ANDERE Linie als die Partie (1...Nd4 statt 1...Rd5). „3...Bxg6" hinter „Qxe7! not" ist die
  // Alternative zu Qxe7, kein Beleg, dass Qxe7 nur erwähnt wäre — bis 0.999.3 flog „Qxe7" als Erwähnung raus, und
  // „4.Nxe7+" landete hinter 3...Rxe7 (dort ging das abschließende „Rxe7" nicht mehr).
  const FEN = 'r2qb1k1/p1pr2bp/1pn2pN1/3NpPpQ/4P3/B7/PPP3PP/R4R1K b - - 0 1';
  const UCIS = 'd7d5 e4d5 c6d4 g6e7 d8e7'.split(' ');
  const TEXT = '1...Nd4?! 2.Be7! is a nice resource, with the point that White can take back twice on e7 with check - '
    + 'thus not giving Black time to capture on h5. Black has to play 2...hxg6 3.fxg6 Qxe7! not 3...Bxg6?! 4.Qxg6 Rxe7 '
    + '5.Nxf6++- or 3...Rxe7?! 4.Qh7+ Kf8 5.Nxf6++- 4.Nxe7+ Rxe7 Black is not losing, but probably worse and certainly '
    + 'not winning this game.';
  const after = (...sans: string[]) => { const c = new Chess(FEN); for (const san of sans) c.move(san); return c.fen(); };
  const line = ['Nd4', 'Be7', 'hxg6', 'fxg6'];

  it('alle 15 Züge sind klickbar (vorher 12), der Wortlaut bleibt vollständig', () => {
    const segs = buildCommentSegments(TEXT, FEN, UCIS);
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual([
      '1...Nd4', '2.Be7', '2...hxg6', '3.fxg6', 'Qxe7', '3...Bxg6', '4.Qxg6', 'Rxe7', '5.Nxf6+',
      '3...Rxe7', '4.Qh7+', 'Kf8', '5.Nxf6+', '4.Nxe7+', 'Rxe7']);
    expect(segs.map(s => s.move ?? s.text).join('')).toBe(TEXT);
  });

  it('jede Folge steht in ihrer Stellung: Qxe7 und 3...Bxg6/3...Rxe7 nach 3.fxg6, 4.Nxe7+ nach 3...Qxe7', () => {
    const segs = buildCommentSegments(TEXT, FEN, UCIS);
    const at = (m: string, n = 0) => segs.filter(s => s.move === m)[n]?.fen;
    expect(at('Qxe7')).toBe(after(...line, 'Qxe7'));
    expect(at('3...Bxg6')).toBe(after(...line, 'Bxg6'));
    expect(at('5.Nxf6+', 0)).toBe(after(...line, 'Bxg6', 'Qxg6', 'Rxe7', 'Nxf6+'));
    expect(at('3...Rxe7')).toBe(after(...line, 'Rxe7'));
    expect(at('5.Nxf6+', 1)).toBe(after(...line, 'Rxe7', 'Qh7+', 'Kf8', 'Nxf6+'));
    expect(at('4.Nxe7+')).toBe(after(...line, 'Qxe7', 'Nxe7+'));
    expect(at('Rxe7', 1)).toBe(after(...line, 'Qxe7', 'Nxe7+', 'Rxe7'));
  });

  it('deutsch: „Dxe7! spielen, nicht 3...Lxg6" — auch mit Prosa vor dem „nicht" bleibt Dxe7 ein Zug', () => {
    const de = '1...Sd4?! 2.Le7! ist eine schöne Ressource. Schwarz muss 2...hxg6 3.fxg6 Dxe7! spielen, nicht 3...Lxg6?! '
      + '4.Dxg6 Txe7 5.Sxf6++- oder 3...Txe7?! 4.Dh7+ Kf8 5.Sxf6++- 4.Sxe7+ Txe7 und Schwarz verliert nicht.';
    const segs = buildCommentSegments(de, FEN, UCIS);
    expect(segs.filter(s => s.move).map(s => s.move)).toEqual([
      '1...Sd4', '2.Le7', '2...hxg6', '3.fxg6', 'Dxe7', '3...Lxg6', '4.Dxg6', 'Txe7', '5.Sxf6+',
      '3...Txe7', '4.Dh7+', 'Kf8', '5.Sxf6+', '4.Sxe7+', 'Txe7']);
    expect(segs.find(s => s.move === 'Dxe7')!.fen).toBe(after(...line, 'Qxe7'));
    expect(segs.find(s => s.move === '4.Sxe7+')!.fen).toBe(after(...line, 'Qxe7', 'Nxe7+'));
  });

  it('„statt", „instead of", „rather than" trennen ebenso; „cannot"/„nothing" sind kein Signal', () => {
    for (const w of ['statt', 'anstatt', 'instead of', 'rather than', 'NOT']) {
      expect(splitBranches(`2...hxg6 3.fxg6 Qxe7 ${w} 3...Bxg6 4.Qxg6`))
        .withContext(w).toEqual([['hxg6', 'fxg6', 'Qxe7'], ['Bxg6', 'Qxg6']]);
    }
    expect(splitBranches('1.e4 e5 cannot 2.Nf3 Nc6 nothing 3.Bb5')).toEqual([['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']]);
  });
});

// Woodpecker Method Vol. 1, Aufgabe 334 (Prod BookPuzzles 35193, gemeldet 2026-11-27): „Black threatens 1...Bxe1 and
// 1...Rd4“ bei WEISS am Zug — die Vorschau spielte erst den weißen Lösungszug 1.Re8 und verriet ihn.
describe('comment-variation.util — Drohung als Nullzug + Spoilerschutz', () => {
  const FEN334 = '5r1k/p2q2p1/2n5/3r3p/1bQ2B2/1P3P2/P3R1PP/4RN1K w - - 0 1';
  const LINE334 = 'e2e8 d5d4 e8f8 b4f8 c4e6'.split(' ');
  const TEXT334 = '334. Jose Raul Capablanca - Boris Kostic, Havana (3) 1919 White already has two pawns, but Black '
    + 'threatens 1...Bxe1 and 1...Rd4. There is a solution to both of these threats:';
  const board = (fen?: string) => fen?.split(' ').slice(0, 2).join(' ');

  it('Aufgabe 334: beide Drohzüge aus der Ausgangsstellung, ohne den weißen Lösungszug (volle Linie)', () => {
    const segs = buildCommentSegments(TEXT334, FEN334, LINE334);
    const moves = segs.filter(x => x.move);
    expect(moves.map(x => x.move)).toEqual(['1...Bxe1', '1...Rd4']);
    expect(moves.every(x => x.threat)).toBeTrue();
    // Weißer Turm e2 steht noch: kein 1.Re8 vorgespielt.
    expect(board(moves[0].fen)).toBe('5r1k/p2q2p1/2n5/3r3p/2Q2B2/1P3P2/P3R1PP/4bN1K w');
    expect([moves[0].from, moves[0].to]).toEqual(['b4', 'e1']);
    expect(board(moves[1].fen)).toBe('5r1k/p2q2p1/2n5/7p/1bQr1B2/1P3P2/P3R1PP/4RN1K w');
    expect(segs.map(x => x.move ?? x.text).join('')).toBe(TEXT334);
  });

  it('Aufgabe 334 im Lösemodus (Linie gekürzt) + als Einleitung (atStart): dieselben Drohungen', () => {
    for (const opts of [{}, { atStart: true }]) {
      const moves = buildCommentSegments(TEXT334, FEN334, LINE334, { ...opts, played: 0 }).filter(x => x.move);
      expect(moves.map(x => x.move)).withContext(JSON.stringify(opts)).toEqual(['1...Bxe1', '1...Rd4']);
      expect(moves.every(x => x.threat)).toBeTrue();
    }
  });

  it('ohne Signalwort: an der Start-FEN (atStart) Drohung, sonst die Hauptlinie wie bisher', () => {
    const text = 'Black has 1...Rd4 here.';
    const start = buildCommentSegments(text, FEN334, LINE334, { atStart: true }).find(x => x.move)!;
    expect(start.threat).toBeTrue();
    expect(board(start.fen)).toBe('5r1k/p2q2p1/2n5/7p/1bQr1B2/1P3P2/P3R1PP/4RN1K w');
    const plain = buildCommentSegments(text, FEN334, LINE334).find(x => x.move)!;
    expect(plain.threat).toBeUndefined();
    expect(board(plain.fen)).toBe('4Rr1k/p2q2p1/2n5/7p/1bQr1B2/1P3P2/P5PP/4RN1K w');   // nach 1.Re8 Rd4
  });

  it('Signalwort auf Deutsch („droht“); Fortsetzung der Drohung bleibt Drohung', () => {
    const segs = buildCommentSegments('Schwarz droht 1...Lxe1 2.Txe1 Td4.', FEN334, LINE334, { played: 0 }).filter(x => x.move);
    expect(segs.map(x => x.move)).toEqual(['1...Lxe1', '2.Txe1', 'Td4']);
    expect(segs.every(x => x.threat)).toBeTrue();
  });

  it('Nullzug illegal → bleibt Text (Lösemodus) bzw. Hauptlinie (volle Linie)', () => {
    // Die Dame d7 erreicht a1 weder aus der Ausgangs- noch aus der Nullzug-Stellung.
    const text = 'Black threatens 1...Qa1.';
    expect(buildCommentSegments(text, FEN334, LINE334, { played: 0 }).some(x => x.move)).toBeFalse();
    expect(buildCommentSegments(text, FEN334, LINE334).some(x => x.move)).toBeFalse();
    // „1...dxe4“ geht erst NACH 1.e4: als Nullzug nicht → im Lösemodus Text, mit voller Linie die Hauptlinie wie bisher.
    const fen = '4k3/8/8/3p4/8/4P3/8/4K3 w - - 0 1';
    const t2 = 'Black threatens 1...dxe4.';
    expect(buildCommentSegments(t2, fen, ['e3e4'], { played: 0 }).some(x => x.move)).toBeFalse();
    const full = buildCommentSegments(t2, fen, ['e3e4']).find(x => x.move)!;
    expect(full.threat).toBeUndefined();
    expect([full.from, full.to]).toEqual(['d5', 'e4']);
  });

  it('steht die ziehende Seite im Schach, gibt es keinen Nullzug', () => {
    // Weiß im Schach (Dame e2 gegen Ke1): „droht 1...Qxe1“ wäre keine Drohung.
    const check = '4k3/8/8/8/8/8/4q3/4K3 w - - 0 1';
    expect(nullMoveFen(check)).toBeUndefined();
    expect(buildCommentSegments('Black threatens 1...Qd1#', check, [], { atStart: true }).some(x => x.move)).toBeFalse();
    // Ohne Schach: Seite getauscht, En-passant-Feld gelöscht, Vollzug nach Schwarz weiter.
    expect(nullMoveFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 7')).toBe('4k3/8/8/3pP3/8/8/8/4K3 b - - 0 7');
    expect(nullMoveFen('4k3/8/8/8/8/8/8/4K3 b - - 0 7')).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 8');
  });

  it('Schwarz am Zug: „threatens 21.X“ ist die weiße Drohung aus der Ausgangsstellung', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 20';
    const m = buildCommentSegments('White threatens 21.Rd8#, so Black must act.', fen, ['g8f8']).find(x => x.move)!;
    expect(m.threat).toBeTrue();
    expect([m.from, m.to]).toEqual(['d1', 'd8']);
    expect(m.fen?.split(' ')[0]).toBe('3R2k1/5ppp/8/8/8/8/5PPP/6K1');
  });

  it('Spoilerschutz: Zweig an einem noch nicht gespielten Halbzug bleibt Text — auch keine Suche in sichtbaren Stellungen', () => {
    const text = 'Now 2.Nf3 is natural.';
    expect(buildCommentSegments(text, START, ['e2e4', 'e7e5'], { played: 0 }).some(x => x.move)).toBeFalse();
    expect(buildCommentSegments(text, START, ['e2e4', 'e7e5'], { played: 1 }).some(x => x.move)).toBeFalse();
    const after = buildCommentSegments(text, START, ['e2e4', 'e7e5'], { played: 2 }).find(x => x.move)!;
    expect(after.fen).toBe(buildCommentSegments(text, START, ['e2e4', 'e7e5']).find(x => x.move)!.fen);
    // Aufgabe 334: „2.Rxf8+“ erst nach 1.Re8 Rd4.
    expect(buildCommentSegments('Then 2.Rxf8+ wins.', FEN334, LINE334, { played: 1 }).some(x => x.move)).toBeFalse();
    expect(buildCommentSegments('Then 2.Rxf8+ wins.', FEN334, LINE334, { played: 2 }).some(x => x.move)).toBeTrue();
  });

  // Woodpecker, Aufgabe 236 (Prod BookPuzzles 35095, gemeldet 2026-11-30): Endkommentar hinter 4...Bc5 meint die
  // Schlussstellung; ohne Ort spielte „Ne7“ hinter dem 2. Halbzug und „Nf6“ in der Ausgangsstellung.
  describe('Ort des Kommentars (Aufgabe 236)', () => {
    const FEN236 = 'r3kbnr/p1pp1p1p/1pn5/1P4pq/3PPp2/5N2/1PP2KPP/R1BQ1B1R b kq - 0 1';
    const LINE236 = ['c6d4', 'c1f4', 'g5f4', 'f3d4', 'h5h4', 'f2g1', 'f8c5'];
    const END = 'r3k2r/p1pp1p1p/1p6/1Pb5/3NPp1q/8/1PP3PP/R2Q1BKR';
    const TEXT = 'Black continues with ...Ne7 or ...Nf6 and ...O-O.';
    const board = (fen?: string) => fen!.split(' ')[0];

    it('alle drei Planzüge aus der Schlussstellung; „...Ne7 or ...Nf6“ beide von dort, „...O-O“ hinter „...Nf6“', () => {
      const moves = buildCommentSegments(TEXT, FEN236, LINE236, { anchor: 7 }).filter(x => x.move);
      expect(moves.map(x => x.move)).toEqual(['Ne7', 'Nf6', 'O-O']);
      expect(board(moves[0].fen)).toBe(END.replace('p1pp1p1p', 'p1ppnp1p'));
      expect(board(moves[1].fen)).toBe(END.replace('1p6', '1p3n2'));
      expect(board(moves[2].fen)).toBe('r4rk1/p1pp1p1p/1p3n2/1Pb5/3NPp1q/8/1PP3PP/R2Q1BKR');
      // Weiß hat gepasst, Weiß ist wieder am Zug — ein Plan, keine Drohung.
      expect(moves.every(x => x.fen!.split(' ')[1] === 'w' && !x.threat)).toBeTrue();
      expect([moves[0].from, moves[0].to]).toEqual(['g8', 'e7']);
    });

    it('ein Zug, der an der Stelle des Kommentars nicht geht (auch nicht nach Nullzug), bleibt Text', () => {
      // „...Nxd4“ ginge nur in der Ausgangsstellung (Sc6) — in der Schlussstellung hat Schwarz keinen Springer dafür.
      const text = 'Now ...Nxd4 is no longer possible.';
      expect(buildCommentSegments(text, FEN236, LINE236).some(x => x.move)).toBeTrue();   // ohne Ort: wie bisher gesucht
      expect(buildCommentSegments(text, FEN236, LINE236, { anchor: 7 }).some(x => x.move)).toBeFalse();
    });

    it('numerloser Zug der ziehenden Seite direkt; mit Signalwort ist der Zug der anderen Seite eine Drohung', () => {
      const direct = buildCommentSegments('White should play Qd2 now.', FEN236, LINE236, { anchor: 7 }).find(x => x.move)!;
      expect([direct.from, direct.to, direct.threat]).toEqual(['d1', 'd2', undefined]);
      const threat = buildCommentSegments('Black threatens Qf2+.', FEN236, LINE236, { anchor: 7 }).find(x => x.move)!;
      expect([threat.from, threat.to, threat.threat]).toEqual(['h4', 'f2', true]);
    });

    it('nummerierte Züge bleiben an ihrer Zugnummer, auch mit Ort', () => {
      const t = 'Also no help is 2.Qxd4 Bc5 -+';
      const withAnchor = buildCommentSegments(t, FEN236, LINE236, { anchor: 2 }).filter(x => x.move);
      expect(withAnchor.map(x => x.move)).toEqual(['2.Qxd4', 'Bc5']);
      expect(withAnchor.map(x => x.fen)).toEqual(buildCommentSegments(t, FEN236, LINE236).filter(x => x.move).map(x => x.fen));
    });
  });
});

describe('comment-variation.util — Zug nach dem letzten Lösungszug ohne Gegenzug (Woodpecker, Aufgabe 307, gemeldet 2026-12-01)', () => {
  // BookPuzzles 35166: Lösung nur 1...Qh3, Kommentar zum Lösungszug (Ort = nach Halbzug 1).
  const FEN = '5rk1/pb1p2p1/1p1pp2p/6r1/2PPp2q/P3P1N1/1P2BP2/R3QRK1 b - - 0 1';
  const LINE = ['h4h3'];
  const TEXT = '-+ ✔ There is no defence against 2... Rxf2. Capablanca played 1...Rf3?! 2.Kg2 Qg4 and won after 3.Rh1 '
    + 'However, 3.Rg1! h5 4.Kh2 would have held an equal position. 3...h5! -+ 0-1, 31 moves . 1...Rxf2? 2.Rxf2 Qxg3+ '
    + '3.Kh1 Qxe3 4.Rg2 Qxd4 5.Rxg5 hxg5∞ leads to a highly unusual position with five pawns for a rook.';
  const AFTER_QH3 = '5rk1/pb1p2p1/1p1pp2p/6r1/2PPp3/P3P1Nq/1P2BP2/R3QRK1';
  const board = (fen?: string) => fen!.split(' ')[0];
  const moves = (opts = { anchor: 1 }) => buildCommentSegments(TEXT, FEN, LINE, opts).filter(x => x.move);

  it('„2... Rxf2“ steht hinter 1...Qh3 (Weiß passt) und ist eine Drohung — nicht 1...Rxf2 aus der Ausgangsstellung', () => {
    for (const opts of [{ anchor: 1 }, {}]) {
      const rxf2 = buildCommentSegments(TEXT, FEN, LINE, opts).find(x => x.move === '2... Rxf2')!;
      expect(rxf2).withContext(JSON.stringify(opts)).toBeDefined();
      expect(board(rxf2.fen)).toBe(AFTER_QH3.replace('1P2BP2', '1P2Br2').replace('5rk1', '6k1'));
      expect([rxf2.from, rxf2.to, rxf2.threat]).toEqual(['f8', 'f2', true]);
      expect(rxf2.fen!.split(' ')[1]).toBe('w');
    }
  });

  it('die übrigen Züge des Kommentars bleiben, wo sie waren', () => {
    const ms = moves();
    expect(ms.map(x => x.move)).toEqual(['2... Rxf2', '1...Rf3', '2.Kg2', 'Qg4', '3.Rh1', '3.Rg1', 'h5', '4.Kh2', '3...h5',
      '1...Rxf2', '2.Rxf2', 'Qxg3+', '3.Kh1', 'Qxe3', '4.Rg2', 'Qxd4', '5.Rxg5', 'hxg5']);
    const by = (m: string) => ms.find(x => x.move === m)!;
    // 1...Rf3 und 1...Rxf2 aus der Ausgangsstellung (Dame noch auf h4), keine Drohung.
    expect(board(by('1...Rf3').fen)).toBe('6k1/pb1p2p1/1p1pp2p/6r1/2PPp2q/P3PrN1/1P2BP2/R3QRK1');
    expect(board(by('1...Rxf2').fen)).toBe('6k1/pb1p2p1/1p1pp2p/6r1/2PPp2q/P3P1N1/1P2Br2/R3QRK1');
    expect(ms.filter(x => x.threat).map(x => x.move)).toEqual(['2... Rxf2']);
    // 3.Rg1! ist die Alternative zu 3.Rh1 (nach 2.Kg2 Qg4), 3...h5! die Antwort auf 3.Rh1.
    expect([by('3.Rg1').from, by('3.Rg1').to]).toEqual(['f1', 'g1']);
    expect(board(by('3.Rg1').fen)).toBe('6k1/pb1p2p1/1p1pp2p/6r1/2PPp1q1/P3PrN1/1P2BPK1/R3Q1R1');
    expect(board(by('3...h5').fen)).toBe('6k1/pb1p2p1/1p1pp3/6rp/2PPp1q1/P3PrN1/1P2BPK1/R3Q2R');
    expect([by('hxg5').from, by('hxg5').to]).toEqual(['h6', 'g5']);
  });

  it('Spoilerschutz: solange 1...Qh3 nicht gespielt ist, bleibt „2... Rxf2“ Text', () => {
    const segs = buildCommentSegments(TEXT, FEN, LINE, { played: 0 });
    expect(segs.some(x => x.move === '2... Rxf2')).toBeFalse();
  });

  it('ein Zug hinter der Linie, der auch nach Nullzug nicht geht, bleibt Text statt anderswo gesucht zu werden', () => {
    // „2...Qf4“ ginge nur aus der Ausgangsstellung (Dame h4) — hinter 1...Qh3 nicht → Text, nicht 1...Qf4.
    const segs = buildCommentSegments('Now 2...Qf4 fails.', FEN, LINE, { anchor: 1 });
    expect(segs.some(x => x.move)).toBeFalse();
    // Gegenprobe: vor dem Fix wurde „2...Qf4“ in der Ausgangsstellung gefunden.
    expect(buildCommentSegments('Now 1...Qf4 fails.', FEN, LINE).some(x => x.move)).toBeTrue();
  });
});

// Regeln aus dem Bestandsvergleich vom 27.12.2026 (docs/todo-archiv.md, g1); Beispiele frei erfunden.
describe('comment-variation.util: die Zugnummer bindet', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const SPANISH = 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6'.split(' ');
  /** Zug-Segmente als „Text → Nummer und Zielfeld", z. B. „3...Nf6 → 3...g8f6". */
  const shown = (text: string, fen = START, line: string[] = SPANISH, opts = {}) =>
    buildCommentSegments(text, fen, line, opts).filter(s => s.move).map(s => {
      const [, side, , , , full] = s.fen!.split(' ');
      const no = side === 'b' ? `${full}.` : `${+full - 1}...`;
      return `${s.move} → ${no}${s.from}${s.to}${s.threat ? ' (Drohung)' : ''}`;
    });

  it('nummerierter Zug hinter einer erwähnten Idee steht bei seiner Nummer, nicht hinter der Idee', () => {
    expect(shown('The plan is d4. Black can answer with 3...Nf6 here.')).toContain('3...Nf6 → 3...g8f6');
  });

  it('springt die Nummer, gilt sie statt der bloßen Reihenfolge („2.Nf3 prepares … 3...a6")', () => {
    expect(shown('After 2.Nf3 the reply 3...a6 comes later.')).toEqual(['2.Nf3 → 2.g1f3', '3...a6 → 3...a7a6']);
  });

  it('geht die Antwort hinter der letzten Alternative nicht, gehört sie zum Zug davor', () => {
    const line = 'e2e4 d7d5 e4d5 d8d5'.split(' ');
    expect(shown('Now 2.exd5 is normal, while 2.e5 gains space. After 2...Qxd5 3.Nc3 White is faster.', START, line))
      .toEqual(['2.exd5 → 2.e4d5', '2.e5 → 2.e4e5', '2...Qxd5 → 2...d8d5', '3.Nc3 → 3.b1c3']);
  });

  it('nennt die Klammer hinter einem Zug mit eigener Nummer den anderen, bleibt der Zug davor klickbar', () => {
    expect(shown('1.e4 c5 (the main alternative is 1...e5 2.Nc3) 2.Nf3 d6', START, SPANISH))
      .toEqual(['1.e4 → 1.e2e4', 'c5 → 1...c7c5', '1...e5 → 1...e7e5', '2.Nc3 → 2.b1c3', '2.Nf3 → 2.g1f3', 'd6 → 2...d7d6']);
    // Ohne Klammer bleibt es bei der Erwähnung: die Nummer danach beansprucht denselben Halbzug.
    expect(shown('1.e4 with c5 in mind, though the main move is 1...e5', START, SPANISH)).toEqual(['1.e4 → 1.e2e4', '1...e5 → 1...e7e5']);
  });

  it('steht die Antwort ohne Prosa hinter ihrem Zug, ist sie gespielt; die spätere Nummer nennt die Alternative', () => {
    expect(shown('1 e4 c5 is sharp. A quieter reply is 1...e5 2 Nf3 Nc6.', START, ['e2e4', 'c7c5']))
      .toEqual(['1 e4 → 1.e2e4', 'c5 → 1...c7c5', '1...e5 → 1...e7e5', '2 Nf3 → 2.g1f3', 'Nc6 → 2...b8c6']);
  });

  describe('zurück in die Partie', () => {
    const LINE = 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4'.split(' ');
    /** Feld des Läufers nach „3...Nf6": b5 = Partie, c4 = Nebenvariante. */
    const bishop = (text: string, opts = {}) => {
      const fen = buildCommentSegments(text, START, LINE, opts).find(s => s.move?.endsWith('Nf6'))!.fen!;
      return fen.includes('/1B2p3/') ? 'b5' : fen.includes('/2B1P3/') ? 'c4' : fen;
    };

    it('eröffnet der Partiezug mit seiner Nummer einen Satz, steht er in der Partie, nicht hinter der Nebenvariante', () => {
      expect(bishop('1 e4 e5 2 Nf3 Nc6 3 Bb5 3 Bc4 is the Italian. 3...Nf6 4 0-0')).toBe('b5');
      expect(bishop('1.e4 e5 2.Nf3 Nc6 3.Bb5 (3.Bc4 Bc5) 3...Nf6 4.0-0')).toBe('b5');
    });

    it('mitten im Satz antwortet er auf die Nebenvariante', () => {
      expect(bishop('1 e4 e5 2 Nf3 Nc6 3 Bb5 3 Bc4 is met by 3...Nf6 4 d3')).toBe('c4');
    });

    it('erzählt der Kommentar die Partie nicht, gehört der nächste Satz zur genannten Alternative', () => {
      expect(bishop('3.Bc4 develops quickly. 3...Nf6 hits the pawn.', { anchor: 5 })).toBe('c4');
    });

    it('„e.g." ist kein Satzende', () => {
      expect(bishop('1.e4 e5 2.Nf3 Nc6 3.Bb5 or 3.Bc4, e.g. 3...Nf6 4.d3')).toBe('c4');
    });
  });

  it('Antwort auf einen schon genannten Zug ist in der Einleitung keine Drohung', () => {
    expect(shown('1.e4 e5 (1...c5 2.Nf3) 2.Nf3', START, ['e2e4', 'e7e5'], { atStart: true, anchor: 0 }))
      .toEqual(['1.e4 → 1.e2e4', 'e5 → 1...e7e5', '1...c5 → 1...c7c5', '2.Nf3 → 2.g1f3', '2.Nf3 → 2.g1f3']);
  });
});

describe('comment-variation.util: Züge vor der Aufgabenstellung', () => {
  const FEN = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
  const moves = (text: string) => buildCommentSegments(text, FEN, ['a7a6', 'b5a4']).filter(s => s.move).map(s => s.move);

  it('der Zug davor bleibt Text, die Fortsetzung steht an der Ausgangsstellung', () => {
    expect(moves('3.Bb5 a6 4.Ba4 Nf6')).toEqual(['a6', '4.Ba4', 'Nf6']);
  });

  it('eine Alternative zum Zug davor bleibt ganz Text (ihre Figur steht nicht dort)', () => {
    expect(moves('3.Bc4 Nf6 4.d3')).toEqual([]);
  });

  describe('Vorgeschichte und Partie in einem Kommentar', () => {
    // Nach 4.Ba4, Schwarz am Zug.
    const LATER = 'r1bqkbnr/1ppp1ppp/p1n5/4p3/B3P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 1 4';
    const GAME = 'g8f6 e1g1 f8e7 f1e1 b7b5'.split(' ');
    const shown = (text: string, fen: string, line: string[]) => buildCommentSegments(text, fen, line, { atStart: true, anchor: 0 })
      .filter(s => s.move).map(s => s.from! + s.to!);

    it('zählt die Vorgeschichte bis zur Aufgabe weiter, ist die Partie danach klickbar', () => {
      expect(shown('2 Nf3 Nc6 3 Bb5 a6 4 Ba4 - The game goes on. 4...Nf6 5 0-0 Be7 6 Re1 b5', LATER, GAME)).toEqual(GAME);
      expect(shown('2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.0-0 Be7 6.Re1 b5', LATER, GAME)).toEqual(GAME);
    });

    it('auch hinter einer Bildunterschrift mit langer Notation', () => {
      const line = 'h5f4 d4d3 c2c1 b5b2'.split(' ');
      expect(shown('Position after 37…d5-d4. White is worse. 38.Nf4 d3 39.Rc1 Rb2+', '8/8/3k4/1rp2p1N/3pp1p1/p3P3/P1RK2PP/8 w - - 0 38', line))
        .toEqual(line);
    });

    it('zählt das Buch einen Zug anders als die Aufgabe, belegen vier Partiezüge in Folge den Versatz', () => {
      const line = 'e1g1 f8e7 f1e1 b7b5 a4b3 d7d6'.split(' ');
      const fen = 'r1bqkb1r/1ppp1ppp/p1n2n2/4p3/B3P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 6';
      const segs = buildCommentSegments('5 0-0 Be7 6 Re1 b5 7 Bb3 d6 (7 ... 0-0 8 c3)', fen, line, { atStart: true, anchor: 0 }).filter(s => s.move);
      expect(segs.map(s => s.from! + s.to!)).toEqual([...line, 'e8g8', 'c2c3']);
      expect(segs[0].fen!.split(' ')[5]).toBe('6');   // Zugzahl der Aufgabe, nicht des Buchs
      // Drei Züge reichen nicht.
      expect(shown('5 0-0 Be7 6 Re1 h6', fen, line)).toEqual([]);
    });

    it('führt die Vorgeschichte woandershin, bleibt ihre Fortsetzung Text', () => {
      expect(shown('2.Nf3 Nc6 3.Bc4 Nf6 4.d3 Be7 5.0-0', LATER, GAME)).toEqual([]);
    });
  });

  it('eine Nummer hinter dem Ende der Linie wird bei echter Zugzahl nicht in früheren Stellungen gesucht', () => {
    expect(moves('3...a6 4.Ba4 is best. (9…Be7 is met by 10.Bxc6 dxc6 11.Nxe5)')).toEqual(['3...a6', '4.Ba4']);
  });

  it('nur eine Lösung, die ab 1 zählt, wird gesucht', () => {
    expect(moves('Now 1...a6 2.Ba4 is best.')).toEqual(['1...a6', '2.Ba4']);
  });
});

describe('comment-variation.util: Zugnummern in Buchschreibweise', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const LINE = ['e2e4', 'e7e5'];
  const segs = (text: string, line = LINE) => buildCommentSegments(text, START, line).filter(s => s.move);

  it('„1…c5", „1 ... c5", „1. . . c5" sind Züge von Schwarz mit Nummer', () => {
    for (const no of ['1…', '1 ... ', '1 … ', '1. . . ', '1 . . . ']) {
      const [c5] = segs(`Instead ${no}c5 is sharper.`);
      expect(c5?.move).withContext(no).toBe(`${no}c5`);
      expect([c5.from, c5.to]).withContext(no).toEqual(['c7', 'c5']);
    }
  });

  it('weiße Nummern ohne Punkt: „1 e4 e5 2 Nf3 Nc6 3 Bb5" und Alternativen „2 f4 exf4"', () => {
    const s = segs('1 e4 e5 2 Nf3 2 ... Nc6 3 Bb5. Wilder is 2 f4 exf4.', [...LINE, 'g1f3', 'b8c6']);
    expect(s.map(x => x.move)).toEqual(['1 e4', 'e5', '2 Nf3', '2 ... Nc6', '3 Bb5', '2 f4', 'exf4']);
    expect(s[4].fen!.split(' ')[0]).toBe('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R');
  });

  it('die Ziffer eines Felds ist keine Zugnummer („Ne2 Nxe4")', () => {
    expect(segs('1 e4 Nf6 2 Ne2 Nxe4').map(x => x.move)).toEqual(['1 e4', 'Nf6', '2 Ne2', 'Nxe4']);
  });

  it('die Null der Rochade ist keine Zugnummer („4 0-0 Nxe4")', () => {
    const line = 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4'.split(' ');
    expect(segs('1 e4 e5 2 Nf3 Nc6 3 Bb5 Nf6 4 0-0 Nxe4 5 d4', line).map(x => x.from! + x.to!)).toEqual(line);
  });

  it('eine Zahl, die nicht zur Stellung passt, macht den Zug zu Text statt ihn woanders zu zeigen', () => {
    expect(segs('In the game 6 d4 followed.')).toEqual([]);
  });

  it('zählt der Text Weiß mit Punkt, ist die freie Zahl keine Zugnummer', () => {
    expect(segs('1.e4 is one of 2 Nf3 systems').map(x => x.move)).not.toContain('2 Nf3');
  });
});

describe('comment-variation.util: eigene Zugzählung des Buchs als Versatz', () => {
  // Aufgaben-FEN beginnt bei Zug 1, der Kommentar zählt die Partie ab Zug 31.
  const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const LINE = 'd1d7 g7g6 d7a7 g8g7'.split(' ');
  const at = (text: string, anchor?: number) =>
    buildCommentSegments(text, FEN, LINE, { anchor }).filter(s => s.move).map(s => [s.move, s.fen!.split(' ')[0], s.fen!.split(' ')[5]]);

  it('die erste Nummer steht an der Stellung des Kommentars, nicht an der frühesten passenden', () => {
    // Hinter 2.Ra7 (Buch: 32.Ra7): „32...h5" steht dort, nicht hinter 1.Rd7.
    expect(at('Also possible is 32...h5 33.h4.', 3)).toEqual([
      ['32...h5', '6k1/R4p2/6p1/7p/8/8/5PPP/6K1', '3'], ['33.h4', '6k1/R4p2/6p1/7p/7P/8/5PP1/6K1', '3']]);
  });

  it('gehört die Nummer der anderen Seite, ist es die Alternative zum Zug davor', () => {
    expect(at('Weaker is 32.Rd8+ Kg7.', 3)[0]).toEqual(['32.Rd8+', '3R2k1/5p1p/6p1/8/8/8/5PPP/6K1', '2']);
  });

  it('ohne bekannten Ort bleibt die Suche nach der frühesten passenden Stellung', () => {
    expect(at('Weaker is 32.Rd8+.')[0][1]).toBe('3R2k1/5ppp/8/8/8/8/5PPP/6K1');
  });
});

describe('comment-variation.util: Feldangaben mit Leerzeichen oder Schrägstrich', () => {
  it('„the e4 -square" und „on d4/d5" sind keine Züge, „c5/a5" schon', () => {
    expect(extractSanTokens('Black controls the e4 -square.')).toEqual([]);
    expect(extractSanTokens('pressure on d4/d5 by playing Nc6')).toEqual(['Nc6']);
    expect(extractSanTokens('Black plays c5/a5')).toEqual(['c5', 'a5']);
  });
});
