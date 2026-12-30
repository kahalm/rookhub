using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Scoresheet;
using static RookHub.Api.Services.Games.SavedGamePgn;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Korrigieren einer gespeicherten Partie (Zerlegung Z13 aus <see cref="SavedGameService"/>): Züge und Kopfdaten neu
/// schreiben, Deckel prüfen, und was an der alten Zugfolge hing (Analyse-Verweis, Fehler-Training, Nacherzählung) lösen.
/// </summary>
internal sealed class SavedGameCorrection
{
    private readonly AppDbContext _db;
    private readonly SavedGameService _owner;
    private readonly Action<int>? _interrupt;

    internal SavedGameCorrection(AppDbContext db, SavedGameService owner, Action<int>? interrupt = null)
    {
        _db = db;
        _owner = owner;
        _interrupt = interrupt;
    }

    /// <summary>
    /// Korrigiert eine eigene Partie: Züge (mit Kommentaren) und Kopfdaten. Die Züge werden ab der
    /// Ausgangsstellung nachgespielt — ist einer nicht legal, gibt es eine <see cref="ArgumentException"/>
    /// und nichts wird geschrieben. Header, die hier nicht bearbeitet werden (Elo, Bedenkzeit, FEN), bleiben.
    ///
    /// <para>Ändern sich die ZÜGE, gehört die verknüpfte Analyse nicht mehr zur Partie (Kurve, Fehler und
    /// Genauigkeit rechneten eine andere) — der Verweis fällt, ebenso der Stand des Fehler-Trainings und die
    /// Nacherzählung (<see cref="OnMovesChangedAsync"/>).</para>
    /// </summary>
    /// <returns><c>null</c>, wenn die Partie nicht existiert oder fremd ist.</returns>
    public async Task<SavedGameDetailDto?> UpdateAsync(int userId, int id, GameUpdateDto dto)
    {
        var g = await _db.SavedGames.FirstOrDefaultAsync(x => x.Id == id && x.UserId == userId);
        if (g == null) return null;

        var old = PgnParser.SplitGames(g.Pgn).FirstOrDefault();
        var headers = old.Headers ?? new Dictionary<string, string>();
        headers.TryGetValue("FEN", out var fenHeader);
        var startFen = string.IsNullOrWhiteSpace(fenHeader) ? null : fenHeader.Trim();

        var moves = (dto.Moves ?? new()).Where(m => !string.IsNullOrWhiteSpace(m.San)).ToList();
        if (moves.Count > 600) throw new ArgumentException("Too many moves (max 600 plies).");
        var sans = LegalSans(moves.Select(m => m.San!.Trim()).ToList(), startFen);
        var comments = new Dictionary<int, string>();
        for (var i = 0; i < moves.Count; i++)
            if (!string.IsNullOrWhiteSpace(moves[i].Comment)) comments[i] = moves[i].Comment!.Trim();
        // Was das Formular nicht zeigt, bleibt: die Einleitung vor dem ersten Zug und ein unvollständiges Datum („2019.??.??“).
        if (SavedGameHealing.StoredComments(g.Pgn).TryGetValue(-1, out var intro)) comments[-1] = intro;
        var date = string.IsNullOrWhiteSpace(dto.Date) && headers.TryGetValue("Date", out var oldDate) && IsPartialDate(oldDate) ? oldDate : dto.Date;

        var result = dto.Result is { } r && AllowedResults.Contains(r.Trim()) ? r.Trim() : "*";
        var header = new GameHeaderInput(dto.Event, dto.Site, date, dto.Round, dto.White, dto.Black, result);
        var oldSans = GamePlies.Parse(g.Pgn, 600)?.Plies.Select(p => p.San).ToList() ?? new List<string>();
        var movesChanged = !oldSans.SequenceEqual(sans);

        var pgn = BuildHeaderedPgn(headers, header, result, sans, startFen, comments);
        // Deckel je Konto (A6-007): sonst füllte man ihn über viele kleine Partien und blähte sie hier einzeln auf
        // (Kommentare und Kopfdaten sind ungekürzt). Nur ein WACHSENDES PGN zählt nach — Kürzen geht immer.
        if (pgn.Length > g.Pgn.Length
            && (await _owner.UsageAsync(userId)).Chars - g.Pgn.Length + pgn.Length > _owner.PgnCharsPerUserCap)
            throw new SavedGameQuotaException($"Saved game storage limit reached (max {_owner.PgnCharsPerUserCap} characters per account).");
        // Ergebnis nachgetragen/geändert (Wunsch 2026-10-21): die Nacherzählung nennt es („…ended with an open result") —
        // sie wird gelöscht und beim nächsten Öffnen neu geschrieben (GET …/recap stößt sie bei fertiger Analyse an).
        var resultChanged = !string.Equals(g.Result ?? "*", result, StringComparison.Ordinal);
        g.Pgn = pgn;
        g.White = Clip(dto.White, 120);
        g.Black = Clip(dto.Black, 120);
        g.Result = result;
        g.PlayedAt = ParseDate(dto.Date) ?? (string.IsNullOrWhiteSpace(dto.Date) ? null : g.PlayedAt);
        g.MoveCount = sans.Count;
        // null = unverändert; "" oder etwas anderes = Festlegung zurücknehmen.
        if (dto.OwnerSide != null) g.OwnerSide = dto.OwnerSide is "white" or "black" ? dto.OwnerSide : null;
        // null = unverändert, leer = zurücknehmen (Online-Partien fallen auf den abgeleiteten Wert zurück).
        if (dto.Classifier1 != null) g.Classifier1 = GameClassifier.Clean(dto.Classifier1);
        if (dto.Classifier2 != null) g.Classifier2 = GameClassifier.Clean(dto.Classifier2);
        if (dto.Tags != null) g.Tags = GameTags.Join(dto.Tags);
        if (movesChanged) await OnMovesChangedAsync(g);
        else if (resultChanged)
            _db.GameRecaps.RemoveRange(await _db.GameRecaps.Where(r => r.SavedGameId == g.Id).ToListAsync());
        await _db.SaveChangesAsync();
        var dtoOut = SavedGameService.MapDetail(g);
        var profile = await _db.UserProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == userId);
        dtoOut.OwnerSide = SavedGameSharing.DetermineOwnerSide(g, profile);
        return dtoOut;
    }

    /// <summary>
    /// Die Züge einer Partie haben sich geändert (Korrigieren in <see cref="UpdateAsync"/> oder ein längerer Re-Save in
    /// <see cref="SaveAsync"/>): die verknüpfte Analyse (Kurve, Fehler, Genauigkeit), der Stand des Fehler-Trainings und
    /// die Nacherzählung (auch in der Link-Vorschau von <c>/g/{token}</c>) gehören zur alten Zugfolge. Der Verweis fällt,
    /// Training und Nacherzählung werden gelöscht — „Analysieren" rechnet danach die neue Fassung, und nach der Analyse
    /// entsteht die Nacherzählung neu. Speichert nicht selbst.
    /// </summary>
    internal Task OnMovesChangedAsync(SavedGame g) => MovesChangedAsync(_db, g, default, _interrupt);

    /// <param name="interrupt">Hält einen gerade rechnenden Auftrag der abgehängten Analyse an
    /// (<see cref="GameAnalysisService.InterruptJob"/>); ohne (statische Aufrufer, Tests) rechnet die Engine die eine
    /// Suche noch zu Ende und der Worker verwirft das Ergebnis, weil der Auftrag fehlt.</param>
    internal static async Task MovesChangedAsync(AppDbContext db, SavedGame g, CancellationToken ct, Action<int>? interrupt = null)
    {
        if (g.GameAnalysisId is int oldId) await RetireSupersededAnalysisAsync(db, g, oldId, interrupt, ct);
        g.GameAnalysisId = null;
        db.GameMistakeProgresses.RemoveRange(await db.GameMistakeProgresses.Where(p => p.SavedGameId == g.Id).ToListAsync(ct));
        db.GameRecaps.RemoveRange(await db.GameRecaps.Where(r => r.SavedGameId == g.Id).ToListAsync(ct));
        await OwnGameSummaries.MovesChangedAsync(db, g.Id, ct);
    }

    /// <summary>Grund an einer durch Zugkorrektur abgehängten Analyse (<see cref="GameAnalysis.LastError"/>).</summary>
    internal const string SupersededByCorrectionError = "Durch Zugkorrektur der Partie ersetzt";

    /// <summary>
    /// Die Analyse, die an der alten Zugfolge hing, sauber beenden (05.12.2026): bis 1.106.0 fiel nur der Verweis, die
    /// Analyse selbst lief weiter — mit ihrem Rest des ersten Durchgangs oder ihrer Vertiefung (Tiefe 30, fünf Linien). Als
    /// ältere Analyse stand sie in der Reihenfolge des Kontos VOR der neuen (<see cref="GameAnalysisTurns"/>): Partie 3118
    /// auf Prod, die verwaisten 46051 (76 offen) und 46053 (128 offen) hielten die neue 46054 an.
    ///
    /// <para>Beendet wird nur, was eindeutig zu DIESER Partie gehört und noch arbeitet: eigene Analyse aus „Partie
    /// analysieren" (<see cref="GameAnalysisOrigin.SavedGame"/>, derselbe Besitzer), auf die keine andere gespeicherte Partie
    /// zeigt, und die noch rechnet oder vertieft. Vereins-, Liga- und Stapel-Analysen gehören ihrer Quelle und laufen
    /// weiter; eine fertige bleibt unberührt.</para>
    ///
    /// <para>Sie wird <see cref="GameAnalysisStatus.Failed"/> (der „Abgebrochen"-Status, Grund in
    /// <see cref="GameAnalysis.LastError"/>) — damit fasst die Pumpe sie nicht mehr an und keine Auswahl (Vertiefung,
    /// Wiederverwenden per PGN) nimmt sie mehr. Ihre offenen Aufträge (wartend wie laufend) gehen, wie beim Löschen
    /// (<see cref="GameAnalysisDeletion"/>), die Stellungen verlieren den Verweis darauf. Gerechnete Stellungen und der
    /// Stellungs-Cache bleiben. Speichert nicht selbst.</para>
    /// </summary>
    internal static async Task RetireSupersededAnalysisAsync(AppDbContext db, SavedGame g, int analysisId,
        Action<int>? interrupt, CancellationToken ct)
    {
        var a = await db.GameAnalyses.Include(x => x.Positions).FirstOrDefaultAsync(x => x.Id == analysisId, ct);
        if (a is null || a.Origin != GameAnalysisOrigin.SavedGame || a.UserId != g.UserId) return;
        var working = a.Status is GameAnalysisStatus.Pending or GameAnalysisStatus.Running
            || (a.Status == GameAnalysisStatus.Done && a.RefineDepth != null && a.RefinedAt == null);
        if (!working) return;
        if (await db.SavedGames.AnyAsync(s => s.GameAnalysisId == analysisId && s.Id != g.Id, ct)) return;

        var jobIds = a.Positions.Where(p => p.AnalysisJobId != null).Select(p => p.AnalysisJobId!.Value).Distinct().ToList();
        if (jobIds.Count > 0)
        {
            var jobs = await db.AnalysisJobs.Where(j => jobIds.Contains(j.Id)).ToListAsync(ct);
            foreach (var j in jobs.Where(j => j.Status == AnalysisJobStatus.Running)) interrupt?.Invoke(j.Id);
            db.AnalysisJobs.RemoveRange(jobs);
        }
        foreach (var p in a.Positions) p.AnalysisJobId = null;
        a.Status = GameAnalysisStatus.Failed;
        a.LastError = SupersededByCorrectionError;
        a.FinishedAt ??= DateTime.UtcNow;
        a.UpdatedAt = DateTime.UtcNow;
    }
}
