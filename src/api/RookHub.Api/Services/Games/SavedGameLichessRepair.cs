using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Games;

/// <summary>Eine gespeicherte Lichess-Partie im Reparaturlauf. <c>Action</c>: <c>heal</c> (wird ergänzt), <c>unchanged</c> (Lichess
/// bringt nichts Neues), <c>unreachable</c> (Export nicht erreichbar), <c>no-id</c> (keine Partie-Id, z. B. Studie/Übertragung),
/// <c>edited</c> (Kommentare oder fremder Kopf — wird nicht neu gebaut).</summary>
public sealed record LichessRepairItem(int SavedGameId, int UserId, string? GameId, string Action,
    string? OldResult, string? NewResult, string? OldWhite, string? NewWhite, int? NewWhiteElo, int? NewBlackElo);

public sealed record LichessRepairReport(bool Applied, int Candidates, int Heal, List<LichessRepairItem> Items);

/// <summary>
/// Gespeicherte Lichess-Partien mit Lücken (Ergebnis „*", fehlende Wertungen, Seitentitel als Name) aus dem Lichess-Export
/// ergänzen (1.132.0, Prod-Partie 3120). Der Probelauf fragt Lichess auch, ändert aber nichts. Nur Partien aus „Partie
/// speichern" (Kopf „RepCheck saved game", keine Kommentare) — das PGN wird dabei neu gebaut wie beim Heilen.
/// </summary>
public sealed class SavedGameLichessRepair(AppDbContext db, ILichessGameHeaders lichess)
{
    /// <summary>Pause zwischen zwei Lichess-Abrufen (höflich; Tests setzen 0).</summary>
    public TimeSpan Pause { get; init; } = TimeSpan.FromSeconds(1);

    public async Task<LichessRepairReport> RunAsync(bool apply, int max = 200, CancellationToken ct = default)
    {
        var candidates = await db.SavedGames
            .Where(g => g.Source == "lichess" && (g.Result == null || g.Result == "*" || g.WhiteElo == null || g.BlackElo == null
                || (g.White != null && g.White.Contains("•")) || (g.Black != null && g.Black.Contains("•"))))
            .OrderBy(g => g.Id).Take(Math.Clamp(max, 1, 1000)).ToListAsync(ct);
        var items = new List<LichessRepairItem>();
        var first = true;
        foreach (var g in candidates)
        {
            var gameId = LichessGameIds.IsGameId(g.ExternalId) ? g.ExternalId : LichessGameIds.FromUrl(g.SourceUrl);
            if (gameId == null) { items.Add(Item(g, null, "no-id")); continue; }
            if (!g.Pgn.Contains("[Event \"RepCheck saved game\"]") || g.Pgn.Contains('{')) { items.Add(Item(g, gameId, "edited")); continue; }

            if (!first && Pause > TimeSpan.Zero) await Task.Delay(Pause, ct);
            first = false;
            var h = await lichess.FetchAsync(gameId, ct);
            if (h == null) { items.Add(Item(g, gameId, "unreachable")); continue; }

            var moves = SavedGamePgn.StoredSans(g.Pgn);
            var dto = new SaveGameInputDto
            {
                Source = "lichess", Moves = moves, ExternalId = gameId,
                White = LichessGameIds.CleanName(g.White), Black = LichessGameIds.CleanName(g.Black),
                WhiteElo = g.WhiteElo, BlackElo = g.BlackElo, TimeControl = g.TimeControl, PlayedAt = g.PlayedAt,
                SourceUrl = g.SourceUrl, Result = g.Result,
            };
            var result = SavedGameImport.ApplyLichessHeaders(dto, g.Result is null || !SavedGamePgn.AllowedResults.Contains(g.Result) ? "*" : g.Result, h);
            var newResult = g.Result is null or "*" ? result : g.Result;
            var changes = newResult != g.Result
                || (g.WhiteElo == null && dto.WhiteElo != null) || (g.BlackElo == null && dto.BlackElo != null)
                || (dto.White != null && dto.White != g.White) || (dto.Black != null && dto.Black != g.Black)
                || (g.ExternalId == null && await IdFreeAsync(g, gameId, ct));
            var item = new LichessRepairItem(g.Id, g.UserId, gameId, changes ? "heal" : "unchanged", g.Result, newResult, g.White,
                dto.White, dto.WhiteElo, dto.BlackElo);
            items.Add(item);
            if (!apply || !changes) continue;

            // Wie ein Heil-Save, aber ohne Zugprüfung: die Züge sind die gespeicherten; vorhandene Werte bleiben, wo Lichess nichts bringt.
            if (g.ExternalId == null && await IdFreeAsync(g, gameId, ct)) g.ExternalId = gameId;
            g.Pgn = SavedGamePgn.BuildPgn(moves, dto, newResult);
            g.Result = newResult;
            g.White = SavedGamePgn.Clip(dto.White, 120) ?? g.White;
            g.Black = SavedGamePgn.Clip(dto.Black, 120) ?? g.Black;
            g.WhiteElo = SavedGamePgn.PlausibleElo(dto.WhiteElo) ?? g.WhiteElo;
            g.BlackElo = SavedGamePgn.PlausibleElo(dto.BlackElo) ?? g.BlackElo;
            g.TimeControl = SavedGamePgn.CleanTimeControl(dto.TimeControl) ?? g.TimeControl;
            g.PlayedAt ??= dto.PlayedAt;
            g.HeadersScanned = true;
        }
        if (apply) await db.SaveChangesAsync(ct);
        return new LichessRepairReport(apply, candidates.Count, items.Count(i => i.Action == "heal"), items);
    }

    private static LichessRepairItem Item(SavedGame g, string? gameId, string action)
        => new(g.Id, g.UserId, gameId, action, g.Result, null, g.White, null, null, null);

    /// <summary>Die Id darf nachgetragen werden, wenn dasselbe Konto sie nicht schon an einer anderen Partie hat (Unique-Index).</summary>
    private Task<bool> IdFreeAsync(SavedGame g, string gameId, CancellationToken ct)
        => db.SavedGames.AllAsync(o => o.Id == g.Id || o.UserId != g.UserId || o.Source != g.Source || o.ExternalId != gameId, ct);
}
