import { EndlessRun } from './kids-endless';
import { KidsProgressDto } from './kids-progress.store';
import { MAX_STARS, STAR_STAGES, StarPiece } from './kids-stars';

/**
 * Der Spielstand ohne Konto als Text fuer die Adresszeile (Umzug kidhub.oberschmid.homes → kid.rookhub.org) — packen,
 * auspacken und pruefen. Rein, ohne Angular; den Weg selbst geht `KidsMoveService`.
 */
export interface CarriedState {
  progress: KidsProgressDto;
  /** Figur und Sternzahl des freien Spiels. */
  free: { piece: StarPiece; count: number } | null;
}

/** Mitten im Spiel (Endlos, eine Stufe, ein Kurs): keine Hinweise und kein Seitenwechsel von selbst. */
export const KID_PLAYING = /^\/(?:endless|(?:levels|stars|courses)\/.+)/;

/**
 * So lang darf der gepackte Stand werden. Chrome nimmt 2 MB, Firefox 1 MB. Gemessen (kids-move.spec.ts): 40 Stufen und
 * 3 000 Kurs-Linien sind gepackt unter 25 000 Zeichen — erreicht wird der Deckel nur ohne `CompressionStream` oder mit
 * kaputten Daten.
 */
export const MAX_PACKED = 500_000;
/** Ausgepackt hoechstens so viele Bytes: kleine Eingabe, riesige Ausgabe gibt es nicht. */
const MAX_JSON = 2_000_000;

/** Deckel wie am Server (`KidsProgressService`, `KidsExtraMerge`). */
const MAX_LEVELS = 1000;
const MAX_COURSES = 500;
const MAX_LINES = 10_000;
const MAX_RUNS = 100;
const MAX_ID = 2_147_483_647;
/** Zeiten darueber gelten als unbekannt — ein Zeitpunkt in der Zukunft gewaenne sonst jeden Vergleich. */
const FUTURE_MS = 24 * 60 * 60_000;
const VERSION = 1;

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

/** Differenzen statt grosser Zahlen: fortlaufende Ids und nahe Zeiten packen sich gut. */
const deltas = (list: number[]) => list.map((n, i) => n - (list[i - 1] ?? 0));
function sums(list: unknown[]): unknown[] {
  let sum = 0;
  return list.map(n => (sum += n as number));
}

/** Packen; `null` = zu gross fuer die Adresse. Das erste Zeichen nennt die Art (`d` = deflate, `p` = ungepackt). */
export async function packState({ progress: p, free }: CarriedState): Promise<string | null> {
  const json = JSON.stringify([
    VERSION,
    p.levels.map(l => [l.level, l.stars, l.runIndex, l.runMistakes, l.runAt]),
    // Ohne „Von vorn": drueben geht nie etwas verloren, und die hier verworfenen Linien stehen gar nicht mehr da.
    p.courses.filter(c => c.solved.length).map(c => {
      const solved = [...c.solved].sort((a, b) => a.id - b.id);
      return [c.bookId, deltas(solved.map(s => s.id)), deltas(solved.map(s => s.at))];
    }),
    [p.endless?.best ?? 0, (p.endless?.runs ?? []).map(r => [r.at, r.solved, r.maxRating, r.firstMistakeRating])],
    [p.stars?.done ?? [], p.stars?.unlocked ?? []],
    free ? [free.piece, free.count] : 0,
  ]);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAX_JSON) return null;
  let text: string;
  try {
    const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    text = 'd' + toBase64Url(new Uint8Array(await new Response(packed).arrayBuffer()));
  } catch {                                      // aelterer Browser ohne CompressionStream/deflate-raw
    text = 'p' + toBase64Url(bytes);
  }
  return text.length > MAX_PACKED ? null : text;
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    size += value.length;
    if (size > MAX_JSON) {
      void reader.cancel();
      throw new Error('too big');
    }
    out += decoder.decode(value, { stream: true });
  }
}

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Liste mit hoechstens `max` Eintraegen, sonst Abbruch: so etwas hat KidHub nie geschickt. */
function list(v: unknown, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw new Error('shape');
  return v;
}

/**
 * Auspacken und pruefen wie fremde Eingabe: falsche Form oder ueber den Deckeln → `null` (gar nichts uebernehmen),
 * einzelne Eintraege ausserhalb der Wertebereiche fallen weg.
 */
export async function unpackState(text: string, now = Date.now()): Promise<CarriedState | null> {
  try {
    if (text.length > MAX_PACKED || !/^[dp][A-Za-z0-9_-]+$/.test(text)) return null;
    const bytes = fromBase64Url(text.slice(1));
    const json = text[0] === 'd' ? await inflate(bytes) : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return check(JSON.parse(json), now + FUTURE_MS);
  } catch { return null; }
}

function check(raw: unknown, maxAt: number): CarriedState | null {
  const [version, levels, courses, endless, stars, free] = list(raw, 6);
  if (version !== VERSION) return null;
  const progress: KidsProgressDto = { levels: [], courses: [] };

  for (const entry of list(levels, MAX_LEVELS)) {
    const [level, best, runIndex, runMistakes, runAt] = list(entry, 5);
    if (!isInt(level, 1, MAX_LEVELS) || !isInt(best, 0, 3)) continue;
    const run = isInt(runIndex, 0, 1000) && isInt(runMistakes, 0, 10_000) && isInt(runAt, 0, maxAt)
      ? { runIndex, runMistakes, runAt } : { runIndex: 0, runMistakes: 0, runAt: 0 };
    progress.levels.push({ level, stars: best, ...run });
  }

  for (const entry of list(courses, MAX_COURSES)) {
    const [bookId, ids, times] = list(entry, 3);
    if (!isInt(bookId, 1, MAX_ID)) continue;
    const at = sums(list(times, MAX_LINES));
    const solved = sums(list(ids, MAX_LINES))
      .map((id, i) => ({ id, at: isInt(at[i], 1, maxAt) ? at[i] : 1 }))
      .filter((s): s is { id: number; at: number } => isInt(s.id, 1, MAX_ID));
    progress.courses.push({ bookId, resetAt: 0, solved });
  }

  const [record, runs] = list(endless, 2);
  progress.endless = { best: isInt(record, 0, 100_000) ? record : 0, runs: [] };
  for (const entry of list(runs, MAX_RUNS)) {
    const [at, solved, maxRating, first] = list(entry, 4);
    if (isInt(at, 1, maxAt) && isInt(solved, 0, 100_000) && isInt(maxRating, 0, 4000) && (first === null || isInt(first, 0, 4000)))
      progress.endless.runs.push({ at, solved, maxRating, firstMistakeRating: first } satisfies EndlessRun);
  }

  const [done, unlocked] = list(stars, 2);
  const stages = (v: unknown) => list(v, 500).filter((n): n is number => isInt(n, 1, STAR_STAGES.length));
  progress.stars = { done: stages(done), unlocked: stages(unlocked) };

  const [piece, count] = Array.isArray(free) ? free : [];
  return {
    progress,
    free: ['R', 'B', 'N', 'Q'].includes(piece) && isInt(count, 2, MAX_STARS) ? { piece, count } : null,
  };
}
