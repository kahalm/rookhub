import { moveNumber, numberedFrom, numberedLine, numberedMove } from './move-number';

describe('move-number (Anzeige, DESIGN 5.14)', () => {
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

  it('ohne Leerzeichen; Schwarz mit EINEM Auslassungszeichen, nicht mit drei Punkten', () => {
    const ellipsis = String.fromCharCode(0x2026);
    expect(moveNumber(12, true)).toBe('12.');
    expect(moveNumber('12', false)).toBe('12' + ellipsis);
    expect(numberedMove(1, true, 'e4')).toBe('1.e4');
    expect(numberedMove(1, false, 'e5')).toBe('1' + ellipsis + 'e5');
  });

  it('Weiß am Zug: Nummer vor jedem weißen Zug', () => {
    expect(numberedLine(undefined, ['e4', 'e5', 'Nf3'])).toBe('1.e4 e5 2.Nf3');
    expect(numberedLine('4k3/8/8/8/8/8/4P3/4K3 w - - 0 23', ['e4', 'Kd7', 'Kd2'])).toBe('23.e4 Kd7 24.Kd2');
  });

  it('Schwarz am Zug: nur der erste schwarze Zug trägt eine Nummer', () => {
    expect(numberedLine(AFTER_E4, ['e5'])).toBe('1…e5');
    expect(numberedLine(AFTER_E4, ['e5', 'Nf3', 'Nc6', 'Bb5'])).toBe('1…e5 2.Nf3 Nc6 3.Bb5');
    expect(numberedFrom(17, false, ['Rxh2+', 'Kxh2'])).toBe('17…Rxh2+ 18.Kxh2');
  });

  it('lässt Schach- und Mattzeichen stehen', () => {
    expect(numberedLine(null, ['f3', 'e5', 'g4', 'Qh4#'])).toBe('1.f3 e5 2.g4 Qh4#');
    expect(numberedLine('6k1/5ppp/8/8/8/8/8/3r2K1 b - - 0 40', ['Rd1#'])).toBe('40…Rd1#');
  });

  it('kürzt auf maxPlies; leere Folge und FEN ohne Zugzahl', () => {
    expect(numberedLine(AFTER_E4, ['e5', 'Nf3', 'Nc6'], 2)).toBe('1…e5 2.Nf3');
    expect(numberedLine(AFTER_E4, [])).toBe('');
    expect(numberedLine('4k3/8/8/8/8/8/4P3/4K3 b - -', ['Kd7', 'e4'])).toBe('1…Kd7 2.e4');
  });
});
