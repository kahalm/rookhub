// Datenformen der LeagueHub-API (GET /api/league/{tnr} usw.). Die Feldnamen folgen bewusst der
// Python-Fassung (snake_case) — die API prüft ihre Ausgabe direkt gegen deren Ausgabe.

export interface LeagueIndex {
  season: string;
  generated: string | null;
  /** `own` (UI-Sweep 2026-10-11, r2-l-default-verein): die Mannschaften des Vereins in dieser Liga, nach der Regel des Servers
   *  (`LeagueClub.OwnsTeam`, in Tirol auch „Schachklub Schwaz" = „Schwaz"). Ältere Server schicken es nicht. */
  leagues: { tnr: number; name: string; own?: string[] }[];
  /** Der Verein der Anfrage (0.698.0) — nur Ligen seiner Quelle stehen in `leagues`. */
  club?: { id: number; name: string; anonName: string; teamPrefix: string; region: string | null };
  /** 0.710.0: `true` = nur Ligen mit einer Mannschaft des Vereins, `false` = alle der Region (`?all=true`, nur Verwalter). */
  filtered?: boolean;
  /** 0.710.0: Ligen der Region mit Ansicht, ungefiltert — ohne eigene Liga unterscheidet das „keine Daten" von „keine Mannschaft". */
  total?: number;
}

/** Partien im Bestand je Quelle (0.626.0, `GET /api/league/sources`). `key`: Lumbra, Mega, chess-results, Lichess-Übertragung,
 *  Verein bzw. lichess, chess.com (oder ein frei benannter Import). */
export interface GameSourceRow { key: string; label: string; games: number }
export interface GameSources {
  board: GameSourceRow[]; boardTotal: number;
  online: GameSourceRow[]; onlineTotal: number;
  /** Leer, solange die Gesamtzählung noch läuft (`pending`). */
  countedAt: string | null;
  /** Die Gesamtzählung (bzw. der Block `league`) lief beim Antworten noch (28.10.2026) — dann fehlen die Gesamtzeilen und `league`;
   *  die Seite fragt nach ein paar Sekunden noch einmal. */
  pending?: boolean;
  /** Nur mit Liga (0.628.0): dieselbe Zählung für alle Meldelisten der Liga. */
  league?: PlayerSources;
  /** Nur mit Begegnung (0.628.0): dieselbe Zählung für die Meldeliste des Gegners. */
  opponent?: PlayerSources;
}
/** Zählung für eine Gruppe Spieler; online nur Seiten, auf denen einer von ihnen ein Konto hat. */
export interface PlayerSources {
  players: number;
  board: Record<string, number>; boardTotal: number;
  online: Record<string, { games: number; accounts: number }>; onlineTotal: number; onlineAccounts: number;
}

/** `g`: Partien im Bestand (0.649.0), wie „Partien" in der Meldeliste. */
export interface Candidate { n: string; elo: number | null; rb: number | null; p: number; fide: string | null; key?: string | null; g?: number }

export interface ActualBoard {
  n: string; elo: number | null; rank: number | null; score: string | null; own: string | null; vs: string; vs_elo: number | null;
}

/** Brettpaarung einer gespielten Begegnung samt Partie, wo es eine gibt (0.673.0, `GET /api/league/{tnr}/round/{r}/games`). */
export interface FixturePairing {
  board: number; white: string | null; whiteElo: number | null; black: string | null; blackElo: number | null;
  result: string; forfeit: boolean; pgn: string | null; source: 'club' | 'profile' | null; clubGameId: number | null;
  /** 0.675.0: der Angemeldete darf die Vereinspartie bearbeiten/korrigieren (Hochladender oder Verwalter). */
  canEdit?: boolean;
  /** 0.739.0: Spieler aus der zugeordneten Vereinspartie — chess-results hat die Runde noch nicht. */
  provisional?: boolean;
  /** Hatte die Heimmannschaft an diesem Brett Weiß? (seit 0.912.0 an jeder Paarung; fehlt = wie Weiß) */
  homeWhite?: boolean | null;
  /** 0.967.0: die Vereinspartie hat eine FERTIGE Zusammenfassung (Text da) — das ⋮-Menü zeigt „Zusammenfassung“. */
  hasSummary?: boolean;
}

/** Eine einzelne geteilte Ligapartie. `board`/`home`/`away` fehlen bei einer anonymisierten Vereinspartie. */
export interface SharedLeagueGame {
  league: string | null; season: string | null; round: number; board: number | null; home: string | null; away: string | null;
  white: string | null; whiteElo: number | null; black: string | null; blackElo: number | null; result: string; pgn: string; expires: string;
}

export interface Board {
  board: number;
  /** Farbe des GEGNERS an diesem Brett ("w" | "s"). */
  opp_color: 'w' | 's';
  cand: Candidate[];
  other: number;
  actual?: ActualBoard;
  actual_p?: number;
}

/** Ein Online-Konto. `conf` „sicher" = gesichert, sonst unsicher. Angemeldet kommen Kommentar und Abrufstand mit (0.605.0). */
export interface Account {
  /** Bei einem Minderjährigen (`hidden`) leer — der Server verrät Seite, Name und Adresse nicht (0.610.0). */
  site: string | null; user: string | null; url: string | null; conf: string;
  hidden?: boolean;
  /** Minderjährig, aber ein ADMIN sieht es (0.625.0) — vollständig, mit dem Hinweis „nur für Admins sichtbar". */
  minor?: boolean;
  id?: number; comment?: string | null; games?: number; syncedAt?: string | null; error?: string | null;
  /** Wer es eingetragen hat (0.630.0): Nutzername oder „anonym" (über einen Teilen-Link); nur angemeldet. */
  addedBy?: string | null;
}

/** Ein Konto, das die Konto-Suche gefunden hat (0.607.0) — ein Verwalter übernimmt oder verwirft es. */
export interface AccountSuggestion {
  /** Bei einem Minderjährigen (`hidden`) leer — entschieden wird nach den Hinweisen (0.610.0). */
  id: number; fide: string; site: string | null; user: string | null; url: string | null; hidden?: boolean;
  /** Minderjährig, für einen Admin trotzdem vollständig (0.625.0). */
  minor?: boolean;
  /** Wie stark die Hinweise sind (sortiert die Liste). */
  score: number;
  /** Die Hinweise als Satz („Nutzername aus dem Namen; Klarname im Profil …"). */
  evidence: string;
  profileName: string | null; location: string | null; lastActive: string | null;
  /** Nur in der Übersicht: Name und Mannschaft des Spielers. */
  name?: string; team?: string | null;
  /** UI-Sweep 2026-10-11 (r2-l-same-account): dasselbe Konto ist auch diesen Spielern vorgeschlagen (fehlt = keinem). */
  alsoFor?: AccountSuggestionTwin[] | null;
  /** Nur mit `alsoFor`: passt der Verein des Kontos (Team-Suche „spielte für …") zur Mannschaft dieses Spielers? */
  clubFits?: boolean;
}

/** UI-Sweep 2026-10-11 (r2-l-same-account): ein anderer offener Vorschlag desselben Kontos. */
export interface AccountSuggestionTwin { id: number; fide: string; name: string | null; team: string | null; clubFits: boolean }

/** `GET …/suggestions`: offene Vorschläge; in der Übersicht dazu, wie viele Spieler schon abgesucht sind. */
/** Eine Prüfung der Konto-Prüfung (i), 0.619.0: `ok` spricht dafür, `weak` schwächer dafür (0.621.0), `warn` macht stutzig,
 *  `fail` spricht dagegen, `none` = nichts zu prüfen, `info` = zur Kenntnis. */
export interface AccountCheckItem { key: string; label: string; status: 'ok' | 'weak' | 'warn' | 'fail' | 'none' | 'info'; text: string }
export interface AccountChecks {
  site: string; user: string; url: string; player: string; elo: number | null; checkedAt: string;
  /** Konnte das Profil geholt werden? Ohne stehen die Profil-Prüfungen auf „nicht geprüft". */
  profileLoaded: boolean;
  items: AccountCheckItem[];
}

export interface SuggestionList {
  items: AccountSuggestion[];
  scanned?: number; total?: number;
  /** Nur nach „jetzt suchen": neue Vorschläge bzw. warum nicht gesucht wurde („minderjährig", „Jahrgang unbekannt"). */
  found?: number; skipped?: string | null;
}

/** Eine Lichess-Übertragung, deren Partien in die Spielerkarten kommen (0.608.0). */
export interface Broadcast {
  tourId: string; name: string; location: string | null; url: string;
  startsAt: string | null; endsAt: string | null;
  /** Per Link hinzugefügt (sonst über die Suche gefunden). */
  manual: boolean;
  importedAt: string | null;
  /** Alle Runden vorbei und eingespielt — wird nicht mehr geholt. */
  finished: boolean;
  /** Partien mit Ligaspielern beim letzten Einspielen. */
  games: number;
  error: string | null;
}

/** Ein Verein in der Verwaltung (`GET /api/league/admin/clubs`, 0.700.0). `region` (0.704.0): `tirol` = chess-results,
 *  `bayern` = Ligamanager + Schachkreis Zugspitze, `oberoesterreich` = OÖ-Ligen von chess-results (1.072.0). `clubGames` ohne archivierte Partien. */
export interface AdminClub {
  id: number; name: string; anonName: string; teamPrefix: string; region: string | null;
  createdAt: string | null;
  clubGames: number;
  groups: { id: number; name: string; members: number }[];
}

/** Eingabe für Anlegen/Ändern eines Vereins (`region`: `tirol` | `bayern`). */
export interface ClubInput { name: string; teamPrefix: string; anonName: string; region: string }

/** Eine Gruppe aus RookHubs Gruppenverwaltung (`GET /api/admin/groups`, `GroupDto`). */
export interface RhGroup { id: number; name: string; description?: string | null; memberCount: number; isEveryone: boolean }

/** Eingabe für ein Konto: Name oder kopierte Profiladresse. Fehlende Felder bleiben beim Ändern, wie sie sind. */
export interface AccountInput { site?: string | null; user?: string | null; sure?: boolean | null; comment?: string | null }

/** Welche Partien der Eröffnungsbaum zählt (0.605.0): Brett, Brett + online, nur online. */
export type TreeSource = 'board' | 'both' | 'online';
/** Filter des Eröffnungsbaums (0.605.0): Quelle, Tempo der Online-Partien (leer = alle), nur die letzten x Jahre,
 * Online-Partien unsicherer Konten nur auf Wunsch (`withUnsure`, 0.612.0). */
export interface TreeFilter { source: TreeSource; speeds: string[]; years: number | null; withUnsure: boolean }

export interface RosterEntry {
  rb: number | null; n: string; elo: number | null; p: number; prev: string; cur: string;
  fide: string | null;
  /** Ohne FIDE-ID: Schlüssel für Karte und Online-Konten („n-…", 0.730.0). */
  key?: string | null;
  g: number; acc: Account[];
}

export type Phase = 'R1' | 'R2+' | 'So vorab' | 'So nach Sa';

/** Wessen Aufstellung die Prognose zeigt (Umschalter in `lh-fixture`). */
export type ForecastSide = 'opp' | 'own';

export interface Fixture {
  bye?: boolean;
  opp?: string;
  home?: boolean;
  date?: string | null;
  time?: string | null;
  venue?: string | null;
  status?: 'played' | 'open' | 'locked' | 'nodata';
  score?: string;
  unlock_after?: number;
  /** Spätere Runde: Prognose mit dem Stand von heute, wird nach jeder gespielten Runde neu gerechnet (2026-10-06). */
  provisional?: boolean;
  boards?: Board[];
  roster?: RosterEntry[];
  phase?: Phase;
  hit?: number | null;
  /** Nur gespielt (0.650.0): wie gut die Prognose lag — `players` der `of` Aufgestellten unter den wahrscheinlichsten,
   *  `boards` = erster Vorschlag genau am Brett. */
  eval?: ForecastHits;
}

/** Seit 0.658.0: an wie vielen besetzten Brettern (`of`) der Spieler Platz 1, unter den ersten 2 bzw. 3 der Vorschläge war;
 *  `e1..e3` = so oft hätte es nach den angesagten Prozenten treffen sollen (Tausendstel, Summe über die Bretter). */
export interface ForecastHits { top1: number; top2: number; top3: number; of: number; e1?: number; e2?: number; e3?: number;
  /** 0.659.0: Wahrscheinlichkeit für den, der wirklich kam (`pa`) bzw. bei gleichmäßigem Raten über die Meldeliste (`pb`), Tausendstel. */
  pa?: number; pb?: number }
/** Treffer der Prognose über alle Begegnungen der Saison (0.650.0, `GET /api/league/forecast-stats`). */
export interface ForecastTally extends ForecastHits { fixtures: number }
export interface ForecastStats {
  season: string | null;
  total: ForecastTally;
  rounds: (ForecastTally & { round: number })[];
  leagues: (ForecastTally & { tnr: number; name: string; rounds: (ForecastTally & { round: number })[] })[];
  /** Kalibrierung (0.658.0): je Stufe ab `from` % Fälle `n`, Summe der Angaben `p` (Tausendstel), eingetroffen `hits`. */
  calibration?: { from: number; n: number; p: number; hits: number }[];
}

export interface LeagueRound { round: number; date: string | null; played: boolean; open: boolean }

export interface League {
  tnr: number;
  name: string;
  season: string;
  level: number;
  boards: number;
  teams: string[];
  rounds: LeagueRound[];
  fixtures: Record<string, Record<string, Fixture>>;
  source: string;
  /** Tabelle + Endplatz-Prognose (1.062.0); fehlt in Ansichten, die vorher gerechnet wurden. */
  standings?: Standings | null;
}

/** Endplatz-Prognose einer Mannschaft: Wahrscheinlichkeit je Platz (Index 0 = 1. Platz), Ø Platz, wahrscheinlichster Platz,
 *  Bereich (10.–90. Perzentil), Ø Mannschafts- und Brettpunkte am Saisonende. */
export interface StandingForecast { dist: number[]; exp: number; mode: number; lo: number; hi: number; mp: number; bp: number }

export interface StandingRow {
  team: string; rank: number; played: number; won: number; drawn: number; lost: number; mp: number; bp: number;
  /** Nur solange die Saison offen ist. */
  fc?: StandingForecast | null;
}

/** `standings` der Liga-Ansicht (LeagueStandingsView): Tabelle nach Runde `after`, `final` = alles gespielt (keine Prognose). */
export interface Standings {
  after: number;
  final: boolean;
  runs: number;
  rows: StandingRow[];
  /** Ergebnis-Modell: Weißvorteil (Elo), Remis-Gewichte, Zahl der Kalibrierpartien. */
  model?: { adv: number; a: number; b: number; c: number; games: number };
}

export interface OpeningStats { n: number; first: [string, number, number | null][]; lines: [string, number, number | null][] }

/** Eröffnungsprofil über gefilterte Partien (0.617.0, `GET …/player/{fide}/profile`). */
export interface ProfileView {
  fide: string;
  name?: string;
  n: number;
  board: number;
  online: number;
  with_moves?: number;
  years?: [string, string] | null;
  white?: OpeningStats;
  black_e4?: OpeningStats;
  black_d4?: OpeningStats;
  black_other?: OpeningStats;
}

export interface PlayerCard {
  fide: string;
  /** Womit die API den Spieler findet, wenn es nicht die FIDE-ID ist (Spielervorbereitung: die Id im Bestand). */
  key?: string;
  name?: string;
  n: number;
  with_moves?: number;
  years?: [string, string] | null;
  src?: Record<string, number>;
  white?: OpeningStats;
  black_e4?: OpeningStats;
  black_d4?: OpeningStats;
  black_other?: OpeningStats;
  recent?: { date: string; event: string; vs: string; vs_elo: string; color: 'w' | 's'; score: number | null; opening: string }[];
  accounts: Account[];
  /** Geholte Online-Partien der gezeigten Konten — der Eröffnungsbaum kann sie einbeziehen. */
  online?: number;
  /** Davon aus unsicheren Konten — im Baum nur mit dem Schalter „auch unsichere Konten" (0.612.0). */
  onlineUnsure?: number;
}

/** `GET …/player/{fide}/recent` — die letzten Partien der Karte samt PGN (zum Nachspielen). */
/** Eine der letzten Partien samt PGN; die übrigen Angaben wie auf der Karte (seit 0.592.0 mitgeliefert). */
export interface RecentGame {
  date: string; vs: string; color: 'w' | 's'; pgn: string;
  event?: string; vs_elo?: string; score?: number | null; opening?: string;
}
export interface RecentGames { fide: string; games: RecentGame[] }

export interface SharedFixture {
  league: string; season: string; round: number; team: string; fixture: Fixture; generated: string; expires: string;
  /** Der Verein des Links (0.698.0) — die Seite ersetzt mit SEINEM Namen; fehlt bei älteren Servern. */
  club?: { id: number; name: string; anonName: string } | null;
  /** Teilbare Runden derselben Liga für die Mannschaft (0.899.0) — die Teilen-Seite wechselt mit `{token}~{runde}`. */
  rounds?: SharedRound[];
}

export interface SharedRound { round: number; date: string | null; opp: string | null; home: boolean | null; status: string | null }

export interface UpdateStatus { running: boolean; started: string | null; finished: string | null; ok: boolean | null; message: string | null }

/** `GET …/player/{fide}/tree` — Eröffnungsbaum eines Spielers mit einer Farbe ab einer Zugfolge. */
export interface OpeningTree {
  fide: string;
  name: string;
  color: 'w' | 's';
  /** Die Zugfolge bis hierher (englische SAN, mit Leerzeichen). */
  line: string;
  /** Partien mit dieser Farbe, die so begonnen haben. */
  total: number;
  /** Davon hier zu Ende (oder am Tiefen-Deckel). */
  ended: number;
  /** Davon Brett- bzw. Online-Partien (0.605.0). */
  board?: number;
  online?: number;
  /** Nächste Züge: Anzahl, Score aus SEINER Sicht (%, null = kein Ergebnis), jüngstes Jahr. */
  moves: { san: string; n: number; score: number | null; last: string | null; w?: number; d?: number; l?: number }[];
  /** Ab hier zählt der Baum keine Züge mehr (Halbzug 30); dahinter ist auch `total` 0. */
  tooDeep?: boolean;
  /** Nur Spielervorbereitung: ältere Bestandspartien fehlen; geladen sind die jüngsten `loaded` von `games`, ab `since`. */
  limited?: boolean;
  loaded?: number;
  games?: number;
  since?: string | null;
}
