/**
 * Trainingsfarbe je Kapitel für farbGEMISCHTE Repertoires.
 *
 * Ein Chessable-Repertoire kann Linien enthalten, die man als Weiß spielt (z. B. „Sizilianisch",
 * „Caro Kann") UND Linien, die man als Schwarz spielt (z. B. „French w black"). Der frühere
 * globale Weiß/Schwarz-Umschalter im Trainer konnte das nicht abbilden — mit „Weiß" wurden die
 * Schwarz-Kapitel aus der falschen Seite abgefragt und umgekehrt.
 *
 * Quelle 1 — der Header `[ChessableColor "white|black"]` (piratechess ab v1.0.46, auch im Repertoire-
 * Modus): je Kapitel gilt die MEHRHEIT der Header-Werte (Codereview F3-016; der Server wertet denselben
 * Header beim Import aus). Quelle 2 — nur für Kapitel OHNE verwertbaren Header (ältere PGNs ohne
 * Orientierungs-Metadaten, Header-Gleichstand) — leiten wir die Trainingsfarbe heuristisch ab:
 * die Seite, die in der MEHRHEIT der Kapitel-Linien den LETZTEN Halbzug zieht — Chessable beendet
 * eine gelernte Linie meist mit dem Zug der trainierten Seite. Gleichstand / kein Signal →
 * Wurzel-Fallback (zieht Weiß an der Wurzel zuerst, trainieren wir mangels Besserem Schwarz —
 * klassisches „Antwort-Repertoire"). Darüber steht die Farbe, die der Besitzer für das ganze Repertoire festlegt, und
 * über beidem die eigene Wahl je Kapitel (Spiegel von `RepertoireChapterColors`). Der User kann pro Kapitel dauerhaft überschreiben
 * (localStorage, pro Gerät — analog zum bisherigen Farb-Toggle).
 */

import { localStore, readJson, writeJson } from '../../core/local-json-store';
import { sideToMove } from '../chess/fen-side';

export type TrainColor = 'w' | 'b';

/** Wahl je Kapitel: eine Farbe oder zurück auf „Automatisch“. */
export type ChapterColorChoice = TrainColor | 'auto';

/** Seite am Zug in dieser (Start-)FEN. */
export function rootSideOf(fen: string): TrainColor {
  return sideToMove(fen);
}

/** Seite, die den LETZTEN Halbzug einer Linie zieht — null bei 0 Zügen. */
export function sideOfLastMove(startFen: string, movesLength: number): TrainColor | null {
  if (movesLength <= 0) return null;
  const start = rootSideOf(startFen);
  // Halbzug 0 = start-Seite, danach alternierend; letzter Halbzug hat Index movesLength-1.
  return (movesLength - 1) % 2 === 0 ? start : (start === 'w' ? 'b' : 'w');
}

/** Ein Sample je Linie für die Kapitel-Aggregation. */
export interface ChapterColorSample {
  chapter: string;
  /** Seite des letzten Halbzugs (null = leere Linie, zählt nicht). */
  side: TrainColor | null;
  /** Seite an der Wurzel (für den Gleichstands-Fallback). */
  rootSide: TrainColor;
  /** Farbe aus dem Header `[ChessableColor]` (null/fehlend = kein Header bzw. unbekannter Wert). */
  header?: TrainColor | null;
}

/** `[ChessableColor]`-Wert → Trainingsfarbe; unbekannt/leer → null. */
export function parseChessableColor(value: string | undefined): TrainColor | null {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'white' || v === 'w') return 'w';
  if (v === 'black' || v === 'b') return 'b';
  return null;
}

/** Automatisch erkannte Trainingsfarbe je Kapitel: Mehrheit der `[ChessableColor]`-Header, ohne
 *  (eindeutigen) Header Mehrheit „Seite des letzten Zugs". */
export function autoChapterColors(samples: ChapterColorSample[]): Map<string, TrainColor> {
  const agg = new Map<string, { w: number; b: number; hw: number; hb: number; root: TrainColor }>();
  for (const s of samples) {
    let a = agg.get(s.chapter);
    if (!a) { a = { w: 0, b: 0, hw: 0, hb: 0, root: s.rootSide }; agg.set(s.chapter, a); }
    if (s.side === 'w') a.w++;
    else if (s.side === 'b') a.b++;
    if (s.header === 'w') a.hw++;
    else if (s.header === 'b') a.hb++;
  }
  const out = new Map<string, TrainColor>();
  for (const [chapter, a] of agg) {
    const byHeader: TrainColor | null = a.hw > a.hb ? 'w' : a.hb > a.hw ? 'b' : null;
    const majority: TrainColor = byHeader
      ?? (a.w > a.b ? 'w' : a.b > a.w ? 'b' : (a.root === 'w' ? 'b' : 'w'));
    out.set(chapter, majority);
  }
  return out;
}

const OVR_KEY = (id: number) => `rookhub_rep_train_chaptercolor_${id}`;

/**
 * Wohin eine neue Festlegung außerdem geht (1.020.2): ins Konto (`PUT …/training/chapter-colors`). Der
 * `RepertoireTrainingService` meldet sich an — dieses Modul bleibt ohne Angular und ohne HTTP. `byUser` = der Nutzer hat die
 * Farbe gerade selbst gewählt: scheitert das Speichern, muss er es erfahren.
 */
let colorSink: ((repId: number, colors: Record<string, ChapterColorChoice>, byUser: boolean) => void) | null = null;
/** Wartet für dieses Repertoire noch eine Festlegung aufs Nachsenden? Dann ist das Konto älter als das Gerät. */
let colorsUnsent: ((repId: number) => boolean) | null = null;
export function setChapterColorSink(sink: typeof colorSink, unsent: typeof colorsUnsent = null): void {
  colorSink = sink;
  colorsUnsent = unsent;
}

const REP_KEY = (id: number) => `rookhub_rep_color_${id}`;

/** Farbe des Repertoires, zuletzt vom Server gehört; `null` = automatisch. Liegt am Gerät, damit sie auch offline gilt. */
export function readRepertoireColor(repId: number): TrainColor | null {
  const v = readJson<unknown>(localStore(), REP_KEY(repId));
  return v === 'w' || v === 'b' ? v : null;
}

/** Farbe des Repertoires aus einer Antwort des Servers übernehmen (`undefined` = nicht dabei) → ob sie sich geändert hat. */
export function storeRepertoireColor(repId: number, color: string | null | undefined): boolean {
  if (color === undefined) return false;
  const next = color === 'w' || color === 'b' ? color : null;
  if (next === readRepertoireColor(repId)) return false;
  writeJson(localStore(), REP_KEY(repId), next);
  return true;
}

/**
 * Festlegungen aus dem Konto einarbeiten (1.020.2): je Kapitel gewinnt das Konto (auch sein `auto`); was nur das Gerät kennt
 * (vor 1.020.2 gesetzt), geht hoch. Solange eine Festlegung noch aufs Nachsenden wartet, gilt der Stand am Gerät.
 * → ob sich am Gerät etwas geändert hat.
 */
export function mergeChapterColorsFromServer(repId: number, server: Record<string, string> | null | undefined): boolean {
  if (colorsUnsent?.(repId)) return false;
  const local = readChapterChoices(repId);
  const next: Record<string, ChapterColorChoice> = { ...local };
  let changed = false;
  for (const [k, v] of Object.entries(server ?? {})) {
    if (!isChoice(v) || next[k] === v) continue;
    changed ||= v !== 'auto' || k in next;   // „auto“ ohne alte Wahl am Gerät ändert nichts
    next[k] = v;
  }
  const upload: Record<string, TrainColor> = {};
  for (const [k, v] of Object.entries(local)) if (v !== 'auto' && (!server || !(k in server))) upload[k] = v;
  if (changed) writeJson(localStore(), OVR_KEY(repId), next);
  if (Object.keys(upload).length) colorSink?.(repId, upload, false);
  return changed;
}

function isChoice(v: unknown): v is ChapterColorChoice { return v === 'w' || v === 'b' || v === 'auto'; }

/** Wahl je Kapitel am Gerät, auch `auto`. */
export function readChapterChoices(repId: number): Record<string, ChapterColorChoice> {
  const obj = readJson<Record<string, unknown>>(localStore(), OVR_KEY(repId));
  const out: Record<string, ChapterColorChoice> = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) if (isChoice(v)) out[k] = v;
  return out;
}

/** Manuelle Farb-Overrides je Kapitel aus dem localStorage (Zwischenspeicher; seit 1.020.2 auch im Konto). */
export function readChapterColorOverrides(repId: number): Record<string, TrainColor> {
  const out: Record<string, TrainColor> = {};
  for (const [k, v] of Object.entries(readChapterChoices(repId))) if (v !== 'auto') out[k] = v;
  return out;
}

/** Override für ein Kapitel setzen (überschreibt Repertoire und Auto-Erkennung dauerhaft); `auto` nimmt ihn zurück und bleibt
 *  als Eintrag stehen, damit kein anderes Gerät die alte Wahl wieder hochlädt. `byUser`: siehe `colorSink`. */
export function setChapterColorOverride(repId: number, chapter: string, color: ChapterColorChoice, byUser = false): void {
  const cur = readChapterChoices(repId);
  cur[chapter] = color;
  writeJson(localStore(), OVR_KEY(repId), cur);   // Storage voll/blockiert → gilt nur für diese Sitzung
  colorSink?.(repId, { [chapter]: color }, byUser);
}

/** Effektive Farb-Map je Kapitel = Auto-Erkennung, darüber die Farbe des Repertoires, darüber die manuellen Overrides. */
export function resolveChapterColors(repId: number, auto: Map<string, TrainColor>): Map<string, TrainColor> {
  const fixed = readRepertoireColor(repId);
  const out = fixed ? new Map([...auto.keys()].map(k => [k, fixed] as const)) : new Map(auto);
  const ovr = readChapterColorOverrides(repId);
  for (const k of Object.keys(ovr)) out.set(k, ovr[k]);
  return out;
}

/** Eine Linie, soweit die Farberkennung sie braucht (passt auf `ParsedGame`). */
export interface ChapterColorLine {
  headers: Record<string, string>;
  fens: string[];
  moves: unknown[];
}

/**
 * Effektive Trainingsfarbe je Kapitel für eine Linienliste: Header/Auto-Erkennung + eigene Festlegungen.
 * EINE Rechnung für Trainer und Lochfinder — sonst sähe der Lochfinder ein Kapitel als Weiß, das
 * der Trainer als Schwarz abfragt.
 */
export function chapterColorsOf(repId: number, lines: ChapterColorLine[]): Map<string, TrainColor> {
  const auto = autoChapterColors(lines.map(l => {
    const start = l.fens[0] || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    return {
      chapter: (l.headers['Black'] || '').trim(),
      side: sideOfLastMove(start, l.moves.length),
      rootSide: rootSideOf(start),
      header: parseChessableColor(l.headers['ChessableColor']),
    };
  }));
  return resolveChapterColors(repId, auto);
}
