/** Lebendigkeit eines laufenden Auftrags (1.147.0): Felder aus `GET /api/analysis-jobs/live` bzw. der Admin-Seite „Engines“. */
export interface JobLivenessInput {
  /** Höchste Tiefe dieses Laufs. */
  topDepth?: number;
  /** Seit so vielen Sekunden steht `topDepth` (ohne Zeile: seit Laufbeginn). */
  topDepthSeconds?: number;
  /** Lebenszeichen dieses Laufs (Leerzeilen, keepalive, Wiederholungen). */
  heartbeats?: number;
  /** Sekunden seit dem letzten Byte überhaupt; `null` = noch keins. */
  signalAgeSeconds?: number | null;
}

export interface JobLivenessHint {
  /** Tiefe, an der die Engine gerade rechnet (eine über der höchsten fertigen, nie über dem Ziel). */
  depth: number;
  minutes: number;
  /** Alter des letzten Lebenszeichens in Sekunden; `null` = keins gemeldet. */
  signalSeconds: number | null;
}

/** Ab so langer Rechenzeit an EINER Tiefe zeigt die Liste „rechnet seit X min an Tiefe N“ statt nur der Tiefe. */
export const LIVENESS_AFTER_SECONDS = 60;

/**
 * „rechnet seit X min an Tiefe N · Lebenszeichen vor Y s“ — statt eines eingefrorenen „Tiefe 14“, während Stockfish an einer
 * explodierenden Tiefe rechnet (Prod-Auftrag 3823998: Tiefe 15 brauchte 22 min, nur Lebenszeichen kamen). `null`, solange
 * die Tiefe frisch ist oder noch keine Zeile kam.
 */
export function livenessHint(live: JobLivenessInput | null | undefined, targetDepth: number): JobLivenessHint | null {
  const top = live?.topDepth ?? 0;
  const secs = live?.topDepthSeconds ?? 0;
  if (!live || top <= 0 || secs < LIVENESS_AFTER_SECONDS) return null;
  const next = targetDepth > 0 ? Math.min(top + 1, targetDepth) : top + 1;
  return { depth: next, minutes: Math.floor(secs / 60), signalSeconds: live.signalAgeSeconds ?? null };
}
