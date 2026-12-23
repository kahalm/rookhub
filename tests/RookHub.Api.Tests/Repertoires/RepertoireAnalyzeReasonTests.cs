using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>
/// Die Repertoire-Prüfung sagt, WARUM eine Partie das Repertoire verlässt (Issue #4): es ist zu Ende, der Nutzer ist abgewichen oder
/// der Gegner. Vorher waren die drei Fälle in der Antwort nicht zu unterscheiden. <c>deviation</c> bleibt in jedem Fall wie zuvor.
/// Die Werte stehen hier als Text: sie sind der Vertrag mit RepCheck.
/// </summary>
public class RepertoireAnalyzeReasonTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache = new MemoryCache(new MemoryCacheOptions());

    /// <summary>Das Weiß-Repertoire aus dem Issue. Es endet mit einem schwarzen Zug, die Farbe steht deshalb dabei.</summary>
    private const string White = "[Event \"w\"]\n[Black \"Spanisch\"]\n[ChessableColor \"white\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n";

    public RepertoireAnalyzeReasonTests() =>
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose()
    {
        _db.Dispose();
        _cache.Dispose();
    }

    private async Task<int> CreateUserAsync(params string[] repertoires)
    {
        var user = new AppUser { Username = "u", Email = "u@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = user.Id, LichessUsername = "MeinName" });
        foreach (var pgn in repertoires)
        {
            var rep = new Repertoire { UserId = user.Id, Name = "r", Kind = RepertoireKind.Opening };
            _db.Repertoires.Add(rep);
            await _db.SaveChangesAsync();
            _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = pgn.Length });
        }
        await _db.SaveChangesAsync();
        return user.Id;
    }

    /// <param name="side">Seite des Nutzers; <c>null</c> = keine Namen mitgeschickt.</param>
    private Task<AnalyzeGameResponseDto> GameAsync(int userId, string? side, string moves, int maxPositions = 1000) =>
        new RepertoireAnalyzeService(_db, _cache) { PositionsPerAccount = maxPositions }.AnalyzeAsync(userId, new AnalyzeGameRequestDto
        {
            Moves = moves.Split(' ').ToList(),
            White = side == null ? null : side == "white" ? "MeinName" : "Gegner",
            Black = side == null ? null : side == "black" ? "MeinName" : "Gegner",
            Source = side == null ? null : "lichess",
        });

    [Theory]
    [InlineData("e4 e5 Nf3 Nc6 Bb5 a6 Ba4", 6, "repertoire_end")]
    [InlineData("e4 e5 Nf3 Nc6 Bc4", 4, "own_deviation")]
    [InlineData("e4 e5 Nf3 d6", 3, "opponent_deviation")]
    [InlineData("d4 d5", 0, "own_deviation")]                 // schon der erste Zug
    [InlineData("e4 e5 Nf3 Nc6 Bb5 a6", -1, null)]            // ganz im Repertoire
    public async Task Analyze_WhiteGame_NamesTheReason(string moves, int deviation, string? reason)
    {
        var user = await CreateUserAsync(White);

        var r = await GameAsync(user, "white", moves);

        Assert.Equal(deviation, r.Deviation);
        Assert.Equal(reason, r.Reason);
    }

    /// <summary>Endet das Repertoire mit dem eigenen Zug, ist die Antwort des Gegners darauf keine Abweichung.</summary>
    [Fact]
    public async Task Analyze_EndAfterTheOwnMove_IsTheEnd_NotAnOpponentDeviation()
    {
        var user = await CreateUserAsync("[Event \"w\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 *\n\n");

        Assert.Equal("repertoire_end", (await GameAsync(user, "white", "e4 e5 Nf3 Nc6")).Reason);
    }

    [Fact]
    public async Task Analyze_BlackGame_SwapsTheSides()
    {
        var user = await CreateUserAsync("[Event \"b\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 Nc6 *\n\n");

        Assert.Equal("own_deviation", (await GameAsync(user, "black", "e4 e5 Nf3 d6")).Reason);
        Assert.Equal("opponent_deviation", (await GameAsync(user, "black", "e4 e5 Nc3")).Reason);
    }

    /// <summary>Das Schwarz-Repertoire kennt 4.La4, das eigene Weiß-Repertoire endet davor: in einer Weißpartie ist dort Schluss.</summary>
    [Fact]
    public async Task Analyze_OnlyTheOtherColorContinues_IsTheEnd()
    {
        var user = await CreateUserAsync(White, "[Event \"b\"]\n[Black \"Spanisch\"]\n[ChessableColor \"black\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 *\n\n");

        Assert.Equal("repertoire_end", (await GameAsync(user, "white", "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6")).Reason);
        Assert.Equal("opponent_deviation", (await GameAsync(user, "black", "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6")).Reason);
    }

    /// <summary>Die erste Linie endet nach 2.c4. Mit 2…d5 entsteht aber eine Stellung der zweiten Linie: das Repertoire geht weiter.</summary>
    [Fact]
    public async Task Analyze_EndOfALine_ContinuedByTransposition_IsADeviation()
    {
        const string first = "[Event \"1\"]\n[Black \"Damengambit\"]\n[ChessableColor \"white\"]\n\n1. d4 e6 2. c4 *\n\n";
        const string second = "[Event \"2\"]\n[Black \"Damengambit\"]\n[ChessableColor \"white\"]\n\n1. d4 d5 2. c4 e6 3. Nc3 *\n\n";
        var user = await CreateUserAsync(first + second);

        var opponent = await GameAsync(user, "white", "d4 e6 c4 f5");
        var own = await GameAsync(user, "white", "d4 e6 c4 d5 Nf3");
        var end = await GameAsync(user, "white", "d4 e6 c4 d5 Nc3 Nf6");

        Assert.Equal((3, "opponent_deviation"), (opponent.Deviation, opponent.Reason));
        Assert.Equal((4, "own_deviation"), (own.Deviation, own.Reason));
        Assert.Equal((5, "repertoire_end"), (end.Deviation, end.Reason));
    }

    /// <summary>Auch eine Unterverwandlung ist ein legaler Zug, der weiterführt.</summary>
    [Fact]
    public async Task Analyze_ContinuationIsAnUnderpromotion_IsFound()
    {
        var user = await CreateUserAsync(
            "[Event \"w\"]\n[Black \"Offen\"]\n\n1. e4 d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 Qc7 5. bxa8=N *\n\n");

        Assert.Equal("own_deviation", (await GameAsync(user, "white", "e4 d5 exd5 c6 dxc6 Nf6 cxb7 Qc7 d4")).Reason);
    }

    /// <summary>Ohne Farbe bleibt das Ende erkennbar, wer abgewichen ist aber offen.</summary>
    [Fact]
    public async Task Analyze_SideUnknown_OnlyNamesTheEnd()
    {
        var user = await CreateUserAsync(White);

        var end = await GameAsync(user, null, "e4 e5 Nf3 Nc6 Bb5 a6 Ba4");
        var open = await GameAsync(user, null, "e4 e5 Nf3 d6");

        Assert.Equal((6, "repertoire_end"), (end.Deviation, end.Reason));
        Assert.Equal(3, open.Deviation);
        Assert.Null(open.Reason);
    }

    /// <summary>Im Teil-Set kann gerade der Folgezug fehlen: weder Ende noch Abweichung sind sicher.</summary>
    [Fact]
    public async Task Analyze_TruncatedSet_NamesNoReason()
    {
        var user = await CreateUserAsync(White);

        var r = await GameAsync(user, "white", "e4 e5 Nf3 Nc6", maxPositions: 3);

        Assert.True(r.RepertoireTruncated);
        Assert.True(r.Deviation >= 0);
        Assert.Null(r.Reason);
    }

    [Fact]
    public async Task Analyze_NothingToCompare_NamesNoReason()
    {
        var none = await CreateUserAsync();
        Assert.Null((await GameAsync(none, "white", "e4")).Reason);

        var onlyWhite = await CreateUserAsync(White);
        var r = await GameAsync(onlyWhite, "black", "e4 c5");
        Assert.Equal("no_repertoire_for_color", r.Code);
        Assert.Null(r.Reason);
    }
}
