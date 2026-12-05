using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.DTOs.Tournaments;

/// <summary>Der Turnierverlauf EINES Kontos.</summary>
public class PlayerHistoryDto
{
    public int UserId { get; set; }
    public string DisplayName { get; set; } = "";

    /// <summary>
    /// „ok", „noName" (kein Nachname im Profil — die Spielersuche laesst sich nicht stellen) oder
    /// „sourceUnavailable" (chess-results nicht erreichbar; ein vorhandener Zwischenspeicher gilt
    /// weiter). Ein Grund ist besser als eine leere Tabelle: „trage deinen Namen ein" ist eine
    /// Handlungsanweisung, „keine Turniere" waere eine Falschaussage.
    /// </summary>
    public string Status { get; set; } = "ok";

    public List<PlayerHistoryEntryDto> Entries { get; set; } = [];

    /// <summary>
    /// Wie viele Ergebnisse noch geholt werden. Jedes kostet einen Seitenabruf und laeuft im
    /// Hintergrund — solange die Zahl groesser als null ist, lohnt sich ein zweiter Blick, und
    /// die Ansicht kann sich selbst nachladen statt eine halbe Tabelle als endgueltig auszugeben.
    /// </summary>
    public int Pending { get; set; }

    /// <summary>
    /// FIDE-Kennung des Spielers (aus Profil bzw. Verfolgt-Eintrag), sonst <c>null</c>. Die
    /// Ansicht verlinkt damit das FIDE-Profil. Sichtbar nur fuer das eigene Konto, angenommene
    /// Freunde und eigene Verfolgt-Eintraege — dieselben, die den Verlauf ueberhaupt sehen.
    /// </summary>
    public string? FideId { get; set; }

    /// <summary>
    /// Geburtsjahr laut der juengsten Spielerkarte, die eines nennt — nur fuer den FIDE-K-Faktor
    /// im Elo-Rechner (40 bis zum 18. Geburtstag unter 2300). <c>null</c>, wenn keine Karte es
    /// fuehrt.
    /// </summary>
    public int? BirthYear { get; set; }

    /// <summary>
    /// OeSB-Personennummer aus dem Verlauf (Ident-Nummer in oesterreichischen Turnieren, nur bei
    /// Foederation AUT) — die Ansicht verlinkt damit die nationale Elo-Vorschau auf chess-results.
    /// <c>null</c>, solange keine solche Zeile im Zwischenspeicher steht.
    /// </summary>
    public string? OesbId { get; set; }

    public static PlayerHistoryDto From(TournamentHistoryService.PlayerHistory history) => new()
    {
        UserId = history.UserId,
        DisplayName = history.DisplayName,
        FideId = history.FideId,
        OesbId = TournamentHistoryService.OesbIdOf(history.Results),
        BirthYear = history.Results
            .Where(r => r.BirthYear is not null)
            .OrderByDescending(r => r.EndDate)
            .Select(r => r.BirthYear)
            .FirstOrDefault(),
        Status = history.Status switch
        {
            TournamentHistoryService.HistoryStatus.NoName => "noName",
            TournamentHistoryService.HistoryStatus.SourceUnavailable => "sourceUnavailable",
            _ => "ok",
        },
        Pending = history.PendingResults,
        Entries = history.Results
            .Select(r => PlayerHistoryEntryDto.From(
                r, history.Speeds.GetValueOrDefault(r.ChessResultsId, TournamentSpeed.Unknown)))
            .ToList(),
    };
}

/// <summary>Ein Turnier im Verlauf.</summary>
public class PlayerHistoryEntryDto
{
    public string ChessResultsId { get; set; } = "";
    public string Name { get; set; } = "";
    public DateOnly? EndDate { get; set; }
    public int? Rank { get; set; }
    public int? PlayerCount { get; set; }
    public int? Rounds { get; set; }

    /// <summary>
    /// Tatsaechlich gespielte Partien — nicht die Rundenzahl: in einer Liga wird ein Spieler an
    /// einem TEIL der Termine aufgestellt. <c>null</c> bei Karten, die vor dieser Zaehlung geholt
    /// wurden; der naechtliche Durchgang traegt sie einmalig nach.
    /// </summary>
    public int? GamesPlayed { get; set; }

    public decimal? Points { get; set; }
    /// <summary>Turnier-Leistung — die Zahl, um die es hier eigentlich geht.</summary>
    public int? PerformanceRating { get; set; }
    public decimal? RatingChange { get; set; }
    /// <summary>Wertung zu Turnierbeginn — der Bezugspunkt der Performance.</summary>
    public int? RatingBefore { get; set; }

    /// <summary>
    /// Ergebnis vorhanden? `false` heisst entweder „noch nicht gespielt" oder „wird gerade
    /// geholt" — die Unterscheidung liefert das Enddatum.
    /// </summary>
    public bool HasResult { get; set; }

    /// <summary>
    /// Bedenkzeit-Klasse: „standard" (Turnierschach), „rapid" (Schnellschach), „blitz" — oder
    /// „unknown", solange die Turnierseite dafuer noch nicht geholt wurde. Sie steht hier, weil
    /// eine Performance im Blitz und eine im Turnierschach zwei verschiedene Zahlen sind, auch
    /// wenn beide „Performance" heissen.
    /// </summary>
    public string Speed { get; set; } = "unknown";

    /// <summary>
    /// Wurde die Spielerkarte schon abgerufen? Trennt die zwei Faelle hinter einem fehlenden
    /// Ergebnis: „wird noch geholt" (false) und „chess-results fuehrt hier keines" (true, etwa
    /// wenn die Karte des Turniers ueber diese Startnummer keinen Player-info-Block hat). Ohne
    /// das stand in beiden Faellen „noch kein Ergebnis" — und im zweiten wartete man vergebens.
    /// </summary>
    public bool CardFetched { get; set; }

    /// <summary>
    /// Startnummer des Spielers in diesem Turnier — damit verlinkt die Ansicht die Spielerkarte
    /// auf chess-results (<c>tnr…aspx?art=9&amp;snr=…</c>, dort steht die Elo-Berechnung).
    /// <c>null</c>, wenn die Trefferliste keine nannte.
    /// </summary>
    public int? StartNumber { get; set; }

    /// <summary>Nationale Wertung zu Turnierbeginn laut Spielerkarte (Oesterreich: OeSB-Elo).</summary>
    public int? RatingNational { get; set; }

    public static PlayerHistoryEntryDto From(PlayerTournamentResult r, TournamentSpeed speed) => new()
    {
        Speed = speed switch
        {
            TournamentSpeed.Standard => "standard",
            TournamentSpeed.Rapid => "rapid",
            TournamentSpeed.Blitz => "blitz",
            _ => "unknown",
        },
        ChessResultsId = r.ChessResultsId,
        Name = r.TournamentName,
        EndDate = r.EndDate,
        Rank = r.Rank,
        PlayerCount = r.PlayerCount,
        Rounds = r.Rounds,
        GamesPlayed = r.GamesPlayed,
        Points = r.Points,
        PerformanceRating = r.PerformanceRating,
        RatingChange = r.RatingChange,
        RatingBefore = r.RatingInternational,
        HasResult = r.Points is not null || r.PerformanceRating is not null,
        CardFetched = r.CardFetchedAt is not null,
        StartNumber = r.Snr > 0 ? r.Snr : null,
        RatingNational = r.RatingNational,
    };
}

/// <summary>Ein Freund, dessen Verlauf sich ansehen laesst.</summary>
public class HistoryFriendDto
{
    public int UserId { get; set; }
    public string DisplayName { get; set; } = "";

    /// <summary>
    /// Traegt das Profil eine FIDE- oder chess-results-Kennung? Wenn nicht, sucht die Historie
    /// ueber den NAMEN und findet damit auch Namensgleiche. Das gehoert gesagt.
    /// </summary>
    public bool Exact { get; set; }

    /// <summary>
    /// Steht ein Nachname im Profil? Ohne ihn gibt es keine Spielersuche und damit keinen Verlauf.
    /// Solche Freunde werden trotzdem aufgefuehrt — nur nicht auswaehlbar: eine leere Auswahl
    /// nennt keinen Grund, ein ausgegrauter Eintrag schon.
    /// </summary>
    public bool HasName { get; set; }

    /// <summary>
    /// Wie viele Turniere im Verlauf stehen (Zwischenspeicher, ohne Abruf). Die Reiter sortieren
    /// danach: Freunde ohne Eintraege stehen hinter den verfolgten Spielern statt davor.
    /// </summary>
    public int Entries { get; set; }
}

/// <summary>
/// Ein verfolgter Spieler in der Auswahl — jemand ohne Konto, dessen Verlauf ein Nutzer
/// mitverfolgt (das eigene Kind, ein Vereinskamerad, der naechste Gegner).
/// </summary>
public class TrackedPlayerDto
{
    public int Id { get; set; }
    public string DisplayName { get; set; } = "";

    /// <summary>
    /// Traegt der Eintrag eine FIDE- oder chess-results-Kennung? Ohne sie sucht der Verlauf ueber
    /// den NAMEN und zeigt damit auch Namensgleiche — dieselbe Einschraenkung wie bei Freunden
    /// ohne Kennung im Profil.
    /// </summary>
    public bool Exact { get; set; }

    /// <summary>
    /// Die Suche, die dahintersteckt — dieselben Felder, die beim Verfolgen ankamen.
    ///
    /// <para>Sie gehen mit, damit „nicht mehr verfolgen" ein RUECKGAENGIG haben kann: der Client
    /// legt den Eintrag damit unveraendert wieder an, ohne den Spieler ein zweites Mal suchen zu
    /// lassen. Es sind die Angaben, die dieses Konto selbst geschickt hat, und die Liste sieht
    /// ohnehin nur, wem sie gehoert.</para>
    /// </summary>
    public string LastName { get; set; } = "";
    public string? FirstName { get; set; }
    public string? FideId { get; set; }
    public string? ChessResultsId { get; set; }

    public static TrackedPlayerDto From(Models.TrackedPlayer player) => new()
    {
        Id = player.Id,
        DisplayName = player.DisplayName,
        Exact = player.FideId is not null || player.ChessResultsId is not null,
        LastName = player.LastName,
        FirstName = player.FirstName,
        FideId = player.FideId,
        ChessResultsId = player.ChessResultsId,
    };
}

/// <summary>
/// Was beim Verfolgen ankommt: das, was die Spielersuche zurueckgegeben hat. Der Nachname ist
/// Pflicht — die chess-results-Spielersuche sucht ueber den Namen, es gibt dort keine Suche ueber
/// eine Nummer.
/// </summary>
public class AddTrackedPlayerDto
{
    public string LastName { get; set; } = "";
    public string? FirstName { get; set; }
    public string? FideId { get; set; }
    public string? ChessResultsId { get; set; }

    /// <summary>Wie der Reiter heissen soll; leer = „Nachname, Vorname".</summary>
    public string? DisplayName { get; set; }
}

/// <summary>
/// Lichess-Übertragungen eines Spielers im Turnierverlauf (1.068.0): <c>GET /api/tournament-history/broadcasts?userId=</c> bzw.
/// <c>…/tracked/{id}/broadcasts</c>. <c>FideId</c> <c>null</c> = keine FIDE-ID bekannt (dann gibt es nichts zu suchen).
/// <c>Pending</c> = der gemeinsame Index wird gerade erstmals aufgebaut — ein zweiter Blick in ein paar Sekunden lohnt.
/// </summary>
public class PlayerBroadcastsDto
{
    public string? FideId { get; set; }
    public bool Pending { get; set; }
    public List<PlayerBroadcastDto> Items { get; set; } = [];
}

/// <summary>Eine Lichess-Übertragung, in der der Spieler spielt oder spielte.</summary>
public class PlayerBroadcastDto
{
    public string TourId { get; set; } = "";
    public string TourName { get; set; } = "";
    /// <summary>Runde für den Live-Link (laufende bzw. zuletzt gespielte) — <c>/live/lichess/{roundId}</c> der Turnierseite.</summary>
    public string? RoundId { get; set; }
    public string? RoundName { get; set; }
    public DateOnly? StartDate { get; set; }
    public DateOnly? EndDate { get; set; }
    /// <summary>Läuft gerade (Lichess führt es als aktiv, eine Runde läuft oder heute liegt im Zeitraum).</summary>
    public bool Live { get; set; }
    /// <summary>In diesem Moment wird eine Runde gespielt.</summary>
    public bool RoundOngoing { get; set; }
    public decimal? Points { get; set; }
    public int? GamesPlayed { get; set; }
    public int? Rank { get; set; }
    public int? PlayerCount { get; set; }
    public int? Rating { get; set; }
    /// <summary>chess-results-Turniernummern aus dem Steckbrief — derselbe Eintrag im Verlauf bekommt dann nur den Live-Link.</summary>
    public List<string> ChessResultsIds { get; set; } = [];
    public string Url { get; set; } = "";

    public static PlayerBroadcastDto From(PlayerBroadcastResult r, bool live, bool roundOngoing) => new()
    {
        TourId = r.TourId,
        TourName = r.TourName,
        RoundId = r.RoundId,
        RoundName = r.RoundName,
        StartDate = r.StartDate is { } s ? DateOnly.FromDateTime(s) : null,
        EndDate = r.EndDate is { } e ? DateOnly.FromDateTime(e) : null,
        Live = live,
        RoundOngoing = live && roundOngoing,
        Points = r.Points,
        GamesPlayed = r.GamesPlayed,
        Rank = r.Rank,
        PlayerCount = r.PlayerCount,
        Rating = r.Rating,
        ChessResultsIds = (r.ChessResultsIds ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList(),
        Url = $"https://lichess.org/broadcast/-/{r.TourId}",
    };
}
