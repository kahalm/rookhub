using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// „Partien prüfen“ gegen ECHTES MariaDB: die gruppierte Abfrage über viele Stellungen, die binäre Kollation der Kapitelnamen und
/// die neue Tabelle samt eindeutigem Index und Löschweitergabe kennt InMemory nicht.
/// </summary>
public class RepertoireGameCheckSqlTests(RepertoireGameCheckSqlFixture fixture) : IAsyncLifetime, IClassFixture<RepertoireGameCheckSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string Line(string moves, string chapter) =>
        $"[Event \"R\"]\n[White \"L\"]\n[Black \"{chapter}\"]\n[ChessableColor \"white\"]\n\n{moves} *\n\n";

    [MySqlFact]
    public async Task Check_GroupsColoursAndHides_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "check", PasswordHash = "x" };
        db.AppUsers.Add(user);
        // Zwei Kapitel, die sich nur in Groß/klein unterscheiden; eines ist auf Schwarz festgelegt.
        var pgn = Line("1. d4 Nf6 2. c4 e6 3. Nf3", "Caro") + Line("1. e4 c5", "caro");
        var rep = new Repertoire { User = user, Name = "A", Kind = RepertoireKind.Opening };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user.Id, RepertoireId = rep.Id, ChapterColorsJson = "{\"caro\":\"b\"}" });
        // Lange Partien und kleine Portionen: die Stellungen gehen auf mehrere Abfragen.
        var shuffle = string.Join(' ', Enumerable.Range(0, 36).Select(i => (i % 4) switch { 0 => "Rg1", 1 => "Rg8", 2 => "Rh1", _ => "Rh8" }));
        string[] first = ["a3", "a4", "b3", "g3", "g4", "h3", "h4", "Na3", "Nc3", "Nd2"];
        for (var i = 0; i < 40; i++)
            db.SavedGames.Add(new SavedGame
            {
                UserId = user.Id, Source = "pgn", OwnerSide = i % 2 == 0 ? "white" : "black", ShareToken = "t" + i,
                PlayedAt = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc).AddDays(i),
                Pgn = i % 2 == 0 ? $"[Event \"x\"]\n\nd4 Nf6 c4 e6 {first[i / 2 % 10]} a6 Nf3 Nc6 {shuffle} *" : "[Event \"x\"]\n\ne4 e5 *",
            });
        await db.SaveChangesAsync();

        var svc = new RepertoireGameCheckService(db, new RepertoirePositionIndexer(db), new OnlineGameFetcher(new HttpClient(), new MemoryCache(new MemoryCacheOptions()),
            NullLogger<OnlineGameFetcher>.Instance)) { InlineBudget = TimeSpan.FromMinutes(2), HashChunk = 50 };
        var request = new GameCheckRequestDto { From = new DateOnly(2026, 12, 1) };
        var r = await svc.CheckAsync(user.Id, request, CancellationToken.None);

        Assert.Equal((40, 0, 0), (r.Checked, r.WithoutRepertoire, r.Pending));
        Assert.Equal(11, r.Spots.Count);
        Assert.Equal(("own", "b", "e5", 20, "c5"), (r.Spots[0].Kind, r.Spots[0].Color, r.Spots[0].San, r.Spots[0].Count, r.Spots[0].Expected.Single().San));
        Assert.All(r.Spots.Skip(1), s => Assert.Equal(("own", "w", 2, "Nf3"), (s.Kind, s.Color, s.Count, s.Expected.Single().San)));

        var hide = new GameCheckHideDto { Color = "b", Fen = r.Spots[0].Fen, Uci = r.Spots[0].Uci, Hidden = true };
        await svc.SetHiddenAsync(user.Id, hide, CancellationToken.None);
        await svc.SetHiddenAsync(user.Id, hide, CancellationToken.None);
        Assert.True((await svc.CheckAsync(user.Id, request, CancellationToken.None)).Spots[0].Hidden);
        Assert.Equal(1, await db.RepertoireGameCheckHides.CountAsync());

        db.RepertoireGameCheckHides.Add(new RepertoireGameCheckHide
        {
            UserId = user.Id, Color = "b", Uci = hide.Uci, KeyHash = RepertoirePositionIndexer.HashFen(hide.Fen),
        });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        db.ChangeTracker.Clear();
        await db.AppUsers.Where(u => u.Id == user.Id).ExecuteDeleteAsync();
        Assert.Equal(0, await db.RepertoireGameCheckHides.CountAsync());
    }
}

public sealed class RepertoireGameCheckSqlFixture() : MariaDbClassFixture("gcheck", withApp: false);
