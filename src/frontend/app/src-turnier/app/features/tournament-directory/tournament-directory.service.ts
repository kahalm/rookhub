import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  DirectoryCalendarDay, DirectoryCalendarMonth, DirectoryCalendarResponse, DirectoryEntry, DirectoryFilter, DirectoryMapResponse,
  DirectoryPage, DirectoryReport, GeoPlaceSuggestion,
} from './tournament-directory.model';

/**
 * HTTP-Zugriff aufs Turnierverzeichnis. Alle drei Ansichten (Liste, Karte, Kalender) teilen sich
 * denselben Filter — deshalb baut `toParams` die Query zentral: sonst driften die Ansichten
 * auseinander und zeigen bei identischer Filterleiste unterschiedliche Turniere.
 */
@Injectable({ providedIn: 'root' })
export class TournamentDirectoryService {
  constructor(private http: HttpClient) {}

  /** `skip`: Folgeseite ab genau so vielen Einträgen (statt `(page - 1) * pageSize`) — die Liste schickt die Zahl der
   *  geladenen, damit ausgeblendete Turniere das Fenster nicht verschieben (F4-011). */
  search(filter: DirectoryFilter, page = 1, pageSize = 50, skip?: number): Observable<DirectoryPage> {
    let params = this.toParams(filter).set('page', page).set('pageSize', pageSize);
    if (skip != null) params = params.set('skip', skip);
    return this.http.get<DirectoryPage>('/api/tournament-directory', { params });
  }

  /**
   * Kartenmarker im Ausschnitt, samt `truncated`, wenn der Server kappen musste (dann fehlen die
   * spaetesten Turniere). Die alte Antwortform — eine nackte Liste — wird weiter gelesen: kommt
   * die Turnierseite vor der API heraus, zeigt die Karte ihre Marker wie bisher (nur ohne Hinweis).
   */
  map(filter: DirectoryFilter, bbox: string, limit = 2000): Observable<DirectoryMapResponse> {
    // Der Umkreis geht NICHT mit: die Karte zeigt, was im sichtbaren Ausschnitt liegt.
    const { lat, lon, radiusKm, ...rest } = filter;
    const params = this.toParams(rest as DirectoryFilter).set('bbox', bbox).set('limit', limit);
    return this.http.get<DirectoryMapResponse | DirectoryEntry[] | null>('/api/tournament-directory/map', { params })
      .pipe(map(res => Array.isArray(res)
        ? { items: res, truncated: false }
        : { items: res?.items ?? [], truncated: res?.truncated === true }));
  }

  calendar(filter: DirectoryFilter, year: number, month: number): Observable<DirectoryCalendarMonth> {
    // Jahr und Monat bestimmen den Zeitraum — from/to aus der Filterleiste wären hier widersprüchlich.
    const { from, to, ...rest } = filter;
    const params = this.toParams(rest as DirectoryFilter).set('year', year).set('month', month);
    return this.http.get<DirectoryCalendarResponse>('/api/tournament-directory/calendar', { params })
      .pipe(map(res => ({ days: expandCalendar(res), truncated: res.truncated === true })));
  }

  get(id: string): Observable<DirectoryEntry> {
    return this.http.get<DirectoryEntry>(`/api/tournament-directory/${id}`);
  }

  /**
   * Der naechstgelegene Ort zu Koordinaten — die Umkehrung der Ortssuche. Gebraucht fuer den
   * Browser-Standort: der liefert Koordinaten, im Ortsfeld soll aber ein NAME stehen. `null`
   * heisst „kein Ort im Lexikon in Reichweite" (Server: 204) — die Koordinaten gelten trotzdem.
   */
  nearestPlace(lat: number, lon: number): Observable<GeoPlaceSuggestion | null> {
    return this.http.get<GeoPlaceSuggestion>('/api/tournament-directory/places/nearest',
      { params: new HttpParams().set('lat', lat).set('lon', lon), observe: 'response' })
      .pipe(map(res => res.body ?? null));
  }

  /**
   * Ein Turnier fuer sich ausblenden bzw. wieder zeigen. Idempotent auf beiden Seiten — zweimal
   * ausblenden ist dasselbe wie einmal.
   */
  setIgnored(id: string, ignored: boolean): Observable<void> {
    const url = `/api/tournament-directory/${id}/ignore`;
    return ignored ? this.http.post<void>(url, {}) : this.http.delete<void>(url);
  }

  /** „Falsches Event melden" — alle Felder freiwillig, auch der Text. */
  report(id: string, report: DirectoryReport): Observable<void> {
    return this.http.post<void>(`/api/tournament-directory/${id}/report`, report);
  }

  /** „Mein Turnier fehlt" — der Link ist Pflicht, er ist der verwertbare Teil. */
  suggestSource(link: string, message: string | null): Observable<void> {
    return this.http.post<void>('/api/tournament-directory/suggest-source', { link, message });
  }

  places(term: string): Observable<GeoPlaceSuggestion[]> {
    return this.http.get<GeoPlaceSuggestion[]>('/api/tournament-directory/places',
      { params: new HttpParams().set('q', term) });
  }

  private toParams(filter: Partial<DirectoryFilter>): HttpParams {
    let params = new HttpParams();
    if (filter.from) params = params.set('from', filter.from);
    if (filter.to) params = params.set('to', filter.to);
    if (filter.lat != null && filter.lon != null && filter.radiusKm) {
      params = params.set('lat', filter.lat).set('lon', filter.lon).set('radiusKm', filter.radiusKm);
    }
    if (filter.federation) params = params.set('fed', filter.federation);
    if (filter.speed) params = params.set('speed', filter.speed);
    if (filter.text) params = params.set('q', filter.text);
    if (filter.weekendOnly) params = params.set('weekendOnly', true);
    if (filter.minPlayers) params = params.set('minPlayers', filter.minPlayers);
    if (filter.profileId) params = params.set('profileId', filter.profileId);
    // Kommagetrennt, wie der Server sie erwartet — leere Listen gar nicht senden, sonst
    // beantwortet ein `kinds=` die Frage „welche Arten" mit „keine".
    if (filter.kinds?.length) params = params.set('kinds', filter.kinds.join(','));
    if (filter.ageGroups?.length) params = params.set('ageGroups', filter.ageGroups.join(','));
    if (filter.genders?.length) params = params.set('genders', filter.genders.join(','));
    if (filter.adultsOnly) params = params.set('adultsOnly', true);
    if (filter.hideLeagues) params = params.set('hideLeagues', true);
    if (filter.includeIgnored) params = params.set('includeIgnored', true);
    if (filter.includeImplausible) params = params.set('includeImplausible', true);
    return params;
  }
}

/**
 * Setzt den Monat wieder zu Tagen mit Turnieren zusammen. Dasselbe Turnier steht an mehreren Tagen
 * als DASSELBE Objekt — die Ansicht vergleicht Eintraege ueber ihre `id`, aber Kopien waeren
 * genau die Verschwendung, die auf der Leitung gerade abgeschafft wurde. Eine Nummer ohne
 * Beschreibung wird uebergangen statt als Luecke gerendert.
 */
export function expandCalendar(res: DirectoryCalendarResponse): DirectoryCalendarDay[] {
  const byId = new Map((res.tournaments ?? []).map(t => [t.id, t]));
  return (res.days ?? []).map(day => ({
    date: day.date,
    items: (day.ids ?? [])
      .map(id => byId.get(id))
      .filter((e): e is DirectoryEntry => e !== undefined),
  }));
}
