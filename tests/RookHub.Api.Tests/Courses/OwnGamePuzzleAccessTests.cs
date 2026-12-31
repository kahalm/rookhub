using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Og;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// Aufgaben aus eigenen Partien (Kurs „Persönliche Taktiken“ und Taktik-Ernte): einzeln nur mit Leserecht am Buch oder über einen
/// Teilen-Link; der Empfänger sieht die Aufgabe, nicht ihre Herkunft. Aufgaben aus gewöhnlichen Büchern bleiben über ihre Id teilbar.
/// Feste Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class OwnGamePuzzleAccessTests : IDisposable
{
    private const int Owner = 990701, Other = 990702;
    private const string Fen = "r3k3/p7/8/3N4/8/8/8/4K3 b - - 0 1";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly IConfiguration _config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Jwt:Key"] = "TestSecretKeyThatIsAtLeast32Characters!",
    }).Build();

    public void Dispose() => _db.Dispose();

    private BookPuzzleService Service() => new(_db, NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue(), shareLinks: new BookPuzzleShareLinks(_config));

    public static TheoryData<string, string> OwnGameLines => new()
    {
        { $"personal-tactics-u{Owner}.pgn", "game-exercise" },
        { $"tactics-u{Owner}.pgn", "tactic-harvest" },
        { "tactics-club-1.pgn", "tactic-harvest" },
    };

    private async Task<BookPuzzle> SeedAsync(string file, string? source, int? owner = Owner)
    {
        var book = new Book { FileName = file, DisplayName = "Aus meinen Partien", OwnerUserId = owner, Source = new BookSource(), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        var p = new BookPuzzle
        {
            LineId = $"{file}:own7:01", BookFileName = file, BookId = book.Id, Round = "12", Fen = Fen, Moves = "a7a6 d5c7 e8d7 c7a8", StartPly = 0,
            Title = "Anna – Bert, Zug 19", Chapter = "Anna – Bert (2026)", Comment = "In der Partie verpasst — gespielt wurde Ke2.",
            Tags = "verpasst,fork", Source = source, SourceGame = source is null ? null : "own:7:18", BookRating = 1500,
            HintsJson = """{"de":["a","b","c"]}""",
            Why = source is null ? null : PersonalTacticsWhy.Serialize(new() { Ply = 18, White = true, Reason = "missedTactic", Match = "strict" }),
        };
        _db.BookPuzzles.Add(p);
        await _db.SaveChangesAsync();
        return p;
    }

    [Theory, MemberData(nameof(OwnGameLines))]
    public async Task UeberDieNummer_nichtOhneLeserecht(string file, string source)
    {
        var p = await SeedAsync(file, source);
        Assert.Null(await Service().GetByIdAsync(p.Id));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Service().GetIdByLineIdAsync(p.LineId));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Service().RecordSharedAttemptAsync(p.Id, "s:x", true));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Service().GetSharedCountsAsync(p.Id));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Service().RecordAttemptAsync(p.Id, Other, new() { Solved = true }));
    }

    [Theory, MemberData(nameof(OwnGameLines))]
    public async Task Favoriten_nichtOhneLeserecht(string file, string source)
    {
        var p = await SeedAsync(file, source);
        var favorites = new FavoriteService(_db);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => favorites.AddAsync(Other, PuzzleSource.Book, p.Id));
        // früher gemerkt, inzwischen ohne Zugang: fehlt in der Liste
        _db.FavoritePuzzles.Add(new FavoritePuzzle { UserId = Other, Source = PuzzleSource.Book, PuzzleId = p.Id });
        await _db.SaveChangesAsync();
        Assert.Empty(await favorites.ListAsync(Other));
    }

    [Fact]
    public async Task GewoehnlichesBuch_bleibtUeberDieIdTeilbar_ohneDateinamen()
    {
        var p = await SeedAsync($"user-u{Owner}-abc.pgn", null);
        var dto = await Service().GetByIdAsync(p.Id);
        Assert.NotNull(dto);
        Assert.Equal((p.Moves, p.Title, p.Chapter, "Aus meinen Partien"), (dto!.Moves, dto.Title, dto.Chapter, dto.BookTitle));
        // Dateiname und Linien-Kennung tragen die Nummer des Kontos.
        Assert.Equal(("", ""), (dto.BookFileName, dto.LineId));
    }

    /// <summary>Was der Empfänger bekommt. JEDES Feld des DTOs ist hier eingeordnet: gehört es zur Aufgabe (Liste) oder ist es leer —
    /// ein neues Feld macht den Test rot, bis jemand entscheidet.</summary>
    private static void AssertTaskOnly(BookPuzzleDto dto, BookPuzzle p)
    {
        Assert.Equal((p.Id, p.Fen, p.Moves, p.StartPly), (dto.Id, dto.Fen, dto.Moves, dto.StartPly));
        var task = new HashSet<string>
        {
            nameof(BookPuzzleDto.Id), nameof(BookPuzzleDto.Fen), nameof(BookPuzzleDto.Moves), nameof(BookPuzzleDto.StartPly),
            nameof(BookPuzzleDto.AltMoves), nameof(BookPuzzleDto.MoveShapes), nameof(BookPuzzleDto.Quiz), nameof(BookPuzzleDto.BookRating),
            nameof(BookPuzzleDto.HintsFlagged), nameof(BookPuzzleDto.IsInfoOnly), nameof(BookPuzzleDto.CommentMachine),
            nameof(BookPuzzleDto.NeedsShareLink), nameof(BookPuzzleDto.CanBrowseBook),
        };
        Assert.False(dto.CanBrowseBook);   // nur die eine Aufgabe, nie das Buch dahinter
        foreach (var f in typeof(BookPuzzleDto).GetProperties().Where(f => !task.Contains(f.Name)))
            Assert.True(f.GetValue(dto) is null or "", $"{f.Name} nennt die Herkunft und bleibt weg");
    }

    [Theory, MemberData(nameof(OwnGameLines))]
    public async Task TeilenLink_nurMitLeserecht_zeigtNurDieAufgabe(string file, string source)
    {
        var p = await SeedAsync(file, source);
        var other = await SeedAsync("tactics-u990799.pgn", "tactic-harvest", 990799);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Service().CreateShareTokenAsync(p.Id, Other, false));
        var token = await Service().CreateShareTokenAsync(p.Id, Owner, false);
        Assert.Equal(22, token.Length);

        AssertTaskOnly((await Service().GetByIdAsync(p.Id, share: token))!, p);
        AssertTaskOnly((await Service().GetByIdAsync(p.Id, Other, share: token))!, p);
        Assert.Equal(1, (await Service().RecordSharedAttemptAsync(p.Id, "s:x", true, share: token)).Solved);
        Assert.Equal(1, (await Service().GetSharedCountsAsync(p.Id, share: token)).Solved);
        await Service().RecordAttemptAsync(p.Id, Other, new() { Solved = true }, share: token);

        // Der Token gilt für genau diese Aufgabe.
        Assert.Null(await Service().GetByIdAsync(other.Id, share: token));
        foreach (var wrong in new[] { "", "x", token[1..], token + "A", token.ToUpperInvariant() })
            Assert.Null(await Service().GetByIdAsync(p.Id, share: wrong));
    }

    [Theory, MemberData(nameof(OwnGameLines))]
    public async Task MitLeserecht_allesWieImKurs(string file, string source)
    {
        var p = await SeedAsync(file, source);
        foreach (var dto in new[] { await Service().GetByIdAsync(p.Id, Owner), await Service().GetByIdAsync(p.Id, Other, isAdmin: true) })
        {
            Assert.Equal((p.Title, p.Chapter, p.Comment, p.LineId), (dto!.Title, dto.Chapter, dto.Comment, dto.LineId));
            Assert.NotNull(dto.SourceGame);
            Assert.NotNull(dto.Why);
            Assert.True(dto.NeedsShareLink);
        }
        Assert.Equal(p.Id, await Service().GetIdByLineIdAsync(p.LineId, Owner));
        Assert.True(await new FavoriteService(_db).AddAsync(Owner, PuzzleSource.Book, p.Id));
        Assert.Equal(p.Title, Assert.Single(await new FavoriteService(_db).ListAsync(Owner)).Title);
    }

    [Fact]
    public async Task Challenge_undTagespuzzle_oeffnenDieAufgabeOhneHerkunft()
    {
        var p = await SeedAsync($"tactics-u{Owner}.pgn", "tactic-harvest");
        foreach (var (id, name) in new[] { (Owner, "anna990701"), (Other, "ben990702") })
            _db.AppUsers.Add(new AppUser { Id = id, Username = name, Email = name + "@t.invalid", PasswordHash = "h" });
        _db.Friendships.Add(new Friendship { RequesterId = Owner, AddresseeId = Other, Status = FriendshipStatus.Accepted });
        await _db.SaveChangesAsync();
        var bell = new NotificationService(_db);
        var challenges = new ChallengeService(_db, new FriendService(_db, bell), bell);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => challenges.CreateAsync(Other, Owner, p.Id, PuzzleSource.Book));

        await challenges.CreateAsync(Owner, Other, p.Id, PuzzleSource.Book);
        var incoming = Assert.Single(await challenges.GetIncomingAsync(Other));
        Assert.Equal((null, null), (incoming.Title, incoming.Themes));
        Assert.Equal(p.Title, Assert.Single(await challenges.GetOutgoingAsync(Owner)).Title);
        AssertTaskOnly((await Service().GetByIdAsync(p.Id, Other))!, p);
        Assert.Null(await Service().GetByIdAsync(p.Id));

        _db.DailyPuzzles.Add(new DailyPuzzle { Date = new DateOnly(2026, 12, 1), BookPuzzleId = p.Id });
        await _db.SaveChangesAsync();
        AssertTaskOnly((await Service().GetByIdAsync(p.Id))!, p);
        var daily = await Service().GetOrAssignDailyAsync(new DateOnly(2026, 12, 1));
        Assert.Null(daily.SourceGame);
        Assert.Null(daily.Why);
        Assert.Equal("", daily.LineId);
    }

    [Fact]
    public async Task LinkVorschau_nurMitToken_undOhneHerkunft()
    {
        var p = await SeedAsync($"personal-tactics-u{Owner}.pgn", "game-exercise");
        var og = new OgMetaService(null!, null!, Service(), null!, _db, NullLogger<OgMetaService>.Instance);
        Assert.Null(await og.ResolvePageAsync($"/puzzles/book/{p.Id}", "https://rh.example"));
        Assert.Null(await og.ResolveBoardAsync("book", p.Id.ToString()));

        var shared = $"{p.Id}-{await Service().CreateShareTokenAsync(p.Id, Owner, false)}";
        var page = await og.ResolvePageAsync($"/puzzles/book/{shared}", "https://rh.example");
        Assert.Equal("Chess puzzle", page!.Title);
        Assert.Contains($"/img/book/{shared}.png", page.ImageUrl);
        Assert.NotNull(await og.ResolveBoardAsync("book", shared));
    }

    [Fact]
    public void ParseRef_IdMitUndOhneToken()
    {
        Assert.Equal((42, null), BookPuzzleShareLinks.ParseRef("42"));
        Assert.Equal((42, "a-b_c"), BookPuzzleShareLinks.ParseRef("42-a-b_c"));
        foreach (var bad in new[] { "", "-", "-5", "x-1", " 4", "4x" }) Assert.Null(BookPuzzleShareLinks.ParseRef(bad));
    }
}
