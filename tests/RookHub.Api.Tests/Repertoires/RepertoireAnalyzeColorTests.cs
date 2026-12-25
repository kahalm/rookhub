using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>
/// Die Repertoire-Prüfung vergleicht nur mit Linien der Farbe, die der Nutzer in der Partie hatte (Issue #2). Vorher lagen alle
/// markierten Repertoires in EINEM Set: ein Zug aus dem Schwarz-Repertoire verdeckte in einer Weißpartie die Abweichung vom
/// Weiß-Repertoire. Die Seite folgt aus den mitgeschickten Spielernamen; ohne Treffer gilt das alte Verhalten.
/// </summary>
public class RepertoireAnalyzeColorTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireAnalyzeService _analyze;

    private const string White = "[Event \"w\"]\n[Black \"Offen\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 2. Nf3 *";
    private const string Black = "[Event \"b\"]\n[Black \"Offen\"]\n[ChessableColor \"black\"]\n\n1. e4 e5 2. Nc3 Nf6 *";

    public RepertoireAnalyzeColorTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _analyze = new RepertoireAnalyzeService(_db, new MemoryCache(new MemoryCacheOptions()));
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync()
    {
        var user = new AppUser { Username = "u", Email = "u@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = user.Id, LichessUsername = "MeinName", ChessComUsername = "anderer-name" });
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> AddRepertoireAsync(int userId, params (string Pgn, long Size)[] files)
    {
        var rep = new Repertoire { UserId = userId, Name = "r", Kind = RepertoireKind.Opening };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        foreach (var (pgn, size) in files)
        {
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = size });
            await _db.SaveChangesAsync();
        }
        return rep.Id;
    }

    private Task<int> AddRepertoireAsync(int userId, params string[] pgns) =>
        AddRepertoireAsync(userId, pgns.Select(p => (p, (long)p.Length)).ToArray());

    private Task<AnalyzeGameResponseDto> GameAsync(int userId, string? white, string? black, string? source, params string[] moves) =>
        _analyze.AnalyzeAsync(userId, new AnalyzeGameRequestDto { Moves = moves.ToList(), White = white, Black = black, Source = source });

    // ── Das Beispiel aus dem Issue ───────────────────────────────────────────────────────────────

    [Fact]
    public async Task Analyze_WhiteGame_IgnoresTheBlackRepertoire()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);
        await AddRepertoireAsync(user, Black);

        var asWhite = await GameAsync(user, " meinname ", "Gegner", "lichess", "e4", "e5", "Nc3");
        var asBlack = await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nc3");

        Assert.Equal(2, asWhite.Deviation);
        Assert.NotNull(asWhite.FenBeforeDeviation);
        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asBlack.Deviation);
    }

    [Theory]
    [InlineData(null, null, null)]                    // alte Erweiterung
    [InlineData("Jemand", "Anders", "lichess")]       // fremde Partie
    [InlineData("MeinName", "Gegner", null)]          // Plattform unbekannt
    [InlineData("MeinName", "Gegner", "otb")]
    [InlineData("MeinName", "Gegner", "chess.com")]   // dort heißt der Nutzer anders
    [InlineData("MeinName", "MeinName", "lichess")]   // nicht eindeutig
    public async Task Analyze_SideUnknown_ComparesWithBothColors(string? white, string? black, string? source)
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);
        await AddRepertoireAsync(user, Black);

        var r = await GameAsync(user, white, black, source, "e4", "e5", "Nc3");

        Assert.Equal(-1, r.Deviation);
        Assert.Equal(new[] { 0, 1, 2 }, r.InRepertoire);
        Assert.Null(r.Code);
    }

    [Fact]
    public async Task Analyze_ChessComSourceSpellings_AreNormalized()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);
        await AddRepertoireAsync(user, Black);

        Assert.Equal(2, (await GameAsync(user, "Anderer-Name", "Gegner", "www.chess.com", "e4", "e5", "Nc3")).Deviation);
    }

    // ── Kein Repertoire der gespielten Farbe ─────────────────────────────────────────────────────

    [Fact]
    public async Task Analyze_NoRepertoireOfTheColor_SaysSo_InsteadOfADeviationAtMoveOne()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);

        var asBlack = await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nf3");
        var unknown = await GameAsync(user, null, null, null, "e4", "e5", "Nf3");

        Assert.Equal("no_repertoire_for_color", asBlack.Code);
        Assert.Equal(-1, asBlack.Deviation);
        Assert.Null(asBlack.FenBeforeDeviation);
        Assert.Empty(asBlack.InRepertoire);
        Assert.Equal(1, asBlack.RepertoireFileCount);
        Assert.Null(unknown.Code);
        Assert.Equal(-1, unknown.Deviation);
    }

    /// <summary>Eine Einleitung (Kapitel nur aus Info-Linien) macht aus einem Weiß-Repertoire keines für Schwarz.</summary>
    [Fact]
    public async Task Analyze_InfoOnlyChapter_DoesNotCountAsARepertoireOfTheOtherColor()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, "[Event \"i\"]\n[White \"Info | Vorwort\"]\n[Black \"Einleitung\"]\n\n1. d4 d5 *\n\n" + White);

        var asBlack = await GameAsync(user, "Gegner", "MeinName", "lichess", "c4", "e5");
        var asWhite = await GameAsync(user, "MeinName", "Gegner", "lichess", "d4", "d5");

        Assert.Equal("no_repertoire_for_color", asBlack.Code);
        Assert.Equal(-1, asBlack.Deviation);
        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asWhite.Deviation);   // die Stellungen der Einleitung zählen weiter
    }

    /// <summary>Der Deckel greift, bevor das Schwarz-Repertoire gelesen ist: dann ist nicht bekannt, dass es fehlt.</summary>
    [Fact]
    public async Task Analyze_TruncatedSet_DoesNotClaimTheColorIsMissing()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);
        await AddRepertoireAsync(user, Black);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var small = new RepertoireAnalyzeService(_db, cache) { PositionsPerAccount = 3 };

        var asBlack = await small.AnalyzeAsync(user, new AnalyzeGameRequestDto
        {
            Moves = ["e4", "e5", "Nf3"], White = "Gegner", Black = "MeinName", Source = "lichess",
        });

        Assert.True(asBlack.RepertoireTruncated);
        Assert.Null(asBlack.Code);
        Assert.Equal(-1, asBlack.Deviation);   // nichts von Schwarz gelesen: Zug 1 ist keine Abweichung
        Assert.Null(asBlack.FenBeforeDeviation);
    }

    [Fact]
    public async Task Analyze_NoRepertoireAtAll_KeepsItsOwnCode()
    {
        var user = await CreateUserAsync();
        Assert.Equal("no_repertoire", (await GameAsync(user, "MeinName", "Gegner", "lichess", "e4")).Code);
    }

    // ── Kapitelfarbe ─────────────────────────────────────────────────────────────────────────────

    /// <summary>Die Farbe eines Kapitels entscheidet die Mehrheit über ALLE Dateien des Repertoires. Die erste allein ergäbe Weiß.
    /// Einmal in einer Portion gelesen, einmal so groß, dass das Repertoire auf mehrere Portionen verteilt ist.</summary>
    [Theory]
    [InlineData(100)]
    [InlineData(10L * 1024 * 1024)]
    public async Task Analyze_ChapterAcrossFiles_IsColoredAsAWhole(long fileSize)
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user,
            (White, fileSize),
            (Black, fileSize),
            ("[Event \"c\"]\n[Black \"Offen\"]\n[ChessableColor \"black\"]\n\n1. e4 e5 2. Bc4 Nf6 *", fileSize));

        Assert.Equal(-1, (await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nf3")).Deviation);
        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "MeinName", "Gegner", "lichess", "e4", "e5", "Nf3")).Code);
    }

    /// <summary>Alte Chessable-Importe tragen den Farbkopf eingerückt. Er gilt trotzdem: Weiß, obwohl Schwarz den letzten Zug macht.</summary>
    [Fact]
    public async Task Analyze_IndentedChessableColor_DecidesTheColor()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, "[Event \"w\"]\n[Black \"Offen\"]\n[ChessableOid \"1\"]\n" + new string(' ', 24)
            + "[ChessableColor \"white\"]\n" + new string(' ', 24) + "\n1. e4 e5 2. Nf3 Nc6 *");

        var asWhite = await GameAsync(user, "MeinName", "Gegner", "lichess", "e4", "e5", "Nf3", "Nc6");

        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asWhite.Deviation);
        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "Gegner", "MeinName", "lichess", "e4")).Code);
    }

    /// <summary>Zwei Kapitel mit Anführungszeichen im Namen bleiben zwei Kapitel, jedes mit seiner Farbe.</summary>
    [Fact]
    public async Task Analyze_QuotedChapterNames_KeepTheirOwnColor()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user,
            White.Replace("[Black \"Offen\"]", PgnWriter.Tag("Black", "Die \"Weiße\"").Trim()) + "\n\n"
            + White.Replace("[Black \"Offen\"]", PgnWriter.Tag("Black", "Die \"Weiße\"").Trim()) + "\n\n"
            + Black.Replace("[Black \"Offen\"]", PgnWriter.Tag("Black", "Die \"Schwarze\"").Trim()));

        var asBlack = await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nc3", "Nf6");

        Assert.Null(asBlack.Code);
        Assert.Equal(-1, asBlack.Deviation);
        Assert.Equal(2, (await GameAsync(user, "MeinName", "Gegner", "lichess", "e4", "e5", "Nc3", "Nf6")).Deviation);
    }

    /// <summary>Die eigene Festlegung trägt den Kapitelnamen, wie der Client ihn liest: doppelte Backslashes bleiben doppelt.</summary>
    [Fact]
    public async Task Analyze_ChapterNameWithBackslash_KeepsTheUsersOwnColor()
    {
        var user = await CreateUserAsync();
        var rep = await AddRepertoireAsync(user, White.Replace("[Black \"Offen\"]", PgnWriter.Tag("Black", @"a\b").Trim()));
        Assert.True(await new RepertoireTrainingService(_db, _analyze)
            .SetChapterColorsAsync(user, rep, new Dictionary<string, string> { [@"a\\b"] = "b" }));

        Assert.Null((await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nf3")).Code);
        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "MeinName", "Gegner", "lichess", "e4")).Code);
    }

    /// <summary>Zwei Info-Linien tragen Schwarz, die einzige echte Linie Weiß: das Kapitel ist Weiß. (Gleich benannte Kapitel
    /// verschiedener Repertoires, je mit eigener Farbe, prüft schon das Beispiel aus dem Issue.)</summary>
    [Fact]
    public async Task Analyze_InfoLines_DoNotDecideTheColor_ButStillCount()
    {
        var user = await CreateUserAsync();
        const string info = "[Event \"i\"]\n[White \"Info | Einleitung\"]\n[Black \"Offen\"]\n[ChessableColor \"black\"]\n\n1. d4 d5 *\n\n";
        await AddRepertoireAsync(user, info + info + White);

        var asWhite = await GameAsync(user, "MeinName", "Gegner", "lichess", "d4", "d5");

        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asWhite.Deviation);
        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "Gegner", "MeinName", "lichess", "d4", "d5")).Code);
    }

    /// <summary>Ohne eigene Festlegung und ohne <c>[ChessableColor]</c> wäre die Farbe aus dem letzten Halbzug geraten: ein
    /// Weiß-Repertoire, dessen Linien mit Schwarz enden, fehlte in Weißpartien. Geraten zählt deshalb für beide Farben.</summary>
    [Theory]
    [InlineData("")]                                                    // kein Kopf: Schwarz macht den letzten Zug
    [InlineData("\n\n[Event \"2\"]\n[Black \"Offen\"]\n\n1. d4 *")]    // Gleichstand der letzten Züge
    public async Task Analyze_GuessedColor_CountsForBoth(string more)
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, "[Event \"1\"]\n[Black \"Offen\"]\n\n1. e4 c5 2. Nf3 d6 *" + more);

        foreach (var (white, black) in new[] { ("MeinName", "Gegner"), ("Gegner", "MeinName") })
        {
            var r = await GameAsync(user, white, black, "lichess", "e4", "c5", "Nf3", "d6");
            Assert.Null(r.Code);
            Assert.Equal(-1, r.Deviation);
            Assert.Equal(2, (await GameAsync(user, white, black, "lichess", "e4", "c5", "Nc3")).Deviation);
        }
    }

    /// <summary>Widersprechen sich die Köpfe eines Kapitels gleich oft, steht seine Farbe nicht fest.</summary>
    [Fact]
    public async Task Analyze_TiedChessableColor_CountsForBoth()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White + "\n\n" + Black);

        // Code mitprüfen: Deviation -1 käme auch bei no_repertoire_for_color heraus.
        var asWhite = await GameAsync(user, "MeinName", "Gegner", "lichess", "e4", "e5", "Nc3");
        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asWhite.Deviation);
        var asBlack = await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nf3");
        Assert.Null(asBlack.Code);
        Assert.Equal(-1, asBlack.Deviation);
    }

    /// <summary>Musterpartien und Übungen: ihre Stellungen zählen für beide Farben, ein Repertoire einer Farbe sind sie nicht —
    /// auch nicht mit <c>[ChessableColor]</c>. Eine eigene Festlegung geht vor.</summary>
    [Theory]
    [InlineData("Model Games", "")]
    [InlineData("Tactical Exercises", "[ChessableColor \"black\"]\n")]
    public async Task Analyze_GamesOrExercisesChapter_IsNoRepertoireOfAColor(string chapter, string header)
    {
        var user = await CreateUserAsync();
        var rep = await AddRepertoireAsync(user, White + $"\n\n[Event \"m\"]\n[Black \"{chapter}\"]\n{header}\n1. d4 d5 2. c4 e6 *");

        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "Gegner", "MeinName", "lichess", "d4", "d5")).Code);
        var asWhite = await GameAsync(user, "MeinName", "Gegner", "lichess", "d4", "d5", "c4", "e6");
        Assert.Null(asWhite.Code);
        Assert.Equal(-1, asWhite.Deviation);

        Assert.True(await new RepertoireTrainingService(_db, _analyze)
            .SetChapterColorsAsync(user, rep, new Dictionary<string, string> { [chapter] = "b" }));
        Assert.Null((await GameAsync(user, "Gegner", "MeinName", "lichess", "d4", "d5")).Code);
        Assert.Equal(0, (await GameAsync(user, "MeinName", "Gegner", "lichess", "d4", "d5")).Deviation);
    }

    [Fact]
    public async Task SetChapterColors_TakesEffectImmediately()
    {
        var user = await CreateUserAsync();
        var rep = await AddRepertoireAsync(user, White);
        Assert.Null((await GameAsync(user, "MeinName", "Gegner", "lichess", "e4")).Code);

        var training = new RepertoireTrainingService(_db, _analyze);
        Assert.True(await training.SetChapterColorsAsync(user, rep, new Dictionary<string, string> { ["Offen"] = "b" }));

        Assert.Equal("no_repertoire_for_color", (await GameAsync(user, "MeinName", "Gegner", "lichess", "e4")).Code);
        Assert.Equal(-1, (await GameAsync(user, "Gegner", "MeinName", "lichess", "e4", "e5", "Nf3")).Deviation);
    }

    // ── Buchzüge ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task BookPlies_OnlyFromRepertoiresOfTheOwnSide()
    {
        var user = await CreateUserAsync();
        await AddRepertoireAsync(user, White);
        await AddRepertoireAsync(user, Black);
        var board = new Chess.ChessBoard();
        var fens = new[] { "e4", "e5", "Nc3" }.Select(san => { board.Move(san); return board.ToFen(); }).ToList();

        Assert.Equal(new[] { 0, 1 }, await _analyze.BookPliesAsync(user, fens, "white"));
        Assert.Equal(new[] { 0, 1, 2 }, await _analyze.BookPliesAsync(user, fens, "black"));
        Assert.Equal(new[] { 0, 1, 2 }, await _analyze.BookPliesAsync(user, fens));
    }
}
