import { Chess } from 'chess.js';
import { tryLoadFen } from './puzzle-move.util';
import { nullMoveFen, playPrefix, standsAfter, VariationStep } from './comment-play.util';
import { branches, CommentBranch, scanTokens } from './comment-branches.util';
import { whiteToMove } from '../../shared/chess/fen-side';

/**
 * Macht Zugfolgen in Buch-/Kurs-Kommentaren anklickbar (Vorschau auf dem Brett).
 *
 * Kommentar-Varianten (z. B. „… weil 2.fxe6 … 2…Kc7 erlaubt.") nutzen eine EIGENE Zug-Nummerierung
 * und lassen Züge aus — die Basis-Stellung lässt sich also NICHT frei aus dem Text ableiten. Wir
 * verankern jeden Zweig an der zu seiner Zugnummer passenden Hauptlinien-Stellung (Start-FEN + nach
 * jedem Zug) — und NUR dort: geht er dort nicht, bleibt er Text, statt in einer anderen Stellung der
 * Partie zu landen. Ein Zweig ohne Nummer hinter einem nummerierten ist Alternative oder Fortsetzung
 * DIESES Zweigs ({@link BranchContext}); erst ohne jede Nummer im Kommentar suchen wir die früheste
 * Stellung, aus der die Folge legal ist (= die aktuelle Stellung bei Einleitungs-Kommentaren). Ein
 * mehrdeutiger Zug („Ne4" mit zwei Springern) gilt nur, wenn die Folge danach die Figur festlegt
 * ({@link playOn}). Nur so validierte Züge werden klickbar; alles andere bleibt Text.
 *
 * ZWEIGE: Ein Kommentar kann mehrere unabhängige Linien enthalten (Chessable-Autoren schreiben sie als
 * Prosa). Wir trennen an
 *   (a) Zugnummer-Rücksprüngen  („… 43.h4 a4 . Weiß gewinnt nach 40.b5 …" → „40.b5" ist ein neuer Zweig),
 *   (b) Alternativ-Wörtern      („eine Zug wie c5, oder a5" → zwei getrennte Alternativzüge, KEINE Folge —
 *                                sonst spielte der Parser c5 mit Weiß und a5 danach mit Schwarz). Dazu zählen
 *                                Verneinung und Gegenüberstellung UNMITTELBAR vor einem Zug: „not", „nicht", „statt",
 *                                „anstatt", „instead of", „rather than" („3.fxg6 Qxe7! not 3...Bxg6", „Dxe7! spielen,
 *                                nicht 3...Lxg6" — der Zug dahinter ist der ANDERE an derselben Stelle; Buch-Aufgabe
 *                                35105, gemeldet 2026-11-19). Nur als ganzes Wort („cannot", „nothing" bleiben Prosa)
 *                                und nur direkt vor dem Zug („5.Qxh7! Not the only winning move … 5...Nxh7" läuft weiter),
 * und lösen JEDEN Zweig eigenständig auf. Ein „oder"/„or" ZWISCHEN ZWEI FELDANGABEN („can't take on g5 or
 * e4") ist kein solches Signal: die Felder sind Ortsangaben, keine Züge (Buch-Aufgabe 35167, gemeldet
 * 2026-11-18). Solche Prosa mit einer Feld-Aufzählung ist dafür (c) eine MÖGLICHE Trennstelle vor dem
 * nächsten nummerierten Zug — entschieden wird sie erst beim Auflösen ({@link resolveWithSoftSplits}).
 *
 * EIGENE ZUGZÄHLUNG DES BUCHS: Ist der Ort des Kommentars bekannt, gibt seine erste Zugnummer den Versatz zur FEN, und
 * der ganze Kommentar wird in der Zählung des Buchs aufgelöst ({@link bookCountAhead}, {@link bookCountShift}). Sonst gilt: Liegt eine Zugnummer AUSSERHALB der Linie (die Aufgaben-FEN beginnt bei Zug 1,
 * der Kommentar zitiert die Partie mit Zug 36), wird der Zweig per Suche gefunden — nicht, wenn die FEN eine echte Zugzahl
 * trägt ({@link onlyAtNumber}). Die gefundene Stellung ist
 * dann sein Ort — auch für den numerlosen Zweig danach ({@link BranchContext}, `searched`; Buch-Aufgabe 34900,
 * gemeldet 2026-11-18).
 *
 * VORWÄRTS-SPRUNG: Bricht die Auflösung genau an einem nummerierten Zug ab, der ÜBER die erwartete
 * Fortsetzung hinausspringt („… nach 2.Sf3 … 4.c3 Sc6" — dazwischen fehlen Züge), wird der Rest als
 * eigener Zweig aufgelöst, und zwar NUR an der Hauptlinien-Stellung seiner Zugnummer (kein Raten
 * anderer Stellungen). So bleiben absichtlich zusammenhängende Folgen mit Nummernlücke unverändert.
 *
 * DIE ZUGNUMMER BINDET (Bestandsvergleich 2026-12-27): ein nummerierter Zug, der in der Folge an einem anderen Halbzug
 * landet, als seine Nummer sagt, beginnt einen eigenen Zweig an seiner Nummer ({@link resolveInto},
 * {@link resolveMisplaced}) — hinter einer nur erwähnten Idee („idea Rc7 … 21...Kg8") wie hinter einem Sprung („9.Nxc4 …
 * 10...Bh3"). Zählt er genau weiter, geht hinter der letzten Alternative aber nicht („2.exd5 … 2.e5 … 2...Qxd5"),
 * antwortet er auf einen früheren Zug ({@link stuckAt}). Züge VOR der Aufgabenstellung bleiben Text; was danach zur Partie
 * gehört, steht an der Start-FEN ({@link resolveFromBefore}). Eröffnet ein Partiezug mit seiner Nummer einen Satz („3 Bc4 is
 * the Italian. 3...Nf6"), geht es in der Partie weiter statt in der Nebenvariante davor ({@link backToGame}).
 *
 * ZUGNUMMERN IN BUCHSCHREIBWEISE: „41…Kg7", „30 ... g4", „28. . .Rc5" und „7 Nc3" ohne Punkt zählen als Nummer, wenn sie
 * zur Linie passen können (`PlyRange`), „7 Nc3" nur in einem Text, der Weiß nirgends mit Punkt zählt. Weil die Zahl
 * auch etwas anderes sein kann, gilt ein solcher Zug nur an genau seinem Halbzug (`loose`), sonst bleibt er Text.
 *
 * NOTATION: Neben englischem SAN (KQRBN) werden deutsche Figurenbuchstaben (D/T/L/S → Q/R/B/N, inkl.
 * Umwandlung =D usw.) erkannt (übersetzte Kurse). Da D/T/L/S weder englische Figuren- noch Feldbuchstaben
 * sind, ist die Zuordnung eindeutig; ein versehentlich erkanntes Wort spielt ohnehin nicht legal → Text.
 *
 * DROHUNG ALS NULLZUG (Woodpecker, Aufgabe 334, gemeldet 2026-11-27): „White already has two pawns, but Black threatens
 * 1...Bxe1 and 1...Rd4" — Weiß ist am Zug, „1...X" ist aber kein Zug NACH dem weißen Lösungszug, sondern die DROHUNG in
 * der Ausgangsstellung. An der Hauptlinie verankert spielte die Vorschau erst den weißen Lösungszug und verriet ihn.
 * Ein Zweig, dessen erster Zug der NICHT ziehenden Seite gehört und genau den Halbzug nach der Start-FEN trägt, wird
 * deshalb zuerst aus der Start-FEN mit getauschter Zugseite gespielt ({@link nullMoveFen}; nicht, wenn die ziehende
 * Seite im Schach steht) — wenn ein Signalwort davor steht ({@link THREAT_BEFORE}: „threatens", „droht", „idea" …)
 * oder der Kommentar selbst an der Start-FEN steht (`atStart`, Einleitung des Buch-Lösers). Geht der Zug so nicht,
 * gilt die gewohnte Verankerung. Solche Segmente tragen `threat`.
 *
 * ORT DES KOMMENTARS (Woodpecker, Aufgabe 236, gemeldet 2026-11-30): „Black continues with ...Ne7 or ...Nf6 and ...O-O."
 * steht hinter dem LETZTEN Lösungszug und meint die Schlussstellung. Ohne Zugnummer suchte der Parser die früheste
 * Stellung der Linie, in der die Folge legal ist — „Ne7" landete hinter dem 2. Halbzug, „Nf6" in der Ausgangsstellung.
 * Ist bekannt, an welcher Stellung der Kommentar steht ({@link CommentSegmentOptions}, `anchor`), gilt für einen Zweig
 * OHNE Zugnummer und ohne Rahmen eines Zweigs davor nur noch diese Stellung ({@link resolveAtComment}): zuerst direkt,
 * sonst mit Nullzug (die andere Seite „fährt fort" — ein Plan; mit Signalwort davor eine Drohung). Geht er auch so
 * nicht, bleibt er Text statt in einer fremden Stellung zu landen. „...Ne7" ohne Zugnummer sagt zusätzlich: ein Zug
 * von Schwarz. Ist Weiß am Zug, wird vor ihm gepasst — auch mitten in der Folge („...Nf6 and ...O-O" = zwei
 * schwarze Planzüge). Gilt nur, wenn der Ort bekannt ist; sonst bleibt alles wie oben.
 *
 * ZUG NACH DEM LETZTEN LÖSUNGSZUG (Woodpecker, Aufgabe 307, gemeldet 2026-12-01): Lösung nur 1...Qh3, Kommentar „There is
 * no defence against 2... Rxf2." — welchen Zug Weiß auch macht, ...Rxf2 folgt. „2..." ist der Halbzug direkt HINTER der
 * Linie; als Nummer außerhalb der Linie wurde er gesucht und landete in der Ausgangsstellung (Vorschau 1...Rxf2). Ein
 * nummerierter Zweig genau an diesem Halbzug wird jetzt nur noch aus der Schlussstellung mit Nullzug gespielt (der
 * Gegenzug fehlt im Text) und ist eine Drohung (`threat`, „Zeigt die Drohung"); geht er dort nicht, bleibt er Text.
 * Nur bei vollständig spielbarer Linie; hinter einem verdeckten Lösungszug (Spoilerschutz) ebenfalls Text.
 */

export { nullMoveFen } from './comment-play.util';
export type { VariationStep } from './comment-play.util';
export { extractSanTokens, splitBranches } from './comment-branches.util';

export interface CommentSegment {
  /** Reiner Text (nicht klickbar). */
  text?: string;
  /** Anklickbarer Zug (im Kommentar-Wortlaut, z. B. „2.fxe6"). Nur gesetzt, wenn spielbar. */
  move?: string;
  /** Stellung NACH diesem Zug (FEN) — Brett-Vorschau. */
  fen?: string;
  /** Ausgangs-/Zielfeld für die lastMove-Markierung. */
  from?: string;
  to?: string;
  /** Nur am ersten Segment eines Blocks: der Block ist eine Zwischenüberschrift (fett, ohne Zug-Chips) —
   *  beim Import an den Satz geklebte Chessable-Überschrift (v1-rk-course-comment-ueberschrift-angeklebt). */
  heading?: boolean;
  /** Der Zug gehört zu einer DROHUNG, gespielt aus der Start-FEN mit getauschter Zugseite (Nullzug, siehe Datei-Kopf) —
   *  die Vorschau-Leiste sagt dann „Zeigt die Drohung". */
  threat?: boolean;
}

/** Optionen für {@link buildCommentSegments}. */
export interface CommentSegmentOptions {
  /** Der Kommentar steht an der Start-FEN (Einleitung vor dem ersten Lösungszug): ein Zug der nicht ziehenden Seite
   *  mit passender Zugnummer gilt auch ohne Signalwort zuerst als Drohung (Nullzug, siehe Datei-Kopf). */
  atStart?: boolean;
  /** Spoilerschutz beim Lösen: nur die ersten `played` Halbzüge von `ucis` sind gespielt. Die Stellungen dahinter
   *  bleiben als VERDECKT in der Linie ({@link HIDDEN_FEN}): ein Zweig mit ihrer Zugnummer wird Text — er wird weder
   *  dort gespielt noch (wie eine Nummer außerhalb der Linie) in den sichtbaren Stellungen gesucht. */
  played?: number;
  /** Ort des Kommentars: Anzahl Halbzüge der Linie, nach denen er steht (Kommentar zum Halbzug k → k + 1, Einleitung
   *  → 0). Zweige ohne Zugnummer gelten dann nur an dieser Stellung (siehe Datei-Kopf, „ORT DES KOMMENTARS").
   *  `undefined` = unbekannt (z. B. Repertoire): freie Suche wie bisher. */
  anchor?: number;
}

/** Platzhalter für einen noch nicht gespielten Lösungszug bzw. die Stellung danach ({@link CommentSegmentOptions},
 *  `played`). chess.js lehnt die „FEN" ab — aus ihr geht kein Zug auf. */
const HIDDEN_UCI = '?';
const HIDDEN_FEN = 'hidden';


/** FEN-Liste der Hauptlinie: Start-FEN, dann nach jedem (UCI-)Zug. Ungültige Züge brechen die Kette ab.
 *  Leer, wenn chess.js schon die Start-FEN ablehnt (Chessable-Muster-Diagramme ohne König o. Ä.) — dann
 *  gibt es keine Basis-Stellung, gegen die ein Kommentar-Zug validiert werden könnte. */
function mainlineFens(startFen: string, ucis: string[]): string[] {
  // Je Zweig mehrfach mit derselben Linie gefragt: die zuletzt gespielte merken (dieselbe Liste = derselbe Aufruf).
  if (lastLine && lastLine.startFen === startFen && lastLine.ucis === ucis) return lastLine.fens;
  const fens = playMainline(startFen, ucis);
  lastLine = { startFen, ucis, fens };
  return fens;
}

let lastLine: { startFen: string; ucis: string[]; fens: string[] } | undefined;

function playMainline(startFen: string, ucis: string[]): string[] {
  const c = tryLoadFen(startFen);
  if (!c) return [];
  const fens = [c.fen()];
  for (const u of ucis) {
    if (u === HIDDEN_UCI || fens[fens.length - 1] === HIDDEN_FEN) { fens.push(HIDDEN_FEN); continue; }
    if (!safeUci(c, u)) break;
    fens.push(c.fen());
  }
  return fens;
}

function safeUci(c: Chess, uci: string): boolean {
  try {
    const r = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
    return !!r;
  } catch { return false; }
}

/** 0-basierte Ply der Start-FEN (aus Vollzugzahl + Farbe), zum Umrechnen absoluter Zugnummern → Basis-Index. */
function baseStartPly(startFen: string): number {
  const parts = startFen.split(' ');
  const fullmove = parseInt(parts[5] || '1', 10) || 1;
  const white = whiteToMove(startFen);
  return (fullmove - 1) * 2 + (white ? 0 : 1);
}

/** Drohung (siehe Datei-Kopf): der Zweig beginnt mit dem Halbzug direkt nach der Start-FEN und geht aus der
 *  Nullzug-Stellung auf. Leer sonst. */
function threatSteps(startFen: string, b: CommentBranch): { steps: VariationStep[]; fen?: string } {
  if (b.startPly === undefined || b.startPly !== baseStartPly(startFen) + 1) return { steps: [] };
  const fen = nullMoveFen(startFen);
  if (!fen) return { steps: [] };
  const steps = playPrefix(fen, b.sans);
  return steps.length ? { steps, fen } : { steps: [] };
}

/**
 * Löst EINEN Zweig gegen die Hauptlinie auf: längster legaler Präfix. Reihenfolge der geprüften
 * Basis-Stellungen: zuerst die zur `startPly` passende (aus der Zugnummer abgeleitet — maßgeblich bei
 * Gleichstand), danach von der FRÜHESTEN zur spätesten (= aktuelle Stellung zuerst; wichtig für
 * numerlose Einleitungs-Alternativen, die an der Ausgangsstellung gemeint sind). Der längste Präfix
 * gewinnt immer; der Anker verliert nie Züge (kein Abschneiden).
 */
export function resolveVariation(startFen: string, ucis: string[], sans: string[], startPly?: number): VariationStep[] {
  return resolveVariationFrom(startFen, ucis, sans, startPly).steps;
}

/** Wie {@link resolveVariation}, dazu die Basis-Stellung, aus der der Präfix gespielt wurde (`undefined`,
 *  wenn kein Zug aufging) — der ORT des Zweigs für den Rahmen des nächsten ({@link nextContext}). */
function resolveVariationFrom(
  startFen: string, ucis: string[], sans: string[], startPly?: number, numberOnly = false,
): { steps: VariationStep[]; baseFen?: string; threat?: boolean } {
  if (!sans.length) return { steps: [] };
  const bases = mainlineFens(startFen, ucis);
  const firstPly = baseStartPly(startFen);
  const order: number[] = [];
  if (startPly !== undefined) {
    const anchor = startPly - firstPly;
    // Passt die Zugnummer zur Linie, ist SIE die Antwort — und keine andere Stellung. Vorher war sie
    // nur Vorrang bei Gleichstand: ging der Zug dort nicht (mehrdeutig, Tippfehler), suchte der
    // Resolver weiter und fand „16.Ne4" in 1.d4 Sf6 2.c4 Se4 wieder — die Vorschau zeigte Zug 2
    // statt Zug 16 (gemeldet 2026-09-23). Text ist die ehrlichere Antwort als ein falsches Brett.
    if (anchor >= 0 && anchor < bases.length) {
      const steps = playPrefix(bases[anchor], sans);
      return { steps, baseFen: steps.length ? bases[anchor] : undefined };
    }
    // Halbzug direkt HINTER dem Ende der Linie (siehe Datei-Kopf, „ZUG NACH DEM LETZTEN LÖSUNGSZUG"): der Zug der Seite,
    // die zuletzt gezogen hat — der Gegenzug davor fehlt im Text. Nullzug in der Schlussstellung, sonst Text.
    if (anchor > 0 && anchor === bases.length && bases.length === ucis.length + 1) {
      const passed = nullMoveFen(bases[anchor - 1]);   // verdeckte Schlussstellung (Spoilerschutz) → undefined
      const steps = passed ? playPrefix(passed, sans) : [];
      return steps.length ? { steps, baseFen: passed, threat: true } : { steps };
    }
    if (numberOnly) return { steps: [] };
  }
  for (let i = 0; i < bases.length; i++) {
    // Außerhalb der Linie (Kommentar zählt anders als die Start-FEN) bleibt die Suche — aber nur in
    // Stellungen, in denen die Seite am Zug ist, die die Nummer nennt: „16." ist ein Zug von Weiß.
    if (startPly !== undefined && (firstPly + i) % 2 !== startPly % 2) continue;
    order.push(i);
  }

  let best: VariationStep[] = [];
  let baseFen: string | undefined;
  for (const i of order) {
    const s = playPrefix(bases[i], sans);
    if (s.length > best.length) { best = s; baseFen = bases[i]; }   // strikt > → bei Gleichstand gewinnt die zuerst geprüfte (Anker, sonst früheste)
    if (best.length === sans.length) break;
  }
  return { steps: best, baseFen };
}

/** Numerlos beginnender Zweig ohne Rahmen: die erste Zugnummer weiter hinten sagt, wo er in der Partie steht — wenn er
 *  bis zu ihr dort aufgeht. */
function resolveByLaterNumber(startFen: string, ucis: string[], b: CommentBranch): { steps: VariationStep[]; baseFen: string } | undefined {
  const k = firstNumbered(b);
  const base = k > 0 ? anchorFen(startFen, ucis, b.plies![k]! - k) : undefined;
  const steps = base ? playPrefix(base, b.sans) : [];
  return base && steps.length > k ? { steps, baseFen: base } : undefined;
}

/** Ply, die der Zug an Position `k` als FORTSETZUNG der Züge davor hätte (ab dem ersten nummerierten
 *  Zug bekannt, numerlose Züge zählen mit); `undefined`, solange keiner nummeriert war. */
function continuationPly(plies: (number | undefined)[], k: number): number | undefined {
  let next: number | undefined;
  for (let i = 0; i < k; i++) {
    const p = plies[i];
    if (p !== undefined) next = p + 1;
    else if (next !== undefined) next++;
  }
  return next;
}

/** Spielt die Folge NUR an der Hauptlinien-Stellung ihrer Zugnummer; liegt die außerhalb → leer. */
function resolveAtAnchor(startFen: string, ucis: string[], sans: string[], startPly: number): VariationStep[] {
  const bases = mainlineFens(startFen, ucis);
  const anchor = startPly - baseStartPly(startFen);
  return anchor >= 0 && anchor < bases.length ? playPrefix(bases[anchor], sans) : [];
}

/**
 * Wo ein Zweig OHNE Zugnummer stehen kann, wenn vor ihm im selben Kommentar schon ein nummerierter
 * stand: als ALTERNATIVE zu dessen erstem Zug („16.Ne4, Nd5 oder Lf4") oder als FORTSETZUNG hinter
 * dessen letztem („16.Nd5 ist besser, nach Lf5 17.Sxe7 …"). Sonst nirgends — vorher suchte der
 * Resolver die ganze Partie ab und fand „after Bf5" hinter „16.Ne4" bei 10…Lf5 (gemeldet 2026-09-23).
 * `contFen` fehlt, wenn der Zweig davor nicht bis zum Ende aufging: dann ist unbekannt, wo er endet.
 *
 * <p>`searched`: die Zugnummer des Zweigs davor liegt AUSSERHALB der Linie (das Buch zählt die Partiezüge),
 * sein Ort ist per Suche gefunden. Bis 0.993.0 gab es dann gar keinen Rahmen, und der numerlose Zweig suchte
 * wieder die ganze Linie ab — die Antwort auf den eben gezeigten Zug fand er dort nicht („36.Nxf7+ … was
 * played in the game, but Black had Rxf7 …", Buch-Aufgabe 34900, gemeldet 2026-11-18). Ein gesuchter Ort ist
 * aber ein ANGEBOT, kein Zwang: findet die freie Suche mehr Züge als Alternative und Fortsetzung, gilt sie
 * weiter (Bestandsprüfung: sonst würden hunderte erwähnte Züge, die bisher eine Stellung hatten, zu Text).
 * Und er zählt mit: `altPly`/`contPly` sind die Ply der Stellungen in der ZÄHLUNG DES KOMMENTARS (36. = 70);
 * eine Zugnummer im numerlosen Zweig, die dazu nicht passt, gehört nicht in diese Folge
 * ({@link numberedPrefix}).</p>
 */
interface BranchContext { altFen: string; contFen?: string; searched?: boolean; altPly?: number; contPly?: number; }

/**
 * Der Teil eines numerlosen Zweigs, dessen Zugnummern zur Zählung ab `basePly` passen: „36.Nxf7+ …, but
 * Black had Rxf7 37.g6 Rxf5+ 38.Rxf5" zählt hinter 36.Nxf7+ lückenlos weiter (Rxf7 = 71, „37." = 72 …) — die
 * ganze Folge. Trägt ein Zug eine Nummer, die NICHT passt („… ready for either Nxa5 or Nd6 next. 36.Nc4 does
 * win" hinter 41.Nc4 Nb6), endet die Folge vor ihm: er ist kein Fortsetzungszug, sondern steht an seiner
 * eigenen Zugnummer (Bestandsprüfung, Aufgabe 91401 — sonst spielte Schwarz dort „36.Nc4").
 */
function numberedPrefix(b: CommentBranch, basePly: number | undefined): string[] {
  if (basePly === undefined) return b.sans;
  const cut = (b.plies ?? []).findIndex((p, k) => p !== undefined && p !== basePly + k);
  return cut < 0 ? b.sans : b.sans.slice(0, cut);
}

/**
 * Ein NUMMERIERTER Zweig, der die Hauptlinie gar nicht meint, sondern eine Untervariante desselben
 * Kommentars fortsetzt: „… 2...Kf7 3.Rxf6+ Rxf6 4.Qxf6+ Ke8. Without rooks, he threatens both 5...bxa2
 * and a lot of checks. The trick is …: 5.Qxg6+ Kd8 6.Qf6+ …" (Woodpecker, Aufgabe 345, gemeldet
 * 2026-11-12). „5.Qxg6+" gehört hinter 4…Ke8 — an der Hauptlinien-Stellung von Zug 5 war Dxg6+
 * zufällig auch legal, die Vorschau sprang in die Partie.
 *
 * <p>`prior` sind die Stellungen aller bisher aufgelösten Kommentar-Züge (jüngste zuletzt). Ihre FEN
 * zählt ab der Start-FEN weiter, trägt also dieselbe Ply-Zählung wie die Zugnummern. Kandidat ist
 * jede, an der genau der Halbzug `startPly` dran ist und die NICHT die Hauptlinien-Stellung ist. Es
 * gewinnt die längste Folge; bei Gleichstand die Untervariante — sie steht im Text unmittelbar davor,
 * die Hauptlinie zeigt das Brett ohnehin.</p>
 *
 * <p>Unter den Untervarianten zählt zuerst ein ZWEIG-ENDE, dann erst eine Stellung mitten in einem
 * Zweig (je jüngste zuerst): „5...Kd6 6.Rd8+ Ke7 6...Ke5 7.Qe6 7.Qc7+" ist die aus dem PGN geklopfte
 * Schachtelung 6…Ke7 (6…Ke5 7.Qe6) 7.Qc7+ — die äußere Variante wartet hinter 6…Ke7 auf ihren
 * 7. Zug, in der eingeschobenen ist er mit 7.Qe6 schon vergeben.</p>
 *
 * <p>`first` geht allen voran: die Stellung, aus der der letzte Zug des Zweigs davor gespielt wurde, wenn dieser
 * Zweig dessen AUSDRÜCKLICHE ALTERNATIVE ist („3.Qxh6 Re8 or 3...f6 4.exf6" — „3...f6" steht hinter 3.Qxh6).
 * Seit „Re8" dort nicht mehr als Erwähnung wegfällt, ist diese Stellung kein Zweig-Ende mehr; ohne Vorrang
 * gewänne das Ende einer älteren, fremden Variante mit derselben Zugnummer (Bestandsprüfung, Aufgabe 51263:
 * „3...f6" landete in der Variante 1...Qxb4 statt hinter 1...Qc7 … 3.Qxh6). Eine andere Stellung gilt nur,
 * wenn dort MEHR Züge aufgehen.</p>
 */
interface PriorFen { fen: string; end: boolean; }

function resolveInSubline(
  b: CommentBranch, mainSteps: VariationStep[], mainFen: string | undefined, prior: PriorFen[], first?: string,
  ownCount = false, game = false,
): { steps: VariationStep[]; fen: string } | undefined {
  let best: { steps: VariationStep[]; fen: string } | undefined;
  // `ownCount`: das Buch zählt anders als die FENs (Zweig davor per Suche gefunden) — die Ply sagt dann nichts.
  if (first !== undefined && (ownCount || baseStartPly(first) === b.startPly)) {
    if (first === mainFen) { if (mainSteps.length) return undefined; }   // die Alternative steht in der Partie selbst
    else {
      const steps = playPrefix(first, b.sans);
      if (steps.length) best = { steps, fen: first };
    }
  }
  for (const wantEnd of [true, false]) {
    for (let i = prior.length - 1; i >= 0; i--) {
      const { fen, end } = prior[i];
      if (end !== wantEnd || fen === mainFen || baseStartPly(fen) !== b.startPly) continue;
      const steps = playPrefix(fen, b.sans);
      if (steps.length > (best?.steps.length ?? 0)) best = { steps, fen };
    }
  }
  return best && best.steps.length >= mainSteps.length + (game ? 1 : 0) ? best : undefined;
}

/**
 * Zweig ohne Zugnummer an der Stellung des Kommentars (siehe Datei-Kopf, „ORT DES KOMMENTARS"): direkt, sonst nach
 * einem Nullzug — es gilt die längere Folge, bei Gleichstand die direkte. `fen` = Stellung, aus der der erste Zug
 * gespielt wurde (Ort für Alternativen dahinter). Ein Zug der Seite, die NICHT am Zug ist, ist ein Plan; mit
 * Drohungs-Signalwort davor eine Drohung (`threat`). Geht nichts auf: leer — der Zweig bleibt Text.
 */
function resolveAtComment(commentFen: string, b: CommentBranch): { steps: VariationStep[]; fen?: string } {
  const direct = playPrefix(commentFen, b.sans, b.black);
  const passed = nullMoveFen(commentFen);
  const viaNull = passed ? playPrefix(passed, b.sans, b.black) : [];
  const nullFits = fitsNumbering(viaNull, b), directFits = fitsNumbering(direct, b);
  const useNull = nullFits === directFits ? viaNull.length > direct.length : nullFits;
  let steps = useNull ? viaNull : direct;
  if (!steps.length) return { steps };
  const commentSide = commentFen.split(' ')[1];
  // Der erste Zug wurde von der Seite gespielt, die nach ihm NICHT am Zug ist.
  const passedFirst = steps[0].fen.split(' ')[1] === commentSide;
  if (passedFirst && b.threatSignal) steps = steps.map(st => ({ ...st, threat: true }));
  return { steps, fen: useNull || passedFirst ? passed : commentFen };
}

/** Löst einen Zweig auf (siehe Datei-Kopf, „VORWÄRTS-SPRUNG"): ein aufgelöster Schritt je Zug oder null. */
function resolveBranch(
  startFen: string, ucis: string[], b: CommentBranch, ctx?: BranchContext, priorFens: PriorFen[] = [], altBase?: string,
  threat: { atStart?: boolean; fens?: Set<string>; commentFen?: string; told?: (fen?: string) => boolean } = {},
): { out: (VariationStep | null)[]; ctx?: BranchContext; guessed: number } {
  let steps: VariationStep[];
  let usedFen: string | undefined;
  let searchedFen: string | undefined;
  let unframed = false;   // Rahmen aus einer Suche ausgeschlagen: die freie Suche fand mehr
  let altSearched = false;           // ausdrückliche Alternative zu einem per Suche gefundenen Zweig
  let basePly: number | undefined;   // Ply des Zweig-Anfangs in der Zählung des Kommentars (nur `searched`)
  if (b.startPly === undefined && ctx) {
    // „...X"-Planzüge nur, wenn der Ort des Kommentars bekannt ist (siehe Datei-Kopf, „ORT DES KOMMENTARS").
    const black = threat.commentFen !== undefined ? b.black : undefined;
    const alt = playPrefix(ctx.altFen, ctx.searched ? numberedPrefix(b, ctx.altPly) : b.sans, black);
    const cont = ctx.contFen ? playPrefix(ctx.contFen, ctx.searched ? numberedPrefix(b, ctx.contPly) : b.sans, black) : [];
    // Gleichstand → Alternative: dafür trennt das Komma überhaupt („c5, a5, Kd4" = Aufzählung).
    // Außer eine Zugnummer weiter hinten sagt, wo die Folge steht (nur eine der beiden passt zu ihr).
    const contFits = fitsNumbering(cont, b), altFits = fitsNumbering(alt, b);
    [steps, usedFen, basePly] = (contFits === altFits ? cont.length > alt.length : contFits) ? [cont, ctx.contFen, ctx.contPly] : [alt, ctx.altFen, ctx.altPly];
    if (ctx.searched) {
      const free = resolveVariation(startFen, ucis, b.sans);
      if (free.length > steps.length) { steps = free; usedFen = undefined; unframed = true; }
    }
  } else if (b.startPly === undefined && threat.commentFen !== undefined) {
    ({ steps, fen: usedFen } = resolveAtComment(threat.commentFen, b));
  } else {
    // Drohung vor allem anderen (siehe Datei-Kopf): Signalwort davor oder Kommentar an der Start-FEN.
    const t = b.threatSignal || (threat.atStart && !answersPrior(b, priorFens)) ? threatSteps(startFen, b) : { steps: [] };
    const found: { steps: VariationStep[]; baseFen?: string; threat?: boolean } =
      t.fen ? { steps: t.steps, baseFen: t.fen }
        : resolveByLaterNumber(startFen, ucis, b) ?? resolveVariationFrom(startFen, ucis, b.sans, b.startPly, onlyAtNumber(startFen, b.startPly));
    steps = found.steps;
    if (t.fen) {
      usedFen = t.fen;
      threat.fens?.add(t.fen);
    } else if (b.startPly !== undefined) {
      const main = anchorFen(startFen, ucis, b.startPly);
      if (priorFens.length) {
        const ownCount = !!ctx?.searched && main === undefined;
        const game = !!b.opens?.[0] && threat.told!(main) && playsLine(startFen, ucis, b.startPly, b.sans[0]);
        const sub = resolveInSubline(b, steps, main, priorFens, altBase, ownCount, game);
        if (sub) [steps, usedFen] = [sub.steps, sub.fen];
        // Alternative in der Zählung des Buchs: der Rahmen für den nächsten Zweig zählt weiter wie das Buch.
        if (sub && ownCount && sub.fen === altBase) { altSearched = true; basePly = b.startPly; }
      }
      // Zug hinter dem Ende der Linie, nach Nullzug gespielt: eine Drohung, und die Nullzug-Stellung ist sein Ort.
      if (!usedFen && found.threat && found.baseFen) { usedFen = found.baseFen; threat.fens?.add(found.baseFen); }
      // Zugnummer AUSSERHALB der Linie (das Buch zählt die Partiezüge, die Aufgaben-FEN beginnt bei Zug 1):
      // der Zweig ist per Suche gefunden — die gefundene Stellung ist sein Ort, siehe nextContext.
      if (!usedFen && main === undefined) { searchedFen = found.baseFen; basePly = b.startPly; }
    }
  }
  const plies = b.plies ?? [];
  // Numerloser Zweig ohne Rahmen: sein Anfang ist per Suche irgendwo in der Partie gelandet — bis zum
  // ersten Zug, dessen Zugnummer die gefundene Stelle bestätigt (ab dort ist sie kein Raten mehr).
  let guessed = 0;
  if (b.startPly === undefined && (!ctx || unframed)) {
    const confirmed = steps.findIndex((_st, k) => k > 0 && b.plies?.[k] !== undefined && baseStartPly(steps[k - 1].fen) === b.plies[k]);
    guessed = confirmed < 0 ? steps.length : confirmed;
  }
  // Aus einer Drohungs-Stellung gespielt (Nullzug selbst, Fortsetzung oder Alternative dazu) → Drohung.
  if (usedFen !== undefined && threat.fens?.has(usedFen)) steps = steps.map(st => ({ ...st, threat: true }));
  const out: (VariationStep | null)[] = b.sans.map((_s, k) => (k < steps.length ? steps[k] : null));
  let k = steps.length;
  while (k < b.sans.length) {
    const ply = plies[k];
    const expected = continuationPly(plies, k);
    // `expected === undefined` heißt: vor diesem Zug stand noch KEINE Zugnummer — dann gibt es auch
    // keine Erwartung, die er verletzen könnte, und seine eigene Nummer ist die einzige Auskunft.
    // Ohne diesen Fall riss ein unspielbarer numerloser Token am Anfang („the e7 bishop") die ganze
    // Variante mit, obwohl der Rest ab seiner Zugnummer sauber aufgeht (gemeldet 2026-09-18).
    if (ply === undefined || (expected !== undefined && ply <= expected)) { k++; continue; }
    const rest = resolveAtAnchor(startFen, ucis, b.sans.slice(k), ply);
    if (!rest.length) { k++; continue; }
    rest.forEach((step, j) => { out[k + j] = step; });
    k += rest.length;
  }
  resumeOuterVariation(b, out, priorFens);
  // Ausgeschlagener Rahmen bleibt für den nächsten Zweig stehen, wie er war (auf erratene Züge baut keiner auf).
  if (unframed) return { out, ctx, guessed };
  const searched = b.startPly !== undefined ? altSearched || (!usedFen && searchedFen !== undefined) : !!ctx?.searched;
  const next = nextContext(startFen, ucis, b, out, usedFen ?? ctx?.altFen, usedFen ?? searchedFen);
  if (next && searched) {
    next.searched = true;
    next.altPly = basePly;
    next.contPly = continuationPly(plies, b.sans.length) ?? (basePly === undefined ? undefined : basePly + b.sans.length);
  }
  return { out, ctx: next, guessed };
}

/**
 * Aus dem PGN geklopfte Schachtelung MITTEN in einem Zweig: „2.Bxd4+ Rf6 … A. 3.Qb5 B. 3.Qd3 and C. 3.Qd1 3...Ref8
 * 4.Qg5+-" (Woodpecker, Aufgabe 245, gemeldet 2026-11-23) ist `3.Qb5 (3.Qd3) (3.Qd1) 3...Ref8 4.Qg5` — die überflüssige
 * Zugnummer „3..." direkt hinter „3.Qd1" markiert die Rückkehr in die äußere Variante. Wörtlich gelesen setzt
 * „3...Ref8" den Zweig 3.Qd1 fort, und 4.Qg5 geht von d1 nicht: der letzte Zug blieb Text.
 *
 * <p>Bleibt im Zweig ein Zug unaufgelöst, wird die Folge ab einem Zug davor (vom spätesten an) noch einmal versucht,
 * dessen Zugnummer genau die Fortsetzung ist (die Nummer war also überflüssig) und der ohne Prosa direkt hinter dem
 * Zug davor steht — an den Stellungen der bisher aufgelösten Kommentar-Züge mit derselben Ply (Zweig-Enden zuerst,
 * jüngste zuerst; nicht der eigene Zweig). Sie gilt nur, wenn dort MEHR Züge aufgehen als im Zweig selbst — sonst
 * bleibt alles, wie es war. Mit Prosa dazwischen („3.Rc3 … prevents 3...b5") ist die Nummer Erzählung, kein Rücksprung.</p>
 */
function resumeOuterVariation(b: CommentBranch, out: (VariationStep | null)[], prior: PriorFen[]): void {
  const plies = b.plies ?? [];
  const miss = out.findIndex(x => x === null);
  if (miss <= 0 || !prior.length) return;
  for (let j = miss; j >= 1; j--) {
    const ply = plies[j];
    if (ply === undefined || ply !== continuationPly(plies, j) || !out[j - 1] || !b.tight?.[j]) continue;
    const own = out[j - 1]!.fen;
    let held = 0;
    while (j + held < out.length && out[j + held]) held++;
    let best: VariationStep[] = [];
    for (const wantEnd of [true, false]) {
      for (let i = prior.length - 1; i >= 0; i--) {
        const { fen, end } = prior[i];
        if (end !== wantEnd || fen === own || baseStartPly(fen) !== ply) continue;
        const steps = playPrefix(fen, b.sans.slice(j));
        if (steps.length > best.length) best = steps;
      }
    }
    if (best.length > held) { best.forEach((step, n) => { out[j + n] = step; }); return; }
  }
}

/** Hauptlinien-Stellung, an der der Halbzug `ply` dran ist; `undefined` außerhalb der Linie. */
function anchorFen(startFen: string, ucis: string[], ply: number): string | undefined {
  const bases = mainlineFens(startFen, ucis);
  const anchor = ply - baseStartPly(startFen);
  return anchor >= 0 && anchor < bases.length ? bases[anchor] : undefined;
}

/** So viele Züge von `sans` sind ab dem Halbzug `ply` nacheinander die Züge der Linie (verdeckte zählen nicht). */
function lineRun(startFen: string, ucis: string[], ply: number, sans: string[]): number {
  const from = anchorFen(startFen, ucis, ply);
  const steps = from ? playPrefix(from, sans) : [];
  const other = steps.findIndex((st, k) => st.fen !== anchorFen(startFen, ucis, ply + k + 1));
  return other < 0 ? steps.length : other;
}

function playsLine(startFen: string, ucis: string[], ply: number, san: string): boolean {
  return lineRun(startFen, ucis, ply, [san]) > 0;
}

/** Der Rahmen für den NÄCHSTEN Zweig (siehe {@link BranchContext}). */
function nextContext(
  startFen: string, ucis: string[], b: CommentBranch, out: (VariationStep | null)[], inheritedAlt?: string,
  ownFen?: string,
): BranchContext | undefined {
  let altFen = inheritedAlt;
  if (b.startPly !== undefined) {
    // Der Ort eines nummerierten Zweigs ist die Hauptlinien-Stellung seiner Zugnummer. `ownFen` geht vor:
    // er stand in einer Untervariante ({@link resolveInSubline}) — oder seine Nummer liegt AUSSERHALB der
    // Linie und die Suche hat ihn gefunden (`searched`, siehe {@link BranchContext}). Ging der Zweig gar
    // nicht auf, gibt es keinen Ort.
    altFen = ownFen ?? anchorFen(startFen, ucis, b.startPly);
  }
  if (!altFen) return undefined;
  const last = out[out.length - 1];
  return { altFen, contFen: last?.fen };
}

/** Was ein aufgelöster Zweig dem nächsten hinterlässt: Rahmen ({@link BranchContext}) und die Stellungen
 *  der bisher aufgelösten Kommentar-Züge ({@link resolveInSubline}). */
interface ResolveState {
  ctx?: BranchContext; prior: PriorFen[];
  /** Stellung, aus der der LETZTE Zug des zuletzt aufgelösten Zweigs gespielt wurde — der Ort einer
   *  ausdrücklichen Alternative zu ihm ({@link CommentBranch}, `altOfPrev`). Fehlt, wenn dieser Zug nicht
   *  aufging oder nur erraten ist. */
  lastBase?: string;
  /** Kommentar steht an der Start-FEN ({@link CommentSegmentOptions}). */
  atStart?: boolean;
  /** Einleitung: sie erzählt oft die ganze Partie nach ({@link tellsGame}). Bleibt anders als `atStart` immer gesetzt. */
  intro?: boolean;
  /** Stellung, an der der Kommentar steht ({@link CommentSegmentOptions}, `anchor`); `undefined` = unbekannt. */
  commentFen?: string;
  /** Stellungen aus Drohungen (Nullzug-Stellung + Stellungen nach Drohungs-Zügen): wer dort weiterspielt, zeigt
   *  ebenfalls die Drohung. */
  threatFens: Set<string>;
}

/** Index des ersten nummerierten Zugs eines numerlos beginnenden Zweigs; -1, wenn keiner. */
function firstNumbered(b: CommentBranch): number {
  return b.startPly === undefined ? (b.plies ?? []).findIndex(p => p !== undefined) : -1;
}

/** Antwortet der Zweig auf einen Zug, der im Kommentar schon steht („23.Nf5 gxf5 23...Nxf5 …")? Dann ist er in der
 *  Einleitung keine Drohung aus der Ausgangsstellung. */
function answersPrior(b: CommentBranch, prior: PriorFen[]): boolean {
  return prior.some(({ fen }) => baseStartPly(fen) === b.startPly && playPrefix(fen, b.sans.slice(0, 1)).length > 0);
}

/** Steht der erste nummerierte Zug eines numerlos beginnenden Zweigs in `steps` bei seiner Zugnummer? */
function fitsNumbering(steps: (VariationStep | null)[], b: CommentBranch): boolean {
  const k = firstNumbered(b);
  const step = k > 0 ? steps[k] : undefined;
  return !!step && baseStartPly(step.fen) === b.plies![k]! + 1;
}

/**
 * Löst einen Zweig auf und schreibt Rahmen + Stellungen in `state` fort. DIE ZUGNUMMER BINDET auch hinter numerlosen
 * Zügen: „…, idea Rc7. Black should run with 21...Kg8" — die erwähnte Idee und „21...Kg8" stehen im selben Zweig, als
 * Folge gespielt wäre es 22…Kg8 in der Drohungs-Stellung. Liegt die Nummer in der Linie und landet der Zug woanders
 * (oder nirgends), beginnt bei ihm ein eigener Zweig an seiner Zugnummer.
 */
function resolveInto(startFen: string, ucis: string[], b: CommentBranch, state: ResolveState): (VariationStep | null)[] {
  const early = resolveFromBefore(startFen, ucis, b, state);
  if (early) return early;
  const k = firstNumbered(b);
  if (k <= 0 || state.ctx?.searched || !anchorFen(startFen, ucis, b.plies![k]!)) return resolveOne(startFen, ucis, b, state);
  const joint = copyState(state);
  const whole = resolveOne(startFen, ucis, b, joint);
  if (fitsNumbering(whole, b) && whole[k - 1]) { Object.assign(state, joint); return whole; }
  const head = resolveOne(startFen, ucis, sliceBranch(b, 0, k), state);
  // Hinter Zügen steht er nicht mehr am Anfang der Einleitung: ohne Signalwort keine Drohung.
  const behind = { ...state, atStart: false };
  const tail = resolveOne(startFen, ucis, sliceBranch(b, k, b.sans.length), behind);
  Object.assign(state, behind, { atStart: state.atStart });
  return [...head, ...tail];
}

/** Ab diesem Halbzug gilt die Zugzahl der Start-FEN als echt: bei „… 0 1" oder „… 0 2" zählt das Buch meist die Partie
 *  oder die Lösung ab 1. */
const REAL_COUNT = 4;

/** Trägt die Start-FEN eine echte Zugzahl, gehört eine Nummer außerhalb der Linie nicht in die Aufgabe: „16.Bb1" bei einer
 *  Linie bis Zug 14 per Suche als 13.Bb1 zu zeigen, war fast immer falsch — der Zug bleibt Text. Nur „1.Rh8 … 1...Rxh8"
 *  darf gesucht werden (die Lösung zählt ab 1). */
function onlyAtNumber(startFen: string, startPly = 0): boolean {
  return baseStartPly(startFen) >= REAL_COUNT && startPly >= 2;
}

/** Beginnt der Zweig mit den Zügen unmittelbar VOR der Aufgabenstellung (höchstens ein ganzer Zug)? */
function startsBeforeLine(startFen: string, b: CommentBranch): boolean {
  const base = baseStartPly(startFen);
  const p = b.startPly;
  if (p === undefined || p >= base) return false;
  // „b … 0 1": „1.Bxd5" kann nur der Zug davor sein — die Lösung beginnt mit Schwarz.
  return p === base - 1 && base % 2 === 1 || base >= REAL_COUNT && p >= base - 2;
}

/**
 * Wo ein Zweig, dessen erste Zugnummer VOR der Start-FEN liegt, in die Partie eintritt (Index des Zugs):
 * (a) er zählt bis zur Start-FEN weiter, und sein letzter Zug davor kann dorthin geführt haben (seine Figur steht auf dem
 *     Zielfeld) — „2 Nf3 Nc6 3 Bb5 a6 4 Ba4 … 4...Nf6 5 0-0", die ganze Vorgeschichte darf davor stehen;
 * (b) ein Zug der Partie steht mit seiner Nummer da: hinter Prosa („Position after 37…d5-d4. White is worse. 38.Nf4")
 *     oder von mindestens zwei weiteren Partiezügen gefolgt.
 * -1, wenn nirgends.
 */
function entersGame(startFen: string, ucis: string[], b: CommentBranch): number {
  const base = baseStartPly(startFen);
  const plies = b.plies ?? [];
  let next: number | undefined;
  for (let k = 0; k < b.sans.length; k++) {
    const own = plies[k];
    if (own !== undefined && own >= base && lineRun(startFen, ucis, own, b.sans.slice(k)) >= (b.tight?.[k] ? 3 : 1)) return k;
    if (next === base && (own ?? next) === base && standsAfter(startFen, b.sans[k - 1])) return k;
    if (own !== undefined) next = own + 1;
    else if (next !== undefined) next++;
  }
  return -1;
}

/**
 * „16.g4 … 16...e5 17.Nf5", und die Aufgabe beginnt mit 16...e5: der erste Zug ist schon geschehen, seine Stellung kennt
 * niemand. Als „Nummer außerhalb der Linie" gesucht, landete er in einer späteren Stellung und riss die Fortsetzung mit.
 * Jetzt bleibt er Text; was dahinter steht, gilt an der Start-FEN bzw. an seiner Nummer, wenn es wirklich dorthin gehört
 * ({@link entersGame}). Sonst war der Zug eine Alternative („26...Re8 27.Rd1" bei 26...Qxb4 in der Partie), und auch der
 * Rest bleibt Text. Zweige, die weiter vorn beginnen, gelten nur so, wenn sie die Partie sicher erreichen.
 */
function resolveFromBefore(startFen: string, ucis: string[], b: CommentBranch, state: ResolveState): (VariationStep | null)[] | undefined {
  const base = baseStartPly(startFen);
  const plies = b.plies ?? [];
  const first = plies.findIndex(p => p !== undefined);
  if (first < 0 || plies[first]! >= base) return undefined;
  const near = startsBeforeLine(startFen, b);
  let from = entersGame(startFen, ucis, b);
  if (near) {
    // Erster Zug, dessen Nummer nicht einfach weiterzählt (dazwischen fehlt etwas): ab dort gilt seine eigene Nummer.
    const jump = plies.findIndex((p, i) => p !== undefined && p !== b.startPly! + i);
    if (jump >= 0 && (from < 0 || jump < from)) from = jump;
  }
  if (from < 0 && !near) return undefined;
  const fresh = { ...copyState(state), ctx: undefined, lastBase: undefined };
  const head = b.sans.slice(0, from < 0 ? undefined : from).map(() => null);
  if (from < 0) { Object.assign(state, fresh); return head; }
  const tail = sliceBranch(b, from, b.sans.length);
  tail.startPly = tail.plies![0] ??= base;
  const steps = resolveInto(startFen, ucis, tail, fresh);
  if (!near && !steps[0]) return undefined;
  Object.assign(state, fresh);
  return [...head, ...steps];
}

function copyState(st: ResolveState): ResolveState {
  return { ...st, prior: [...st.prior], threatFens: new Set(st.threatFens) };
}

/** Erster Zug mit Zugnummer in Buchschreibweise, der nicht an seinem Halbzug steht; -1, wenn keiner. */
function misplacedAt(out: (VariationStep | null)[], b: CommentBranch, inLine: (ply: number) => boolean): number {
  const plies = b.plies ?? [];
  return out.findIndex((step, k) => !!step && plies[k] !== undefined && baseStartPly(step.fen) !== plies[k]! + 1
    && (!!b.loose?.[k] || inLine(plies[k]!)));
}

/**
 * „12 Ne5 … 12 Rad1, increasing the pressure. 12 … dxe5": der nummerierte Zug zählt genau weiter, geht hinter dem Zug
 * davor aber nicht — er antwortet auf einen früheren. Index dieses Zugs; -1, wenn keiner.
 */
function stuckAt(out: (VariationStep | null)[], b: CommentBranch): number {
  const plies = b.plies ?? [];
  return out.findIndex((step, k) => k > 0 && !step && !!out[k - 1] && plies[k] !== undefined && plies[k] === continuationPly(plies, k));
}

/** Erzählt der Kommentar die Partie bis `fen` nach (Einleitung, oder der Partiezug davor steht schon im Text)? „6...Kf8
 *  doesn't change much. 7.Ne6+" zum Partiezug 6...Ke8 tut es nicht: dort gehört der Satz zur genannten Alternative. */
function tellsGame(state: ResolveState, fen?: string): boolean {
  return fen !== undefined && (!!state.intro || state.prior.some(p => p.fen === fen));
}

/**
 * „3 Bb5 3 Bc4 is the Italian. 3...Nf6 4 0-0": „3...Nf6" zählt hinter der Alternative genau weiter, eröffnet aber einen
 * neuen Satz und ist der Zug der Partie — dort geht es weiter. Index dieses Zugs; -1, wenn keiner. Nur, wenn in der
 * Partie mindestens so viele Züge aufgehen wie hinter der Alternative.
 */
function backToGame(startFen: string, ucis: string[], out: (VariationStep | null)[], b: CommentBranch, state: ResolveState): number {
  const plies = b.plies ?? [];
  return out.findIndex((step, k) => {
    const ply = plies[k];
    if (k === 0 || !step || !b.opens?.[k] || ply === undefined || ply !== continuationPly(plies, k)) return false;
    const game = anchorFen(startFen, ucis, ply);
    return !!game && out[k - 1]?.fen !== game && tellsGame(state, game) && playsLine(startFen, ucis, ply, b.sans[k])
      && playPrefix(game, b.sans.slice(k)).length >= out.slice(k).filter(x => x).length;
  });
}

/** Der Zug `off` steht nicht bei seiner Zugnummer („13 Qd3" in der Stellung vor dem 8. Zug, „47 g3!. 48 ... Qf1+" als
 *  47…Qf1+): dort beginnt ein eigener Zweig. Ist es schon der erste Zug, bleibt er samt seiner Fortsetzung Text. */
function resolveMisplaced(startFen: string, ucis: string[], b: CommentBranch, off: number, state: ResolveState): (VariationStep | null)[] {
  const n = b.sans.length;
  let from = off;
  let head: (VariationStep | null)[];
  if (off > 0) head = resolveOne(startFen, ucis, sliceBranch(b, 0, off), state);
  else {
    const next = (b.plies ?? []).findIndex((p, k) => k > 0 && p !== undefined);
    from = next < 0 ? n : next;
    head = b.sans.slice(0, from).map(() => null);
    state.ctx = undefined;
    state.lastBase = undefined;
  }
  return from < n ? [...head, ...resolveInto(startFen, ucis, sliceBranch(b, from, n), state)] : head;
}

function resolveOne(startFen: string, ucis: string[], b: CommentBranch, state: ResolveState): (VariationStep | null)[] {
  const r = resolveBranch(startFen, ucis, b, state.ctx, state.prior, b.altOfPrev ? state.lastBase : undefined,
    { atStart: state.atStart, fens: state.threatFens, commentFen: state.commentFen, told: fen => tellsGame(state, fen) });
  const off = misplacedAt(r.out, b, p => anchorFen(startFen, ucis, p) !== undefined);
  if (off >= 0) return resolveMisplaced(startFen, ucis, b, off, state);
  const back = backToGame(startFen, ucis, r.out, b, state);
  if (back > 0) {
    return [...resolveOne(startFen, ucis, sliceBranch(b, 0, back), state),
      ...resolveInto(startFen, ucis, sliceBranch(b, back, b.sans.length), state)];
  }
  const stuck = stuckAt(r.out, b);
  if (stuck > 0) {
    const other = copyState(state);
    const head = resolveOne(startFen, ucis, sliceBranch(b, 0, stuck), other);
    const tail = resolveInto(startFen, ucis, sliceBranch(b, stuck, b.sans.length), Object.assign(other, { atStart: false }));
    if (tail[0] && !tail[0].threat && baseStartPly(tail[0].fen) === b.plies![stuck]! + 1) { Object.assign(state, other, { atStart: state.atStart }); return [...head, ...tail]; }
  }
  // Auf per Suche gefundene Züge (`guessed`, erwähnte Pläne wie „with Rfe1 and Qd5") baut kein späterer
  // Zweig auf; was dahinter an seiner Zugnummer verankert wurde, zählt.
  // Zweig-Ende nur, wenn der Zweig bis zum letzten Zug aufging — sonst weiß niemand, wo er endet.
  r.out.forEach((step, k) => {
    if (step && k >= r.guessed) state.prior.push({ fen: step.fen, end: k === r.out.length - 1 });
    if (step?.threat) state.threatFens.add(step.fen);
  });
  state.ctx = r.ctx;
  const n = r.out.length;
  const last = r.out[n - 1];
  const before = r.out[n - 2];
  state.lastBase = n >= 2 && n - 2 >= r.guessed && last && before ? before.fen : undefined;
  return r.out;
}

/** Teil eines Zweigs als eigener Zweig (ohne Trennstellen). */
function sliceBranch(b: CommentBranch, from: number, to: number): CommentBranch {
  const plies = (b.plies ?? []).slice(from, to);
  return { sans: b.sans.slice(from, to), startPly: plies[0], plies, tight: b.tight?.slice(from, to).map((x, k) => k > 0 && x),
    ...(from === 0 && b.altOfPrev ? { altOfPrev: true } : {}), ...(from === 0 && b.threatSignal ? { threatSignal: true } : {}),
    ...(b.opens ? { opens: b.opens.slice(from, to) } : {}),
    ...(b.black ? { black: b.black.slice(from, to) } : {}), ...(b.loose ? { loose: b.loose.slice(from, to) } : {}) };
}

/**
 * Löst einen Zweig mit MÖGLICHEN Trennstellen auf ({@link branches}, Regel (c)). An jeder steht die Frage:
 * setzt der nummerierte Zug die Züge davor fort, oder beginnt er einen eigenen Zweig an seiner Zugnummer?
 *
 * <ul>
 * <li><b>Nummer springt oder davor stand keine</b> („with Qf3 on the next move. For example, 17...Be5",
 *   „12...Nxd5 - but look at the pawns … on d5 and d6 … 15.Bf4"), und sie liegt in der Linie: die Zugnummer
 *   ist der Anker — eigener Zweig.</li>
 * <li><b>Nummer ist die genaue Fortsetzung</b>, liegt aber außerhalb der Linie (Buch mit eigener Zugzählung,
 *   „11...Kg6 would be hopeless … pawns on h4 and e5 …, e.g. 12.Qd3+ f5"): die Folge findet ihre Stellung
 *   nur als GANZES — Fortsetzung.</li>
 * <li><b>Sonst</b> wird der Abschnitt bis zur nächsten Trennstelle in beiden Lesarten gespielt, und es
 *   gilt die, in der mehr seiner NUMMERIERTEN Züge aufgehen (numerlose sind oft nur erwähnt und gehen
 *   irgendwo zufällig); bei Gleichstand die Fortsetzung. „3.f5, when Black can't take on g5 or e4 …
 *   3...dxe4" bleibt so zusammen, während „5...Be7 … lands on c5 or c7 … The immediate 6.g3 which runs into
 *   6...Be5" zwar weiterzählt, aber in die Partie gehört (nach 5...Be7 ginge 6...Be5 nicht).</li>
 * </ul>
 */
function resolveWithSoftSplits(startFen: string, ucis: string[], b: CommentBranch, state: ResolveState): (VariationStep | null)[] {
  const soft = b.soft ?? [];
  const plies = b.plies ?? [];
  const out: (VariationStep | null)[] = [];
  /** Aufgelöste NUMMERIERTE Züge des Abschnitts, der bei `offset` beginnt. */
  const numbered = (steps: (VariationStep | null)[], offset: number) =>
    steps.filter((x, k) => x && plies[offset + k] !== undefined).length;
  let from = 0;   // Beginn der laufenden Gruppe (alles davor ist entschieden und steht in `out`/`state`)
  soft.forEach(({ at, exact }, i) => {
    const to = i + 1 < soft.length ? soft[i + 1].at : b.sans.length;
    const ply = plies[at];
    const inLine = ply !== undefined && anchorFen(startFen, ucis, ply) !== undefined;
    const headState = copyState(state);
    const head = resolveInto(startFen, ucis, sliceBranch(b, from, at), headState);
    let own: boolean;
    if (!exact && inLine) own = true;
    else if (exact && !inLine) own = false;
    else {
      const joint = resolveInto(startFen, ucis, sliceBranch(b, from, to), copyState(state));
      const alone = resolveInto(startFen, ucis, sliceBranch(b, at, to), copyState(headState));
      own = numbered(alone, at) > numbered(joint.slice(at - from), at);
    }
    if (own) {
      out.push(...head);
      state.ctx = headState.ctx;
      state.prior = headState.prior;
      state.lastBase = headState.lastBase;
      state.threatFens = headState.threatFens;
      from = at;
    }
  });
  out.push(...resolveInto(startFen, ucis, sliceBranch(b, from, b.sans.length), state));
  return out;
}

/** Stellung nach `anchor` Halbzügen der Linie ({@link CommentSegmentOptions}); `undefined` außerhalb der Linie oder
 *  hinter einem verdeckten Lösungszug. */
function commentFenAt(startFen: string, ucis: string[], anchor: number | undefined): string | undefined {
  if (anchor === undefined || anchor < 0) return undefined;
  const fen = mainlineFens(startFen, ucis)[anchor];
  return fen === HIDDEN_FEN ? undefined : fen;
}

/** So viele Halbzüge über das Ende der Linie hinaus kann eine Variante im Kommentar noch zählen. */
const BEYOND_LINE = 24;

/**
 * Zerlegt einen Kommentar in Segmente (Text + klickbare Züge). Jeder Zweig wird eigenständig gegen die
 * Puzzle-Hauptlinie (`startFen`/`ucis`) aufgelöst; ein Zug ist NUR klickbar, wenn er Teil des legalen
 * Präfix SEINES Zweigs ist (sonst reiner Text). Spoilerschutz: {@link CommentSegmentOptions}, `played`.
 */
export function buildCommentSegments(
  text: string, startFen: string, ucis: string[], opts: CommentSegmentOptions = {},
): CommentSegment[] {
  const plain = buildSegments(text, startFen, ucis, opts);
  const ahead = bookCountAhead(text, startFen, ucis, opts) || bookCountShift(text, startFen, ucis);
  if (!ahead) return plain;
  const counted = buildSegments(text, addFullMoves(startFen, ahead), ucis, opts);
  const clicks = (segs: CommentSegment[], threat = false) => segs.filter(s => s.move && (!threat || s.threat)).length;
  // Eine Drohung ist aus der verschobenen Zählung nicht zu belegen.
  if (clicks(counted) < clicks(plain) || clicks(counted, true) > clicks(plain, true)) return plain;
  return counted.map(s => (s.fen ? { ...s, fen: addFullMoves(s.fen, -ahead) } : s));
}

/** So viele ganze Züge muss das Buch mindestens weiter zählen als die Aufgaben-FEN ({@link bookCountAhead}). */
const MIN_AHEAD = 4;

/**
 * EIGENE ZUGZÄHLUNG DES BUCHS als Versatz: die Aufgaben-FEN beginnt bei Zug 1, der Kommentar zählt die Partiezüge
 * („46.Rc7"). Ist der Ort des Kommentars bekannt, nennt seine erste Zugnummer den Zug an dieser Stellung oder (andere
 * Seite) den davor. Liefert die Zahl der ganzen Züge, um die das Buch weiter ist; 0 = zählt wie die FEN oder unbekannt.
 */
function bookCountAhead(text: string, startFen: string, ucis: string[], opts: CommentSegmentOptions): number {
  const at = opts.anchor ?? (opts.atStart ? 0 : undefined);
  const base = baseStartPly(startFen);
  if (at === undefined || base > 1) return 0;
  const first = scanTokens(text, { from: 0, to: 300 }).toks.find(t => t.ply !== undefined)?.ply;
  if (first === undefined || first <= base + ucis.length) return 0;
  const ahead = first - base - at;
  const plies = ahead % 2 === 0 ? ahead : at > 0 ? ahead + 1 : 0;
  return plies >= 2 * MIN_AHEAD ? plies / 2 : 0;
}

/** So viele Partiezüge hintereinander belegen eine andere Zählung ({@link bookCountShift}). */
const SHIFT_RUN = 4;

/**
 * „31 Rga1 Ra8 32 Ra5 Rc6 …", und die Aufgaben-FEN nennt für 31 Rga1 den Zug 32: Buch und FEN zählen versetzt. Belegt ist
 * das nur, wenn ab einer Zugnummer mindestens {@link SHIFT_RUN} Züge genau die ersten der Linie sind und nirgends im
 * Kommentar Partiezüge bei ihrer eigenen Nummer stehen. Versatz in ganzen Zügen, sonst 0.
 */
function bookCountShift(text: string, startFen: string, ucis: string[]): number {
  const base = baseStartPly(startFen);
  if (base < REAL_COUNT || ucis.length < SHIFT_RUN) return 0;
  const toks = scanTokens(text, { from: 0, to: 600 }).toks;
  let shift = 0;
  for (let i = 0; i < toks.length; i++) {
    const ply = toks[i].ply;
    if (ply === undefined) continue;
    const run = toks.slice(i, i + SHIFT_RUN).filter((t, k) => t.ply === undefined || t.ply === ply + k).map(t => t.san);
    if (lineRun(startFen, ucis, ply, run) > 1) return 0;
    if (!shift && ply !== base && (ply - base) % 2 === 0 && lineRun(startFen, ucis, base, run) === SHIFT_RUN) shift = (ply - base) / 2;
  }
  return shift;
}

function addFullMoves(fen: string, n: number): string {
  const f = fen.split(' ');
  f[5] = String((parseInt(f[5] ?? '1', 10) || 1) + n);
  return f.join(' ');
}

/** Leerzeichen vor Komma, Punkt oder Klammer zu direkt hinter einem Zug („1...h5 , but“, so in Kursen von Chessable); Auslassungspunkte bleiben. */
const SPACE_BEFORE_MARK = /^\s+(?=[,)]|\.(?!\.))/;

function buildSegments(text: string, startFen: string, ucis: string[], opts: CommentSegmentOptions): CommentSegment[] {
  // Pro Token in Original-Reihenfolge den aufgelösten Schritt (oder null) bestimmen.
  const perToken: (VariationStep | null)[] = [];
  const played = opts.played;
  lastLine = undefined;   // die Liste des Aufrufers könnte sich seit dem letzten Kommentar geändert haben
  if (played !== undefined) ucis = ucis.map((u, i) => (i < played ? u : HIDDEN_UCI));
  const state: ResolveState = { prior: [], atStart: !!opts.atStart, intro: !!opts.atStart, threatFens: new Set(), commentFen: commentFenAt(startFen, ucis, opts.anchor) };
  const base = baseStartPly(startFen);
  const range = { from: base - 2, to: base + ucis.length + BEYOND_LINE };
  for (const b of branches(text, range)) perToken.push(...resolveWithSoftSplits(startFen, ucis, b, state));

  const segments: CommentSegment[] = [];
  const pushText = (s: string) => segments.push({ text: segments.at(-1)?.move ? s.replace(SPACE_BEFORE_MARK, '') : s });
  let last = 0;
  // Dieselbe Tokenfolge wie in branches() — sonst verrutscht die Zuordnung Token ↔ Schritt.
  scanTokens(text, range).toks.forEach((t, tokenIdx) => {
    if (t.start > last) pushText(text.slice(last, t.start));
    const raw = text.slice(t.start, t.end);
    const step = tokenIdx < perToken.length ? perToken[tokenIdx] : null;
    if (step) segments.push({ move: raw.trim(), fen: step.fen, from: step.from, to: step.to, ...(step.threat ? { threat: true } : {}) });
    else segments.push({ text: raw });   // nicht spielbar → als Text belassen
    last = t.end;
  });
  if (last < text.length) pushText(text.slice(last));
  return segments;
}
