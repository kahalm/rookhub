using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>Zugkorrektur einer Vereinspartie auf den Spielerkarten (1.051.0, Prod 29.11.2026: Vereinspartie 292 korrigiert,
/// die Lichess-Übertragung in <see cref="LeaguePlayerProfile.Pgn"/> beider Spieler behielt die alte Zugfolge).</summary>
public class ClubCorrectionCardsTests : IDisposable
{
    private readonly DbContextOptions<AppDbContext> _options =
        new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
    private readonly AppDbContext _db;

    public ClubCorrectionCardsTests() => _db = new AppDbContext(_options);

    private static readonly DateTime Now = new(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);
    public void Dispose() => _db.Dispose();

    private LeagueClubService Club() => new(_db, NullLogger<LeagueClubService>.Instance, () => Now);

    private const string Url = "https://lichess.org/broadcast/x/round-4/abc/W8YcEVQ2";
    private const string OldMoves = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 Nh5 1-0";
    /// <summary>Zug 11/12 von Schwarz vertauscht — wie 28…Df6 29.Kf1 h5 statt 28…h5 29.Kf1 Df6.</summary>
    private static readonly List<string> NewSans = PgnParser.ExtractMainlineSans(
        "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 Nh5 12. g5 b5");

    private static string Broadcast(string moves) =>
        "[LeagueSource \"Lichess-Übertragung\"]\n[Event \"1. Bundesliga AUT 2026/2027\"]\n[Site \"Mayrhofen\"]\n[Date \"2026.11.28\"]\n" +
        "[Round \"4.5\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n[WhiteFideId \"990222\"]\n" +
        $"[BlackFideId \"990333\"]\n[GameURL \"{Url}\"]\n\n{moves}";

    private static List<string> Sans(string pgn) => PgnParser.ExtractMainlineSans(PgnParser.SplitGames(pgn).First().MoveText);

    /// <summary>Zwei Ligaspieler mit der übertragenen Partie auf der Karte und dieselbe Partie als Vereinspartie (Quelle Übertragung).</summary>
    private async Task<(int User, LeagueClubGame Game)> SeedAsync()
    {
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Absam", Name = "Hengl, Philip", NameKey = LeagueNames.NameKey("Hengl, Philip"), FideId = "990222" });
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Absam", Name = "Schnabl, Andreas Dr.", NameKey = LeagueNames.NameKey("Schnabl, Andreas Dr."), FideId = "990333" });
        _db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "990222", Name = "Hengl, Philip", Pgn = Broadcast(OldMoves) + "\n", GameCount = 1 });
        _db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "990333", Name = "Schnabl, Andreas Dr.", Pgn = Broadcast(OldMoves) + "\n", GameCount = 1 });
        var u = new AppUser { Username = "patrik", Email = "p@test", PasswordHash = "x" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        var sans = Sans(OldMoves);
        var g = new LeagueClubGame
        {
            ClubId = TestClubs.Home.Id, Year = 2026, White = "Hengl, Philip", Black = "Schnabl, Andreas Dr.", WhiteFide = "990222", BlackFide = "990333",
            Result = "1-0", Event = "1. Bundesliga AUT 2026/2027", Plies = sans.Count, MovesHash = LeagueClubService.HashOf(sans),
            Pgn = "[Event \"1. Bundesliga AUT 2026/2027\"]\n[Date \"2026.11.28\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n\n" + OldMoves + "\n",
            Source = LeagueBroadcastImport.Source, SourceUrl = Url, PlayedOn = new DateOnly(2026, 11, 28), UploadedByUserId = u.Id,
        };
        _db.LeagueClubGames.Add(g);
        await _db.SaveChangesAsync();
        return (u.Id, g);
    }

    private async Task<LeaguePlayerProfile> CardAsync(string fide) =>
        await _db.LeaguePlayerProfiles.AsNoTracking().SingleAsync(p => p.FideId == fide);

    [Fact]
    public async Task CorrectMoves_RewritesTheBroadcastCopyOnBothCards_AndAReimportDoesNotRevertIt()
    {
        var (user, g) = await SeedAsync();
        var (_, _, reason) = await Club().CorrectMovesAsync(TestClubs.Home, user, true, g.Id, NewSans);
        Assert.Null(reason);

        foreach (var fide in new[] { "990222", "990333" })
        {
            var card = await CardAsync(fide);
            Assert.Equal(NewSans, Sans(card.Pgn));                              // die fremde Fassung trägt die neuen Züge
            Assert.Contains($"[GameURL \"{Url}\"]", card.Pgn);                   // Kopfzeilen bleiben
            Assert.Contains("[LeagueSource \"Lichess-Übertragung\"]", card.Pgn);
            Assert.Equal(1, card.GameCount);                                    // und die Partie steht nur einmal da
        }

        // Dieselbe Übertragung noch einmal abgerufen (alte Zugfolge) — die Korrektur bleibt.
        await new LeagueProfileStore(_db).ImportGamesAsync(Broadcast(OldMoves) + "\n", LeagueBroadcastImport.Source, default, skipSameMoves: true);
        var after = await CardAsync("990222");
        Assert.Equal(NewSans, Sans(after.Pgn));
        Assert.Equal(1, after.GameCount);
    }

    private static string Extra(string opponent, string date) =>
        $"[Event \"Open\"]\n[Date \"{date}\"]\n[White \"Hengl, Philip\"]\n[Black \"{opponent}\"]\n[Result \"1-0\"]\n[WhiteFideId \"990222\"]\n\n{OldMoves}\n";

    /// <summary>Ein Schreiber hält kurz vor dem Speichern, der zweite kommt dazwischen: auf der Karte stehen danach beide Ergebnisse.</summary>
    private async Task OverlapAsync(Func<AppDbContext, Task> first, Func<AppDbContext, Task> second)
    {
        Task? other = null;
        async Task Second()
        {
            await using var db = new AppDbContext(_options);
            await second(db);
        }
        var overlap = new BeforeSaveInterceptor(c => c.ChangeTracker.Entries<LeaguePlayerProfile>().Any(e => e.State == EntityState.Modified), async () =>
        {
            other = Second();
            await Task.WhenAny(other, Task.Delay(300));
        });
        await using (var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>(_options).AddInterceptors(overlap).Options))
            await first(db);
        await other!;
    }

    [Fact]
    public async Task TwoImports_AtTheSameTime_KeepBothGames()
    {
        await SeedAsync();
        await OverlapAsync(db => new LeagueProfileStore(db).ImportGamesAsync(Extra("Eins, Anna", "2026.05.01"), "Mega", default),
            db => new LeagueRefresh(db, null!, null!, NullLogger<LeagueRefresh>.Instance).MergeGamesAsync("990222", Extra("Zwei, Berta", "2026.06.01"), default));
        var card = await CardAsync("990222");
        Assert.Contains("Eins, Anna", card.Pgn);
        Assert.Contains("Zwei, Berta", card.Pgn);
        Assert.Contains(Url, card.Pgn);
        Assert.Equal(3, card.GameCount);
    }

    [Fact]
    public async Task ImportDuringMoveCorrection_KeepsTheGameAndTheCorrection()
    {
        var (user, g) = await SeedAsync();
        await OverlapAsync(db => new LeagueClubService(db, NullLogger<LeagueClubService>.Instance, () => Now)
                .CorrectMovesAsync(TestClubs.Home, user, true, g.Id, NewSans),
            db => new LeagueProfileStore(db).ImportGamesAsync(Extra("Eins, Anna", "2026.05.01"), "Mega", default));
        var card = await CardAsync("990222");
        Assert.Contains("Eins, Anna", card.Pgn);
        var broadcast = PgnParser.SplitGameBlocks(card.Pgn).Single(b => b.Headers.GetValueOrDefault("GameURL") == Url);
        Assert.Equal(NewSans, Sans(broadcast.Raw));
        Assert.Equal(2, card.GameCount);
    }

    /// <summary>Vor 1.051.0 korrigiert (Karte noch alt, Vereinspartie schon neu): dieselben Züge noch einmal speichern zieht die Karte nach.</summary>
    [Fact]
    public async Task CorrectMoves_SameMovesAgain_StillFixesAStaleCard()
    {
        var (user, g) = await SeedAsync();
        var tracked = await _db.LeagueClubGames.SingleAsync(x => x.Id == g.Id);
        tracked.Pgn = "[Event \"1. Bundesliga AUT 2026/2027\"]\n[Date \"2026.11.28\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n\n"
            + PgnWriter.MoveText(NewSans, result: "1-0") + "\n";
        tracked.MovesHash = LeagueClubService.HashOf(NewSans);
        await _db.SaveChangesAsync();

        var (_, _, reason) = await Club().CorrectMovesAsync(TestClubs.Home, user, true, g.Id, NewSans);
        Assert.Null(reason);
        var card = await CardAsync("990333");
        Assert.Equal(NewSans, Sans(card.Pgn));
        Assert.Equal(1, card.GameCount);
    }

    /// <summary>Beim Aufbau gewinnt die Vereinspartie: ein Abruf (Daten aktualisieren, Übertragung, chess-results) bringt die alte
    /// Fassung zurück → die Karte zeigt trotzdem die Züge der Vereinspartie, einmal, mit den Kopfzeilen der fremden.</summary>
    [Fact]
    public async Task Rebuild_ClubGameWins_OverAStaleExternalCopy()
    {
        var (_, g) = await SeedAsync();
        var tracked = await _db.LeagueClubGames.SingleAsync(x => x.Id == g.Id);
        tracked.Pgn = "[Event \"1. Bundesliga AUT 2026/2027\"]\n[Date \"2026.11.28\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n\n"
            + PgnWriter.MoveText(NewSans, result: "1-0") + "\n";
        tracked.SourceUrl = null;                                   // nur über Tag + Namen + Anfang erkannt
        await _db.SaveChangesAsync();

        var store = new LeagueProfileStore(_db);
        await store.RebuildAsync("990222", default, LeagueProfileBuilder.Parse(Broadcast(OldMoves), "chess-results"));
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await CardAsync("990222")).GameCount);
        var (_, games) = await store.GamesAsync("990222", default);
        var only = Assert.Single(games);
        Assert.Equal(NewSans, Sans(only.Raw));
        Assert.Equal("Lichess-Übertragung", only.Source);
    }

    /// <summary>Fehlt der Vereinspartie nur das Ende, bleibt die längere fremde Fassung.</summary>
    [Fact]
    public async Task Rebuild_ShorterClubCopy_KeepsTheLongerExternalMoves()
    {
        var (_, g) = await SeedAsync();
        var shorter = Sans(OldMoves).Take(20).ToList();
        var tracked = await _db.LeagueClubGames.SingleAsync(x => x.Id == g.Id);
        tracked.Pgn = "[Event \"x\"]\n[Date \"2026.11.28\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n\n"
            + PgnWriter.MoveText(shorter, result: "1-0") + "\n";
        await _db.SaveChangesAsync();
        var (_, games) = await new LeagueProfileStore(_db).GamesAsync("990222", default);
        Assert.Equal(Sans(OldMoves), Sans(Assert.Single(games).Raw));
    }

    /// <summary>Eine andere Partie derselben Spieler (anderer Tag, andere Züge) bleibt unberührt.</summary>
    [Fact]
    public async Task ApplyClubCorrection_LeavesOtherGamesAlone()
    {
        var (_, g) = await SeedAsync();
        var other = "[Event \"Open\"]\n[Date \"2025.03.01\"]\n[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas Dr.\"]\n[Result \"1-0\"]\n\n" + OldMoves;
        var row = await _db.LeaguePlayerProfiles.SingleAsync(p => p.FideId == "990222");
        row.Pgn = other + "\n";
        await _db.SaveChangesAsync();
        Assert.Equal(0, await new LeagueProfileStore(_db).ApplyClubCorrectionAsync("990222", g, Sans(OldMoves), NewSans, default));
    }
}
