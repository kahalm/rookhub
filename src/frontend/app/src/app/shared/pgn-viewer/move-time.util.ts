/**
 * Verbrauchte Zeit je Zug aus den Restzeiten `[%clk]` (1.078.0, Wunsch 2026-12-01: „statt der Restzeit die Zeit, die ich
 * für den Zug gebraucht habe"). Rein, ohne Angular — genutzt von der Zugliste der Partieseite und dem Zugbaum der Analyse.
 *
 * Bedenkzeit: aus dem PGN-Kopf `TimeControl` (`180+2`, `5400+30`, `40/5400+30:1800+30` …). Fehlt er oder ist er unlesbar
 * („?", „-"), gilt klassisch {@link CLASSICAL}: 90 Minuten + 30 Sekunden je Zug ab Zug 1, nach Zug 40 kommen 30 Minuten dazu.
 *
 * Zwei Fälle:
 * - **Sekundengenaue Uhren** (Lichess, Chess.com, DGT-Bretter): Zeit = Restzeit davor + Gutschrift des Zugs (Inkrement,
 *   ggf. Bonus der nächsten Periode) − Restzeit danach, nie negativ. Fehlt die Uhr des vorigen eigenen Zugs, bleibt der Zug leer.
 * - **Notierte Minuten** (Partieformular: alle Uhren volle Minuten — „89" heißt 1:29:00 bis 1:29:59) → GEGLÄTTET:
 *   1. Je Seite der verbrauchte Gesamtstand c = (Grundzeit + alle Gutschriften bis hier) − (notierte Minute + 30 s), also
 *      die Mitte des Minutenfensters. Bei einer Partie ab Zug 1 ist der Start ein fester Punkt c = 0.
 *   2. c kann in Wahrheit nur steigen: Rückschritte (notiert zu hoch, abgerundet …) per isotoner Regression
 *      (Pool-Adjacent-Violators) zu einem waagrechten Stück zusammengefasst — nie negativ.
 *   3. Stützpunkte sind die Züge, an denen sich die notierte Minute ÄNDERT (dort ging die Uhr sicher über eine Grenze),
 *      dazu Start und letzter notierter Zug — nicht aber Punkte in einem in 2. eingeebneten Stück. Der Verbrauch zwischen
 *      zwei Stützpunkten wird GLEICHMÄSSIG auf die Züge dazwischen verteilt — auch auf Züge ohne notierte Uhr.
 *      Nach einer neuen Minute 85 ergibt „85, 85, 85, 84" mit 30 s Inkrement so 4× 0:45 statt 0:30, 0:30, 0:30, 1:30.
 *   4. Die 30 Minuten nach Zug 40 (bzw. der Bonus der Periode) werden dort gutgeschrieben, wo die notierte Uhr wirklich um
 *      mindestens die halbe Bonuszeit springt (manche schreiben ihn erst einen Zug später auf); springt sie über Zug 40
 *      hinweg gar nicht, gab es keinen Bonus. Gerundet wird auf 5 Sekunden — mehr Genauigkeit gibt das Formular nicht her.
 */

export interface TimeControlPeriod {
  /** Züge der Periode; `null` = bis zum Partieende. Die letzte Periode mit Zugzahl wiederholt sich (PGN-Standard). */
  moves: number | null;
  /** Grundzeit der Periode in Sekunden. */
  base: number;
  /** Inkrement je Zug in Sekunden. */
  inc: number;
}

/** Klassisch, wenn nichts angegeben ist: 40 Züge in 90 Minuten, dann 30 Minuten, jeweils + 30 s je Zug ab Zug 1. */
export const CLASSICAL: readonly TimeControlPeriod[] = [{ moves: 40, base: 5400, inc: 30 }, { moves: null, base: 1800, inc: 30 }];

/** Ein Halbzug: wer zieht und mit welcher Zugnummer. */
export interface ClockPly { color: 'w' | 'b'; moveNumber: number; }

/** Zeit für einen Zug. */
export interface MoveTime {
  /** Verbrauchte Sekunden (nie negativ). */
  spent: number;
  /** Restzeit nach dem Zug, wie notiert; `null`, wenn der Zug keine Uhr hat (geschätzt verteilt). */
  remaining: number | null;
  /** Aus notierten Minuten geglättet (≈), nicht sekundengenau gemessen. */
  estimated: boolean;
}

/** PGN-`TimeControl` lesen; `null` = unbekannt („?", „-", Sanduhr „*60", Unlesbares). */
export function parseTimeControl(raw: string | null | undefined): TimeControlPeriod[] | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  const out: TimeControlPeriod[] = [];
  for (const part of t.split(':')) {
    const m = /^(?:(\d+)\/)?(\d+)(?:\+(\d+))?$/.exec(part.trim());
    if (!m || Number(m[2]) <= 0 || (m[1] && Number(m[1]) <= 0)) return null;
    out.push({ moves: m[1] ? Number(m[1]) : null, base: Number(m[2]), inc: m[3] ? Number(m[3]) : 0 });
  }
  return out;
}

/** Halbzüge ab einer Stellung (FEN: Seite am Zug + Zugnummer). */
export function pliesFrom(startFen: string | null | undefined, count: number): ClockPly[] {
  const parts = (startFen ?? '').trim().split(/\s+/);
  let color: 'w' | 'b' = parts[1] === 'b' ? 'b' : 'w';
  let moveNumber = parseInt(parts[5] ?? '1', 10) || 1;
  const out: ClockPly[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ color, moveNumber });
    if (color === 'b') moveNumber++;
    color = color === 'w' ? 'b' : 'w';
  }
  return out;
}

/** Inkrement des Zugs `n` und Bonus nach ihm (Beginn der nächsten Periode). */
function creditsOf(periods: readonly TimeControlPeriod[], maxMove: number): { inc: Map<number, number>; bonus: Map<number, number> } {
  const inc = new Map<number, number>(), bonus = new Map<number, number>();
  let start = 0;
  for (let i = 0; start < maxMove; i++) {
    const p = periods[Math.min(i, periods.length - 1)];
    const end = p.moves == null ? maxMove : start + p.moves;
    for (let n = start + 1; n <= Math.min(end, maxMove); n++) inc.set(n, p.inc);
    if (p.moves == null) break;
    const next = periods[i + 1] ?? p;
    if (end <= maxMove) bonus.set(end, next.base);
    start = end;
  }
  return { inc, bonus };
}

/** Isotone Regression (Pool-Adjacent-Violators): die nächstliegende nicht fallende Folge, gewichtet. */
function isotonic(values: number[], weights: number[]): number[] {
  const blocks: { sum: number; w: number; n: number }[] = [];
  values.forEach((v, i) => {
    blocks.push({ sum: v * weights[i], w: weights[i], n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sum / a.w <= b.sum / b.w) break;
      blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, w: a.w + b.w, n: a.n + b.n });
    }
  });
  return blocks.flatMap(b => Array(b.n).fill(b.sum / b.w));
}

/**
 * Den ersten Periodenbonus (nach Zug 40) dorthin legen, wo die notierte Uhr wirklich springt (≥ halbe Bonuszeit zwischen
 * zwei aufeinanderfolgenden notierten Zügen nahe der Grenze); springt sie über die Grenze hinweg nicht, entfällt er.
 */
function placeFirstBonus(bonus: Map<number, number>, periods: readonly TimeControlPeriod[],
                         own: { moveNumber: number; clock: number | null }[]): void {
  const limit = periods[0].moves;
  if (limit == null || !bonus.has(limit)) return;
  const amount = bonus.get(limit)!;
  const clocked = own.filter(p => p.clock != null);
  let spans = false;
  for (let k = 1; k < clocked.length; k++) {
    const p = clocked[k - 1], q = clocked[k];
    if (q.moveNumber < limit - 2 || p.moveNumber > limit + 2) continue;
    if (q.clock! - p.clock! >= amount / 2) {
      bonus.delete(limit);
      bonus.set(q.moveNumber, (bonus.get(q.moveNumber) ?? 0) + amount);
      return;
    }
    if (p.moveNumber < limit && q.moveNumber >= limit) spans = true;
  }
  if (spans) bonus.delete(limit);
}

/**
 * Verbrauchte Zeit je Halbzug (Index wie `plies`/`clocks`); `null` = unbekannt. `clocks` = Restzeit nach dem Halbzug in
 * Sekunden (`ParsedGame.clocks`), `timeControl` = PGN-Kopf `TimeControl`. Regeln siehe Dateikopf.
 */
export function moveTimes(plies: readonly ClockPly[], clocks: Readonly<Record<number, number>> | null | undefined,
                          timeControl?: string | null): (MoveTime | null)[] {
  const out: (MoveTime | null)[] = plies.map(() => null);
  if (!clocks) return out;
  const vals = plies.map((_, i) => Number.isFinite(clocks[i]) && clocks[i] >= 0 ? clocks[i] : null);
  const given = vals.filter((v): v is number => v != null);
  if (!given.length) return out;
  const known = parseTimeControl(timeControl);
  const periods = known ?? CLASSICAL;
  const estimated = given.every(v => v % 60 === 0);
  const maxMove = Math.max(...plies.map(p => p.moveNumber)) + 1;

  for (const color of ['w', 'b'] as const) {
    const own = plies.map((p, i) => ({ ...p, i, clock: vals[i] })).filter(p => p.color === color);
    if (!own.length || own.every(p => p.clock == null)) continue;
    const { inc, bonus } = creditsOf(periods, maxMove);
    if (!known || estimated) placeFirstBonus(bonus, periods, own);
    const credit = own.map(p => (inc.get(p.moveNumber) ?? 0) + (bonus.get(p.moveNumber) ?? 0));
    const base = periods[0].base;
    const fromStart = own[0].moveNumber === 1;

    if (!estimated) {
      own.forEach((p, j) => {
        if (p.clock == null) return;
        const prev = j === 0 ? (fromStart ? base : null) : own[j - 1].clock;
        if (prev == null) return;
        // erster Zug: Online-Uhren laufen oft erst ab dem zweiten Zug — Restzeit ≥ Grundzeit heißt „nichts verbraucht"
        const spent = j === 0 && p.clock >= base ? 0 : prev + credit[j] - p.clock;
        out[p.i] = { spent: Math.max(0, Math.round(spent)), remaining: p.clock, estimated: false };
      });
      continue;
    }

    // 1. Verbrauchter Gesamtstand je notiertem Zug (Mitte des Minutenfensters), Start als fester Punkt
    let allowance = base;
    const pts: { j: number; c: number; w: number; clock: number | null }[] = fromStart ? [{ j: -1, c: 0, w: 1000, clock: null }] : [];
    own.forEach((p, j) => {
      allowance += credit[j];
      if (p.clock != null) pts.push({ j, c: allowance - p.clock - 30, w: 1, clock: p.clock });
    });
    // 2. nie fallend, nie negativ
    const iso = isotonic(pts.map(p => p.c), pts.map(p => p.w)).map(c => Math.max(0, c));
    // 3. Stützpunkte: Start, erste und letzte notierte Uhr, jede Änderung der notierten Minute — außer sie liegt in einem
    //    von Schritt 2 eingeebneten Stück (kein Fortschritt seit dem letzten Stützpunkt): dann verteilt der nächste
    //    Stützpunkt über das ganze Stück, statt dort 0:00 und danach alles auf einen Zug zu zeigen.
    const anchors: number[] = [];
    let lastClock: number | null = null;
    pts.forEach((p, k) => {
      const isLast = k === pts.length - 1;
      const changed = p.clock == null || lastClock == null || p.clock !== lastClock;
      const flat = anchors.length > 0 && iso[k] <= iso[anchors[anchors.length - 1]] + 1e-9;
      if (isLast || (changed && !flat)) anchors.push(k);
      if (p.clock != null) lastClock = p.clock;
    });
    for (let a = 1; a < anchors.length; a++) {
      const from = pts[anchors[a - 1]], to = pts[anchors[a]];
      const per = Math.max(0, (iso[anchors[a]] - iso[anchors[a - 1]]) / (to.j - from.j));
      for (let j = from.j + 1; j <= to.j; j++) {
        out[own[j].i] = { spent: Math.round(per / 5) * 5, remaining: own[j].clock, estimated: true };
      }
    }
  }
  return out;
}

/** Verbrauchte Zeit kurz: `0:30`, `3:00`, `12:30`, ab einer Stunde `1:02:00`. */
export function spentText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** Tooltip-Text (Schlüssel + Werte) zu einer Zugzeit: gemessen, geglättet oder verteilt, dazu die Restzeit. */
export function moveTimeTitle(t: MoveTime, remainingText: (s: number) => string): { key: string; params: Record<string, string> } {
  const key = !t.estimated ? 'moveList.clockTitle' : t.remaining == null ? 'moveList.clockTitleSpread' : 'moveList.clockTitleEstimated';
  return { key, params: { time: spentText(t.spent), remaining: t.remaining == null ? '' : remainingText(t.remaining) } };
}
