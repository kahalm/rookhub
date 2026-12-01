import { formatClock, stripClock } from './clock.util';
import { moveTimes, pliesFrom } from './move-time.util';
import { withMoveTimes } from './pgn-emt.util';
import { parsePgnText } from './pgn-parser';

describe('withMoveTimes ([%emt], 1.082.0)', () => {
  const emts = (pgn: string) => [...pgn.matchAll(/\[%emt ([^\]]+)\]/g)].map(m => m[1]);

  it('Online-Uhren (Sekunden): genau, mit Inkrement aus TimeControl, direkt hinter dem [%clk]', () => {
    const pgn = '[Event "x"]\n[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:00]} e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55]} Nc6 {[%clk 0:02:50]} *\n';
    const out = withMoveTimes(pgn);
    expect(out).toContain('1. e4 {[%clk 0:03:00] [%emt 0:00:00]} e5 {[%clk 0:02:58] [%emt 0:00:04]}');
    expect(out).toContain('2. Nf3 {[%clk 0:02:55] [%emt 0:00:07]} Nc6 {[%clk 0:02:50] [%emt 0:00:10]} *');
    expect(out.startsWith('[Event "x"]\n[TimeControl "180+2"]\n\n')).toBeTrue();
  });

  it('notierte Minuten: dieselben geglätteten Werte wie die Zugliste (moveTimes, klassisch ohne TimeControl)', () => {
    const pgn = '1. d4 {[%clk 1:30:00]} d5 {[%clk 1:30:00]} 2. c4 {[%clk 1:30:00]} e6 {[%clk 1:28:00]} '
      + '3. Nc3 {[%clk 1:25:00]} Nf6 {[%clk 1:20:00]} 4. Bg5 {[%clk 1:25:00]} Be7 {[%clk 1:19:00]} *';
    const g = parsePgnText(pgn)[0];
    const expected = moveTimes(pliesFrom(null, g.moves.length), g.clocks, undefined);
    expect(expected.every(t => t?.estimated)).toBeTrue();
    expect(emts(withMoveTimes(pgn))).toEqual(expected.map(t => formatClock(t!.spent)));
    // geglättet, nicht bloß die Differenz der Minuten: 4. Bg5 bei gleicher Minute 1:25 bekommt trotzdem Zeit
    expect(emts(withMoveTimes(pgn))[6]).not.toBe('0:00:00');
  });

  it('ein schon vorhandenes [%emt] bleibt, kein zweites', () => {
    const pgn = '[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:00] [%emt 0:00:09]} e5 {[%clk 0:02:58]} *';
    const out = withMoveTimes(pgn);
    expect(out).toContain('1. e4 {[%clk 0:03:00] [%emt 0:00:09]} e5 {[%clk 0:02:58] [%emt 0:00:04]}');
    expect(emts(out).length).toBe(2);
    expect(withMoveTimes(out)).toBe(out);
  });

  it('ohne Uhren unverändert', () => {
    const pgn = '[Event "x"]\n\n1. e4 {Gut} e5 2. Nf3 (2. f4 exf4) Nc6 *\n';
    expect(withMoveTimes(pgn)).toBe(pgn);
    expect(withMoveTimes('')).toBe('');
  });

  it('Kommentartext, NAGs und Zugnummern bleiben', () => {
    const pgn = '[TimeControl "180+2"]\n\n1. e4 $1 {Gut [%clk 0:03:00] Idee} 1... e5!? {[%clk 0:02:58]} {zweiter} *';
    const out = withMoveTimes(pgn);
    expect(out).toBe('[TimeControl "180+2"]\n\n1. e4 $1 {Gut [%clk 0:03:00] [%emt 0:00:00] Idee} 1... e5!? {[%clk 0:02:58] [%emt 0:00:04]} {zweiter} *');
  });

  it('Varianten bleiben unberührt, Kommentare hinter einer Variante gehören zum Hauptzug davor', () => {
    const pgn = '[TimeControl "180+2"]\n\n1. e4 (1. d4 {[%clk 0:02:59]} d5 {[%clk 0:02:50]}) {[%clk 0:03:00]} e5 {[%clk 0:02:58]} *';
    const out = withMoveTimes(pgn);
    expect(out).toBe('[TimeControl "180+2"]\n\n1. e4 (1. d4 {[%clk 0:02:59]} d5 {[%clk 0:02:50]}) {[%clk 0:03:00] [%emt 0:00:00]} e5 {[%clk 0:02:58] [%emt 0:00:04]} *');
  });

  it('gegebene Zeiten: Zug ohne Uhr bekommt einen eigenen Kommentar, fehlende Zeit nichts', () => {
    const pgn = '1. e4 {[%clk 1:30:00]} e5 2. Nf3 *';
    const t = (spent: number) => ({ spent, remaining: null, estimated: true });
    expect(withMoveTimes(pgn, [t(30), t(210), null])).toBe('1. e4 {[%clk 1:30:00] [%emt 0:00:30]} e5 {[%emt 0:03:30]} 2. Nf3 *');
  });

  it('passt der Zug-Scan nicht zu den Zügen des Parsers, bleibt das PGN unverändert', () => {
    const pgn = '1. e4 {[%clk 1:30:00]} e5 *';
    const t = { spent: 5, remaining: null, estimated: false };
    expect(withMoveTimes(pgn, [t, t, t])).toContain('[%emt');
    expect(withMoveTimes('1. e4 {[%clk 1:30:00]} Zz9 *', [t, t])).toBe('1. e4 {[%clk 1:30:00]} Zz9 *');
  });

  it('mit [%emt] eingelesen: Kommentartext ohne die Auszeichnung, Uhren weiter lesbar', () => {
    const g = parsePgnText('[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:00] [%emt 0:00:05] Idee} e5 {[%clk 0:02:58] [%emt 0:00:04]} *')[0];
    expect(g.comments[0]).toBe('Idee');
    expect(g.comments[1]).toBeUndefined();
    expect(g.clocks).toEqual({ 0: 180, 1: 178 });
    expect(stripClock('[%clk 0:03:00] [%emt 0:00:05] Idee')).toBe('Idee');
    expect(stripClock('[%emt 0:00:05]')).toBeNull();
  });
});
