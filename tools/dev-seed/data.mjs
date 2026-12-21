// Testdaten für den lokalen Entwicklungs-Stack: erfundene Konten, gemeinfreie Partien (19. Jahrhundert), eigene Stellungen.
// Namen, die der Lauf wiederfinden muss, beginnen mit „Demo“ bzw. „demo_“.

/** Die Konten sind absichtlich überall gleich und öffentlich bekannt — deshalb läuft seed.mjs nur gegen localhost. */
export const PASSWORD = 'demo-rookhub-lokal';
export const USERS = ['demo_anna', 'demo_bernd'];

export const GAMES_PGN = `[Event "Pariser Oper"]
[Site "Paris"]
[Date "1858.??.??"]
[Round "?"]
[White "Morphy, Paul"]
[Black "Herzog Karl / Graf Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5
11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0

[Event "Unsterbliche Partie"]
[Site "London"]
[Date "1851.06.21"]
[Round "?"]
[White "Anderssen, Adolf"]
[Black "Kieseritzky, Lionel"]
[Result "1-0"]

1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6
11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8 15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+
20. Ke2 Na6 21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7# 1-0

[Event "Immergrüne Partie"]
[Site "Berlin"]
[Date "1852.??.??"]
[Round "?"]
[White "Anderssen, Adolf"]
[Black "Dufresne, Jean"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7
11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3
20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7# 1-0
`;

export const REPERTOIRE = {
  name: 'Demo: Italienisch für Weiß',
  pgn: `[Event "Italienisch"]
[White "?"]
[Black "?"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 a6 8. Bb3 Ba7 9. h3 *

[Event "Zweispringerspiel"]
[White "?"]
[Black "?"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Be7 5. O-O O-O 6. Re1 d6 7. c3 Na5 8. Bb5 a6 9. Ba4 b5 10. Bc2 c5 *
`,
};

// Kurs-Linien: [White] = Titel, [Black] = Kapitel, [Round] = Reihenfolge (PgnImportService.ParsePgn).
const LINES = [
  ['001.001', 'Grundreihe', 'Matt in einem Zug', '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', '1. Rd8# {Die eigenen Bauern nehmen dem König jedes Feld.}'],
  ['001.002', 'Schäfermatt', 'Matt in einem Zug', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', '1. Qxf7# {f7 deckt nur der König, der Läufer deckt die Dame.}'],
  ['001.003', 'Ersticktes Matt', 'Matt in einem Zug', '6rk/6pp/8/6N1/8/8/6PP/6K1 w - - 0 1', '1. Nf7# {Alle Fluchtfelder sind von eigenen Figuren besetzt.}'],
  ['001.004', 'Turmleiter', 'Matt in einem Zug', '7k/R7/1R6/8/8/8/8/K7 w - - 0 1', '1. Rb8# {Ein Turm sperrt die siebte Reihe, der andere setzt matt.}'],
  ['002.001', 'Springergabel', 'Material und Endspiel', '4k3/8/8/3N3q/8/8/8/4K3 w - - 0 1', '1. Nf6+ {König und Dame zugleich.} Ke7 2. Nxh5'],
  ['002.002', 'Opposition', 'Material und Endspiel', '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', '1. Kd6 Kd8 2. e6 Ke8 3. e7 Kf7 4. Kd7 {Der Bauer zieht ein.}'],
];
export const COURSE = {
  // Der Dateiname ist der Schlüssel des Buchs auf dem Server; daran erkennt der nächste Lauf den Kurs wieder.
  fileName: 'demo-erste-taktik.pgn',
  displayName: 'Demo-Kurs: Erste Taktik',
  pgn: LINES.map(([round, title, chapter, fen, moves]) =>
    `[Event "Demo-Kurs"]\n[Round "${round}"]\n[White "${title}"]\n[Black "${chapter}"]\n[Result "*"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n${moves} *\n`).join('\n'),
};
