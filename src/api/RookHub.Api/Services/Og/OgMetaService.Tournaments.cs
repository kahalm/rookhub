using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Models;
using RookHub.Api.Services.TournamentDirectory;
using RookHub.Api.Validation;

namespace RookHub.Api.Services.Og;

/// <summary>
/// Vorschau der Turnierseite (<c>/t/{id}</c>, <c>/tournaments/calendar/{id}</c>, Bild auch der Live-Bretter): Karte mit Name,
/// Termin, Ort und Bedenkzeit statt der textfreien Grundstellung. Quelle ist zuerst das eigene Turnierverzeichnis; den Crawler
/// fragt die Vorschau nur nach dem, was er schon GESPEICHERT hat (<c>GET /api/tournaments/{id}</c>, stößt keinen Abruf bei
/// chess-results an), kurz gemerkt, damit wiederholte Vorschau-Abrufe nicht jedes Mal durchgereicht werden.
/// </summary>
public partial class OgMetaService
{
    internal const string TournamentFallbackTitle = "Schachturnier";

    internal const string WithdrawnBadge = "Nicht mehr ausgeschrieben";

    /// <summary>So lange gilt eine Crawler-Antwort für die Vorschau (Bild und Seite teilen sie sich).</summary>
    internal static readonly TimeSpan CrawledFactsTtl = TimeSpan.FromMinutes(10);

    /// <summary>„Kenne ich nicht" und Fehler gelten nur kurz: das Turnier kann gerade geholt und gleich geteilt werden.</summary>
    internal static readonly TimeSpan CrawlerMissTtl = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan CrawlerTimeout = TimeSpan.FromSeconds(5);

    /// <summary>chess-results kappt Namen auf genau diese Länge; der Crawler kennt sie meist ganz.</summary>
    private const int CappedNameLength = 50;

    internal sealed record CrawledTournament(string? Name, string? Dates, string? Location, string? ChessResultsId);

    private Task<TournamentDirectoryEntry?> CalendarEntryAsync(string publicId, CancellationToken ct) =>
        _db.TournamentDirectoryEntries.AsNoTracking().FirstOrDefaultAsync(e => e.PublicId == publicId, ct);

    /// <summary>Die Karte zu <c>/t/{id}</c>; ein unbekanntes Turnier bekommt eine allgemeine Karte ohne Angaben.</summary>
    internal async Task<OgCard> TournamentCardAsync(string id, CancellationToken ct)
    {
        // Kurze Kennungen sind Zeilennummern des Crawlers, keine chess-results-Nummern: die könnten zufällig einem anderen
        // Turnier im Verzeichnis gehören.
        var entry = id.Length >= 6 ? await DirectoryEntryAsync(id, ct) : null;
        if (entry is not null && entry.Name.Length != CappedNameLength) return await CurrentCardAsync(entry, null, ct);

        var crawled = await CrawledTournamentAsync(id, ct);
        if (entry is null && crawled?.ChessResultsId is { Length: > 0 } crId) entry = await DirectoryEntryAsync(crId, ct);
        if (entry is not null)
            return await CurrentCardAsync(entry, crawled?.Name is { } full && full.Length > entry.Name.Length ? full : null, ct);
        return TournamentCard(crawled?.Name, withdrawn: false, CrawledDates(crawled?.Dates), crawled?.Location, null);
    }

    private Task<TournamentDirectoryEntry?> DirectoryEntryAsync(string chessResultsId, CancellationToken ct) =>
        _db.TournamentDirectoryEntries.AsNoTracking().FirstOrDefaultAsync(e => e.ChessResultsId == chessResultsId, ct);

    private async Task<OgCard> CurrentCardAsync(TournamentDirectoryEntry entry, string? fullName, CancellationToken ct)
    {
        var (current, withdrawn) = await CurrentEntryAsync(entry, ct);
        return TournamentCard(current, withdrawn, fullName);
    }

    /// <summary>
    /// Der Eintrag, dessen Angaben heute gelten, und ob das Turnier wirklich nicht mehr ausgeschrieben ist.
    /// <see cref="TournamentDirectoryEntry.RemovedAt"/> allein sagt das nicht: es steht auch an einem Eintrag, der in einem anderen
    /// aufging, weil dasselbe Turnier inzwischen unter einer zweiten Kennung geführt wird. Erkennbar an einem aktiven Eintrag mit
    /// gleichem Namen, Starttag und Verband (Ort und Tempo ohne Widerspruch) — dessen Angaben gelten — oder daran, dass kein
    /// Herkunftsvermerk mehr da ist (er wandert beim Zusammenführen zum Ziel, <c>ExternalDirectorySource.NoteSourceAsync</c>).
    /// </summary>
    internal async Task<(TournamentDirectoryEntry Entry, bool Withdrawn)> CurrentEntryAsync(TournamentDirectoryEntry entry, CancellationToken ct)
    {
        if (entry.RemovedAt is null) return (entry, false);
        if (entry.StartDate is { } start)
        {
            // EndDate steht nur wegen des Index dabei: ein Turnier endet nie vor seinem Beginn.
            var sameName = await _db.TournamentDirectoryEntries.AsNoTracking()
                .Where(e => e.RemovedAt == null && e.EndDate >= start && e.StartDate == start && e.Name == entry.Name
                    && e.Federation == entry.Federation)
                .OrderBy(e => e.Id).Take(20).ToListAsync(ct);
            var place = GeoTextNormalizer.Normalize(entry.LocationText);
            var same = sameName.Where(e => ExternalDirectorySource.PlacesAgree(place, e.LocationText)
                && (e.Speed == entry.Speed || e.Speed == TournamentSpeed.Unknown || entry.Speed == TournamentSpeed.Unknown)).ToList();
            if (same.Count == 1) return (same[0], false);
            if (same.Count > 1) return (entry, false);   // mehrere Gruppen: es findet statt, aber welcher Eintrag es ist, bleibt offen
        }
        return (entry, await _db.TournamentDirectorySources.AnyAsync(s => s.TournamentDirectoryEntryId == entry.Id, ct));
    }

    internal static OgCard TournamentCard(TournamentDirectoryEntry e, bool withdrawn = false, string? fullName = null)
    {
        var name = fullName ?? (e.Name.Length == CappedNameLength ? e.Name.TrimEnd() + "…" : e.Name);
        return TournamentCard(name, withdrawn, DateRange(e.StartDate, e.EndDate), PlaceOf(e), TimeControlOf(e));
    }

    /// <summary>Nur was bekannt ist, kommt aufs Bild; fehlende Angaben entfallen ohne Lücke.</summary>
    internal static OgCard TournamentCard(string? name, bool withdrawn, string? dates, string? place, string? timeControl)
    {
        var facts = new List<OgFact>();
        void Add(string label, string? value)
        {
            if (HasText(value)) facts.Add(new OgFact(label, value!.Trim()));
        }
        Add("Termin", dates);
        Add("Ort", place);
        Add("Bedenkzeit", timeControl);
        return new OgCard
        {
            Brand = OgBrand.Tournaments,
            Kicker = "Turnier",
            Badge = withdrawn ? WithdrawnBadge : null,
            Title = HasText(name) ? name!.Trim() : TournamentFallbackTitle,
            Facts = facts,
        };
    }

    /// <summary>Platzhalter wie „-“ oder „?“ sind keine Angabe.</summary>
    private static bool HasText(string? s) => s is not null && s.Any(char.IsLetterOrDigit);

    internal static string? PlaceOf(TournamentDirectoryEntry e) =>
        HasText(e.GeoPlaceName) ? e.GeoPlaceName!.Trim() : HasText(e.LocationText) ? e.LocationText!.Trim() : null;

    /// <summary>Tempo und Wortlaut der Bedenkzeit, je nachdem was bekannt ist.</summary>
    private static string? TimeControlOf(TournamentDirectoryEntry e)
    {
        var text = HasText(e.TimeControlText) ? e.TimeControlText!.Trim() : null;
        if (SpeedName(e.Speed) is not { } speed) return text;
        // Ausführlicher Wortlaut („90min/40moves+30min+30sec/move“) steht allein, sonst würde gerade er abgeschnitten.
        return text is null ? speed : text.Length > 24 ? text : $"{speed} · {text}";
    }

    private static string? SpeedName(TournamentSpeed speed) => speed switch
    {
        TournamentSpeed.Standard => "Turnierschach",
        TournamentSpeed.Rapid => "Schnellschach",
        TournamentSpeed.Blitz => "Blitz",
        _ => null,
    };

    /// <summary>Bildadresse mit Kennung des Inhalts: ändert sich eine Angabe (oder die Gestaltung), ändert sich die Adresse —
    /// Messenger merken sich Bilder je Adresse.</summary>
    internal static string TournamentImageUrl(string baseUrl, string kind, string id, OgCard card) =>
        $"{baseUrl}/api/og/img/{kind}/{Uri.EscapeDataString(id)}.png?c={CardVersion}&v={card.Fingerprint()}";

    private static readonly Regex CrawledDate = new(@"\b(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\b", RegexOptions.Compiled);

    /// <summary>Der Crawler liefert den Termin als Text („22.08.2025-30.08.2025“).</summary>
    internal static string? CrawledDates(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var days = new List<DateOnly>();
        foreach (Match m in CrawledDate.Matches(text))
            if (DateOnly.TryParseExact(m.Value.Replace('/', '-'), ["d.M.yyyy", "yyyy-M-d"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                days.Add(d);
        return days.Count == 0 ? null : DateRange(days.Min(), days.Max());
    }

    private async Task<CrawledTournament?> CrawledTournamentAsync(string id, CancellationToken ct)
    {
        var key = "og:tournament:" + id;
        if (_memory is not null && _memory.TryGetValue(key, out CrawledTournament? known)) return known;
        CrawledTournament? found = null;
        try
        {
            using var limited = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limited.CancelAfter(CrawlerTimeout);
            var json = await _crawler.GetAsync($"/api/tournaments/{id}", limited.Token);
            string? Text(string name) => json.ValueKind == JsonValueKind.Object && json.TryGetProperty(name, out var v)
                && v.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(v.GetString()) ? v.GetString() : null;
            found = new CrawledTournament(Text("name") ?? Text("tournamentName") ?? Text("title") ?? Text("eventName"),
                Text("date"), Text("location"), Text("chessResultsId"));
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            _logger.LogDebug(ex, "OG: Turnier {Id} nicht auflösbar.", id);
        }
        _memory?.Set(key, found, found?.Name is null ? CrawlerMissTtl : CrawledFactsTtl);
        return found;
    }

    private async Task<OgBoard?> TournamentBoardAsync(string kind, string id, CancellationToken ct)
    {
        OgCard card;
        if (kind == "calendar")
        {
            if (!CalendarId.IsMatch(id) || await CalendarEntryAsync(id, ct) is not { } entry) return null;
            card = await CurrentCardAsync(entry, null, ct);
        }
        else
        {
            if (!TournamentIdValidator.IsValid(id)) return null;
            card = await TournamentCardAsync(id, ct);
        }
        // Termin, Ort und Rückzug können sich ändern: kurz merken lassen, nicht eine Woche.
        return new OgBoard(StartFen, Flip: false, Card: card, MaxAge: EditableMaxAge);
    }
}
