/**
 * Kommentar-Text → Zug-Token und Zweige (herausgezogen aus `comment-variation.util`, das sie auf dem Brett auflöst; die
 * Regeln stehen dort im Kopf): was ist ein Zug, was eine Feldangabe, wo beginnt eine neue Linie.
 */

/** Ein Zweig: SAN-Folge + optionale absolute Ply des ERSTEN Zugs (aus seiner Zugnummer).
 *  `plies` = absolute Ply je Zug, soweit er eine Zugnummer trägt (parallel zu `sans`). */
export interface CommentBranch {
  sans: string[]; startPly?: number; plies?: (number | undefined)[];
  /** MÖGLICHE Trennstellen (Index in `sans`): nummerierter Zug hinter Prosa mit einer Feld-Aufzählung, siehe
   *  {@link branches} Regel (c). `exact`: seine Zugnummer ist genau die Fortsetzung der Züge davor. */
  soft?: { at: number; exact: boolean }[];
  /** Der erste Zug ist die ausdrückliche Alternative zum LETZTEN Zug des Zweigs davor („… Ke8 or 2...Nd5 …"):
   *  er steht an der Stellung, aus der jener gespielt wurde — siehe {@link resolveInSubline}, `first`. */
  altOfPrev?: boolean;
  /** Je Zug (parallel zu `sans`): steht zwischen ihm und dem Zug davor nur Leerraum, Satzzeichen oder ein
   *  Bewertungszeichen — keine Prosa („3.Qd1 3...Ref8", „Rf8-+ 20...f3+"). Siehe {@link resumeOuterVariation}. */
  tight?: boolean[];
  /** Vor dem ersten Zug steht (im selben Satz) ein Drohungs-Signalwort ({@link THREAT_BEFORE}). */
  threatSignal?: boolean;
  /** Je Zug (parallel zu `sans`): Zugnummer in Buchschreibweise („7 Nc3", „30 ... g4"). Sie kann auch eine andere Zahl
   *  sein, darum gilt der Zug nur an genau ihrem Halbzug ({@link scanTokens}). */
  loose?: boolean[];
  /** Je Zug (parallel zu `sans`): „...Ne7" ohne Zugnummer — ein Zug von Schwarz ({@link resolveAtComment}). */
  black?: boolean[];
  /** Je Zug (parallel zu `sans`): er eröffnet einen Satz hinter Prosa („… is the Italian. 3...Nf6"), siehe {@link OPENS}. */
  opens?: boolean[];
}

// SAN-Kern: Rochade (O oder 0) | Figurenzug (engl. KQRBN + dt. DTLS) | Bauernzug (+ Umwandlung / Schach-Matt).
// Ein „+“ direkt vor „-“, „=“ oder „/“ ist eine Bewertung („5.Rxc1+-“, „+=“, „+/-“), kein Schach — bleibt Text (0.825.1).
const SAN =
  '(?:O-O-O|O-O|0-0-0|0-0|[KQRBNDTLS][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBNDTLS])?)(?:#|\\+(?![-=/]))?';
// Optionale Zugnummer davor („2." = Weiß / „2…", „2...", „2 ...", „2....", „2. .." = Schwarz) + der SAN-Zug. `g` für
// globales Scannen. Gruppen: 1=Zugnummer, 2=Auslassungspunkte (→ Schwarzzug), 3=SAN.
const TOKEN_RE = new RegExp(`(?:(?<!\\d)(\\d{1,3})(?:(\\s?\\.{2,4}|\\.?\\s?…|\\.\\s\\.{2,3}|\\s?\\.\\s\\.\\s\\.)|\\.)\\s?)?(${SAN})`, 'g');

// „Alternativ"-Signale zwischen zwei Zug-Token → neuer Zweig (kein Fortsetzungszug).
const ALT_WORD = /\b(?:or|oder|bzw\.?|beziehungsweise|resp\.?|respectively)\b|\//i;

// Verneinung und Gegenüberstellung UNMITTELBAR vor dem nächsten Zug („3.fxg6 Qxe7! not 3...Bxg6", „Dxe7! spielen,
// nicht 3...Lxg6", „statt", „instead of", „rather than"): der Zug dahinter ist der ANDERE an derselben Stelle, keine
// Fortsetzung (Buch-Aufgabe 35105, Woodpecker Exercise 246). Nur als ganzes Wort („cannot", „nothing", „Nichte"
// bleiben Prosa) und nur direkt vor dem Zug — „5.Qxh7! Not the only winning move, but … 5...Nxh7" ist Prosa über
// den Zug davor, die Folge läuft weiter (Buch-Aufgabe 35167).
const NEG_WORD = '(?<![\\p{L}\\d])(?:not|nicht|statt|anstatt|instead\\s+of|rather\\s+than)(?![\\p{L}\\d])';
const NEG_BEFORE = new RegExp(`${NEG_WORD}[\\s(:,]*$`, 'iu');

// Drohungs-Signalwörter (siehe Datei-Kopf, „DROHUNG ALS NULLZUG"): „threatens 1...Bxe1", „droht 1...Lxe1", „with the
// idea 1...Rd4", „Schwarz will 1...Td4" bewusst NICHT („will" ist im Englischen Futur). Ganze Wörter, im selben Satz vor
// dem Zug ({@link hasThreatSignal}).
const THREAT_BEFORE = new RegExp('(?<![\\p{L}])(?:threat(?:s|en|ens|ening|ened)?|menac(?:e|es|ing)|ideas?|wants?|wanting'
  + '|intends?|intending|intention|droh(?:t|en|te|ten|end|ende|ender|endes|enden)?|drohung(?:en)?|idee|absicht'
  + '|beabsichtigt|m[öo]chte)(?![\\p{L}])', 'iu');
const THREAT_WINDOW = 100;

/** Steht vor `start` im selben Satz (höchstens {@link THREAT_WINDOW} Zeichen) ein Drohungs-Signalwort? */
function hasThreatSignal(text: string, start: number): boolean {
  let before = text.slice(Math.max(0, start - THREAT_WINDOW), start);
  const ends = [...before.matchAll(/[.!?]\s/g)];
  if (ends.length) { const e = ends[ends.length - 1]; before = before.slice(e.index! + e[0].length); }
  return THREAT_BEFORE.test(before);
}

/** Zwischenraum ohne Prosa: Leerraum, Satzzeichen, Bewertungs- und Kommentarzeichen. */
const TIGHT_GAP = /^[\s.,;:()[\]+\-=/±∓!?□∞#⩲⩱]*$/u;

/** Satzende (auch Klammer zu oder Zeilenumbruch) unmittelbar vor dem Zug samt seiner Nummer. */
const OPENS = /(?<!(?:^|[^\p{L}])(?:e\.\s?g|i\.\s?e|z\.\s?B|d\.\s?h|cf|vgl|vs|bzw|etc)\.\s*)(?<=[.!?)\]]["”“’')\]]*\s*|\n\s*)$/iu;

/** Steht im Zwischenraum vor einem Zug ein Alternativ-Signal (Alternativ-Wort irgendwo oder Verneinung direkt davor)? */
function isAltSignal(gap: string): boolean {
  return ALT_WORD.test(gap) || NEG_BEFORE.test(gap);
}

/** `altOfPrev`: ausdrückliche Alternative zum numerlosen Zug unmittelbar davor („Ke8 or 2...Nd5"), siehe
 *  {@link dropMentionedMoves}. */
export interface Tok { san: string; ply?: number; start: number; end: number; altOfPrev?: boolean; black?: boolean; loose?: boolean; }

/** „...Ne7"/„…Ne7" ohne Zugnummer: die Auslassungspunkte stehen direkt vor dem Zug (höchstens ein Leerzeichen). */
const BLACK_DOTS_BEFORE = /(?:\.\.\.|\u2026)\s?$/;

// Alle Alternativ-Signale eines Zwischenraums (zum Herausnehmen, siehe isAlternativeGap).
const ALT_WORD_ALL = new RegExp(`${ALT_WORD.source}|${NEG_WORD}`, 'giu');

/** Offene Klammer mit Prosa vor dem nächsten Zug („Kd8 (leading to … is 2 … Rf7"): der Zug in der Klammer ist der andere. */
const OPEN_BRACKET = /\([^()]*$/;

/** Steht zwischen zwei Zügen NUR ein Alternativ-Signal („ or ", „, oder ", „! (or ", „+- / ") — keine weiteren
 *  Wörter oder Ziffern? Satzzeichen, Klammern und Bewertungszeichen zählen nicht. */
function isAlternativeGap(gap: string): boolean {
  return isAltSignal(gap) && !/[\p{L}\d]/u.test(gap.replace(ALT_WORD_ALL, ' '));
}

// Ein nacktes Feld („d6") ist in Prosa oft eine ORTSANGABE, kein Bauernzug: „keine Angst vor dem Springer
// auf d6", „the knight on d6", „das e5-Feld". Solche Token zählen nicht als Zug. Bewusst eng: nur ohne
// Zugnummer, und nur direkt nach einer Präposition bzw. direkt vor „Feld"/„square"/„Bauer"/„pawn".
// „nach" fehlt absichtlich — „nach d4" heißt meist „nach dem Zug d4".
const BARE_SQUARE = /^[a-h][1-8]$/;
const SQUARE_BEFORE = /(?:^|[^\p{L}])(?:auf|von|vom|über|ueber|zum|zur|feld|felder|on|onto|square|squares|from|via|to)\s+$/iu;
// Nach dem Feld folgt oft die FIGUR darauf („the e7 bishop", „der e7-Läufer") — auch das ist eine
// Ortsangabe. Ohne die Figurennamen las der Parser „the e7 bishop" als Bauernzug e7; der stand dann
// als erster, unspielbarer Zug der Variante davor und riss sie mit (gemeldet 2026-09-18).
const SQUARE_AFTER =
  /^(?:\s-?\s?|-)(?:feld|felder|felds|square|squares|bauer|bauern|pawn|pawns|bishop|bishops|knight|knights|rook|rooks|queen|queens|king|kings|l[äa]ufer|springer|turm|t[üu]rme|dame|k[öo]nig)(?![\p{L}])/iu;

// „Qd5/g4" ist Kurzschrift für „Dd5 oder Dg4": das Feld hinter dem Schrägstrich hängt an der FIGUR
// davor und ist kein Bauernzug g4. Als Zug gelesen eröffnete es einen numerlosen Zweig, an dem die
// folgende Variante („B 1...Qa5 2.Ng5") hängen blieb (Buch-Aufgabe 35965, gemeldet 2026-11-12).
// „c5/a5" (zwei Bauernzüge) bleibt: dort steht vor dem Schrägstrich kein Figurenzug.
const PIECE_MOVE_SLASH = /[KQRBNDTLS][a-h]?[1-8]?x?[a-h][1-8][+#!?]*\/$/;

function isSquareMention(text: string, san: string, hasNumber: boolean, start: number, end: number): boolean {
  if (hasNumber || !BARE_SQUARE.test(san)) return false;
  if (PIECE_MOVE_SLASH.test(text.slice(Math.max(0, start - 12), start))) return true;
  return SQUARE_BEFORE.test(text.slice(Math.max(0, start - 20), start)) || SQUARE_AFTER.test(text.slice(end, end + 12));
}

// FELD-AUFZÄHLUNG hinter einer Präposition: „can't take on g5 or e4", „capturing on a8, e7 or e4", „auf g5
// oder e4", „auf a8, e7 und e4" — JEDES Feld der Liste ist Ortsangabe, nicht nur das erste direkt hinter der
// Präposition. Als Bauernzug gelesen eröffnete „e4" einen numerlosen Zweig, an dem die folgende Variante
// („3...dxe4 …") hängen blieb; ihre Fortsetzung landete hinter der falschen Nebenvariante und brach dort ab
// (Buch-Aufgabe 35167, gemeldet 2026-11-18). Bewusst eng:
//   (i)  direkt hinter „PRÄP Feld[, Feld …] KONJUNKTION" (or/and/oder/und/bzw./sowie) → Ortsangabe;
//   (ii) hinter „PRÄP Feld[, Feld …]," (nur Komma) → Ortsangabe NUR, wenn die Liste danach bis zu
//        „KONJUNKTION Feld" weiterläuft. „With the pawn on e5, e4 is a strong move" bleibt also ein Zug.
const LIST_PREP = 'auf|von|vom|über|ueber|zum|zur|feld|felder|on|onto|square|squares|from|via|to';
const LIST_SQ = '[a-h][1-8]';
const LIST_CONJ = '(?:or|and|oder|und|bzw\\.?|sowie)';
const LIST_SEP_CONJ = `(?:(?:\\s*,\\s*|\\s+)${LIST_CONJ}\\s+|/)`;
const LIST_SEP_COMMA = '\\s*,\\s*';
const LIST_HEAD = `(?:^|[^\\p{L}])(?:${LIST_PREP})\\s+(?:${LIST_SQ}(?:${LIST_SEP_CONJ}|${LIST_SEP_COMMA}))*${LIST_SQ}`;
const LIST_BEFORE_CONJ = new RegExp(`${LIST_HEAD}(${LIST_SEP_CONJ})$`, 'iu');
const LIST_BEFORE_COMMA = new RegExp(`${LIST_HEAD}(${LIST_SEP_COMMA})$`, 'iu');
const LIST_AFTER_TO_CONJ = new RegExp(`^(?:${LIST_SEP_COMMA}${LIST_SQ})*${LIST_SEP_CONJ}${LIST_SQ}(?![\\p{L}\\d])`, 'iu');
const LIST_WINDOW = 60;

/** Länge des Trenners VOR dem Feld, wenn es in einer Feld-Aufzählung hinter einer Präposition steht
 *  (siehe oben); sonst `undefined`. Der Trenner („ or ", „, ") gehört zur Ortsangabe. */
function squareListSeparator(text: string, start: number, end: number): number | undefined {
  const before = text.slice(Math.max(0, start - LIST_WINDOW), start);
  const conj = LIST_BEFORE_CONJ.exec(before);
  if (conj) return conj[1].length;
  const comma = LIST_BEFORE_COMMA.exec(before);
  if (comma && LIST_AFTER_TO_CONJ.test(text.slice(end, end + LIST_WINDOW))) return comma[1].length;
  return undefined;
}

/** Halbzüge, die eine Zugnummer im Kommentar zu dieser Linie nennen kann (siehe {@link scanTokens}). */
export interface PlyRange { from: number; to: number; }

/** „2..."/„2…" mit Punkt: gilt immer als Zugnummer. */
const DOTTED_BLACK = /^\.(?:\.\.|…)$/;

/** „7.Nc3": der Text zählt weiße Züge mit Punkt. */
const DOTTED_WHITE = new RegExp(`\\d\\.\\s?(?:${SAN})`);

/** Freistehende Zahl direkt vor einem Zug, nie die Null der Rochade („0-0 Nxe4"). Nicht hinter einer weiteren Ziffer („1 5 Nd2" aus einem Scan ist Zug 15), außer
 *  sie beendet einen Zug („Rd8 2 a4"). */
const BARE_NUMBER = /(^|[^\p{L}\d\s-]|[^\d]\s|[a-h][1-8]\s)([1-9]\d{0,2})\s$/u;

/** Ergebnis von {@link scanTokens}: die Zug-Token und der Text für die ZWISCHENRAUM-Tests. In `gaps` sind
 *  die Trenner einer Feld-Aufzählung durch Leerzeichen ersetzt (gleiche Länge, Positionen bleiben): das
 *  „or" aus „on g5 or e4" verbindet zwei Felder und ist kein Alternativ-Signal zwischen zwei Zügen.
 *  `listSquares` = Textpositionen der Felder solcher Aufzählungen (siehe {@link branches}, Regel (c)). */
export interface Scan { toks: Tok[]; gaps: string; listSquares: number[]; }

/** Scannt die Token samt Position + implizierter (absoluter) Ply aus Zugnummer + Farbe.
 *  Feldangaben (siehe {@link isSquareMention}, {@link squareListSeparator}) fehlen — sie bleiben Text und
 *  trennen keine Zweige. */
export function scanTokens(text: string, range?: PlyRange): Scan {
  const re = new RegExp(TOKEN_RE.source, 'g');
  const out: Tok[] = [];
  const listSquares: number[] = [];
  const bare = !DOTTED_WHITE.test(text);
  let gaps = text;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let start = m.index;
    const end = m.index + m[0].length;
    // „7 Nc3" ohne Punkt: nur, wenn der Text Weiß nirgends mit Punkt zählt.
    let loose = false;
    if (!m[1] && bare) {
      const n = BARE_NUMBER.exec(text.slice(Math.max(0, start - 8), start));
      const p = n ? parseInt(n[2], 10) * 2 - 2 : -1;
      if (n && range && p >= range.from && p <= range.to) { start -= n[2].length + 1; m[1] = n[2]; loose = true; }
    }
    // Zugnummern in Buchschreibweise („41…Kg7", „30 ... g4") nur, wenn sie zur Linie passen können; sonst wie bisher
    // ein Zug ohne Nummer.
    if (m[2] && !DOTTED_BLACK.test(m[2]) && range) {
      const p = parseInt(m[1], 10) * 2 - 1;
      if (p < range.from || p > range.to) { start = end - m[3].length; m[1] = m[2] = ''; } else loose = true;
    }
    if (!m[1] && BARE_SQUARE.test(m[3])) {
      const sep = squareListSeparator(text, start, end);
      if (sep !== undefined) {
        gaps = gaps.slice(0, start - sep) + ' '.repeat(sep) + gaps.slice(start);
        listSquares.push(start);
        continue;
      }
    }
    if (isSquareMention(text, m[3], !!m[1], start, end)) continue;
    const num = m[1] ? parseInt(m[1], 10) : undefined;
    const isBlack = !!m[2];
    // 0-basierte Ply: Weiß N → 2N-2, Schwarz N → 2N-1.
    const ply = num !== undefined ? (num * 2 - (isBlack ? 1 : 2)) : undefined;
    const black = num === undefined && BLACK_DOTS_BEFORE.test(text.slice(Math.max(0, start - 4), start));
    out.push({ san: m[3], ply, start, end, ...(black ? { black: true } : {}), ...(loose ? { loose: true } : {}) });
  }
  return { toks: dropMentionedMoves(gaps, out), gaps, listSquares };
}

/**
 * Wirft Züge OHNE Zugnummer weg, die eine SPÄTERE Zugnummer widerlegt — sie sind im Text erwähnt,
 * nicht gespielt. Beispiel (gemeldet 2026-09-18): „70…c6 Preventing Rd5+ runs into mate! 71.Rc3+ Kb5
 * …". Nach 70…c6 wäre `Rd5+` der Halbzug 140 — den beansprucht aber `71.Rc3+` selbst. Beide können
 * nicht derselbe Zug sein, also ist `Rd5+` eine Erwähnung. Ohne diese Regel hängte der Parser `Rd5+`
 * an die Variante, danach war Schwarz am Zug, `71.Rc3+` wurde illegal — die eigentliche Mattführung
 * blieb unklickbar und die Vorschau endete im falschen Zug.
 *
 * <p>Bewusst eng: Es entscheidet die NUMMERIERUNG, nicht die umgebende Prosa. Ein „besser war Sc3"
 * ohne widersprechende Nummer bleibt also klickbar, ebenso jede nummerierte Folge. Nach einem
 * Alternativ-Signal („oder", „/", „not 3...", „nicht 3..." …) zählt die Nummerierung nicht weiter — dort beginnt ein
 * eigener Zweig, dessen erster Zug keine Fortsetzung ist. Und umgekehrt: eine Zugnummer direkt hinter einer
 * VERNEINUNG ist kein Beleg gegen den numerlosen Zug davor ({@link laterNumbered}): „3.fxg6 Qxe7! is forced, not
 * 3...Bxg6" — „3...Bxg6" ist die andere Antwort, „Qxe7" bleibt ein Zug (Buch-Aufgabe 35105). Ein „or" in der Prosa
 * davor („would allow Ke8, or so it seems. 2...Nd5") reicht dafür NICHT: dort ist „Ke8" wirklich nur erwähnt.</p>
 *
 * <p>AUSNAHME — die ausdrückliche Alternative (Buch-Aufgabe 35205, Woodpecker Exercise 346, gemeldet
 * 2026-11-18): „1...Kxf7 2.Qb3+ Ke8 or 2...Nd5 3.exd5 … 6.Nxe5+- with two pawns more 3.Qe6+ Qe7 4.Qxe7#" ist
 * die flachgeklopfte Schachtelung 2…Ke8 (2…Nd5 …) 3.Qe6+. „2...Nd5" beansprucht den Halbzug von „Ke8", weil
 * es die ANDERE Antwort ist — das „or" sagt es. Bis 0.994.1 flog „Ke8" trotzdem als Erwähnung raus, und
 * „3.Qe6+ Qe7 4.Qxe7#" fand danach kein Zweig-Ende, an dem es weitergeht. Bewusst eng: der nummerierte Zug
 * folgt UNMITTELBAR, und im Zwischenraum steht außer dem Alternativ-Signal kein Wort ({@link isAlternativeGap}).
 * Bestandsprüfung: mit Prosa dazwischen („he can either allow g4, or prevent it. … 32...Ra8") ist der
 * numerlose Zug wirklich nur erwähnt — dort riss die weitere Fassung 19 richtige Züge einer Variante mit
 * (Aufgabe 32429); ein Alternativ-Signal irgendwo vor der Nummer („Threatening Rc3+ … or so you may
 * think. … Rc2+ and Nd2+ … 47.a4", Aufgabe 12383) kostete im Bestand 160 vorher klickbare Züge. Beansprucht
 * die Alternative genau den Halbzug des numerlosen Zugs, merkt sie sich das (`altOfPrev`): sie steht an der
 * Stellung, aus der er gespielt wurde ({@link resolveInSubline}, `first`).</p>
 *
 * <p>Dasselbe OHNE Signalwort (Buch-Aufgabe 85366, gemeldet 2026-12-24): „4.Rh8+ Kg7 4...Ke7 5.Re8 5.Rg8" ist die
 * flachgeklopfte Schachtelung 4…Kg7 (4…Ke7 5.Re8) 5.Rg8. „Kg7" flog als Erwähnung raus, und „5.Rg8" landete hinter
 * 4…Ke7. Steht der numerlose Zug ohne Prosa hinter seinem Vorgänger und der nummerierte ohne Prosa hinter ihm, ist er
 * gespielt und der nummerierte die Alternative ({@link isFlattenedAlternative}).</p>
 */
/** Der nächste nummerierte Zug hinter `toks[i]` — aber nur innerhalb DIESES Zweigs: steht auf dem Weg dorthin eine
 *  Verneinung direkt vor einem Zug („Qxe7! is best, not 3...Bxg6"), beginnt dort ein neuer Zweig, und seine Nummer
 *  sagt nichts über den numerlosen Zug davor. Ausnahme: der UNMITTELBAR folgende Zug hinter einem reinen
 *  Alternativ-Signal ({@link isAlternativeGap}) — das ist die ausdrückliche Alternative, siehe unten. „or"/„oder"
 *  beenden die Suche bewusst nicht (Buch-Aufgabe 35205, „would allow Ke8, or so it seems. 2...Nd5"). */
function laterNumbered(text: string, toks: Tok[], i: number): Tok | undefined {
  for (let j = i + 1; j < toks.length; j++) {
    const gap = text.slice(toks[j - 1].end, toks[j].start);
    if (NEG_BEFORE.test(gap) && !(j === i + 1 && isAlternativeGap(gap))) return undefined;
    if (toks[j].ply !== undefined) return toks[j];
  }
  return undefined;
}

/** Beansprucht `toks[i + 1]` ohne jede Prosa genau den Halbzug `ply` des numerlosen Zugs `toks[i]`, der selbst ohne
 *  Prosa hinter seinem Vorgänger steht („4.Rh8+ Kg7 4...Ke7")? Der Vorgänger muss selbst ein gespielter Zug sein (`prevKept`). Derselbe Zug noch einmal ist keine Alternative. */
function isFlattenedAlternative(text: string, toks: Tok[], i: number, ply: number, prevKept: boolean): boolean {
  const t = toks[i];
  const next = toks[i + 1];
  return i > 0 && prevKept && next?.ply === ply && next.san !== t.san
    && TIGHT_GAP.test(text.slice(toks[i - 1].end, t.start)) && TIGHT_GAP.test(text.slice(t.end, next.start));
}

/** „14 Qe2 Be7 It would appear … 14...h6": steht der numerlose Zug ohne Prosa hinter einem gespielten, ist er selbst
 *  gespielt; beansprucht hinter Prosa ein nummerierter denselben Halbzug `ply`, ist DER die Alternative. */
function isPlayedReply(text: string, toks: Tok[], i: number, ply: number, later: Tok, prevKept: boolean): boolean {
  return i > 0 && prevKept && later.ply === ply && TIGHT_GAP.test(text.slice(toks[i - 1].end, toks[i].start))
    && !(later === toks[i + 1] && TIGHT_GAP.test(text.slice(toks[i].end, later.start)));
}

function dropMentionedMoves(text: string, toks: Tok[]): Tok[] {
  const out: Tok[] = [];
  let nextPly: number | undefined;    // Ply, die der nächste Fortsetzungszug hätte
  let lastNumbered: number | undefined;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const gap = i > 0 ? text.slice(toks[i - 1].end, t.start) : '';
    if (i > 0 && isAltSignal(gap)) { nextPly = undefined; lastNumbered = undefined; }   // neuer Zweig

    if (t.ply === undefined && nextPly !== undefined) {
      const later = laterNumbered(text, toks, i);
      // Beweiskräftig ist die spätere Nummer nur, wenn sie überhaupt eine FORTSETZUNG sein kann:
      // springt sie hinter die letzte Nummer zurück, beginnt dort ein eigener Zweig („… 43.h4 a4.
      // Weiß gewinnt nach 40.b5") und sagt nichts über diesen Zug. Beansprucht sie dagegen die Ply,
      // die dieser numerlose Zug hätte, können nicht beide derselbe Halbzug sein → Erwähnung.
      if (later && later.ply! >= lastNumbered! && later.ply! <= nextPly) {
        // Es sei denn, der nummerierte Zug ist die AUSDRÜCKLICHE ALTERNATIVE: „2.Qb3+ Ke8 or 2...Nd5 …" — er
        // folgt unmittelbar, und dazwischen steht nichts als das Alternativ-Signal (siehe isAlternativeGap).
        // Dann beansprucht er den Halbzug nicht als derselbe Zug, sondern als der andere (Buch-Aufgabe 35205).
        // Ohne Signalwort gilt das nur, wenn um den numerlosen Zug keine Prosa steht (isFlattenedAlternative).
        const played = isPlayedReply(text, toks, i, nextPly, later, out[out.length - 1] === toks[i - 1]);
        if (!played && (later !== toks[i + 1] || !(isAlternativeGap(text.slice(t.end, later.start)) || later.ply === nextPly && OPEN_BRACKET.test(text.slice(t.end, later.start))
          || isFlattenedAlternative(text, toks, i, nextPly, out[out.length - 1] === toks[i - 1])))) continue;
        if (later.ply === nextPly) later.altOfPrev = true;
      }
    }
    out.push(t);
    if (t.ply !== undefined) { lastNumbered = t.ply; nextPly = t.ply + 1; }
    else if (nextPly !== undefined) nextPly++;
  }
  return out;
}

/** Alle SAN-Token (nur der reine Zug, ohne Nummer) in Textreihenfolge. */
export function extractSanTokens(text: string): string[] {
  return scanTokens(text).toks.map(t => t.san);
}

/**
 * Zerlegt die Tokenfolge in Zweige (siehe Datei-Kopf: Zugnummer-Rücksprung ODER Alternativ-Signal).
 * Ein Komma trennt nur, wenn der Folgezug KEINE eigene Nummer hat (Aufzählung „c5, a5, Kd4"); ein
 * Komma vor einem nummerierten Zug („… a3, 41.b6 …") gilt als Fortsetzung, nicht als Alternative.
 *
 * <p>(c) PROSA mit einer Feld-Aufzählung vor einem NUMMERIERTEN Zug („… preparing ...Nf6-g4 … Black's pawns
 * on d5 and e4 are the key … 14...Qh4 15.g3", „the double attack on b7 and f7 with Qf3 on the next move.
 * For example, 17...Be5 18.Qf3"): stand im Text DIESES Zweigs seit seiner letzten Zugnummer eine solche
 * Aufzählung, ist der nummerierte Zug eine MÖGLICHE Trennstelle (`soft`) — die Züge davor können erwähnte
 * Pläne oder eine andere Variante sein. Entschieden wird beim Auflösen ({@link resolveWithSoftSplits}) an der
 * Spielbarkeit, nicht an der bloßen Nummernfolge. Solange das zweite Feld der Aufzählung als (unspielbarer)
 * Bauernzug gelesen wurde, riss es die Folge an dieser Stelle zufällig ab; ohne die Regel hingen jetzt z. B.
 * „...Nf6-g4" und „14...Qh4" an einer gemeinsamen, zur Zugnummer unpassenden Stellung. Eine Aufzählung VOR
 * dem Trenner, der den Zweig eröffnet („… pieces on a4 and g7, … Nge7 11.d4"), gehört zum Zweig davor.</p>
 */
export function branches(text: string, range?: PlyRange): CommentBranch[] {
  const { toks, gaps, listSquares } = scanTokens(text, range);
  const out: CommentBranch[] = [];
  let cur: string[] = [];
  let curPlies: (number | undefined)[] = [];
  let curSoft: { at: number; exact: boolean }[] = [];
  let curTight: boolean[] = [];
  let curBlack: boolean[] = [];
  let curLoose: boolean[] = [];
  let curOpens: boolean[] = [];
  let curStartPly: number | undefined;
  let curAltOfPrev = false;          // der Zweig beginnt als ausdrückliche Alternative zum Zug davor
  let lastPly = -Infinity;
  let nextPly: number | undefined;   // Ply, die der nächste Zug als direkte Fortsetzung hätte
  let listSince = false;             // Feld-Aufzählung im Text dieses Zweigs seit der letzten Zugnummer, siehe (c)
  let prevEnd = 0;
  let curThreat = false;             // Drohungs-Signalwort vor dem ersten Zug
  const push = () => out.push({
    sans: cur, startPly: curStartPly, plies: curPlies, tight: curTight,
    ...(curSoft.length ? { soft: curSoft } : {}), ...(curAltOfPrev ? { altOfPrev: true } : {}),
    ...(curThreat ? { threatSignal: true } : {}), ...(curBlack.some(x => x) ? { black: curBlack } : {}),
    ...(curLoose.some(x => x) ? { loose: curLoose } : {}), ...(curOpens.some(x => x) ? { opens: curOpens } : {}),
  });

  for (const t of toks) {
    let boundary = false;
    // Letztes Aufzählungs-Feld im Zwischenraum vor diesem Zug (-1: keines).
    const listAt = listSquares.reduce((last, p) => (p >= prevEnd && p < t.start ? p : last), -1);
    if (listAt >= 0) listSince = true;
    if (cur.length) {
      const gap = gaps.slice(prevEnd, t.start);
      if (t.ply !== undefined && t.ply <= lastPly) boundary = true;          // (a) Zugnummer-Rücksprung
      else if (isAltSignal(gap) || t.altOfPrev) boundary = true;           // (b) „oder"/„or"/„/" … oder flachgeklopfte Alternative
      else if (gap.includes(',') && t.ply === undefined) boundary = true;    // Komma + numerloser Zug = Aufzählung
      else if (t.ply !== undefined && listSince) curSoft.push({ at: cur.length, exact: t.ply === nextPly });   // (c)
      // Die Aufzählung zählt für den NEUEN Zweig nur, wenn sie hinter dem Trenner steht, der ihn eröffnet.
      if (boundary && listSince) {
        const tail = listAt >= 0 ? gaps.slice(listAt, t.start) : null;
        if (tail === null || isAltSignal(tail) || tail.includes(',')) listSince = false;
      }
    }
    if (boundary) {
      push();
      cur = [];
      curPlies = [];
      curSoft = [];
      curTight = [];
      curBlack = [];
      curLoose = [];
      curOpens = [];
      curStartPly = undefined;
      curAltOfPrev = !!t.altOfPrev;
      lastPly = -Infinity;
      nextPly = undefined;
    }
    if (t.ply !== undefined) {
      lastPly = t.ply;
      nextPly = t.ply + 1;
      listSince = false;
      if (!cur.length) curStartPly = t.ply;
    } else if (nextPly !== undefined) nextPly++;
    const gap = gaps.slice(prevEnd, t.start);
    curTight.push(cur.length > 0 && TIGHT_GAP.test(gap));
    curOpens.push(OPENS.test(gap) && (!TIGHT_GAP.test(gap) || /[)\]]/.test(gap)));
    if (!cur.length) curThreat = hasThreatSignal(text, t.start);
    cur.push(t.san);
    curPlies.push(t.ply);
    curBlack.push(!!t.black);
    curLoose.push(!!t.loose);
    prevEnd = t.end;
  }
  if (cur.length) push();
  return out;
}

/** Nur die SAN-Listen der Zweige (Test-/Debug-Hilfe). */
export function splitBranches(text: string): string[][] {
  return branches(text).map(b => b.sans);
}
