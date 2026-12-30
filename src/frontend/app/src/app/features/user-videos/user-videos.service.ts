import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { BehaviorSubject, Observable, Subject, distinctUntilChanged, map, of, shareReplay, skip, tap } from 'rxjs';
import { AuthService } from '../../core/auth.service';

/**
 * Video-Archiv („Meine Videos“): Videos gekaufter Kurs-Lektionen (chessly.com, Chessable), die der Nutzer mit der
 * Browser-Erweiterung RepCheck sichert. RookHub speichert sie privat — sie sieht das eigene Konto und, wer den Kurs bzw. das
 * Repertoire dazu geteilt bekommen hat (`shared`: nur ansehen, kein Löschen, kein Herunterladen).
 * Vertrag: `/api/user-videos` (Auth per JWT; Video und Untertitel per Ausweis `?t=`, weil `<video>`/`<track>` keinen
 * Header schicken).
 */
export type UserVideoSource = 'chessly' | 'chessable';

export interface UserVideoListItem {
  id: number;
  source: UserVideoSource | string;
  vimeoId: string | null;
  title: string | null;
  courseId: string | null;
  courseTitle: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
  chapterNo: number | null;
  lessonId: string | null;
  lessonTitle: string | null;
  lessonNo: number | null;
  durationSec: number | null;
  height: number | null;
  sizeBytes: number | null;
  subtitleLangs: string[];
  /** Wann gesichert; bei geteilten Videos null. */
  createdAt: string | null;
  /** Gehört einem anderen Konto und kommt aus einem geteilten Kurs/Repertoire. */
  shared?: boolean;
  /** Abspielstand des Kontos (1.187.0); fehlt/null = nie angefangen bzw. als ungesehen markiert. */
  progress?: UserVideoProgress | null;
}

/** Abspielstand (1.187.0): `watched` = einmal zu Ende bzw. zu ≥ 90 % angesehen, bleibt beim erneuten Ansehen. */
export interface UserVideoProgress {
  positionSec: number;
  durationSec: number;
  watched: boolean;
  watchedAt: string | null;
  updatedAt: string;
}

export interface UserVideoProgressInput {
  positionSec: number;
  durationSec?: number | null;
  ended?: boolean;
}

/** Ein geänderter Abspielstand (null = als ungesehen markiert) — Listen ziehen Häkchen und Balken nach. */
export interface UserVideoProgressChange {
  id: number;
  progress: UserVideoProgress | null;
}

export interface UserVideoMarker {
  id: number;
  title: string;
  /** null = Abschnitt ohne bekannte Zeitmarke (1.182.2) — wird ohne Zeit gezeigt, Klick springt nicht. */
  startSec: number | null;
  endSec: number | null;
}

export interface UserVideoDetail {
  video: UserVideoListItem;
  /** Klartext, Absätze durch Leerzeile; null, wenn es keins gibt. */
  transcript: string | null;
  markers: UserVideoMarker[];
}

export interface UserVideoSummary {
  /** Eigene Videos. */
  count: number;
  totalBytes: number;
  /** Videos aus geteilten Kursen. */
  sharedCount?: number;
}

/** So lange muss der Ausweis mindestens noch gelten (lange Lektion samt Spulen); er gilt 12 h. */
const TOKEN_MARGIN_MS = 3 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class UserVideosService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/user-videos';

  private token: { value: string; expiresAt: number } | null = null;
  private tokenRequest: Observable<string> | null = null;

  private readonly progressSubject = new Subject<UserVideoProgressChange>();
  /** Gespeicherte bzw. zurückgesetzte Abspielstände dieser Sitzung. */
  readonly progressChanged$ = this.progressSubject.asObservable();

  /** Anzahl sichtbarer Videos, eigene + geteilte (null = unbekannt) — steuert den Menüeintrag „Meine Videos“. */
  private readonly countSubject = new BehaviorSubject<number | null>(null);
  readonly count$ = this.countSubject.asObservable();

  constructor() {
    // Der Zähler gehört zu genau einem Konto, der Ausweis zu genau einer Anmeldung: nach einem Passwortwechsel (neues
    // Anmelde-Token) gilt der alte Ausweis beim Server nicht mehr.
    const user$ = inject(AuthService).currentUser$;
    user$?.pipe(map(u => u?.userId ?? null), distinctUntilChanged(), skip(1)).subscribe(() => this.countSubject.next(null));
    user$?.pipe(map(u => u ? `${u.userId} ${u.token}` : null), distinctUntilChanged(), skip(1)).subscribe(() => this.forgetToken());
  }

  list(filter: { source?: string | null; courseId?: string | null } = {}): Observable<UserVideoListItem[]> {
    let params = new HttpParams();
    if (filter.source) params = params.set('source', filter.source);
    if (filter.courseId) params = params.set('courseId', filter.courseId);
    return this.http.get<UserVideoListItem[]>(this.base, { params });
  }

  summary(): Observable<UserVideoSummary> {
    return this.http.get<UserVideoSummary>(`${this.base}/summary`).pipe(tap(s => this.countSubject.next(s.count + (s.sharedCount ?? 0))));
  }

  /** Zähler für das Menü einmal (je Anmeldung) laden; Fehler still — der Eintrag bleibt dann einfach weg. */
  refreshCount(): void {
    this.summary().subscribe({ error: () => { /* still: ohne Zähler kein Menüeintrag */ } });
  }

  /** Abgemeldet: Zähler vergessen. */
  resetCount(): void {
    this.countSubject.next(null);
  }

  forCourse(bookId: number): Observable<UserVideoListItem[]> {
    return this.http.get<UserVideoListItem[]>(`${this.base}/for-course/${bookId}`);
  }

  forRepertoire(repertoireId: number): Observable<UserVideoListItem[]> {
    return this.http.get<UserVideoListItem[]>(`${this.base}/for-repertoire/${repertoireId}`);
  }

  get(id: number): Observable<UserVideoDetail> {
    return this.http.get<UserVideoDetail>(`${this.base}/${id}`);
  }

  /** Abspielstand melden (Takt, Pause, Ende). */
  saveProgress(id: number, body: UserVideoProgressInput): Observable<UserVideoProgress> {
    return this.http.post<UserVideoProgress>(`${this.base}/${id}/progress`, body)
      .pipe(tap(progress => this.progressSubject.next({ id, progress })));
  }

  /**
   * Abspielstand beim Verlassen der Seite (pagehide, Tab im Hintergrund): `fetch` mit `keepalive` überlebt das Entladen,
   * der Ausweis `?t=` ersetzt den Header (der HttpClient-Weg samt Interceptor läuft dann nicht mehr sicher zu Ende).
   * Fehler still — der nächste Takt meldet erneut.
   */
  sendProgressOnLeave(id: number, token: string, body: UserVideoProgressInput): void {
    try {
      void fetch(`${this.base}/${id}/progress?t=${encodeURIComponent(token)}`, {
        method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).catch(() => { /* still, siehe oben */ });
    } catch { /* fetch fehlt/wirft synchron: still */ }
  }

  /** Als ungesehen markieren (Stand und Häkchen weg). */
  clearProgress(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}/progress`)
      .pipe(tap(() => this.progressSubject.next({ id, progress: null })));
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`).pipe(tap(() => {
      const c = this.countSubject.value;
      if (c != null) this.countSubject.next(Math.max(0, c - 1));
    }));
  }

  /**
   * Ausweis für `<video src>`/`<track src>` (`?t=`): einmal geholt, bis kurz vor Ablauf wiederverwendet; parallele
   * Anfragen teilen sich EINE Server-Anfrage (Muster `TrainingVideosService.accessToken`).
   */
  accessToken(): Observable<string> {
    if (this.token && this.token.expiresAt - Date.now() > TOKEN_MARGIN_MS) return of(this.token.value);
    if (!this.tokenRequest) {
      this.tokenRequest = this.http.get<{ token: string; expiresAt: string }>(`${this.base}/access-token`).pipe(
        map(r => {
          this.token = { value: r.token, expiresAt: Date.parse(r.expiresAt) };
          return r.token;
        }),
        tap({ finalize: () => { this.tokenRequest = null; } }),
        shareReplay(1),
      );
    }
    return this.tokenRequest;
  }

  /** Vergessen (z. B. nachdem das Video nicht lud) — der nächste Aufruf holt einen frischen. */
  forgetToken(): void {
    this.token = null;
    this.tokenRequest = null;
  }

  videoUrl(id: number, token: string): string {
    return `${this.base}/${id}/video?t=${encodeURIComponent(token)}`;
  }

  /** Als Anhang „Kurs – Kapitel – Lektion.mp4“ (Content-Disposition attachment, Bereichsanfragen bleiben). */
  downloadUrl(id: number, token: string): string {
    return `${this.videoUrl(id, token)}&download=1`;
  }

  subtitlesDownloadUrl(id: number, token: string): string {
    return `${this.subtitlesUrl(id, token)}&download=1`;
  }

  transcriptUrl(id: number, token: string): string {
    return `${this.base}/${id}/transcript?t=${encodeURIComponent(token)}`;
  }

  subtitlesUrl(id: number, token: string, lang?: string | null): string {
    const l = lang ? `&lang=${encodeURIComponent(lang)}` : '';
    return `${this.base}/${id}/subtitles?t=${encodeURIComponent(token)}${l}`;
  }
}
