namespace RookHub.Api.Models;

// LeagueHub — Tiroler Mannschaftsmeisterschaft (TMM): Aufstellungs-Prognosen je Brett.
//
// Das Schema folgt bewusst der Vorlage aus der Python-Fassung (~/claude/league-analyzer, tmm.sqlite):
// Zeilen sind so gespeichert, wie chess-results sie liefert (Teamnamen als Text, keine Vereins-Tabelle).
// Die Spielgemeinschaften wechseln ihre Namen fast jede Saison — eine normalisierte Vereins-Tabelle
// hätte mehr Fehler eingebaut als verhindert; die Zuordnung macht LeagueClub.Canonical.

/// <summary>Eine Liga einer Saison (= ein chess-results-Turnier), z. B. „TMM Landesliga 2026/2027".</summary>
public class LeagueTournament
{
    /// <summary>chess-results-Turniernummer (tnr…aspx) — PK.</summary>
    public int Tnr { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>„2026/27".</summary>
    public string Season { get; set; } = string.Empty;
    /// <summary>Tirol/Österreich (chess-results) seit 0.719.0: 1 = 1. Bundesliga, 2 = 2. Bundesliga, 3 = Landesliga, 4 = 1. Klasse,
    /// 5 = 2. Klasse, 6 = Gebietsklasse (vorher Landesliga 1 … Gebietsklasse 4 — <see cref="Services.League.LeagueLevels"/>).
    /// Bayern (Ligamanager): <see cref="Services.League.LigamanagerSource.LevelOf"/> — 1 = Oberliga … 8 = C-Klasse.</summary>
    public int Level { get; set; }
    public string League { get; set; } = string.Empty;
    /// <summary>„Ost", „West", „Aufstiegs-Playoff" … oder leer.</summary>
    public string Grp { get; set; } = string.Empty;
    /// <summary>„Liga" oder „Playoff" — trainiert und prognostiziert wird nur „Liga".</summary>
    public string Stage { get; set; } = "Liga";
    /// <summary>Abgebrochene Saison (Corona 2021/22) — zählt nicht.</summary>
    public bool Aborted { get; set; }
    public string? Start { get; set; }
    public string? End { get; set; }
    public int? Rounds { get; set; }
    public DateTime UpdatedAt { get; set; }
    /// <summary>
    /// Herkunft der Liga (2026-10-07): <c>null</c> = chess-results (dann ist <see cref="Tnr"/> die chess-results-Nummer),
    /// <c>"ligamanager"</c> = SBV-Ligamanager (Bayern, <see cref="Services.League.LigamanagerSource"/>; <see cref="Tnr"/> ist dann
    /// <see cref="Services.League.LigamanagerSource.TnrOffset"/> + Liga-Id des Ligamanagers, z. B. 900 002 573). „Daten aktualisieren" holt jede Liga aus ihrer Quelle.
    /// </summary>
    public string? Source { get; set; }
    /// <summary>Wo die Liga in der Quelle liegt — beim Ligamanager „bsb/2026-2027/landesliga-sued-2573" (Region/Saison/Slug-Id).</summary>
    public string? SourceRef { get; set; }
    /// <summary>Bretter je Begegnung, wenn die Quelle sie vor der ersten gespielten Runde kennt (chess-results: <c>null</c> —
    /// dort kommen sie aus den Brettpaarungen, sonst aus <see cref="Level"/>).</summary>
    public int? Boards { get; set; }
}

/// <summary>Datum einer Runde (aus der Brettpaarungs-Seite, „1. Runde am 03.10.2026").</summary>
public class LeagueRound
{
    public int Id { get; set; }
    public int Tnr { get; set; }
    public int Round { get; set; }
    public DateOnly? Date { get; set; }
}

/// <summary>Mannschaftskampf. <see cref="Away"/> = „spielfrei" bei Freilos.</summary>
public class LeagueMatch
{
    public int Id { get; set; }
    public int Tnr { get; set; }
    public int Round { get; set; }
    public int? MatchNo { get; set; }
    public string Home { get; set; } = string.Empty;
    public string Away { get; set; } = string.Empty;
    public double? HomePts { get; set; }
    public double? AwayPts { get; set; }
    public string? Date { get; set; }
    public string? Time { get; set; }
    public string? Venue { get; set; }
}

/// <summary>Eine Brettpartie. Spieler sind leer (null) bei „Brett nicht besetzt".</summary>
public class LeagueGame
{
    public int Id { get; set; }
    public int Tnr { get; set; }
    public int Round { get; set; }
    public int MatchNo { get; set; }
    public int Board { get; set; }
    public string HomeTeam { get; set; } = string.Empty;
    public string AwayTeam { get; set; } = string.Empty;
    public string? HomePlayer { get; set; }
    public string? AwayPlayer { get; set; }
    public string? HomeTitle { get; set; }
    public string? AwayTitle { get; set; }
    /// <summary>„w" oder „s" (Farbe des Heimspielers).</summary>
    public string? HomeColor { get; set; }
    public string Result { get; set; } = string.Empty;
    public double? HomeScore { get; set; }
    public double? AwayScore { get; set; }
    /// <summary>0 = gespielt, 1 = kampflos (+/-), 2 = beide nicht angetreten („- - -", z. B. Corona-Abbruch).</summary>
    public int Forfeit { get; set; }
    public string? HomeFide { get; set; }
    public string? AwayFide { get; set; }
    public int? HomeRb { get; set; }
    public int? AwayRb { get; set; }
    public int? HomeElo { get; set; }
    public int? AwayElo { get; set; }
    public string? PgnId { get; set; }
}

/// <summary>Ein gemeldeter Spieler eines Teams (Startrangliste art=16), samt Einsatz-Statistik (art=20).</summary>
public class LeaguePlayer
{
    public int Id { get; set; }
    public int Tnr { get; set; }
    public string Team { get; set; } = string.Empty;
    /// <summary>Platz in der Meldeliste — die Bretter folgen dieser Reihenfolge.</summary>
    public int? RosterBoard { get; set; }
    public int? StartNr { get; set; }
    public string? Title { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Name ohne akademische Titel, klein („schnabl, andreas") — Schlüssel zu den Brettpaarungen.</summary>
    public string NameKey { get; set; } = string.Empty;
    public string? FideId { get; set; }
    public int? EloI { get; set; }
    public int? EloN { get; set; }
    public string? Fed { get; set; }
    public double? Points { get; set; }
    public int? Games { get; set; }
    public int? EloPerf { get; set; }
}

/// <summary>Spielerkarte (Eröffnungsprofil als JSON) + alle Turnierpartien als PGN, je FIDE-ID.</summary>
public class LeaguePlayerProfile
{
    public string FideId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public int GameCount { get; set; }
    /// <summary>Kurzprofil wie es die Oberfläche zeigt (weiß/schwarz, Linien, letzte Partien).</summary>
    public string ProfileJson { get; set; } = "{}";
    /// <summary>Alle Partien (Lumbra + chess-results, Dubletten entfernt), neueste zuerst.</summary>
    public string Pgn { get; set; } = string.Empty;
    /// <summary>Wann die chess-results-Partien zuletzt geholt wurden (Nachladen, wenn älter als 14 Tage).</summary>
    public DateTime? CrFetchedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>Ein Online-Konto, das der Spieler SELBST offengelegt hat (Klarname im Profil …).</summary>
public class LeagueOnlineAccount
{
    public int Id { get; set; }
    public string FideId { get; set; } = string.Empty;
    /// <summary>Kürzel der Seite aus <c>LeagueOnlineSites</c> — heute „lichess" oder „chess.com".</summary>
    public string Site { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    public string Url { get; set; } = string.Empty;
    /// <summary>„sicher" (= gesichert) oder „wahrscheinlich" (= unsicher). Teilen-Links zeigen nur „sicher".</summary>
    public string Confidence { get; set; } = string.Empty;
    /// <summary>Kommentar — beim Import aus Python die Belege, in LeagueHub frei (0.605.0).</summary>
    public string? Evidence { get; set; }
    /// <summary>In LeagueHub angelegt oder bearbeitet — ein erneuter Import des Bündels lässt diese Zeile stehen.</summary>
    public bool Manual { get; set; }
    public DateTime? UpdatedAt { get; set; }
    /// <summary>
    /// Wer das Konto eingetragen hat (0.630.0, Wunsch: „beim Spieler vermerken, wer ihn hinzugefügt hat, in dem Fall dann anonym"):
    /// der Nutzername, <see cref="LeagueOnlineAccountService.Anonymous"/> über einen Teilen-Link, <c>null</c> bei älteren Konten und
    /// denen der Suche.
    /// </summary>
    public string? AddedBy { get; set; }
    /// <summary>Über welchen Teilen-Link eingetragen (SHA-256 hex des Tokens wie bei den Vereinspartien) — der Link selbst steht nirgends.</summary>
    public string? AddedShareHash { get; set; }

    // ── Abruf der Partien (LeagueOnlineSync, 0.605.0) ──
    /// <summary>Letzter Abruf (auch ein gescheiterter); <c>null</c> = noch nie.</summary>
    public DateTime? SyncedAt { get; set; }
    /// <summary>Bis wohin geholt ist: Lichess <c>createdAt</c>, chess.com <c>end_time</c> der jüngsten Partie (ms).</summary>
    public long SyncCursor { get; set; }
    public string? SyncError { get; set; }
    /// <summary>Beim letzten Abruf blieb etwas übrig (Deckel je Lauf) — gleich wieder dran, nicht erst nach dem Intervall.</summary>
    public bool SyncMore { get; set; }
    /// <summary>Gespeicherte Partien dieses Kontos.</summary>
    public int GameCount { get; set; }
}

/// <summary>
/// Eine Online-Partie eines Ligaspielers (0.605.0, Wunsch 2026-09-30: „im Hintergrund holst du die Spiele dieser User und
/// legst sie in der DB ab"). Nur Standardschach ab der Grundstellung; die Züge als englische SAN (Hauptvariante), dazu die
/// ersten <c>LeagueOnlineSync.LineMaxPlies</c> Halbzüge gesondert für den Eröffnungsbaum. Getrennt vom Profil-PGN: das hält
/// die Brettpartien, und ein Blitzspieler hätte es mit tausenden Partien aufgebläht.
/// </summary>
public class LeagueOnlineGame
{
    public long Id { get; set; }
    public int AccountId { get; set; }
    public LeagueOnlineAccount Account { get; set; } = null!;
    /// <summary>Denormalisiert — der Baum fragt je Spieler, nicht je Konto.</summary>
    public string FideId { get; set; } = string.Empty;
    /// <summary>Kennung der Partie auf der Seite (Lichess-Id, chess.com-Nummer).</summary>
    public string ExternalId { get; set; } = string.Empty;
    public DateTime PlayedAt { get; set; }
    /// <summary>bullet, blitz, rapid, classical, correspondence (<c>LeagueOnlineSync.Speeds</c>).</summary>
    public string Speed { get; set; } = string.Empty;
    public bool Rated { get; set; }
    /// <summary>Der Spieler hatte Weiß.</summary>
    public bool White { get; set; }
    /// <summary>„1-0", „0-1" oder „1/2-1/2".</summary>
    public string Result { get; set; } = string.Empty;
    public string? Opponent { get; set; }
    public int? OpponentRating { get; set; }
    public int? PlayerRating { get; set; }
    /// <summary>Die ersten Halbzüge mit Leerzeichen („e4 e5 Nf3") — der Baum sucht darin per Präfix.</summary>
    public string Line { get; set; } = string.Empty;
    /// <summary>Die ganze Hauptvariante in SAN.</summary>
    public string Moves { get; set; } = string.Empty;
    public int Plies { get; set; }
}

/// <summary>
/// Ein vorgeschlagenes Online-Konto (0.607.0, Wunsch 2026-09-30): LeagueHub sucht auf Lichess und chess.com nach Konten, deren
/// Name zum Spieler passt, und legt sie hier ab — ein Verwalter übernimmt sie (dann ein <see cref="LeagueOnlineAccount"/>) oder
/// verwirft sie. Verworfene bleiben stehen, damit derselbe Vorschlag nicht wiederkommt.
/// </summary>
public class LeagueAccountSuggestion
{
    public int Id { get; set; }
    public string FideId { get; set; } = string.Empty;
    public string Site { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    public string Url { get; set; } = string.Empty;
    /// <summary>Wie stark die Hinweise sind — sortiert die Liste; die Gründe stehen in <see cref="Evidence"/>.</summary>
    public int Score { get; set; }
    /// <summary>Die Hinweise als Satz („Klarname im Profil; Land Österreich") — wird beim Übernehmen der Kommentar.</summary>
    public string Evidence { get; set; } = string.Empty;
    /// <summary>Der Name, der im Profil steht (falls einer).</summary>
    public string? ProfileName { get; set; }
    public string? Location { get; set; }
    /// <summary>Zuletzt auf der Seite gesehen.</summary>
    public DateTime? LastActive { get; set; }
    public LeagueSuggestionStatus Status { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? DecidedAt { get; set; }
    /// <summary>Wer vorgeschlagen hat: <c>null</c> = die Namenssuche (<c>LeagueAccountFinder</c>), <c>team</c> = die Team-Suche
    /// (<c>LeagueTeamScout</c>, 0.612.0), <c>report</c> = aus einer Meldung Dritter (<c>ZugspitzeOnlineReports</c>, 0.716.0). Die
    /// Namenssuche räumt beim erneuten Suchen nur IHRE offenen Vorschläge weg.</summary>
    public string? Source { get; set; }
}

public enum LeagueSuggestionStatus { Open = 0, Rejected = 1 }

/// <summary>Wann für einen Spieler zuletzt nach Konten gesucht wurde — und sein Jahrgang (Minderjährige werden nie gesucht).</summary>
public class LeagueAccountScan
{
    public string FideId { get; set; } = string.Empty;
    public int? BirthYear { get; set; }
    /// <summary>Föderation laut FIDE — ein Profil aus diesem Land ist kein Widerspruch.</summary>
    public string? Federation { get; set; }
    public DateTime ScannedAt { get; set; }
    /// <summary>Warum nicht gesucht wurde („minderjährig", „Jahrgang unbekannt") oder was schiefging.</summary>
    public string? Note { get; set; }
    public int Found { get; set; }
    /// <summary>Mit welcher Fassung der Regeln gesucht wurde (<c>LeagueAccountFinder.CurrentVersion</c>) — ältere werden einmal
    /// neu gesucht, sonst gälte eine geänderte Regel erst nach 90 Tagen.</summary>
    public int Version { get; set; }
}

/// <summary>
/// Eine Lichess-Übertragung (Broadcast) eines Turniers am Brett, deren Partien in die Spielerkarten eingespielt werden
/// (0.608.0). Die Partien tragen die FIDE-ID beider Spieler — zugeordnet wird darüber, nicht über Namen.
/// </summary>
public class LeagueBroadcast
{
    /// <summary>Kennung des Turniers auf Lichess (8 Zeichen).</summary>
    public string TourId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Location { get; set; }
    public DateTime? StartsAt { get; set; }
    public DateTime? EndsAt { get; set; }
    /// <summary>Von Hand hinzugefügt (sonst über die Suche gefunden).</summary>
    public bool Manual { get; set; }
    public DateTime FoundAt { get; set; }
    /// <summary>Zuletzt eingespielt; <c>null</c> = noch nie.</summary>
    public DateTime? ImportedAt { get; set; }
    /// <summary>Alle Runden vorbei und eingespielt — wird nicht mehr geholt.</summary>
    public bool Finished { get; set; }
    /// <summary>Partien mit Ligaspielern beim letzten Einspielen.</summary>
    public int Games { get; set; }
    public string? Error { get; set; }
    /// <summary>Beginn der nächsten noch nicht fertigen Runde laut Lichess (1.017.0) — ab da prüft der schnelle Takt
    /// (<c>LeagueBroadcastLiveScheduler</c>) alle 10 min; <c>null</c> = keine mehr bekannt.</summary>
    public DateTime? NextRoundAt { get; set; }
    /// <summary>Bis wann eine Runde als laufend gilt (1.017.0): eine Runde läuft laut Lichess, oder sie hat begonnen und ist noch nicht
    /// fertig — höchstens <c>LeagueBroadcastImport.LiveWindow</c> nach ihrem Beginn. <c>null</c> = gerade keine.</summary>
    public DateTime? LiveUntil { get; set; }
}

/// <summary>
/// Ein Lichess-Konto aus dem Umfeld der Tiroler Vereine (0.612.0): Mitglied eines Tiroler Lichess-Teams oder Spieler für ein
/// solches in einem Team-Battle (Online-TMM 2021, Quarantäne-Liga …). Die Team-Suche (<c>LeagueTeamScout</c>) prüft jedes Konto
/// einmal — Klarname im Profil, sonst Stellungen gegen die Spieler des Vereins — und legt Treffer als Vorschläge ab.
/// </summary>
public class LeagueScoutAccount
{
    /// <summary>Lichess-Kennung (klein).</summary>
    public string UserName { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    /// <summary>Die Tiroler Teams, in denen es Mitglied ist (durch „; " getrennt).</summary>
    public string? Teams { get; set; }
    /// <summary>Für welches Team es in einem Team-Battle gespielt hat — der Verein, gegen dessen Spieler die Stellungen zählen.</summary>
    public string? PlayedFor { get; set; }
    /// <summary>In welchen Team-Battles (Serie ohne Runde, „Online TMM 2021", „Lichess Quarantäne-Liga 7C"; durch „; " getrennt,
    /// 0.619.0) — für die Konto-Prüfung (i).</summary>
    public string? Events { get; set; }
    public DateTime FoundAt { get; set; }
    public DateTime? CheckedAt { get; set; }
    /// <summary>Was die Prüfung ergab („Vorschlag für …", „kein Klarname, zu wenige Partien" …).</summary>
    public string? Result { get; set; }
}

/// <summary>
/// Ein Online-Konto, das ein Spieler SELBST gemeldet hat (0.619.0) — z. B. auf der Meldeliste der Online-TMM 2021 des Tiroler
/// Landesverbands (Klarname + Lichess-Name, mit Zustimmung veröffentlicht). Die Konto-Prüfung (i) zeigt es als stärksten Beleg.
/// </summary>
public class LeagueSelfReport
{
    public int Id { get; set; }
    public string FideId { get; set; } = string.Empty;
    public string Site { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    /// <summary>Woher („Meldeliste Online-TMM 2021").</summary>
    public string Source { get; set; } = string.Empty;
    /// <summary>Für welches Team gemeldet.</summary>
    public string? Team { get; set; }
    /// <summary>
    /// <c>null</c> = der Spieler hat es SELBST gemeldet. Sonst der Name dessen, der die Zuordnung gemeldet hat (0.629.0, z. B. „Ranni"
    /// mit seiner Vorbereitungs-Liste vom 01.10.2026) — im (i) eine eigene Zeile „Gemeldet von …", nicht „Selbstmeldung".
    /// </summary>
    public string? Reporter { get; set; }
    /// <summary>Anmerkung des Meldenden („bestätigt, eigene Prüfung", „uninteressant — keine brauchbaren Partien").</summary>
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Öffentlicher Teilen-Link auf genau eine Begegnung (Token = Geheimnis, 144 Bit).</summary>
public class LeagueShare
{
    public string Token { get; set; } = string.Empty;
    /// <summary>Der Verein, der den Link erzeugt hat (Mandanten-Schritt 2026-10-07) — alles, was über den Link hereinkommt
    /// (Partien, Formulare, Entwürfe, Stapel), gehört diesem Verein, und die Seite des Links ersetzt mit dessen
    /// <see cref="LeagueClub.AnonName"/>.</summary>
    public int ClubId { get; set; }
    public int Tnr { get; set; }
    public int Round { get; set; }
    public string Team { get; set; } = string.Empty;
    public DateOnly Expires { get; set; }
    public int? CreatedByUserId { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Fertig gerechnete Ansicht einer Liga (Prognosen aller Begegnungen) — beim Aktualisieren neu.</summary>
public class LeagueView
{
    public int Tnr { get; set; }
    public string Json { get; set; } = "{}";
    public DateTime GeneratedAt { get; set; }
}

/// <summary>
/// Eine Partie aus der VEREINS-Datenbank (von Mitgliedern hochgeladen: PGN oder Partieformular). Mindestens eine Seite
/// ist ein Ligaspieler, sonst wird sie gar nicht angenommen. Datum nur als JAHR.
///
/// <para><b>Anonymisiert</b> (<see cref="Anonymized"/>, Häkchen „Meinen Namen durch Schwaz ersetzen"): die Seite heißt
/// wie der Verein (<see cref="LeagueClub.AnonName"/>, „Schwaz" bzw. „Weilheim"), ohne FIDE-ID (die Elo bleibt seit 1.053.0), Veranstaltung fällt weg, und es wird NICHT gespeichert, wer hochgeladen hat
/// (<see cref="UploadedByUserId"/> und <see cref="CreatedAt"/> bleiben leer) — damit man nicht gegen die eigenen Spieler
/// vorbereiten kann. Wer hinter „Schwaz" SPIELT, steht seit 0.648.0 intern in <see cref="WhiteRealName"/> /
/// <see cref="BlackRealName"/> (Wunsch 2026-10-04: „für spätere Auswertungen, niemals in der GUI ausgeben") — kein DTO,
/// kein PGN, keine Analyse und kein Teilen-Link trägt diese Spalten.</para>
///
/// <para><b>Über einen Teilen-Link</b> (ohne Konto) trägt die Zeile den Link als SHA-256 (<see cref="UploadShareHash"/>) —
/// auch bei anonymisierten Partien: der Link ist der Weg, nicht die Person, und nur so entfernt ein Verwalter alles, was
/// über einen weitergereichten Link hereinkam (Codereview 2026-09-29, A2-009).</para>
/// </summary>
public class LeagueClubGame
{
    public int Id { get; set; }
    /// <summary>Der Verein, in dessen Vereins-Datenbank die Partie liegt (Mandanten-Schritt 2026-10-07). Ein Verein sieht NIE
    /// die Partien eines anderen — jeder Lese- und Schreibweg filtert AUSDRÜCKLICH nach <see cref="LeagueClub"/> aus dem
    /// Kontext der Anfrage (<c>LeagueClubResolver</c>), bewusst ohne zweiten globalen Query-Filter (siehe
    /// <c>LeagueClubGameConfiguration</c>).</summary>
    public int ClubId { get; set; }
    public int? Year { get; set; }
    public string White { get; set; } = string.Empty;
    public string Black { get; set; } = string.Empty;
    public string? WhiteFide { get; set; }
    public string? BlackFide { get; set; }
    public int? WhiteElo { get; set; }
    public int? BlackElo { get; set; }
    public string Result { get; set; } = "*";
    public string? Event { get; set; }
    public int Plies { get; set; }
    /// <summary>Die Partie als PGN (nur Hauptvariante, Kopf auf das Nötige beschränkt).</summary>
    public string Pgn { get; set; } = string.Empty;
    /// <summary>SHA-256 (hex) über die Hauptvariante — erkennt dieselbe Partie ein zweites Mal.</summary>
    public string MovesHash { get; set; } = string.Empty;
    public bool Anonymized { get; set; }
    /// <summary>Wer hochgeladen hat — nur bei NICHT anonymisierten Partien (dann darf er sie selbst löschen).</summary>
    public int? UploadedByUserId { get; set; }
    public DateTime? CreatedAt { get; set; }
    /// <summary>Über welchen Teilen-Link hochgeladen (SHA-256 hex des Tokens, <c>LeagueClubService.ShareHashOf</c>) —
    /// <c>null</c> = angemeldet hochgeladen. Der Link selbst steht nirgends.</summary>
    public string? UploadShareHash { get; set; }
    /// <summary>Über einen Teilen-Link ohne Konto (0.656.0): SHA-256 des Zuordnungs-Schlüssels, den nur der Browser des
    /// Hochladenden kennt. Meldet er sich später an und sagt JA zur Rückfrage, wird die Partie seinem Konto zugeordnet
    /// (<c>LeagueClubService.ClaimAsync</c>) — auch eine „Schwaz"-Partie, aber nur mit dieser Zustimmung. Danach leer.</summary>
    public string? ClaimKeyHash { get; set; }

    /// <summary>Wer hinter „Schwaz" auf Weiß spielt — NUR intern für Auswertungen, nie ausgeben (Klassenkommentar).
    /// <c>null</c> = Seite nicht ersetzt oder vor 0.648.0 ersetzt.</summary>
    public string? WhiteRealName { get; set; }
    public string? WhiteRealFide { get; set; }
    /// <summary>Wie <see cref="WhiteRealName"/>, für Schwarz.</summary>
    public string? BlackRealName { get; set; }
    public string? BlackRealFide { get; set; }

    /// <summary>Die Brettpaarung (<see cref="LeagueGame"/>), die diese Partie ist — vom Nutzer gewählt bzw. beim Hinzufügen
    /// eindeutig erkannt (0.678.0, <see cref="Services.League.LeaguePairingFinder"/>); <c>null</c> = keine bzw. nicht
    /// zugeordnet. Schlägt jede Raterei über Spieler und Jahr (Paarungen der Runde, Taktik-Kapitel). Kein Fremdschlüssel —
    /// aber seit 0.716.1 STABIL: ein Aktualisieren erhält die Id je (Tnr, Runde, Begegnung, Brett)
    /// (<see cref="Services.League.LeagueGameLinks.Merge"/>; vorher legte es alle Zeilen einer Liga neu an, und jede
    /// Zuordnung hing danach ins Leere). Gesetzt wird sie nur über <see cref="Services.League.LeagueGameLinks.Set"/>, zusammen
    /// mit dem Schlüssel <see cref="LeagueTnr"/>/<see cref="LeagueRound"/>/<see cref="LeagueMatchNo"/>/<see cref="LeagueBoard"/>;
    /// gelesen nur über <see cref="Services.League.LeagueGameLinks.ResolveAsync"/> (tote Id → über den Schlüssel, sonst wie
    /// keine Zuordnung).</summary>
    public int? LeagueGameId { get; set; }
    /// <summary>Sicherheitsnetz zu <see cref="LeagueGameId"/> (0.716.1): die Paarung als Schlüssel (Tnr, Runde, Begegnung, Brett) —
    /// nach jedem Ersetzen einer Liga wird die Id daraus neu aufgelöst (<see cref="Services.League.LeagueGameLinks.RelinkAsync"/>).
    /// Alle vier oder keiner.</summary>
    public int? LeagueTnr { get; set; }
    public int? LeagueRound { get; set; }
    public int? LeagueMatchNo { get; set; }
    public int? LeagueBoard { get; set; }
    /// <summary>Die Zuordnung ist VORLÄUFIG (0.832.0, Wunsch 2026-10-24: „direkt nach dem Einlesen die Matchings für die aktuelle
    /// Runde schreiben und später nur bestätigen"): gesetzt auf ein Brett der laufenden Runde, an dem chess-results noch keine
    /// Spieler hat (Brett aus Farbe + Meldeliste geschätzt, <see cref="Services.League.LeagueProvisionalPairing"/>). Nach jedem
    /// Aktualisieren bestätigt (<c>false</c>), umgehängt oder gelöst; von Hand bestätigen geht auch. Gesetzt nur über
    /// <see cref="Services.League.LeagueGameLinks.Set"/>.</summary>
    public bool LeaguePairingProvisional { get; set; }

    /// <summary>Archiviert (2026-10-06, Wunsch: „wenn eine 2. Partie über ein Scoresheet hinzugefügt wird, die schon eingegeben
    /// ist, das alte archivieren, damit es nicht mehr aufscheint"): eine neuere Fassung derselben Partie hat sie ersetzt.
    /// Ein globaler Filter blendet archivierte Partien überall aus (<c>IgnoreQueryFilters</c> nur für Konto löschen,
    /// Rückbau eines Teilen-Links und Zuordnen nach dem Anmelden). <c>null</c> = aktiv.</summary>
    public DateTime? ArchivedAt { get; set; }
    /// <summary>Die Partie, die diese ersetzt hat (kein Fremdschlüssel).</summary>
    public int? ReplacedById { get; set; }
    /// <summary>Teilen-Link (2026-11-09, <see cref="Services.League.ClubGameLinks"/>): <c>/cg/{token}</c> zeigt ohne Anmeldung nur diese
    /// Partie; <c>null</c> = nicht geteilt.</summary>
    public string? ShareToken { get; set; }
    /// <summary>Nur in der Antwort des Hinzufügens: wie viele ältere Fassungen diese Partie gerade archiviert hat.</summary>
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public int Replaced { get; set; }
    /// <summary>Nur in der Antwort des Hinzufügens: so viele vorhandene Fassungen blieben als mögliche Dublette stehen — ein Verwalter
    /// entscheidet („ältere archivieren“).</summary>
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public int PossibleDuplicates { get; set; }

    /// <summary>Liga der Partie („Landesliga") — 0.666.0, aus dem Abgleich der Paarungen (Gegner-FIDE-ID gegen die Spielpläne);
    /// <c>null</c> = nicht bestimmbar. Wird NICHT in der Vereins-Datenbank gezeigt, sondern geht nur in die Kopie in „Meine
    /// Partien" (<see cref="SavedGame.Classifier1"/>): Liga + Saison + Gegner machten die „Schwaz"-Seite im öffentlichen Spielplan
    /// wieder auffindbar.</summary>
    public string? Classifier1 { get; set; }

    /// <summary>Jahrgang der Partie („2026/27"), wie <see cref="Classifier1"/>.</summary>
    public string? Classifier2 { get; set; }

    /// <summary>Herkunft (1.017.0): <c>null</c> = hochgeladen (PGN, ChessBase, Partieformular); „Lichess-Übertragung" = von selbst
    /// aus einer öffentlich übertragenen Ligapartie mit der eigenen Mannschaft (<see cref="Services.League.ClubBroadcastGames"/>) —
    /// dann mit echten Namen, FIDE-ID und Elo auch für die eigenen Spieler (die Partie ist ohnehin öffentlich).</summary>
    public string? Source { get; set; }
    /// <summary>Die Partie bei Lichess (<c>GameURL</c> der Übertragung) — der Schlüssel, an dem ein erneutes Einspielen dieselbe
    /// Partie erkennt (eindeutig je Verein, auch über archivierte hinweg).</summary>
    public string? SourceUrl { get; set; }
    /// <summary>Der volle Spieltag — nur bei übertragenen Partien (hochgeladene tragen bewusst nur das <see cref="Year"/>).</summary>
    public DateOnly? PlayedOn { get; set; }
    /// <summary>Die Runde, wie die Übertragung sie nennt („3.2" = Runde 3, Brett 2) — nur bei übertragenen Partien.</summary>
    public string? SourceRound { get; set; }
}

/// <summary>
/// Eine gemerkte Namens-Zuordnung der Vereins-Datenbank (Wunsch 2026-09-28: „wenn ich einen Spieler umbenenne, merk dir
/// das zum Original und matche das zukünftig bei allen selbst"): so, wie ein Name in einem PGN stand
/// (<see cref="NameKey"/>, klein, ohne Akzente und Titel), gehört er zu diesem Spieler — Ligaspieler oder aus der
/// Megabase. Gilt für ALLE künftigen Abgleiche. Bewusst OHNE Verweis auf eine Partie oder den, der korrigiert hat: sonst
/// ließe sich über die Zuordnung doch nachvollziehen, wer hinter einem „Schwaz" steht.
/// </summary>
public class LeagueNameAlias
{
    public int Id { get; set; }
    public string NameKey { get; set; } = string.Empty;
    /// <summary>FIDE-ID des Spielers; fehlt bei Ligaspielern ohne ID oder Megabase-Einträgen ohne ID.</summary>
    public string? Fide { get; set; }
    /// <summary>Der Name, wie er gespeichert wird (Meldeliste bzw. Megabase).</summary>
    public string Name { get; set; } = string.Empty;
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// Ein Spieler aus der ChessBase-Megabase (ganzes Verzeichnis, nicht nur Ligaspieler) — für die Namenssuche beim
/// Korrigieren in der Vereins-Datenbank („mit Häkchen über alle Spieler der Megabase", Wunsch 2026-09-28). Eingespielt
/// über <c>POST /api/league/admin/mega-players</c> (Skript <c>scan_mega_players.py</c>), ersetzt jedes Mal alles.
/// </summary>
public class LeagueMegaPlayer
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Name klein, ohne Akzente („hengl, philip") — Präfix-Suche über den Index.</summary>
    public string NameKey { get; set; } = string.Empty;
    public string? FideId { get; set; }
    public int Games { get; set; }
    public int? LastYear { get; set; }
    public int? MaxElo { get; set; }
}

/// <summary>
/// Eine eingereichte Partieliste, die noch nicht (ganz) importiert ist (0.595.0, Wunsch 2026-09-28: „wenn jemand eine neue
/// Ligapartie einträgt — egal wie — soll sie gleich online abgelegt werden, damit ein Admin den Import fertigstellen kann,
/// wenn er keine Lust mehr hat"; analog zu den Partieformularen). Angelegt, sobald die Übersicht gelesen wird; trägt den
/// Rohtext, den Stand der Übersicht (Korrekturen, für den Server opak) und welche Partien schon importiert sind.
/// <para>Mit dem Abschluss (alles importiert) oder Verwerfen wird die Zeile GELÖSCHT — der Rohtext nennt die Spieler von
/// Schwaz noch mit Namen, und das soll nicht liegen bleiben. Ohne Bewegung nach <c>LeagueClubDraftService.Retention</c> ebenso.</para>
/// </summary>
public class LeagueClubDraft
{
    public int Id { get; set; }
    /// <summary>Der Verein, in dessen Vereins-Datenbank die Liste gehen soll (Mandanten-Schritt 2026-10-07).</summary>
    public int ClubId { get; set; }
    /// <summary>Wer eingereicht hat; <c>null</c> = über einen Teilen-Link ohne Konto (dann gehört er dem <see cref="AccessKey"/>).</summary>
    public int? UserId { get; set; }
    /// <summary>Geheimer Schlüssel des Browsers (32 Hex) — nur ohne Konto.</summary>
    public string? AccessKey { get; set; }
    /// <summary>HMAC der IP (ohne Konto) — für den Deckel offener Entwürfe je Adresse; die Adresse selbst steht nirgends.</summary>
    public string? AnonIpHash { get; set; }
    /// <summary>Woher: <c>datei</c>, <c>text</c>, <c>lichess</c>, <c>rookhub</c>.</summary>
    public string? Source { get; set; }
    /// <summary>Dateiname bzw. Adresse der Studie — zum Wiedererkennen in der Liste.</summary>
    public string? Label { get; set; }
    public string Pgn { get; set; } = string.Empty;
    /// <summary>Der Stand der Übersicht (JSON der Seite, opak).</summary>
    public string? StateJson { get; set; }
    /// <summary>Nummern der schon importierten Partien (CSV).</summary>
    public string? Imported { get; set; }
    public int GameCount { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// Stapel-Upload von Partieformular-Bildern (0.651.0, Wunsch 2026-10-04: „beliebig viele Partien uploaden — nicht direkt
/// verarbeiten, nur am Server ablegen und eine Admin-Nachricht darüber verfassen"). Ein Stapel sammelt die Bilder eines
/// Hochladens; mit dem Abschluss (<see cref="FinishedAt"/>) geht die Meldung an die Admins. Gelesen wird nichts — ein Admin
/// lädt den Stapel als ZIP herunter und löscht ihn danach. Regeln: <c>Services/League/LeagueBatchUploadService.cs</c>.
/// </summary>
public class LeagueBatchUpload
{
    public int Id { get; set; }
    /// <summary>Der Verein, für den hochgeladen wurde (Mandanten-Schritt 2026-10-07; über einen Teilen-Link der Verein des Links).</summary>
    public int ClubId { get; set; }
    /// <summary>Geheimer Schlüssel des Stapels (32 Hex) — damit lädt die Seite weitere Bilder dazu.</summary>
    public string Key { get; set; } = string.Empty;
    /// <summary>Wer hochgeladen hat; <c>null</c> = über einen Teilen-Link ohne Konto.</summary>
    public int? UserId { get; set; }
    /// <summary>Ohne Konto: SHA-256 des Teilen-Links (<c>LeagueClubService.ShareHashOf</c>) — der Verwalter mit dem Link erkennt
    /// ihn wieder, der Link selbst steht nirgends.</summary>
    public string? ShareHash { get; set; }
    /// <summary>Ohne Konto: HMAC der IP — für den Tagesdeckel je Adresse.</summary>
    public string? AnonIpHash { get; set; }
    /// <summary>Was der Hochladende dazuschreibt (≤ 1000).</summary>
    public string? Comment { get; set; }
    public int FileCount { get; set; }
    public long TotalBytes { get; set; }
    public DateTime CreatedAt { get; set; }
    /// <summary>Abgeschlossen = die Admins sind benachrichtigt; danach nimmt der Stapel nichts mehr an.</summary>
    public DateTime? FinishedAt { get; set; }
    /// <summary>Zuletzt direkt zum Einlesen eingereiht (Admin-Tab „Uploads" → „Einlesen", 0.901.0): die Bilder sind dann als
    /// normale wartende Einlesungen angelegt (<c>LeagueBatchReadService</c>); <c>null</c> = nie.</summary>
    public DateTime? ReadQueuedAt { get; set; }
    /// <summary>Von einem Admin als erledigt markiert (Admin-Tab „Uploads" → „Erledigt", Wunsch 2026-11-08); <c>null</c> = offen.
    /// Der Formular-Watcher liest erledigte Stapel nicht mehr ein.</summary>
    public DateTime? DoneAt { get; set; }
    /// <summary>Die Einlesungen, die daraus entstanden sind, kommagetrennt (über alle Klicks, älteste zuerst).</summary>
    public string? ReadScanIds { get; set; }
    public List<LeagueBatchUploadFile> Files { get; set; } = new();
}

/// <summary>Ein Bild eines <see cref="LeagueBatchUpload"/>, so wie es kam (größer als 12 MB: verkleinert, sonst unverändert).</summary>
public class LeagueBatchUploadFile
{
    public int Id { get; set; }
    public int BatchId { get; set; }
    public LeagueBatchUpload Batch { get; set; } = null!;
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public byte[] Data { get; set; } = Array.Empty<byte>();
    public int Size { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// Ein Verein als MANDANT von LeagueHub (2026-10-07, Wunsch: „LeagueHub für mehrere Vereine — SK Weilheim bekommt dieselbe
/// Funktionalität, streng getrennt von Schwaz"). Es bleibt EIN LeagueHub, EINE API, EINE Datenbank, EIN Konto; alles, was
/// „wir" heißt — die Vereins-Datenbank, Entwürfe, Formulare, Stapel-Uploads, Teilen-Links, die Anonymisierung, der
/// Taktik-Kurs —, hängt am Verein. Die öffentlichen Liga-Daten (Spielpläne, Meldelisten, Spielerkarten, Online-Konten) sind
/// geteilt. Wer zu einem Verein gehört, sagt <see cref="LeagueClubMember"/> (Gruppe → Verein); Admins gehören zu allen.
/// </summary>
public class LeagueClub
{
    public int Id { get; set; }
    /// <summary>„SK Schwaz", „SK Weilheim".</summary>
    public string Name { get; set; } = string.Empty;
    /// <summary>Wie die Mannschaften des Vereins in Spielplänen und Meldelisten beginnen („Schwaz", „SK Weilheim" — dort
    /// heißen sie „SK Weilheim 1"); verglichen über <see cref="OwnsTeam"/>.</summary>
    public string TeamPrefix { get; set; } = string.Empty;
    /// <summary>Der Name, unter dem ein anonymisierter Spieler des Vereins erscheint („Schwaz", „Weilheim").</summary>
    public string AnonName { get; set; } = string.Empty;
    /// <summary>In welcher Region der Verein spielt (2026-10-07, vorher <c>Source</c>): <c>"tirol"</c> = chess-results,
    /// <c>"bayern"</c> = SBV-Ligamanager + Schachkreis Zugspitze, <c>"oberoesterreich"</c> = OÖ-Ligen von chess-results (1.072.0;
    /// <see cref="Services.League.LeagueRegions"/> bildet die Region auf
    /// ihre Quellen ab). Die Startseite und die Treffer-Statistik zeigen die Ligen aller Quellen dieser Region.</summary>
    public string Region { get; set; } = Services.League.LeagueRegions.Tirol;
    public DateTime CreatedAt { get; set; }

    /// <summary>Gehört diese Mannschaft dem Verein? „Schwaz" = „Schwaz"; „SK Weilheim 1" beginnt mit „SK Weilheim " —
    /// verglichen ohne Groß/klein, an einer Wortgrenze (ein „SK Weilheimer" wäre ein anderer Verein). In Tirol zusätzlich über den
    /// kanonischen Verein (<see cref="Services.League.LeagueNames.Club"/>, 0.719.0): die Bundesliga schreibt „Schachklub Schwaz"; seit 1.071.0
    /// auch ohne Vereinsform am Anfang („Union Hartkirchen 1" gehört zu „Hartkirchen").</summary>
    public bool OwnsTeam(string? team)
    {
        var t = Services.League.LeagueNames.Clean(team).TrimEnd('/', '-', ' ');
        var p = Services.League.LeagueNames.Clean(TeamPrefix);
        if (p.Length == 0) return false;
        if (Starts(t, p)) return true;
        if (!Services.League.LeagueRegions.IsAustria(Region) || t.Length == 0) return false;
        // Österreich (Tirol, seit 1.072.0 auch Oberösterreich): Vereinsform auf beiden Seiten weg („Union Hartkirchen 1" und
        // „Hartkirchen 4" mit Präfix „Hartkirchen"), dann der kanonische Verein DER REGION (Tiroler Vereinsregeln nur in Tirol).
        // Nicht in Bayern: dort hieße „TSV Weilheim" sonst wie „SK Weilheim".
        return Starts(Services.League.LeagueNames.WithoutClubForm(t), Services.League.LeagueNames.WithoutClubForm(p))
            || Services.League.LeagueNames.ClubInRegion(t, Region)
                .Equals(Services.League.LeagueNames.ClubInRegion(p, Region), StringComparison.OrdinalIgnoreCase);

        static bool Starts(string t, string p) => p.Length > 0 && (t.Equals(p, StringComparison.OrdinalIgnoreCase)
            || t.StartsWith(p + " ", StringComparison.OrdinalIgnoreCase) || t.StartsWith(p + "/", StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Eine anonymisierte Seite dieses Vereins: Name = <see cref="AnonName"/> und keine FIDE-ID.</summary>
    public bool IsAnon(string? name, string? fide = null) => string.IsNullOrEmpty(fide) && name?.Trim() == AnonName;
}

/// <summary>Eine Gruppe gehört zu einem Verein (Mandanten-Schritt 2026-10-07): wer in der Gruppe ist und
/// <c>league.view/contribute/manage</c> hat, wirkt in diesem Verein. Eine Gruppe gehört zu höchstens EINEM Verein.</summary>
public class LeagueClubMember
{
    public int ClubId { get; set; }
    public LeagueClub? Club { get; set; }
    public int GroupId { get; set; }
    public Group? Group { get; set; }
}

/// <summary>Stand einer Partie-Zusammenfassung (<see cref="ClubGameSummary"/>).</summary>
public enum ClubGameSummaryStatus { Requested = 0, Running = 1, Done = 2, Failed = 3 }

/// <summary>
/// Zusammenfassung einer Vereinspartie als eigene Seite (0.913.0, Wunsch 2026-11-08: „auf Wunsch vom Admin soll Claude
/// auch eine Zusammenfassung der Partie machen — eine eigene Webseite, bei der Partie verlinkt, mit Diagrammen der
/// Schlüsselstellungen"). Ein Admin fordert sie an, der Formular-Watcher (<c>~/claude/formulare-bot/watch.sh</c>, Schiene
/// <c>summary</c>) holt sie ab, lässt Claude aus PGN, Analyse und Fehler-Vergleichen Markdown schreiben und liefert es
/// zurück. Eine Zeile je Partie; neu anfordern behält den alten Text, bis der neue da ist. Regeln:
/// <c>Services/League/ClubGameSummaries.cs</c>.
/// </summary>
public class ClubGameSummary
{
    public int Id { get; set; }
    public int ClubGameId { get; set; }
    /// <summary>Sprache des Texts (1.150.0, <c>Services/SummaryLanguages.cs</c>): eine Zeile je Partie UND Sprache. Automatische
    /// Zusammenfassungen und der Bestand sind <c>de</c>; weitere Sprachen fordern Leser an (Übersetzung durch den Watcher).</summary>
    public string Lang { get; set; } = "de";
    public ClubGameSummaryStatus Status { get; set; }
    /// <summary>Der Text (Markdown mit <c>```diagram</c>-Blöcken, siehe docs/api/partie-zusammenfassung.md); <c>null</c> bis
    /// zur ersten fertigen Fassung.</summary>
    public string? Markdown { get; set; }
    /// <summary><see cref="LeagueClubGame.MovesHash"/> beim Abliefern — weicht er später ab, wurde die Partie seither korrigiert.</summary>
    public string? MovesHash { get; set; }
    /// <summary>Welches Modell geschrieben hat (Angabe des Watchers, nur zur Anzeige).</summary>
    public string? Model { get; set; }
    public int? RequestedByUserId { get; set; }
    public DateTime RequestedAt { get; set; }
    /// <summary>Wann die Zusammenfassung AUTOMATISCH angefordert wurde (neue Ligapartie der laufenden Saison,
    /// <c>Services/League/ClubGameAutoSummary.cs</c>); <c>null</c> = nur von Hand. Bleibt bei einem späteren Neu-Anfordern
    /// stehen — daran zählt der Tagesdeckel <c>ClubGameSummaries:Auto:DailyLimit</c>.</summary>
    public DateTime? AutoRequestedAt { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? DoneAt { get; set; }
    /// <summary>Grund des Fehlschlags; an einem angeforderten Auftrag die Marke <c>ClubGameSummaries.MovesChangedError</c>.</summary>
    public string? Error { get; set; }
}

/// <summary>
/// Texte zum Saisonbericht einer Mannschaft (1.048.0, Wunsch 2026-11-29: Halbzeit-/Saisonbericht Schwaz in der 1. Bundesliga):
/// je Verein, Liga (<see cref="Tnr"/>), Mannschaft und Fassung (<c>internal</c> = offene Kritik je Spieler, <c>public</c> = erzählend
/// für Verein/Homepage) EIN JSON-Dokument, das ein Admin hochlädt (geschrieben von Fable, außerhalb der API). Alle Zahlen,
/// Schlüsselmomente und Aufgaben rechnet <c>Services/League/LeagueSeasonReport.cs</c> selbst — ohne Texte bleibt der Bericht
/// vollständig. Format: <c>LeagueSeasonReportTexts.Doc</c> und docs/api/leaguehub-saisonbericht.md.
/// </summary>
public class LeagueSeasonReportText
{
    public int Id { get; set; }
    public int ClubId { get; set; }
    public int Tnr { get; set; }
    public string Team { get; set; } = string.Empty;
    /// <summary><c>internal</c> oder <c>public</c>.</summary>
    public string Edition { get; set; } = "internal";
    /// <summary>Das Dokument, wie es geprüft gespeichert wurde (kompaktes JSON).</summary>
    public string Json { get; set; } = "{}";
    public DateTime UpdatedAt { get; set; }
    public int? UpdatedByUserId { get; set; }
}
