using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Zeichen an den Zügen („Qc2!“, „±“) als Teil des Stellungsindex (<see cref="RepertoireIndexMark"/>), damit der Gesamtbaum sie mit der
/// Zugliste liefert, ohne PGN zu lesen. Eigene Tabelle mit eigener Fassung: die Zeilen je Stellung bleiben, wie sie sind, und ein
/// Bestand ohne Zeichen bleibt durchsuchbar, bis der Hintergrunddienst sie nachgetragen hat.
/// </summary>
internal static class RepertoireMarkIndex
{
    /// <summary>Erhöhen, wenn sich das Lesen der Zeichen ändert (<see cref="PositionCommentReader.Marks"/>): dann werden nur sie neu gelesen.</summary>
    public const int CurrentVersion = 1;

    private const int InsertBatch = 2_000;

    /// <summary>Die Zeichen eines Repertoires. Zählung der Linien wie <see cref="RepertoireLineSource.ParseRepertoire"/>.</summary>
    /// <exception cref="OperationCanceledException">Der Token wurde während des Nachspielens ausgelöst.</exception>
    public static List<RepertoireIndexMark> Build(int repertoireId, IEnumerable<string> pgns, long replayUnits = ReplayBudget.Default,
        CancellationToken ct = default)
    {
        var budget = new ReplayBudget(replayUnits, ct);
        return pgns.SelectMany(Sections).SelectMany((section, game) => Of(repertoireId, game, section, budget))
            .Take(RepertoirePositionIndexer.MaxPositionsPerRepertoire).ToList();
    }

    private static IEnumerable<string> Sections(string pgn) =>
        PgnMoveTree.EventHeaderSplit.Split(RepertoirePgnCleanup.WithoutHidden(pgn)).Where(s => !string.IsNullOrWhiteSpace(s));

    private static IEnumerable<RepertoireIndexMark> Of(int repertoireId, int gameIndex, string section, ReplayBudget? budget)
    {
        if (budget?.Exhausted == true) return [];
        List<PositionCommentReader.Mark> marks;
        try { marks = PositionCommentReader.Marks(section, budget); }
        catch (Exception ex) when (ex is not OperationCanceledException) { return []; }   // wie im Stellungsindex: eine Linie kippt nie den Lauf
        return marks.Distinct().Select(m => new RepertoireIndexMark
        {
            KeyHash = m.From, RepertoireId = repertoireId, GameIndex = gameIndex, Uci = m.Uci,
            Sign = (byte)(m.Sign == null ? 0 : MoveSignNags.Signs[m.Sign]),
            Evaluation = (byte)(m.Evaluation == null ? 0 : MoveSignNags.Evaluations[m.Evaluation]),
        });
    }

    public static async Task DeleteAsync(AppDbContext db, int repertoireId, CancellationToken ct)
    {
        if (db.Database.IsRelational())
        {
            const string sql = "DELETE FROM `RepertoireIndexMarks` WHERE `RepertoireId` = {0} LIMIT {1}";
            while (await db.Database.ExecuteSqlRawAsync(sql, [repertoireId, RepertoirePositionIndexer.DeleteBatch], ct) > 0) { }
            return;
        }
        db.RepertoireIndexMarks.RemoveRange(db.RepertoireIndexMarks.Where(m => m.RepertoireId == repertoireId));
        await db.SaveChangesAsync(ct);
    }

    public static async Task InsertAsync(AppDbContext db, List<RepertoireIndexMark> marks, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
        {
            db.RepertoireIndexMarks.AddRange(marks);
            await db.SaveChangesAsync(ct);
            return;
        }
        var sql = new StringBuilder();
        foreach (var chunk in marks.Chunk(InsertBatch))
        {
            sql.Clear().Append("INSERT IGNORE INTO `RepertoireIndexMarks` (`KeyHash`, `RepertoireId`, `GameIndex`, `Uci`, `Sign`, `Evaluation`) VALUES ");
            sql.AppendJoin(',', chunk.Select(m => $"({m.KeyHash},{m.RepertoireId},{m.GameIndex},'{m.Uci}',{m.Sign},{m.Evaluation})"));
#pragma warning disable EF1003 // Ganzzahlen und UCI (Felder und Umwandlungsfigur) aus dem eigenen Aufbau, kein Fremdtext
            await db.Database.ExecuteSqlRawAsync(sql.ToString(), ct);
#pragma warning restore EF1003
        }
    }

    /// <summary>Erklärt die Zeichen für aktuell, wenn das Repertoire seit <paramref name="read"/> unverändert ist.</summary>
    public static async Task<bool> MarkCurrentAsync(AppDbContext db, int repertoireId, DateTime read, CancellationToken ct)
    {
        var state = db.RepertoireIndexStates.Where(s => s.RepertoireId == repertoireId && s.SourceUpdatedAt == read && s.Complete);
        if (db.Database.IsRelational())
            return await state.ExecuteUpdateAsync(s => s.SetProperty(x => x.MarksVersion, CurrentVersion), ct) > 0;
        if (await state.FirstOrDefaultAsync(ct) is not { } row) return false;
        row.MarksVersion = CurrentVersion;
        await db.SaveChangesAsync(ct);
        return true;
    }
}
