import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { LibraryGame } from '../guess/library.service';
import { GameAnalysis } from '../analysis/game-analysis.service';
import { GameEvals } from './game-review.util';
import type { ClubMistakeComparison } from './mistake-comparison.component';
import { publicOrigin } from '../../core/partner-site';

/** Listeneintrag einer gespeicherten Partie (ohne PGN). */
export interface SavedGame {
  id: number;
  source: string;
  white?: string | null;
  black?: string | null;
  result?: string | null;
  playedAt?: string | null;
  sourceUrl?: string | null;
  shareToken: string;
  moveCount: number;
  createdAt: string;
  /** Wertung der Seiten (0.526.0, eigene Spalten); `null` = keine bekannt. */
  whiteElo?: number | null;
  blackElo?: number | null;
  /** FIDE-Titel der Seiten (1.009.0, „GM“, „IM“ …), vom Server beim Lesen ermittelt; `null` = keiner sicher bekannt. */
  whiteTitle?: string | null;
  blackTitle?: string | null;
  /** Bedenkzeit in PGN-Schreibweise („180+2"); `null` = unbekannt (Altbestand). */
  timeControl?: string | null;
  /** Stand der verknüpften Analyse (0.515.0); `null` = keine — die Liste zeigt dann den Analysieren-Knopf. */
  analysis?: SavedGameAnalysis | null;
  /** Stand des Fehler-Trainings (0.524.0); `null` = noch nie trainiert. */
  mistakes?: GameMistakeProgress | null;
  /** Die Formular-Einlesung, aus der die Partie stammt (0.529.0); `null` = kein Foto. */
  scanId?: number | null;
  /** Klassifizierer der Liste (0.661.0): Online-Partien Seite + Modus, Ligapartien Liga + Jahrgang. Geltender Wert (gesetzt, sonst abgeleitet); `null` = keiner. */
  classifier1?: string | null;
  classifier2?: string | null;
  /** Nur die vom Nutzer GESETZTEN Werte — der Editor zeigt den abgeleiteten als Platzhalter, nicht als Eingabe. */
  classifier1Set?: string | null;
  classifier2Set?: string | null;
  /** Eigene Tags (0.662.0), nur für den Besitzer. */
  tags?: string[];
  /** Turnier der Partie (0.954.0, vom Server gelesen: Liga der Vereinspartie, sonst PGN-Kopf), z. B. „TMM Landesliga 2025/2026 · R5“; `null` = keins. */
  event?: string | null;
  /** Es gibt eine eigene Analyse dazu: Varianten, Symbole oder Kommentare. Nur für den Besitzer. */
  hasAnalysisTree?: boolean;
  /** Seite des Kontoinhabers (dieselbe Regel wie „Nur meine Partien“); `null` = nicht zuordenbar. Nur in der Liste. */
  mySide?: 'white' | 'black' | null;
  /** Zusammenfassung zur Partie (0.954.0): eigene oder die der verbundenen Vereinspartie; `null` = keine. */
  summary?: SavedGameSummaryState | null;
}

/** Stand der Zusammenfassung in der Partienliste; `link` = Seite der Zusammenfassung (`/games/12/summary`, `/club-games/38/summary`). */
export interface SavedGameSummaryState {
  status: 'done' | 'requested' | 'running';
  link: string;
}

/** Kopf der verknüpften Analyse für die Partienliste: Fortschritt, und wenn fertig die Genauigkeit je Seite. */
export interface SavedGameAnalysis {
  status: 'pending' | 'running' | 'done' | 'failed';
  analyzed: number;
  total: number;
  /** Prozent nach der Lichess-Formel (Server-Spiegel von `game-review.util`); `null` = kein bewertbarer Zug. */
  accuracyWhite?: number | null;
  accuracyBlack?: number | null;
}

/** Wie viele Fehler einer Partie schon selbst gefunden sind — Quelle der Anzeige „4 von 7 · 3 offen". */
export interface GameMistakeProgress {
  total: number;
  solved: number;
  open: number;
  solvedPlies: number[];
  /** Ausgeblendete Halbzüge („nicht mehr zeigen", 0.748.0) — der Trainer lässt sie weg. Fehlt bei älterem Server. */
  dismissedPlies?: number[];
  lastTrainedAt: string;
}

/** Detail inkl. PGN (zum Nachspielen/Analysieren). */
export interface SavedGameDetail extends SavedGame {
  pgn: string;
  /** Kopie dieser Vereinspartie (0.660.0) — eine Korrektur geht dorthin (Hochladender/Verwalter) bzw. löst die Kopie. */
  clubGameId?: number | null;
  /** Das Formular der Vereinspartie ist noch aufbewahrt — die Korrekturseite zeigt es wie ein eigenes (0.660.0). */
  clubSheet?: boolean;
  /** "white"/"black", wenn der Besitzer einer Seite zuordenbar ist — initiale Brett-Orientierung. */
  ownerSide?: 'white' | 'black' | null;
}

/** Öffentliche Sicht auf eine geteilte Partie (ohne Besitzer-Daten). */
/** Antwort auf den PGN-Upload (`POST /api/games/import`). */
export interface PgnImportResult {
  imported: number;
  /** Schon vorhanden (gleiche Kopfdaten + Züge) — nicht doppelt angelegt. */
  duplicates: number;
  /** Mehr als 200 Partien im Text — der Rest blieb liegen. */
  truncated: boolean;
  /** Angelegte und schon vorhandene Partien, in Reihenfolge des Textes. */
  ids: number[];
  failed: PgnImportFailure[];
  /** Partien, deren Varianten und Kommentare nicht als Analyse gespeichert wurden. */
  analysesNotSaved?: number;
}

export interface PgnImportFailure {
  index: number;
  white?: string | null;
  black?: string | null;
  reason: 'noMoves' | 'illegal' | 'tooLong' | 'badFen' | 'quota' | string;
}

export interface SharedGame {
  source: string;
  white?: string | null;
  black?: string | null;
  result?: string | null;
  playedAt?: string | null;
  sourceUrl?: string | null;
  pgn: string;
  createdAt: string;
  whiteElo?: number | null;
  blackElo?: number | null;
  /** FIDE-Titel der Seiten (1.009.0); `null` = keiner bekannt (Vereinspartien liefern ihn noch nicht). */
  whiteTitle?: string | null;
  blackTitle?: string | null;
  /** "white"/"black", wenn der Teilende einer Seite zuordenbar ist — initiale Brett-Orientierung. */
  ownerSide?: 'white' | 'black' | null;
  /** Nur Vereinspartie (0.660.0): Id und ob der Betrachter sie korrigieren darf (Hochladender/Verwalter). */
  clubId?: number;
  clubCanCorrect?: boolean;
  /** Nur für den angemeldeten BESITZER: die Id seiner Partie — die Seite wechselt dann auf `/games/{id}`. */
  ownGameId?: number | null;
  /** „Kurz erzählt" (0.541.0): die Partie in zwei, drei Sätzen — dieselbe Zeile steht in der Link-Vorschau. */
  recap?: string | null;
  /** Statt eines Datums nur das Jahr (Vereins- und Meisterpartien); `null` = unbekannt. */
  year?: number | null;
  /** Turnier und Ort einer Meisterpartie. */
  event?: string | null;
}

/** Eine Partie der LeagueHub-Vereins-Datenbank, wie `GET /api/league/club/games/{id}` sie liefert (nur, was die Seite braucht). */
interface ClubGameDto {
  id: number; year: number | null; white: string; black: string; whiteElo: number | null; blackElo: number | null;
  result: string; event: string | null; pgn: string; canDelete?: boolean;
  /** Seite des eigenen Vereins (0.907.0) — die Partieseite zeigt sie wie die eigene Partie: Brett von dort, Fehler dieser Seite. */
  ownSide?: 'white' | 'black' | null;
}

/** Antwort auf „Partie analysieren" (`POST …/analyze`): neu eingereiht oder wiederverwendet. */
export interface GameAnalyzeResult {
  analysis: GameAnalysis | null;
  reason?: string | null;
  /** Nichts neu eingereiht — die Partie war schon (oder wird gerade) gerechnet. */
  reused: boolean;
}

/** Eine Erklärung zu einem Fehler (Halbzug 0-basiert wie in den Bewertungen). */
export interface GameExplanation {
  ply: number;
  class: string;
  text: string;
  /** Der Meisterkommentar zu DIESER Stellung, mit dem die Erklärung geschrieben wurde (0.542.0). */
  master?: GameExplanationMaster | null;
}

/** Quelle und Wortlaut eines Meisterkommentars aus dem Rohbestand. */
export interface GameExplanationMaster {
  libraryGameId: number;
  white?: string | null;
  black?: string | null;
  event?: string | null;
  year?: number | null;
  annotator?: string | null;
  text: string;
}

/** „Warum war das ein Fehler?" (0.534.0) — die Erklärungen einer Partie in einer Sprache. */
export interface GameExplanations {
  /** Ein Sprachmodell auf eigener Hardware ist eingerichtet. */
  available: boolean;
  /** Der Aufrufer darf erzeugen lassen (Besitzer, Analyse fertig, nichts läuft). */
  canGenerate: boolean;
  running: boolean;
  language: string;
  items: GameExplanation[];
}

/** „Roast my game" (0.535.0): die drei Stile — freundlich, frech, russisch (gnadenlos). */
export type RoastStyle = 'friendly' | 'cheeky' | 'russian';

export interface GameRoast {
  /** Kennung — für den Teilen-Link `/g/{token}?roast={id}` (0.742.0). */
  id: number;
  /** Zum öffentlichen Teilen freigegeben; neu würfeln nimmt die Freigabe zurück. */
  shared?: boolean;
  style: RoastStyle;
  language: string;
  text: string;
  createdAt: string;
}

export interface GameRoasts {
  /** Ein Sprachmodell auf eigener Hardware ist eingerichtet. */
  available: boolean;
  /** Die Partie hat eine fertige Analyse — ohne sie gibt es nichts zu roasten. */
  hasAnalysis: boolean;
  items: GameRoast[];
}

/** „Kurz erzählt" (0.541.0) — die Nacherzählung einer eigenen Partie. */
export interface GameRecap {
  /** Ein Sprachmodell auf eigener Hardware ist eingerichtet. */
  available: boolean;
  /** Die Partie hat eine fertige Analyse — ohne sie gibt es nichts zu erzählen. */
  hasAnalysis: boolean;
  text?: string | null;
  language?: string | null;
  /** Fehlt noch oder ist veraltet (`text` = der alte) und entsteht gerade neu (von diesem Aufruf angestoßen) — später nachfragen. */
  pending: boolean;
}

/** „Ähnliche Meisterpartien" (0.544.0): Partien des Rohbestands mit der längsten gemeinsamen Zugfolge. */
export interface SimilarGame {
  game: LibraryGame;
  sharedPlies: number;
  /** Der letzte gemeinsame Zug („3...dxe4"). */
  lastSharedMove?: string | null;
  /** Der Zug des Meisters an der Abzweigung („4.Nc3"); fehlt, wenn seine Zeile dort endet. */
  masterMove?: string | null;
  /** Der Zug dieser Partie an derselben Stelle. */
  gameMove?: string | null;
}

export interface SimilarGames {
  opening?: string | null;
  sharedPlies: number;
  sharedLine?: string | null;
  items: SimilarGame[];
}

/** Vereinspartie (LeagueHub-DTO) in der Form der Partieseite — angemeldet (`clubGame`) wie über den Teilen-Link (`sharedClubGame`). */
function toClubGame(g: ClubGameDto): SharedGame {
  return {
    source: g.event || 'LeagueHub', white: g.white, black: g.black, result: g.result, pgn: g.pgn,
    clubId: g.id, clubCanCorrect: !!g.canDelete, ownerSide: g.ownSide ?? null,
    whiteElo: g.whiteElo, blackElo: g.blackElo, year: g.year, createdAt: '', playedAt: null,
  };
}

/** Laschen der Partienliste (`GET /api/games?kind=`): Alle, Online (chess.com/lichess), Am Brett (Vereinspartie,
 *  Formular oder PGN mit Brett-Kopf — Regel in `SavedGameKinds` am Server). */
export type GameKind = 'all' | 'online' | 'otb';
export const GAME_KINDS: readonly GameKind[] = ['all', 'online', 'otb'];
export interface GameKindCounts { all: number; online: number; otb: number; }

@Injectable({ providedIn: 'root' })
export class GamesService {
  constructor(private http: HttpClient) {}

  /** PGN einer Live-Partie der Turnierseite (alle bisherigen Züge, Kopfzeilen, Uhren; ohne Anmeldung, 1.026.0). */
  livePgn(roundId: string, gameId: string): Observable<string> {
    return this.http.get(`/api/live-boards/pgn/${encodeURIComponent(roundId)}/${encodeURIComponent(gameId)}`, { responseType: 'text' });
  }

  /** PGN hochladen (Datei oder eingefügt) — jede Partie des Textes wird eine eigene Partie (Quelle „pgn").
   *  `ownerSide` (Sparring gegen Maia) legt die eigene Seite der neu angelegten Partien fest; ohne bleibt das Feld
   *  weg und der Server rät wie bisher. */
  importPgn(pgn: string, ownerSide?: 'white' | 'black'): Observable<PgnImportResult> {
    return this.http.post<PgnImportResult>('/api/games/import', ownerSide ? { pgn, ownerSide } : { pgn });
  }

  /** `q` = Freitextsuche des Servers über alle eigenen Partien; ohne die neuesten `take`. */
  /** Eigene Partien; `q` = Freitextsuche, `kind` = Lasche (`all` lässt den Parameter weg, wie bisher). */
  list(take = 200, q?: string, kind: GameKind = 'all', mine = false): Observable<SavedGame[]> {
    const search = q ? `&q=${encodeURIComponent(q)}` : '';
    const tab = kind !== 'all' ? `&kind=${kind}` : '';
    return this.http.get<SavedGame[]>(`/api/games?take=${take}${search}${tab}${mine ? '&mine=true' : ''}`);
  }

  /** Zahl der eigenen Partien je Lasche über das ganze Konto (ohne Suche); `mine` = nur Partien, in denen man selbst spielt (0.954.0). */
  kindCounts(mine = false): Observable<GameKindCounts> {
    return this.http.get<GameKindCounts>(mine ? '/api/games/kind-counts?mine=true' : '/api/games/kind-counts');
  }

  get(id: number): Observable<SavedGameDetail> {
    return this.http.get<SavedGameDetail>(`/api/games/${id}`);
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`/api/games/${id}`);
  }

  /** Teilen-Link widerrufen (A2-006): der Server vergibt ein neues Token, der alte `/g/`-Link ist tot. */
  revokeShare(id: number): Observable<{ shareToken: string }> {
    return this.http.delete<{ shareToken: string }>(`/api/games/${id}/share`);
  }

  getShared(token: string): Observable<SharedGame> {
    return this.http.get<SharedGame>(`/api/games/shared/${encodeURIComponent(token)}`);
  }

  // Die Adressen der Analyse stehen HIER an einer Stelle: Liste, Nachspiel-Dialog und geteilte
  // Seite reichen sie als fertige URL an Knopf und Kurve weiter, statt sie je dreimal zusammenzusetzen.

  /** „Partie analysieren" an einer eigenen Partie. */
  analyzeUrl(id: number): string { return `/api/games/${id}/analyze`; }

  /**
   * Fortschritt im Fehler-Training melden: Aufgabenzahl und die in diesem Durchlauf SELBST gefundenen
   * Halbzüge. Additiv und idempotent — zweimal dasselbe zu melden ändert nichts, und ein zweiter
   * Durchlauf nimmt nichts weg.
   */
  recordMistakes(id: number, total: number, solved: number[]): Observable<GameMistakeProgress> {
    return this.http.post<GameMistakeProgress>(`/api/games/${id}/mistakes`, { total, solved });
  }
  /** Stand des Fehler-Trainings einer eigenen Partie; `null` = noch nie trainiert (404). */
  mistakes(id: number): Observable<GameMistakeProgress | null> {
    return this.http.get<GameMistakeProgress>(`/api/games/${id}/mistakes`).pipe(catchError(() => of(null)));
  }

  /**
   * „Diesen Fehler nicht mehr zeigen" (0.748.0); `hidden = false` blendet ihn wieder ein, `ply = -1` mit `hidden = false`
   * alle der Partie. `total` = Aufgaben der Partie (Seite des Nutzers) — die Zeile kann dabei erst entstehen.
   */
  dismissMistake(id: number, ply: number, hidden: boolean, total: number): Observable<GameMistakeProgress> {
    return this.http.post<GameMistakeProgress>(`/api/games/${id}/mistakes/dismiss`, { ply, hidden, total });
  }
  /** Bewertungen einer eigenen Partie (Nachspiel-Dialog). */
  evalsUrl(id: number): string { return `/api/games/${id}/evals`; }

  /** Vereinspartie aus LeagueHub (0.653.0) in der Form der Partieseite — braucht `league.view`, sonst 403/404. */
  clubGame(id: number): Observable<SharedGame> {
    return this.http.get<ClubGameDto>(`/api/league/club/games/${id}`).pipe(map(toClubGame));
  }

  /** Zugvergleiche „Fehlzug gegen besten Zug" zu den Fehlern einer Vereinspartie (0.908.0), nach Halbzug. */
  /** Zugvergleiche der Fehler einer eigenen Partie (0.923.0). */
  ownComparisons(id: number): Observable<ClubMistakeComparison[]> {
    return this.http.get<ClubMistakeComparison[]>(`/api/games/${id}/comparisons`);
  }

  clubComparisons(id: number): Observable<ClubMistakeComparison[]> {
    return this.http.get<ClubMistakeComparison[]>(`/api/league/club/games/${id}/comparisons`);
  }

  /** Bewertungen der Hintergrund-Analyse einer Vereinspartie (dieselbe Form wie bei der eigenen Partie). */
  clubEvalsUrl(id: number): string { return `/api/league/club/games/${id}/evals`; }

  /** Dieselbe Vereinspartie über einen LeagueHub-Teilen-Link (0.838.3), ohne Anmeldung — der Server gibt nur Partien der
   *  geteilten Begegnung her (sonst 404) und nie `canDelete`. */
  sharedClubGame(token: string, id: number): Observable<SharedGame> {
    return this.http.get<ClubGameDto>(`/api/league/s/${encodeURIComponent(token)}/club/games/${id}`).pipe(map(toClubGame));
  }
  /** Teilen-Link EINER Vereinspartie (2026-11-09, `/cg/:token`): Stand, anlegen, widerrufen. */
  clubGameShare(id: number): Observable<{ token: string | null }> {
    return this.http.get<{ token: string | null }>(`/api/league/club/games/${id}/share`);
  }
  createClubGameShare(id: number): Observable<{ token: string }> {
    return this.http.post<{ token: string }>(`/api/league/club/games/${id}/share`, {});
  }
  revokeClubGameShare(id: number): Observable<void> {
    return this.http.delete<void>(`/api/league/club/games/${id}/share`);
  }
  clubGameShareUrl(token: string): string { return `${publicOrigin()}/cg/${token}`; }

  /** Die Vereinspartie des Links `/cg/:token`: ohne Id und Rechte, darum `id: 0`. */
  linkedClubGame(token: string): Observable<SharedGame> {
    return this.http.get<Omit<ClubGameDto, 'id' | 'canDelete'>>(`/api/league/s-club-game/${encodeURIComponent(token)}`)
      .pipe(map(g => toClubGame({ ...g, id: 0 })));
  }
  linkedClubComparisons(token: string): Observable<ClubMistakeComparison[]> {
    return this.http.get<ClubMistakeComparison[]>(`/api/league/s-club-game/${encodeURIComponent(token)}/comparisons`);
  }
  linkedClubEvalsUrl(token: string): string { return `/api/league/s-club-game/${encodeURIComponent(token)}/evals`; }

  /** Fehler-Vergleiche über den Teilen-Link, nur lesend (Wunsch 2026-11-09). */
  sharedClubComparisons(token: string, id: number): Observable<ClubMistakeComparison[]> {
    return this.http.get<ClubMistakeComparison[]>(`/api/league/s/${encodeURIComponent(token)}/club/games/${id}/comparisons`);
  }
  sharedClubEvalsUrl(token: string, id: number): string { return `/api/league/s/${encodeURIComponent(token)}/club/games/${id}/evals`; }
  /** „Partie analysieren" auf der geteilten Partie — jeder Angemeldete. */
  sharedAnalyzeUrl(token: string): string { return `/api/games/shared/${encodeURIComponent(token)}/analyze`; }
  /** Bewertungen der geteilten Partie — auch ohne Anmeldung (dann nur die des Teilenden). */
  sharedEvalsUrl(token: string): string { return `/api/games/shared/${encodeURIComponent(token)}/evals`; }

  /** `lang` = Sprache der Seite: darin schreibt der Server nach der Analyse die Erklärungen und Roasts (0.540.0). */
  analyze(url: string, lang?: string): Observable<GameAnalyzeResult> {
    return this.http.post<GameAnalyzeResult>(url, lang ? { lang } : {});
  }

  evals(url: string): Observable<GameEvals> {
    return this.http.get<GameEvals>(url);
  }

  /** „Warum war das ein Fehler?" (0.534.0): die Erklärungen liegen neben den Bewertungen — dieselbe Adresse mit
   *  `/explanations` statt `/evals` (eigene Partie wie Teilen-Link). */
  explanationsUrl(evalsUrl: string): string { return evalsUrl.replace(/\/evals$/, '/explanations'); }

  explanations(url: string, lang: string): Observable<GameExplanations> {
    return this.http.get<GameExplanations>(url, { params: { lang } });
  }

  /** „Roast my game" (0.535.0): die gewürfelten Kommentare einer eigenen Partie. */
  roasts(id: number, lang: string): Observable<GameRoasts> {
    return this.http.get<GameRoasts>(`/api/games/${id}/roasts`, { params: { lang } });
  }

  /** Würfeln — ersetzt den vorigen Text desselben Stils. Dauert ein paar Sekunden (Sprachmodell auf der Spark). */
  roast(id: number, style: RoastStyle, lang: string): Observable<GameRoast> {
    return this.http.post<GameRoast>(`/api/games/${id}/roasts`, {}, { params: { style, lang } });
  }

  /** Partie mit diesem Roast öffentlich teilen (0.742.0): gibt den Roast frei → Kennung für `?roast=`. */
  shareRoast(id: number, style: RoastStyle, lang: string): Observable<{ roastId: number }> {
    return this.http.post<{ roastId: number }>(`/api/games/${id}/roasts/share`, {}, { params: { style, lang } });
  }

  /** Freigabe zurücknehmen — der Link zeigt danach die Partie ohne Roast. */
  unshareRoast(id: number, style: RoastStyle, lang: string): Observable<void> {
    return this.http.delete<void>(`/api/games/${id}/roasts/share`, { params: { style, lang } });
  }

  /** Der freigegebene Roast hinter dem Teilen-Link (ohne Anmeldung; 404, wenn nicht mehr freigegeben). */
  sharedRoast(token: string, roastId: number): Observable<GameRoast> {
    return this.http.get<GameRoast>(`/api/games/shared/${encodeURIComponent(token)}/roasts/${roastId}`);
  }

  /** Teilen-Link der Partie mit Roast. */
  roastShareUrl(shareToken: string, roastId: number): string {
    return `${this.shareUrl(shareToken)}?roast=${roastId}`;
  }

  /** „Kurz erzählt" (0.541.0) der eigenen Partie. Fehlt sie bei fertiger Analyse, stößt schon der Abruf sie an. */
  recap(id: number): Observable<GameRecap> {
    return this.http.get<GameRecap>(`/api/games/${id}/recap`);
  }

  /** „Ähnliche Meisterpartien" (0.544.0) — eigene Partie bzw. Teilen-Link (auch ohne Anmeldung). */
  similarUrl(id: number): string { return `/api/games/${id}/similar`; }
  sharedSimilarUrl(token: string): string { return `/api/games/shared/${encodeURIComponent(token)}/similar`; }

  similar(url: string): Observable<SimilarGames> {
    return this.http.get<SimilarGames>(url);
  }

  /** Erzeugen anstoßen (nur der Besitzer; läuft im Hintergrund, der Client fragt nach). */
  requestExplanations(url: string, lang: string): Observable<GameExplanations> {
    return this.http.post<GameExplanations>(url, {}, { params: { lang } });
  }

  /** Absolute Teilen-URL einer Partie (für Copy-to-Clipboard). */
  shareUrl(shareToken: string): string {
    return `${publicOrigin()}/g/${shareToken}`;
  }

  /**
   * „Anonym teilen“ der Zusammenfassung (`POST /api/games/{id}/summary/anon-share`): legt das Token bei Bedarf an.
   * `summaryAvailable` = der anonyme Link zeigt einen Text (sonst gibt es keinen, oder er nennt einen Namen).
   */
  createAnonShare(id: number): Observable<{ token: string; summaryAvailable: boolean }> {
    return this.http.post<{ token: string; summaryAvailable: boolean }>(`/api/games/${id}/summary/anon-share`, {});
  }

  /** Die Partie hinter dem anonymen Link `/ga/:token/summary`: nur Züge, Ergebnis, Blickrichtung — der Server schickt keine Namen. */
  getAnonShared(token: string): Observable<SharedGame> {
    return this.http.get<{ pgn: string; result?: string | null; ownerSide?: 'white' | 'black' | null }>(`/api/games/anon/${encodeURIComponent(token)}`)
      .pipe(map(g => ({ source: '', pgn: g.pgn, result: g.result ?? null, ownerSide: g.ownerSide ?? null, createdAt: '' })));
  }

  /** Öffentliche Adresse der Zusammenfassung einer eigenen Partie über ihren Teilen-Link. */
  summaryShareUrl(shareToken: string): string { return `${this.shareUrl(shareToken)}/summary`; }
  /** Dasselbe über den Link einer Vereinspartie (`/cg/:token`). */
  clubSummaryShareUrl(token: string): string { return `${this.clubGameShareUrl(token)}/summary`; }
  /** Anonymer Link der Zusammenfassung — eigener Weg `/ga/`, an dem keine Partieseite hängt. */
  anonSummaryShareUrl(token: string): string { return `${publicOrigin()}/ga/${token}/summary`; }
}
