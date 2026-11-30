using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Tournaments;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Services.Tournaments;

/// <summary>
/// Lichess-Übertragungen eines Spielers für den Turnierverlauf (1.068.0): Treffer aus dem gemeinsamen Index und der Namenssuche
/// (<see cref="PlayerBroadcastIndex"/>, beide gecacht) werden in <see cref="PlayerBroadcastResult"/> fortgeschrieben; geliefert
/// wird der gespeicherte Bestand, „läuft gerade“ nach dem aktuellen Stand. Ohne FIDE-ID gibt es nichts (Lichess führt Spieler
/// nur über die FIDE-ID eindeutig). Lichess gedrosselt oder nicht erreichbar → der gespeicherte Bestand, ohne Fehler.
/// </summary>
public class PlayerBroadcastService
{
    /// <summary>So lange darf die Namenssuche einen Seitenaufruf aufhalten (Treffer sind danach gecacht).</summary>
    public static readonly TimeSpan SearchBudget = TimeSpan.FromSeconds(8);
    public const int MaxRows = 60;

    private readonly AppDbContext _db;
    private readonly PlayerBroadcastIndex _index;
    private readonly ILogger<PlayerBroadcastService> _log;

    public PlayerBroadcastService(AppDbContext db, PlayerBroadcastIndex index, ILogger<PlayerBroadcastService> log)
    {
        _db = db;
        _index = index;
        _log = log;
    }

    /// <summary>Uhr (Tests).</summary>
    public Func<DateTime> Clock { get; init; } = () => DateTime.UtcNow;

    /// <summary>Ist das eine FIDE-ID (nur Ziffern, 1–12 Stellen)?</summary>
    public static bool IsFideId(string? s) => s is { Length: >= 1 and <= 12 } && s.All(char.IsAsciiDigit) && s.TrimStart('0').Length > 0;

    public async Task<PlayerBroadcastsDto> GetAsync(string? fideId, string? lastName, CancellationToken ct)
    {
        if (!IsFideId(fideId)) return new PlayerBroadcastsDto { FideId = null };
        var fide = fideId!;
        var now = Clock();

        var (indexed, building) = await _index.GetAsync(fide, ct);
        var hits = indexed.ToList();
        try
        {
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
            budget.CancelAfter(SearchBudget);
            foreach (var h in await _index.SearchAsync(fide, lastName, budget.Token))
                if (hits.All(x => x.TourId != h.TourId)) hits.Add(h);
        }
        catch (Exception e) when (e is LichessRateLimitedException or HttpRequestException or JsonException
                                  || e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            _log.LogInformation("Lichess-Übertragungen im Verlauf: Suche für {Fide} ohne Ergebnis ({Error})", fide, e.Message);
        }

        await SaveAsync(fide, hits, now, ct);

        var rows = await _db.PlayerBroadcastResults.AsNoTracking()
            .Where(r => r.FideId == fide)
            .OrderByDescending(r => r.StartDate)
            .Take(MaxRows)
            .ToListAsync(ct);
        var current = hits.ToDictionary(h => h.TourId, StringComparer.Ordinal);
        return new PlayerBroadcastsDto
        {
            FideId = fide,
            Pending = building,
            Items = rows.Select(r => PlayerBroadcastDto.From(r,
                    current.TryGetValue(r.TourId, out var h) ? h.IsLive(now) : RowLive(r, now),
                    current.TryGetValue(r.TourId, out var h2) && h2.RoundOngoing))
                .OrderByDescending(b => b.Live)
                .ThenByDescending(b => b.StartDate)
                .ToList(),
        };
    }

    /// <summary>Ohne aktuellen Treffer: läuft, wenn heute zwischen erstem und letztem Tag liegt.</summary>
    private static bool RowLive(PlayerBroadcastResult r, DateTime now) =>
        r.StartDate is { } s && r.EndDate is { } e && s <= now && now <= e.AddDays(1);

    private async Task SaveAsync(string fide, List<PlayerBroadcastHit> hits, DateTime now, CancellationToken ct)
    {
        if (hits.Count == 0) return;
        var ids = hits.Select(h => h.TourId).ToList();
        var existing = await _db.PlayerBroadcastResults
            .Where(r => r.FideId == fide && ids.Contains(r.TourId))
            .ToDictionaryAsync(r => r.TourId, StringComparer.Ordinal, ct);
        var changed = false;
        foreach (var h in hits)
        {
            if (!existing.TryGetValue(h.TourId, out var row))
            {
                row = new PlayerBroadcastResult { FideId = fide, TourId = Cut(h.TourId, 16) };
                _db.PlayerBroadcastResults.Add(row);
                existing[h.TourId] = row;
            }
            changed |= Apply(row, h, now);
        }
        if (!changed) return;
        try { await _db.SaveChangesAsync(ct); }
        catch (DbUpdateException e)
        {
            // Zwei Aufrufe zugleich legen dieselbe Zeile an — der andere hat gewonnen, sein Stand gilt.
            _log.LogInformation("Lichess-Übertragungen im Verlauf: Speichern für {Fide} übersprungen ({Error})", fide, e.InnerException?.Message ?? e.Message);
            _db.ChangeTracker.Clear();
        }
    }

    /// <summary>Treffer in die Zeile übernehmen; <c>true</c>, wenn sich etwas geändert hat.</summary>
    internal static bool Apply(PlayerBroadcastResult row, PlayerBroadcastHit h, DateTime now)
    {
        var crIds = h.ChessResultsIds.Count == 0 ? null : Cut(string.Join(',', h.ChessResultsIds), 200);
        var before = (row.TourName, row.RoundId, row.RoundName, row.StartDate, row.EndDate, row.Points, row.GamesPlayed, row.Rank,
            row.PlayerCount, row.Rating, row.ChessResultsIds);
        row.TourName = Cut(h.TourName, 300);
        row.RoundId = h.RoundId is null ? row.RoundId : Cut(h.RoundId, 16);
        row.RoundName = h.RoundName is null ? row.RoundName : Cut(h.RoundName, 120);
        row.StartDate = h.Start ?? row.StartDate;
        row.EndDate = h.End ?? row.EndDate;
        row.Points = h.Score ?? row.Points;
        row.GamesPlayed = h.Played ?? row.GamesPlayed;
        row.Rank = h.Rank ?? row.Rank;
        row.PlayerCount = h.PlayerCount > 0 ? h.PlayerCount : row.PlayerCount;
        row.Rating = h.Rating ?? row.Rating;
        row.ChessResultsIds = crIds ?? row.ChessResultsIds;
        var after = (row.TourName, row.RoundId, row.RoundName, row.StartDate, row.EndDate, row.Points, row.GamesPlayed, row.Rank,
            row.PlayerCount, row.Rating, row.ChessResultsIds);
        if (before == after && row.Id != 0) return false;
        row.UpdatedAt = now;
        return true;
    }

    private static string Cut(string s, int max) => s.Length <= max ? s : s[..max];
}
