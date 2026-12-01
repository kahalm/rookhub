import { CLASSICAL, moveTimes, parseTimeControl, pliesFrom, spentText } from './move-time.util';
import { parsePgnText } from './pgn-parser';

/** Zeit je Zug aus den Restzeiten (1.078.0). */
describe('move-time.util', () => {
  const min = (m: number) => m * 60;
  /** Uhren nur für Weiß, Schlüssel = Zugnummer → Halbzug-Index (2 × (n − 1)). */
  const white = (byMove: Record<number, number>) =>
    Object.fromEntries(Object.entries(byMove).map(([n, s]) => [2 * (Number(n) - 1), s]));
  const spentOfWhite = (times: ReturnType<typeof moveTimes>, moves: number[]) => moves.map(n => times[2 * (n - 1)]?.spent ?? null);

  it('liest TimeControl', () => {
    expect(parseTimeControl('180+2')).toEqual([{ moves: null, base: 180, inc: 2 }]);
    expect(parseTimeControl('40/5400+30:1800+30')).toEqual([...CLASSICAL]);
    expect(parseTimeControl('600')).toEqual([{ moves: null, base: 600, inc: 0 }]);
    for (const raw of [null, '', '?', '-', '*60', '0+0', 'abc']) expect(parseTimeControl(raw)).withContext(String(raw)).toBeNull();
  });

  it('zählt Halbzüge ab der Stellung', () => {
    expect(pliesFrom(undefined, 3)).toEqual([{ color: 'w', moveNumber: 1 }, { color: 'b', moveNumber: 1 }, { color: 'w', moveNumber: 2 }]);
    expect(pliesFrom('8/8/8/8/8/8/8/K1k5 b - - 0 12', 2)).toEqual([{ color: 'b', moveNumber: 12 }, { color: 'w', moveNumber: 13 }]);
  });

  it('formatiert die verbrauchte Zeit', () => {
    expect(spentText(30)).toBe('0:30');
    expect(spentText(180)).toBe('3:00');
    expect(spentText(750)).toBe('12:30');
    expect(spentText(3720)).toBe('1:02:00');
    expect(spentText(-5)).toBe('0:00');
  });

  it('ohne Uhren: nichts', () => {
    expect(moveTimes(pliesFrom(null, 4), null)).toEqual([null, null, null, null]);
    expect(moveTimes(pliesFrom(null, 4), {})).toEqual([null, null, null, null]);
  });

  it('notierte Minuten: gleiche Minute über mehrere Züge wird gleichmäßig verteilt (90 + 30 angenommen)', () => {
    // 89 nach Zug 1, dann viermal …, 88 nach Zug 5: roh 1:00, 0:30, 0:30, 0:30, 1:30
    const times = moveTimes(pliesFrom(null, 10), white({ 1: min(89), 2: min(89), 3: min(89), 4: min(89), 5: min(88) }));
    expect(spentOfWhite(times, [1, 2, 3, 4, 5])).toEqual([60, 45, 45, 45, 45]);
    expect(times[0]).toEqual({ spent: 60, remaining: min(89), estimated: true });
    expect(times[1]).toBeNull();   // Schwarz ohne Uhr
  });

  it('notierte Minuten: Züge ohne notierte Uhr zwischen zwei Uhren bekommen ihren Anteil', () => {
    const times = moveTimes(pliesFrom(null, 10), white({ 1: min(89), 5: min(80) }));
    expect(spentOfWhite(times, [2, 3, 4, 5])).toEqual([165, 165, 165, 165]);   // (4 × 30 s + 9 min) / 4
    expect(times[2]).toEqual({ spent: 165, remaining: null, estimated: true });
  });

  it('notierte Minuten: nie negativ, auch wenn die Uhr mehr steigt als das Inkrement', () => {
    const times = moveTimes(pliesFrom(null, 10), white({ 1: min(85), 2: min(87), 3: min(86), 4: min(84) }));
    const spent = spentOfWhite(times, [1, 2, 3, 4]);
    expect(spent.every(s => s != null && s >= 0)).toBeTrue();
    // Summe bleibt der echte Verbrauch: 90 + 4 × 0:30 − 84 − Fensterhälfte
    // (auf 5 s gerundet je Zug)
    expect(Math.abs(spent.reduce((a, b) => a! + b!, 0)! - (min(90) + 120 - min(84) - 30))).toBeLessThanOrEqual(10);
  });

  it('notierte Minuten: +30 Minuten nach Zug 40', () => {
    const times = moveTimes(pliesFrom(null, 90), white({ 38: min(10), 39: min(9), 40: min(38), 41: min(37) }));
    expect(spentOfWhite(times, [39, 40, 41])).toEqual([90, 90, 90]);
  });

  it('notierte Minuten: Bonus erst einen Zug später notiert', () => {
    const times = moveTimes(pliesFrom(null, 90), white({ 38: min(10), 39: min(9), 40: min(8), 41: min(37) }));
    expect(spentOfWhite(times, [39, 40, 41])).toEqual([90, 90, 90]);
  });

  it('notierte Minuten: kein Sprung über Zug 40 → kein Bonus', () => {
    const times = moveTimes(pliesFrom(null, 90), white({ 38: min(10), 39: min(9), 41: min(7) }));
    expect(spentOfWhite(times, [39, 40, 41])).toEqual([90, 90, 90]);
  });

  it('sekundengenaue Online-Uhren mit TimeControl 180+2: genaue Differenz, keine Glättung', () => {
    // 1. e4 3:00 e5 3:00 2. Nf3 2:55 Nc6 2:57 3. Bb5 2:56
    const clocks = { 0: 180, 1: 180, 2: 175, 3: 177, 4: 176 };
    const times = moveTimes(pliesFrom(null, 5), clocks, '180+2');
    expect(times.map(t => t?.spent)).toEqual([0, 0, 7, 5, 1]);
    expect(times.every(t => t?.estimated === false)).toBeTrue();
    expect(times[2]!.remaining).toBe(175);
  });

  it('sekundengenaue Uhren: fehlt die vorige Uhr, bleibt der Zug leer', () => {
    const times = moveTimes(pliesFrom(null, 6), { 0: 179, 4: 170 }, '180+2');
    expect(times[0]!.spent).toBe(3);
    expect(times[4]).toBeNull();
  });

  it('Partieformular (Partie 241): alles nicht negativ, Summe je Seite = Verbrauch bis zur letzten Uhr', () => {
    const [g] = parsePgnText('[White "a"]\n[Black "b"]\n\n1. e4 c5 2. Nf3 e6 3. d4 cxd4 4. Nxd4 a6 5. Be2 Nf6 6. Nc3 Qc7 7. Qd3 Bb4 8. O-O {[%clk 1:31:00]} Nc6 {[%clk 1:24:00]} 9. Nxc6 {[%clk 1:30:00]} bxc6 {[%clk 1:24:00]} 10. Bg5 {[%clk 1:29:00]} Be7 11. Qe3 {[%clk 1:09:00]} h6 {[%clk 1:16:00]} 12. Bh4 {[%clk 1:07:00]} e5 {[%clk 1:15:00]} 13. h3 {[%clk 0:58:00]} d6 {[%clk 1:11:00]} 14. f4 {[%clk 0:56:00]} exf4 {[%clk 1:10:00]} 15. Rxf4 {[%clk 0:45:00]} g5 16. Rxf6 {[%clk 0:45:00]} Bxf6 17. Rf1 {[%clk 0:44:00]} Be5 {[%clk 1:08:00]} 18. Bf2 {[%clk 0:42:00]} Be6 {[%clk 1:06:00]} 19. Na4 {[%clk 0:39:00]} c5 {[%clk 1:04:00]} 20. Nc3 {[%clk 0:38:00]} Qa5 {[%clk 1:02:00]} 21. Qf3 {[%clk 0:29:00]} h5 {[%clk 0:59:00]} 22. Nd5 {[%clk 0:28:00]} g4 23. hxg4 {[%clk 0:25:00]} hxg4 {[%clk 1:00:00]} 24. Nf6+ {[%clk 0:25:00]} Ke7 {[%clk 0:55:00]} 25. Nxg4 {[%clk 0:24:00]} Bxb2 26. e5 {[%clk 0:24:00]} Rag8 27. Qb7+ {[%clk 0:21:00]} Kf8 28. Qb8+ Kg7 {[%clk 0:52:00]} 29. Qxb2 {[%clk 0:21:00]} d5 {[%clk 0:48:00]} 30. Qc1 {[%clk 0:18:00]} Kf8 {[%clk 0:48:00]} 31. Nf6 {[%clk 0:17:00]} Rg6 32. Be3 {[%clk 0:14:00]} d4 33. Bg5 c4 34. Bf3 Qxe5 35. Ne4 {[%clk 0:09:00]} 1/2-1/2');
    const times = moveTimes(pliesFrom(null, g.moves.length), g.clocks);
    const shown = times.filter(t => t);
    expect(shown.length).toBeGreaterThan(40);
    expect(shown.every(t => t!.spent >= 0 && t!.estimated)).toBeTrue();
    // Weiß: letzte Uhr 0:09 nach Zug 35 → 90 + 35 × 0:30 − 9 − 0:30 ≈ 98:00 verbraucht
    const whiteSum = times.filter((t, i) => t && i % 2 === 0).reduce((a, t) => a + t!.spent, 0);
    expect(Math.abs(whiteSum - (min(90) + 35 * 30 - min(9) - 30))).toBeLessThan(60);
  });
});
