import {
  backToLineOffer, bookLineTolerance, evalInWords, isCloseToBookLine, OffPathPolicy, playerEvalText, whiteEvalToPlayerPawns,
} from './off-path-policy';

describe('evalInWords (d14-rk-matt-kuerzel-auch-gut)', () => {
  const t = (k: string, p?: any) => `${k}:${p?.n}`;
  it('schreibt ein Matt des Spielers aus (Weiß-Sicht, auch mit Schwarz), der eigene Zug zählt mit; Zahlen bleiben', () => {
    expect(evalInWords('#4', 'white', t)).toBe('puzzles.offPath.mateIn:5');
    expect(evalInWords('#1', 'white', t)).toBe('puzzles.offPath.mateIn:2');
    expect(evalInWords('#-2', 'black', t)).toBe('puzzles.offPath.mateIn:3');
    expect(evalInWords('#0', 'white', t)).toBe('puzzles.offPath.mateIn:1');
    expect(evalInWords('#0', 'black', t)).toBe('puzzles.offPath.mateIn:1');
    expect(evalInWords('+1.1', 'white', t)).toBe('+1.1');
  });
  it('Matt gegen den Spieler: null', () => {
    expect(evalInWords('#-2', 'white', t)).toBeNull();
    expect(evalInWords('#4', 'black', t)).toBeNull();
  });
});

describe('OffPathPolicy', () => {
  it('warnt ab dem Schwellwert-Zug genau einmal, wenn es nicht mehr klar gewonnen ist', () => {
    const p = new OffPathPolicy();
    p.userPlies = 2;
    expect(p.checkWarn(3, -1)).toBeFalse();     // zu früh
    p.userPlies = 3;
    expect(p.checkWarn(0, -5)).toBeFalse();     // 0 = nie
    expect(p.checkWarn(3, 2)).toBeFalse();      // noch +2 → kein Grund
    expect(p.checkWarn(3, null)).toBeFalse();   // keine Eval
    expect(p.checkWarn(3, 1.9)).toBeTrue();
    expect(p.warning).toBeTrue();
    expect(p.checkWarn(3, -9)).toBeFalse();     // einmalig
    p.reset();
    expect(p.warning).toBeFalse();
    expect(p.userPlies).toBe(0);
  });

  it('ausgeglichene Startstellung: erst unter −1 warnen', () => {
    const p = new OffPathPolicy();
    p.startEvalPawns = 0.3;
    p.userPlies = 3;
    expect(p.startWasBalanced).toBeTrue();
    expect(p.checkWarn(3, -0.5)).toBeFalse();
    expect(p.checkWarn(3, -1.2)).toBeTrue();
    p.reset();
    expect(p.startEvalPawns).toBe(0.3);         // Start-Eval überlebt den Reset
  });

  it('merkt nur die erste Abzweigung als eigene Zugnummer', () => {
    const p = new OffPathPolicy();
    expect(p.markDeviation(3, 0)).toBeTrue();   // Vorspiel 0 → Löserzüge 1,3,5 … → Zug 2
    expect(p.userMoveNumber).toBe(2);
    expect(p.markDeviation(5, 0)).toBeFalse();
    expect(p.userMoveNumber).toBe(2);
    const q = new OffPathPolicy();
    q.markDeviation(0, -1);                     // FEN = Trainingsstellung, erster Zug
    expect(q.userMoveNumber).toBe(1);
  });
});

describe('Eval aus Spieler-Sicht', () => {
  it('Bauern und Matt', () => {
    expect(whiteEvalToPlayerPawns('+1.5', 'white')).toBe(1.5);
    expect(whiteEvalToPlayerPawns('+1.5', 'black')).toBe(-1.5);
    expect(whiteEvalToPlayerPawns('#-2', 'white')).toBe(-100);
    expect(whiteEvalToPlayerPawns('', 'white')).toBeNull();
    expect(whiteEvalToPlayerPawns('x', 'white')).toBeNull();
  });

  it('Anzeige-Text', () => {
    expect(playerEvalText('-0.84', 'black')).toBe('+0.8');
    expect(playerEvalText('#3', 'black')).toBe('#-3');
    expect(playerEvalText('0', 'white')).toBe('0.0');
    expect(playerEvalText('', 'white')).toBeNull();
  });
});

// Wunsch 2026-12-01 (Woodpecker Aufgabe 286): „Zurück zur Lösung“ relativ zur Buchlinie.
describe('backToLineOffer / isCloseToBookLine', () => {
  it('Toleranz = clamp(0,3 × |Buch|, 0,1, 0,5)', () => {
    expect(bookLineTolerance(0)).toBeCloseTo(0.1, 5);
    expect(bookLineTolerance(0.2)).toBeCloseTo(0.1, 5);
    expect(bookLineTolerance(0.5)).toBeCloseTo(0.15, 5);
    expect(bookLineTolerance(1.3)).toBeCloseTo(0.39, 5);
    expect(bookLineTolerance(-1.3)).toBeCloseTo(0.39, 5);
    expect(bookLineTolerance(2.0)).toBeCloseTo(0.5, 5);
    expect(bookLineTolerance(100)).toBeCloseTo(0.5, 5);
  });

  it('Buch +0,5: 0,15 Bauern Spielraum', () => {
    expect(isCloseToBookLine(0.35, 0.5)).toBeTrue();
    expect(isCloseToBookLine(0.34, 0.5)).toBeFalse();
    expect(isCloseToBookLine(0.9, 0.5)).toBeTrue();     // besser als das Buch
  });

  it('Buch +1,3 (Aufgabe 286, Schwarz): +1,1 ist nah, +0,9 nicht', () => {
    expect(isCloseToBookLine(1.1, 1.3)).toBeTrue();
    expect(isCloseToBookLine(0.91, 1.3)).toBeTrue();
    expect(isCloseToBookLine(0.9, 1.3)).toBeFalse();
    expect(backToLineOffer(1.1, 1.3)).toBe('close');
  });

  it('Buch ab +2: höchstens 0,5 Bauern', () => {
    expect(isCloseToBookLine(1.5, 2.0)).toBeTrue();
    expect(isCloseToBookLine(1.49, 2.0)).toBeFalse();
    expect(isCloseToBookLine(4.5, 5.0)).toBeTrue();
    expect(isCloseToBookLine(4.4, 5.0)).toBeFalse();
    // schlechter, aber noch auf Gewinn → das alte Angebot (Zug nochmal versuchen)
    expect(backToLineOffer(4.4, 5.0)).toBe('winning');
    expect(backToLineOffer(6.5, 3.9)).toBe('close');    // Aufgabe 36: besser als das Buch
  });

  it('gleicher Charakter: aus „besser“ (≥ +0,3) wird nicht „ausgeglichen“', () => {
    expect(isCloseToBookLine(0.3, 0.4)).toBeTrue();
    expect(isCloseToBookLine(0.29, 0.38)).toBeFalse();  // innerhalb 0,11, aber ausgeglichen
    expect(isCloseToBookLine(0.05, 0.1)).toBeTrue();    // Buch schon ausgeglichen
    expect(isCloseToBookLine(-0.05, 0.0)).toBeTrue();
    expect(isCloseToBookLine(-0.11, 0.0)).toBeFalse();
  });

  it('Halten/Verteidigen: Buch −2 → bis −2,5', () => {
    expect(isCloseToBookLine(-2.5, -2.0)).toBeTrue();
    expect(isCloseToBookLine(-2.6, -2.0)).toBeFalse();
    expect(backToLineOffer(-2.6, -2.0)).toBeNull();
  });

  it('Matt (±100): Buch setzt matt → nur ein eigenes Matt ist nah; eigenes Matt ist immer nah', () => {
    expect(isCloseToBookLine(100, 100)).toBeTrue();
    expect(isCloseToBookLine(8, 100)).toBeFalse();
    expect(backToLineOffer(8, 100)).toBe('winning');
    expect(backToLineOffer(1.5, 100)).toBeNull();
    expect(isCloseToBookLine(100, 3)).toBeTrue();
    expect(isCloseToBookLine(-100, 1)).toBeFalse();
  });

  it('Schwarz liest die Bewertung gespiegelt (Weiß-Sicht -1.1 statt -1.3)', () => {
    const after = whiteEvalToPlayerPawns('-1.1', 'black');
    const book = whiteEvalToPlayerPawns('-1.3', 'black');
    expect(backToLineOffer(after, book)).toBe('close');
    // dieselben Zahlen für Weiß: −1,1 statt −1,3 ist besser als das Buch → ebenfalls nah
    expect(backToLineOffer(whiteEvalToPlayerPawns('-1.1', 'white'), whiteEvalToPlayerPawns('-1.3', 'white'))).toBe('close');
    expect(backToLineOffer(whiteEvalToPlayerPawns('-0.6', 'black'), book)).toBeNull();
    expect(backToLineOffer(whiteEvalToPlayerPawns('#-3', 'black'), book)).toBe('close');
  });

  it('ohne Bewertung: nur die Gewinn-Regel bzw. nichts', () => {
    expect(backToLineOffer(null, 1)).toBeNull();
    expect(backToLineOffer(3, null)).toBe('winning');
    expect(backToLineOffer(1, null)).toBeNull();
  });
});
