import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { BehaviorSubject, Observable, distinctUntilChanged, map, of, shareReplay, skip, tap } from 'rxjs';
import { AuthService } from '../../core/auth.service';

/**
 * Video-Archiv („Meine Videos“): Videos gekaufter Kurs-Lektionen (chessly.com, Chessable), die der Nutzer mit der
 * Browser-Erweiterung RepCheck sichert. RookHub speichert sie privat — nur das hochladende Konto sieht sie.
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
  createdAt: string;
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
  count: number;
  totalBytes: number;
}

/** So lange muss der Ausweis mindestens noch gelten (lange Lektion samt Spulen); er gilt 12 h. */
const TOKEN_MARGIN_MS = 3 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class UserVideosService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/user-videos';

  private token: { value: string; expiresAt: number } | null = null;
  private tokenRequest: Observable<string> | null = null;

  /** Anzahl eigener Videos (null = unbekannt) — steuert den Menüeintrag „Meine Videos“. */
  private readonly countSubject = new BehaviorSubject<number | null>(null);
  readonly count$ = this.countSubject.asObservable();

  constructor() {
    // Ausweis und Zähler gehören zu genau einem Konto: bei An-/Abmelden oder Kontowechsel vergessen.
    inject(AuthService).currentUser$?.pipe(map(u => u?.userId ?? null), distinctUntilChanged(), skip(1))
      .subscribe(() => { this.forgetToken(); this.countSubject.next(null); });
  }

  list(filter: { source?: string | null; courseId?: string | null } = {}): Observable<UserVideoListItem[]> {
    let params = new HttpParams();
    if (filter.source) params = params.set('source', filter.source);
    if (filter.courseId) params = params.set('courseId', filter.courseId);
    return this.http.get<UserVideoListItem[]>(this.base, { params });
  }

  summary(): Observable<UserVideoSummary> {
    return this.http.get<UserVideoSummary>(`${this.base}/summary`).pipe(tap(s => this.countSubject.next(s.count)));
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
