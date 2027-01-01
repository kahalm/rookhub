import { Key } from 'chessground/types';
import { LegalMove, legalMove, legalMoves, legalSans } from './legal-moves';
import { MoveNotation, sanNotation } from './san-notation';

/**
 * Zug-Eingabe per Tastatur (Codereview F2-004): ein getippter Zug — SAN („Nf3", „Sf3", „exd5", „e8=D", „O-O")
 * oder Koordinaten („g1f3", „g1-f3", „Ng1-f3", „e7e8q") — wird in der gegebenen Stellung zu von/nach/Umwandlung.
 *
 * Nur LEGALE Züge kommen heraus, und nur eindeutige: „Nd2", wenn zwei Springer nach d2 können, ist `null`
 * (dafür gibt es „Nbd2" oder die Koordinaten). Ohne Brett, ohne Angular — getestet mit literalen Stellungen.
 */
export interface KeyboardMove {
  orig: Key;
  dest: Key;
  /** Umwandlungsfigur, wenn sie getippt wurde. */
  promotion?: 'q' | 'r' | 'b' | 'n';
  /** Umwandlung OHNE genannte Figur („e8", „e7e8") — die Auswahl muss fragen. */
  needsPromotion: boolean;
}

const EN: Readonly<Record<string, string>> = { K: 'K', Q: 'Q', R: 'R', B: 'B', N: 'N' };

/**
 * Figurenbuchstaben je Oberflächensprache → englischer SAN-Buchstabe. Englisch gilt überall dort, wo die Sprache
 * den Buchstaben nicht selbst belegt: deutsch/kroatisch kommen D T L S dazu, ungarisch V B F H — und dort heißt
 * B der TURM (bástya), nicht der Läufer. Andere Sprachen tippen englisch (oder Koordinaten).
 */
const LETTERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  de: { ...EN, D: 'Q', T: 'R', L: 'B', S: 'N' },
  hr: { ...EN, D: 'Q', T: 'R', L: 'B', S: 'N' },
  hu: { ...EN, V: 'Q', B: 'R', F: 'B', H: 'N' },
};

export function pieceLettersFor(lang: string | null | undefined): Readonly<Record<string, string>> {
  return LETTERS[(lang ?? '').split('-')[0].toLowerCase()] ?? EN;
}

const FIGURINES: Readonly<Record<string, string>> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

/** Englischer Figurenbuchstabe → angezeigtes Zeichen; leer = bleibt englisch. */
function shownLetters(lang: string | null | undefined, notation: MoveNotation): Readonly<Record<string, string>> {
  if (notation === 'figurine') return FIGURINES;
  const toLocal: Record<string, string> = {};
  if (notation === 'english') return toLocal;
  for (const [local, en] of Object.entries(pieceLettersFor(lang))) if (local !== en) toLocal[en] = local;
  return toLocal;
}

/**
 * Die Gegenrichtung zur Eingabe: englisches SAN → Anzeige in der gewählten Zugschreibweise (Vorgabe: das Signal
 * `sanNotation`). „Wie die Sprache" nimmt die Buchstaben aus {@link LETTERS} („Nf3" → „Sf3", „e8=Q" → „e8=D";
 * ungarisch „Hf3"), Figurensymbole sind in jeder Sprache gleich („♘f3"), englisch bleibt, wie es ist.
 */
export function localizeSan(san: string, lang: string | null | undefined, notation: MoveNotation = sanNotation()): string {
  const toLocal = shownLetters(lang, notation);
  if (!Object.keys(toLocal).length) return san;
  return san
    .replace(/^[KQRBN](?=[a-h1-8x])/, p => toLocal[p] ?? p)
    .replace(/=([KQRBN])/, (_m, p: string) => '=' + (toLocal[p] ?? p));
}

/** Figurensymbole in einem fertigen Text → Figurenbuchstaben der Sprache (für Vorleser; Gegenstück zu {@link FIGURINES}). */
export function figurinesToLetters(text: string, lang: string | null | undefined): string {
  const local = shownLetters(lang, 'language');
  return text.replace(/[♔♕♖♗♘]/g, f => {
    const en = Object.keys(FIGURINES).find(k => FIGURINES[k] === f)!;
    return local[en] ?? en;
  });
}

/** Figurenzug mit Zielfeld, nicht mitten in einem Wort (Spiegel von `PieceLetters.MoveRegex`). */
const SAN_PIECE_MOVE = /(?<![\p{L}\p{N}])([KQRBN])([a-h]?[1-8]?x?[a-h][1-8])(?![\p{L}\p{N}])/gu;
/** Umwandlungsfigur hinter „e8=" (Spiegel von `PieceLetters.PromotionRegex`). */
const SAN_PROMOTION = /(?<=[a-h][1-8]=)[KQRBN](?![\p{L}\p{N}])/gu;

/**
 * Text mit Zügen in die gewählte Zugschreibweise (wie {@link localizeSan}): reine Zugfolgen („1. e4 e5 2. Nf3", „12.Nf3 a6", „5…Nc6") ebenso
 * wie Prosa („Nach 12.Nf3 Bxd5 13.Rxd5 …", „(23.Nxg6)"). Umgestellt wird nur ein VOLLSTÄNDIGES Zugmuster mit Zielfeld
 * („Nf3", „Nbd7", „R1e2", „Bxe4", „Qh4+") und die Umwandlung („e8=Q"), jeweils ohne Buchstabe/Ziffer davor oder dahinter —
 * „Bauer", „Remis", „Nach", „Bennet", „Restbedenkzeit" und „R4" (Runde 4) bleiben stehen. Dieselbe Regel wie
 * `PieceLetters.Convert` der API (Erklärungen zu Partiezügen, übersetzte Kommentare); vorher (UI-Sweep 2026-10-11)
 * stellte die Funktion JEDES Wort um, das mit Q/R/B/N und a–h/1–8/x begann (Saisonbericht 2026-11-29: „Bauer" → „Lauer").
 * Ein U+2060 (Wortverbinder) vor einem Wort ist weder Buchstabe noch Ziffer und stört nichts.
 */
export function localizeSanText(text: string, lang: string | null | undefined, notation: MoveNotation = sanNotation()): string {
  if (!text) return text;
  const toLocal = shownLetters(lang, notation);
  if (!Object.keys(toLocal).length) return text;
  return text
    .replace(SAN_PIECE_MOVE, (_m, p: string, rest: string) => (toLocal[p] ?? p) + rest)
    .replace(SAN_PROMOTION, p => toLocal[p] ?? p);
}

/**
 * Eingetippte Zugfolge → englische Buchstaben („2. Sf3 Lc5" → „2. Nf3 Bc5", „e8=D" → „e8=Q", „♘f3" → „Nf3"); Zugnummern und
 * alles, was kein Zug ist, bleiben stehen. Englisch getippte Züge gelten weiter, soweit die Sprache den Buchstaben nicht
 * selbst belegt (ungarisch B = Turm) — bei der Zugschreibweise „englisch" hat Englisch Vorrang.
 */
export function englishMoves(text: string, lang: string | null | undefined, notation: MoveNotation = sanNotation()): string {
  const letters = notation === 'english' ? { ...pieceLettersFor(lang), ...EN } : pieceLettersFor(lang);
  return figurinesToLetters(text, lang)
    .replace(/(?<![\p{L}\p{N}])([A-Z])(?=[a-h]?[1-8]?x?[a-h][1-8](?:=?[A-Z])?(?![\p{L}\p{N}]))/gu, p => letters[p] ?? p)
    .replace(/(?<=[a-h][18]=?)[A-Z](?![\p{L}\p{N}])/gu, p => letters[p] ?? p);
}

/** SAN ohne Zeichen, die für die Identität des Zugs nichts sagen: Schach/Matt, Bewertung, Schlagzeichen, „=". */
function sanKey(san: string): string {
  return san.replace(/[+#!?x:=]/g, '');
}

/** Umwandlungsbuchstabe → q/r/b/n. Klein q/r/b/n ist die übliche Koordinaten-Schreibweise (immer englisch),
 *  sonst gilt der Buchstabe der Sprache. */
function promotionOf(letter: string, letters: Readonly<Record<string, string>>): 'q' | 'r' | 'b' | 'n' | null {
  if (/^[qrbn]$/.test(letter)) return letter as 'q' | 'r' | 'b' | 'n';
  const en = letters[letter.toUpperCase()];
  return en && en !== 'K' ? (en.toLowerCase() as 'q' | 'r' | 'b' | 'n') : null;
}

function pick(cands: LegalMove[], promotion: 'q' | 'r' | 'b' | 'n' | undefined): KeyboardMove | null {
  if (!cands.length) return null;
  const first = cands[0];
  if (first.promotion) {
    if (!promotion) return { orig: first.from as Key, dest: first.to as Key, needsPromotion: true };
    const m = cands.find(c => c.promotion === promotion);
    return m ? { orig: m.from as Key, dest: m.to as Key, promotion, needsPromotion: false } : null;
  }
  if (promotion || cands.length > 1) return null;
  return { orig: first.from as Key, dest: first.to as Key, needsPromotion: false };
}

/** Der getippte SAN-Text in englischer Schreibweise und ohne Schlag-/Bindezeichen; `null` = kein SAN. */
function toEnglishSanKey(text: string, letters: Readonly<Record<string, string>>): string | null {
  const s = text.replace(/\s+/g, '');
  if (/^[0oO]-?[0oO]$/.test(s)) return 'O-O';
  if (/^[0oO]-?[0oO]-?[0oO]$/.test(s)) return 'O-O-O';
  let body = s;
  let promo = '';
  const promoMatch = /^(.*[1-8])=?([A-Za-z])$/.exec(body);
  if (promoMatch) {
    const p = promotionOf(promoMatch[2], letters);
    if (!p) return null;
    body = promoMatch[1];
    promo = p.toUpperCase();
  }
  const head = body.charAt(0);
  if (/[A-Z]/.test(head)) {
    const en = letters[head];
    if (!en) return null;
    body = en + body.slice(1);
  }
  body = body.replace(/[x:\-=]/g, '');
  return body ? body + promo : null;
}

export function parseKeyboardMove(fen: string, text: string, lang?: string | null): KeyboardMove | null {
  // Legale Züge je Stellung kommen aus dem Zwischenspeicher (legal-moves.ts): die SAN-Liste reicht für getippte SAN,
  // von/nach rechnet er nur für den Treffer aus. Die volle Liste braucht allein die Koordinaten-Eingabe.
  const sans = legalSans(fen);
  if (!sans) return null;   // unlesbare/illegale Stellung (Info-Diagramm)
  const raw = (text ?? '').trim().replace(/[+#!?]+$/, '').trim();
  if (!raw) return null;
  const letters = pieceLettersFor(lang);

  // Koordinaten, wahlweise mit Figurenbuchstaben davor („Ng1-f3") — der muss dann zur ziehenden Figur passen.
  const coord = /^([A-Z])?([a-h][1-8])\s*[-x:]?\s*([a-h][1-8])\s*=?\s*([A-Za-z])?$/.exec(raw);
  if (coord) {
    const [, piece, from, to, promoLetter] = coord;
    const promotion = promoLetter ? promotionOf(promoLetter, letters) : undefined;
    if (promotion === null) return null;
    let cands = legalMoves(fen)!.filter(m => m.from === from && m.to === to);
    if (piece) {
      const en = letters[piece];
      if (!en) return null;
      cands = cands.filter(m => m.piece === en.toLowerCase());
    }
    return pick(cands, promotion);
  }

  const key = toEnglishSanKey(raw, letters);
  if (!key) return null;
  const exact = sans.filter(san => sanKey(san) === key);
  if (exact.length === 1) {
    const m = legalMove(fen, exact[0])!;
    return m.promotion
      ? { orig: m.from as Key, dest: m.to as Key, promotion: m.promotion as KeyboardMove['promotion'], needsPromotion: false }
      : { orig: m.from as Key, dest: m.to as Key, needsPromotion: false };
  }
  if (exact.length > 1) return null;
  // Umwandlung ohne Figur („e8", „dxe8"): alle passenden Züge sind derselbe Bauernzug mit verschiedenen Figuren.
  const promos = sans.filter(san => san.includes('=') && sanKey(san).replace(/[QRBN]$/, '') === key).map(san => legalMove(fen, san)!);
  if (promos.length && promos.every(m => m.from === promos[0].from && m.to === promos[0].to)) {
    return { orig: promos[0].from as Key, dest: promos[0].to as Key, needsPromotion: true };
  }
  return null;
}
