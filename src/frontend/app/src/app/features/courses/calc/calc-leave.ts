import { keysWithPrefix, localStore, readJson, removeKey, writeJson } from '../../../core/local-json-store';

/** Obergrenze für Anfragen mit `keepalive`: der Browser lässt je Seite zusammen rund 64 KB zu und lehnt alles darüber ab. */
export const KEEPALIVE_LIMIT_BYTES = 60_000;
/** Zuschlag je Anfrage: Chrome zählt Adresse und Kopfzeilen (Token) mit. */
const KEEPALIVE_OVERHEAD_BYTES = 2_000;

/** Größe eines JSON-Rumpfs in Bytes, so wie er über die Leitung geht. */
export function jsonBytes(body: unknown): number {
  return new TextEncoder().encode(JSON.stringify(body)).length;
}

/** Gemeinsamer Vorrat für alle gleichzeitig laufenden `keepalive`-Anfragen der Seite (Baum UND Bewertung). */
export class KeepaliveBudget {
  private used = 0;

  /** Platz belegen; `null` = passt nicht mehr. Die Rückgabe gibt ihn wieder frei (mehrfach aufrufbar). */
  reserve(bodyBytes: number): (() => void) | null {
    const bytes = bodyBytes + KEEPALIVE_OVERHEAD_BYTES;
    if (this.used + bytes > KEEPALIVE_LIMIT_BYTES) return null;
    this.used += bytes;
    let open = true;
    return () => { if (open) { open = false; this.used -= bytes; } };
  }
}

/** Präfix der Gerätekopien (`…_<userId>_<bookPuzzleId>`). */
export const CALC_LEAVE_PREFIX = 'rookhub_calc_unload_';

/** Beim Verlassen der Seite noch nicht bestätigter Baum einer Stellung. */
export interface CalcLeaveCopy {
  /** Serialisierter Baum; `null` = der Nutzer hat ihn geleert (Löschung steht aus). */
  tree: string | null;
  /** Schreibvorgänge am Server-Baum VOR dieser Kopie (`null` = noch nie gespeichert). Steht er auf einem anderen, kam die
   *  Kopie an oder jemand anders war neuer. */
  known: (string | null)[];
  /** Kennung dieser Kopie — nur wer sie geschrieben oder übernommen hat, räumt sie nach dem Speichern weg. */
  stamp: string;
}

/**
 * Gerätekopien EINES Kontos: das Netz unter dem Senden beim Verlassen (Baum zu groß für `keepalive`, offline, Anfrage
 * verloren). Der Schlüssel trägt die Konto-Id — ein anderes Konto am selben Gerät liest und sendet sie nie.
 */
export class CalcLeaveCopies {
  constructor(private readonly userId: number) {}

  read(bookPuzzleId: number): CalcLeaveCopy | null {
    const c = readJson<Partial<CalcLeaveCopy>>(localStore(), this.key(bookPuzzleId));
    if (!c || (c.tree !== null && typeof c.tree !== 'string') || !Array.isArray(c.known) || typeof c.stamp !== 'string') return null;
    return { tree: c.tree, known: c.known, stamp: c.stamp };
  }

  /** `false` = nichts geschrieben (Speicher voll/gesperrt). */
  write(bookPuzzleId: number, copy: CalcLeaveCopy): boolean {
    return writeJson(localStore(), this.key(bookPuzzleId), copy);
  }

  remove(bookPuzzleId: number): void { removeKey(localStore(), this.key(bookPuzzleId)); }

  /** Stellungen, zu denen dieses Konto hier eine Kopie hat. */
  ids(): number[] {
    const prefix = `${CALC_LEAVE_PREFIX}${this.userId}_`;
    return keysWithPrefix(localStore(), prefix).map(k => Number(k.slice(prefix.length))).filter(Number.isInteger);
  }

  private key(bookPuzzleId: number): string { return `${CALC_LEAVE_PREFIX}${this.userId}_${bookPuzzleId}`; }
}
