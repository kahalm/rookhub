import type { ChessableMisses } from './repertoire-trainer-misses.util';
import { DestroyRef, Injectable, Injector, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import { isTransientHttpStatus, OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { RepertoireService } from '../../core/repertoire.service';
import type { RepertoireDecisions } from './decisions/repertoire-decisions';
import type { LineOrder } from './repertoire-line-order';
import { ChapterColorChoice, readChapterChoices, setChapterColorSink } from '../../shared/repertoire/repertoire-color.util';

/** Ein Intervall-Eintrag der 9-Stufen-Leiter. */
export interface SrLevel {
  value: number;
  unit: 'h' | 'd' | 'w' | 'mo';
}

/** SR-Zustand EINER Repertoire-Linie (Server). Kein Eintrag = noch nicht gelernt (nicht im Pool). */
export interface LineStateDto {
  lineKey: string;
  level: number;
  reps: number;
  lapses: number;
  dueAt: string;            // ISO
  lastReviewedAt: string | null;
  inPool: boolean;
  paused: boolean;
  /** Niedrigste Stufe und früheste Fälligkeit ihrer Stellungen; fehlt = es gilt der Stand der Linie. */
  positionLevel?: number | null;
  positionDueAt?: string | null;
}

/** Lernstand einer Stellung samt eigenem Zug (UCI), über alle Repertoires. */
export interface PositionStateDto { fen: string; move: string; level: number; dueAt: string }

/** Ein eigener Zug der geübten Linie; `level`/`dueAt` = bisheriger Stand, falls der Server noch keinen hat. */
export interface PositionReview {
  fen: string;
  after: string;
  move: string;
  result: 'correct' | 'hinted' | 'wrong' | 'keep';
  level: number;
  dueAt?: string;
}

/** Effektive SR-Konfiguration eines Repertoires + beide bearbeitbaren Ebenen. */
export interface SrConfigDto {
  effective: SrLevel[];
  user: SrLevel[];
  repertoire: SrLevel[] | null;
  source: 'repertoire' | 'user' | 'default';
  /** Reihenfolge der Linien im Trainer, die der Nutzer für dieses Repertoire gewählt hat (`LineOrder`, 0.996.0);
   *  `null`/fehlend = nichts gewählt → `effectiveLineOrder` (Vorgabe bzw. alter Geräte-Schalter). */
  lineOrder?: string | null;
  /** Das Repertoire hat einen gespeicherten Gegner („Prep: …") — nur dann steht „Nach dem Gegner" (`opponent`) zur Wahl. */
  hasOpponent?: boolean;
  /** Eigene Trainingsfarben je Kapitel im Konto (1.020.2); `null` = keine. */
  chapterColors?: Record<string, string> | null;
  /** Kapitel, die beim Lernen ausgelassen werden; `null`/fehlend = keine. */
  skippedChapters?: string[] | null;
  /** Entscheidungen zwischen mehreren eigenen Zügen; `null`/fehlend = keine. */
  decisions?: RepertoireDecisions | null;
  /** Vom Besitzer festgelegte Farbe des Repertoires, `null` = automatisch. */
  repertoireColor?: 'w' | 'b' | null;
}

export interface LineReviewRequest {
  lineKey: string;
  label: string;
  correct: boolean;
  /** Fehlerfrei, aber mit Tipp: die Karte rückt nicht vor (0.886.0). */
  hinted?: boolean;
  /** Alle eigenen Züge der Linie mit ihrem Urteil. */
  positions?: PositionReview[];
}

/** Gegner eines „Prep: …"-Trainings-Repertoires (Server `RepertoireOpponentDto`): `opponent` wie `?opponent=` des Trainers,
 *  `name` für „in den Partien von …", `color` = MEINE Farbe, `params` = Filter (`TRAINER_PASS_THROUGH`). */
export interface RepertoireOpponent {
  opponent: string;
  name: string | null;
  color: 'w' | 'b' | null;
  params: Record<string, string>;
}

export interface RepertoireMeta {
  name: string | null;
  opponent: RepertoireOpponent | null;
  isOwner?: boolean;
}

const chapterColorsUrl = (repertoireId: number) => `/api/repertoires/${repertoireId}/training/chapter-colors`;

@Injectable({ providedIn: 'root' })
export class RepertoireTrainingService {
  private readonly repertoires = inject(RepertoireService);
  private readonly injector = inject(Injector);

  constructor(private http: HttpClient) {
    // Kapitelfarben (1.020.2): jede Festlegung am Gerät geht auch ins Konto; ist der Server gerade nicht erreichbar, über die
    // Offline-Warteschlange (jeder PUT trägt nur seine Kapitel, also alle behalten). Lehnt er ab, erfährt es, wer selbst gewählt hat.
    setChapterColorSink((repId, colors, byUser) => this.saveChapterColors(repId, colors, byUser),
      repId => this.injector.get(OfflineQueueService).has('PUT', chapterColorsUrl(repId)));
    // Der Empfänger ist modulweit: ohne Abmelden riefe er nach dem Abbau (Specs) einen zerstörten Injector.
    inject(DestroyRef).onDestroy(() => setChapterColorSink(null));
  }

  private saveChapterColors(repId: number, colors: Record<string, ChapterColorChoice>, byUser: boolean): void {
    const queue = this.injector.get(OfflineQueueService), url = chapterColorsUrl(repId);
    // Wartet schon etwas, dahinter anstellen — sonst überschriebe die ältere Wahl beim Nachsenden die neue.
    if (queue.has('PUT', url)) { queue.enqueue('PUT', url, { colors }); return; }
    this.setChapterColors(repId, colors).subscribe({
      error: (err: HttpErrorResponse) => {
        if (!isTransientHttpStatus(err.status)) { if (byUser) this.reportColorNotSaved(); return; }
        // Bis zur Antwort kann neu gewählt worden sein: nachgesendet wird die jetzige Wahl dieser Kapitel.
        const now = readChapterChoices(repId);
        queue.enqueue('PUT', url, { colors: Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, now[k] ?? v])) });
      },
    });
  }

  private reportColorNotSaved(): void {
    // Erst im Fehlerfall geholt: der Dienst selbst braucht weder Snackbar noch Übersetzung.
    this.injector.get(SnackbarService).warn(this.injector.get(TranslateService).instant('repertoire.lines.color.saveFailed'));
  }

  /** Eigene Trainingsfarben je Kapitel ins Konto (zusammengeführt mit den gespeicherten). */
  setChapterColors(repertoireId: number, colors: Record<string, ChapterColorChoice>): Observable<void> {
    return this.http.put<void>(chapterColorsUrl(repertoireId), { colors });
  }

  /** Kombiniertes Repertoire-PGN (alle Dateien) — derselbe Abruf wie `RepertoireService.getPgnText` (Codereview F3-024). */
  getPgn(repertoireId: number): Observable<string> {
    return this.repertoires.getPgnText(repertoireId);
  }

  /** Nur der Name des Repertoires (Kopf des Trainers, d3-rk-trainer-leer-zwei-aktionen). */
  getRepertoireName(repertoireId: number): Observable<string | null> {
    return this.getRepertoireMeta(repertoireId).pipe(map(r => r.name));
  }

  /** Name + gespeicherter Gegner eines „Prep: …"-Repertoires (0.894.0) aus `GET /api/repertoires/{id}` — EIN Abruf für den Trainer. */
  getRepertoireMeta(repertoireId: number): Observable<RepertoireMeta> {
    return this.http.get<{ name?: string | null; opponent?: RepertoireOpponent | null; isOwner?: boolean }>(`/api/repertoires/${repertoireId}`)
      .pipe(map(r => ({ name: r?.name?.trim() || null, opponent: r?.opponent ?? null, isOwner: r?.isOwner })));
  }

  /** SR-Zustände aller (schon gelernten/pausierten) Linien. */
  /** Als Flashcard markierte Linien-Schlüssel des Users in diesem Repertoire. */
  getFlashcardMarks(repertoireId: number): Observable<{ lineKeys: string[] }> {
    return this.http.get<{ lineKeys: string[] }>(`/api/repertoires/${repertoireId}/flashcards`);
  }

  /** Setzt/entfernt die persistente Flashcard-Markierung einer Repertoire-Linie. */
  setFlashcardMark(repertoireId: number, lineKey: string, marked: boolean): Observable<{ marked: boolean }> {
    const url = `/api/repertoires/${repertoireId}/flashcards/${encodeURIComponent(lineKey)}`;
    return marked ? this.http.post<{ marked: boolean }>(url, {}) : this.http.delete<{ marked: boolean }>(url);
  }

  getLineStates(repertoireId: number): Observable<LineStateDto[]> {
    return this.http.get<LineStateDto[]>(`/api/repertoires/${repertoireId}/training/lines`);
  }

  /** Lernstand je Stellung und eigenem Zug, soweit dieses Repertoire sie enthält. */
  getPositionStates(repertoireId: number): Observable<PositionStateDto[]> {
    return this.http.get<PositionStateDto[]>(`/api/repertoires/${repertoireId}/training/positions`);
  }

  /** Diese Linien in der Übersicht nach ihren Stellungen zählen: jede hat einen Stand. */
  countByPosition(repertoireId: number, lineKeys: string[]): Observable<unknown> {
    return this.http.post(`/api/repertoires/${repertoireId}/training/by-position`, { lineKeys });
  }

  /** Anderes eigenes Repertoire, das diesen Zug vorsieht (`fen` davor, `after` danach). */
  getMoveElsewhere(repertoireId: number, fen: string, after: string): Observable<{ name: string | null }> {
    return this.http.get<{ name: string | null }>(`/api/repertoires/${repertoireId}/training/move-elsewhere`, { params: { fen, after } });
  }

  /** Chessable-Fehler je Linie (oid → Zeile/Farbe/Anzahl/zuletzt) aus den Extension-Mitschnitten — EIN Aufruf je Repertoire (0.886.0). */
  getChessableMisses(repertoireId: number): Observable<ChessableMisses> {
    return this.http.get<ChessableMisses>(`/api/repertoires/${repertoireId}/training/chessable-misses`);
  }

  /** Ergebnis einer geübten Linie melden (richtig → +1 Stufe, falsch → Stufe 1, richtig mit Tipp → Stufe bleibt). */
  reviewLine(repertoireId: number, req: LineReviewRequest): Observable<LineStateDto> {
    return this.http.post<LineStateDto>(`/api/repertoires/${repertoireId}/training/line-review`, req);
  }

  /** Nimmt Linien in den Übungspool auf (Learn/manuell; Kapitel/Kurs = deren Schlüssel). */
  promote(repertoireId: number, lineKeys: string[], learned = false): Observable<{ affected: number }> {
    return this.http.post<{ affected: number }>(`/api/repertoires/${repertoireId}/training/promote`, { lineKeys, ...(learned && { learned }) });
  }

  /** Pausiert/aktiviert Linien (Kapitel = alle seine Schlüssel) — pausierte fallen aus dem Pool. */
  setPaused(repertoireId: number, lineKeys: string[], paused: boolean): Observable<{ affected: number }> {
    return this.http.post<{ affected: number }>(`/api/repertoires/${repertoireId}/training/pause`, { lineKeys, paused });
  }

  /** Macht Pool-Linien sofort fällig + hebt Pause auf (leere Liste = ganzer Kurs). */
  makeDue(repertoireId: number, lineKeys: string[]): Observable<{ affected: number }> {
    return this.http.post<{ affected: number }>(`/api/repertoires/${repertoireId}/training/make-due`, { lineKeys });
  }

  /** Effektive Intervall-Konfiguration dieses Repertoires (+ globale & Override-Ebene). */
  getConfig(repertoireId: number): Observable<SrConfigDto> {
    return this.http.get<SrConfigDto>(`/api/repertoires/${repertoireId}/training/config`);
  }

  /** Reihenfolge der Linien im Trainer für diesen Nutzer und dieses Repertoire speichern (0.996.0; auch für ein
   *  geteiltes fremdes Repertoire — jeder hat seine eigene). 400 bei einem Wert außerhalb von `LINE_ORDERS`. */
  setLineOrder(repertoireId: number, order: LineOrder): Observable<void> {
    return this.http.put<void>(`/api/repertoires/${repertoireId}/training/line-order`, { order });
  }

  /** Kapitel, die der Trainer beim Lernen auslässt (ersetzt die Liste; leer = alle lernen). */
  setSkippedChapters(repertoireId: number, chapters: string[]): Observable<void> {
    return this.http.put<void>(`/api/repertoires/${repertoireId}/training/skipped-chapters`, { chapters });
  }

  /** Entscheidungen zwischen mehreren eigenen Zügen (ersetzt die gespeicherten). */
  setDecisions(repertoireId: number, decisions: RepertoireDecisions): Observable<void> {
    return this.http.put<void>(`/api/repertoires/${repertoireId}/training/decisions`, decisions);
  }

  /** Nur diese Stellungen ändern (`null` = wieder offen), die übrigen Entscheidungen bleiben. */
  patchDecisions(repertoireId: number, choices: Record<string, string | null>): Observable<void> {
    return this.http.patch<void>(`/api/repertoires/${repertoireId}/training/decisions`, { choices });
  }

  /** Alle eigenen Entscheidungen, je Repertoire-Id. */
  getAllDecisions(): Observable<Record<number, RepertoireDecisions>> {
    return this.http.get<Record<number, RepertoireDecisions>>('/api/repertoires/training/decisions');
  }

  /** Pro-Repertoire-Override setzen (levels=null → Override löschen = globale Defaults). */
  setRepertoireConfig(repertoireId: number, levels: SrLevel[] | null): Observable<void> {
    return this.http.put<void>(`/api/repertoires/${repertoireId}/training/config`, { levels });
  }

  /** Globale Nutzer-Intervalle der 9 Stufen. */
  getUserConfig(): Observable<SrLevel[]> {
    return this.http.get<SrLevel[]>(`/api/repertoires/training/sr-config`);
  }

  /** Globale Nutzer-Intervalle setzen (levels=null → auf Defaults zurücksetzen). */
  setUserConfig(levels: SrLevel[] | null): Observable<void> {
    return this.http.put<void>(`/api/repertoires/training/sr-config`, { levels });
  }

  /** Löscht alle Linien-SR-Zustände des Users für dieses Repertoire (frischer Trainings-Start). */
  reset(repertoireId: number): Observable<{ deleted: number }> {
    return this.http.delete<{ deleted: number }>(`/api/repertoires/${repertoireId}/training/reset`);
  }

  /** Löscht die SR-Zustände nur dieser Linien (Kapitel zurücksetzen). Leere Liste = 400, nie „ganzer Kurs". */
  resetLines(repertoireId: number, lineKeys: string[]): Observable<{ deleted: number }> {
    return this.http.post<{ deleted: number }>(`/api/repertoires/${repertoireId}/training/reset-lines`, { lineKeys });
  }
}
