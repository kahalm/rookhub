using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Die Teilnahme EINES Spielers an EINEM Turnier samt Ergebnis — der Zwischenspeicher hinter der
/// Turnierverlauf-Ansicht.
///
/// <para><b>Woher die Daten kommen und warum sie hier liegen.</b> Zwei chess-results-Seiten
/// tragen das: die Spielersuche liefert in EINEM Abruf alle Teilnahmen eines Spielers (vergangene
/// und kuenftige) samt Platz und Startnummer; die Spielerkarte liefert je Turnier Punkte,
/// Performance-Rating und Elo-Aenderung — dafuer aber EINEN Abruf je Turnier. Gemessen an einem
/// echten Konto: 23 Turniere, 12 davon gespielt, also 13 Abrufe fuer die vollstaendige Historie
/// und rund zwanzig Sekunden hinter dem Rate-Limiter des Crawlers. Das kann keine Seite
/// synchron laden, und ein abgeschlossenes Turnier aendert sich nie wieder — also
/// zwischenspeichern.</para>
///
/// <para><b>Der Schluessel ist der SPIELER, nicht das Konto.</b> Zwei Konten koennen dieselbe
/// Person meinen (Testkonto, uebertragenes Konto), und ein Konto kann seine Kennungen wechseln.
/// Vor allem aber: die Historie eines Spielers ist fuer jeden dieselbe — ein Freund, der auf mein
/// Profil schaut, soll denselben Zwischenspeicher benutzen und nicht dieselben Seiten erneut
/// holen.</para>
/// </summary>
public class PlayerTournamentResult
{
    public int Id { get; set; }

    /// <summary>
    /// Wer der Spieler ist, in der Form <c>fide:1693034</c> oder <c>cr:144749</c>. Die FIDE-Kennung
    /// hat Vorrang: bei einem AUSLANDS-Turnier steht in der chess-results-Ident-Spalte „0", und
    /// dann traegt allein die FIDE-ID die Identitaet.
    /// </summary>
    [Required, MaxLength(40)]
    public string PlayerKey { get; set; } = string.Empty;

    [Required, MaxLength(20)]
    public string ChessResultsId { get; set; } = string.Empty;

    /// <summary>Startnummer des Spielers in diesem Turnier — der Schluessel zur Spielerkarte.</summary>
    public int Snr { get; set; }

    [Required, MaxLength(500)]
    public string TournamentName { get; set; } = string.Empty;

    public DateOnly? EndDate { get; set; }

    /// <summary>Platz aus der Trefferliste; <c>null</c> heisst „noch nicht gespielt".</summary>
    public int? Rank { get; set; }
    public int? Rounds { get; set; }
    public int? PlayerCount { get; set; }

    // ----- aus der Spielerkarte (ein Abruf je Turnier) ----------------------

    /// <summary>Erreichte Punkte. Halbe Punkte sind der Normalfall, daher dezimal.</summary>
    public decimal? Points { get; set; }

    /// <summary>Turnier-Leistung („Performance rating") — die Zahl, um die es hier eigentlich geht.</summary>
    public int? PerformanceRating { get; set; }

    /// <summary>Elo-Aenderung aus diesem Turnier.</summary>
    public decimal? RatingChange { get; set; }

    /// <summary>Wertung des Spielers zu Turnierbeginn — der Bezugspunkt der Performance.</summary>
    public int? RatingInternational { get; set; }

    /// <summary>
    /// Nationale Wertung zu Turnierbeginn (in Oesterreich die OeSB-Elo), wie sie auf der
    /// Spielerkarte steht. Der Elo-Rechner im Turnierverlauf fuellt damit die nationale Seite vor.
    /// </summary>
    public int? RatingNational { get; set; }

    /// <summary>
    /// Geburtsjahr laut Spielerkarte — nur fuer den FIDE-K-Faktor (40 bis zum 18. Geburtstag,
    /// solange unter 2300). Oeffentlich auf chess-results; die Ansicht zeigt es nicht an.
    /// </summary>
    public int? BirthYear { get; set; }

    /// <summary>
    /// Ident-Nummer des Spielers in DIESEM Turnier, wie sie die Spielersuche fuehrt. Bei einem
    /// oesterreichischen Turnier ist das die OeSB-Personennummer (dieselbe Zahl, mit der
    /// chess-results die nationale Elo-Vorschau <c>oesbelovorschau.aspx?key1=…</c> aufruft);
    /// bei einem Auslandsturnier steht dort „0" (hier: <c>null</c>).
    /// </summary>
    [MaxLength(20)]
    public string? IdentNumber { get; set; }

    /// <summary>Foederation des Spielers laut Spielersuche („AUT", „GER" …).</summary>
    [MaxLength(10)]
    public string? Federation { get; set; }

    /// <summary>
    /// Tatsaechlich GESPIELTE Partien — nicht die Rundenzahl des Turniers. In einer Liga steht ein
    /// Spieler an Brett 17 und wird an einem Teil der Termine aufgestellt; <see cref="Rounds"/>
    /// meldet trotzdem alle elf. <c>null</c> bei Karten, die vor dieser Zaehlung geholt wurden
    /// (siehe <see cref="CardVersion"/>).
    /// </summary>
    public int? GamesPlayed { get; set; }

    /// <summary>Dieselben Partien einzeln (<see cref="PlayerTournamentGame"/> als JSON) samt Rundentag — fuer die Partien am Brett in
    /// Trainingszeit und Jahresrueckblick. <c>null</c> = Karte einer aelteren Fassung oder keine Partie.</summary>
    public string? GamesJson { get; set; }

    /// <summary>
    /// Wann die Spielerkarte geholt wurde. <c>null</c> = noch nicht versucht; gesetzt bleibt es
    /// auch dann, wenn die Karte keine Werte hatte (kuenftiges Turnier) — sonst wuerde dieselbe
    /// Seite immer wieder geholt.
    /// </summary>
    public DateTime? CardFetchedAt { get; set; }

    /// <summary>
    /// Mit welcher Fassung des Kartenabrufs diese Zeile entstand. Ein abgeschlossenes Turnier
    /// aendert sich nie wieder — die Karte wird deshalb genau einmal geholt, und ohne diesen
    /// Zaehler bekaeme der Bestand ein spaeter ergaenztes Feld (hier: die Partienzahl) NIE.
    /// Steht die Zahl unter <see cref="TournamentHistoryService.CurrentCardVersion"/>, holt der
    /// naechtliche Durchgang die Karte ein weiteres Mal — einmalig, nicht bei jedem Lauf.
    /// </summary>
    public int CardVersion { get; set; }

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Eine gespielte Partie der Spielerkarte. <see cref="Color"/> („w" | „b") und <see cref="Result"/> (1 / 0,5 / 0) aus Sicht des
/// Spielers der Karte; <see cref="Date"/> aus dem Rundenplan, <c>null</c> = kein Termin bekannt.</summary>
public sealed record PlayerTournamentGame(int Round, string Opponent, string? Color, decimal? Result, DateOnly? Date)
{
    public static List<PlayerTournamentGame> Parse(string? json)
    {
        if (string.IsNullOrEmpty(json)) return [];
        try { return System.Text.Json.JsonSerializer.Deserialize<List<PlayerTournamentGame>>(json) ?? []; }
        catch (System.Text.Json.JsonException) { return []; }
    }

    public static string ToJson(IEnumerable<PlayerTournamentGame> games) => System.Text.Json.JsonSerializer.Serialize(games);
}

/// <summary>
/// Die BEDENKZEIT eines Turniers — je Turnier EINMAL, nicht je Spieler.
///
/// <para><b>Warum eine eigene Tabelle.</b> Die Angabe gehoert dem Turnier, nicht der Teilnahme:
/// zwei Freunde im selben Open teilen sie, und sie kostet einen eigenen Seitenabruf
/// (chess-results fuehrt sie nur in der Turnierdetail-Ansicht, die Spielersuche liefert sie
/// nicht). An der Teilnahme gefuehrt wuerde derselbe Abruf je Konto wiederholt — genau der
/// Fehler, den der spielerbezogene Schluessel von <see cref="PlayerTournamentResult"/> vermeidet.
/// </para>
///
/// <para><b>Warum Text UND Klasse.</b> Der Rohtext ist das, was auf der Seite steht („90 min +
/// 30 sec / Zug"); die Klasse ist eine Ableitung daraus (<see cref="TournamentSpeedClassifier"/>).
/// Beides zu speichern heisst: eine geaenderte Einordnungsregel laesst sich auf den Bestand
/// anwenden, ohne jede Seite erneut zu holen.</para>
/// </summary>
public class TournamentTimeControl
{
    /// <summary>chess-results-Turniernummer.</summary>
    [MaxLength(20)]
    public string ChessResultsId { get; set; } = string.Empty;

    /// <summary>Rohtext der Bedenkzeit; <c>null</c>, wenn die Seite keine nennt.</summary>
    [MaxLength(300)]
    public string? TimeControlText { get; set; }

    /// <summary>Abgeleitete Klasse: Blitz / Schnellschach / Turnierschach.</summary>
    public TournamentSpeed Speed { get; set; } = TournamentSpeed.Unknown;

    /// <summary>
    /// Wann abgerufen. Gesetzt AUCH ohne gefundene Bedenkzeit — sonst wuerde dieselbe Seite bei
    /// jedem Durchgang erneut geholt. Ein NETZfehler legt dagegen keine Zeile an.
    /// </summary>
    public DateTime FetchedAt { get; set; } = DateTime.UtcNow;

    /// <summary>
    /// Mit welcher Fassung des Abrufs diese Zeile entstand. „Einmal geholt, nie wieder" spart
    /// Abrufe — friert aber auch einen PARSER-Fehler fuer immer ein: eine Zeile mit
    /// <c>Speed = Unknown</c> saehe danach aus wie „das Turnier nennt keine Bedenkzeit". Genau das
    /// ist hier passiert (der GET lieferte die Details gar nicht). Steht die Zahl unter
    /// <see cref="TournamentHistoryService.CurrentTimeControlVersion"/>, holt der naechtliche
    /// Durchgang die Seite ein weiteres Mal — einmalig, nicht bei jedem Lauf.
    /// </summary>
    public int Version { get; set; }
}

/// <summary>
/// Wann die Turnierliste EINES Spielers zuletzt geholt wurde. Ein Abruf je Spieler und
/// Zeitfenster — ohne diesen Vermerk holte jeder Seitenaufruf die Trefferliste erneut.
/// </summary>
public class PlayerHistorySync
{
    /// <summary>Spielerkennung wie in <see cref="PlayerTournamentResult.PlayerKey"/>.</summary>
    [MaxLength(40)]
    public string PlayerKey { get; set; } = string.Empty;

    public DateTime LastFetchedAt { get; set; }

    /// <summary>Letzter Fehler, falls der Abruf scheiterte — fuer die Anzeige „gerade nicht erreichbar".</summary>
    [MaxLength(500)]
    public string? LastError { get; set; }
}
