import { Color } from 'chessground/types';

/** Eval-String aus Weiß-Sicht ("+1.5"/"#3"/"#-2") → Bauerneinheiten aus Sicht von `orientation`
 *  (Matt = ±100). null, wenn leer/unparsbar. */
export function whiteEvalToPlayerPawns(s: string, orientation: Color): number | null {
  if (!s) return null;
  let white: number;
  if (s.includes('#')) {
    const m = parseInt(s.replace(/[#+]/g, ''), 10);   // "#3"→3, "#-2"→-2
    if (isNaN(m)) return null;
    white = (m >= 0 ? 1 : -1) * 100;
  } else {
    white = parseFloat(s);
    if (isNaN(white)) return null;
  }
  return orientation === 'white' ? white : -white;
}

/** Eval (Weiß-Sicht) aus SPIELER-Sicht als kurzer Anzeige-String ("+1.5"/"-0.8"/"#3"/"#-2"), oder null, wenn
 *  keine vorliegt. Für die Klammer im Off-Path-Hinweis. */
export function playerEvalText(s: string, orientation: Color): string | null {
  if (!s) return null;
  if (s.includes('#')) {
    const m = parseInt(s.replace(/[#+]/g, ''), 10);
    if (isNaN(m)) return null;
    const signed = orientation === 'white' ? m : -m;
    return signed >= 0 ? `#${signed}` : `#-${Math.abs(signed)}`;
  }
  const white = parseFloat(s);
  if (isNaN(white)) return null;
  const p = orientation === 'white' ? white : -white;
  const v = Math.abs(p).toFixed(1);
  return p > 0 ? `+${v}` : p < 0 ? `-${v}` : '0.0';
}

/** Bewertung (Weiß-Sicht) der Stellung NACH einem Löserzug für einen SATZ: gezählt wird ab der Stellung davor, der Zug
 *  selbst zählt mit — „#4“ wird „Matt in 5“, „#0“ (der Zug setzt matt) „Matt in 1“. Zahlen bleiben. Null bei einem Matt GEGEN den Spieler
 *  („Matt in 2“ läse sich dort wie sein eigenes). */
export function evalInWords(s: string, orientation: Color, t: (key: string, params?: object) => string): string | null {
  if (!s.startsWith('#')) return s;
  const n = parseInt(s.slice(1), 10) * (orientation === 'white' ? 1 : -1);
  return n >= 0 ? t('puzzles.offPath.mateIn', { n: n + 1 }) : null;
}

/**
 * Ab dieser Bewertung (Bauern, Spieler-Sicht) steht der Löser abseits der Lösung „noch auf Gewinn“: +2,0 oder ein Matt
 * für ihn (= +100). Dieselbe Grenze, unter der die Off-Path-Warnung „nicht mehr klar gewonnen“ meldet
 * ({@link OffPathPolicy.checkWarn}) — Warnung und „Zurück zur Lösung“ widersprechen sich so nie. +2 gilt in der
 * Engine-Bewertung als entscheidender Vorteil (Figur mehr): ein Patzer, der +3,9 auf +1,0 drückt, liegt darunter, eine
 * andere Gewinnfortsetzung (+3,9 → +6,5, Woodpecker Aufgabe 36) darüber.
 */
export const STILL_WINNING_PAWNS = 2;

/** Steht der Spieler (Bauern aus seiner Sicht, Matt = ±100) noch auf Gewinn? `null` (keine Bewertung) = nein. */
export function isStillWinning(playerPawns: number | null): boolean {
  return playerPawns != null && playerPawns >= STILL_WINNING_PAWNS;
}

// ---- „Auch gut“: relativ zur Buchlinie (Woodpecker Aufgabe 286, Wunsch 2026-12-01) ----
// Alle Werte in Bauern aus Spieler-Sicht (Matt = ±100, siehe whiteEvalToPlayerPawns).
/** Erlaubter Verlust gegenüber der Buchlinie = 30 % des Vorteils der Buchlinie … */
export const BOOK_LINE_TOLERANCE_SHARE = 0.3;
/** … mindestens 0,1 Bauern (Rechenrauschen bei ausgeglichenen Stellungen) … */
export const BOOK_LINE_TOLERANCE_MIN = 0.1;
/** … höchstens 0,5 Bauern (ab Buchvorteil ±1,67 und bei Matt). Beispiele: 0,5 → 0,15; 1,3 → 0,39; ≥ 1,7 → 0,5. */
export const BOOK_LINE_TOLERANCE_MAX = 0.5;
/** Darunter (|x| < 0,3) gilt eine Stellung als „ausgeglichen“: stand die Buchlinie besser, darf der eigene Zug nicht in
 *  diesen Bereich fallen (gleicher Charakter der Stellung — aus „besser“ wird nicht „ausgeglichen“). */
export const EQUAL_BAND_PAWNS = 0.3;

/** Erlaubter Verlust gegenüber der Buchlinie: clamp(0,3 × |Buch|, 0,1, 0,5) Bauern. */
export function bookLineTolerance(bookPawns: number): number {
  const t = BOOK_LINE_TOLERANCE_SHARE * Math.abs(bookPawns);
  return Math.min(BOOK_LINE_TOLERANCE_MAX, Math.max(BOOK_LINE_TOLERANCE_MIN, t));
}

/**
 * Ist die Stellung nach dem eigenen (abweichenden) Zug „auch gut“, also nahe genug an der Buchlinie (Stellung nach dem
 * vorgesehenen Zug)? Ja, wenn (1) höchstens {@link bookLineTolerance} schlechter als das Buch und (2) eine besser
 * stehende Buchlinie (≥ +0,3) nicht in den ausgeglichenen Bereich (< +0,3) kippt. Besser als das Buch ist immer nah.
 * Matt zählt als ±100: Buch setzt matt → nur ein eigenes Matt ist nah (Mattlängen werden nicht verglichen).
 */
export function isCloseToBookLine(afterPawns: number | null, bookPawns: number | null): boolean {
  if (afterPawns == null || bookPawns == null) return false;
  if (afterPawns < bookPawns - bookLineTolerance(bookPawns) - 1e-9) return false;
  if (bookPawns >= EQUAL_BAND_PAWNS && afterPawns < EQUAL_BAND_PAWNS) return false;
  return true;
}

/** Was „Zurück zur Lösung“ nach einer Abweichung anbietet: `'close'` = auch gut (nah an der Buchlinie),
 *  `'winning'` = schlechter als das Buch, aber noch auf Gewinn, `null` = nichts. Beide Angebote führen zur Stellung vor
 *  dem abweichenden Zug zurück; den Buchzug sucht der Löser selbst. */
export type BackToLineOffer = 'close' | 'winning' | null;

/** Entscheidung für {@link BackToLineOffer}; `bookPawns` null (Buch-Bewertung fehlt) → nur die Gewinn-Regel. */
export function backToLineOffer(afterPawns: number | null, bookPawns: number | null): BackToLineOffer {
  if (isCloseToBookLine(afterPawns, bookPawns)) return 'close';
  return isStillWinning(afterPawns) ? 'winning' : null;
}

/**
 * Off-Path-Episode eines Lösungsversuchs (Zerlegung Z23), rein: Weicht der User von der Lösung ab und spielt gegen
 * Stockfish weiter, wird — sobald die Eval nicht mehr klar für den Spieler ist — ab dem N-ten off-path-Zug EINMAL
 * gewarnt (evtl. falsch abgebogen → besser zurücksetzen/aufgeben). Dazu die Zugnummer der ersten Abzweigung
 * (Stufe 3 der Off-Path-Tipps) und die Eval der Startstellung (ausgeglichen → anderer Warntext und andere Grenze).
 */
export class OffPathPolicy {
  /** Anzahl der bisher off-path gespielten Züge des Users (seit dem Abweichen). */
  userPlies = 0;
  /** In dieser Episode bereits gewarnt (einmalig). */
  warned = false;
  /** True, sobald gewarnt wurde (für eine optionale Dauer-Anzeige im Template). */
  warning = false;
  /** 1-basierte Nummer des eigenen Löserzugs, bei dem ZUERST abgebogen wurde; null solange auf dem Pfad. */
  userMoveNumber: number | null = null;
  /** Eval der Trainings-Startstellung aus Spieler-Sicht (Bauern); null = (noch) unbekannt. */
  startEvalPawns: number | null = null;

  /** Zurück auf dem Lösungsweg (neues Puzzle, Mausrutscher): Episode vergessen (die Start-Eval bleibt). */
  reset(): void {
    this.userPlies = 0;
    this.warned = false;
    this.warning = false;
    this.userMoveNumber = null;
  }

  /** Erste Abzweigung merken: der wievielte eigene Löserzug war es (aus dem Index des erwarteten Zugs und dem
   *  Vorspiel)? Liefert true nur beim ersten Mal je Episode. */
  markDeviation(moveIndex: number, startPly: number): boolean {
    if (this.userMoveNumber != null) return false;   // nur die ERSTE Abzweigung zählt
    const firstUserPly = startPly < 0 ? 0 : startPly + 1;
    const n = Math.floor((moveIndex - firstUserPly) / 2) + 1;
    this.userMoveNumber = n > 0 ? n : 1;
    return true;
  }

  /** War die Startstellung ausgeglichen (Spieler-Sicht |x| < 1)? */
  get startWasBalanced(): boolean {
    return this.startEvalPawns != null && Math.abs(this.startEvalPawns) < 1;
  }

  /** Nach einem off-path-Zug: ab dem Schwellwert-Zug (0 = nie) und wenn die Eval nicht mehr reicht → warnen.
   *  War die Startstellung ausgeglichen (Halten/Remis-Aufgabe), erst wenn der Spieler KLAR schlechter steht
   *  (< −1); war sie gewonnen, sobald es nicht mehr klar gewonnen ist (< +2). Liefert true genau einmal. */
  checkWarn(threshold: number, playerPawns: number | null): boolean {
    if (threshold <= 0 || this.warned || this.userPlies < threshold) return false;
    if (playerPawns == null) return false;
    const limit = this.startWasBalanced ? -1 : STILL_WINNING_PAWNS;
    if (playerPawns >= limit) return false;
    this.warned = true;
    this.warning = true;
    return true;
  }
}
