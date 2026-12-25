import { mainline, numberedSan } from '../../analysis/analysis-tree';
import { parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import {
  analysisShareUrl, lineShareTarget, positionTree, shareLineName, sharePgn, shareTitle, treeShareTarget,
} from './repertoire-share.util';

const LINE_A = `[Event "Rep"]
[White "Line 1: Open Sicilian"]
[Black "Sicilian"]
[Result "*"]

1. e4 {Best by test} c5 2. Nf3 (2. c3 {Alapin} d5) d6 3. d4 {[%cal Gd4c5] Open it} *
`;
const LINE_B = `[Event "Rep"]
[White "Line 2: French"]
[Black "French"]
[Result "*"]

1. e4 e6 2. d4 {Main} d5 *
`;

function parse(pgn: string) {
  const p = parsePgnTextWithSource(pgn);
  return { games: p.map(x => x.game), raws: p.map(x => x.raw) };
}

describe('repertoire-share.util', () => {
  it('Linienname: White (Chessable), sonst Opening, sonst Kapitel; Platzhalter zählen nicht', () => {
    expect(shareLineName({ White: 'Line 3', Black: 'Najdorf' })).toBe('Line 3');
    expect(shareLineName({ White: '?', Opening: 'Sicilian Defense', Black: 'Ch' })).toBe('Sicilian Defense');
    expect(shareLineName({ White: '?', Black: 'Kapitel 2' })).toBe('Kapitel 2');
    expect(shareLineName({ White: '-' })).toBeNull();
  });

  it('Linie: Varianten bleiben, Kommentare der Hauptlinie kommen in den Baum, Stelle = Halbzug', () => {
    const { games, raws } = parse(LINE_A);
    const t = lineShareTarget({ repertoireId: 7, repertoireName: 'Weiß', game: games[0], raw: raws[0], ply: 3, flipped: false })!;
    const line = mainline(t.root);
    expect(line.map(n => n.san)).toEqual(['e4', 'c5', 'Nf3', 'd6', 'd4']);
    expect(line[0].comment).toBe('Best by test');
    expect(line[4].comment).toContain('Open it');
    expect(line[1].children.map(c => c.san)).toEqual(['Nf3', 'c3']);   // Variante 2. c3
    expect(t.current).toBe(line[2]);
    expect(numberedSan(t.current)).toBe('2.Nf3');
  });

  it('Namensvorschlag „Repertoire · Linie · Zug“, an der Ausgangsstellung ohne Zug', () => {
    const { games, raws } = parse(LINE_A);
    const at = (ply: number) => lineShareTarget({ repertoireId: 1, repertoireName: 'Weiß', game: games[0], raw: raws[0], ply, flipped: false })!;
    expect(shareTitle(at(4))).toBe('Weiß · Line 1: Open Sicilian · 2...d6');
    expect(shareTitle(at(0))).toBe('Weiß · Line 1: Open Sicilian');
  });

  it('PGN: Kopf mit Repertoire · Linie, Varianten und Kommentare im Zugtext', () => {
    const { games, raws } = parse(LINE_A);
    const t = lineShareTarget({ repertoireId: 1, repertoireName: 'Weiß', game: games[0], raw: raws[0], ply: 1, flipped: false })!;
    const pgn = sharePgn(t);
    expect(pgn).toContain('[Event "Weiß · Line 1: Open Sicilian"]');
    expect(pgn).toContain('{Best by test}');
    expect(pgn).toContain('(2. c3');
  });

  it('Analysebrett-Link: Ausgangsstellung, Züge bis zur Stelle, Schwarz-Sicht und Titel', () => {
    const { games, raws } = parse(LINE_A);
    const t = lineShareTarget({ repertoireId: 1, repertoireName: 'Weiß', game: games[0], raw: raws[0], ply: 2, flipped: true })!;
    const url = new URL(analysisShareUrl('https://rh.test', t));
    expect(url.pathname).toBe('/analysis');
    expect(url.searchParams.get('moves')).toBe('e2e4 c7c5');
    expect(url.searchParams.get('orientation')).toBe('black');
    expect(url.searchParams.get('title')).toBe('Weiß');
    expect(url.searchParams.get('sub')).toBe('Line 1: Open Sicilian · 1...c5');
  });

  it('großer Baum: begrenzt für den Raum, das Kapitel für den Link trägt trotzdem alle Linien und die Zahl der fehlenden steht dabei', () => {
    const { games, raws } = parse(LINE_A + '\n' + LINE_B);
    const base = { repertoireId: 1, repertoireName: 'Weiß', games, raws, sans: ['e4'], flipped: false };
    const all = treeShareTarget(base)!;
    expect(all.missingLines).toBe(0);
    const cut = treeShareTarget({ ...base, maxNodes: 4 })!;
    expect(cut.missingLines).toBe(2);
    expect(cut.chapterPgn).toBe(all.chapterPgn!);
    expect(cut.chapterPgn).toContain('Line 2: French');
    expect(treeShareTarget({ ...base, maxNodes: 8 })!.missingLines).toBe(1);   // die erste Linie passt ganz
  });

  it('Baum: alle Linien durch die Stellung, Stelle am Ende des Wegs, Kommentare beider Linien', () => {
    const { games, raws } = parse(LINE_A + '\n' + LINE_B);
    const res = positionTree(games, raws, ['e4'])!;
    expect(res.gameIndices).toEqual([0, 1]);
    expect(res.current.san).toBe('e4');
    expect(res.current.children.map(c => c.san)).toEqual(['c5', 'e6']);
    expect(res.current.comment).toBe('Best by test');
    expect(positionTree(games, raws, ['e4', 'e6'])!.gameIndices).toEqual([1]);
    expect(positionTree(games, raws, ['d4'])).toBeNull();
  });

  it('Baum: an der Knotengrenze wächst er nicht weiter, die übrigen Linien werden gezählt', () => {
    const { games, raws } = parse(LINE_A + '\n' + LINE_B);
    const res = positionTree(games, raws, [], 7)!;
    expect(res.gameIndices).toEqual([0, 1]);
    expect(res.missing).toBe(1);   // Linie A hat 7 Knoten (5 Hauptlinie + 2 Variante), dann ist Schluss
  });

  it('Baum-Ziel: mehrere Linien als Kapitel für den Link, eine Linie trägt ihren Namen', () => {
    const { games, raws } = parse(LINE_A + '\n' + LINE_B);
    const many = treeShareTarget({ repertoireId: 1, repertoireName: 'Weiß', games, raws, sans: ['e4'], flipped: false })!;
    expect(many.lineName).toBeNull();
    expect(many.chapterPgn).toContain('[Event "Line 1: Open Sicilian"]');
    expect(many.chapterPgn).toContain('[Event "Line 2: French"]');
    const one = treeShareTarget({ repertoireId: 1, repertoireName: 'Weiß', games, raws, sans: ['e4', 'e6'], flipped: false })!;
    expect(one.lineName).toBe('Line 2: French');
    expect(one.chapterPgn).toBeNull();
  });
});
