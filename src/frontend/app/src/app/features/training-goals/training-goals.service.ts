import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export type GoalSource = 'none' | 'group' | 'personal';
export type GoalStatus = 'none' | 'partial' | 'full';

export interface TrainingGoal {
  /** Tagesziel Trainingszeit in Minuten — gemeinsamer Topf aller Quellen. */
  dailyMinutes: number;
  /** Wochenziel: Anzahl Rapid-/Classical-Partien pro ISO-Woche. */
  playGames: number;
  weeklyDaysTarget: number;
  source: GoalSource;
  groupName: string | null;
}

export interface TrainingGoalInput {
  dailyMinutes: number;
  playGames: number;
  weeklyDaysTarget: number;
}

/** Aufschlüsselung von Trainingssekunden nach Quelle. */
export interface SourceBreakdown {
  randomPuzzleSeconds: number;
  courseBookSeconds: number;
  chessableSeconds: number;
  /** Woodpecker-Training (eigene Versuche; aus Kursen übernommene Zyklus-1-Versuche zählen unter courseBookSeconds). */
  woodpeckerSeconds: number;
  /** Gespieltes Blitz (online auch Bullet) und Schnellschach, von Hand eingetragen oder online. */
  blitzSeconds: number;
  rapidSeconds: number;
  /** Klassisch gespielt: eigene Partien am Brett (Uhr oder pauschal 4 h), online, von Hand. */
  classicalSeconds: number;
  /** Trainerstunden: Dauer der eigenen Aufnahmen am Tag der Stunde. */
  lessonSeconds: number;
  /** Aktive Rechenzeit in „Real Chess Training“ (verbundenes Konto). */
  rctSeconds: number;
}

/** Aufschlüsselung von Trainingssekunden nach Thema (Rest → otherSeconds). */
export interface ThemeBreakdown {
  openingSeconds: number;
  middlegameSeconds: number;
  endgameSeconds: number;
  tacticsSeconds: number;
  otherSeconds: number;
}

/** Schlüssel der Quellen-Aufschlüsselung (für Template-Iteration mit i18n). */
export const SOURCE_KEYS: { key: keyof SourceBreakdown; label: string }[] = [
  { key: 'randomPuzzleSeconds', label: 'randomPuzzle' },
  { key: 'courseBookSeconds', label: 'courseBook' },
  { key: 'chessableSeconds', label: 'chessable' },
  { key: 'woodpeckerSeconds', label: 'woodpecker' },
  { key: 'blitzSeconds', label: 'blitz' },
  { key: 'rapidSeconds', label: 'rapid' },
  { key: 'classicalSeconds', label: 'classical' },
  { key: 'lessonSeconds', label: 'lesson' },
  { key: 'rctSeconds', label: 'rct' },
];

/** Schlüssel der Themen-Aufschlüsselung (für Template-Iteration mit i18n). */
export const THEME_KEYS: { key: keyof ThemeBreakdown; label: string }[] = [
  { key: 'openingSeconds', label: 'opening' },
  { key: 'middlegameSeconds', label: 'middlegame' },
  { key: 'endgameSeconds', label: 'endgame' },
  { key: 'tacticsSeconds', label: 'tactics' },
  { key: 'otherSeconds', label: 'other' },
];

export interface TrackerDay {
  date: string;
  /** Gesamte (gemeinsam getopfte) Trainingssekunden des Tages. */
  totalSeconds: number;
  bySource: SourceBreakdown;
  byTheme: ThemeBreakdown;
  /** Rapid-/Classical-Partien an diesem Tag (informativ; Tagesstatus nutzt nur die Trainingszeit). */
  playGames: number;
  status: GoalStatus;
  /** Enthält dieser Tag mindestens eine manuell (selbst) eingetragene Offline-Aktivität? */
  hasManual: boolean;
}

/** Art einer manuell eingetragenen Offline-Aktivität (mappt je auf eine bestehende Kategorie). */
export type ManualActivityKind = 'OtbGame' | 'OfflinePuzzle' | 'OfflineStudy' | 'Coaching' | 'Blitz' | 'Rapid' | 'Classical';

/** „Online-Partien als Trainingszeit zählen“. */
export interface OnlineGameSettings {
  count: boolean;
  /** Ein Lichess- oder chess.com-Name steht im Profil. */
  linked: boolean;
  /** Die Partien des laufenden Jahres werden noch geholt. */
  loading: boolean;
}

export interface ManualActivity {
  id: number;
  /** yyyy-MM-dd. */
  date: string;
  kind: ManualActivityKind;
  /** Bei OtbGame = Anzahl Partien; sonst = Minuten. */
  amount: number;
  note: string | null;
  /** Optionales Thema; null = kein User-Override (Kind-Default greift). */
  theme?: ActivityTheme | null;
}

export interface ManualActivityInput {
  date: string;
  kind: ManualActivityKind;
  amount: number;
  note?: string | null;
  theme?: ActivityTheme | null;
}

/** Manuell zuweisbares Thema eines Chessable-Kurses (entspricht der Themen-Aufschlüsselung ohne „other"). */
export type ChessableTheme = 'Opening' | 'Middlegame' | 'Endgame' | 'Tactics';

/** Manuell zuweisbares Thema einer Offline-Aktivität / Timer-Vorlage. Wie {@link ChessableTheme},
 *  jedoch inklusive „Other" (Sammelbecken für nicht klassifizierbare Sessions). */
export type ActivityTheme = ChessableTheme | 'Other';
export const ACTIVITY_THEMES: ActivityTheme[] = ['Opening', 'Middlegame', 'Endgame', 'Tactics', 'Other'];

/** Ein in der Chessable-History gruppierter Kurs inkl. ermitteltem Thema. */
export interface ChessableCourseSummary {
  courseId: string;
  courseName: string | null;
  totalSeconds: number;
  totalMoves: number;
  /** Abgeschlossene Linien (Varianten) — 0 bei Altbestand/alten Extension-Versionen. */
  totalLines: number;
  activityCount: number;
  lastActivityAt: string;
  /** Manuell zugeordnetes Thema (lowercase) oder null. */
  assignedTheme: string | null;
  /** Automatisch aus Repertoire abgeleitetes Thema (lowercase) oder null. */
  autoTheme: string | null;
  /** true, wenn ein Thema feststeht (manuell ODER automatisch). */
  isAssigned: boolean;
}

/** Vollständige Tagesreihe (ganze Historie) für die umschaltbare Perioden-Aufschlüsselung. */
export interface DailySeriesResponse {
  days: TrackerDay[];
}

export interface TrackerResponse {
  goal: TrainingGoal;
  days: TrackerDay[];
  /** Summe über das Fenster, nach Quelle. */
  breakdownBySource: SourceBreakdown;
  /** Summe über das Fenster, nach Thema. */
  breakdownByTheme: ThemeBreakdown;
}

/** Fortschritt der zeitbasierten Tages-Trainingszeit (gemeinsamer Topf). */
export interface CategoryProgress {
  targetMinutes: number;
  doneSeconds: number;
  met: boolean;
}

/** Wöchentliches Spielen-Ziel: Partien dieser Woche vs. Zielanzahl. */
export interface PlayProgress {
  targetGames: number;
  doneGames: number;
  met: boolean;
}

export interface TodayProgress {
  goal: TrainingGoal;
  /** Tageszeit-Ziel: heute trainierte Zeit (alle Quellen) vs. Zielminuten. */
  daily: CategoryProgress;
  bySource: SourceBreakdown;
  byTheme: ThemeBreakdown;
  play: PlayProgress;
  status: GoalStatus;
  weekDaysMet: number;
  weeklyDaysTarget: number;
}

@Injectable({ providedIn: 'root' })
export class TrainingGoalService {
  constructor(private http: HttpClient) {}

  /** Effektives Ziel des Users (persönlich > Gruppen-Vorlage > keins). */
  getGoal(): Observable<TrainingGoal> {
    return this.http.get<TrainingGoal>('/api/training-goals');
  }

  /** Persönlichen Override setzen/aktualisieren; gibt das neue effektive Ziel zurück. */
  saveGoal(input: TrainingGoalInput): Observable<TrainingGoal> {
    return this.http.put<TrainingGoal>('/api/training-goals', input);
  }

  /** Persönlichen Override entfernen → Rückfall auf die Gruppen-Vorlage (falls vorhanden). */
  deleteOverride(): Observable<TrainingGoal> {
    return this.http.delete<TrainingGoal>('/api/training-goals');
  }

  /** Heutiger Fortschritt je Kategorie + Wochenstand. */
  getToday(): Observable<TodayProgress> {
    return this.http.get<TodayProgress>('/api/training-goals/today');
  }

  /** Tagesreihe der letzten `weeks` Wochen für die Tracker-Heatmap. */
  getTracker(weeks = 27): Observable<TrackerResponse> {
    return this.http.get<TrackerResponse>('/api/training-goals/tracker', { params: new HttpParams().set('weeks', weeks) });
  }

  /** Vollständige Tagesreihe (ganze Historie) für die umschaltbare Perioden-Aufschlüsselung. */
  getDailySeries(): Observable<DailySeriesResponse> {
    return this.http.get<DailySeriesResponse>('/api/training-goals/daily-series');
  }

  /** Gespielte Rapid-/Classical-Partien (Lichess/chess.com) jetzt synchronisieren. Je Plattform höchstens alle
   *  5 min: kam der letzte Abruf gerade erst, antwortet der Server `synced: false` mit der Restzeit. */
  syncPlay(): Observable<{ synced: boolean; retryAfterSeconds?: number }> {
    return this.http.post<{ synced: boolean; retryAfterSeconds?: number }>('/api/training-goals/sync-play', {});
  }

  getOnlineGames(): Observable<OnlineGameSettings> {
    return this.http.get<OnlineGameSettings>('/api/training-goals/online-games');
  }

  setOnlineGames(count: boolean): Observable<OnlineGameSettings> {
    return this.http.put<OnlineGameSettings>('/api/training-goals/online-games', { count });
  }

  /** Eigene manuell eingetragene Offline-Aktivitäten (neueste zuerst). */
  listManual(): Observable<ManualActivity[]> {
    return this.http.get<ManualActivity[]>('/api/training-goals/manual');
  }

  /** Manuelle Offline-Aktivität anlegen. */
  addManual(input: ManualActivityInput): Observable<ManualActivity> {
    return this.http.post<ManualActivity>('/api/training-goals/manual', input);
  }

  /** Eigene manuelle Aktivität ändern. */
  updateManual(id: number, input: ManualActivityInput): Observable<ManualActivity> {
    return this.http.put<ManualActivity>(`/api/training-goals/manual/${id}`, input);
  }

  /** Eigene manuelle Aktivität löschen. */
  deleteManual(id: number): Observable<void> {
    return this.http.delete<void>(`/api/training-goals/manual/${id}`);
  }

  /** Chessable-Kurs-History (nach Kurs gruppiert); `unassignedOnly` filtert auf Kurse ohne Thema. */
  listChessableCourses(unassignedOnly = false): Observable<ChessableCourseSummary[]> {
    return this.http.get<ChessableCourseSummary[]>('/api/training-goals/chessable-courses',
      { params: new HttpParams().set('unassignedOnly', unassignedOnly) });
  }

  /** Einem Chessable-Kurs manuell ein Thema zuordnen. */
  setChessableCourseTheme(courseId: string, theme: ChessableTheme): Observable<void> {
    return this.http.put<void>(`/api/training-goals/chessable-courses/${encodeURIComponent(courseId)}`, { theme });
  }

  /** Manuelle Themen-Zuordnung eines Chessable-Kurses entfernen. */
  clearChessableCourseTheme(courseId: string): Observable<void> {
    return this.http.delete<void>(`/api/training-goals/chessable-courses/${encodeURIComponent(courseId)}`);
  }

  // ----- Aktivitäts-Vorlagen + Timer -------------------------------------

  /** Eigene Timer-Vorlagen (Schnellstart auf dem Dashboard). */
  listPresets(): Observable<ActivityPreset[]> {
    return this.http.get<ActivityPreset[]>('/api/training-goals/presets');
  }

  addPreset(input: ActivityPresetInput): Observable<ActivityPreset> {
    return this.http.post<ActivityPreset>('/api/training-goals/presets', input);
  }

  updatePreset(id: number, input: ActivityPresetInput): Observable<ActivityPreset> {
    return this.http.put<ActivityPreset>(`/api/training-goals/presets/${id}`, input);
  }

  deletePreset(id: number): Observable<void> {
    return this.http.delete<void>(`/api/training-goals/presets/${id}`);
  }

  /** Aktueller Timer des Users; 204 (null) wenn keiner läuft. */
  getTimer(): Observable<ActivityTimer | null> {
    return this.http.get<ActivityTimer>('/api/training-goals/timer', { observe: 'response' }).pipe(
      map(r => r.status === 204 ? null : r.body),
    );
  }

  /** Timer starten. Läuft schon einer, antwortet der Server 409 `{ message, timer }` — ersetzt wird nur mit
   *  `replace` (nach ausdrücklicher Rückfrage, F5-008). */
  startTimer(input: StartTimerInput, replace = false): Observable<ActivityTimer> {
    return this.http.post<ActivityTimer>('/api/training-goals/timer/start', input,
      replace ? { params: { replace: 'true' } } : {});
  }

  /** Stoppen — erzeugt einen ManualActivity-Eintrag; endedAt optional (ISO) für Backdating. */
  stopTimer(input: StopTimerInput = {}): Observable<ManualActivity> {
    return this.http.post<ManualActivity>('/api/training-goals/timer/stop', input);
  }

  /** Laufenden Timer verwerfen (ohne Eintrag). */
  discardTimer(): Observable<void> {
    return this.http.delete<void>('/api/training-goals/timer');
  }
}

/** Wiederverwendbare Vorlage für den Dashboard-Timer-Schnellstart. */
export interface ActivityPreset {
  id: number;
  label: string;
  /** Nur Minuten-Arten (alle außer OtbGame) sind gültig. */
  kind: ManualActivityKind;
  theme?: ActivityTheme | null;
}

export interface ActivityPresetInput {
  label: string;
  kind: ManualActivityKind;
  theme?: ActivityTheme | null;
}

/** Kind-Werte, die als Timer-Vorlage gültig sind (im Frontend + Backend übereinstimmend). */
export const TIMER_KINDS: ManualActivityKind[] = ['OfflinePuzzle', 'OfflineStudy', 'Coaching', 'Blitz', 'Rapid', 'Classical'];

/** Aktuell laufender Offline-Trainings-Timer. */
export interface ActivityTimer {
  label: string;
  kind: ManualActivityKind;
  theme?: ActivityTheme | null;
  /** UTC-ISO-String. */
  startedAt: string;
  /** Sekunden verstrichen laut Server im Moment des Abrufs. */
  elapsedSeconds: number;
}

export interface StartTimerInput {
  presetId?: number;
  label?: string;
  kind?: ManualActivityKind;
  theme?: ActivityTheme | null;
}

export interface StopTimerInput {
  /** UTC-ISO-String Startzeit (nach User-Anpassung im Dialog). Fehlt → Server-Startzeit bleibt. */
  startedAt?: string;
  /** UTC-ISO-String; fehlt oder in Zukunft → jetzt. Vor Start → 400. */
  endedAt?: string;
  note?: string;
  /** Thema-Override — überschreibt das Timer/Preset-Thema. */
  theme?: ActivityTheme | null;
}
