using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Stellungsindex der Repertoire-Suche (1.106.0) gegen ECHTES MariaDB: das portionsweise DELETE … LIMIT, die
/// mehrzeiligen INSERT IGNORE und die Suche über den Primärschlüssel kennt InMemory nicht.
/// </summary>
public class RepertoirePositionIndexSqlTests(RepertoirePositionIndexSqlFixture fixture)
    : IAsyncLifetime, IClassFixture<RepertoirePositionIndexSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    [MySqlFact]
    public async Task IndexReindexLookupAndRemove_WorkOnMariaDb()
    {
        // Viele Linien → mehrere INSERT-Portionen.
        var pgn = string.Concat(Enumerable.Range(0, 300).Select(i =>
            $"[Event \"R\"]\n[White \"L{i}\"]\n[Black \"Sicilian\"]\n\n1. e4 c5 2. Nf3 {(i % 2 == 0 ? "d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6" : "Nc6 3. d4 cxd4 4. Nxd4 g6")} *\n\n"));
        int userId, repId;
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "idx", PasswordHash = "x" };
            db.AppUsers.Add(user);
            await db.SaveChangesAsync();
            var rep = new Repertoire { UserId = user.Id, Name = "Sic", Kind = RepertoireKind.Opening };
            db.Repertoires.Add(rep);
            await db.SaveChangesAsync();
            db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = 10 * 1024 * 1024 });
            await db.SaveChangesAsync();
            (userId, repId) = (user.Id, rep.Id);
        }

        await using (var db = fixture.Schema.NewContext())
        {
            var indexer = new RepertoirePositionIndexer(db);
            var first = await indexer.IndexAsync(repId, CancellationToken.None);
            var again = await indexer.IndexAsync(repId, CancellationToken.None);   // Neuaufbau: alte Zeilen weg, keine Dubletten
            Assert.True(first.Positions > RepertoirePositionIndexer.DeleteBatch);   // mehr als eine Löschportion
            Assert.Equal(first.Positions, again.Positions);
            Assert.Equal(again.Positions, await db.RepertoireIndexPositions.CountAsync());
            Assert.Equal(300, await db.RepertoireIndexLines.CountAsync());

            var svc = new RepertoirePositionLookupService(new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions())), db, indexer);
            var res = await svc.LookupAsync(userId, FenAfter("e4", "c5", "Nf3", "d6"), CancellationToken.None);
            Assert.Equal(0, res.PendingRepertoires);
            var rep = Assert.Single(res.Repertoires);
            Assert.Equal(150, rep.LineCount);                 // alle gezählt …
            var lines = rep.Lines;
            Assert.Equal(RepertoirePositionLookupService.OverviewLinesPerRepertoire, lines.Count);   // … die Übersicht trägt nur die ersten (1.138.3)
            var page = await svc.LookupAsync(userId, FenAfter("e4", "c5", "Nf3", "d6"), repId, 140, 50, CancellationToken.None);
            Assert.Equal(10, Assert.Single(page.Repertoires).Lines.Count);
            Assert.All(lines, l => { Assert.Equal(4, l.Ply); Assert.Equal("Sicilian", l.Chapter); });
            Assert.Equal("L0", lines[0].LineName);

            await db.RepertoireFiles.Where(f => f.RepertoireId == repId).ExecuteDeleteAsync();
            await db.Repertoires.Where(r => r.Id == repId).ExecuteDeleteAsync();
            var (stale, orphans) = await indexer.PendingWorkAsync(Array.Empty<int>(), CancellationToken.None);
            Assert.Empty(stale);
            Assert.Equal(new[] { repId }, orphans);
            Assert.True(await indexer.RemoveAsync(repId, CancellationToken.None));
            Assert.Equal(0, await db.RepertoireIndexPositions.CountAsync());
            Assert.Equal(0, await db.RepertoireIndexLines.CountAsync());
            Assert.Equal(0, await db.RepertoireIndexStates.CountAsync());
        }
    }
}

public sealed class RepertoirePositionIndexSqlFixture() : MariaDbClassFixture("rpidx", withApp: false);
