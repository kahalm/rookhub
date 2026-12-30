using System.Reflection;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Prep;
using RookHub.Api.Controllers.Prep;

namespace RookHub.Api.Tests.Prep;

/// <summary>
/// Spielervorbereitung, Phase 2 (2026-10-01): Spieler suchen und seine Karte lesen — Profil, Baum, letzte Partien, PGN in
/// der Form der Liga-Karte; mit FIDE-ID die Quellen von LeagueHub ohne Dubletten, die Online-Konten wie dort (Minderjährige
/// verborgen), die Grenze auf die jüngsten Partien und der Namens-Zwilling (nur auf Wunsch). FIDE-IDs im 99xxxx-Bereich.
/// </summary>
public class PrepCardTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    public void Dispose()
    {
        _db.Dispose();
        _cache.Dispose();
    }

    private const string Najdorf = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7";
    private const string Nimzo = "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4";
    private const string Spanish = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6";
    private const string English = "1. c4 e5 2. Nc3 Nf6";
    private const string Caro = "1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 8. h5 Bh7 9. Bd3 Bxd3 "
        + "10. Qxd3 e6 11. Bd2 Ngf6 12. O-O-O Be7";

    private static string Game(string white, string black, string moves, string result, string date, string? whiteFide = null,
        string? blackFide = null, string evt = "Open Schwaz") =>
        $"[Event \"{evt}\"]\n[Site \"Schwaz\"]\n[Date \"{date}\"]\n[Round \"1\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n"
        + $"[Result \"{result}\"]\n[WhiteElo \"2210\"]\n[BlackElo \"2105\"]\n"
        + (whiteFide is null ? "" : $"[WhiteFideId \"{whiteFide}\"]\n") + (blackFide is null ? "" : $"[BlackFideId \"{blackFide}\"]\n")
        + "\n" + moves + " " + result + "\n\n";

    /// <summary>Huber (990001) mit drei Brettpartien, dazu sein Namens-Zwilling ohne FIDE-ID mit einer.</summary>
    private async Task SeedHuberAsync()
    {
        var pgn = Game("Huber, Franz", "Mair, Josef", Najdorf, "1-0", "2024.05.17", "990001", "990002")
            + Game("Gruber, Karl", "Huber, Franz", Nimzo, "0-1", "2023.03.01", blackFide: "990001")
            + Game("Huber, Franz", "Gruber, Karl", Spanish, "1/2-1/2", "2022.??.??", "990001")
            + Game("Huber, Franz", "Pichler, Anna", Caro, "1-0", "2021.06.01", "990001")
            + Game("Huber, Franz", "Mair, Josef", English, "1-0", "2010.01.01", blackFide: "990002");     // Zwilling ohne FIDE-ID
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
    }

    private PrepCardService Cards(int limit = PrepCardService.DefaultLimit, int max = PrepCardService.DefaultMax) =>
        new(_db, _cache, new LeagueService(_db, LeagueModel.FromEmbedded(), NullLogger<LeagueService>.Instance), limit, max);

    private Task<PrepPlayer> Player(string fide) => _db.PrepPlayers.SingleAsync(p => p.FideId == fide);

    private static readonly LeagueProfileStore.TreeFilter Board = LeagueProfileStore.TreeFilter.Default;

    // ── Suche ──────────────────────────────────────────────────────────────────────────────────

    private async Task<List<PrepPlayerSearch.Hit>> Search(string q, int take = 25) => await new PrepPlayerSearch(_db).SearchAsync(q, take, default);

    [Fact]
    public async Task Search_SurnamePrefix_MostGamesFirst()
    {
        await SeedHuberAsync();
        var hits = await Search("hub");
        Assert.Equal(new[] { "990001", null }, hits.Select(h => h.FideId));   // FIDE-Huber 4 Partien, Zwilling 1
        Assert.Equal(4, hits[0].Games);
        Assert.Equal((short)2021, hits[0].FirstYear);
        Assert.Equal((short)2024, hits[0].LastYear);
    }

    [Theory]
    [InlineData("Huber, Franz")]
    [InlineData("Huber, F")]
    [InlineData("Franz Huber")]
    [InlineData("Huber Franz")]
    [InlineData("HUBER")]
    [InlineData("FM Huber, Franz")]
    public async Task Search_NameForms_FindHuber(string q)
    {
        await SeedHuberAsync();
        Assert.Contains(await Search(q), h => h.FideId == "990001");
    }

    [Fact]
    public async Task Search_WrongFirstName_NoHit()
    {
        await SeedHuberAsync();
        Assert.Empty(await Search("Huber, Josef"));
        Assert.Empty(await Search("Josef Huber"));
    }

    [Fact]
    public async Task Search_Umlauts_BothWays()
    {
        // Lumbra schreibt „Höcher" (Schlüssel „hocher"), die Megabase „Hoecher".
        var pgn = Game("Höcher, Michael", "Mair, Josef", Najdorf, "1-0", "2020.01.01")
            + Game("Hoecher, Martin", "Mair, Josef", Nimzo, "1-0", "2020.01.02");
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Lumbra, 0, 0, pgn, default);

        Assert.Equal(new[] { "Höcher, Michael", "Hoecher, Martin" }.OrderBy(x => x), (await Search("Höcher")).Select(h => h.Name).OrderBy(x => x));
        Assert.Equal(new[] { "Höcher, Michael", "Hoecher, Martin" }.OrderBy(x => x), (await Search("Hoecher")).Select(h => h.Name).OrderBy(x => x));
        Assert.Equal("Höcher, Michael", Assert.Single(await Search("Hoecher, Mi")).Name);
    }

    [Fact]
    public async Task Search_ReverseSpellingOnly_RanksLast()
    {
        // „Michael" fragt auch „michal" (Rückschreibweise) — der Treffer nur darüber steht hinten, auch mit mehr Partien.
        var pgn = Game("Michal, Jan", "Mair, Josef", Najdorf, "1-0", "2020.01.01") + Game("Michal, Jan", "Mair, Josef", Nimzo, "1-0", "2020.01.02")
            + Game("Michael, Peter", "Mair, Josef", Spanish, "1-0", "2020.01.03");
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Lumbra, 0, 0, pgn, default);
        Assert.Equal(new[] { "Michael, Peter", "Michal, Jan" }, (await Search("Michael")).Select(h => h.Name));
    }

    [Fact]
    public async Task Search_FideId_AndTooShort()
    {
        await SeedHuberAsync();
        Assert.Equal("Huber, Franz", Assert.Single(await Search("990001")).Name);
        Assert.Empty(await Search("h"));
        Assert.Empty(await Search("  "));
        Assert.Empty(await Search("%"));
    }

    [Fact]
    public void Search_Prefixes_PreciseBeforeLoose()
    {
        var p = PrepPlayerSearch.Parse("Magnus Carlsen")!;
        var (precise, loose) = PrepPlayerSearch.Prefixes(p);
        Assert.Contains("carlsen, magnus", precise);
        Assert.Contains("magnus, carlsen", precise);
        Assert.Contains("magnus carlsen", precise);
        Assert.Equal(new[] { "magnus", "carlsen" }, loose);
        Assert.Equal("hocher", PrepPlayerSearch.Reverse("hoecher"));
        Assert.Null(PrepPlayerSearch.Reverse("huber"));
        Assert.Equal("a\\%b\\_c\\\\", PrepPlayerSearch.Escape("a%b_c\\"));
    }

    // ── Karte ──────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Card_WithoutFide_ProfileRecentNoAccounts()
    {
        await SeedHuberAsync();
        var gruber = await _db.PrepPlayers.SingleAsync(p => p.NameKey == "gruber, karl");
        var cards = Cards();
        var l = (await cards.LoadAsync(gruber.Id, false, false, default))!;
        var c = await cards.CardAsync(l, false, default);

        Assert.Equal(gruber.Id, c["id"]!.GetValue<int>());
        Assert.Null(c["fide"]);
        Assert.Equal(2, c["n"]!.GetValue<int>());
        Assert.Equal(1, c["white"]!["n"]!.GetValue<int>());            // Nimzo mit Weiß
        Assert.Equal("d4", c["white"]!["first"]![0]![0]!.GetValue<string>());
        Assert.Equal(1, c["black_e4"]!["n"]!.GetValue<int>());         // Spanisch mit Schwarz
        Assert.Equal(new[] { "2023.03.01", "2022.??.??" }, c["recent"]!.AsArray().Select(r => r!["date"]!.GetValue<string>()));
        Assert.Equal("Huber, Franz", c["recent"]![0]!["vs"]!.GetValue<string>());
        Assert.Equal(0.0, c["recent"]![0]!["score"]!.GetValue<double>());
        Assert.Empty(c["accounts"]!.AsArray());
        Assert.Null(c["twin"]);
        Assert.False(c["limited"]!.GetValue<bool>());
        Assert.Equal(2, c["src"]!["Mega"]!.GetValue<int>());            // beide Partien aus der Megabase
    }

    [Fact]
    public async Task Card_UnknownId_Null()
    {
        Assert.Null(await Cards().LoadAsync(999_999, false, false, default));
    }

    [Fact]
    public async Task Tree_CountsScoresAndPrefix()
    {
        await SeedHuberAsync();
        var huber = await Player("990001");
        var cards = Cards();
        var l = (await cards.LoadAsync(huber.Id, false, false, default))!;

        var root = await cards.TreeAsync(l, "w", null, Board, default);
        Assert.Equal(3, root["total"]!.GetValue<int>());
        var moves = root["moves"]!.AsArray();
        Assert.Equal("e4", moves[0]!["san"]!.GetValue<string>());
        Assert.Equal(3, moves[0]!["n"]!.GetValue<int>());
        Assert.Equal(83, moves[0]!["score"]!.GetValue<int>());            // 1 + 0,5 + 1 aus 3
        Assert.Equal("2024", moves[0]!["last"]!.GetValue<string>());

        var e4 = await cards.TreeAsync(l, "w", "e4", Board, default);
        Assert.Equal(new[] { "c5", "e5", "c6" }.OrderBy(x => x), e4["moves"]!.AsArray().Select(m => m!["san"]!.GetValue<string>()).OrderBy(x => x));

        var black = await cards.TreeAsync(l, "s", "d4 Nf6", Board, default);
        Assert.Equal("c4", Assert.Single(black["moves"]!.AsArray())!["san"]!.GetValue<string>());
        Assert.Equal(100, black["moves"]![0]!["score"]!.GetValue<int>());

        var full = await cards.TreeAsync(l, "s", "d4 Nf6 c4 e6 Nc3 Bb4", Board, default);
        Assert.Equal(1, full["ended"]!.GetValue<int>());
    }

    /// <summary>Meldung 29.11.: Er mit Weiß, nach 1.d4 d5 2.c4 e6 3.Nf3 Nf6 4.g3 stand eine Partie mit …Bb4+ von 2025, über
    /// 1.d4 d5 2.Nf3 Nf6 3.c4 e6 4.g3 eine andere von 2013 — der Baum zählte je Zugfolge. Jetzt beide Wege, beide Partien.</summary>
    [Fact]
    public async Task Tree_Transposition_CountsEveryGameReachingThePosition()
    {
        var pgn = Game("Huber, Franz", "Mair, Josef", "1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3 Bb4+ 5. Bd2 Be7", "1-0", "2025.03.01", "990001")
            + Game("Huber, Franz", "Gruber, Karl", "1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3 dxc4 5. Bg2 a6", "1/2-1/2", "2024.03.01", "990001")
            + Game("Huber, Franz", "Pichler, Anna", "1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3 Be7 5. Bg2 O-O", "1-0", "2023.03.01", "990001")
            + Game("Huber, Franz", "Moser, Eva", "1. d4 d5 2. Nf3 Nf6 3. c4 e6 4. g3 Bb4+ 5. Bd2 Bxd2+", "0-1", "2013.03.01", "990001")
            + Game("Huber, Franz", "Moser, Eva", "1. d4 d5 2. Nf3 Nf6 3. c4 c6 4. g3 Bf5", "1-0", "2012.03.01", "990001");
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;

        foreach (var line in new[] { "d4 d5 c4 e6 Nf3 Nf6 g3", "d4 d5 Nf3 Nf6 c4 e6 g3" })
        {
            var t = await cards.TreeAsync(l, "w", line, Board, default);
            Assert.Equal(4, t["total"]!.GetValue<int>());
            Assert.Equal(line, t["line"]!.GetValue<string>());
            var moves = t["moves"]!.AsArray();
            var bb4 = moves[0]!;
            Assert.Equal("Bb4", bb4["san"]!.GetValue<string>());
            Assert.Equal(2, bb4["n"]!.GetValue<int>());                    // 2025 UND 2013
            Assert.Equal(50, bb4["score"]!.GetValue<int>());
            Assert.Equal("2025", bb4["last"]!.GetValue<string>());
            Assert.Equal(new[] { "Bb4", "Be7", "dxc4" }, moves.Select(m => m!["san"]!.GetValue<string>()).OrderBy(x => x, StringComparer.Ordinal));
        }
    }

    [Fact]
    public async Task Tree_WinsDrawsLosses_AndEmptyBeyondTheDepthLimit()
    {
        await SeedHuberAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        var e4 = (await cards.TreeAsync(l, "w", null, Board, default))["moves"]!.AsArray()[0]!;
        Assert.Equal((2, 1, 0), (e4["w"]!.GetValue<int>(), e4["d"]!.GetValue<int>(), e4["l"]!.GetValue<int>()));

        // Springer hin und her: beim 31. Halbzug wäre die Antwort sonst die der Stellung davor
        var line = Enumerable.Range(0, 31).Select(i => (i % 4) switch { 0 => "Nf3", 1 => "Nf6", 2 => "Ng1", _ => "Ng8" }).ToList();
        Assert.Null((await cards.TreeAsync(l, "w", string.Join(' ', line.Take(29)), Board, default))["tooDeep"]);
        var deep = await cards.TreeAsync(l, "w", string.Join(' ', line), Board, default);
        Assert.True(deep["tooDeep"]!.GetValue<bool>());
        Assert.Equal(0, deep["total"]!.GetValue<int>());
        Assert.Empty(deep["moves"]!.AsArray());
    }

    /// <summary>Genau am 30. Halbzug zählt die Partie noch, ihre Fortsetzung nicht mehr — das muss die Antwort sagen.</summary>
    [Fact]
    public async Task Tree_AtTheDepthLimit_TotalButTooDeep()
    {
        var line = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 Nbd2 Bb7 Bc2 Re8 Nf1 Bf8 Ng3 g6 a4 c5 d5".Split(' ');
        var text = string.Join(' ', line.Select((san, i) => i % 2 == 0 ? $"{i / 2 + 1}. {san}" : san));
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0,
            Game("Huber, Franz", "Mair, Josef", text, "1-0", "2024.01.01", "990001"), default);
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);

        var before = await cards.TreeAsync(l, "w", string.Join(' ', line.Take(29)), Board, default);
        Assert.Null(before["tooDeep"]);
        Assert.Equal("c5", Assert.Single(before["moves"]!.AsArray())!["san"]!.GetValue<string>());
        var at = await cards.TreeAsync(l, "w", string.Join(' ', line.Take(30)), Board, default);
        Assert.Equal(1, at["total"]!.GetValue<int>());
        Assert.Empty(at["moves"]!.AsArray());
        Assert.True(at["tooDeep"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Tree_YearsFilter_DropsOlderGames()
    {
        await SeedHuberAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        var since = DateTime.UtcNow.Year - 2024 + 1;    // nur ab 2024
        var t = await cards.TreeAsync(l, "w", null, LeagueProfileStore.TreeFilter.Parse("board", null, since, false), default);
        Assert.Equal(1, t["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task Limit_YoungestOnly_AllOnRequest()
    {
        await SeedHuberAsync();
        var huber = await Player("990001");
        var cards = Cards(limit: 2);
        var l = (await cards.LoadAsync(huber.Id, false, false, default))!;
        Assert.True(l.Limited);
        Assert.Equal(2, l.PrepLoaded);
        Assert.Equal(4, l.PrepTotal);
        Assert.Equal(new[] { 20240517, 20230301 }, l.Games.Select(g => g.PlayedOn!.Value));
        var c = await cards.CardAsync(l, false, default);
        Assert.Equal("2023.03.01", c["since"]!.GetValue<string>());
        Assert.Equal(2, c["limit"]!.GetValue<int>());
        Assert.Equal(PrepCardService.DefaultMax, c["max"]!.GetValue<int>());

        var all = (await cards.LoadAsync(huber.Id, true, false, default))!;
        Assert.False(all.Limited);
        Assert.Equal(4, all.PrepLoaded);
        Assert.Equal(PrepCardService.DefaultMax, (await cards.CardAsync(all, false, default))["limit"]!.GetValue<int>());
    }

    /// <summary>Wunsch 29.11.: „Alle laden" ist die Vorgabe — ohne <c>all</c> kommen alle bis zur Obergrenze (Shengelia: 1533
    /// statt der jüngsten 500 ab 2016).</summary>
    [Fact]
    public async Task Limit_DefaultLoadsAllUpToMax()
    {
        Assert.Equal(PrepCardService.DefaultMax, PrepCardService.DefaultLimit);
        await SeedHuberAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        Assert.False(l.Limited);
        Assert.Equal(4, l.PrepLoaded);
        var c = await cards.CardAsync(l, false, default);
        Assert.Equal(PrepCardService.DefaultMax, c["limit"]!.GetValue<int>());
        Assert.False(c["limited"]!.GetValue<bool>());
    }

    /// <summary>1.051.0 (Wunsch 2026-11-29): Zeitraum statt harter Grenze — mit <c>years</c> ALLE Partien des Zeitraums, auch über
    /// die Vorgabe-Grenze hinaus; ältere nicht; „alle Jahre“ (ohne <c>years</c>, mit <c>all</c>) wirklich alle.</summary>
    [Fact]
    public async Task Load_Years_AllGamesOfThePeriod_NotTheYoungestOnly()
    {
        await SeedHuberAsync();
        var huber = await Player("990001");
        var cards = Cards(limit: 1);
        var years = DateTime.UtcNow.Year - 2022;                        // erstes Jahr des Zeitraums: 2022
        Assert.Equal(2022, PrepCardService.FirstYear(years));
        var l = (await cards.LoadAsync(huber.Id, false, false, default, years))!;
        Assert.False(l.Limited);                                        // die Grenze 1 gilt im Zeitraum nicht
        Assert.Equal(new[] { 20240517, 20230301, 20220000 }, l.Games.Select(g => g.PlayedOn!.Value));
        var c = await cards.CardAsync(l, false, default);
        Assert.Equal(years, c["period"]!.GetValue<int>());
        Assert.Equal("2022", c["years"]![0]!.GetValue<string>());          // die Spanne des Profils bleibt
        Assert.Equal(3, c["n"]!.GetValue<int>());
        Assert.DoesNotContain("2021.06.01", await cards.PgnAsync(l, default));   // Download = der Zeitraum

        var all = (await cards.LoadAsync(huber.Id, true, false, default))!;
        Assert.Equal(4, all.Games.Count);                               // alle Jahre: auch 2021
        Assert.Null((await cards.CardAsync(all, false, default))["period"]);
    }

    [Fact]
    public async Task Limit_AllCappedAtMax()
    {
        // „alle“ hat eine Obergrenze — die größten Spieler lägen kalt sonst über den 60 s von nginx.
        await SeedHuberAsync();
        var cards = Cards(limit: 1, max: 3);
        var all = (await cards.LoadAsync((await Player("990001")).Id, true, false, default))!;
        Assert.True(all.Limited);
        Assert.Equal(3, all.PrepLoaded);
        Assert.Equal(20220000, all.Since);
        Assert.Equal(1, (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!.PrepLoaded);
    }

    [Theory]
    [InlineData(null, PrepCardService.DefaultLimit)]
    [InlineData("4000", 4000)]
    [InlineData("5", 100)]
    [InlineData("viele", PrepCardService.DefaultLimit)]
    public void Limit_FromConfig_Clamped(string? value, int expected)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { [PrepCardService.LimitKey] = value }).Build();
        Assert.Equal(expected, PrepCardService.LimitFrom(config));
        Assert.Equal(PrepCardService.DefaultMax, PrepCardService.MaxFrom(config));
        var max = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { [PrepCardService.MaxKey] = "8000" }).Build();
        Assert.Equal(8000, PrepCardService.MaxFrom(max));
    }

    [Fact]
    public async Task Twin_OfferedNotIncluded_IncludedOnRequest()
    {
        await SeedHuberAsync();
        var huber = await Player("990001");
        var cards = Cards();
        var plain = await cards.CardAsync((await cards.LoadAsync(huber.Id, false, false, default))!, false, default);
        Assert.Equal(4, plain["n"]!.GetValue<int>());
        Assert.Equal(1, plain["twin"]!["games"]!.GetValue<int>());
        Assert.False(plain["twinIncluded"]!.GetValue<bool>());

        var with = await cards.CardAsync((await cards.LoadAsync(huber.Id, false, true, default))!, false, default);
        Assert.Equal(5, with["n"]!.GetValue<int>());
        Assert.True(with["twinIncluded"]!.GetValue<bool>());
        Assert.Contains("c4", with["white"]!["first"]!.AsArray().Select(f => f![0]!.GetValue<string>()));
    }

    [Fact]
    public async Task Twin_TwoFidePlayersSameName_NotOffered()
    {
        await SeedHuberAsync();
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Lumbra, 0, 0,
            Game("Huber, Franz", "Mair, Josef", Caro, "0-1", "1999.01.01", "990009"), default);
        var cards = Cards();
        Assert.Null((await cards.LoadAsync((await Player("990001")).Id, false, true, default))!.Twin);
        Assert.Null((await cards.LoadAsync((await Player("990009")).Id, false, true, default))!.Twin);
    }

    [Theory]
    [InlineData(20, true)]     // genau das Zwanzigfache
    [InlineData(19, false)]
    public async Task Twin_OtherFidePlayerWithFewGames_OfferedOnlyToTheDominantOne(int games, bool offered)
    {
        await SeedHuberAsync();
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Lumbra, 0, 0,
            Game("Huber, Franz", "Mair, Josef", Caro, "0-1", "1999.01.01", "990009"), default);
        var main = await Player("990001");
        main.Games = games;
        await _db.SaveChangesAsync();
        var cards = Cards();
        Assert.Equal(offered, (await cards.LoadAsync(main.Id, false, false, default))!.Twin is not null);
        Assert.Null((await cards.LoadAsync((await Player("990009")).Id, false, false, default))!.Twin);   // der Kleine nie
    }

    [Fact]
    public async Task Twin_NotForPlayerWithoutFide()
    {
        await SeedHuberAsync();
        var twin = await _db.PrepPlayers.SingleAsync(p => p.NameKey == "huber, franz" && p.FideId == null);
        Assert.Null((await Cards().LoadAsync(twin.Id, false, true, default))!.Twin);
    }

    // ── Quellen von LeagueHub ──────────────────────────────────────────────────────────────────

    /// <summary>Liga-Karte von Huber: eine Dublette (gleiches Jahr + Züge), eine Abschrift mit falschem Datum und fehlenden
    /// letzten Zügen, eine eigene chess-results-Partie, eine Vereinspartie.</summary>
    private async Task SeedLeagueAsync()
    {
        // die Abschrift: falsches Jahr, die letzten zwei Halbzüge fehlen — die ersten 20 stimmen
        var caroShort = "1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 8. h5 Bh7 9. Bd3 Bxd3 10. Qxd3 e6 11. Bd2 Ngf6";
        _db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile
        {
            FideId = "990001", Name = "Huber, Franz", ProfileJson = "{\"fide\":\"990001\",\"n\":3}",
            Pgn = Game("Huber, Franz", "Mair, Josef", Najdorf, "1-0", "2024.05.17")
                  + Game("Huber, Franz", "Pichler, A.", caroShort, "1-0", "2020.06.01")
                  + Game("Huber, Franz", "Moser, Eva", "1. e4 c6 2. d4 d5", "1-0", "2025.02.02"),
        });
        _db.LeagueClubGames.Add(new LeagueClubGame
        {
            Year = 2025, White = "Wolf, Max", Black = "Huber, Franz", BlackFide = "990001", Result = "0-1", Plies = 4,
            Pgn = Game("Wolf, Max", "Huber, Franz", "1. b3 e5 2. Bb2 Nc6", "0-1", "2025.03.03", blackFide: "990001"), MovesHash = "x",
        });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task League_Merged_WithoutDuplicates()
    {
        await SeedHuberAsync();
        await SeedLeagueAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        Assert.Equal(6, l.Games.Count);                       // 4 Bestand + chess-results Moser + Verein Wolf
        var c = await cards.CardAsync(l, false, default);
        Assert.Equal(4, c["src"]!["Mega"]!.GetValue<int>());
        Assert.Equal(1, c["src"]!["chess-results"]!.GetValue<int>());
        Assert.Equal(1, c["src"]![LeagueProfileStore.ClubSource]!.GetValue<int>());
        // jüngste zuerst: Verein (2025-03), chess-results (2025-02), dann der Bestand
        Assert.Equal(new[] { "Wolf, Max", "Moser, Eva", "Mair, Josef" }, c["recent"]!.AsArray().Take(3).Select(r => r!["vs"]!.GetValue<string>()));
        var pgn = await cards.PgnAsync(l, default);
        Assert.Equal(6, PgnParser.SplitGames(pgn).Count());
    }

    [Fact]
    public async Task League_Limited_OnlySinceOldestLoaded()
    {
        await SeedHuberAsync();
        await SeedLeagueAsync();
        _db.LeaguePlayerProfiles.Single().Pgn += Game("Huber, Franz", "Alt, Otto", "1. f4 d5", "1-0", "2001.01.01");
        await _db.SaveChangesAsync();
        var l = (await Cards(limit: 2).LoadAsync((await Player("990001")).Id, false, false, default))!;
        Assert.DoesNotContain(l.Games, g => g.League?.Headers["Black"] == "Alt, Otto");
        Assert.Contains(l.Games, g => g.League?.Headers["Black"] == "Moser, Eva");
    }

    // ── Online-Konten (über LeagueHub) ─────────────────────────────────────────────────────────

    private async Task SeedOnlineAsync()
    {
        var sure = new LeagueOnlineAccount { FideId = "990001", Site = "lichess", UserName = "huberfranz", Url = "https://lichess.org/@/huberfranz",
            Confidence = LeagueOnlineAccountService.Sure, GameCount = 2, Evidence = "geheimer Kommentar" };
        var unsure = new LeagueOnlineAccount { FideId = "990001", Site = "chesscom", UserName = "hubi99", Url = "https://www.chess.com/member/hubi99",
            Confidence = LeagueOnlineAccountService.Unsure, GameCount = 1 };
        _db.LeagueOnlineAccounts.AddRange(sure, unsure);
        await _db.SaveChangesAsync();
        var at = new DateTime(DateTime.UtcNow.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        _db.LeagueOnlineGames.AddRange(
            new LeagueOnlineGame { AccountId = sure.Id, FideId = "990001", ExternalId = "a", PlayedAt = at, Speed = "blitz", White = true, Result = "1-0", Line = "d4 d5 c4", Moves = "d4 d5 c4", Plies = 3 },
            new LeagueOnlineGame { AccountId = sure.Id, FideId = "990001", ExternalId = "b", PlayedAt = at, Speed = "bullet", White = true, Result = "0-1", Line = "d4 Nf6", Moves = "d4 Nf6", Plies = 2 },
            new LeagueOnlineGame { AccountId = unsure.Id, FideId = "990001", ExternalId = "c", PlayedAt = at, Speed = "blitz", White = true, Result = "1-0", Line = "g3", Moves = "g3", Plies = 1 });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task Online_FiltersLikeLeague()
    {
        await SeedHuberAsync();
        await SeedOnlineAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;

        var both = await cards.TreeAsync(l, "w", null, LeagueProfileStore.TreeFilter.Parse("both", null, null, onlySure: true), default);
        Assert.Equal(2, both["online"]!.GetValue<int>());              // nur das gesicherte Konto
        Assert.Equal(3, both["board"]!.GetValue<int>());
        Assert.Equal(2, both["moves"]!.AsArray().Single(m => m!["san"]!.GetValue<string>() == "d4")!["n"]!.GetValue<int>());

        var d4 = await cards.TreeAsync(l, "w", "d4", LeagueProfileStore.TreeFilter.Parse("both", null, null, onlySure: true), default);
        Assert.Equal(2, d4["online"]!.GetValue<int>());
        Assert.Equal(new[] { "Nf6", "d5" }, d4["moves"]!.AsArray().Select(m => m!["san"]!.GetValue<string>()).OrderBy(x => x, StringComparer.Ordinal));
        Assert.Equal(0, (await cards.TreeAsync(l, "w", "g3", LeagueProfileStore.TreeFilter.Parse("online", null, null, onlySure: true), default))["total"]!.GetValue<int>());

        var unsure = await cards.TreeAsync(l, "w", null, LeagueProfileStore.TreeFilter.Parse("online", null, null, onlySure: false), default);
        Assert.Equal(3, unsure["online"]!.GetValue<int>());
        Assert.Equal(0, unsure["board"]!.GetValue<int>());

        var blitz = await cards.ProfileAsync(l, LeagueProfileStore.TreeFilter.Parse("online", "blitz", null, onlySure: true), default);
        Assert.Equal(1, blitz["n"]!.GetValue<int>());

        // Verwalter (prep.manage): wie für LeagueHub-Leser — auch das unsichere Konto, mit Kommentar.
        var manager = await cards.CardAsync(l, true, default);
        Assert.Equal(2, manager["accounts"]!.AsArray().Count);
        Assert.Equal("geheimer Kommentar", manager["accounts"]![0]!["comment"]!.GetValue<string>());
        Assert.Equal(3, manager["online"]!.GetValue<int>());
        Assert.Equal(1, manager["onlineUnsure"]!.GetValue<int>());

        // Leser (nur prep.view): wie über einen Teilen-Link — nur das gesicherte Konto, kein Kommentar, keine Notizen.
        var viewer = await cards.CardAsync(l, false, default);
        var acc = Assert.Single(viewer["accounts"]!.AsArray())!;
        Assert.Equal("huberfranz", acc["user"]!.GetValue<string>());
        Assert.Null(acc["comment"]);
        Assert.DoesNotContain("hubi99", viewer.ToJsonString());
        Assert.DoesNotContain("geheimer", viewer.ToJsonString());
        Assert.Equal(2, viewer["online"]!.GetValue<int>());
        Assert.Equal(0, viewer["onlineUnsure"]!.GetValue<int>());
    }

    [Fact]
    public async Task Online_MinorsAccount_NeverLeaves()
    {
        await SeedHuberAsync();
        await SeedOnlineAsync();
        _db.LeagueAccountScans.Add(new LeagueAccountScan { FideId = "990001", BirthYear = DateTime.UtcNow.Year - 12, ScannedAt = DateTime.UtcNow, Version = 1 });
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        var json = (await cards.CardAsync(l, false, default)).ToJsonString()
                   + (await cards.CardAsync(l, true, default)).ToJsonString()
                   + (await cards.TreeAsync(l, "w", null, LeagueProfileStore.TreeFilter.Parse("both", null, null, false), default)).ToJsonString()
                   + (await cards.ProfileAsync(l, LeagueProfileStore.TreeFilter.Parse("both", null, null, false), default)).ToJsonString()
                   + (await cards.RecentAsync(l, null, default)).ToJsonString()
                   + await cards.PgnAsync(l, default);
        foreach (var secret in new[] { "huberfranz", "hubi99", "lichess", "chesscom", "geheimer" })
            Assert.DoesNotContain(secret, json, StringComparison.OrdinalIgnoreCase);
        // Verwalter: nur, DASS es Konten gibt; Leser: gar keins (wie über einen Teilen-Link).
        var accounts = (await cards.CardAsync(l, true, default))["accounts"]!.AsArray();
        Assert.Equal(2, accounts.Count);
        Assert.All(accounts, a => Assert.True(a!["hidden"]!.GetValue<bool>()));
        Assert.Empty((await cards.CardAsync(l, false, default))["accounts"]!.AsArray());
    }

    // ── Partien zur Stellung ───────────────────────────────────────────────────────────────────

    private static readonly LeagueProfileStore.TreeFilter Both = LeagueProfileStore.TreeFilter.Parse("both", null, null, onlySure: true);

    private async Task<PrepCardService.Loaded> LoadedHuberAsync(PrepCardService cards) =>
        (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;

    private static List<JsonNode> Listed(JsonObject answer) => answer["games"]!.AsArray().Select(g => g!).ToList();

    private static string Text(JsonNode game, string field) => game[field]!.GetValue<string>();

    [Fact]
    public async Task TreeGames_TotalEqualsTheTreesTotal_SameParameters()
    {
        await SeedHuberAsync();
        await SeedLeagueAsync();
        await SeedOnlineAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);
        var filters = new[]
        {
            Board, Both, LeagueProfileStore.TreeFilter.Parse("online", null, null, onlySure: false),
            LeagueProfileStore.TreeFilter.Parse("both", "blitz", DateTime.UtcNow.Year - 2024 + 1, onlySure: true),
        };
        foreach (var filter in filters)
            foreach (var (color, line) in new[] { ("w", ""), ("w", "d4"), ("w", "e4 c5"), ("s", ""), ("b", "d4 Nf6"), ("w", "a4"), ("w", "e4 Zz9") })
            {
                var total = (await cards.TreeAsync(l, color, line, filter, default))["total"]!.GetValue<int>();
                var listed = await cards.TreeGamesAsync(l, color, line, filter, 0, 50, default);
                Assert.Equal(total, listed["total"]!.GetValue<int>());
                Assert.Equal(total, Listed(listed).Count);
            }
    }

    [Fact]
    public async Task TreeGames_Transposition_PlyFromEachGame_HeadOfTheAnswer()
    {
        var pgn = Game("Huber, Franz", "Mair, Josef", "1. e4 e5 2. Nf3", "1-0", "2024.01.01", "990001")
            + Game("Huber, Franz", "Gruber, Karl", "1. e3 e6 2. e4 e5 3. Nf3", "0-1", "2023.01.01", "990001");
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);

        var t = await cards.TreeGamesAsync(l, "w", "e4 e5", Board, 0, 20, default);
        Assert.Equal((l.Player.Id, "990001", "Huber, Franz"), (t["id"]!.GetValue<int>(), Text(t, "fide"), Text(t, "name")));
        Assert.Equal(("w", "e4 e5", 2, 0), (Text(t, "color"), Text(t, "line"), t["total"]!.GetValue<int>(), t["skip"]!.GetValue<int>()));
        Assert.Null(t["tooDeep"]);
        var games = Listed(t);
        Assert.Equal(new[] { 2, 4 }, games.Select(g => g["ply"]!.GetValue<int>()));
        var first = games[0];
        Assert.Equal(("2024.01.01", "Open Schwaz", "Mair, Josef", "2105", "w"),
            (Text(first, "date"), Text(first, "event"), Text(first, "vs"), Text(first, "vs_elo"), Text(first, "color")));
        Assert.Equal((1.0, "1.e4 e5 2.Nf3", "1-0"), (first["score"]!.GetValue<double>(), Text(first, "opening"), Text(first, "result")));
        Assert.False(first["online"]!.GetValue<bool>());
        Assert.False(first["partial"]!.GetValue<bool>());
        Assert.StartsWith("p", Text(first, "key"));
        Assert.Contains("[White \"Huber, Franz\"]", Text(first, "pgn"));
        Assert.EndsWith("1. e4 e5 2. Nf3 1-0\n", Text(first, "pgn"));
    }

    [Fact]
    public async Task TreeGames_PositionReachedTwice_ListedOnceWithTheFirstPly()
    {
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0,
            Game("Huber, Franz", "Mair, Josef", "1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 e6", "1-0", "2024.01.01", "990001"), default);
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);
        Assert.Equal(1, Assert.Single(Listed(await cards.TreeGamesAsync(l, "w", "Nf3", Board, 0, 20, default)))["ply"]!.GetValue<int>());
        Assert.Equal(0, Assert.Single(Listed(await cards.TreeGamesAsync(l, "w", null, Board, 0, 20, default)))["ply"]!.GetValue<int>());
    }

    [Fact]
    public async Task TreeGames_Pages_NoGapNoDuplicate_NewestFirst_UndatedLast()
    {
        await SeedHuberAsync();
        await SeedLeagueAsync();
        await SeedOnlineAsync();
        // ohne Datum ans Ende; zwei Online-Partien am Tag der Brettpartie vom 2024.05.17
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 1, 5000,
            Game("Huber, Franz", "Alt, Otto", "1. f4 d5", "1-0", "????.??.??", "990001"), default);
        var account = await _db.LeagueOnlineAccounts.SingleAsync(a => a.UserName == "huberfranz");
        var day = new DateTime(2024, 5, 17, 12, 0, 0, DateTimeKind.Utc);
        var older = new LeagueOnlineGame { AccountId = account.Id, FideId = "990001", ExternalId = "d", PlayedAt = day.AddHours(3), Speed = "blitz",
            White = true, Result = "1-0", Line = "e4", Moves = "e4", Plies = 1 };
        var newer = new LeagueOnlineGame { AccountId = account.Id, FideId = "990001", ExternalId = "e", PlayedAt = day, Speed = "blitz",
            White = true, Result = "1-0", Line = "e4", Moves = "e4", Plies = 1 };
        _db.LeagueOnlineGames.Add(older);
        await _db.SaveChangesAsync();
        _db.LeagueOnlineGames.Add(newer);
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);

        var all = Listed(await cards.TreeGamesAsync(l, "w", null, Both, 0, 50, default));
        var keys = all.Select(g => Text(g, "key")).ToList();
        Assert.Equal(keys.Count, keys.Distinct().Count());
        var dates = all.Select(g => Text(g, "date")).ToList();
        Assert.Equal("????.??.??", dates[^1]);
        Assert.Equal(dates.SkipLast(1).Select(d => d.Replace("??", "00")).OrderByDescending(d => d, StringComparer.Ordinal),
            dates.SkipLast(1).Select(d => d.Replace("??", "00")));
        // gleicher Tag: erst die Brettpartie, dann online nach Id absteigend
        var sameDay = all.Where(g => Text(g, "date") == "2024.05.17").Select(g => Text(g, "key")).ToList();
        Assert.Equal(3, sameDay.Count);
        Assert.StartsWith("p", sameDay[0]);
        Assert.Equal(new[] { $"o{newer.Id}", $"o{older.Id}" }, sameDay.Skip(1));
        // die chess-results-Partie hat keine Id, ihr Schlüssel ist eine Prüfsumme
        var league = Assert.Single(all, g => Text(g, "vs") == "Moser, Eva");
        Assert.Matches("^l[0-9a-f]{16}$", Text(league, "key"));
        Assert.StartsWith("[", Text(league, "pgn"));

        var paged = new List<string>();
        for (var skip = 0; skip < all.Count + 2; skip += 2)
        {
            var page = await cards.TreeGamesAsync(l, "w", null, Both, skip, 2, default);
            Assert.Equal((all.Count, skip), (page["total"]!.GetValue<int>(), page["skip"]!.GetValue<int>()));
            paged.AddRange(Listed(page).Select(g => Text(g, "key")));
        }
        Assert.Equal(keys, paged);
    }

    [Fact]
    public async Task TreeGames_PartialGame_ListedWithoutPgn()
    {
        await SeedHuberAsync();
        _db.LeagueGames.Add(new LeagueGame { Tnr = 7, Round = 1, MatchNo = 1, Board = 1, HomeTeam = "Testdorf", AwayTeam = "Musterau",
            HomePlayer = "Huber, Franz", HomeFide = "990001", AwayPlayer = "Zauner, Paul", AwayFide = "990007", HomeColor = "w", Result = "1 - 0" });
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 7, Round = 1, Date = new DateOnly(2025, 1, 12) });
        _db.LeagueGameMoves.Add(new LeagueGameMove { Tnr = 7, Round = 1, MatchNo = 1, Board = 1, Moves = "e4 c5", ClubId = 1 });
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);

        var games = Listed(await cards.TreeGamesAsync(l, "w", "e4 c5", Board, 0, 20, default));
        var partial = games[0];
        Assert.Equal(("2025.01.12", "Zauner, Paul", 2), (Text(partial, "date"), Text(partial, "vs"), partial["ply"]!.GetValue<int>()));
        Assert.True(partial["partial"]!.GetValue<bool>());
        Assert.Null(partial["pgn"]);
        Assert.StartsWith("l", Text(partial, "key"));

        // Eine neuere Partie davor ändert den Schlüssel nicht
        _db.LeagueGames.Add(new LeagueGame { Tnr = 7, Round = 2, MatchNo = 1, Board = 1, HomeTeam = "Testdorf", AwayTeam = "Musterau",
            HomePlayer = "Huber, Franz", HomeFide = "990001", AwayPlayer = "Zauner, Paul", AwayFide = "990007", HomeColor = "w", Result = "1 - 0" });
        _db.LeagueRounds.Add(new LeagueRound { Tnr = 7, Round = 2, Date = new DateOnly(2025, 2, 12) });
        _db.LeagueGameMoves.Add(new LeagueGameMove { Tnr = 7, Round = 2, MatchNo = 1, Board = 1, Moves = "e4 c5", ClubId = 1 });
        await _db.SaveChangesAsync();
        _cache.Clear();
        var later = Listed(await cards.TreeGamesAsync(await LoadedHuberAsync(cards), "w", "e4 c5", Board, 0, 20, default));
        Assert.Equal(games.Count + 1, later.Count);
        Assert.Equal("2025.01.12", Text(Assert.Single(later, g => Text(g, "key") == Text(partial, "key")), "date"));
        Assert.All(games.Skip(1), g => Assert.False(g["partial"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task TreeGames_OnlineGame_SiteAsEvent_PgnFromItsMoves()
    {
        await SeedHuberAsync();
        await SeedOnlineAsync();
        var account = await _db.LeagueOnlineAccounts.SingleAsync(a => a.UserName == "huberfranz");
        var other = new LeagueOnlineAccount { FideId = "990001", Site = LeagueOnlineSites.ChessCom, UserName = "franz_h", Url = "https://www.chess.com/member/franz_h",
            Confidence = LeagueOnlineAccountService.Sure, GameCount = 1 };
        _db.LeagueOnlineAccounts.Add(other);
        await _db.SaveChangesAsync();
        var white = await _db.LeagueOnlineGames.SingleAsync(g => g.AccountId == account.Id && g.ExternalId == "a");
        white.Opponent = "gegner_eins";
        white.OpponentRating = 1890;
        white.PlayerRating = 2011;
        var black = new LeagueOnlineGame { AccountId = other.Id, FideId = "990001", ExternalId = "z", PlayedAt = new DateTime(2025, 2, 3, 0, 0, 0, DateTimeKind.Utc),
            Speed = "rapid", White = false, Result = "1/2-1/2", Line = "c4 e5", Moves = "c4 e5", Plies = 2 };
        _db.LeagueOnlineGames.Add(black);
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);
        var online = LeagueProfileStore.TreeFilter.Parse("online", null, null, onlySure: true);

        var game = Assert.Single(Listed(await cards.TreeGamesAsync(l, "w", "d4 d5", online, 0, 20, default)));
        var year = DateTime.UtcNow.Year;
        Assert.Equal(($"o{white.Id}", "Lichess", $"{year}.01.01"), (Text(game, "key"), Text(game, "event"), Text(game, "date")));
        Assert.Equal(("gegner_eins", "1890", "1-0", "1.d4 d5 2.c4"), (Text(game, "vs"), Text(game, "vs_elo"), Text(game, "result"), Text(game, "opening")));
        Assert.True(game["online"]!.GetValue<bool>());
        Assert.False(game["partial"]!.GetValue<bool>());
        Assert.Equal(2, game["ply"]!.GetValue<int>());
        var (h, moves) = Assert.Single(PgnParser.SplitGames(Text(game, "pgn")));
        Assert.Equal(("Lichess", $"{year}.01.01", "Huber, Franz", "gegner_eins", "1-0", "2011", "1890"),
            (h["Event"], h["Date"], h["White"], h["Black"], h["Result"], h["WhiteElo"], h["BlackElo"]));
        Assert.Equal("d4 d5 c4", string.Join(' ', PgnParser.ExtractMainlineSans(moves)));

        var asBlack = Assert.Single(Listed(await cards.TreeGamesAsync(l, "s", "c4", online, 0, 20, default)));
        Assert.Equal(("chess.com", "?", "", "s", 0.5), (Text(asBlack, "event"), Text(asBlack, "vs"), Text(asBlack, "vs_elo"), Text(asBlack, "color"),
            asBlack["score"]!.GetValue<double>()));
        var head = Assert.Single(PgnParser.SplitGames(Text(asBlack, "pgn"))).Headers;
        Assert.Equal(("chess.com", "?", "Huber, Franz"), (head["Event"], head["White"], head["Black"]));
        Assert.False(head.ContainsKey("WhiteElo"));
        Assert.False(head.ContainsKey("BlackElo"));
    }

    [Fact]
    public async Task TreeGames_HiddenAccount_CountsButNamesNeitherOpponentNorSite()
    {
        await SeedHuberAsync();
        await SeedOnlineAsync();
        foreach (var g in _db.LeagueOnlineGames) { g.Opponent = "gegner_eins"; g.OpponentRating = 1890; }
        _db.LeagueAccountScans.Add(new LeagueAccountScan { FideId = "990001", BirthYear = DateTime.UtcNow.Year - 12, ScannedAt = DateTime.UtcNow, Version = 1 });
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);
        var filter = LeagueProfileStore.TreeFilter.Parse("both", null, null, onlySure: false);

        var answer = await cards.TreeGamesAsync(l, "w", null, filter, 0, 50, default);
        Assert.Equal((await cards.TreeAsync(l, "w", null, filter, default))["total"]!.GetValue<int>(), answer["total"]!.GetValue<int>());
        var online = Listed(answer).Where(g => g["online"]!.GetValue<bool>()).ToList();
        Assert.Equal(3, online.Count);
        foreach (var g in online)
        {
            Assert.Equal(("", "", ""), (Text(g, "vs"), Text(g, "event"), Text(g, "vs_elo")));
            Assert.Null(g["pgn"]);
        }
        foreach (var secret in new[] { "huberfranz", "hubi99", "lichess", "chesscom", "chess.com", "gegner_eins", "1890" })
            Assert.DoesNotContain(secret, answer.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        // die Brettpartien bleiben, wie sie sind
        Assert.All(Listed(answer).Where(g => !g["online"]!.GetValue<bool>()), g => Assert.NotNull(g["pgn"]));
    }

    /// <summary>Verborgenes Konto: nur das Jahr, ein Schlüssel ohne Id, und auch der Platz in der Liste verrät keinen Tag.</summary>
    [Fact]
    public async Task TreeGames_HiddenAccount_OnlyTheYear_KeyWithoutId()
    {
        await SeedHuberAsync();
        await SeedOnlineAsync();
        var account = await _db.LeagueOnlineAccounts.SingleAsync(a => a.UserName == "huberfranz");
        // rund um die Brettpartie vom 2024.05.17
        foreach (var (month, day) in new[] { (8, 23), (1, 28), (11, 29), (5, 17), (3, 26) })
            _db.LeagueOnlineGames.Add(new LeagueOnlineGame { AccountId = account.Id, FideId = "990001", ExternalId = $"h{month}",
                PlayedAt = new DateTime(2024, month, day, 12, 0, 0, DateTimeKind.Utc), Speed = "blitz", White = true, Result = "1-0", Line = "e4", Moves = "e4", Plies = 1 });
        _db.LeagueAccountScans.Add(new LeagueAccountScan { FideId = "990001", BirthYear = DateTime.UtcNow.Year - 12, ScannedAt = DateTime.UtcNow, Version = 1 });
        await _db.SaveChangesAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);

        var answer = await cards.TreeGamesAsync(l, "w", null, Both, 0, 50, default);
        var all = Listed(answer);
        var of2024 = all.Where(g => Text(g, "date").StartsWith("2024", StringComparison.Ordinal)).ToList();
        Assert.Equal(new[] { "2024.05.17", "2024", "2024", "2024", "2024", "2024" }, of2024.Select(g => Text(g, "date")));
        var hidden = all.Where(g => g["online"]!.GetValue<bool>()).ToList();
        Assert.Equal(7, hidden.Count);
        Assert.All(hidden, g => Assert.Matches("^[0-9]{4}$", Text(g, "date")));
        Assert.All(hidden, g => Assert.Matches("^h[0-9a-f]{16}$", Text(g, "key")));
        Assert.Equal(all.Count, all.Select(g => Text(g, "key")).Distinct().Count());
        // innerhalb des Jahres nach Schlüssel, nicht nach Tag oder Id
        var keys2024 = of2024.Skip(1).Select(g => Text(g, "key")).ToList();
        Assert.Equal(keys2024.OrderBy(k => k, StringComparer.Ordinal), keys2024);
        // keine weiteren Felder als die geprüften: ein neues muss hier bewusst dazu
        Assert.All(hidden, g => Assert.Equal(
            new[] { "color", "date", "event", "key", "online", "opening", "partial", "pgn", "ply", "result", "score", "vs", "vs_elo" },
            g.AsObject().Select(p => p.Key).OrderBy(k => k, StringComparer.Ordinal)));
        foreach (var day in new[] { "08.23", "01.28", "11.29", "03.26", "08-23", "01-28", "11-29", "03-26" })
            Assert.DoesNotContain(day, answer.ToJsonString());
        foreach (var id in await _db.LeagueOnlineGames.Select(g => g.Id).ToListAsync())
            Assert.DoesNotContain($"\"o{id}\"", answer.ToJsonString());

        // Blättern: dieselben Schlüssel in derselben Reihenfolge, ohne Lücke und Dopplung
        var paged = new List<string>();
        for (var skip = 0; skip < all.Count; skip += 3)
            paged.AddRange(Listed(await cards.TreeGamesAsync(l, "w", null, Both, skip, 3, default)).Select(g => Text(g, "key")));
        Assert.Equal(all.Select(g => Text(g, "key")), paged);
    }

    [Fact]
    public async Task TreeGames_Limited_SaysSo()
    {
        await SeedHuberAsync();
        var huber = await Player("990001");
        var cards = Cards(limit: 2);
        var part = await cards.TreeGamesAsync((await cards.LoadAsync(huber.Id, false, false, default))!, "w", null, Board, 0, 20, default);
        Assert.True(part["limited"]!.GetValue<bool>());
        Assert.Equal("2023.03.01", Text(part, "since"));
        var all = await cards.TreeGamesAsync((await cards.LoadAsync(huber.Id, true, false, default))!, "w", null, Board, 0, 20, default);
        Assert.False(all["limited"]!.GetValue<bool>());
        Assert.Null(all["since"]);
    }

    [Fact]
    public async Task TreeGames_ThirtyFirstPly_TooDeep()
    {
        await SeedHuberAsync();
        var cards = Cards();
        var l = await LoadedHuberAsync(cards);
        var line = Enumerable.Range(0, 31).Select(i => (i % 4) switch { 0 => "Nf3", 1 => "Nf6", 2 => "Ng1", _ => "Ng8" }).ToList();
        Assert.Null((await cards.TreeGamesAsync(l, "w", string.Join(' ', line.Take(30)), Board, 0, 20, default))["tooDeep"]);
        var deep = await cards.TreeGamesAsync(l, "w", string.Join(' ', line), Board, 0, 20, default);
        Assert.True(deep["tooDeep"]!.GetValue<bool>());
        Assert.Equal(0, deep["total"]!.GetValue<int>());
        Assert.Empty(deep["games"]!.AsArray());
    }

    [Theory]
    [InlineData(null, null, 0, 20)]       // Vorgabe
    [InlineData(-5, 0, 0, 1)]
    [InlineData(1, 999, 1, 50)]
    public async Task PrepController_TreeGames_ClampsSkipAndTake(int? skip, int? take, int expectedSkip, int expectedCount)
    {
        var pgn = string.Concat(Enumerable.Range(0, 55).Select(i => Game("Huber, Franz", "Mair, Josef",
            $"1. {"abcdefgh"[i % 8]}3 {"abcdefgh"[i / 8]}6", "1-0", "2024.01.01", "990001")));
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
        var controller = new PrepController(new PrepImportService(_db));
        var result = await controller.TreeGames((await Player("990001")).Id, "w", null, null, null, null, null, null, null, skip, take,
            Cards(), default);
        var o = Assert.IsType<JsonObject>(Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(result).Value);
        Assert.Equal((55, expectedSkip, expectedCount), (o["total"]!.GetValue<int>(), o["skip"]!.GetValue<int>(), o["games"]!.AsArray().Count));
    }

    // ── PGN und letzte Partien ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Pgn_HeadersMovesSource_Readable()
    {
        await SeedHuberAsync();
        await new PrepImportService(_db).ImportChunkAsync(PrepSources.Lumbra, 0, 0,
            Game("Huber, Franz", "Mair, Josef", Najdorf, "1-0", "2024.05.17", "990001", "990002"), default);
        var cards = Cards();
        var l = (await cards.LoadAsync((await Player("990001")).Id, false, false, default))!;
        var pgn = await cards.PgnAsync(l, default);
        var games = PgnParser.SplitGames(pgn).ToList();
        Assert.Equal(4, games.Count);
        var (h, moves) = games[0];
        Assert.Equal("Open Schwaz", h["Event"]);
        Assert.Equal("Schwaz", h["Site"]);
        Assert.Equal("2024.05.17", h["Date"]);
        Assert.Equal("Huber, Franz", h["White"]);
        Assert.Equal("990001", h["WhiteFideId"]);
        Assert.Equal("990002", h["BlackFideId"]);
        Assert.Equal("1-0", h["Result"]);
        Assert.Equal("Megabase, LumbrasGigaBase", h["Source"]);
        Assert.Equal("e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7", string.Join(' ', PgnParser.ExtractMainlineSans(moves)));
        Assert.Equal("2022.??.??", games[2].Headers["Date"]);
        Assert.All(pgn.Split('\n'), line => Assert.True(line.Length <= 79 || line.StartsWith('['), line));

        var recent = await cards.RecentAsync(l, "s", default);
        var r = Assert.Single(recent["games"]!.AsArray())!;
        Assert.Equal("Gruber, Karl", r["vs"]!.GetValue<string>());
        Assert.Equal("1.d4 Nf6 2.c4 e6", r["opening"]!.GetValue<string>());
        Assert.Contains("[Black \"Huber, Franz\"]", r["pgn"]!.GetValue<string>());
    }

    [Fact]
    public async Task Cache_SecondLoadSameInstance()
    {
        await SeedHuberAsync();
        var cards = Cards(limit: 2);
        var id = (await Player("990001")).Id;
        var a = await cards.LoadAsync(id, false, false, default);
        Assert.Same(a, await cards.LoadAsync(id, false, false, default));
        Assert.NotSame(a, await cards.LoadAsync(id, true, false, default));
        // Vorgabe = Obergrenze (1.050.0): mit und ohne all dieselbe Grenze, also derselbe Eintrag
        var same = Cards();
        var b = await same.LoadAsync(id, false, false, default);
        Assert.Same(b, await same.LoadAsync(id, true, false, default));
    }

    [Fact]
    public void PrepController_ReadBehindView_ImportBehindManage()
    {
        var actions = typeof(PrepController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly);
        string? Policy(string name) => actions.Single(a => a.Name == name).GetCustomAttribute<HasPermissionAttribute>()?.Policy;
        foreach (var read in new[] { "Players", "History", "Player", "Profile", "Tree", "TreeGames", "Recent", "Pgn" })
            Assert.Equal(PermissionPolicyProvider.Prefix + Permissions.PrepView, Policy(read));
        foreach (var admin in new[] { "ImportGames", "Imports", "Suggestions", "ScanSuggestions", "AcceptSuggestion", "RejectSuggestion", "SuggestionChecks" })
            Assert.Equal(PermissionPolicyProvider.Prefix + Permissions.PrepManage, Policy(admin));
        Assert.All(actions, a => Assert.NotNull(a.GetCustomAttribute<HasPermissionAttribute>()));
    }
}
