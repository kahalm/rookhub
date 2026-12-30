import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { BookPuzzleDto } from '../puzzles/puzzle.service';

/** `solving` = Zyklus läuft, `break` = Pause (nächster Zyklus ab `nextCycleAt`), `ready` = nächster Zyklus kann
 *  beginnen, `completed` = Methode abgeschlossen, `archived` = im Archiv, nur lesbar (0.958.0; geht allem vor). */
export type WoodpeckerStatus = 'solving' | 'break' | 'ready' | 'completed' | 'archived';

export interface WoodpeckerBook { bookId: number; displayName: string; puzzleCount: number; }

export interface WoodpeckerCycle {
  number: number;
  /** `null` = keine Frist (Zyklus 1 eines festen Satzes). */
  targetDays: number | null;
  startedAt: string;
  /** Gültige Frist — verlängert (`extendedUntil`) oder Beginn + `targetDays`; `null` = keine. */
  deadline: string | null;
  /** Aufgaben dieses Zyklus stehen mit vertauschten Farben auf dem Brett (Issue 36); fest ab dem Start. */
  colorsSwapped?: boolean;
  /** Im Archiv verbracht — zählt nicht als Dauer (nur Zyklus 1 eines festen Satzes). */
  pausedSeconds?: number;
  /** Verlängert bis (1.007.0); fehlt/`null` = Frist aus dem Buch. `targetDays` bleibt die Buchzahl. */
  extendedUntil?: string | null;
  finishedAt: string | null;
  attempted: number;
  solved: number;
  timeSeconds: number;
  /** Versuche mit mindestens einem Tipp (0.956.0; ältere Server ohne Feld). */
  hinted?: number;
  /** Davon gelöst — zählen in `solved` mit („sauber gelöst“ = solved − solvedWithHint). */
  solvedWithHint?: number;
}

export interface WoodpeckerPlan {
  id: number;
  name: string;
  createdAt: string;
  completedAt: string | null;
  /** Archiviert am (0.958.0); fehlt/`null` = aktiv. Je Nutzer höchstens EIN nicht archiviertes Training. */
  archivedAt?: string | null;
  books: WoodpeckerBook[];
  /** `collect` = „4 Wochen sammeln“, `fixed` = „Fester Satz“; fehlt (älterer Server) = `collect`. */
  mode?: 'collect' | 'fixed';
  /** Jeden zweiten Zyklus (2, 4, 6) mit vertauschten Farben vorbelegen. */
  swapEverySecond?: boolean;
  /** Vorbelegung des Schalters für den nächsten Zyklus. */
  nextSwapColors?: boolean;
  /** Aus einer Einladung: Aufgaben auch ohne Kurszugang, Links nur auf die einzelne Aufgabe. */
  isShared?: boolean;
  /** Läuft in einer Herausforderung mit mindestens einem anderen Teilnehmer (Zeitvergleich). */
  inChallenge?: boolean;
  /** Zieltage des nächsten Zyklus; in Zyklus 1 eines festen Satzes so, als endete er jetzt. */
  nextTargetDays?: number | null;
  setSize: number;
  /** Aufgaben der Kurse zusammen; fester Satz: Größe beim Anlegen („140 von 500“). */
  availableCount: number;
  currentCycle: number;
  maxCycles: number;
  status: WoodpeckerStatus;
  nextCycleAt: string | null;
  /** Heute (lokaler Kalendertag dieses Geräts, `utcOffsetMinutes`) im LAUFENDEN Zyklus bearbeitete Aufgaben (0.993.0) —
   *  Grundlage der Tagesziel-Anzeige (`woodpeckerDailyGoal`). Fehlt bei einem älteren Server: dann keine Anzeige. */
  todayAttempted?: number;
  /** Frist des laufenden Zyklus um, aber nicht alles bearbeitet (1.007.0): die App fragt „verlängern oder
   *  abschließen?“ (`WoodpeckerDeadlinePrompt`). Bis dahin läuft der Zyklus weiter (`status` bleibt `solving`). */
  deadlinePassed?: boolean;
  /** Vorgeschlagene Verlängerung in Tagen (aus dem Tempo des Zyklus), nur mit `deadlinePassed`. */
  suggestedExtensionDays?: number | null;
  cycles: WoodpeckerCycle[];
  /** Wiederholungen des fertigen Trainings (R1 …), älteste zuerst; höchstens die letzte ist offen. */
  recaps?: WoodpeckerRecap[];
}

/** Zwei Stände auf denselben Aufgaben (`then…` = der frühere). */
export interface WoodpeckerCompare { count: number; solved: number; thenSolved: number; timeSeconds: number; thenTimeSeconds: number; }

/** Eine Wiederholung des fertigen Trainings — kein Zyklus. Vergleiche nur aus `getRecaps`. */
export interface WoodpeckerRecap {
  id: number;
  number: number;
  startedAt: string;
  finishedAt: string | null;
  attempted: number;
  solved: number;
  timeSeconds: number;
  versusCycle?: WoodpeckerCompare | null;
  versusPrevious?: WoodpeckerCompare | null;
}

export const openRecap = (p: WoodpeckerPlan): WoodpeckerRecap | null => p.recaps?.find(r => !r.finishedAt) ?? null;

/** Höchstens so viele Tage auf einmal verlängern (wie `WoodpeckerRules.MaxExtensionDays`). */
export const WOODPECKER_MAX_EXTENSION_DAYS = 28;

export interface WoodpeckerNext {
  puzzle: BookPuzzleDto | null;
  plan: WoodpeckerPlan;
  /** Eigene Angabe „Ab hier gelöst“ zur Aufgabe in Halbzügen ab Linienbeginn (1.114.0). */
  solvePoint?: number | null;
  /** Keine Aufgabe, obwohl der Zyklus läuft: die offenen gehören zu Kursen ohne Zugang. */
  resting?: boolean;
}

/** Teil eines festen Satzes: ganzer Kurs (`chapters: null`) oder Kapitel daraus („“ = ohne Kapitel). */
export interface WoodpeckerSource { bookId: number; chapters: string[] | null; }

/** `PUT solve-points/{id}`: Punkt (null = Standard des Buchs) + Wertung des gerade offenen, gescheiterten Versuchs. */
export interface WoodpeckerSolvePointRequest {
  moveCount: number | null;
  attempt: { cycle: number; timeSeconds: number; hintsUsed: number; solved: boolean; solvedSeconds: number; solvedHints: number } | null;
}
export interface WoodpeckerSolvePointResult { plan: WoodpeckerPlan; attemptSolved: boolean; }

/** Laufender Zyklus gegen einen früheren auf DENSELBEN Aufgaben (Schnittmenge über die Aufgabe, 0.957.0). */
export interface WoodpeckerOverlap {
  cycle: number;
  count: number;
  secondsNow: number;
  secondsThen: number;
  solvedNow: number;
  solvedThen: number;
  hintedNow: number;
  hintedThen: number;
  /** Prozentpunkte (0–100). */
  ratePctNow: number | null;
  ratePctThen: number | null;
  /** Anteil der damaligen Zeit (0,5 = halbe Zeit). */
  timeRatio: number | null;
  /** damals / jetzt (2,0 = doppelt so schnell). */
  speedFactor: number | null;
}

export interface WoodpeckerStatsCycle {
  number: number;
  targetDays: number | null;
  startedAt: string;
  finishedAt: string | null;
  attempted: number;
  solved: number;
  solvedClean: number;
  hinted: number;
  timeSeconds: number;
  ratePct: number | null;
  avgSeconds: number | null;
  daysUsed: number;
  /** Versuche ab dem Tipp-Stichtag — nur deren Tipp-Zahl ist belastbar. */
  hintsTrackedCount: number;
  sameAsNow: WoodpeckerOverlap | null;
}

export interface WoodpeckerTimeBuckets { fast: number; medium: number; slow: number; }

/** Zeitstufen eines Zyklus auf der Grundmenge des laufenden Zyklus (`missing` = dort ohne Versuch), 04.12.2026. */
export interface WoodpeckerCycleBuckets extends WoodpeckerTimeBuckets { cycle: number; missing: number; }

export interface WoodpeckerChanges {
  cycle: number;
  improved: number;
  worsened: number;
  bothSolved: number;
  bothMissed: number;
  faster: number;
  slower: number;
  sameTime: number;
  muchFaster: number;
  muchSlower: number;
  savedSeconds: number;
  lostSeconds: number;
  bucketsNow: WoodpeckerTimeBuckets;
  bucketsThen: WoodpeckerTimeBuckets;
}

export interface WoodpeckerForecast {
  basisCycle: number;
  sample: number;
  timeRatio: number;
  basisTotalSeconds: number;
  spentSeconds: number;
  openCount: number;
  remainingSeconds: number;
  projectedTotalSeconds: number;
  goalRatio: number;
  goalReached: boolean;
}

export interface WoodpeckerHintBreakdown {
  tracked: number;
  untracked: number;
  solvedNoHint: number;
  solvedHint1: number;
  solvedHint2: number;
  solvedHint3: number;
  missedNoHint: number;
  missedWithHint: number;
}

export interface WoodpeckerHintChanges { cycle: number; count: number; more: number; fewer: number; same: number; sumNow: number; sumThen: number; }

export interface WoodpeckerStatsDay { date: string; attempted: number; solved: number; timeSeconds: number; }

export interface WoodpeckerTrouble {
  bookPuzzleId: number;
  bookId: number;
  label: string;
  secondsNow: number | null;
  secondsPrev: number | null;
  solvedNow: boolean | null;
  cycles: number;
}

/** `GET /api/woodpecker/{id}/stats` — ausführliche Statistik (Formeln: docs/api/woodpecker.md). */
export interface WoodpeckerStats {
  planId: number;
  currentCycle: number;
  setSize: number;
  cycles: WoodpeckerStatsCycle[];
  changes: WoodpeckerChanges | null;
  forecast: WoodpeckerForecast | null;
  days: WoodpeckerStatsDay[];
  hintsTrackedSince: string;
  hints: WoodpeckerHintBreakdown;
  hintChanges: WoodpeckerHintChanges | null;
  timeBuckets: WoodpeckerTimeBuckets;
  /** Zeitstufen auf denselben Aufgaben in jedem Zyklus, aufsteigend (der laufende zuletzt); leer in Zyklus 1. Fehlt bei
   *  einer API vor 1.099.0 → wie leer behandeln. */
  sameBucketsByCycle?: WoodpeckerCycleBuckets[];
  slowest: WoodpeckerTrouble[];
  alwaysMissedCount: number;
  alwaysMissed: WoodpeckerTrouble[];
}

/** Woodpecker-Training über Kurse (`/api/woodpecker`, Regeln fest im Backend: `WoodpeckerRules`). */
/** Eigene Sammlung; `playable` = gerade spielbar, `canShare` = eigener Kurszugang zu jeder Aufgabe. */
export interface WoodpeckerCollection { id: number; name: string; createdAt: string; count: number; playable: number; canShare: boolean }
export interface WoodpeckerInvite { id: number; title: string; fromUsername: string; count: number }
export interface WoodpeckerRunning { id: number; title: string; isOwner: boolean; members: number }
export interface WoodpeckerChallenges { invites: WoodpeckerInvite[]; running: WoodpeckerRunning[] }
export interface WoodpeckerMemberCycle {
  number: number; attempted: number; total: number; finished: boolean; solved: number; timeSeconds: number;
  /** Gemeinsam bearbeitete Aufgaben; `then…` = ich. */
  versusMe?: WoodpeckerCompare | null;
}
export interface WoodpeckerChallengeDetail {
  id: number; title: string; pending: string[]; members: { username: string; isMe: boolean; cycles: WoodpeckerMemberCycle[] }[];
}

@Injectable({ providedIn: 'root' })
export class WoodpeckerService {
  private http = inject(HttpClient);
  private readonly base = '/api/woodpecker';

  /**
   * Zeitzone dieses Geräts als Abfrage-Parameter (`utcOffsetMinutes`, Minuten östlich von UTC). JEDER Aufruf, der einen
   * Plan zurückgibt, schickt sie mit: der Server zählt damit `todayAttempted` für den lokalen Kalendertag (0.993.0) —
   * ohne sie gälte der UTC-Tag, und „heute“ begänne bei uns um 1 bzw. 2 Uhr nachts.
   */
  private tz(extra: Record<string, string> = {}): { params: Record<string, string> } {
    return { params: { ...extra, utcOffsetMinutes: String(-new Date().getTimezoneOffset()) } };
  }

  list(): Observable<WoodpeckerPlan[]> { return this.http.get<WoodpeckerPlan[]>(this.base, this.tz()); }

  get(planId: number): Observable<WoodpeckerPlan> { return this.http.get<WoodpeckerPlan>(`${this.base}/${planId}`, this.tz()); }

  /** `startedAt` (ISO, UTC) leer = jetzt. `archiveCurrent`: das bisherige aktive Training dabei archivieren — ohne
   *  das antwortet der Server mit 409, solange eins existiert. */
  create(bookIds: number[], startedAt?: string, archiveCurrent = false): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(this.base, { bookIds, startedAt: startedAt ?? null, archiveCurrent }, this.tz());
  }

  /** „Fester Satz“: genau diese Kurse/Kapitel, Zyklus 1 ohne Frist. */
  createFixed(sources: WoodpeckerSource[], startedAt?: string, archiveCurrent = false, name = ''): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(this.base, { sources, startedAt: startedAt ?? null, archiveCurrent, ...(name ? { name } : {}) }, this.tz());
  }

  getCollections(): Observable<WoodpeckerCollection[]> { return this.http.get<WoodpeckerCollection[]>(`${this.base}/collections`); }
  /** Auswahl oder fertigen Satz eines Trainings als Sammlung speichern. */
  saveCollection(body: { name?: string; sources?: WoodpeckerSource[]; planId?: number }): Observable<WoodpeckerCollection> {
    return this.http.post<WoodpeckerCollection>(`${this.base}/collections`, body);
  }
  renameCollection(id: number, name: string): Observable<void> { return this.http.put<void>(`${this.base}/collections/${id}`, { name }); }
  deleteCollection(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/collections/${id}`); }
  startCollection(collectionId: number, archiveCurrent: boolean): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(this.base, { collectionId, archiveCurrent }, this.tz());
  }
  invite(collectionId: number, title: string, userIds: number[]): Observable<{ sent: number; skipped: number }> {
    return this.http.post<{ sent: number; skipped: number }>(`${this.base}/collections/${collectionId}/invite`, { title, userIds });
  }
  getChallenges(): Observable<WoodpeckerChallenges> { return this.http.get<WoodpeckerChallenges>(`${this.base}/challenges`); }
  getChallenge(id: number): Observable<WoodpeckerChallengeDetail> { return this.http.get<WoodpeckerChallengeDetail>(`${this.base}/challenges/${id}`); }
  acceptChallenge(id: number, archiveCurrent: boolean): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/challenges/${id}/accept`, {}, { params: { ...this.tz().params, archiveCurrent } });
  }
  /** `save`: ohne Training und Vergleich, aber mit der Sammlung. */
  declineChallenge(id: number, save: boolean): Observable<void> { return this.http.post<void>(`${this.base}/challenges/${id}/${save ? 'save' : 'decline'}`, {}); }
  leaveChallenge(id: number): Observable<void> { return this.http.post<void>(`${this.base}/challenges/${id}/leave`, {}); }

  /** Runden mit Vergleichen, neueste zuerst. */
  getRecaps(planId: number): Observable<WoodpeckerRecap[]> { return this.http.get<WoodpeckerRecap[]>(`${this.base}/${planId}/recaps`); }
  /** Neue Runde bzw. die schon offene. */
  startRecap(planId: number): Observable<WoodpeckerPlan> { return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/recaps`, {}, this.tz()); }
  recapNext(planId: number, recapId: number, lang?: string | null): Observable<WoodpeckerNext> {
    const { params } = this.tz();
    return this.http.get<WoodpeckerNext>(`${this.base}/${planId}/recaps/${recapId}/next`, { params: lang ? { ...params, lang } : params });
  }
  recordRecapAttempt(planId: number, recapId: number, body: { bookPuzzleId: number; solved: boolean; timeSeconds: number; hintsUsed: number }): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/recaps/${recapId}/attempts`, body, this.tz());
  }
  finishRecap(planId: number, recapId: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/recaps/${recapId}/finish`, {}, this.tz());
  }

  /** Ins Archiv legen (jederzeit; bleibt lesbar). */
  archive(planId: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/archive`, {}, this.tz());
  }

  /** Aus dem Archiv holen — nur ohne anderes aktives Training (sonst 409). */
  unarchive(planId: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/unarchive`, {}, this.tz());
  }

  delete(planId: number): Observable<void> { return this.http.delete<void>(`${this.base}/${planId}`); }

  updateStart(planId: number, startedAt: string): Observable<WoodpeckerPlan> {
    return this.http.put<WoodpeckerPlan>(`${this.base}/${planId}/start`, { startedAt }, this.tz());
  }

  finishSet(planId: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/finish-set`, {}, this.tz());
  }

  /** Laufenden Zyklus verlängern: neue Frist = spätere von jetzt und bisheriger Frist + `days` (1–28). */
  extendCycle(planId: number, days: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/extend`, { days }, this.tz());
  }

  /** Laufenden Zyklus abschließen (ab Zyklus 2 erst nach der Frist); Offenes bleibt unbearbeitet. */
  finishCycle(planId: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/finish-cycle`, {}, this.tz());
  }

  /** `swapColors`: Zyklus mit vertauschten Farben; ohne Angabe gilt die Einstellung des Plans. */
  startNextCycle(planId: number, swapColors?: boolean): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/next-cycle`, swapColors === undefined ? {} : { swapColors }, this.tz());
  }

  /** Einstellung „jeden zweiten Zyklus mit vertauschten Farben“ (nur Vorbelegung, ändert keinen begonnenen Zyklus). */
  updateSwap(planId: number, everySecond: boolean): Observable<WoodpeckerPlan> {
    return this.http.put<WoodpeckerPlan>(`${this.base}/${planId}/swap-colors`, { everySecond }, this.tz());
  }

  /** `lang`: Kommentare in dieser Sprache, wo der Kurs eine Übersetzung hat (wie `GET /api/courses/{id}/next`). */
  next(planId: number, lang?: string | null): Observable<WoodpeckerNext> {
    return this.http.get<WoodpeckerNext>(`${this.base}/${planId}/next`, this.tz(lang ? { lang } : {}));
  }

  /** Ausführliche Statistik; Tageszeilen in der Zeitzone dieses Geräts. */
  stats(planId: number, utcOffsetMinutes = -new Date().getTimezoneOffset()): Observable<WoodpeckerStats> {
    return this.http.get<WoodpeckerStats>(`${this.base}/${planId}/stats`, { params: { utcOffsetMinutes: String(utcOffsetMinutes) } });
  }

  /** `hintsUsed` = höchste aufgedeckte Tipp-Stufe (0–3), der Server klemmt. `cycle`: passt er nicht mehr → 409. */
  recordAttempt(planId: number, bookPuzzleId: number, solved: boolean, timeSeconds: number, hintsUsed = 0, cycle?: number): Observable<WoodpeckerPlan> {
    return this.http.post<WoodpeckerPlan>(`${this.base}/${planId}/attempts`, { bookPuzzleId, solved, timeSeconds, hintsUsed, cycle }, this.tz());
  }

  setSolvePoint(planId: number, bookPuzzleId: number, body: WoodpeckerSolvePointRequest): Observable<WoodpeckerSolvePointResult> {
    return this.http.put<WoodpeckerSolvePointResult>(`${this.base}/${planId}/solve-points/${bookPuzzleId}`, body, this.tz());
  }
}

/** Lokales Datum `YYYY-MM-DD` → Beginn dieses Tages (lokale Mitternacht) als ISO-Zeitpunkt in UTC. */
export function startOfLocalDayIso(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

/** Heute als lokales `YYYY-MM-DD`. */
export function todayYmd(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Lokales `YYYY-MM-DD` eines ISO-Zeitpunkts. */
export function ymdOf(iso: string): string { return todayYmd(new Date(iso)); }

/**
 * Das laufende Training fürs Dashboard: unter den nicht abgeschlossenen und nicht archivierten (seit 0.958.0 gibt es
 * höchstens eins; Altbestand kann mehrere haben) das zuletzt bewegte — der jüngste Zeitpunkt aus
 * Anlage, Beginn und Ende des aktuellen Zyklus (ein Versuchszeitpunkt steht nicht im DTO). Gleichstand: Reihenfolge der
 * API (neueste zuerst). Keins → `null`.
 */
export function activeWoodpeckerPlan(plans: readonly WoodpeckerPlan[]): WoodpeckerPlan | null {
  let best: WoodpeckerPlan | null = null;
  let bestAt = -Infinity;
  for (const p of plans) {
    if (p.status === 'completed' || isArchivedWoodpeckerPlan(p)) continue;
    const c = p.cycles[p.cycles.length - 1];
    const at = Math.max(...[p.createdAt, c?.startedAt, c?.finishedAt]
      .filter((x): x is string => !!x).map(x => new Date(x).getTime()));
    if (at > bestAt) { best = p; bestAt = at; }
  }
  return best;
}

/** Im Archiv? (`archivedAt` gesetzt oder Status `archived`.) */
export function isArchivedWoodpeckerPlan(p: WoodpeckerPlan): boolean {
  return p.status === 'archived' || !!p.archivedAt;
}

/** Höchstzahl der Recaps je Training (WoodpeckerRules.MaxRecaps). */
export const WOODPECKER_MAX_RECAPS = 100;

/** Höchstgröße eines festen Satzes (WoodpeckerRules.MaxFixedSetSize). */
export const WOODPECKER_MAX_FIXED_SET = 10_000;

/** Läuft Zyklus 1 eines festen Satzes? Dann gibt es keine Frist: „x von y“ statt Resttagen und Tagessoll. */
export function isOpenEndedCycle(p: WoodpeckerPlan | null | undefined): boolean {
  return p?.mode === 'fixed' && p.cycles.length === 1;
}

/** Zieltage des nächsten Zyklus (vom Server; ältere Server: halbiert, aufgerundet). */
export function nextCycleDays(p: WoodpeckerPlan): number {
  return p.nextTargetDays ?? Math.ceil((p.cycles[p.cycles.length - 1]?.targetDays ?? 2) / 2);
}

/** Zyklus für „Zyklus N von M“: bereit → der, den der Startknopf startet; der Server meldet dort noch den fertigen. */
export function shownCycle(p: WoodpeckerPlan): number {
  return p.status === 'ready' ? Math.min(p.currentCycle + 1, p.maxCycles) : p.currentCycle;
}

/** Frist vorbei? Ohne Frist nie. */
export function isOverdue(deadline: string | null | undefined, now = Date.now()): boolean {
  return !!deadline && new Date(deadline).getTime() < now;
}

/** Ganze verbleibende Tage bis `deadline` (aufgerundet, nie negativ; ohne Frist 0). */
export function daysLeft(deadline: string | null, now = Date.now()): number {
  return !deadline ? 0 : Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 86_400_000));
}
