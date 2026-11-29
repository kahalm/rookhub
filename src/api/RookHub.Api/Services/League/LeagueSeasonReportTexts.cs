using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Services.League;

/// <summary>
/// Texte zum Saisonbericht (1.048.0): geschrieben von Fable (Effort xhigh, außerhalb der API — der User lässt sie von einem Agenten
/// schreiben), vom Admin je Verein + Liga + Mannschaft + Fassung hochgeladen (<c>PUT /api/league/club/report/texts</c>). Ein Dokument
/// <see cref="Doc"/>; Markdown wie die Zusammenfassungen (Absätze, Listen, <c>**fett**</c>, <c>*kursiv*</c>, ohne Diagramme — die
/// Diagramme der Momente und Aufgaben zeichnet die Seite selbst). Merksätze NUR per Kennung aus der kuratierten Liste
/// (<see cref="ChessMaxims"/>; eine unbekannte Kennung → 400 <c>unknownMaxim</c>), nie als freier Text.
/// Schlüssel: Momente und Aufgaben „Partie:Halbzug" (Vereinspartie des Vereins, Halbzug innerhalb der Partie), Spieler wie
/// <c>players[].key</c> des Berichts (FIDE-ID, sonst Namensschlüssel). Unbekannte Felder → 400 (Tippfehler fallen sofort auf).
/// </summary>
public sealed class LeagueSeasonReportTexts(AppDbContext db)
{
    public const string Internal = "internal";
    public const string Public = "public";
    public const int MaxTextLength = 20_000;
    public const int MaxDocLength = 400_000;

    public sealed record MomentText(string Key, string? Title = null, string? Text = null, string? Maxim = null);
    public sealed record TaskText(string? Hint = null, string? Explanation = null, string? Maxim = null);
    public sealed record PlayerText(string? Text = null, string? Maxim = null);

    /// <param name="Moments">Gesetzt (nicht leer) ersetzen diese Momente die automatische Auswahl — Reihenfolge = Anzeige.</param>
    public sealed record Doc(string? Model = null, string? Effort = null, string? Intro = null, string? Standings = null,
        string? Openings = null, string? Outlook = null, string? Closing = null, Dictionary<string, PlayerText>? Players = null,
        List<MomentText>? Moments = null, Dictionary<string, TaskText>? Tasks = null)
    {
        public DateTime? UpdatedAt { get; init; }
    }

    /// <param name="Maxims">Wortlaut der in beiden Fassungen genannten Merksätze (Kennung → Satz).</param>
    public sealed record Both(Doc? Internal, Doc? Public, Dictionary<string, string> Maxims);

    private static readonly JsonSerializerOptions Read = new()
    {
        PropertyNameCaseInsensitive = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    private static readonly JsonSerializerOptions Write = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static bool ValidEdition(string? e) => e is Internal or Public;

    /// <summary>„263:41" → (263, 41).</summary>
    public static bool TryParseKey(string? key, out int clubGameId, out int ply)
    {
        clubGameId = ply = 0;
        var parts = (key ?? "").Split(':');
        return parts.Length == 2 && int.TryParse(parts[0], out clubGameId) && clubGameId > 0 && int.TryParse(parts[1], out ply) && ply >= 0;
    }

    public async Task<Both> BothAsync(int clubId, int tnr, string team, CancellationToken ct = default)
    {
        var rows = await db.LeagueSeasonReportTexts.AsNoTracking().Where(t => t.ClubId == clubId && t.Tnr == tnr && t.Team == team)
            .ToListAsync(ct);
        Doc? Of(string edition)
        {
            var r = rows.FirstOrDefault(x => x.Edition == edition);
            if (r is null) return null;
            try { return JsonSerializer.Deserialize<Doc>(r.Json, Read)! with { UpdatedAt = r.UpdatedAt }; }
            catch (JsonException) { return null; }
        }
        var (i, p) = (Of(Internal), Of(Public));
        var maxims = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var id in new[] { i, p }.Where(d => d is not null).SelectMany(d => MaximIds(d!)))
            if (ChessMaxims.ById(id) is { } m) maxims[m.Id] = m.Text;
        return new Both(i, p, maxims);
    }

    private static IEnumerable<string> MaximIds(Doc d) =>
        (d.Moments ?? new()).Select(m => m.Maxim).Concat((d.Tasks ?? new()).Values.Select(t => t.Maxim))
            .Concat((d.Players ?? new()).Values.Select(p => p.Maxim)).Where(x => !string.IsNullOrWhiteSpace(x))!;

    /// <summary>Prüfen und speichern (ersetzt die Fassung). Wirft <see cref="DomainValidationException"/> mit <c>Code</c>.</summary>
    public async Task<Doc> SaveAsync(LeagueClub club, int tnr, string team, string edition, string json, int userId, DateTime now,
        CancellationToken ct = default)
    {
        if (!ValidEdition(edition)) throw new DomainValidationException("Fassung muss internal oder public sein.") { Code = "invalidEdition" };
        if (json.Length > MaxDocLength) throw new DomainValidationException("Dokument zu groß.") { Code = "tooLarge" };
        Doc doc;
        try { doc = JsonSerializer.Deserialize<Doc>(json, Read) ?? throw new JsonException("leer"); }
        catch (JsonException e) { throw new DomainValidationException($"Kein gültiges Dokument: {e.Message}") { Code = "invalidJson" }; }
        var texts = new[] { doc.Intro, doc.Standings, doc.Openings, doc.Outlook, doc.Closing }
            .Concat((doc.Players ?? new()).Values.Select(p => p.Text))
            .Concat((doc.Moments ?? new()).SelectMany(m => new[] { m.Title, m.Text }))
            .Concat((doc.Tasks ?? new()).Values.SelectMany(t => new[] { t.Hint, t.Explanation }));
        if (texts.Any(t => t?.Length > MaxTextLength))
            throw new DomainValidationException($"Ein Text ist länger als {MaxTextLength} Zeichen.") { Code = "textTooLong" };
        if (MaximIds(doc).FirstOrDefault(id => ChessMaxims.ById(id) is null) is { } bad)
            throw new DomainValidationException($"Merksatz „{bad}“ steht nicht in der kuratierten Liste.") { Code = "unknownMaxim" };
        var keys = (doc.Moments ?? new()).Select(m => m.Key).Concat((doc.Tasks ?? new()).Keys).ToList();
        var parsed = new List<(string Key, int Id, int Ply)>();
        foreach (var k in keys)
        {
            if (!TryParseKey(k, out var id, out var ply))
                throw new DomainValidationException($"Schlüssel „{k}“ ist nicht „Partie:Halbzug“.") { Code = "invalidKey" };
            parsed.Add((k, id, ply));
        }
        var ids = parsed.Select(p => p.Id).Distinct().ToList();
        var plies = await ClubGameReader.GamesOf(db, club).AsNoTracking().Where(g => ids.Contains(g.Id))
            .ToDictionaryAsync(g => g.Id, g => g.Plies, ct);
        if (parsed.FirstOrDefault(p => !plies.TryGetValue(p.Id, out var n) || p.Ply >= n) is { Key: not null } miss)
            throw new DomainValidationException($"Schlüssel „{miss.Key}“: Partie gibt es im Verein nicht oder der Halbzug liegt dahinter.")
                { Code = "unknownGame" };
        if ((doc.Moments ?? new()).GroupBy(m => m.Key).FirstOrDefault(g => g.Count() > 1) is { } dup)
            throw new DomainValidationException($"Moment „{dup.Key}“ doppelt.") { Code = "duplicateMoment" };

        var stored = JsonSerializer.Serialize(doc, Write);
        var row = await db.LeagueSeasonReportTexts.FirstOrDefaultAsync(t => t.ClubId == club.Id && t.Tnr == tnr && t.Team == team
            && t.Edition == edition, ct);
        if (row is null)
            db.LeagueSeasonReportTexts.Add(row = new LeagueSeasonReportText { ClubId = club.Id, Tnr = tnr, Team = team, Edition = edition });
        row.Json = stored;
        row.UpdatedAt = now;
        row.UpdatedByUserId = userId;
        await db.SaveChangesAsync(ct);
        return doc with { UpdatedAt = now };
    }

    public async Task<bool> DeleteAsync(int clubId, int tnr, string team, string edition, CancellationToken ct = default)
    {
        var row = await db.LeagueSeasonReportTexts.FirstOrDefaultAsync(t => t.ClubId == clubId && t.Tnr == tnr && t.Team == team
            && t.Edition == edition, ct);
        if (row is null) return false;
        db.LeagueSeasonReportTexts.Remove(row);
        await db.SaveChangesAsync(ct);
        return true;
    }
}
