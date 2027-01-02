// Shared API response interfaces for type safety
import { RepertoireKind } from './repertoire.types';

// ── Tournament (from Crawler via Proxy) ─────────────────────────────────

export interface Tournament {
  id: number;
  name: string;
  chessResultsId: string;
  location: string | null;
  date: string | null;
  totalRounds: number;
  knownRounds: number;
  createdAt: string;
  updatedAt: string;
  /**
   * Die Gruppen derselben Veranstaltung („Turnierauswahl" auf chess-results — Rallye: Gruppe A/B,
   * Maedchen, Schnellschach; Olympiade: Open/Women), die eigene mit `current`. Fehlt bei aelteren
   * Crawlern und ist leer ohne Auswahl.
   */
  groups?: TournamentGroup[];
}

export interface TournamentGroup {
  chessResultsId: string;
  label: string;
  current: boolean;
}

export interface TournamentPlayer {
  id: number;
  snr: number;
  title: string | null;
  name: string;
  fideId: string | null;
  elo: number | null;
  country: string | null;
  teamName: string | null;
  boardNumber: number | null;
  /**
   * Nur wenn die Startliste KEINEN Verein nennt: der uebernommene — aus der chess-results-
   * Spielersuche („Vereine nachtragen") oder einem anderen geholten Turnier desselben Spielers.
   * Eigenes Feld, weil `teamName` in Mannschaftsturnieren die Mannschaft traegt.
   */
  club?: string | null;
  /** Das Turnier, aus dem `club` stammt. */
  clubSource?: string | null;
}

export interface TournamentTeam {
  id: number;
  snr: number;
  name: string;
  players: TournamentPlayer[];
}

export interface TournamentPairing {
  id: number;
  roundNumber: number;
  boardNumber: number;
  white: string;
  black: string;
  result: string | null;
}

export interface TeamPairingResponse {
  id: number;
  roundNumber: number;
  matchNumber: number;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
}

/**
 * Antwort von `GET /api/tournaments/{id}/pairings`: Einzel-Paarungen ODER Mannschafts-Paarungen,
 * je nach Turniertyp (Crawler `PairingResponse` bzw. `TeamPairingResponse`). Die Feldnamen haelt
 * `CrawlerContractTests` gegen die goldenen Crawler-Antworten fest.
 */
export type CrawlerPairing = TournamentPairing | TeamPairingResponse;

/** Display model used after transforming raw pairing data */
export interface DisplayPairing {
  board: number;
  white: string;
  black: string;
  result: string;
}

// ── Subscriptions ───────────────────────────────────────────────────────

export interface Subscription {
  id: number;
  crawlerTournamentId: string;
  tournamentName: string;
  subscribedAt: string;
  tournamentDbId: number | null;
  /** Der TURNIERtermin (nicht der Zeitpunkt des Merkens); `null` bei Altbestand. */
  eventDate: string | null;
}

// ── Friends ─────────────────────────────────────────────────────────────

export interface Friend {
  friendshipId: number;
  userId: number;
  username: string;
  displayName: string | null;
  chessComUsername: string | null;
  lichessUsername: string | null;
  fideId: string | null;
  chessResultsId: string | null;
  /** Offene „Revenge"-Puzzle gegen diesen Freund (er gescheitert + nie gelöst, ich noch nicht gelöst).
   *  > 0 → Revenge-Icon rot. Optional, da andere Endpoints es nicht liefern. */
  openRevengeCount?: number;
}

export interface FriendRequest {
  friendshipId: number;
  requesterId: number;
  requesterUsername: string;
  createdAt: string;
}

/** Von mir gesendete, noch nicht angenommene Anfrage (ausstehend). */
export interface SentFriendRequest {
  friendshipId: number;
  addresseeId: number;
  addresseeUsername: string;
  addresseeDisplayName: string | null;
  createdAt: string;
}

export interface UserSearchResult {
  userId: number;
  username: string;
  displayName: string | null;
  chessComUsername: string | null;
  lichessUsername: string | null;
  fideId: string | null;
  chessResultsId: string | null;
}

// ── Repertoires ─────────────────────────────────────────────────────────
// RepertoireKind ist in `core/repertoire.types.ts` definiert.

export interface Repertoire {
  id: number;
  name: string;
  description: string | null;
  isPublic: boolean;
  kind: RepertoireKind;
  fileCount: number;
  /** Soll dieses Repertoire von der Browser-Extension/dem Userscript genutzt werden? */
  useForExtension: boolean;
  /** Bietet die Spielervorbereitung seine Linien an? */
  useForPreparation?: boolean;
  /** Zum Wiederholen vorgemerkt; fehlt (alte Offline-Kopie) = ja. */
  useForReview?: boolean;
  /** Jetzt fällige Linien, null = nicht zum Wiederholen vorgemerkt. */
  dueCount?: number | null;
  /** Farbe der Linien (festgelegt oder erkannt), null = unbekannt. */
  lineColor?: 'w' | 'b' | 'both' | null;
  /** Showstopper: veraltete Aufbereitung, die sich hier NICHT automatisch beheben lässt — die Karte
   *  zeigt dafür ein (!). Hilft nur: das Repertoire über die RepCheck-Erweiterung neu holen. */
  needsReimport?: boolean;
  createdAt: string;
  updatedAt: string;
  chessableCourseId: string | null;
  /** true = von einem anderen Nutzer mit mir geteilt (ich bin nicht der Besitzer). */
  isShared?: boolean;
  /** Aus der Gegnervorbereitung entstanden („Prep: …“). */
  isPreparation?: boolean;
  /** Benutzername des Teilenden (nur wenn isShared) — für das „von X"-Badge. */
  sharedByUsername?: string | null;
  /** Letztes Training des Nutzers in diesem Repertoire (ISO), null = nie — Bereich „Letzte Woche". */
  lastTrainedAt?: string | null;
  /** „Eigene Änderungen sperren“: keine Dateien von Hand hochladen/löschen, nicht als Schreibziel wählbar. */
  ownEditsLocked?: boolean;
  /** Trotz Sperre: eigene Züge gehen in die Ergänzung. */
  ownLinesAllowed?: boolean;
  /** Beim Teilen bleiben die Ergänzungen bei mir. */
  ownLinesPrivate?: boolean;
  /** Für welche Farbe(n) das Repertoire Schreibziel im Gesamtbaum ist. */
  writeTarget?: RepertoireWriteTarget;
  /** Vom Besitzer festgelegte Trainingsfarbe, null = automatisch je Kapitel. */
  color?: 'w' | 'b' | null;
}

/** Kapitel je erkannter Farbe (`GET /api/repertoires/{id}/detected-colors`), ohne selbst festgelegte. */
export interface DetectedColors { white: number; black: number; }

export type RepertoireWriteTarget = 'none' | 'w' | 'b' | 'both';

export interface RepertoireDetail {
  id: number;
  name: string;
  description: string | null;
  isPublic: boolean;
  kind: RepertoireKind;
  files: RepertoireFile[];
  useForExtension: boolean;
  useForPreparation?: boolean;
  useForReview?: boolean;
  createdAt: string;
  updatedAt: string;
  chessableCourseId: string | null;
  /** true = Aufrufer ist Besitzer (darf bearbeiten); false = nur geteilt (nur ansehen/trainieren). */
  isOwner?: boolean;
  /** Komplett eigenes Repertoire: eigene Züge dürfen direkt in die hochgeladene Datei. */
  directAllowed?: boolean;
  ownEditsLocked?: boolean;
  /** Trotz Sperre: eigene Züge gehen in die Ergänzung. */
  ownLinesAllowed?: boolean;
  /** Beim Teilen bleiben die Ergänzungen bei mir. */
  ownLinesPrivate?: boolean;
  color?: 'w' | 'b' | null;
}

export interface RepertoireFile {
  id: number;
  fileName: string;
  fileSize: number;
  uploadedAt: string;
  /** Die eigenen Züge („Ergänzungen“). */
  isOwnLines?: boolean;
}

// ── Puzzle Stats ────────────────────────────────────────────────────────

/**
 * Die Kennzahlen, die JEDE Versuchs-Statistik traegt — gemeinsame Basis von `PuzzleStatsDto`
 * (Standard-Puzzles) und `CourseStatsDto` (Kurs-Linien) und Spiegel des serverseitigen
 * `AttemptStatsDto`. Der Unterschied zwischen den beiden ist AUSSCHLIESSLICH das Elo.
 */
export interface AttemptStatsDto {
  totalAttempts: number;
  solved: number;
  accuracy: number;
  currentStreak: number;
  bestStreak: number;
  /** Versuche im Modus „training" (Brett eingefroren bzw. Visualisierungsstufe > 0). */
  trainingCount?: number;
  /** Versuche im Modus „easy" (Figuren normal ziehbar). */
  easyCount?: number;
}

/**
 * Die Antwort von `/api/puzzles/stats`.
 *
 * Sie steht HIER und nicht im Puzzle-Dienst, weil zwei Schichten sie lesen: die Puzzle-Seiten
 * (`features/puzzles/puzzle.service.ts` reicht sie weiter) und das Dashboard
 * (`core/dashboard.service.ts`). Bis 0.499.13 gab es dafuer ZWEI Deklarationen desselben
 * Drahtformats — eine hier mit sechs Feldern, eine im Dienst mit der gemeinsamen Basis. Der
 * Weg musste dieser sein und nicht der umgekehrte: `core/` importiert nicht aus `features/`.
 */
export interface PuzzleStatsDto extends AttemptStatsDto {
  puzzleElo: number;
  puzzleEloPerLevel?: Record<number, number>;
}

/** Kurs-Puzzle-Statistik: dieselben Kennzahlen, nur ohne Elo — Kurs-Puzzles haben keins. */
export type CourseStatsDto = AttemptStatsDto;

// ── Tournament Favorites ────────────────────────────────────────────────

export interface TournamentFavorite {
  id: number;
  crawlerTournamentId: string;
  playerSnr: number | null;
  teamSnr: number | null;
}

// ── Runden-Monitor (TournamentMonitorController) ─────────────────────────

export interface TournamentMonitorStatus {
  active: boolean;
  /** ISO-Datum, bis wann der Monitor aktiv ist (null, wenn inaktiv). */
  activeUntil: string | null;
  /** Zuletzt erkannte Rundenzahl. */
  lastKnownRounds: number;
}

// ── Crawl-Job (vom Crawler durchgereicht) ────────────────────────────────

export type CrawlJobStatus = 'Queued' | 'Running' | 'Completed' | 'Failed';

export interface CrawlJob {
  id: number;
  status: CrawlJobStatus;
  errorMessage?: string | null;
}
