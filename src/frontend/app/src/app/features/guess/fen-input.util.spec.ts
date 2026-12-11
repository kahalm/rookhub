import { completeFen } from './fen-input.util';

describe('completeFen', () => {
  const maroczy = 'r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9';

  it('lässt eine volle FEN stehen (Leerraum zusammengezogen)', () => {
    expect(completeFen(`  ${maroczy.replace(' b ', '   b ')} `)).toBe(maroczy);
  });

  it('füllt fehlende Felder hinter Brett und Zugrecht auf', () => {
    expect(completeFen('r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq -'))
      .toBe('r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 1');
    expect(completeFen('8/8/8/4k3/8/8/8/4K3 w')).toBe('8/8/8/4k3/8/8/8/4K3 w - - 0 1');
  });

  it('lehnt Unbrauchbares ab', () => {
    expect(completeFen('')).toBeNull();
    expect(completeFen('hallo welt')).toBeNull();
    expect(completeFen('8/8/8/8/8/8/8/8 w - - 0 1')).toBeNull();            // keine Könige
    expect(completeFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1')).toBeNull();  // 7 Reihen
  });
});
