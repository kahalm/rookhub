import { exceedsSyncLimits, parseGameVariations, parsePgnText, parsePgnTextWithSource, parsePgnTextWithSourceAsync, ParsedGame, splitPgnGames, START_FEN } from './pgn-parser';

const SINGLE_GAME = `[Event "Test"]
[White "Kasparov"]
[Black "Karpov"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`;

const MULTI_GAME = `[Event "Game 1"]
[White "Player A"]
[Black "Player B"]
[Result "1-0"]

1. e4 e5 1-0

[Event "Game 2"]
[White "Player C"]
[Black "Player D"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1`;

describe('parsePgnText', () => {
  it('should parse a single game', () => {
    const games = parsePgnText(SINGLE_GAME);
    expect(games.length).toBe(1);
    expect(games[0].headers['White']).toBe('Kasparov');
    expect(games[0].headers['Black']).toBe('Karpov');
    expect(games[0].moves.length).toBe(6);
  });

  it('should precompute FEN positions', () => {
    const games = parsePgnText(SINGLE_GAME);
    expect(games[0].fens.length).toBe(7);
    expect(games[0].fens[0]).toBe(START_FEN);
  });

  it('should parse multiple games', () => {
    const games = parsePgnText(MULTI_GAME);
    expect(games.length).toBe(2);
    expect(games[0].headers['White']).toBe('Player A');
    expect(games[1].headers['White']).toBe('Player C');
    expect(games[0].moves.length).toBe(2);
    expect(games[1].moves.length).toBe(4);
  });

  it('should handle empty string', () => {
    expect(parsePgnText('').length).toBe(0);
  });

  it('should skip invalid PGN', () => {
    expect(parsePgnText('not valid pgn %%%').length).toBe(0);
  });

  it('should skip invalid games in mixed input', () => {
    const mixed = SINGLE_GAME + '\n\n[Event "Bad"]\n\n1. Zz9 ???';
    const games = parsePgnText(mixed);
    expect(games.length).toBe(1);
  });
});

describe('annotated PGN', () => {
  const ANNOTATED_PGN = `[Event "Repertoire"]
[White "Nimzo-Indian"]
[Black "Guide"]
[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]
[Result "*"]

{[%tqu "En","find the move","","","d2d4","",10]} 1. d4 Nf6 2. c4 e6 3. Nc3 {Comment.} Bb4 4. Qc2 O-O 5. e4 ({A)} 5.a3 Bxc3+ 6.Qxc3) ({B)} 5.Nf3) c5 6. e5 (6.a3 Bxc3+ 7.bxc3) Ne8 *`;

  it('should parse PGN with RAV variations', () => {
    const games = parsePgnText(ANNOTATED_PGN);
    expect(games.length).toBe(1);
    // Main line: 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 4.Qc2 O-O 5.e4 c5 6.e5 Ne8 = 12 half-moves
    expect(games[0].moves.length).toBe(12);
    expect(games[0].moves[0].san).toBe('d4');
    expect(games[0].moves[11].san).toBe('Ne8');
  });

  it('should strip NAG symbols', () => {
    const pgn = `[Event "Test"]
[Result "*"]

1. e4 e5 2. Nf3 $1 Nc6 $14 *`;
    const games = parsePgnText(pgn);
    expect(games.length).toBe(1);
    expect(games[0].moves.length).toBe(4);
  });

  it('should handle nested variations', () => {
    const pgn = `[Event "Test"]
[Result "*"]

1. e4 (1. d4 d5 (1...Nf6 2. c4)) e5 2. Nf3 *`;
    const games = parsePgnText(pgn);
    expect(games.length).toBe(1);
    expect(games[0].moves.length).toBe(3);
    expect(games[0].moves[0].san).toBe('e4');
    expect(games[0].moves[1].san).toBe('e5');
    expect(games[0].moves[2].san).toBe('Nf3');
  });
});

describe('comments', () => {
  it('should extract comments and associate with moves', () => {
    const pgn = `[Event "Test"]
[Result "*"]

1. e4 {Best move} e5 {Solid reply} 2. Nf3 *`;
    const games = parsePgnText(pgn);
    expect(games.length).toBe(1);
    expect(games[0].comments[0]).toBe('Best move');
    expect(games[0].comments[1]).toBe('Solid reply');
    expect(games[0].comments[2]).toBeUndefined();
  });

  it('should strip Chessbase annotations from comments', () => {
    const pgn = `[Event "Test"]
[Result "*"]

1. e4 {[%csl Ge4]A strong move.} e5 {[%cal Re5e4]} *`;
    const games = parsePgnText(pgn);
    expect(games[0].comments[0]).toBe('A strong move.');
    expect(games[0].comments[1]).toBeUndefined(); // only annotation, no text
  });

  it('should handle comment before first move', () => {
    const pgn = `[Event "Test"]
[Result "*"]

{Starting comment} 1. e4 e5 *`;
    const games = parsePgnText(pgn);
    expect(games[0].comments[-1]).toBe('Starting comment');
  });

  it('should return empty comments for PGN without comments', () => {
    const games = parsePgnText(SINGLE_GAME);
    expect(Object.keys(games[0].comments).length).toBe(0);
  });

  it('parses a game with an unterminated comment brace instead of dropping it', () => {
    const pgn = `[Event "Test"]
[Result "*"]

1. e4 e5 {unterminated comment`;
    const games = parsePgnText(pgn);
    expect(games.length).toBe(1);
    expect(games[0].moves.length).toBe(2);
  });
});

describe('START_FEN', () => {
  it('should be the standard starting position', () => {
    expect(START_FEN).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });
});

describe('parsePgnText input limits', () => {
  it('caps the number of parsed games (no unbounded work)', () => {
    const game = '[Event "G"]\n\n1. e4 e5 *';
    const many = Array.from({ length: 600 }, () => game).join('\n\n');
    const games = parsePgnText(many);
    expect(games.length).toBe(500); // MAX_GAMES
  });

  it('skips a single pathologically large game instead of freezing', () => {
    const huge = '[Event "X"]\n\n{' + 'a'.repeat(200_001) + '} 1. e4 *';
    const games = parsePgnText(huge);
    expect(games.length).toBe(0);
  });
});

describe('parsePgnTextWithSource', () => {
  it('liefert den Originaltext je Spiel — auch hinter einem übersprungenen Spiel passt der Index', () => {
    const pgn = '[Event "A"]\n[Result "*"]\n\n1. e4 (1. d4 {Damen}) e5 {[%alt c5]gut} *\n\n'
      + '[Event "Kaputt"]\n[Result "*"]\n\n1. Kz9 *\n\n'
      + '[Event "B"]\n[Result "*"]\n\n1. c4 *\n';

    const parsed = parsePgnTextWithSource(pgn);

    expect(parsed.map(p => p.game.headers['Event'])).toEqual(['A', 'B']);
    expect(parsed[0].raw).toBe('[Event "A"]\n[Result "*"]\n\n1. e4 (1. d4 {Damen}) e5 {[%alt c5]gut} *');
    expect(parsed[1].raw).toBe('[Event "B"]\n[Result "*"]\n\n1. c4 *');
    expect(parsePgnText(pgn).length).toBe(2);             // alte Funktion unverändert
  });
});

describe('Partie-Trennung wie der Server (CRLF, BOM, ohne Leerzeile)', () => {
  // Drei Linien, wie sie ein Windows-/ChessBase-Export ablegt. Der Server (PgnMoveTree.ParseSections)
  // sieht in allen Schreibweisen drei Abschnitte; der Client muss dieselben drei in derselben Reihenfolge
  // liefern, sonst meint der gameIndex der Stellungssuche eine andere Linie.
  const lines = [
    '[Event "Rep"]\n[White "L1"]\n[Black "Kap"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *',
    '[Event "Rep"]\n[White "L2"]\n[Black "Kap"]\n[Result "*"]\n\n1. d4 d5 *',
    '[Event "Rep"]\n[White "L3"]\n[Black "Kap"]\n[Result "*"]\n\n1. c4 *',
  ];
  const names = (pgn: string) => parsePgnText(pgn).map(g => g.headers['White']);
  const moveCounts = (pgn: string) => parsePgnText(pgn).map(g => g.moves.length);

  it('LF mit Leerzeile (bisheriger Fall) bleibt bei drei Linien', () => {
    expect(names(lines.join('\n\n'))).toEqual(['L1', 'L2', 'L3']);
  });

  it('CRLF-Datei liefert alle drei Linien statt nur der letzten', () => {
    const crlf = lines.join('\n\n').replace(/\n/g, '\r\n') + '\r\n';
    expect(names(crlf)).toEqual(['L1', 'L2', 'L3']);
    expect(moveCounts(crlf)).toEqual([3, 2, 1]);
  });

  it('BOM vor einer CRLF-Datei stört nicht', () => {
    const bom = '\uFEFF' + lines.join('\n\n').replace(/\n/g, '\r\n');
    expect(names(bom)).toEqual(['L1', 'L2', 'L3']);
    expect(parsePgnText(bom)[0].headers['Event']).toBe('Rep');
  });

  it('ohne Leerzeile zwischen den Partien wird trotzdem an jedem [Event getrennt', () => {
    expect(names(lines.join('\n'))).toEqual(['L1', 'L2', 'L3']);
    expect(names(lines.join('\n').replace(/\n/g, '\r\n'))).toEqual(['L1', 'L2', 'L3']);
  });

  it('alte Mac-Zeilenenden (nur CR) werden ebenso gelesen', () => {
    expect(names(lines.join('\n\n').replace(/\n/g, '\r'))).toEqual(['L1', 'L2', 'L3']);
  });

  it('der Originaltext je Partie kommt mit LF zurück', () => {
    const parsed = parsePgnTextWithSource(lines.join('\n\n').replace(/\n/g, '\r\n'));
    expect(parsed.length).toBe(3);
    expect(parsed[1].raw).toBe(lines[1]);
  });

  it('splitPgnGames (Trenner für Einzel-Parser wie die Flashcards) liefert dieselben drei Abschnitte', () => {
    const blocks = splitPgnGames('\uFEFF' + lines.join('\n').replace(/\n/g, '\r\n'));
    expect(blocks.length).toBe(3);
    expect(blocks.map(b => b.trim())).toEqual(lines);
  });
});

const REAL_LINE = '[Event "Lifetime Repertoires: Martinovićs Französisch"]\n[Round "004.002"]\n'
  + '[White "1A | 2.Sf3 | Weiß spielt 6.Lxa3"]\n[Black "1) Weiß spielt ohne 2.d4"]\n'
  + '[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]\n[Result "*"]\n\n'
  + '{Liebe Schachfreunde. Es gibt nichts weniger kritisches als wenn unser Gegner nicht ausnutzt, dass er \n2.d4\n'
  + 'spielen kann.} 1. e4 {[%tqu "En","find the move","","","e7e6","",10]} e6 {[%cal Gd7d5][%alt c5 e5]Bereits '
  + 'nach diesem Zug.} 2. Nf3 {Dieser Zug hat fast keine eigenständige Bedeutung.} d5 3. e5 (3.Nc3 Nf6 4.e5 Nfd7 5.d4 '
  + '{werden wir später sehen.}) (3.exd5 exd5 4.d4 {geht über in die Abtauschvariante.}) (3.d3 {ist hier in der '
  + 'Zugfolge }) {2.d3 d5 3.Nf3 analysiert.} c5 4. b4 {[%cal Bb4c5][%csl Rc5]} ({Dieses Gambit nach 2.Sf3.} 4.c3 '
  + '{ist besser:} 4...Nc6 5.d4 {würde überleiten.}) cxb4 {[%alt b6]Es gibt auch gute Alternativen.} 5. a3 *\n';

describe('Varianten: Hauptlinie ohne Varianten, Varianten als Baum (1.051.1)', () => {
  it('echte Chessable-Linie: alle Hauptzüge gelesen, Kommentare der Hauptlinie ohne Variantentext', () => {
    const [game] = parsePgnText(REAL_LINE);
    expect(game.moves.map(m => m.san)).toEqual(['e4', 'e6', 'Nf3', 'd5', 'e5', 'c5', 'b4', 'cxb4', 'a3']);
    expect(game.comments[4]).toBe('2.d3 d5 3.Nf3 analysiert.');
    expect(game.comments[6]).toBeUndefined();
    expect(game.comments[7]).toBe('Es gibt auch gute Alternativen.');
  });

  it('parseGameVariations hängt die Varianten an den Zug, den sie ersetzen — Kommentare an ihrer Stelle', () => {
    const [p] = parsePgnTextWithSource(REAL_LINE);
    const v = parseGameVariations(p.raw, p.game);
    expect(Object.keys(v).map(Number).sort((a, b) => a - b)).toEqual([4, 6]);
    expect(v[4].length).toBe(3);
    expect(v[4][0].map(i => i.kind === 'move' ? i.label : i.kind)).toEqual(['3.Nc3', 'Nf6', '4.e5', 'Nfd7', '5.d4', 'comment']);
    expect(v[4][2]).toEqual([jasmine.objectContaining({ label: '3.d3' }), { kind: 'comment', text: 'ist hier in der Zugfolge' }]);
    // Variante, die mit einem Kommentar beginnt; nach einem Kommentar trägt der schwarze Zug wieder seine Nummer
    expect(v[6][0].map(i => i.kind === 'move' ? i.label : (i as { text: string }).text))
      .toEqual(['Dieses Gambit nach 2.Sf3.', '4.c3', 'ist besser:', '4...Nc6', '5.d4', 'würde überleiten.']);
  });

  it('aufeinanderfolgende Kommentare verwerfen das Spiel nicht', () => {
    const [game] = parsePgnText('[Event "x"]\n[Result "*"]\n\n{Intro} {mehr} 1. e4 {[%cal Ge2e4]} {Text} e5 *\n');
    expect(game.moves.map(m => m.san)).toEqual(['e4', 'e5']);
    expect(game.comments[-1]).toBe('Intro mehr');
    expect(game.comments[0]).toBe('Text');
  });
});

describe('Chessables Null-Zug („--")', () => {
  // Einleitungs-/Erklärlinien enden bei Chessable mit einem Null-Zug. chess.js kennt ihn nicht und
  // verwarf früher die GANZE Partie — die Linie fehlte in Repertoire-Ansicht und Zugliste.
  const INTRO = '[Event "The Gold Standard 1.e4"]\n[Round "002.002"]\n[White "Introduction"]\n'
    + `[FEN "${START_FEN}"]\n[Result "*"]\n\n`
    + '1. e4 {Hallo und willkommen zum Kurs.} 1... -- {Hier geht es weiter mit 1.d4 als Vergleich.} *\n';

  it('die Linie wird gelesen, der Kommentar dahinter bleibt erhalten', () => {
    const [game] = parsePgnText(INTRO);
    expect(game).toBeTruthy();
    expect(game.moves.map(m => m.san)).toEqual(['e4']);
    expect(game.comments[0]).toBe('Hallo und willkommen zum Kurs. Hier geht es weiter mit 1.d4 als Vergleich.');
  });

  it('auch mit Variante und ohne Zugnummer vor dem Null-Zug', () => {
    const pgn = '[Event "x"]\n[Result "*"]\n\n1. e4 {Intro} -- ({Vergleich} 1.d4 d5) {Schluss} *\n';
    const [p] = parsePgnTextWithSource(pgn);
    expect(p.game.moves.map(m => m.san)).toEqual(['e4']);
    expect(p.game.comments[0]).toBe('Intro Schluss');
    const v = parseGameVariations(p.raw, p.game);
    expect(v[0][0].map(i => i.kind === 'move' ? i.label : (i as { text: string }).text)).toEqual(['Vergleich', '1.d4', 'd5']);
  });

  it('ein Gedankenstrich im Kommentar bleibt stehen', () => {
    const [game] = parsePgnText('[Event "x"]\n[Result "*"]\n\n1. e4 {kurz -- und knapp} e5 *\n');
    expect(game.moves.map(m => m.san)).toEqual(['e4', 'e5']);
    expect(game.comments[0]).toBe('kurz -- und knapp');
  });

  it('Rochaden und Ergebnisse werden nicht angetastet', () => {
    const [game] = parsePgnText('[Event "x"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 O-O 1/2-1/2\n');
    expect(game.moves.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'O-O']);
  });
});

// 0.712.0: große Chessable-Repertoire (6 MB, 1220 Linien) — vorher endete der Browser nach 2 MB/500 Partien.
describe('pgn-parser: großes Repertoire in Portionen', () => {
  const game = (i: number) => `[Event "R"]\n[Round "${i}"]\n[White "Linie ${i}"]\n[Black "Kapitel"]\n\n1. e4 e5 2. Nf3 *\n`;
  const many = Array.from({ length: 620 }, (_, i) => game(i)).join('\n');

  it('exceedsSyncLimits erkennt mehr als 500 Partien bzw. mehr als 2 MB', () => {
    expect(exceedsSyncLimits(game(1))).toBeFalse();
    expect(exceedsSyncLimits(many)).toBeTrue();
    expect(exceedsSyncLimits('x'.repeat(2_000_001))).toBeTrue();
  });

  it('der Vorgabe-Weg deckelt bei 500, unbounded und async lesen alle', async () => {
    expect(parsePgnText(many).length).toBe(500);
    expect(parsePgnText(many, { unbounded: true }).length).toBe(620);
    const progress: number[] = [];
    const parsed = await parsePgnTextWithSourceAsync(many, undefined, done => progress.push(done));
    expect(parsed.length).toBe(620);
    expect(parsed[619].game.headers['White']).toBe('Linie 619');
    expect(progress[progress.length - 1]).toBe(620);
  });
});


describe('eingerückte Kopfzeile (piratechess bis 2026-11-10)', () => {
  // piratechess schrieb „[ChessableColor …]" mit 24 Leerzeichen davor, gefolgt von einer Leerzeichen-Zeile. Die
  // Zeile blieb im Zugtext, ihre zwei Wörter zählten als Züge, jeder Kommentar landete zwei Halbzüge zu spät.
  const PGN = '[Event "Kurs"]\n[Result "*"]\n[ChessableOid "75350264"]\n'
    + '                        [ChessableColor "white"]\n                        \n'
    + '1. e4 {[%alt d4 Nf3 c4]} c5 2. Nf3 e6 {Flexibel.} 3. d4 cxd4 4. Nxd4 {[%alt c3]} Nc6 *';

  it('liest die eingerückte Zeile als Header und hängt die Kommentare an den richtigen Zug', () => {
    const [g] = parsePgnText(PGN);
    expect(g.headers['ChessableColor']).toBe('white');
    expect(g.headers['ChessableOid']).toBe('75350264');
    expect(g.moves.length).toBe(8);
    expect(g.moves[3].san).toBe('e6');
    expect(g.comments[3]).toBe('Flexibel.');
    expect(g.comments[5]).toBeUndefined();
  });

  it('nimmt eingerückt nur echte Tag-Paare, keine Zugtext-Zeile mit eckigen Klammern', () => {
    const [g] = parsePgnText('[Event "x"]\n[Result "*"]\n\n1. e4 {Siehe\n  [Kapitel 3]\n} e5 2. Nf3 *');
    expect(g.moves.length).toBe(3);
    expect(g.comments[0]).toContain('[Kapitel 3]');
  });
});
