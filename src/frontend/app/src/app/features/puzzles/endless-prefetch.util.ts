import { PuzzleDto } from './puzzle.service';

export interface RatingWindow { minRating: number; maxRating: number; }

export const FASTTRACK_SESSION_COUNT = 10;
export const ENDLESS_RATING_WINDOW = 40;

/** Kette (Gauntlet): Indizes der beiden Schwellen + Blockgröße. */
export const CHAIN_T1_INDEX = 10;         // T1 (Ø erster Fehler) nach ~10 Puzzles erreicht
export const CHAIN_T2_INDEX = 25;         // T2 (Ø Max der letzten 5 Runs) nach ~25 Puzzles erreicht
export const CHAIN_FLAT_STEP = 15;        // ab T2: leichtes Plus je Puzzle (oberhalb des eigenen Maximums)
export const ENDLESS_CHAIN_BLOCK = 30;    // Puzzles je generiertem Block

/**
 * Erster Lauf (keine Historie): bewusst steile Kurve, damit der allererste Puzzle-Rush
 * relativ schnell sicher tödlich wird — bevor genug Daten für die adaptive Kurve da sind.
 * Anker: 2000 nach 15 Puzzles, 3000 nach 30 Puzzles (linear, danach weiter mit CHAIN_FLAT_STEP).
 */
export const FIRST_RUN_ANCHOR1_INDEX = 15;
export const FIRST_RUN_ANCHOR1_RATING = 2000;
export const FIRST_RUN_ANCHOR2_INDEX = 30;
export const FIRST_RUN_ANCHOR2_RATING = 3000;

/**
 * „Endlos auf Zeit“ (1.049.0): Lauf gegen die Uhr mit LINEARER Kette (keine adaptive Anpassung) — Mechanik nach dem
 * Vorbild der bekannten Puzzle-Sprints: jedes Puzzle der Kette liegt um einen festen Schritt über dem vorigen, egal ob
 * das vorige gelöst wurde (die Folge steht beim Start fest). Der Schritt ist aus Erfahrungswerten des Vorbilds
 * abgeleitet (Puzzle 30 ≈ 1700, Puzzle 45 ≈ 2500 bei einem Start um 500–600, also ~40–55 Punkte je Puzzle); Quellen in
 * docs/api/endless-puzzle-sync.md.
 */
export const TIMED_RATING_STEP = 40;
/** Erster Block eines Laufs auf Zeit: größer als der klassische, damit ein schneller Lauf nicht auf das Nachladen wartet
 *  (das Nachladen läuft zusätzlich im Hintergrund, {@link TIMED_REFILL_AHEAD}). */
export const TIMED_FIRST_BLOCK = 60;
/** Bleiben in der Kette nur noch so viele Puzzles übrig, holt ein Lauf auf Zeit den nächsten Block im Hintergrund. */
export const TIMED_REFILL_AHEAD = 15;
/** Zeitwahl: Vorschläge (Sekunden) und Grenzen der freien Eingabe (1–30 min, wie der Server prüft). */
export const TIMED_PRESETS_SECONDS: readonly number[] = [180, 300];
export const TIMED_MIN_SECONDS = 60;
export const TIMED_MAX_SECONDS = 1800;
export const TIMED_DEFAULT_SECONDS = 180;
/** Vorgabe der Start-Elo auf Zeit: niedrig wie beim Vorbild (die ersten Puzzles sind „Aufwärmen“). */
export const TIMED_DEFAULT_START_ELO = 600;

/** Rating des n-ten Puzzles (0-basiert) eines Laufs auf Zeit: Start + n × {@link TIMED_RATING_STEP}. */
export function timedRatingAt(n: number, startElo: number): number {
  return Math.round(startElo + Math.max(0, n) * TIMED_RATING_STEP);
}

/** Zeitlimit auf die erlaubten Grenzen klemmen; ungültig → Vorgabe. */
export function clampTimeLimit(seconds: number | null | undefined): number {
  const s = Math.round(Number(seconds));
  if (!Number.isFinite(s) || s <= 0) return TIMED_DEFAULT_SECONDS;
  return Math.min(TIMED_MAX_SECONDS, Math.max(TIMED_MIN_SECONDS, s));
}

/** Zeitgutschrift je GELÖSTEM Puzzle eines Laufs auf Zeit (1.065.0): Auswahl im Start-Bildschirm (0 = aus). */
export const TIMED_INCREMENT_PRESETS_SECONDS: readonly number[] = [0, 2, 5, 10];
/** Vorgabe der Zeitgutschrift — gilt auch, wenn die gespeicherte Konfiguration das Feld noch nicht kennt. */
export const TIMED_DEFAULT_INCREMENT_SECONDS = 5;
/** Größte Zeitgutschrift je gelöstem Puzzle (Server: `RecordEndlessSessionDto.MaxTimeIncrementSeconds`). */
export const TIMED_MAX_INCREMENT_SECONDS = 60;

/** Zeitgutschrift auf 0–{@link TIMED_MAX_INCREMENT_SECONDS} ganze Sekunden klemmen; fehlend/ungültig → `fallback`
 *  (Konfiguration: Vorgabe 5; Spielstand/Lauf älterer Builds: 0 = ohne Gutschrift, damit er unverändert bleibt). */
export function clampTimeIncrement(seconds: number | null | undefined, fallback = TIMED_DEFAULT_INCREMENT_SECONDS): number {
  if (seconds == null || (seconds as unknown) === '') return fallback;
  const s = Math.round(Number(seconds));
  if (!Number.isFinite(s)) return fallback;
  return Math.min(TIMED_MAX_INCREMENT_SECONDS, Math.max(0, s));
}

/** Gesamte Zeit eines Laufs auf Zeit nach `solved` gelösten Puzzles: Zeitlimit + Gutschrift je gelöstem Puzzle.
 *  Falsche Puzzles bringen keine Zeit (Nutzerwunsch). */
export function timedAllowance(limitSeconds: number, incrementSeconds: number, solved: number): number {
  return limitSeconds + Math.max(0, incrementSeconds) * Math.max(0, solved);
}

/** Übersetzungsschlüssel + Parameter der Zeitangabe „3 min“, „3 min + 5 s“ bzw. „3 min, Bronstein 5 s“ (Bestwerte,
 *  Verlauf, Ergebnis). */
export function timedLabel(limitSeconds: number, incrementSeconds: number | null | undefined,
                           mode?: TimeIncrementMode | string | null):
  { key: string; params: { n: number; inc: number } } {
  const inc = incrementSeconds ?? 0;
  return {
    key: inc > 0 ? (normalizeIncrementMode(mode, inc) === 'delay' ? 'endless.timed.minutesDelay' : 'endless.timed.minutesInc')
                 : 'endless.timed.minutes',
    params: { n: Math.round(limitSeconds / 60), inc },
  };
}

/** Art der Zeitgutschrift (1.092.0): `bonus` = feste Gutschrift je gelöstem Puzzle (Standard), `delay` = Bronstein-Delay:
 *  je gelöstem Puzzle kommt die dafür verbrauchte Zeit zurück, höchstens die Gutschrift — die Uhr steigt nie über den
 *  Stand vor dem Puzzle. Spiegel des Servers: `Models/TimeIncrementMode.cs`. */
export type TimeIncrementMode = 'bonus' | 'delay';

/** Unbekannt/fehlend → `bonus`; ohne Gutschrift (0 s) ebenfalls `bonus` (nichts zu unterscheiden, eine Bestwert-Gruppe). */
export function normalizeIncrementMode(mode: string | null | undefined, incrementSeconds = 1): TimeIncrementMode {
  return incrementSeconds > 0 && mode === 'delay' ? 'delay' : 'bonus';
}

/** Gutschrift für EIN gelöstes Puzzle: fest `increment` bzw. (Bronstein) die verbrauchte Zeit, höchstens `increment`. */
export function incrementCredit(incrementSeconds: number, mode: TimeIncrementMode, usedSeconds: number): number {
  const inc = Math.max(0, incrementSeconds);
  return mode === 'delay' ? Math.min(inc, Math.max(0, Math.floor(usedSeconds))) : inc;
}

/** Strukturelle Minimalformen (entkoppelt von EndlessConfig/EndlessSession). */
interface FasttrackConfig { startElo: number; fasttrackThreshold1?: number; fasttrackThreshold2?: number; }
interface FasttrackSession { mistakeAtRatings: number[]; maxRating?: number; }

export interface FasttrackSteps { phase1Step: number; phase2Step: number; }

/**
 * Schwellen der Ketten-Kurve aus der Historie:
 * - T1 (`first`)  = Ø des ERSTEN Fehler-Ratings der letzten Runs (wie bisher), min. startElo+400.
 * - T2 (`second`) = Ø des MAXIMAL-Ratings der letzten 5 Runs (das eigene Niveau), min. T1+200.
 * Ohne (genügend) Historie: startElo+400 / +800.
 */
export function autoFasttrackThresholds(
  config: FasttrackConfig,
  history: FasttrackSession[]
): { first: number; second: number } {
  const defaultFirst = config.startElo + 400;
  const defaultSecond = config.startElo + 800;
  const withMistakes = (history ?? []).filter(s => s.mistakeAtRatings.length > 0).slice(-FASTTRACK_SESSION_COUNT);
  const avgFirst = withMistakes.length
    ? Math.round(withMistakes.reduce((sum, s) => sum + s.mistakeAtRatings[0], 0) / withMistakes.length)
    : defaultFirst;
  const first = Math.max(defaultFirst, avgFirst);
  // T2: Ø des Maximal-Ratings der letzten 5 Runs.
  const last5Max = (history ?? []).filter(s => (s.maxRating ?? 0) > 0).slice(-5);
  const avgMax = last5Max.length
    ? Math.round(last5Max.reduce((sum, s) => sum + (s.maxRating ?? 0), 0) / last5Max.length)
    : defaultSecond;
  return { first, second: Math.max(first + 200, avgMax) };
}

/** Konkave Easing-Funktion [0,1]→[0,1] (schnell hoch, dann abflachend) — „annähernd logarithmisch". */
function logEase(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return Math.log(1 + x * (Math.E - 1));
}

/**
 * Steile Kurve für den ERSTEN Lauf (linear durch die festen Anker, danach flach weiter):
 * startElo → {@link FIRST_RUN_ANCHOR1_RATING} (bei {@link FIRST_RUN_ANCHOR1_INDEX})
 *          → {@link FIRST_RUN_ANCHOR2_RATING} (bei {@link FIRST_RUN_ANCHOR2_INDEX}), dann + CHAIN_FLAT_STEP/Puzzle.
 */
export function firstRunRatingAt(n: number, startElo: number): number {
  if (n <= 0) return startElo;
  if (n < FIRST_RUN_ANCHOR1_INDEX)
    return Math.round(startElo + (FIRST_RUN_ANCHOR1_RATING - startElo) * (n / FIRST_RUN_ANCHOR1_INDEX));
  if (n < FIRST_RUN_ANCHOR2_INDEX)
    return Math.round(FIRST_RUN_ANCHOR1_RATING + (FIRST_RUN_ANCHOR2_RATING - FIRST_RUN_ANCHOR1_RATING)
      * ((n - FIRST_RUN_ANCHOR1_INDEX) / (FIRST_RUN_ANCHOR2_INDEX - FIRST_RUN_ANCHOR1_INDEX)));
  return Math.round(FIRST_RUN_ANCHOR2_RATING + (n - FIRST_RUN_ANCHOR2_INDEX) * CHAIN_FLAT_STEP);
}

/**
 * Rating des n-ten Ketten-Puzzles (0-basiert) entlang der ~logarithmischen Kurve:
 * startElo → T1 (bei {@link CHAIN_T1_INDEX}) → T2 (bei {@link CHAIN_T2_INDEX}), danach leicht über T2.
 * `firstRun` schaltet auf die bewusst steile Erst-Lauf-Kurve ({@link firstRunRatingAt}) um.
 */
export function chainRatingAt(n: number, startElo: number, t1: number, t2: number, firstRun = false): number {
  if (firstRun) return firstRunRatingAt(n, startElo);
  if (n <= 0) return startElo;
  if (n < CHAIN_T1_INDEX)
    return Math.round(startElo + (t1 - startElo) * logEase(n / CHAIN_T1_INDEX));
  if (n < CHAIN_T2_INDEX)
    return Math.round(t1 + (t2 - t1) * logEase((n - CHAIN_T1_INDEX) / (CHAIN_T2_INDEX - CHAIN_T1_INDEX)));
  return Math.round(t2 + (n - CHAIN_T2_INDEX) * CHAIN_FLAT_STEP);
}

/**
 * Phase (1–3) und Rating-Schritt zum nächsten Puzzle an Kettenposition `index` — für die Phasenanzeige im Lauf.
 * Erster Lauf: Grenzen der steilen Erst-Lauf-Kurve (Anker 15/30), Schritt = durchschnittlicher Zuwachs je Puzzle der
 * Phase. Sonst aus derselben Kurve, die die Kette erzeugt ({@link chainRatingAt}) — früher fest „/5" bzw. „20" aus
 * einem älteren linearen Modell, während die Kette bis Puzzle 10/25 log-förmig und danach um 15 stieg.
 */
export function chainPhaseAt(index: number, startElo: number, t1: number, t2: number, firstRun: boolean): { phase: number; step: number } {
  if (firstRun) {
    if (index < FIRST_RUN_ANCHOR1_INDEX)
      return { phase: 1, step: Math.round((FIRST_RUN_ANCHOR1_RATING - startElo) / FIRST_RUN_ANCHOR1_INDEX) };
    if (index < FIRST_RUN_ANCHOR2_INDEX)
      return { phase: 2, step: Math.round((FIRST_RUN_ANCHOR2_RATING - FIRST_RUN_ANCHOR1_RATING) / (FIRST_RUN_ANCHOR2_INDEX - FIRST_RUN_ANCHOR1_INDEX)) };
    return { phase: 3, step: CHAIN_FLAT_STEP };
  }
  const step = chainRatingAt(index + 1, startElo, t1, t2) - chainRatingAt(index, startElo, t1, t2);
  const phase = index < CHAIN_T1_INDEX ? 1 : index < CHAIN_T2_INDEX ? 2 : 3;
  return { phase, step };
}

/**
 * Baut die Rating-Fenster eines Ketten-Blocks (Gauntlet) für die absoluten Puzzle-Indizes
 * [startIndex, startIndex+count). Jedes Fenster ist um die Kurven-Stelle zentriert (±Window/2),
 * auf [0, ratingMax] geklemmt. Wird an getRandomBatch übergeben. `timed` = lineare Kette eines Laufs auf Zeit
 * ({@link timedRatingAt}; T1/T2/`firstRun` gelten dann nicht).
 */
export function buildChainWindows(
  startElo: number,
  t1: number,
  t2: number,
  ratingMax: number,
  count = ENDLESS_CHAIN_BLOCK,
  startIndex = 0,
  firstRun = false,
  timed = false,
): RatingWindow[] {
  const half = Math.round(ENDLESS_RATING_WINDOW / 2);
  const windows: RatingWindow[] = [];
  for (let i = 0; i < count; i++) {
    const n = startIndex + i;
    const r = Math.min(timed ? timedRatingAt(n, startElo) : chainRatingAt(n, startElo, t1, t2, firstRun), ratingMax);
    windows.push({ minRating: Math.max(0, r - half), maxRating: r + half });
  }
  return windows;
}

/**
 * Themen-Filter für die Ketten-Generierung (rein, kein Komponenten-State). „Schwächste Themen" (ODER)
 * hat Vorrang vor dem manuellen Themenfeld (ebenfalls ODER-verknüpft): ein Puzzle muss MINDESTENS EINS
 * der Themen tragen → `themesAny`. (Mehrere Themen UND hätten kaum Treffer — „fork pin" soll fork ODER
 * pin liefern.) Kein Filter → `themesAny` bleibt `undefined`.
 */
export function buildBatchThemes(
  worstTags: boolean, worstThemes: string[], themes: string,
): { themes?: string; themesAny?: string } {
  const src = worstTags && worstThemes.length ? worstThemes.join(' ') : (themes ?? '').trim();
  return { themesAny: src || undefined };
}

/** Schrittweite je Phase aus den (ggf. manuell überschriebenen) Schwellen. */
export function fasttrackSteps(startElo: number, avgFirst: number, avgSecond: number): FasttrackSteps {
  return {
    phase1Step: Math.max(10, Math.round((avgFirst - startElo) / 5)),
    phase2Step: Math.max(10, Math.round((avgSecond - avgFirst) / 5)),
  };
}

/**
 * Nimmt (und entfernt) ein Puzzle aus dem Offline-Pool, dessen Rating ins Fenster [min,max] passt.
 * `null`, wenn kein passendes vorhanden ist.
 */
export function takeFromPool(pool: PuzzleDto[], min: number, max: number): PuzzleDto | null {
  const idx = pool.findIndex(p => p.rating >= min && p.rating <= max);
  return idx < 0 ? null : pool.splice(idx, 1)[0];
}

/**
 * Fallback, wenn kein Puzzle ins Fenster passt: das im Rating dem Zentrum NÄCHSTGELEGENE nehmen
 * (statt blind das erste/niedrigste) — vermeidet z.B. ein viel zu leichtes Puzzle bei hohem Rating.
 */
export function takeNearestFromPool(pool: PuzzleDto[], center: number): PuzzleDto | null {
  if (pool.length === 0) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < pool.length; i++) {
    const d = Math.abs(pool[i].rating - center);
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return pool.splice(bestIdx, 1)[0];
}
