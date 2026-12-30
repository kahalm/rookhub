import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpInterceptorFn } from '@angular/common/http';
import { NavigationEnd, Router } from '@angular/router';
import { Observable, catchError, map, of, shareReplay, switchMap } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { UI_PREFS_APPLIED_EVENT } from '@rh/core/ui-prefs-sync';

/**
 * LeagueHub für mehrere Vereine (0.698.0): der Verein, in dem das Konto gerade arbeitet. Der Server kennt ihn über `?club=`
 * (Haupt-CLAUDE.md „LeagueHub — Vereine als Mandanten"); diese Seite holt die Vereine des Kontos EINMAL (`GET /api/league/me`),
 * merkt die Wahl im localStorage (`lh-club`) und hängt sie per {@link leagueClubInterceptor} an jeden LeagueHub-Aufruf.
 * Auf den Teilen-Seiten ohne Anmeldung gilt der Verein des Links (`shareClub`, aus der Antwort von `GET /api/league/s/{token}`).
 */

export interface LeagueClubInfo {
  id: number;
  name: string;
  /** Unter diesem Namen erscheint ein anonymisierter Spieler des Vereins („Schwaz", „Weilheim"). */
  anonName: string;
  /** Wie die Mannschaften des Vereins beginnen („Schwaz", „SK Weilheim"). */
  teamPrefix?: string;
  /** `tirol` = chess-results, `bayern` = Ligamanager + Schachkreis Zugspitze (seit 0.704.0; vorher `source`). */
  region?: string | null;
}

/** `GET /api/league/me`. */
export interface LeagueMe {
  clubs: LeagueClubInfo[];
  current: number | null;
}

export const CLUB_STORAGE_KEY = 'lh-club';

/** Welcher Verein gilt: der gemerkte (wenn das Konto noch dazugehört), sonst der des Servers, sonst der erste. */
export function pickClub(me: LeagueMe, remembered: number | null): LeagueClubInfo | null {
  return me.clubs.find(c => c.id === remembered) ?? me.clubs.find(c => c.id === me.current) ?? me.clubs[0] ?? null;
}

/** Vereinsform am Namensanfang (österreichische Ligen) — SPIEGEL von `LeagueNames.WithoutClubForm` (1.071.0). */
const CLUB_FORM = /^(?:union|sk|sv|sc|sg|spg\.?|askö|tsv|usv|schachklub|schachclub|schachverein)\s+(?=\S)/i;

/** SPIEGEL von `LeagueClub.OwnsTeam`: Mannschaft = Anfang oder beginnt mit Anfang + Leerzeichen/„/" (ohne Groß/klein).
 *  In Österreich (`region` „tirol", 1.071.0; „oberoesterreich", 1.072.0 — `AUSTRIAN_REGIONS`) zählt die Vereinsform am Anfang nicht: „Union Hartkirchen 1" und
 *  „Hartkirchen 4" gehören beide zu „Hartkirchen". In Bayern schon („TSV Weilheim" ist nicht „SK Weilheim"). */
/** Österreichische Regionen — SPIEGEL von `LeagueRegions.IsAustria` (1.072.0). */
export const AUSTRIAN_REGIONS: readonly string[] = ['tirol', 'oberoesterreich'];

export function ownsTeam(prefix: string | null | undefined, team: string | null | undefined, region?: string | null): boolean {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  const p = clean(prefix ?? '').toLowerCase();
  const t = clean(team ?? '').replace(/[/\- ]+$/, '').toLowerCase();
  const starts = (a: string, b: string) => b.length > 0 && (a === b || a.startsWith(b + ' ') || a.startsWith(b + '/'));
  if (starts(t, p)) return true;
  return AUSTRIAN_REGIONS.includes(region ?? 'tirol') && t.length > 0 && starts(t.replace(CLUB_FORM, ''), p.replace(CLUB_FORM, ''));
}

/** Braucht dieser Aufruf den Verein? Alle LeagueHub-Endpunkte außer `/me` und den Teilen-Links (`/s/…`, Verein des Links). */
export function needsClub(url: string): boolean {
  const path = url.split('?')[0].replace(/^https?:\/\/[^/]+/, '');
  return path.startsWith('/api/league/') && !path.startsWith('/api/league/s/') && !path.startsWith('/api/league/s-game/') && path !== '/api/league/me';
}

function readRemembered(): number | null {
  try {
    const v = Number(localStorage.getItem(CLUB_STORAGE_KEY));
    return Number.isInteger(v) && v > 0 ? v : null;
  } catch { return null; }
}

function remember(id: number): void {
  try { localStorage.setItem(CLUB_STORAGE_KEY, String(id)); } catch { /* ohne Speicher: nur für diese Seite */ }
}

@Injectable({ providedIn: 'root' })
export class ClubContextService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** Die Vereine des angemeldeten Kontos (Admin: alle). */
  readonly clubs = signal<LeagueClubInfo[]>([]);
  /** Der gewählte Verein des angemeldeten Kontos. */
  readonly current = signal<LeagueClubInfo | null>(null);
  /** Der Verein eines Teilen-Links (Seiten unter `/s/:token`) — schlägt den angemeldeten. */
  readonly shareClub = signal<LeagueClubInfo | null>(null);
  /** `/api/league/me` ist beantwortet (auch: ohne Verein). */
  readonly loaded = signal(false);

  readonly club = computed(() => this.shareClub() ?? this.current());
  /** Der Ersatzname anonymisierter Spieler — bis der Verein da ist, neutral. */
  readonly anonName = computed(() => this.club()?.anonName ?? 'Verein');
  readonly clubName = computed(() => this.club()?.name ?? 'dem Verein');

  private pending: Observable<number | null> | null = null;
  private pendingFor: number | null = null;

  constructor() {
    // Codereview F4-005: der Verein eines Teilen-Links blieb nach dem Verlassen der /s/-Seiten für alle Seiten stehen —
    // Texte wie „Spieler von X werden durch „Y“ ersetzt“ nannten den fremden Verein, der Server ersetzte die des eigenen.
    inject(Router, { optional: true })?.events.subscribe(e => {
      if (e instanceof NavigationEnd && !/^\/s\//.test(e.urlAfterRedirects)) this.leaveShare();
    });
    // Der gewählte Verein wandert im Profil mit (uiPrefs, 1.018.0): kommt er erst nach dem Laden der Vereine (direkt nach
    // dem Anmelden auf einem neuen Gerät oder nach dem Abmelden), hier nachziehen statt bei der Vorgabe zu bleiben.
    if (typeof window !== 'undefined') {
      const onApplied = (e: Event) => {
        if (!(e as CustomEvent<string[]>).detail?.includes(CLUB_STORAGE_KEY)) return;
        const id = readRemembered();
        const club = id != null ? this.clubs().find(c => c.id === id) : undefined;
        if (!club || club.id === this.current()?.id) return;
        this.current.set(club);
        // Die Seite hat schon die Daten des Vorgabevereins geladen (Listen, Entwürfe, Formulare) — wie beim
        // Vereinswechsel im Menü neu laden, sonst sähe man den falschen Verein. Kein Kreislauf: nach dem Neuladen
        // steht der Verein schon am Gerät; die Profilantwort (sie kommt bei jedem Laden der Seite) ändert ihn dann nicht
        // mehr, und das Ereignis meldet nur geänderte Schlüssel.
        this.reloadPage();
      };
      window.addEventListener(UI_PREFS_APPLIED_EVENT, onApplied);
      inject(DestroyRef).onDestroy(() => window.removeEventListener(UI_PREFS_APPLIED_EVENT, onApplied));
    }
  }

  /** Eigene Methode, damit die Specs sie ersetzen können. */
  reloadPage(): void {
    window.location.reload();
  }

  /** Die Vereine des Kontos laden (einmal je Konto) → die Id des gewählten Vereins, ohne Anmeldung/Verein `null`. */
  ensure(): Observable<number | null> {
    const uid = this.auth.currentUser?.userId ?? null;
    if (uid == null) return of(null);
    if (this.pending && this.pendingFor === uid) return this.pending;
    this.pendingFor = uid;
    this.pending = this.http.get<LeagueMe>('/api/league/me').pipe(
      map(me => {
        // gemerkt, sonst der bisher gewählte (reload nach der Vereinsverwaltung), sonst die Vorgabe des Servers
        const pick = pickClub(me, readRemembered() ?? this.current()?.id ?? null);
        this.clubs.set(me.clubs ?? []);
        this.current.set(pick);
        this.loaded.set(true);
        return pick?.id ?? null;
      }),
      catchError(() => {
        // beim nächsten Aufruf neu fragen (Netz weg, Server neu gestartet) — bis dahin ohne Verein, der Server wählt selbst
        this.pending = null;
        this.loaded.set(true);
        return of(null);
      }),
      shareReplay(1),
    );
    return this.pending;
  }

  /** Die Vereine neu holen (nach Anlegen/Ändern/Zuordnen in `/vereine`, 0.700.0): der Umschalter kennt dann den neuen Verein.
   *  Der gewählte Verein bleibt, solange das Konto noch dazugehört. */
  reload(): Observable<number | null> {
    this.pending = null;
    this.pendingFor = null;
    return this.ensure();
  }

  /** Verein wechseln (Umschalter im Kopf): gemerkt; die Seite lädt danach neu, damit nichts vom alten Verein stehen bleibt. */
  select(id: number): void {
    const club = this.clubs().find(c => c.id === id);
    if (!club) return;
    remember(id);
    this.current.set(club);
  }

  /** Teilen-Seiten: der Verein des Links (aus `GET /api/league/s/{token}` → `club`). */
  useShareClub(club: LeagueClubInfo | null | undefined): void {
    this.shareClub.set(club ?? null);
  }

  private shareFor: string | null = null;

  /** Teilen-Seiten verlassen: wieder der Verein des Kontos. */
  leaveShare(): void {
    this.shareClub.set(null);
    this.shareFor = null;
  }

  /** Teilen-Seiten ohne eigene Begegnungs-Abfrage (Hochladen, Formular): den Verein des Links einmal holen. */
  useShare(token: string): void {
    if (this.shareFor === token) return;
    this.shareFor = token;
    this.http.get<{ club?: LeagueClubInfo | null }>(`/api/league/s/${encodeURIComponent(token)}`).subscribe({
      next: r => this.shareClub.set(r?.club ?? null),
      error: () => { this.shareFor = null; },   // abgelaufener Link: die Seite sagt es selbst
    });
  }
}

/** Hängt `?club=` an jeden LeagueHub-Aufruf, der einen Verein braucht (wartet einmal auf `/api/league/me`). */
export const leagueClubInterceptor: HttpInterceptorFn = (req, next) => {
  if (!needsClub(req.url) || req.params.has('club')) return next(req);
  const ctx = inject(ClubContextService);
  return ctx.ensure().pipe(switchMap(id => next(id == null ? req : req.clone({ setParams: { club: String(id) } }))));
};
