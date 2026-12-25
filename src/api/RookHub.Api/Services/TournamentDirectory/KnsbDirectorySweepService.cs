using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using static RookHub.Api.Services.TournamentDirectory.DirectoryText;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>
/// Der Terminkalender des niederlaendischen Verbands (KNSB) als Quelle; der Crawler liest ihn seit Dezember 2026
/// von schaakkalender.nl (vorher schaakbond.nl).
///
/// <para><b>Ein grosser Zusatz.</b> Am 2026-09-09 gemessen: <b>177 kuenftige Eintraege</b> gegen
/// 12 auf chess-results fuer NED im selben Zeitraum — der Zusatz sind ueberwiegend Klubturniere,
/// die chess-results nie sieht.</para>
///
/// <para><b>Ohne Enddatum.</b> Der Crawler reicht es bewusst nicht durch, siehe <c>KnsbCalendarService</c> dort.
/// Jeder eigene Eintrag bekommt deshalb <c>EndDate = StartDate</c>.</para>
///
/// <para><b>Ort und Anschrift</b> kommen seit Dezember 2026 mit, als Freitext des Veranstalters
/// (<see cref="LocationOf"/>). Sie fuellen nur eine LUECKE: ein vorhandener Ortstext und ein vorhandener Pin
/// bleiben stehen.</para>
///
/// <para><b>Die Bedenkzeit-Klasse steht STRUKTURIERT in der Liste</b>, als Klartext
/// ("Normaalschaak"/"Rapidschaak"/"Snelschaak"); <see cref="SpeedOf"/> bildet nur noch auf den Enum-Wert ab.</para>
///
/// <para><b>Die Kennung ist ein gehashter SLUG</b> aus Name und Termin ("zomeravondcompetitie-2027-07-19").
/// Daran haengt der Bestand aus der Zeit VOR dem Umzug der Quelle: der Crawler bildet den Slug der alten Quelle
/// nach, die Nummern der neuen zu nehmen legte jedes Turnier ein zweites Mal an. Er wird bis zu 81 Zeichen lang,
/// mehr als <see cref="TournamentDirectorySource.ExternalId"/> haelt — gekuerzt wird NICHT (zwei Turniere zu einem zu
/// machen ist der teuerste Fehler hier), sondern gehasht wie bei chess.cz
/// (<see cref="ChessCzDirectorySweepService.PublicIdOf"/>).</para>
///
/// <para>Die
/// Kategorien "Jeugd"/"Senior" werden bewusst NICHT als Alters-/Publikumsmerkmal ausgewertet: sie
/// stehen haeufig GLEICHZEITIG an einem offenen Turnier (43 von 118 "Jeugd"-Eintraegen tragen auch
/// "Senior") und bedeuten "fuer diese Mitgliedschaft zugelassen", nicht "Jugendturnier". Alter,
/// Geschlecht und Liga-Merkmal kommen deshalb wie bei jeder anderen Quelle allein aus dem Namen
/// (<see cref="ExternalDirectorySource.ApplyClassification"/>).</para>
/// </summary>
public partial class KnsbDirectorySweepService : IDirectorySourceAdapter<KnsbDirectorySweepService.CrawlerKnsbEvent>
{

    /// <summary>Es ist der niederlaendische Verbandskalender — jedes Turnier gehoert zu NED.</summary>
    private const string Federation = "NED";

    private readonly AppDbContext _db;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly GeocodingService _geocoding;
    private readonly ILogger<KnsbDirectorySweepService> _log;

    public KnsbDirectorySweepService(AppDbContext db, IHttpClientFactory httpClientFactory,
        GeocodingService geocoding, ILogger<KnsbDirectorySweepService> log)
    {
        _db = db;
        _httpClientFactory = httpClientFactory;
        _geocoding = geocoding;
        _log = log;
    }

    public async Task<ExternalSweepResult> RunAsync(CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var fetch = await FetchAsync(today, ct);
        // Die unlesbaren Zeilen zaehlen mit: geliefert ist geliefert.
        return await ExternalSweepRunner.RunAsync(_db, _log, this, fetch.Rows, ct,
            unreadable: [.. fetch.Unreadable.Select(ShortHash)]);
    }

    // ----- Abbildung fuer den gemeinsamen Runner ------------------------------

    DirectorySourceKind IDirectorySourceAdapter<CrawlerKnsbEvent>.Kind => DirectorySourceKind.DutchChessFederation;
    string IDirectorySourceAdapter<CrawlerKnsbEvent>.LogName => "KNSB";
    string? IDirectorySourceAdapter<CrawlerKnsbEvent>.SourceKey(CrawlerKnsbEvent row) => row.Slug.Length == 0 ? null : ShortHash(row.Slug);
    // Der Termin ist im Zeilentyp Pflicht: unlesbare Zeilen meldet schon der Abruf (KnsbFetch.Unreadable).
    DateOnly? IDirectorySourceAdapter<CrawlerKnsbEvent>.Start(CrawlerKnsbEvent row) => row.StartDate;
    string IDirectorySourceAdapter<CrawlerKnsbEvent>.Name(CrawlerKnsbEvent row) => row.Name;
    string IDirectorySourceAdapter<CrawlerKnsbEvent>.PublicId(CrawlerKnsbEvent row) => PublicIdOf(row.Slug);
    string? IDirectorySourceAdapter<CrawlerKnsbEvent>.Federation(CrawlerKnsbEvent row) => Federation;
    string? IDirectorySourceAdapter<CrawlerKnsbEvent>.MatchPlace(CrawlerKnsbEvent row) => LocationOf(row);
    string? IDirectorySourceAdapter<CrawlerKnsbEvent>.Url(CrawlerKnsbEvent row) => row.Url;

    async Task<bool> IDirectorySourceAdapter<CrawlerKnsbEvent>.ApplyAsync(
        TournamentDirectoryEntry own, CrawlerKnsbEvent row, DateOnly start, DateTime now, CancellationToken ct)
    {
        own.Name = ExternalDirectorySource.Truncate(row.Name, 500)!;
        own.Federation = Federation;
        own.StartDate = row.StartDate;
        // Kein Enddatum verfuegbar (siehe Klassen-Kommentar) - Start=Ende ist der Fallback
        // fuer eine unbekannte Dauer, wie ueberall im Projekt.
        own.EndDate = row.StartDate;
        own.StartsOnWeekend = row.StartDate.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
        // Nur die Luecke fuellen: ein bereits gesetzter Ort (von Hand, oder von chess-results
        // uebernommen, bevor dieser Eintrag zurueckgezogen wurde) wird weder ersetzt noch geloescht.
        if (string.IsNullOrWhiteSpace(own.LocationText))
            own.LocationText = ExternalDirectorySource.Truncate(LocationOf(row), 300);
        ExternalSweepRunner.MarkSeen(own, now);
        ExternalDirectorySource.ApplyClassification(own);

        // „Aktualisiert" heisst hier: die Bedenkzeit ist neu bekannt.
        var speedResolved = false;
        var speed = SpeedOf(row.Speed);
        if (speed != TournamentSpeed.Unknown)
        {
            if (own.Speed == TournamentSpeed.Unknown) speedResolved = true;
            own.Speed = speed;
        }

        await ExternalDirectorySource.NoteSourceAsync(_db,
            own, DirectorySourceKind.DutchChessFederation, ShortHash(row.Slug), row.Url, now, ct);
        // locationChanged = false: verortet wird nur, was noch keinen Pin hat.
        await ExternalSweepRunner.LocateAsync(_geocoding, own, own.LocationText, null, Federation,
            locationChanged: false, ct);
        return speedResolved;
    }

    void IDirectorySourceAdapter<CrawlerKnsbEvent>.LogSummary(
        ILogger log, int read, int added, int updated, int matched, int retired) =>
        log.LogInformation(
            "KNSB-Kalender: {Read} gelesen, {Added} neu, {SpeedResolved} mit neu bekannter Bedenkzeit, {Matched} zugeordnet, {Retired} zurueckgezogen",
            read, added, updated, matched, retired);


    /// <summary>Die "speed"-Taxonomie kommt vom Crawler schon als Klartext - hier nur noch die Abbildung auf den Enum-Wert.</summary>
    internal static TournamentSpeed SpeedOf(string? speed) => speed switch
    {
        "Normaalschaak" => TournamentSpeed.Standard,
        "Rapidschaak" => TournamentSpeed.Rapid,
        "Snelschaak" => TournamentSpeed.Blitz,
        _ => TournamentSpeed.Unknown,
    };

    /// <summary>Niederlaendische Postleitzahl ("3513 SE", auch angeklebt: "1625HV").</summary>
    [GeneratedRegex(@"\b([1-9]\d{3})\s?([A-Z]{2})\b")]
    private static partial Regex PostalCode();

    /// <summary>
    /// Der Spielort als EIN Ortstext, oder <c>null</c> bei Online-Terminen und ohne Ort. Die Anschrift geht mit,
    /// wenn eine Postleitzahl darin steht; sonst nur der Ort: die Ortssuche hielte sonst Strassen- und
    /// Gebaeudenamen ("Het Lage Land") fuer den Spielort, sobald der Ort selbst mehrdeutig ist.
    /// </summary>
    internal static string? LocationOf(CrawlerKnsbEvent row)
    {
        if (row.Online || string.IsNullOrWhiteSpace(row.City)) return null;

        // Die Postleitzahl braucht ihr Leerzeichen, sonst erkennt die Ortssuche sie nicht.
        var city = PostalCode().Replace(row.City.Trim(), "$1 $2");
        if (row.Address is null || !PostalCode().IsMatch(row.Address)) return city;

        var address = PostalCode().Replace(row.Address.Trim(), "$1 $2");
        return address.Contains(city, StringComparison.OrdinalIgnoreCase) ? address : $"{address}, {city}";
    }

    /// <summary>
    /// Aus dem bis zu 81 Zeichen langen Slug einen Schluessel machen, der in die 24 Zeichen von
    /// <see cref="TournamentDirectoryEntry.PublicId"/> passt. Gekuerzt wird NICHT: zwei Turniere zu
    /// einem zu machen ist der teuerste Fehler, den diese Stelle machen kann - siehe
    /// <see cref="ChessCzDirectorySweepService.PublicIdOf"/> fuer dasselbe Muster bei chess.cz.
    /// </summary>
    internal static string PublicIdOf(string slug) => "nl" + ShortHash(slug);

    private static string ShortHash(string value)
    {
        var digest = SHA256.HashData(Encoding.UTF8.GetBytes(value.Trim().ToLowerInvariant()));
        return Convert.ToHexStringLower(digest)[..12];
    }

    // ----- Crawler ----------------------------------------------------------

    /// <summary>Die verwertbaren Zeilen — und die Kennungen der unlesbaren.</summary>
    internal sealed record KnsbFetch(List<CrawlerKnsbEvent> Rows, List<string> Unreadable);

    private async Task<KnsbFetch> FetchAsync(DateOnly from, CancellationToken ct)
    {
        var unreadable = new List<string>();
        var rows = await _httpClientFactory.GetCrawlerJsonAsync<List<KnsbRow>>(
            $"/api/knsb-calendar?from={from:yyyy-MM-dd}", ct) ?? [];
        var result = new List<CrawlerKnsbEvent>();
        foreach (var r in rows)
        {
            if (r.Slug is not { Length: > 0 } || r.Name is not { Length: > 0 }) continue;
            if (ParseDate(r.StartDate) is not { } start)
            {
                // Unlesbarer Termin: die Zeile faellt aus der Verarbeitung, ihre Kennung aber NICHT
                // aus der Liefer-Liste — die Quelle fuehrt sie ja. Sonst sammelt sie Fehlschlaege
                // und ist nach zwei Naechten abgesagt, und ein geaendertes Datumsformat trifft
                // nicht eine Zeile, sondern alle. `CrawlerKnsbEvent` traegt einen festen Termin,
                // deshalb hier ein eigener Rueckweg statt eines nullbaren Feldes.
                unreadable.Add(r.Slug);
                continue;
            }
            result.Add(new CrawlerKnsbEvent(r.Slug, r.Name, start, r.Url, r.Speed, r.Online, r.City, r.Address));
        }
        return new KnsbFetch(result, unreadable);
    }

    private sealed record KnsbRow(
        string? Slug, string? Name, string? StartDate, string? Url, string? Speed, bool Online,
        string? City, string? Address);

    public sealed record CrawlerKnsbEvent(
        string Slug, string Name, DateOnly StartDate, string? Url, string? Speed, bool Online,
        string? City = null, string? Address = null);
}
