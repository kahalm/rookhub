import { HttpParams } from '@angular/common/http';
import { TreeFilter } from '@lh/core/league.models';
import { cardFormatLocale, cardSan } from './card-lang';
import { MoveNotation } from '../chess/san-notation';
import { formatPct } from '@rh/shared/format/pct';
import { whiteToMove } from '../chess/fen-side';
import type { OpponentPositions } from './opponent-positions';

/**
 * Trainingslinien gegen einen Gegner (2026-10-07): Antwort von `GET /api/prep/player/{id}/training-lines` bzw.
 * `GET /api/league/player/{fide}/training-lines` (ein Dienst am Server, `TrainingLinesService`). Die Linien sind die des
 * eigenen Repertoires („Für Extension und Vorbereitung verwenden"), wahrscheinlichste zuerst.
 */
export interface TrainingLine {
  /** Linien-Schlüssel wie im Trainer (`?line=`). */
  key: string;
  /** Endstellung (erste drei FEN-Felder). */
  end: string;
  /** Eigene Startstellung, `null` = Grundstellung. */
  start: string | null;
  chapter: string;
  /** Aus welchem markierten Repertoire die Linie stammt (bei „Alle markierten" verschieden). */
  repertoireId: number;
  repertoireName: string;
  /** Züge in englischer SAN. */
  moves: string[];
  /** 0…1 — Produkt der Anteile der Gegnerzüge in seinen Partien. */
  probability: number;
  /** Partien, die die Stellung nach dem letzten Gegnerzug der Linie erreicht haben. */
  reached: number;
  lastYear: number | null;
  /** Er trifft von vorne weg keinen Gegnerzug der Linie. */
  neverReached: boolean;
  /** Gegnerzüge der Linie, die er von vorne weg getroffen hat (Auffüllregel, 2026-10-07). */
  matched: number;
  /** Gegnerzüge, die danach fehlen — 0 = voll getroffen; gereiht wird in Stufen nach dieser Zahl. */
  missing: number;
  /** Wahrscheinlichkeit des getroffenen Anfangs. */
  prefixProbability: number;
  /** Partien, die die tiefste getroffene Stellung erreicht haben. */
  prefixReached: number;
  /** Woher die Wahrscheinlichkeit kommt (2026-10-07): seine Partien, gemischt, nur Lichess-Explorer, oder keine Quelle
   *  (dann Auffüllregel). */
  source: 'own' | 'mixed' | 'lichess' | 'deviates' | 'none';
  /** Widerspricht seinen Partien (`deviates`): Halbzug, an dem er stattdessen `deviationSan` spielt (`deviationGames` Partien). */
  deviationPly?: number | null;
  deviationSan?: string | null;
  deviationGames?: number;
  ownMoves: number;
  lichessMoves: number;
  /** Halbzug (Index in `moves`) des ersten geschätzten Gegnerzugs. */
  lichessFrom: number | null;
  /** Eine nötige Explorer-Stellung kam nicht rechtzeitig an. */
  pending: boolean;
  /** Zugumstellung (2026-11-26): die Linie beginnt an der gemeinsamen Stellung mit seinen Partien (`start`/`moves` ab dort,
   *  `key` bleibt der der Ursprungslinie) — Halbzug der Ursprungslinie, ab dem sie wieder dabei ist; `null` = wie im Repertoire. */
  transposedFrom?: number | null;
  /** Züge von seiner Ausstiegsstellung zurück in die Linie (mein Zug, ggf. seiner); 0 = er erreicht sie selbst. */
  bridgeMoves?: number;
  /** Chessable-Stand (0.885.0, Mitschnitte der Extension): zuletzt trainiert (`yyyy-MM-dd`), Linienstufe, Link zur Variante
   *  (nur Linien mit `[ChessableOid]`). */
  chessableLastTrained?: string | null;
  chessableLevel?: number | null;
  chessableUrl?: string | null;
}

/** Antwort von `POST …/training-repertoire` („Show me lines to train"). */
export interface TrainingRepertoireResult { id: number; name: string; lines: number; replaced: boolean }

/** So viele Linien kommen in ein Trainings-Repertoire, wenn die Anfrage keine Zahl nennt (Vorgabe am Server). Die Karte schickt
 *  seit dem Wunsch 2026-11-25 die gewählte Linienzahl mit (`take`). */
export const TRAINING_REPERTOIRE_MAX = 50;

/** Name des Trainings-Repertoires wie am Server: „Prep: Huber, Franz 2026". */
export function trainingRepertoireName(opponent: string, year = new Date().getFullYear()): string {
  return `Prep: ${opponent.trim() || '?'} ${year}`;
}

/** Rumpf von `POST …/training-repertoire`: dieselbe Auswahl wie die Abfrage. */
export function trainingRepertoireBody(q: TrainingLinesQuery, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const f = trainingFilterParams(q.filter);
  return {
    repertoire: q.repertoire, color: q.color,
    chapterColors: q.chapterColors && Object.keys(q.chapterColors).length ? q.chapterColors : null,
    source: f['source'] ?? null, speeds: f['speeds'] ?? null, years: f['years'] ? Number(f['years']) : null,
    unsure: f['unsure'] === 'true' ? true : null, take: q.take ?? null, ...extra,
  };
}

/** Bis zu welchem Zug ein nicht voll getroffene Linie dabei ist: Zugnummer des letzten getroffenen Gegnerzugs („5…a6"), `null` = keiner.
 *  Figurenbuchstaben nach `lang` (Vorgabe deutsch, e1-rk-prep-card-german). */
export function matchedUntil(l: Pick<TrainingLine, 'moves' | 'start' | 'matched'>, color: 'w' | 'b', lang = 'de'): string | null {
  if (l.matched <= 0) return null;
  const parts = (l.start ?? '').split(' ');
  let black = !whiteToMove(l.start);
  let no = Number(parts[5]) > 0 ? Number(parts[5]) : 1;
  let seen = 0;
  for (const m of l.moves) {
    const opponent = black ? color === 'w' : color === 'b';
    if (opponent && ++seen === l.matched) return black ? `${no}…${cardSan(m, lang)}` : `${no}.${cardSan(m, lang)}`;
    if (black) no++;
    black = !black;
  }
  return null;
}

export interface TrainingLines {
  /** Die markierten Repertoires des Nutzers, nach Name, je mit den Farben ihrer Kapitel. */
  repertoires: { id: number; name: string; colors: ('w' | 'b')[] }[];
  /** Gewähltes Repertoire, `null` = alle markierten. */
  repertoire: number | null;
  color: 'w' | 'b' | null;
  colors: ('w' | 'b')[];
  /** Gezählte Partien (der Gegner mit der anderen Farbe). */
  games: number;
  /** Seine passenden Partien (wie `games`). */
  ownGames?: number;
  /** Wertungsband der Schätzung, z. B. „2000–2300"; `null` = keine Schätzung. */
  lichessBand?: string | null;
  /** Der Explorer hat nicht alle nötigen Stellungen geliefert (Budget, Drossel). */
  explorerIncomplete?: boolean;
  /** So viele Explorer-Stellungen sind noch offen (Frist oder Deckel) — „Weiter rechnen" holt weitere. */
  explorerPending?: number;
  /** Der Server rechnet die offenen Stellungen gerade im Hintergrund fertig — die Seite fragt nach. */
  explorerRunning?: boolean;
  total: number;
  /** So viele Chessable-Alternativen ohne Training wurden ausgelassen (0.885.0). */
  skippedAlternatives?: number;
  /** So viele Linien fehlen, weil sie schon seinem ersten Zug widersprechen (2026-11-26). */
  excludedFirstMove?: number;
  lines: TrainingLine[];
  /** So viele Linien mehr gibt es (ohne `take` höchstens 50 in der Antwort). */
  more: number;
  /** Nur mit `positions=true` (Trainer, 0.892.0): seine Partien je Repertoire-Stellung. */
  positions?: OpponentPositions;
}

/** Eine Abweichung des Gegners vom eigenen Repertoire (0.892.0, `GET …/deviations`). */
export interface Deviation {
  /** Halbzüge (englische SAN) ab der Grundstellung bis vor den Abweichungszug. */
  path: string[];
  /** Stellung vor dem Abweichungszug. */
  fen: string;
  /** Sein Zug, den das Repertoire nicht kennt. */
  san: string;
  /** Partien mit diesem Zug hier. */
  games: number;
  /** Partien, die die Stellung erreicht haben. */
  reached: number;
  lastYear: number | null;
  /** Die Repertoire-Züge an der Stellung („statt …"). */
  repertoire: string[];
}

export interface Deviations {
  repertoires: { id: number; name: string; colors: ('w' | 'b')[] }[];
  repertoire: number | null;
  color: 'w' | 'b' | null;
  colors: ('w' | 'b')[];
  games: number;
  /** Elo des Gegners für die Maia-Stufe (jüngste Elo bzw. Meldeliste, sonst 1800). */
  elo: number;
  total: number;
  deviations: Deviation[];
  more: number;
  /** Seine Partien je Stellung: Pfade + Fortsetzungsbaum (`m` nur seine Züge). */
  positions: OpponentPositions;
}

/** Eigene Farb-Festlegungen: flach `{ Kapitel: 'w' }` (ein gewähltes Repertoire, so schickt sie der Trainer) oder je Repertoire
 *  `{ '7': { Kapitel: 'b' } }` (alle markierten). */
export type ChapterColorOverrides = Record<string, string | Record<string, string>>;

export interface TrainingLinesQuery {
  /** `null` = alle markierten Repertoires. */
  repertoire: number | null;
  color: 'w' | 'b' | null;
  /** Eigene Farb-Festlegungen je Kapitel — sonst rechnet der Server die Auto-Erkennung. */
  chapterColors?: ChapterColorOverrides | null;
  take?: number;
  /** Der Filter der Karte (Brett/online, Tempo, Jahre, unsichere Konten); `null` = Vorgabe des Servers (Brett + online). */
  filter?: TreeFilter | null;
}

/** So viele Linien holt „Alle in dieser Reihenfolge trainieren" im Trainer (die Obergrenze des Servers). */
export const TRAINING_LINES_ALL = 5000;

/** Wählbare Linienzahl der Karte (Wunsch 2026-11-25); die letzte ist „Alle“ (= die Obergrenze des Servers). */
export const TRAINING_LINES_STEPS: readonly number[] = [10, 25, 50, 100, 250, TRAINING_LINES_ALL];

/** Vorgabe der Linienzahl (wie `DefaultTake` am Server). */
export const TRAINING_LINES_DEFAULT = 50;

/** Gemerkte Linienzahl — je Gerät, für alle Gegner (eine Gerätevorliebe: am E-Ink-Leser lieber wenige). */
export const TRAINING_LINES_TAKE_KEY = 'lh-training-lines-take';

/** Gemerkter Wert → eine der Stufen; alles andere (fehlt, kaputt, alte Zahl) → Vorgabe. */
export function trainingLinesTake(raw: unknown): number {
  const n = Number(raw);
  return TRAINING_LINES_STEPS.includes(n) ? n : TRAINING_LINES_DEFAULT;
}

/** „Mehr zeigen“: die nächste Stufe über `take`; `null` = es gibt keine größere. */
export function nextTrainingLinesStep(take: number): number | null {
  return TRAINING_LINES_STEPS.find(n => n > take) ?? null;
}

/** Gemerkte Auswahl (Repertoire, Farbe) — je Gerät, für alle Gegner. */
export const TRAINING_LINES_KEY = 'lh-training-lines';

/** Der Filter als Adress-Parameter — anders als beim Baum steht `source` IMMER dabei: ohne Angabe nimmt der Server Brett + online. */
export function trainingFilterParams(filter: TreeFilter | null | undefined): Record<string, string> {
  if (!filter) return {};
  const p: Record<string, string> = { source: filter.source };
  if (filter.source !== 'board') {
    if (filter.speeds.length) p['speeds'] = filter.speeds.join(',');
    if (filter.withUnsure) p['unsure'] = 'true';
  }
  if (filter.years) p['years'] = String(filter.years);
  return p;
}

export function trainingLinesParams(q: TrainingLinesQuery, params = new HttpParams()): HttpParams {
  if (q.repertoire !== null) params = params.set('repertoire', q.repertoire);
  if (q.color) params = params.set('color', q.color);
  if (q.chapterColors && Object.keys(q.chapterColors).length) params = params.set('chapterColors', JSON.stringify(q.chapterColors));
  if (q.take) params = params.set('take', q.take);
  for (const [k, v] of Object.entries(trainingFilterParams(q.filter))) params = params.set(k, v);
  return params;
}

/** Der Gegner im Trainer (`?opponent=`): `prep:<Id>` oder `league:<FIDE>` → Adresse der Trainingslinien; sonst `null`. */
export function trainingLinesUrl(opponent: string | null | undefined): string | null {
  const m = /^(prep|league):([\w-]{1,32})$/.exec(opponent ?? '');
  if (!m) return null;
  return m[1] === 'prep' ? `/api/prep/player/${m[2]}/training-lines` : `/api/league/player/${encodeURIComponent(m[2])}/training-lines`;
}

/** Der Gegner im Abweichungs-Trainer (`?deviations=`): `prep:<Id>` oder `league:<FIDE>` → Adresse der Abweichungen; sonst `null`. */
export function deviationsUrl(opponent: string | null | undefined): string | null {
  return trainingLinesUrl(opponent)?.replace(/\/training-lines$/, '/deviations') ?? null;
}

/** „3…a6 statt 3…Sf6" — Abweichungszug mit Zugnummer, dazu die Repertoire-Züge. */
export function deviationText(d: Pick<Deviation, 'path' | 'san' | 'repertoire'>, lang = 'de'): { move: string; instead: string } {
  const at = d.path.length;
  const move = plyLabel([...d.path, d.san], null, at, lang);
  const instead = d.repertoire.map(r => plyLabel([...d.path, r], null, at, lang)).join(', ');
  return { move, instead };
}

/** Was der Trainer an die Trainingslinien weiterreicht (Filter der Karte und — Spielervorbereitung — `all`/`twin`). */
export const TRAINER_PASS_THROUGH = ['source', 'speeds', 'years', 'unsure', 'all', 'twin'] as const;

/** Wahrscheinlichkeit in der Schreibweise von `lang` (Vorgabe deutsch: „42 %", „3,5 %", „<0,1 %"; englisch „42%", „3.5%",
 *  „<0.1%"). Leerzeichen vor % nur, wo die Sprache es setzt (de/hr, geschützt). */
export function percent(p: number, lang = 'de'): string {
  const fmt = (v: number, digits: number) => formatPct(v, cardFormatLocale(lang), digits, digits);
  if (p <= 0) return fmt(0, 0);
  const v = p * 100;
  if (v < 0.1) return '<' + fmt(0.1, 1);
  return v >= 10 ? fmt(Math.round(v), 0) : fmt(v, 1);
}

/** Züge mit Zugnummern in der Notation von `lang` (Vorgabe deutsch: „1.e4 c5 2.Sf3"), ab einer eigenen Startstellung mit deren Zugnummer. */
export function lineText(moves: string[], start: string | null, lang = 'de', notation?: MoveNotation): string {
  const parts = (start ?? '').split(' ');
  let black = !whiteToMove(start);
  let no = Number(parts[5]) > 0 ? Number(parts[5]) : 1;
  const out: string[] = [];
  moves.forEach((m, i) => {
    if (!black) out.push(`${no}.${cardSan(m, lang, notation)}`);
    else { out.push(i === 0 ? `${no}…${cardSan(m, lang, notation)}` : cardSan(m, lang, notation)); no++; }
    black = !black;
  });
  return out.join(' ');
}

/** Ein Halbzug als Zugangabe („1…c6", „2.d4"), in der Notation von `lang` (Vorgabe deutsch) — für „ab 1…c6 geschätzt". */
export function plyLabel(moves: string[], start: string | null, index: number, lang = 'de', notation?: MoveNotation): string {
  const parts = (start ?? '').split(' ');
  let black = !whiteToMove(start);
  let no = Number(parts[5]) > 0 ? Number(parts[5]) : 1;
  for (let i = 0; i < moves.length; i++) {
    if (i === index) return black ? `${no}…${cardSan(moves[i], lang, notation)}` : `${no}.${cardSan(moves[i], lang, notation)}`;
    if (black) no++;
    black = !black;
  }
  return '';
}

/** „2…c5": sein Zug an der Stelle, an der die Linie ihm widerspricht. */
export function deviationLabel(l: { moves: string[]; start: string | null; deviationPly?: number | null; deviationSan?: string | null }, lang = 'de'): string {
  if (l.deviationPly == null || !l.deviationSan) return '';
  const moves = [...l.moves];
  moves[l.deviationPly] = l.deviationSan;
  return plyLabel(moves, l.start, l.deviationPly, lang);
}

/** Hinweis am Chessable-Link einer Linie: „zuletzt trainiert …, Stufe …" bzw. „noch nicht trainiert" (Datum `yyyy-MM-dd`). */
export function chessableInfo(l: Pick<TrainingLine, 'chessableLastTrained' | 'chessableLevel'>, date: (iso: string) => string):
    { kind: 'trained' | 'level' | 'never'; date?: string; level?: number } {
  if (l.chessableLastTrained) return { kind: 'trained', date: date(l.chessableLastTrained), level: l.chessableLevel ?? undefined };
  if (l.chessableLevel != null) return { kind: 'level', level: l.chessableLevel };
  return { kind: 'never' };
}
