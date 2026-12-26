import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, map } from 'rxjs';
import { filterParams } from '@lh/core/league-api.service';
import { TrainingLines, TrainingLinesQuery, TrainingRepertoireResult, trainingLinesParams, trainingRepertoireBody, Deviations } from '@rh/shared/player-card/training-lines';
import { Account, AccountChecks, OpeningTree, ProfileView, RecentGames, TreeFilter } from '@lh/core/league.models';
import { PrepCardJson, PrepHistoryEntry, PrepHit, PrepOptions, PrepSuggestionList, TreeGames } from './prep.models';

/**
 * Die Spielervorbereitung (`/api/prep/*`, Recht `prep.view`): Spieler suchen und seine Karte lesen. Die Filter des
 * Baums übersetzt dieselbe Funktion wie bei LeagueHub (`filterParams`); `unsure` wirkt am Server nur mit `prep.manage`.
 */
@Injectable({ providedIn: 'root' })
export class PrepApiService {
  private readonly http = inject(HttpClient);

  /** Die letzte Suche — die Spielerseite führt dorthin zurück. */
  readonly lastQuery = signal('');

  search(q: string): Promise<PrepHit[]> {
    return firstValueFrom(this.http.get<{ items: PrepHit[] }>('/api/prep/players', { params: { q } }).pipe(map(r => r.items)));
  }

  /** Frühere Vorbereitungen des angemeldeten Nutzers (seine „Prep: …"-Repertoires), jüngste zuerst (0.995.0). */
  history(): Promise<PrepHistoryEntry[]> {
    return firstValueFrom(this.http.get<{ items: PrepHistoryEntry[] }>('/api/prep/history').pipe(map(r => r.items ?? [])));
  }

  card(id: number, o: PrepOptions): Promise<PrepCardJson> {
    return firstValueFrom(this.http.get<PrepCardJson>(`/api/prep/player/${id}`, { params: opts(new HttpParams(), o) }));
  }

  profile(id: number, o: PrepOptions, filter: TreeFilter): Promise<ProfileView> {
    return firstValueFrom(this.http.get<ProfileView>(`/api/prep/player/${id}/profile`, { params: opts(filterParams(new HttpParams(), filter), o, filter) }));
  }

  recent(id: number, o: PrepOptions, color?: 'w' | 's'): Promise<RecentGames> {
    let params = opts(new HttpParams(), o);
    if (color) params = params.set('color', color);
    return firstValueFrom(this.http.get<RecentGames>(`/api/prep/player/${id}/recent`, { params }));
  }

  /** Trainingslinien gegen diesen Spieler (2026-10-07) — Grenze/Zwilling wie die Karte. */
  trainingLines(id: number, o: PrepOptions, q: TrainingLinesQuery): Promise<TrainingLines> {
    return firstValueFrom(this.http.get<TrainingLines>(`/api/prep/player/${id}/training-lines`, { params: opts(trainingLinesParams(q), o, q.filter) }));
  }

  /** Abweichungen vom eigenen Repertoire (0.892.0) — Grenze/Zwilling wie die Karte. */
  deviations(id: number, o: PrepOptions, q: TrainingLinesQuery): Promise<Deviations> {
    return firstValueFrom(this.http.get<Deviations>(`/api/prep/player/${id}/deviations`, { params: opts(trainingLinesParams(q), o, q.filter) }));
  }

  /** „Show me lines to train": Trainings-Repertoire anlegen — Grenze/Zwilling wie die Karte. */
  trainingRepertoire(id: number, o: PrepOptions, q: TrainingLinesQuery, replace = false): Promise<TrainingRepertoireResult> {
    return firstValueFrom(this.http.post<TrainingRepertoireResult>(`/api/prep/player/${id}/training-repertoire`,
      trainingRepertoireBody(q, { all: allOf(o, q.filter) || null, twin: o.twin || null, replace })));
  }

  tree(id: number, o: PrepOptions, color: 'w' | 's', line: string[], filter?: TreeFilter): Promise<OpeningTree> {
    return firstValueFrom(this.tree$(id, o, color, line, filter));
  }

  /** Wie {@link tree}, aber abbrechbar (der Gesamtbaum fragt bei jedem Zug). */
  tree$(id: number, o: PrepOptions, color: 'w' | 's', line: readonly string[], filter?: TreeFilter): Observable<OpeningTree> {
    const params = opts(filterParams(new HttpParams().set('color', color).set('line', line.join(' ')), filter), o, filter);
    return this.http.get<OpeningTree>(`/api/prep/player/${id}/tree`, { params });
  }

  /** Die Partien hinter {@link tree$}, seitenweise und neueste zuerst. */
  treeGames$(id: number, o: PrepOptions, color: 'w' | 's', line: readonly string[], filter: TreeFilter, skip: number, take: number): Observable<TreeGames> {
    const params = opts(filterParams(new HttpParams().set('color', color).set('line', line.join(' ')), filter), o, filter)
      .set('skip', skip).set('take', take);
    return this.http.get<TreeGames>(`/api/prep/player/${id}/tree/games`, { params });
  }

  pgn(id: number, o: PrepOptions): Promise<Blob> {
    return firstValueFrom(this.http.get(`/api/prep/player/${id}/pgn`, { params: opts(new HttpParams(), o), responseType: 'blob' }));
  }

  // ── Online-Konten suchen (Phase 4, prep.manage + Schalter Prep:AccountSearch) ──

  suggestions(id: number): Promise<PrepSuggestionList> {
    return firstValueFrom(this.http.get<PrepSuggestionList>(`/api/prep/player/${id}/suggestions`));
  }

  /** Jetzt suchen — dauert einige Sekunden (Lichess und chess.com werden einzeln gefragt). */
  scanSuggestions(id: number): Promise<PrepSuggestionList> {
    return firstValueFrom(this.http.post<PrepSuggestionList>(`/api/prep/player/${id}/suggestions/scan`, {}));
  }

  acceptSuggestion(id: number, sure: boolean): Promise<Account> {
    return firstValueFrom(this.http.post<Account>(`/api/prep/suggestions/${id}/accept`, { sure }));
  }

  rejectSuggestion(id: number): Promise<unknown> {
    return firstValueFrom(this.http.post(`/api/prep/suggestions/${id}/reject`, {}));
  }

  suggestionChecks(id: number): Promise<AccountChecks> {
    return firstValueFrom(this.http.get<AccountChecks>(`/api/prep/suggestions/${id}/checks`));
  }

  /** Ein eingetragenes Konto umstufen (0.639.0) — nur das eines Spielers, den LeagueHub nicht kennt (sonst 409 `leagueHub`). */
  updateAccount(id: number, body: { sure?: boolean; comment?: string }): Promise<Account> {
    return firstValueFrom(this.http.put<Account>(`/api/prep/accounts/${id}`, body));
  }

  /** Entfernen — samt der geholten Online-Partien; die Suche schlägt es nicht wieder vor. */
  deleteAccount(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`/api/prep/accounts/${id}`));
  }
}

/**
 * Grenze, Zwilling und Zeitraum als Parameter. Mit Filter (Profil, Baum, Trainingslinien) gilt DESSEN Zeitraum — er steht schon als
 * `years` in den Parametern und bestimmt am Server auch, was geladen wird; sonst (Karte, letzte Partien, PGN) der der Seite. Ohne
 * Zeitraum („alle Jahre") immer `all` — sonst kämen nur die jüngsten 500 (vor 1.051.0: „nur 10 Jahre, auch wenn ich alle sage").
 */
function opts(params: HttpParams, o: PrepOptions, filter?: TreeFilter | null): HttpParams {
  if (allOf(o, filter)) params = params.set('all', 'true');
  if (o.twin) params = params.set('twin', 'true');
  if (filter === undefined && o.years) params = params.set('years', o.years);
  return params;
}

/** `all` mitschicken? Ausdrücklich gewählt oder ohne Zeitraum (Filter, sonst die Seite). */
export function allOf(o: PrepOptions, filter?: TreeFilter | null): boolean {
  const years = filter === undefined ? o.years : filter?.years ?? null;
  return o.all || !years;
}
