using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Prep;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Vorhandene Dubletten zusammenführen gegen ECHTES MariaDB: Gruppieren über den Hash-Index, Portionen, die eigene
/// Transaktion in der Execution-Strategy, Löschen und Ändern über Stellvertreter und das Nachzählen der Spieler.</summary>
public class PrepDedupeSqlTests(PrepDedupeSqlFixture fixture) : IAsyncLifetime, IClassFixture<PrepDedupeSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static PrepPlayer Player(string name, string? fide) => new()
    {
        Name = name, NameKey = PrepPgn.NameKey(name), FideId = fide, KeyHash = PrepPgn.Hash(fide ?? name), Games = 5000, FirstYear = 1900, MaxElo = 2400,
    };

    private async Task<PrepDedupeService.Portion> Run(long? after, int take, bool dryRun)
    {
        await using var db = fixture.Schema.NewContext();
        return await new PrepDedupeService(db).RunAsync(after, take, dryRun, default);
    }

    /// <summary>1 500 Paare (mehr als eine <c>IN</c>-Liste), dazu ein Paar mit zwei FIDE-IDs und eine kurze Partie, die bleiben.</summary>
    [MySqlFact]
    public async Task Run_DryRunThenPortionsThenAgain()
    {
        const int pairs = 1500;
        int huber, aaberg, aberg;
        await using (var db = fixture.Schema.NewContext())
        {
            var p = new[] { Player("Huber, Franz", "990001"), Player("Aaberg, Anton", null), Player("Aberg, Anton", "990011"), Player("Berger, Milan", "990013") };
            db.PrepPlayers.AddRange(p);
            await db.SaveChangesAsync();
            (huber, aaberg, aberg) = (p[0].Id, p[1].Id, p[2].Id);
            PrepGame G(long hash, int black, byte source, short plies = 60) => new()
            {
                WhiteId = huber, BlackId = black, Sources = source, MovesHash = hash, Plies = plies, Moves = "e4 e5", Result = PrepResult.Draw,
                PlayedOn = 20000101 + (int)(Math.Abs(hash) % 20) * 10000,
            };
            var e = new PrepEvent { Name = "Open Schwaz", KeyHash = 5 };
            db.PrepEvents.Add(e);
            await db.SaveChangesAsync();
            for (var i = 0; i < pairs; i++)
            {
                var removed = G(i - 700, aaberg, PrepSources.Lumbra);
                (removed.BlackElo, removed.EventId, removed.Round) = (2500, e.Id, "7");
                db.PrepGames.AddRange(removed, G(i - 700, aberg, PrepSources.Mega));
            }
            db.PrepGames.AddRange(G(9001, aberg, PrepSources.Mega), G(9001, p[3].Id, PrepSources.Lumbra),
                G(9002, aberg, PrepSources.Mega, plies: 20), G(9002, aaberg, PrepSources.Lumbra, plies: 20));
            await db.SaveChangesAsync();
        }

        var dry = await Run(null, 5000, dryRun: true);
        Assert.Equal((pairs + 2, pairs, PrepDedupeService.MaxExamples, pairs, (long?)null), (dry.Groups, dry.Removed, dry.Examples.Count(), dry.Pairs.Count, dry.Next));
        await using (var db = fixture.Schema.NewContext()) Assert.Equal(2 * pairs + 4, await db.PrepGames.CountAsync());

        var first = await Run(null, 1200, dryRun: false);
        Assert.Equal((1200, (long?)499), (first.Removed, first.Next));
        var second = await Run(first.Next, 1200, dryRun: false);
        Assert.Equal((pairs - 1200, (long?)null), (second.Removed, second.Next));
        var again = await Run(null, 5000, dryRun: false);
        Assert.Equal((2, 0), (again.Groups, again.Removed));

        await using var check = fixture.Schema.NewContext();
        Assert.Equal(pairs + 4, await check.PrepGames.CountAsync());
        Assert.Equal(pairs, await check.PrepGames.CountAsync(g => g.BlackId == aberg && g.Moves == "e4 e5" && g.Sources == (PrepSources.Mega | PrepSources.Lumbra)));
        Assert.Equal(pairs, await check.PrepGames.CountAsync(g => g.BlackElo == 2500 && g.EventId != null && g.Round == "7"));
        var players = await check.PrepPlayers.ToDictionaryAsync(p => p.Id);
        Assert.Equal((pairs + 4, (short?)2000, (short?)2019, (short?)2400),
            (players[huber].Games, players[huber].FirstYear, players[huber].LastYear, players[huber].MaxElo));
        Assert.Equal((short?)2500, players[aberg].MaxElo);
        Assert.Equal((pairs + 2, 1), (players[aberg].Games, players[aaberg].Games));
        Assert.Equal((short?)2002, players[aaberg].FirstYear);                      // nur noch die kurze (Hash 9002)
    }
}

public sealed class PrepDedupeSqlFixture() : MariaDbClassFixture("prepdedupe", withApp: false);
