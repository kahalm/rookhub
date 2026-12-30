using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.League;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Abfragen, an denen Rechte und Grenzen hängen, gegen ECHTES MariaDB (InMemory übersetzt jede): mögliche Dubletten der
/// Vereinspartien, Aufgaben aus eigenen Partien, Fehlversuche beim Einlesen, die Haus-Engine nach Name.
/// </summary>
public class OwnerRightsSqlTests(OwnerRightsSqlFixture fixture) : IAsyncLifetime, IClassFixture<OwnerRightsSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static async Task<(int Owner, int Other)> UsersAsync(AppDbContext db)
    {
        var a = new AppUser { Username = "rechte-a", Email = "rechte-a@test.invalid", PasswordHash = "x" };
        var b = new AppUser { Username = "rechte-b", Email = "rechte-b@test.invalid", PasswordHash = "x" };
        db.AppUsers.AddRange(a, b);
        await db.SaveChangesAsync();
        return (a.Id, b.Id);
    }

    [MySqlFact]
    public async Task Vereinspartie_ohneKonto_bleibtDublette_mitKonto_ersetzt_loeschenStelltWiederHer()
    {
        var now = new DateTime(2026, 10, 6, 12, 0, 0, DateTimeKind.Utc);
        await using var db = fixture.Schema.NewContext();
        var (owner, _) = await UsersAsync(db);
        var home = await db.LeagueClubs.FirstOrDefaultAsync()
            ?? db.LeagueClubs.Add(new LeagueClub { Name = "SK Test", TeamPrefix = "Test", AnonName = "Test", CreatedAt = now }).Entity;
        db.LeagueTournaments.Add(new LeagueTournament { Tnr = 990731, Name = "LL", Season = "2026/27", League = "Landesliga", Stage = "Liga" });
        foreach (var (name, fide, team) in new[] { ("Hengl, Philip", "222", "Absam"), ("Adler, Anton", "333", "Hall") })
            db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 990731, Team = team, Name = name, NameKey = LeagueNames.NameKey(name), FideId = fide });
        await db.SaveChangesAsync();
        var line = "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5".Split(' ');
        LeagueClubGameRequest Sheet(IEnumerable<string> moves) => new()
        {
            Moves = moves.ToList(), White = "Hengl, Philip", WhiteFide = "222", Black = "Adler, Anton", BlackFide = "333", Result = "1-0", Year = 2026,
        };
        LeagueClubService Club() => new(db, NullLogger<LeagueClubService>.Instance, () => now);

        var (first, r1, m1) = await Club().AddGameAsync(home, owner, Sheet(line));
        Assert.True(r1 == null, $"{r1}: {m1}");
        var (shared, r2, m2) = await Club().AddGameViaShareAsync(home, "link-rechte", Sheet(line.Append("g5")));
        Assert.True(r2 == null, $"{r2}: {m2}");
        Assert.Equal((0, 1), (shared!.Replaced, shared.PossibleDuplicates));
        var list = (await Club().ListAsync(home, owner, true, null, null, 1, default)).Items.Single(i => i.Id == first!.Id);
        Assert.Contains(shared.Id, list.DuplicateIds!);

        var (better, r3, m3) = await Club().AddGameAsync(home, owner, Sheet(line.Concat(["g5", "b4"])), default, canManage: true);
        Assert.True(r3 == null, $"{r3}: {m3}");
        Assert.Equal(2, better!.Replaced);
        await Club().DeleteAsync(home, owner, true, better.Id);
        Assert.Equal(2, await db.LeagueClubGames.CountAsync(g => g.ArchivedAt == null && g.ReplacedById == null));
    }

    [MySqlFact]
    public async Task AufgabeAusEigenerPartie_einzelnNurMitLeserechtTokenOderZusendung()
    {
        await using var db = fixture.Schema.NewContext();
        var (owner, other) = await UsersAsync(db);
        var book = new Book { FileName = $"tactics-u{owner}.pgn", DisplayName = "Aus meinen Partien", OwnerUserId = owner, Source = new BookSource() };
        db.Books.Add(book);
        await db.SaveChangesAsync();
        var p = new BookPuzzle { LineId = book.FileName + ":1", BookFileName = book.FileName, BookId = book.Id, Round = "1", Moves = "a1a2",
            Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Title = "Anna – Bert", Source = "tactic-harvest", SourceGame = "own:7:18" };
        db.BookPuzzles.Add(p);
        await db.SaveChangesAsync();
        var links = new BookPuzzleShareLinks(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            { ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!" }).Build());
        var service = new BookPuzzleService(db, NullLogger<BookPuzzleService>.Instance, null!, shareLinks: links);

        Assert.Null(await service.GetByIdAsync(p.Id));
        Assert.Null(await service.GetByIdAsync(p.Id, other));
        Assert.Equal("Anna – Bert", (await service.GetByIdAsync(p.Id, owner))!.Title);
        Assert.Null((await service.GetByIdAsync(p.Id, share: links.TokenFor(p.Id)))!.Title);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => service.GetIdByLineIdAsync(p.LineId, other));

        var favorites = new FavoriteService(db);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => favorites.AddAsync(other, PuzzleSource.Book, p.Id));
        Assert.True(await favorites.AddAsync(owner, PuzzleSource.Book, p.Id));
        Assert.Single(await favorites.ListAsync(owner));

        db.PuzzleChallenges.Add(new PuzzleChallenge { FromUserId = owner, ToUserId = other, PuzzleId = p.Id, Source = PuzzleSource.Book });
        await db.SaveChangesAsync();
        Assert.NotNull(await service.GetByIdAsync(p.Id, other));
        var bell = new NotificationService(db);
        Assert.Null(Assert.Single(await new ChallengeService(db, new FriendService(db, bell), bell).GetIncomingAsync(other)).Title);
    }

    [MySqlFact]
    public async Task Fehlversuche_zaehlenJeKonto()
    {
        await using var db = fixture.Schema.NewContext();
        var (owner, other) = await UsersAsync(db);
        for (var i = 0; i < ScoresheetScanService.FailedPerDayLimit; i++)
        {
            db.ScoresheetScans.Add(new ScoresheetScan { UserId = owner, Photo = [1], ContentType = "image/jpeg", FileName = "a.jpg", NotationLanguage = "de",
                Status = ScoresheetScanStatus.Failed, Error = i % 2 == 0 ? "unreadable" : "failed", Model = ScoresheetScanService.ManualModel });
            // Fehler des Dienstes zählen nicht mit
            db.ScoresheetScans.Add(new ScoresheetScan { UserId = other, Photo = [1], ContentType = "image/jpeg", FileName = "a.jpg", NotationLanguage = "de",
                Status = ScoresheetScanStatus.Failed, Error = i % 2 == 0 ? ScoresheetScanService.ProcessingFailed : ScoresheetScanService.ReaderFailed,
                Model = ScoresheetScanService.ManualModel });
        }
        await db.SaveChangesAsync();
        var scans = new ScoresheetScanService(db, null!, null!, null!, NullLogger<ScoresheetScanService>.Instance,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Scoresheet:Reader"] = "external" }).Build());
        var status = await scans.StatusAsync(owner);
        Assert.Equal("failedLimit", status.Blocked);
        Assert.NotNull(status.NextAllowedAt);
        Assert.Null((await scans.StatusAsync(other)).Blocked);
        Assert.Null((await scans.AnonStatusAsync(scans.AnonIpHash(null))).Blocked);
    }

    [MySqlFact]
    public async Task HausEngineNachName_nurVonEinemAdmin()
    {
        await using var db = fixture.Schema.NewContext();
        var (owner, other) = await UsersAsync(db);
        ExternalEngineRegistration Engine(int user, string id) => new() { Id = id, UserId = user, Name = "Lc0 Haus", ClientSecret = "s-" + id, ProviderSelector = "p-" + id };
        db.ExternalEngineRegistrations.Add(Engine(other, "rhe_rechte_b"));
        await db.SaveChangesAsync();
        Assert.Null(await EngineOwnerResolver.HouseByNameAsync(db, "Lc0 Haus", default));
        (await db.AppUsers.SingleAsync(u => u.Id == owner)).IsAdmin = true;
        db.ExternalEngineRegistrations.Add(Engine(owner, "rhe_rechte_a"));
        await db.SaveChangesAsync();
        Assert.Equal(owner, (await EngineOwnerResolver.HouseByNameAsync(db, "Lc0 Haus", default))!.UserId);
    }
}

public sealed class OwnerRightsSqlFixture() : MariaDbClassFixture("ownerrights", withApp: false);
