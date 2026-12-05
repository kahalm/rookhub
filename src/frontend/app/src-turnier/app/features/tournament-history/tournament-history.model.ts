/** Warum ein Konto keinen Verlauf hat — ein Grund ist besser als eine leere Tabelle. */
export type HistoryStatus = 'ok' | 'noName' | 'sourceUnavailable';

/** Bedenkzeit-Klasse eines Turniers, abgeleitet aus der Bedenkzeit auf chess-results. */
export type HistorySpeed = 'standard' | 'rapid' | 'blitz' | 'unknown';

/**
 * Die Klassen in der Reihenfolge, in der sie ueberall stehen: von lang nach kurz — und `unknown`
 * am Ende.
 *
 * <p><b>`unknown` gehoert dazu.</b> Die Bedenkzeit steht auf einer eigenen Seite, die erst der
 * naechtliche Durchgang holt; und manche Turniere nennen gar keine. Faellt die Klasse aus der
 * Auswertung, verschwindet mit ihr die PERFORMANCE — also genau die Zahl, um die es hier geht.
 * Direkt nach dem Deploy war jedes Turnier `unknown` und die Uebersicht damit leer.</p>
 */
export const HISTORY_SPEEDS: HistorySpeed[] = ['standard', 'rapid', 'blitz', 'unknown'];

/**
 * Was in einer Klasse zusammenkommt: Turniere, PARTIEN und die mittlere Performance.
 *
 * <p>Turniere und Partien sind zwei verschiedene Groessen: fuenf Wochenend-Opens sind fuenf
 * Turniere und rund 25 Partien, eine Ligasaison ein Turnier und drei Partien.</p>
 */
export interface SpeedSummary {
  speed: HistorySpeed;
  played: number;
  /** Summe der gespielten Partien; `null`, solange keine einzige Karte sie kennt. */
  games: number | null;
  performance: number | null;
}

export interface PlayerHistoryEntry {
  chessResultsId: string;
  name: string;
  endDate: string | null;
  rank: number | null;
  playerCount: number | null;
  rounds: number | null;
  points: number | null;
  /** Turnier-Leistung — die Zahl, um die es hier eigentlich geht. */
  performanceRating: number | null;
  ratingChange: number | null;
  /** Wertung zu Turnierbeginn — der Bezugspunkt der Performance. */
  ratingBefore: number | null;
  /** `false` heisst „noch nicht gespielt" ODER „wird gerade geholt" (das Datum unterscheidet). */
  hasResult: boolean;
  /**
   * Ist die Spielerkarte schon abgerufen? Trennt „wird noch geholt" von „chess-results fuehrt
   * hier kein Einzelergebnis" — sonst wartet man auf eine Zahl, die nie kommt.
   */
  cardFetched: boolean;
  /**
   * Tatsaechlich gespielte Partien — nicht die Rundenzahl des Turniers: in einer Liga wird ein
   * Spieler an einem TEIL der Termine aufgestellt. `null`, solange die Karte sie nicht kennt.
   */
  gamesPlayed: number | null;
  /**
   * Bedenkzeit-Klasse. Eine Performance im Blitz und eine im Turnierschach sind zwei
   * verschiedene Zahlen, auch wenn beide „Performance" heissen — deshalb steht sie an jeder
   * Zeile und trennt die Auswertung. `unknown`, solange die Turnierseite dafuer fehlt.
   */
  speed: HistorySpeed;
  /**
   * Startnummer in diesem Turnier — damit verlinkt die Zeile die Spielerkarte auf chess-results
   * (dort steht die Elo-Berechnung). `null`/fehlend: nur die Turnierseite.
   */
  startNumber?: number | null;
  /** Nationale Wertung zu Turnierbeginn laut Spielerkarte (Oesterreich: OeSB-Elo). */
  ratingNational?: number | null;
}

export interface PlayerHistory {
  userId: number;
  displayName: string;
  status: HistoryStatus;
  entries: PlayerHistoryEntry[];
  /**
   * Wie viele Ergebnisse noch geholt werden. Jedes kostet einen Seitenabruf und laeuft im
   * Hintergrund — solange die Zahl groesser als null ist, lohnt ein zweiter Blick.
   */
  pending: number;
  /** FIDE-Kennung des Spielers, sofern bekannt — fuer den Link aufs FIDE-Profil. */
  fideId?: string | null;
  /** Geburtsjahr laut juengster Spielerkarte — nur fuer den FIDE-K-Faktor im Elo-Rechner. */
  birthYear?: number | null;
  /**
   * OeSB-Personennummer (Ident-Nummer aus oesterreichischen Turnieren, nur Foederation AUT) — fuer
   * den Link auf die nationale Elo-Vorschau. Fehlt, solange keine solche Zeile bekannt ist.
   */
  oesbId?: string | null;
}

/** Ein Freund, dessen Verlauf sich ansehen laesst. */
export interface HistoryFriend {
  userId: number;
  displayName: string;
  /** Traegt das Profil eine Kennung? Wenn nicht, sind Namensgleiche mit dabei. */
  exact: boolean;
  /**
   * Steht ein Nachname im Profil? Ohne ihn gibt es keinen Verlauf — der Freund steht trotzdem in
   * der Liste, nur nicht auswaehlbar: eine leere Auswahl nennt keinen Grund, ein ausgegrauter
   * Eintrag schon.
   */
  hasName: boolean;
  /**
   * Wie viele Turniere im Verlauf stehen. Freunde ohne Eintraege ruecken damit hinter die
   * verfolgten Spieler — sonst schieben leere Reiter die, die man sehen will, nach hinten.
   */
  entries: number;
}

/**
 * Ein VERFOLGTER Spieler: jemand ohne Konto hier, dessen Verlauf man mitliest — das eigene Kind,
 * ein Vereinskamerad, der Gegner der naechsten Runde.
 *
 * <p>Die Turnierdaten dahinter sind auf chess-results oeffentlich; verfolgt wird deshalb eine
 * SUCHE (Name plus Kennungen), kein Konto. Die Liste gehoert dem Konto, das sie angelegt hat.</p>
 */
export interface TrackedPlayer {
  id: number;
  displayName: string;
  /** Traegt der Eintrag eine Kennung? Sonst sind Namensgleiche mit dabei. */
  exact: boolean;
  /**
   * Die Suche dahinter — dieselben Felder, die beim Verfolgen hingingen. Sie kommen zurueck,
   * damit „nicht mehr verfolgen" ein Rueckgaengig haben kann, ohne den Spieler erneut zu suchen.
   */
  lastName: string;
  firstName: string | null;
  fideId: string | null;
  chessResultsId: string | null;
}

/** Was beim Verfolgen an den Server geht — genau das, was die Spielersuche zurueckgab. */
export interface TrackPlayerRequest {
  lastName: string;
  firstName: string | null;
  fideId: string | null;
  chessResultsId: string | null;
  displayName: string;
}

/**
 * Eine Lichess-Übertragung, in der der Spieler spielt oder spielte (1.068.0) — für Turniere, die nicht auf chess-results stehen
 * (WM 2026 Gukesh–Sindarov). Abgleich über die FIDE-ID; Stand laut Rangliste von Lichess.
 */
export interface PlayerBroadcast {
  tourId: string;
  tourName: string;
  /** Runde für den Live-Link (laufende bzw. zuletzt gespielte) → `/live/lichess/{roundId}`. */
  roundId: string | null;
  roundName: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Läuft gerade. */
  live: boolean;
  /** In diesem Moment wird eine Runde gespielt. */
  roundOngoing: boolean;
  points: number | null;
  gamesPlayed: number | null;
  rank: number | null;
  playerCount: number | null;
  rating: number | null;
  /** chess-results-Turniernummern aus dem Steckbrief — derselbe Eintrag im Verlauf bekommt dann nur den Live-Link. */
  chessResultsIds: string[];
  /** Lichess-Seite des Turniers. */
  url: string;
}

/** Antwort von `/api/tournament-history/broadcasts` bzw. `…/tracked/{id}/broadcasts`. */
export interface PlayerBroadcasts {
  /** `null` = keine FIDE-ID bekannt, nichts zu suchen. */
  fideId: string | null;
  /** Der gemeinsame Index wird gerade erstmals aufgebaut — gleich noch einmal fragen. */
  pending: boolean;
  items: PlayerBroadcast[];
}
