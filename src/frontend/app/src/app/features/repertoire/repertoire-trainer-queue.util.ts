import { Observable, Subscription, catchError, concatMap, first, from, map, of } from 'rxjs';
import { ParsedGame, START_FEN } from '../../shared/pgn-viewer/pgn-parser';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { getRepertoireOffline } from './repertoire-offline.util';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { linesInChapter, userMoveCount } from './repertoire-trainer.util';
import { DEFAULT_LINE_ORDER, LineOrder } from './repertoire-line-order';
import { shuffle } from './repertoire-sr.util';
import { findPositionInGames, normalizeFen } from './position-filter.util';

/**
 * Warteschlangen-Bausteine des Repertoire-Trainers (Zerlegung Z21): welche Linien übbar sind und in welcher
 * Reihenfolge sie kommen — nach der gewählten Reihenfolge ({@link orderLines}), gegen den gespeicherten Gegner eines
 * „Prep: …"-Repertoires ({@link storedOpponentLines}) bzw. in der ausdrücklichen Gegner-Sitzung ({@link opponentLines}).
 * Rein, ohne Angular.
 */

/** Was {@link orderLines} zum Reihen braucht — alles von außen, damit die Regel ohne Trainer prüfbar bleibt. */
export interface LineOrderRule<T> {
  order: LineOrder;
  /** Abfragen oder Lernen — bestimmt nur den GLEICHSTAND: Abfragen zufällig, Lernen in Repertoire-Reihenfolge. */
  mode: 'quiz' | 'learn';
  /** Wiederkehr in Stunden bei richtiger Lösung (`hoursUntilReturnIfSolved`): kleiner = weniger trainiert. */
  returnHours: (line: T) => number;
  /** Häufigkeit 0…1, −1 = unbekannt; `null` = es gibt keine Häufigkeiten (offline, Abruf gescheitert, kein Token). */
  frequency: ((line: T) => number) | null;
  /**
   * Sitzung gegen den GESPEICHERTEN Gegner eines „Prep: …"-Repertoires (0.999.3); fehlt = keine solche Sitzung.
   * `rank` = Platz der Linie in seiner Reihenfolge (0 = am wahrscheinlichsten; eine Linie, die er nicht kennt,
   * bekommt {@link UNRANKED}); `null`, solange die Reihung fehlt (lädt noch, Abruf gescheitert).
   */
  opponent?: { rank: ((line: T) => number) | null };
  /** Gleichstand auch beim Abfragen in Repertoire-Reihenfolge statt gemischt. */
  tiesInOrder?: boolean;
  /** Mischen — Vorgabe {@link shuffle}; Tests nageln es fest. */
  shuffle?: (lines: readonly T[]) => T[];
}

/** Platz einer Linie, die der Gegner nicht kennt: hinter allen gereihten, untereinander in Repertoire-Reihenfolge. */
export const UNRANKED = Number.MAX_SAFE_INTEGER;

/** Stabil nach einem Zahlenschlüssel, kleinster zuerst (eigener Index als letzter Schlüssel, unabhängig von der Engine). */
function stableBy<T>(lines: readonly T[], key: (line: T) => number): T[] {
  return lines.map((line, at) => ({ line, at, key: key(line) }))
    .sort((a, b) => a.key - b.key || a.at - b.at)
    .map(x => x.line);
}

/**
 * Die Linien einer Sitzung in der gewählten Reihenfolge (0.996.0); `lines` kommt in Repertoire-(PGN-)Reihenfolge und
 * bleibt unverändert.
 *
 * - `leastTrained` (Vorgabe): kürzeste Wiederkehr bei richtiger Lösung zuerst — Stufe 0 vor 1 vor 2 …
 * - `mostTrained`: die Umkehrung.
 * - `random`: gemischt — in beiden Modi.
 * - `repertoire`: wie im Repertoire.
 * - `frequency`: häufigste zuerst, Linien ohne Wert zuletzt; OHNE Häufigkeiten gilt die Vorgabe.
 * - `opponent` (0.999.3): in der Reihenfolge des gespeicherten Gegners, was er nicht kennt dahinter; OHNE
 *   Gegner-Sitzung gilt die Vorgabe.
 *
 * Gleichstand (gleiche Wiederkehr bzw. Häufigkeit): beim Abfragen zufällig (mit `tiesInOrder` nicht), beim Lernen Repertoire-Reihenfolge.
 * In der Sitzung gegen den gespeicherten Gegner ({@link LineOrderRule.opponent}) entscheidet bei `leastTrained` und
 * `mostTrained` stattdessen SEINE Reihenfolge — untrainierte zuerst, darin die wahrscheinlichsten zuerst —, in beiden
 * Modi; fehlt die Reihung noch, die Repertoire-Reihenfolge. `random`, `repertoire` und `frequency` bleiben wie sonst.
 * Die Sortierung ist stabil.
 */
export function orderLines<T>(lines: readonly T[], rule: LineOrderRule<T>): T[] {
  const opponent = rule.opponent;
  let order: LineOrder = rule.order;
  if (order === 'frequency' && !rule.frequency) order = DEFAULT_LINE_ORDER;
  if (order === 'opponent' && !opponent) order = DEFAULT_LINE_ORDER;
  if (order === 'repertoire') return [...lines];
  const mix = rule.shuffle ?? shuffle;
  if (order === 'random') return mix(lines);
  const rank = opponent?.rank;
  const byOpponent = () => rank ? stableBy(lines, rank) : [...lines];
  if (order === 'opponent') return byOpponent();
  const mixTies = rule.mode === 'quiz' && !rule.tiesInOrder;
  const frequency = rule.frequency;
  if (order === 'frequency' && frequency) return stableBy(mixTies ? mix(lines) : lines, l => -frequency(l));
  // Wenig/viel trainiert — kleinster Schlüssel zuerst: Wiederkehr aufsteigend bzw. (negiert) absteigend.
  const base = opponent ? byOpponent() : mixTies ? mix(lines) : lines;
  return stableBy(base, order === 'mostTrained' ? l => -rule.returnHours(l) : rule.returnHours);
}

/** Die Linien einer Sitzung mit ihrem Kapitel-Filter und der Trainingsfarbe je Linie. */
export interface TrainerLineSet {
  lines: ParsedGame[];
  chapter: string | null;
  colorOf: (line: ParsedGame) => TrainColor;
}

/** Reihenfolge nach einem Gegner: Farbe (`?color=`), Platz je Linien-Schlüssel (null = noch keine), Einstiegslinie. */
export interface OpponentOrder {
  color: TrainColor | null;
  rank: Map<string, number> | null;
  start: string | null;
  /** Pausierte Linien bleiben draußen — außer der ausdrücklich gewählten Einstiegslinie (`start`). */
  isPaused?: (lineKey: string) => boolean;
}

/** Stabiler Linien-Schlüssel (identisch zur Linienliste) aus der SAN-Zugfolge. */
export function lineKeyOf(line: ParsedGame): string {
  return lineKeyFromSans(line.moves.map(m => m.san));
}

/** Hat die Linie mindestens einen Zug ihrer Trainingsfarbe? Sonst gibt es an ihr nichts zu üben. */
export function hasUserMove(set: TrainerLineSet, line: ParsedGame): boolean {
  return userMoveCount(line, set.colorOf(line)) > 0;
}

/** Übbare Linien des Kapitels; mit `onlyKey` nur die eine Linie (`?line=`). */
export function playableLines(set: TrainerLineSet, onlyKey: string | null = null): ParsedGame[] {
  let filtered = linesInChapter(set.lines, set.chapter);
  if (onlyKey) filtered = filtered.filter(l => lineKeyOf(l) === onlyKey);
  return filtered.filter(l => hasUserMove(set, l));
}

/** Summe der Nutzerzüge einer Warteschlange (Fortschrittsbalken). */
export function countUserMoves(set: TrainerLineSet, queue: ParsedGame[]): number {
  return queue.reduce((sum, l) => sum + userMoveCount(l, set.colorOf(l)), 0);
}

/** In der Reihenfolge des Gegners; Linien, die er nicht kennt (Schlüssel nicht in der Reihung), dahinter wie gehabt. */
export function byRank(lines: ParsedGame[], rank: Map<string, number>): ParsedGame[] {
  const at = (l: ParsedGame) => rank.get(lineKeyOf(l)) ?? Number.MAX_SAFE_INTEGER;
  return [...lines].sort((a, b) => at(a) - at(b));
}

/** Die Linien der Gegner-Sitzung: alle der Farbe (Kapitel-Filter gilt), in seiner Reihenfolge — OHNE Fälligkeit und
 *  ohne Modus-Wechsel, aber ohne pausierte Linien; mit Einstieg nur die Einstiegslinie und die nach ihr. */
export function opponentLines(set: TrainerLineSet, opp: OpponentOrder): ParsedGame[] {
  let lines = playableLines(set);
  if (opp.color) lines = lines.filter(l => set.colorOf(l) === opp.color);
  const start = opp.start;
  const isPaused = opp.isPaused;
  if (isPaused) lines = lines.filter(l => { const k = lineKeyOf(l); return k === start || !isPaused(k); });
  if (!opp.rank) return start ? lines.filter(l => lineKeyOf(l) === start) : lines;
  const ordered = byRank(lines, opp.rank);
  if (!start) return ordered;
  const at = ordered.findIndex(l => lineKeyOf(l) === start);
  return at < 0 ? ordered : ordered.slice(at);
}

/** Die Reihung kam, während die Linie `qIndex` läuft: bis dahin bleibt alles, danach die weiteren Linien. */
export function extendQueue(queue: ParsedGame[], qIndex: number, lines: ParsedGame[]): ParsedGame[] {
  const current = queue[qIndex];
  const at = current ? lines.findIndex(l => l === current) : -1;
  return [...queue.slice(0, qIndex + 1), ...(at < 0 ? lines.filter(l => l !== current) : lines.slice(at + 1))];
}

/** Sitzung gegen den GESPEICHERTEN Gegner eines „Prep: …"-Repertoires (0.999.3): welche Linien, in welcher Reihenfolge. */
export interface StoredOpponentSession {
  /** Meine Farbe gegen ihn (nur diese Kapitel); null = alle. */
  color: TrainColor | null;
  /** Ausdrücklich gewählte Einstiegslinie (`?line=`): kommt IMMER und zuerst — auch pausiert oder nicht fällig. */
  start: string | null;
  isPaused: (lineKey: string) => boolean;
  /** Abfragen: nur Linien, die das erfüllen (fällig oder untrainiert). `null` = alle — Lernen und die ausdrückliche
   *  Wiederholung („Alle Linien üben", „Von vorn"). */
  keep: ((line: ParsedGame) => boolean) | null;
  /** Die gewählte Reihenfolge ({@link orderLines} mit dem Rang des Gegners); bekommt die Linien in Repertoire-Reihenfolge. */
  order: (lines: ParsedGame[]) => ParsedGame[];
}

/**
 * Die Linien der Sitzung gegen den gespeicherten Gegner: die Kapitel der Farbe (Kapitel-Filter gilt), ohne pausierte,
 * beim Abfragen nur fällige oder untrainierte (`keep`), in der gewählten Reihenfolge. Anders als die ausdrückliche
 * Gegner-Sitzung ({@link opponentLines}, `?opponent=` von der Spielerkarte) schneidet eine Einstiegslinie nichts ab:
 * sie steht vorn, danach kommen ALLE übrigen Linien der Regel.
 */
export function storedOpponentLines(set: TrainerLineSet, session: StoredOpponentSession): ParsedGame[] {
  let lines = playableLines(set);
  if (session.color) lines = lines.filter(l => set.colorOf(l) === session.color);
  const first = session.start ? lines.find(l => lineKeyOf(l) === session.start) ?? null : null;
  const keep = session.keep;
  const rest = lines.filter(l => l !== first && !session.isPaused(lineKeyOf(l)) && (!keep || keep(l)));
  return first ? [first, ...session.order(rest)] : session.order(rest);
}

/**
 * Die Warteschlange einer laufenden Sitzung fortschreiben (Reihung kam nach, Häufigkeiten kamen nach): alles bis
 * einschließlich der laufenden Linie `qIndex` bleibt, danach die Linien aus `lines` in ihrer Reihenfolge — ohne die
 * schon gespielten zu wiederholen und ohne etwas wegzulassen, das in der neuen Reihenfolge VOR der laufenden stünde
 * (das unterscheidet sie von {@link extendQueue}, die „ab der Einstiegslinie" schneidet).
 */
export function continueQueue(queue: ParsedGame[], qIndex: number, lines: ParsedGame[]): ParsedGame[] {
  const played = queue.slice(0, qIndex + 1);
  const seen = new Set(played);
  return [...played, ...lines.filter(l => !seen.has(l))];
}

/** Was {@link linesThroughPosition} zum Auswählen und Reihen braucht. */
export interface PositionLineOptions {
  /** Meine Farbe (nur diese Linien); null = alle. */
  color: TrainColor | null;
  isPaused: (lineKey: string) => boolean;
  isDue: (line: ParsedGame) => boolean;
  /** Nur fällige behalten. */
  dueOnly?: boolean;
  /** Die gewählte Reihenfolge ({@link orderLines}); bekommt die Linien in Repertoire-Reihenfolge. */
  order: (lines: ParsedGame[]) => ParsedGame[];
}

/**
 * Die Linien durch eine Stellung („Linien wiederholen"): übbare Linien des Kapitels, deren HAUPTLINIE die Stellung
 * enthält (Zugumstellungen zählen, {@link findPositionInGames}) — auch nicht fällige und nie gelernte, pausierte nie.
 * Fällige zuerst, darin und dahinter die gewählte Reihenfolge. In der Grundstellung alle Linien der Farbe, auch die
 * ab einer eigenen FEN. Eine unlesbare FEN trifft nichts.
 */
export function linesThroughPosition(set: TrainerLineSet, fen: string, opts: PositionLineOptions): ParsedGame[] {
  const { due, rest } = splitThroughPosition(set, fen, opts);
  return opts.dueOnly ? due : [...due, ...rest];
}

/** {@link linesThroughPosition}, in einem Durchgang in fällige und übrige Linien geteilt (je in der gewählten Reihenfolge). */
function splitThroughPosition(set: TrainerLineSet, fen: string, opts: PositionLineOptions): { due: ParsedGame[]; rest: ParsedGame[] } {
  let lines = playableLines(set).filter(l => !opts.isPaused(lineKeyOf(l)));
  if (opts.color) lines = lines.filter(l => set.colorOf(l) === opts.color);
  if (normalizeFen(fen) !== normalizeFen(START_FEN)) {
    const { gameIndices } = findPositionInGames(lines, fen);
    lines = lines.filter((_, i) => gameIndices.has(i));
  }
  const due: ParsedGame[] = [], rest: ParsedGame[] = [];
  for (const line of opts.order(lines)) (opts.isDue(line) ? due : rest).push(line);
  return { due, rest };
}

/** Höchstens so viele Ids liest der Trainer aus `?next=`. */
export const MAX_NEXT_REPERTOIRES = 50;

/** `?next=<Id,Id…>` ist fremde Eingabe: nur positive Ganzzahlen, höchstens {@link MAX_NEXT_REPERTOIRES}. */
export function parseNextIds(raw: string | null): number[] {
  return (raw ?? '').split(',').filter(p => /^[1-9][0-9]{0,8}$/.test(p)).slice(0, MAX_NEXT_REPERTOIRES).map(Number);
}

/** Das nächste Repertoire der Kette samt den Ids dahinter. */
export interface NextRepertoire { id: number; name: string; rest: number[] }

/** Was der Sprung zu einem anderen Trainer vom Router braucht. */
export interface TrainerRouter {
  navigateByUrl(url: string, extras: { skipLocationChange: boolean }): Promise<boolean>;
  navigate(commands: unknown[], extras: { queryParams: Record<string, string | null>; replaceUrl: boolean }): Promise<boolean>;
}

/**
 * Den Trainer neu aufbauen (anderes Repertoire oder ohne Stellungsfilter). Der Router verwendet die Komponente bei
 * gleicher Route weiter, sie liest ihre Adresse aber nur beim Start: deshalb der Umweg über die Liste, ohne Eintrag im
 * Verlauf. `replaceUrl`: „Zurück" führt zum Gesamtbaum, nicht durch die Kette.
 */
export async function reopenTrainer(router: TrainerRouter, id: number, queryParams: Record<string, string | null>): Promise<void> {
  await router.navigateByUrl('/repertoires', { skipLocationChange: true });
  await router.navigate(['/repertoires', id, 'train'], { queryParams, replaceUrl: true });
}

/**
 * Zustand von „Linien wiederholen" (`?position=&color=&next=&moves=&only=`): Linien durch die Stellung, „nur fällige" und das
 * nächste Repertoire. `moves` und `only` reicht der Trainer nur durch, damit der Baum wieder an derselben Stelle und mit derselben Auswahl aufgeht.
 */
export class TrainerPositionFilter {
  dueOnly = false;
  /** Fällige unter den Linien durch die Stellung; 0 = kein Umschalter. */
  dueCount = 0;
  /** `undefined` = wird noch gesucht, `null` = keines (mehr). */
  next: NextRepertoire | null | undefined = null;
  private lookup: Subscription | null = null;

  private constructor(readonly fen: string, readonly color: TrainColor | null,
    private readonly nextIds: number[], private readonly moves: string | null, private readonly only: string | null) {}

  /** `null` = ohne `?position=` — der Trainer bleibt, wie er ist. */
  static from(params: { get(name: string): string | null }): TrainerPositionFilter | null {
    const fen = params.get('position');
    if (!fen) return null;
    const color = params.get('color');
    return new TrainerPositionFilter(fen, color === 'w' || color === 'b' ? color : null,
      parseNextIds(params.get('next')), params.get('moves'), params.get('only'));
  }

  /** Die Warteschlange ({@link linesThroughPosition}); ohne fällige Linien fällt „nur fällige" weg. */
  queue(set: TrainerLineSet, opts: Pick<PositionLineOptions, 'isPaused' | 'isDue' | 'order'>): ParsedGame[] {
    const { due, rest } = splitThroughPosition(set, this.fen, { ...opts, color: this.color });
    this.dueCount = due.length;
    if (!due.length) this.dueOnly = false;
    return this.dueOnly ? due : [...due, ...rest];
  }

  /** Das erste Repertoire aus `next`, das es noch gibt und das zugänglich ist; offline zählt die Kopie. */
  resolveNext(meta: (id: number) => Observable<{ name: string | null }>, done: () => void): void {
    if (!this.nextIds.length) return;
    this.next = undefined;
    this.lookup = from(this.nextIds.map((id, i) => ({ id, rest: this.nextIds.slice(i + 1) }))).pipe(
      concatMap(({ id, rest }) => meta(id).pipe(
        map((m): NextRepertoire | null => ({ id, rest, name: m.name ?? '' })),
        catchError(err => {
          const copy = loadErrorKind(err) === 'missing' ? null : getRepertoireOffline(id);
          return of(copy ? { id, rest, name: copy.meta.name } : null);
        }),
      )),
      first((n): n is NextRepertoire => !!n, null),
    ).subscribe(n => { this.next = n; done(); });
  }

  /** Der Trainer des nächsten Repertoires mit derselben Stellung und den übrigen Ids. */
  openNext(router: TrainerRouter): void {
    const next = this.next;
    if (next) void reopenTrainer(router, next.id,
      { position: this.fen, color: this.color, next: next.rest.join(',') || null, moves: this.moves, ...(this.only && { only: this.only }) });
  }

  /** Query des Links zurück zum Gesamtbaum. */
  get treeQuery(): Record<string, string> {
    return { ...(this.moves && { moves: this.moves }), ...(this.color && { color: this.color }), ...(this.only && { only: this.only }) };
  }

  dispose(): void { this.lookup?.unsubscribe(); }
}
