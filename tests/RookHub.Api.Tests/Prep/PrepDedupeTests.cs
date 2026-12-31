using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Prep;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Tests.Prep;

/// <summary>Einmaliger Lauf über vorhandene Dubletten (<see cref="PrepDedupeService"/>): welche Fassung bleibt, Quellen-Bits,
/// Spieler-Zähler, Probelauf, Portionen, Wiederholung. Das SQL prüft <c>PrepDedupeSqlTests</c> gegen MariaDB.</summary>
public class PrepDedupeTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private PrepDedupeService Service() => new(_db);

    private async Task<int> Player(string name, string? fide = null)
    {
        var key = PrepPgn.NameKey(name);
        var p = new PrepPlayer { Name = name, NameKey = key, FideId = fide, KeyHash = PrepPgn.Hash(fide is null ? key : "#" + fide), Games = 99 };
        _db.PrepPlayers.Add(p);
        await _db.SaveChangesAsync();
        return p.Id;
    }

    private async Task<long> Game(int? white, int? black, byte source = PrepSources.Mega, long hash = 1, short plies = 40, int? day = 20240517,
        byte result = PrepResult.WhiteWins)
    {
        var g = new PrepGame { WhiteId = white, BlackId = black, Sources = source, MovesHash = hash, Plies = plies, PlayedOn = day, Result = result, Moves = "e4" };
        _db.PrepGames.Add(g);
        await _db.SaveChangesAsync();
        return g.Id;
    }

    private Task<PrepPlayer> Load(int id) => _db.PrepPlayers.AsNoTracking().SingleAsync(p => p.Id == id);

    [Fact]
    public async Task Run_OtherSpelling_KeepsFideVersionMergesSourcesAndRecounts()
    {
        var huber = await Player("Huber, Franz", "990001");
        var aaberg = await Player("Aaberg, Anton");
        var aberg = await Player("Aberg, Anton", "990011");
        await Game(huber, aaberg);                                                  // älter, ohne FIDE-ID
        var kept = await Game(huber, aberg, PrepSources.Lumbra);
        await Game(aaberg, huber, hash: 2, day: 20100000);                          // bleibt Aabergs einzige
        await Game(huber, aberg, hash: 3, day: 20190101);

        var r = await Service().RunAsync(null, 100, dryRun: false, default);

        Assert.Equal((1, 1, 0, 3, (long?)null), (r.Groups, r.Removed, r.Moved, r.Players, r.Next));
        var row = await _db.PrepGames.AsNoTracking().SingleAsync(g => g.MovesHash == 1);
        Assert.Equal((kept, (byte)(PrepSources.Mega | PrepSources.Lumbra), "e4"), (row.Id, row.Sources, row.Moves));
        var (h, a, b) = (await Load(huber), await Load(aaberg), await Load(aberg));
        Assert.Equal((3, (short?)2010, (short?)2024), (h.Games, h.FirstYear, h.LastYear));
        Assert.Equal((1, (short?)2010, (short?)2010), (a.Games, a.FirstYear, a.LastYear));
        Assert.Equal((2, (short?)2019, (short?)2024), (b.Games, b.FirstYear, b.LastYear));
    }

    [Fact]
    public async Task Run_PlayerWithoutRemainingGames_HasNoYears()
    {
        var huber = await Player("Huber, Franz", "990001");
        var aaberg = await Player("Aaberg, Anton");
        await Game(huber, await Player("Aberg, Anton"));
        await Game(huber, aaberg);
        await Service().RunAsync(null, 100, dryRun: false, default);
        var p = await Load(aaberg);                                                 // Gleichstand: die ältere Partie blieb
        Assert.Equal((0, (short?)null, (short?)null), (p.Games, p.FirstYear, p.LastYear));
    }

    /// <summary>Jede Fassung kennt die FIDE-ID einer anderen Seite: die bleibende bekommt beide.</summary>
    [Fact]
    public async Task Run_EachVersionKnowsOneFideId_KeptGetsBoth()
    {
        var (whiteFide, whiteName) = (await Player("Huber, Franz", "990001"), await Player("Huber, F"));
        var (blackFide, blackName) = (await Player("Aberg, Anton", "990011"), await Player("Aaberg, Anton"));
        await Game(whiteFide, blackName);
        await Game(whiteName, blackFide, PrepSources.Lumbra);
        var r = await Service().RunAsync(null, 100, dryRun: false, default);
        Assert.Equal((1, 1), (r.Removed, r.Moved));
        var row = await _db.PrepGames.AsNoTracking().SingleAsync();
        Assert.Equal((whiteFide, blackFide), (row.WhiteId, row.BlackId));
        Assert.Equal(new[] { 1, 0, 1, 0 }, new[] { (await Load(whiteFide)).Games, (await Load(whiteName)).Games, (await Load(blackFide)).Games, (await Load(blackName)).Games });
    }

    /// <summary>Zwei verschiedene FIDE-IDs bleiben zwei Partien, eine dritte Fassung ohne ID geht in einer davon auf.</summary>
    [Fact]
    public async Task Run_TwoFideIds_BothStay()
    {
        var huber = await Player("Huber, Franz", "990001");
        var (x, y) = (await Player("Berger, Marek", "990012"), await Player("Berger, Milan", "990013"));
        await Game(huber, x, PrepSources.Lumbra);
        await Game(huber, y);
        Assert.Equal(0, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);
        await Game(huber, await Player("Berger, M"));
        Assert.Equal(1, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);
        Assert.Equal(new int?[] { x, y }, await _db.PrepGames.OrderBy(g => g.Id).Select(g => g.BlackId).ToListAsync());
    }

    [Theory]
    [InlineData(40, 20240518, PrepResult.WhiteWins)]     // anderer Tag
    [InlineData(40, 20240517, PrepResult.Draw)]          // anderes Ergebnis
    [InlineData(39, 20240517, PrepResult.WhiteWins)]     // andere Länge
    public async Task Run_OtherDayResultOrLength_Untouched(int plies, int day, byte result)
    {
        var huber = await Player("Huber, Franz", "990001");
        await Game(huber, await Player("Aaberg, Anton"));
        await Game(huber, await Player("Aberg, Anton"), plies: (short)plies, day: day, result: result);
        var r = await Service().RunAsync(null, 100, dryRun: false, default);
        Assert.Equal((1, 0), (r.Groups, r.Removed));
    }

    [Theory]
    [InlineData(39, 20240517)]     // kurz
    [InlineData(40, 20240500)]     // Tag unbekannt
    [InlineData(40, null)]
    public async Task Run_ShortOrWithoutDay_Untouched(int plies, int? day)
    {
        var huber = await Player("Huber, Franz", "990001");
        await Game(huber, await Player("Aaberg, Anton"), plies: (short)plies, day: day);
        await Game(huber, await Player("Aberg, Anton"), plies: (short)plies, day: day);
        Assert.Equal(0, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);
    }

    [Fact]
    public async Task Run_DryRun_CountsAndShowsExamplesWithoutChanges()
    {
        var huber = await Player("Huber, Franz", "990001");
        var first = await Game(huber, await Player("Aaberg, Anton"));
        var second = await Game(huber, await Player("Aberg, Anton", "990011"), PrepSources.Lumbra);
        var r = await Service().RunAsync(null, 100, dryRun: true, default);
        Assert.Equal((true, 1), (r.DryRun, r.Removed));
        var e = Assert.Single(r.Examples);
        Assert.Equal((20240517, "1-0", (short)40), (e.PlayedOn, e.Result, e.Plies));
        Assert.Equal((second, "Aberg, Anton", "990011", PrepSources.Lumbra), (e.Kept.Id, e.Kept.Black, e.Kept.BlackFideId, e.Kept.Sources));
        Assert.Equal((first, "Aaberg, Anton", (string?)null), (e.Removed.Id, e.Removed.Black, e.Removed.BlackFideId));
        Assert.Equal(2, await _db.PrepGames.CountAsync());
        Assert.Equal(99, (await Load(huber)).Games);
    }

    /// <summary>Nur EINE Fassung hat eine FIDE-ID, der Name ist ein ganz anderer: die ID gehört oft einem Fremden.</summary>
    [Fact]
    public async Task Run_OtherSurnameWithOneFideId_BothStay_UnknownSideMerges()
    {
        var huber = await Player("Huber, Franz", "990001");
        var (right, wrong) = (await Player("Blackmoor, Anton"), await Player("Bane, Anton", "990014"));
        await Game(huber, right);
        await Game(huber, wrong, PrepSources.Lumbra);
        Assert.Equal(0, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);

        await Game(huber, null, hash: 2);
        await Game(huber, right, hash: 2);
        Assert.Equal(1, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);
        Assert.Equal(right, (await _db.PrepGames.AsNoTracking().SingleAsync(g => g.MovesHash == 2)).BlackId);
    }

    /// <summary>Was nur die gelöschte Fassung kennt, bleibt erhalten; Vorhandenes überschreibt sie nicht.</summary>
    [Fact]
    public async Task Run_FillsEmptyFieldsFromTheRemovedVersion()
    {
        var huber = await Player("Huber, Franz", "990001");
        var (aberg, aaberg) = (await Player("Aberg, Anton", "990011"), await Player("Aaberg, Anton"));
        var e = new PrepEvent { Name = "Open Schwaz", Site = "Schwaz", KeyHash = 5 };
        _db.PrepEvents.Add(e);
        await _db.SaveChangesAsync();
        var kept = (await _db.PrepGames.FindAsync(await Game(huber, aberg, PrepSources.Lumbra)))!;
        kept.WhiteElo = 2300;
        var removed = (await _db.PrepGames.FindAsync(await Game(huber, aaberg)))!;
        (removed.WhiteElo, removed.BlackElo, removed.EventId, removed.Round, removed.Eco) = (2100, 2250, e.Id, "7", "B90");
        await _db.SaveChangesAsync();

        var r = await Service().RunAsync(null, 100, dryRun: false, default);

        var pair = Assert.Single(r.Pairs);
        Assert.Equal((removed.Id, (short?)2250, "Open Schwaz", "Schwaz", "7", "B90", (int?)aaberg, (int?)e.Id),
            (pair.Removed.Id, pair.Removed.BlackElo, pair.Removed.Event, pair.Removed.Site, pair.Removed.Round, pair.Removed.Eco, pair.Removed.BlackId, pair.Removed.EventId));
        Assert.Null(pair.Kept.BlackElo);                                            // Stand vor dem Zusammenführen
        var row = await _db.PrepGames.AsNoTracking().SingleAsync();
        Assert.Equal((kept.Id, (short?)2300, (short?)2250, (int?)e.Id, "7", "B90"), (row.Id, row.WhiteElo, row.BlackElo, row.EventId, row.Round, row.Eco));
        Assert.Equal((short?)2250, (await Load(aberg)).MaxElo);
        Assert.Null((await Load(huber)).MaxElo);
    }

    /// <summary><c>to</c> hält den echten Lauf im Bereich des Probelaufs, auch beim zweiten Aufruf.</summary>
    [Fact]
    public async Task Run_WithTo_NeverGoesBeyondTheDryRun()
    {
        var huber = await Player("Huber, Franz", "990001");
        var (a, b) = (await Player("Aaberg, Anton"), await Player("Aberg, Anton"));
        foreach (var hash in new long[] { 1, 2, 3 })
        {
            await Game(huber, a, hash: hash);
            await Game(huber, b, hash: hash);
        }
        var dry = await Service().RunAsync(null, 2, dryRun: true, default);
        Assert.Equal((2, (long?)2), (dry.Removed, dry.Next));
        Assert.Equal(2, (await Service().RunAsync(null, 2, dryRun: false, default, dry.Next)).Removed);
        Assert.Equal(0, (await Service().RunAsync(null, 2, dryRun: false, default, dry.Next)).Removed);
        Assert.Equal(2, await _db.PrepGames.CountAsync(g => g.MovesHash == 3));
    }

    [Fact]
    public async Task Run_InPortions_CoversEverythingOnceAndIsRepeatable()
    {
        var huber = await Player("Huber, Franz", "990001");
        var (a, b) = (await Player("Aaberg, Anton"), await Player("Aberg, Anton"));
        foreach (var hash in new[] { long.MinValue, -7, 0, long.MaxValue })
        {
            await Game(huber, a, hash: hash);
            await Game(huber, b, hash: hash);
        }
        var (removed, portions, after) = (0, 0, (long?)null);
        do
        {
            var r = await Service().RunAsync(after, 1, dryRun: false, default);
            (removed, portions, after) = (removed + r.Removed, portions + 1, r.Next);
        } while (after is not null);
        Assert.Equal((4, 5), (removed, portions));                                  // die fünfte ist leer
        Assert.Equal(0, (await Service().RunAsync(null, 100, dryRun: false, default)).Removed);
        Assert.Equal((4, 4), (await _db.PrepGames.CountAsync(), (await Load(huber)).Games));
    }

    [Fact]
    public async Task Controller_WithoutDryRunFlag_ChangesNothing_AndRejectsBadTake()
    {
        var huber = await Player("Huber, Franz", "990001");
        await Game(huber, await Player("Aaberg, Anton"), hash: long.MaxValue);
        await Game(huber, await Player("Aberg, Anton"), hash: long.MaxValue);
        var c = new PrepController(new PrepImportService(_db));
        var body = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await c.Dedupe(null, 1, null, Service(), default)).Value);
        Assert.True(body.GetProperty("dryRun").GetBoolean());
        Assert.Equal("9223372036854775807", body.GetProperty("next").GetString());  // Text, sonst verlöre JavaScript Stellen
        Assert.Equal(System.Text.Json.JsonValueKind.Null, body.GetProperty("pairs").ValueKind);
        var all = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await c.Dedupe(null, 1, null, Service(), default, pairs: true)).Value);
        Assert.Equal(1, all.GetProperty("pairs").GetArrayLength());
        Assert.Equal(2, await _db.PrepGames.CountAsync());
        Assert.IsType<BadRequestObjectResult>(await c.Dedupe(null, 0, null, Service(), default));
        Assert.IsType<BadRequestObjectResult>(await c.Dedupe(null, PrepDedupeService.MaxTake + 1, null, Service(), default));
    }
}
