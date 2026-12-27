using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Accounts.Erasure;

/// <summary>Kontolöschung, Bereich Analyse: Aufträge, Verlauf, Zugvergleiche, Kalk-Bäume, Punktepartien, Partie-Analysen.</summary>
internal static class AnalysisDataEraser
{
    /// <summary>Hintergrund-Aufträge, Analyse-Verlauf, Wartende der Glocke „Analyse fertig“, Zugvergleiche.</summary>
    internal static async Task JobsAndHistoryAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        // Hintergrund-Analyseaufträge tragen Stellungen samt selbst gewählten Titeln (PII-nah) und
        // würden nach der Löschung weiter Rechenzeit auf der Engine des Kontos verbrauchen.
        db.AnalysisJobs.RemoveRange(await db.AnalysisJobs.Where(x => x.UserId == userId).ToListAsync());
        // Analyse-Verlauf (0.603.0): Stellungen und Zugfolgen des Nutzers.
        db.AnalysisHistoryEntries.RemoveRange(await db.AnalysisHistoryEntries.Where(h => h.UserId == userId).ToListAsync());
        // Im Browser gerechnete Bewertungen (Gesamtbaum).
        db.PositionEvaluations.RemoveRange(await db.PositionEvaluations.Where(e => e.UserId == userId).ToListAsync());
        // Glocke „Analyse fertig" (0.904.0): wer auf welche Partie wartet — samt „Schwaz"-Uploads.
        db.GameAnalysisWatchers.RemoveRange(await db.GameAnalysisWatchers.Where(w => w.UserId == userId).ToListAsync());
        // Analyseräume (1.079.0), die das Konto angelegt hat — samt Zugbaum; Gast-Räume bleiben bis zum Ablauf.
        // Nur die Ids: die Räume eines Kontos dürfen zusammen 100 MB haben.
        var ownIds = await db.AnalysisRooms.Where(r => r.OwnerUserId == userId).Select(r => r.Id).ToListAsync();
        // Mitgliedschaften (1.103.0): eigene in fremden Räumen und fremde in den eigenen (unter InMemory cascadet nichts).
        db.AnalysisRoomMembers.RemoveRange(await db.AnalysisRoomMembers
            .Where(m => m.UserId == userId || ownIds.Contains(m.RoomId)).ToListAsync());
        db.AnalysisRooms.RemoveRange(ownIds.Select(id => db.AnalysisRooms.Local.FirstOrDefault(r => r.Id == id) ?? new AnalysisRoom { Id = id }));
        // „Ohne Engine analysieren" (0.855.0): eigene Linien je Partie samt ihren Stellungen (unter InMemory ausdrücklich).
        var studies = await db.LineStudies.Include(s => s.Positions).Where(s => s.UserId == userId).ToListAsync();
        db.LineStudyPositions.RemoveRange(studies.SelectMany(s => s.Positions));
        db.LineStudies.RemoveRange(studies);
        // „Stellung aus Bild“ (1.152.0): die Abrechnungszeile bleibt, verliert aber den Konto-Bezug — das SetNull am FK
        // feuert nicht, weil die Nutzerzeile nur anonymisiert wird.
        foreach (var read in await db.BoardPhotoReads.Where(r => r.UserId == userId).ToListAsync()) read.UserId = null;
        // Zugvergleiche (0.602.0): die Zeilen cascaden am Kopf; ihre Aufträge stehen in AnalysisJobs und gehen oben mit.
        // Unter InMemory cascadet nichts — die Zeilen deshalb ausdrücklich. Fertige Vergleiche an Stapel-Partien
        // (Vereins- und Liga-Partien) bleiben bei der Partie, siehe CalculationAndAnalysesAsync.
        var comparisons = await db.MoveComparisons.Include(c => c.Lines).Where(c => c.UserId == userId
            && !(c.Status == MoveComparisonStatus.Done && c.GameAnalysis != null && c.GameAnalysis.Status == GameAnalysisStatus.Done
                 && (c.GameAnalysis.Origin == GameAnalysisOrigin.Library || c.GameAnalysis.Origin == GameAnalysisOrigin.Club
                     || c.GameAnalysis.Origin == GameAnalysisOrigin.League))).ToListAsync();
        db.MoveComparisonLines.RemoveRange(comparisons.SelectMany(c => c.Lines));
        db.MoveComparisons.RemoveRange(comparisons);
    }

    /// <summary>Fremde Analyseräume, in denen das Konto geschrieben hat: der Text bleibt, Name und Kontonummer gehen
    /// (<see cref="Engines.AnalysisRooms.AnalysisRoomErasure"/>).</summary>
    internal static Task ForeignRoomsAsync(UserErasureContext ctx) =>
        ctx.Rooms?.ClearNamesAsync(ctx.Db, ctx.UserId, ctx.Username) ?? Task.CompletedTask;

    /// <summary>Kalk-Bäume, Punktepartien (vor den Analysen — Restrict), Partie-Analysen.</summary>
    internal static async Task CalculationAndAnalysesAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        // Eigene Analysebäume des Kalkulations-Modus: Nutzerarbeit mit Freitext, kein Aggregat.
        db.CalculationTrees.RemoveRange(await db.CalculationTrees.Where(x => x.UserId == userId).ToListAsync());
        db.CalcChapterTimes.RemoveRange(await db.CalcChapterTimes.Where(x => x.UserId == userId).ToListAsync());
        // Punktepartie-Durchläufe samt geratenen Zügen: reine Nutzerarbeit an konkreten Partien.
        // MUSS vor den Partie-Analysen stehen — die Sitzung zeigt per Restrict auf die Analyse (auch die Sitzungen ANDERER,
        // siehe AnalysesAsync).
        var guessSessions = await db.GuessSessions.Where(g => g.UserId == userId).Select(g => g.Id).ToListAsync();
        if (guessSessions.Count > 0)
        {
            db.GuessMoves.RemoveRange(
                await db.GuessMoves.Where(m => guessSessions.Contains(m.GuessSessionId)).ToListAsync());
            db.GuessSessions.RemoveRange(await db.GuessSessions.Where(g => g.UserId == userId).ToListAsync());
        }
        await AnalysesAsync(db, userId);
    }

    /// <summary>
    /// Partie-Analysen samt ihrer Stellungen: PGN und Kandidatenlisten sind Nutzerarbeit an konkreten Partien (oft eigenen) —
    /// keine anonyme Statistik. Zwei Ausnahmen:
    /// <list type="bullet">
    /// <item>Haben ANDERE eine Punktepartie darauf gespielt, bleibt die Zeile als leere Hülle stehen (die Sitzung zeigt per
    /// Restrict darauf): deren Punkte bleiben, vom Inhalt des Kontos nichts.</item>
    /// <item>Fertige Meister-, Vereins- und Liga-Partien laufen nur technisch unter dem Konto der Haus-Engine und gehören
    /// allen; sie bleiben. Unfertige gehen — der Stapel legt sie unter der nächsten Haus-Engine neu an.</item>
    /// </list>
    /// </summary>
    private static async Task AnalysesAsync(AppDbContext db, int userId)
    {
        var mine = db.GameAnalyses.Where(g => g.UserId == userId);
        var batch = mine.Where(g => g.Origin == GameAnalysisOrigin.Library || g.Origin == GameAnalysisOrigin.Club
                                    || g.Origin == GameAnalysisOrigin.League);
        var played = (await db.GuessSessions.Where(s => s.UserId != userId && s.GameAnalysis!.UserId == userId)
            .Select(s => s.GameAnalysisId).Distinct().ToListAsync()).ToHashSet();

        // Stapel-Partien: die Aufträge des Kontos sind weg, offene Vertiefungen also auch. Unter dem Konto der Haus-Engine
        // liegen sehr viele — deshalb mengenweise in der Datenbank (in der Transaktion der Kontolöschung).
        var refining = batch.Where(g => g.Status == GameAnalysisStatus.Done && g.RefineDepth != null && g.RefinedAt == null);
        var queued = db.GameAnalysisPositions.Where(p => p.AnalysisJobId != null && batch.Any(g => g.Id == p.GameAnalysisId));
        if (db.Database.IsRelational())
        {
            await refining.ExecuteUpdateAsync(u => u.SetProperty(g => g.RefineDepth, (int?)null).SetProperty(g => g.RefineMultiPv, (int?)null));
            await queued.ExecuteUpdateAsync(u => u.SetProperty(p => p.AnalysisJobId, (int?)null));
        }
        else
        {
            foreach (var a in await refining.ToListAsync()) a.RefineDepth = a.RefineMultiPv = null;
            foreach (var p in await queued.ToListAsync()) p.AnalysisJobId = null;
        }
        var unfinished = await batch.Where(g => g.Status != GameAnalysisStatus.Done).ToListAsync();
        foreach (var a in unfinished.Where(a => played.Contains(a.Id)))
        {
            a.Status = GameAnalysisStatus.Failed;
            a.LastError = AccountDeletedError;
        }

        var own = await mine.Where(g => g.Origin != GameAnalysisOrigin.Library && g.Origin != GameAnalysisOrigin.Club
                                        && g.Origin != GameAnalysisOrigin.League).ToListAsync();
        var gone = own.Concat(unfinished).Where(a => !played.Contains(a.Id)).ToList();
        var shells = own.Where(a => played.Contains(a.Id)).ToList();
        // Die Stellungen hängen per Cascade daran, werden hier aber ausdrücklich mitgenommen (InMemory cascadet nicht).
        var emptied = gone.Concat(shells).Select(a => a.Id).ToList();
        if (emptied.Count > 0)
            db.GameAnalysisPositions.RemoveRange(await db.GameAnalysisPositions.Where(p => emptied.Contains(p.GameAnalysisId)).ToListAsync());
        db.GameAnalyses.RemoveRange(gone);
        if (shells.Count > 0) await EmptyAsync(db, shells);
    }

    /// <summary>Grund an einer Analyse, deren Konto gelöscht wurde (<see cref="GameAnalysis.LastError"/>).</summary>
    internal const string AccountDeletedError = "account deleted";

    /// <summary>Analysen auf leere Hüllen zurückführen (die Stellungen räumt der Aufrufer); laufende Punktepartien enden.</summary>
    private static async Task EmptyAsync(AppDbContext db, IReadOnlyList<GameAnalysis> shells)
    {
        var ids = shells.Select(a => a.Id).ToList();
        db.CommentSets.RemoveRange(await db.CommentSets.Where(c => c.GameAnalysisId != null && ids.Contains(c.GameAnalysisId.Value)).ToListAsync());
        db.GameMoveExplanations.RemoveRange(await db.GameMoveExplanations.Where(e => ids.Contains(e.GameAnalysisId)).ToListAsync());
        db.TacticCandidates.RemoveRange(await db.TacticCandidates.Where(t => ids.Contains(t.GameAnalysisId)).ToListAsync());
        db.GameAnalysisWatchers.RemoveRange(await db.GameAnalysisWatchers
            .Where(w => w.GameAnalysisId != null && ids.Contains(w.GameAnalysisId.Value)).ToListAsync());
        db.MoveComparisons.RemoveRange(await db.MoveComparisons.Include(c => c.Lines)
            .Where(c => c.GameAnalysisId != null && ids.Contains(c.GameAnalysisId.Value)).ToListAsync());
        foreach (var s in await db.GuessSessions.Where(s => ids.Contains(s.GameAnalysisId) && s.Status == GuessSessionStatus.Running).ToListAsync())
        {
            s.Status = GuessSessionStatus.Done;
            s.FinishedAt ??= DateTime.UtcNow;
        }
        var now = DateTime.UtcNow;
        foreach (var a in shells)
        {
            a.Title = a.White = a.Black = a.Event = a.Result = a.OpeningLine = a.MovesHash = a.EngineId = a.EngineName = null;
            a.Pgn = string.Empty;
            a.StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
            a.LibraryGameId = a.LeagueClubGameId = a.EngineOwnerUserId = a.SuggestedStartPly = a.RefineDepth = a.RefineMultiPv = null;
            a.MoveClasses = a.MasterBookPlies = null;
            a.AccuracyWhite = a.AccuracyBlack = null;
            a.PlyCount = 0;
            a.IsPublic = a.Expedited = false;
            a.Status = GameAnalysisStatus.Failed;
            a.LastError = AccountDeletedError;
            a.UpdatedAt = now;
        }
    }
}
