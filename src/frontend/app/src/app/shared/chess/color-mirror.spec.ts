import { Chess } from 'chess.js';
import { mirrorFen, mirrorSquare, mirrorUci, mirrorUciLine, whiteToMoveView } from './color-mirror';

describe('Farbspiegel (color-mirror)', () => {
  it('Felder: Linie bleibt, Reihe r → 9 − r', () => {
    expect(mirrorSquare('e2')).toBe('e7');
    expect(mirrorSquare('a1')).toBe('a8');
    expect(mirrorSquare('h8')).toBe('h1');
    expect(mirrorSquare('-')).toBe('-');
  });

  it('UCI-Züge samt Umwandlung', () => {
    expect(mirrorUci('e7e8q')).toBe('e2e1q');
    expect(mirrorUci('g8f6')).toBe('g1f3');
    expect(mirrorUciLine('e7e5 g1f3  b8c6')).toBe('e2e4 g8f6 b1c3');
  });

  it('Bauern laufen nach dem Spiegeln in die richtige Richtung (nicht bloß Farben getauscht)', () => {
    // Schwarz am Zug, schwarzer Bauer e7 kann nach e5 → gespiegelt: Weiß am Zug, weißer Bauer e2 nach e4.
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const mirrored = mirrorFen(fen);
    expect(mirrored).toBe('rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq e6 0 1');
    const chess = new Chess(mirrored);
    expect(chess.move({ from: 'e2', to: 'e4' })).toBeTruthy();
  });

  it('Rochaderechte werden getauscht und bleiben in KQkq-Reihenfolge', () => {
    expect(mirrorFen('r3k2r/8/8/8/8/8/8/R3K2R b Kq - 3 20').split(' ')[2]).toBe('Qk');
    expect(mirrorFen('r3k2r/8/8/8/8/8/8/R3K2R b k - 0 1').split(' ')[2]).toBe('K');
    expect(mirrorFen('4k3/8/8/8/8/8/8/4K3 b - - 0 1').split(' ')[2]).toBe('-');
  });

  it('e.p.-Feld wird gespiegelt, Zähler bleiben', () => {
    const m = mirrorFen('4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 40').split(' ');
    expect(m[3]).toBe('e6');
    expect(m[4]).toBe('0');
    expect(m[5]).toBe('40');
    // Gespiegelt ist der e.p.-Schlag legal: weißer Bauer d5 schlägt auf e6.
    expect(new Chess(m.join(' ')).move({ from: 'd5', to: 'e6' })).toBeTruthy();
  });

  it('zweimal spiegeln ergibt das Original', () => {
    const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 4 4';
    expect(mirrorFen(mirrorFen(fen))).toBe(fen);
  });

  it('illegale Muster-Stellung (ohne König) wird trotzdem gespiegelt', () => {
    expect(mirrorFen('8/8/8/8/8/8/p7/8 b - - 0 1')).toBe('8/P7/8/8/8/8/8/8 w - - 0 1');
  });

  it('Aufgabe mit Schwarz am Zug: Stellung, Sicht und Lösungslinie gespiegelt, Lösung spielbar', () => {
    // Schwarz setzt mit Dh4# matt (Narrenmatt) — gespiegelt setzt Weiß mit Dh5# matt.
    const task = {
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2',
      orientation: 'black' as const,
      solutionMoves: 'd8h4',
    };
    const view = whiteToMoveView(task, true);
    expect(view.orientation).toBe('white');
    expect(view.solutionMoves).toBe('d1h5');
    const chess = new Chess(view.fen);
    chess.move({ from: 'd1', to: 'h5' });
    expect(chess.isCheckmate()).toBeTrue();
    expect(task.fen).toContain(' b ');   // Original unverändert
  });

  it('Weiß am Zug oder Schalter aus: dieselbe Aufgabe', () => {
    const white = { fen: new Chess().fen(), orientation: 'white' as const, solutionMoves: 'e2e4' };
    expect(whiteToMoveView(white, true)).toBe(white);
    const black = { fen: '4k3/8/8/8/8/8/8/4K3 b - - 0 1', orientation: 'black' as const };
    expect(whiteToMoveView(black, false)).toBe(black);
    expect('solutionMoves' in whiteToMoveView(black, true)).toBeFalse();
  });
});
