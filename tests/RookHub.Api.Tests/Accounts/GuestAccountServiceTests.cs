using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Accounts;

/// <summary>Gastprofile der RepCheck-Erweiterung (1.171.0): anlegen, Token-Scope, Übernahme ins Konto, Kollisionen.</summary>
public class GuestAccountServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly ApiTokenService _tokens;
    private readonly ChessableImportService _chessable;
    private readonly ExternalCourseImportService _external;
    private readonly GuestAccountService _sut;

    internal const string ChessableLine =
        "[Event \"Test Book\"]\n[Round \"002.001\"]\n[White \"Line\"]\n[Result \"*\"]\n[ChessableOid \"{OID}\"]\n"
        + "[SetUp \"1\"]\n[FEN \"rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2\"]\n\n"
        + "{ [%tqu \"En\",\"Finde den Zug\"] Pointe. } 2.Nf3 Nc6 3. Bb5 $1 a6 *\n";

    internal static string Line(string oid, string round = "002.001", string moves = "2.Nf3 Nc6 3. Bb5 $1 a6") =>
        ChessableLine.Replace("{OID}", oid).Replace("002.001", round).Replace("2.Nf3 Nc6 3. Bb5 $1 a6", moves);

    private const string CoursePgn = "[Event \"Kurs\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 *\n";
    private const string CoursePgnNew = "[Event \"Kurs\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 *\n";

    public GuestAccountServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _tokens = new ApiTokenService(_db, NullLogger<ApiTokenService>.Instance);
        var repertoires = TestServices.Repertoire(_db);
        var encryption = new EncryptionService(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" }).Build());
        var proxy = new ChessableProxyService(new HttpClient(new Unreachable()) { BaseAddress = new Uri("http://pc:8080") });
        var queue = new NoOpBackgroundTaskQueue();
        _chessable = new ChessableImportService(_db, encryption, proxy, repertoires, new PgnImportService(_db), queue,
            new NotificationService(_db), new ChessableBearerBreaker(_db, queue, NullLogger<ChessableBearerBreaker>.Instance),
            new ChessableRateLimiter(_db, new ConfigurationBuilder().Build()), NullLogger<ChessableImportService>.Instance);
        _external = new ExternalCourseImportService(_db, repertoires, new PgnImportService(_db));
        _sut = new GuestAccountService(_db, _tokens, _chessable, _external, repertoires, NullLogger<GuestAccountService>.Instance);
    }

    private sealed class Unreachable : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => throw new HttpRequestException("Connection refused");
    }

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> RealUserAsync(string name = "echt")
    {
        var u = new AppUser { Username = name, PasswordHash = "h" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    [Fact]
    public async Task CreateAsync_GuestWithExtensionToken()
    {
        var created = await _sut.CreateAsync("Firefox");

        Assert.True(created.Guest);
        Assert.StartsWith(GuestAccountService.UsernamePrefix, created.Username);
        Assert.StartsWith(ApiTokenService.Prefix, created.Token);
        var token = await _tokens.FindValidAsync(created.Token);
        Assert.NotNull(token);
        Assert.Equal(ApiTokenService.DefaultScope, token!.Scope);
        Assert.Equal(created.TokenId, token.Id);
        Assert.Equal("RepCheck-Gast (Firefox)", token.Name);
        var user = await _db.AppUsers.Include(u => u.Profile).FirstAsync(u => u.Id == token.UserId);
        Assert.True(user.IsGuest);
        Assert.Null(user.Email);
        Assert.NotNull(user.Profile);
    }

    [Fact]
    public async Task CreateAsync_TwoGuests_DifferentNames_NoLimitPerGuest()
    {
        var a = await _sut.CreateAsync(null);
        var b = await _sut.CreateAsync("<script>");
        Assert.NotEqual(a.Username, b.Username);
        Assert.Equal("RepCheck-Gast (Browser)", (await _tokens.FindValidAsync(b.Token))!.Name);
    }

    [Fact]
    public async Task Merge_MovesVideoLinksWithMetadata_NoDuplicateWhenAccountHasVideo()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var f1 = new VideoFile { Source = "chessly", VimeoId = "111", FileName = "files/chessly/a.mp4", DurationSec = 60 };
        var f2 = new VideoFile { Source = "chessly", VimeoId = "222", FileName = "files/chessly/b.mp4", DurationSec = 60 };
        _db.VideoFiles.AddRange(f1, f2);
        await _db.SaveChangesAsync();
        _db.UserVideos.AddRange(
            new UserVideo { UserId = guestId, VideoFileId = f1.Id, Source = "chessly", VimeoId = "111", Title = "Gast 1", CourseTitle = "Kurs G" },
            new UserVideo { UserId = guestId, VideoFileId = f2.Id, Source = "chessly", VimeoId = "222", Title = "Gast 2" },
            new UserVideo { UserId = target.Id, VideoFileId = f2.Id, Source = "chessly", VimeoId = "222", Title = "Konto 2" });
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(1, result.VideosMoved);
        var mine = await _db.UserVideos.Where(v => v.UserId == target.Id).OrderBy(v => v.VimeoId).ToListAsync();
        Assert.Equal([("111", "Gast 1", "Kurs G"), ("222", "Konto 2", null)], mine.Select(v => (v.VimeoId, v.Title, v.CourseTitle)));
        Assert.Equal("222", (await _db.UserVideos.SingleAsync(v => v.UserId == guestId)).VimeoId);   // bleibt am Gast, keine Dublette
    }

    [Fact]
    public async Task Merge_MovesCourseVideoLists()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        _db.UserCourseVideoLists.Add(new UserCourseVideoList { UserId = guestId, Source = "chessable", CourseId = "295333", VideoCount = 5, Complete = true });
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal((target.Id, 5), await _db.UserCourseVideoLists.Select(l => ValueTuple.Create(l.UserId, l.VideoCount)).SingleAsync());
    }

    [Fact]
    public async Task Merge_VideoProgress_FollowsMovedLink_AndFillsAccountLinkWithoutOwnProgress()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var f1 = new VideoFile { Source = "chessly", VimeoId = "111", FileName = "files/chessly/a.mp4", DurationSec = 60 };
        var f2 = new VideoFile { Source = "chessly", VimeoId = "222", FileName = "files/chessly/b.mp4", DurationSec = 60 };
        var f3 = new VideoFile { Source = "chessly", VimeoId = "333", FileName = "files/chessly/c.mp4", DurationSec = 60 };
        _db.VideoFiles.AddRange(f1, f2, f3);
        await _db.SaveChangesAsync();
        var g1 = new UserVideo { UserId = guestId, VideoFileId = f1.Id, Source = "chessly", VimeoId = "111", Title = "G1" };
        var g2 = new UserVideo { UserId = guestId, VideoFileId = f2.Id, Source = "chessly", VimeoId = "222", Title = "G2" };
        var g3 = new UserVideo { UserId = guestId, VideoFileId = f3.Id, Source = "chessly", VimeoId = "333", Title = "G3" };
        var t2 = new UserVideo { UserId = target.Id, VideoFileId = f2.Id, Source = "chessly", VimeoId = "222", Title = "T2" };
        var t3 = new UserVideo { UserId = target.Id, VideoFileId = f3.Id, Source = "chessly", VimeoId = "333", Title = "T3" };
        _db.UserVideos.AddRange(g1, g2, g3, t2, t3);
        await _db.SaveChangesAsync();
        var watched = new DateTime(2026, 12, 20, 10, 0, 0, DateTimeKind.Utc);
        _db.UserVideoProgress.AddRange(
            new UserVideoProgress { UserVideoId = g1.Id, PositionSec = 10, DurationSec = 60, UpdatedAt = watched },
            new UserVideoProgress { UserVideoId = g2.Id, PositionSec = 60, DurationSec = 60, WatchedAt = watched, UpdatedAt = watched },
            new UserVideoProgress { UserVideoId = g3.Id, PositionSec = 50, DurationSec = 60, UpdatedAt = watched },
            new UserVideoProgress { UserVideoId = t3.Id, PositionSec = 5, DurationSec = 60, UpdatedAt = watched });
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        _db.ChangeTracker.Clear();
        Assert.Equal(10, (await _db.UserVideoProgress.SingleAsync(p => p.UserVideoId == g1.Id)).PositionSec);   // zieht mit der Verknüpfung
        Assert.Equal(target.Id, (await _db.UserVideos.SingleAsync(v => v.Id == g1.Id)).UserId);
        Assert.Equal(watched, (await _db.UserVideoProgress.SingleAsync(p => p.UserVideoId == t2.Id)).WatchedAt);  // Konto hatte keinen
        Assert.Equal(5, (await _db.UserVideoProgress.SingleAsync(p => p.UserVideoId == t3.Id)).PositionSec);      // eigener bleibt
    }

    [Fact]
    public async Task Merge_MovesProgressInSharedVideos_AccountKeepsItsOwn()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var owner = new AppUser { Username = "besitzer", Email = "besitzer@example.org", PasswordHash = "x" };
        _db.AppUsers.Add(owner);
        await _db.SaveChangesAsync();
        UserVideo V(string vimeo) => new()
        {
            UserId = owner.Id, Source = "chessly", VimeoId = vimeo, Title = vimeo,
            File = new VideoFile { Source = "chessly", VimeoId = vimeo, FileName = vimeo + ".mp4", DurationSec = 60 },
        };
        var (v1, v2) = (V("1"), V("2"));
        _db.UserVideos.AddRange(v1, v2);
        await _db.SaveChangesAsync();
        _db.UserVideoSharedProgress.AddRange(
            new UserVideoSharedProgress { UserId = guestId, UserVideoId = v1.Id, PositionSec = 10 },
            new UserVideoSharedProgress { UserId = guestId, UserVideoId = v2.Id, PositionSec = 20 },
            new UserVideoSharedProgress { UserId = target.Id, UserVideoId = v2.Id, PositionSec = 5 });
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        _db.ChangeTracker.Clear();
        Assert.Equal(new[] { (target.Id, v1.Id, 10d), (target.Id, v2.Id, 5d) },
            (await _db.UserVideoSharedProgress.OrderBy(p => p.UserVideoId).ToListAsync()).Select(p => (p.UserId, p.UserVideoId, p.PositionSec)).ToArray());
    }

    [Fact]
    public async Task Merge_MovesRepertoiresAndRows_RevokesGuestTokens()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _external.ImportAsync(guestId, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "london", CourseName = "London", Pgn = CoursePgn });
        _db.RememberedPositions.Add(new RememberedPosition { UserId = guestId, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1" });
        _db.ChessableReviewLines.Add(new ChessableReviewLine { UserId = guestId, Bid = "1", Oid = "5", Json = "{}" });
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.True(result.Merged);
        Assert.Equal(guest.Username, result.GuestUsername);
        Assert.Equal(1, result.RepertoiresMoved);
        Assert.Equal(2, result.RowsMoved);
        var rep = await _db.Repertoires.SingleAsync();
        Assert.Equal(target.Id, rep.UserId);
        Assert.Equal("London", rep.Name);
        Assert.Equal(target.Id, (await _db.RememberedPositions.SingleAsync()).UserId);
        Assert.Null(await _tokens.FindValidAsync(guest.Token));
        var g = await _db.AppUsers.FirstAsync(u => u.Id == guestId);
        Assert.Equal(target.Id, g.GuestMergedIntoUserId);
        Assert.NotNull(g.GuestMergedAt);

        // Zweite Übernahme: Token ist widerrufen.
        var again = await Assert.ThrowsAsync<GuestMergeException>(() => _sut.MergeAsync(target.Id, guest.Token));
        Assert.Equal(GuestAccountService.ErrGuestTokenInvalid, again.Code);
    }

    [Fact]
    public async Task Merge_MovesSavedGamesAnalysesWatchersNotificationsAndSharedLines()
    {
        // Seit 1.179.0 dürfen Gäste Partien speichern/analysieren und Linien teilen — das muss bei der Übernahme mitkommen.
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var analysis = new GameAnalysis { UserId = guestId, Pgn = "1. e4 *", StartFen = "start" };
        _db.GameAnalyses.Add(analysis);
        await _db.SaveChangesAsync();
        _db.SavedGames.AddRange(
            new SavedGame { UserId = guestId, Source = "lichess", ExternalId = "neu12345", Pgn = "1. e4 *", ShareToken = "tok-neu", GameAnalysisId = analysis.Id },
            new SavedGame { UserId = guestId, Source = "lichess", ExternalId = "beide123", Pgn = "1. d4 *", ShareToken = "tok-gast" },
            new SavedGame { UserId = guestId, Source = "lichess", Pgn = "1. c4 *", ShareToken = "tok-ohne" },
            new SavedGame { UserId = target.Id, Source = "lichess", ExternalId = "beide123", Pgn = "1. d4 *", ShareToken = "tok-konto" });
        _db.GameAnalysisWatchers.Add(new GameAnalysisWatcher { UserId = guestId, GameAnalysisId = analysis.Id, Link = "/games/1" });
        _db.Notifications.Add(new Notification { UserId = guestId, Type = NotificationType.GameAnalysisFinished });
        _db.SharedLines.AddRange(
            new SharedLine { OwnerUserId = guestId, LineHash = "a", ShareToken = "l-a", Pgn = "1. e4 *" },
            new SharedLine { OwnerUserId = guestId, LineHash = "b", ShareToken = "l-b", Pgn = "1. d4 *" },
            new SharedLine { OwnerUserId = target.Id, LineHash = "b", ShareToken = "l-b2", Pgn = "1. d4 *" });
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.True(result.Merged);
        var games = await _db.SavedGames.AsNoTracking().ToListAsync();
        Assert.Equal(target.Id, games.Single(g => g.ShareToken == "tok-neu").UserId);
        Assert.Equal(analysis.Id, games.Single(g => g.ShareToken == "tok-neu").GameAnalysisId);   // Verknüpfung + Link bleiben
        Assert.Equal(target.Id, games.Single(g => g.ShareToken == "tok-ohne").UserId);
        Assert.Equal(guestId, games.Single(g => g.ShareToken == "tok-gast").UserId);           // Konto hat die Partie schon
        Assert.Equal(target.Id, (await _db.GameAnalyses.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(target.Id, (await _db.GameAnalysisWatchers.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(target.Id, (await _db.Notifications.AsNoTracking().SingleAsync()).UserId);
        var lines = await _db.SharedLines.AsNoTracking().ToListAsync();
        Assert.Equal(target.Id, lines.Single(l => l.ShareToken == "l-a").OwnerUserId);
        Assert.Equal(guestId, lines.Single(l => l.ShareToken == "l-b").OwnerUserId);             // gleiche Linie im Konto
        Assert.Equal(6, result.RowsMoved);
    }

    [Fact]
    public async Task Merge_ExternalCourseAsCourse_ImportedIntoAccount()
    {
        // course-import mit Ziel „course" (1.173.0): der Kurs des Gasts kommt als Kurs ins Konto.
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var pgn = RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Pgn3Games;
        await _external.ImportAsync(guestId, RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Input(pgn, "endgame"));

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(1, result.CoursesMerged);
        Assert.Equal(0, result.RepertoiresMoved);
        var mine = await _external.GetAsync(target.Id, "chessly", "fd553528-dcac-4f4f-a735-774502af7612");
        Assert.True(mine.Found);
        Assert.Equal("course", mine.Target);
        Assert.Equal(pgn, mine.Pgn);
        var book = await _db.Books.SingleAsync(b => b.OwnerUserId == target.Id);
        Assert.Equal("endgame", book.Themes);
        Assert.Equal("Tactics Masterclass", book.DisplayName);
        Assert.Equal(3, await _db.BookPuzzles.CountAsync(p => p.BookId == book.Id));
    }

    /// <summary>Ein gespeicherter Kurs jenseits der Grenze für Varianten in Varianten bleibt liegen, die Übernahme läuft durch.</summary>
    [Fact]
    public async Task Merge_ExternalCourse_NestedTooDeeply_StaysBehind()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var pgn = RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Pgn3Games;
        await _external.ImportAsync(guestId, RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Input(pgn));
        var book = await _db.Books.Include(b => b.Source).SingleAsync(b => b.OwnerUserId == guestId);
        book.Source.SourcePgn = pgn.Replace("3. Nc3", "3. Nc3 " + string.Concat(Enumerable.Repeat("(3. Nf3 ", 65)) + new string(')', 65));
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(0, result.CoursesMerged);
        Assert.False(await _db.Books.AnyAsync(b => b.OwnerUserId == target.Id));
        Assert.Null(await _tokens.FindValidAsync(guest.Token));   // die Übernahme ist abgeschlossen
    }

    [Theory]
    [InlineData("chessly-u42-fd553528-dcac-4f4f-a735-774502af7612.pgn", 42, "chessly", "fd553528-dcac-4f4f-a735-774502af7612")]
    [InlineData("chessly-u42-abc.pgn", 43, null, null)]
    [InlineData("chessable-u42-123.pgn", 42, null, null)]
    [InlineData("user-u42-abc.pgn", 42, null, null)]
    [InlineData("chessly-u42-.pgn", 42, null, null)]
    public void ExternalCourseBookOf_ParsesOwnCourseFileNames(string fileName, int userId, string? source, string? courseId)
    {
        var res = GuestAccountService.ExternalCourseBookOf(fileName, userId);
        Assert.Equal(source, res?.Source);
        Assert.Equal(courseId, res?.CourseId);
    }

    [Fact]
    public async Task Merge_SameExternalCourse_NewerGuestVersionWins()
    {
        var target = await RealUserAsync();
        await _external.ImportAsync(target.Id, new ExternalCourseImportInputDto { Source = "chesscom", CourseId = "kurs", CourseName = "Kurs", Pgn = CoursePgn });
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _external.ImportAsync(guestId, new ExternalCourseImportInputDto { Source = "chesscom", CourseId = "kurs", CourseName = "Kurs", Pgn = CoursePgnNew });
        var gf = await _db.RepertoireFiles.Where(f => f.Repertoire.UserId == guestId).SingleAsync();
        gf.UploadedAt = DateTime.UtcNow.AddMinutes(5);
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(1, result.RepertoiresMerged);
        Assert.Equal(0, result.RepertoiresMoved);
        Assert.Single(await _db.Repertoires.Where(r => r.UserId == target.Id).ToListAsync());
        var stored = await _external.GetAsync(target.Id, "chesscom", "kurs");
        Assert.Equal(CoursePgnNew, stored.Pgn);
        // Die Gast-Kopie bleibt liegen (kein Aufräumen).
        Assert.Single(await _db.Repertoires.Where(r => r.UserId == guestId).ToListAsync());
    }

    [Fact]
    public async Task Merge_SameExternalCourse_OlderGuestVersionLeavesAccountAlone()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _external.ImportAsync(guestId, new ExternalCourseImportInputDto { Source = "chesscom", CourseId = "kurs", Pgn = CoursePgnNew });
        await _external.ImportAsync(target.Id, new ExternalCourseImportInputDto { Source = "chesscom", CourseId = "kurs", Pgn = CoursePgn });
        var tf = await _db.RepertoireFiles.Where(f => f.Repertoire.UserId == target.Id).SingleAsync();
        tf.UploadedAt = DateTime.UtcNow.AddMinutes(5);
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(CoursePgn, (await _external.GetAsync(target.Id, "chesscom", "kurs")).Pgn);
    }

    [Fact]
    public async Task Merge_NameTaken_RenamesMovedRepertoire()
    {
        var target = await RealUserAsync();
        await _external.ImportAsync(target.Id, new ExternalCourseImportInputDto { Source = "chessly", CourseId = "a", CourseName = "Caro-Kann", Pgn = CoursePgn });
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _external.ImportAsync(guestId, new ExternalCourseImportInputDto { Source = "chessly", CourseId = "b", CourseName = "Caro-Kann", Pgn = CoursePgn });

        await _sut.MergeAsync(target.Id, guest.Token);

        var names = await _db.Repertoires.Where(r => r.UserId == target.Id).Select(r => r.Name).OrderBy(n => n).ToListAsync();
        Assert.Equal(new[] { "Caro-Kann", "Caro-Kann (Gast)" }, names);
    }

    [Fact]
    public async Task Merge_SameChessableRepertoire_AppendsLinesIntoAccount()
    {
        var target = await RealUserAsync();
        await _chessable.AppendLiveAsync(target.Id, "4711", Line("100"), "Kurs", "repertoire");
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _chessable.AppendLiveAsync(guestId, "4711", Line("100") + "\n" + Line("101", "002.002", "2.Nc3 Nf6 3. f4 d5"), "Kurs", "repertoire");

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(1, result.RepertoiresMerged);
        var rep = await _db.Repertoires.Include(r => r.Files).SingleAsync(r => r.UserId == target.Id);
        var text = string.Concat(rep.Files.Select(f => f.PgnContent));
        Assert.Contains("\"101\"", text);
        Assert.Single(System.Text.RegularExpressions.Regex.Matches(text, "ChessableOid \"100\""));
    }

    [Fact]
    public async Task Merge_ChessableBook_LandsInAccountBook()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _chessable.AppendLiveAsync(guestId, "4711", Line("100"), "Mein Kurs", "book");
        Assert.True(await _db.Books.AnyAsync(b => b.FileName == $"chessable-u{guestId}-4711.pgn"));

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        Assert.Equal(1, result.CoursesMerged);
        var book = await _db.Books.SingleAsync(b => b.FileName == $"chessable-u{target.Id}-4711.pgn");
        Assert.Equal(target.Id, book.OwnerUserId);
        Assert.True(await _db.BookPuzzles.AnyAsync(p => p.BookId == book.Id));
    }

    [Fact]
    public async Task Merge_ReviewLineCollision_KeepsAccountRow()
    {
        var target = await RealUserAsync();
        _db.ChessableReviewLines.Add(new ChessableReviewLine { UserId = target.Id, Bid = "1", Oid = "5", Json = "{\"own\":1}" });
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        _db.ChessableReviewLines.Add(new ChessableReviewLine { UserId = guestId, Bid = "1", Oid = "5", Json = "{}" });
        _db.ChessableReviewLines.Add(new ChessableReviewLine { UserId = guestId, Bid = "1", Oid = "6", Json = "{}" });
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        var mine = await _db.ChessableReviewLines.Where(r => r.UserId == target.Id).OrderBy(r => r.Oid).ToListAsync();
        Assert.Equal(new[] { "5", "6" }, mine.Select(r => r.Oid));
        Assert.Equal("{\"own\":1}", mine[0].Json);
    }

    [Fact]
    public async Task Merge_CallerIsGuest_Refused()
    {
        var a = await _sut.CreateAsync(null);
        var b = await _sut.CreateAsync(null);
        var callerId = (await _tokens.FindValidAsync(a.Token))!.UserId;
        var ex = await Assert.ThrowsAsync<GuestMergeException>(() => _sut.MergeAsync(callerId, b.Token));
        Assert.Equal(GuestAccountService.ErrCallerIsGuest, ex.Code);
    }

    [Fact]
    public async Task Merge_TokenOfRealAccount_IsNotAGuestToken()
    {
        var target = await RealUserAsync();
        var other = await RealUserAsync("anderer");
        var otherToken = await _tokens.CreateAsync(other.Id, "RepCheck", "extension", null);
        var ex = await Assert.ThrowsAsync<GuestMergeException>(() => _sut.MergeAsync(target.Id, otherToken.RawToken));
        Assert.Equal(GuestAccountService.ErrGuestTokenInvalid, ex.Code);
        Assert.NotNull(await _tokens.FindValidAsync(otherToken.RawToken));
        await Assert.ThrowsAsync<GuestMergeException>(() => _sut.MergeAsync(target.Id, null));
    }

    [Theory]
    [InlineData("chessiverse-london.pgn", "chessiverse", "london")]
    [InlineData("chessly-0f3a-b2.pgn", "chessly", "0f3a-b2")]
    [InlineData("chessable-4711.pgn", null, null)]
    [InlineData("upload.pgn", null, null)]
    public void ExternalCourseOf_ParsesCourseImportFiles(string file, string? source, string? id)
    {
        var parsed = GuestAccountService.ExternalCourseOf(file);
        Assert.Equal(source, parsed?.Source);
        Assert.Equal(id, parsed?.CourseId);
    }

    [Fact]
    public void FreeName_AddsGuestSuffix()
    {
        Assert.Equal("X", GuestAccountService.FreeName("X", new[] { "Y" }));
        Assert.Equal("X (Gast)", GuestAccountService.FreeName("X", new[] { "x" }));
        Assert.Equal("X (Gast 2)", GuestAccountService.FreeName("X", new[] { "X", "X (Gast)" }));
        Assert.True(GuestAccountService.FreeName(new string('a', 200), new[] { new string('a', 200) }).Length <= 200);
    }

    [Fact]
    public async Task UserSearch_DoesNotListGuests()
    {
        var real = await RealUserAsync("gastwirt");
        await _sut.CreateAsync(null);
        var hits = await TestServices.Friends(_db).SearchUsersAsync("gast", 0);
        Assert.Equal(new[] { real.Id }, hits.Select(h => h.UserId));
    }

    [Fact]
    public async Task Merge_ChessableBookProgress_MovesToAccountLines_NewerWins_NoDuplicates()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync(null);
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        await _chessable.AppendLiveAsync(guestId, "4711", Line("100") + "\n\n" + Line("101", "002.002", "2.Nc3 Nf6"), "Kurs", "book");
        await _chessable.AppendLiveAsync(target.Id, "4711", Line("100"), "Kurs", "book");
        var gBook = await _db.Books.SingleAsync(b => b.FileName == $"chessable-u{guestId}-4711.pgn");
        var tBook = await _db.Books.SingleAsync(b => b.FileName == $"chessable-u{target.Id}-4711.pgn");
        var g100 = await _db.BookPuzzles.SingleAsync(p => p.BookId == gBook.Id && p.ChessableOid == "100");
        var g101 = await _db.BookPuzzles.SingleAsync(p => p.BookId == gBook.Id && p.ChessableOid == "101");
        var t100 = await _db.BookPuzzles.SingleAsync(p => p.BookId == tBook.Id && p.ChessableOid == "100");
        var old = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        var neu = old.AddDays(5);
        // Konto hat Linie 100 schon (älter) samt einem Versuch, der beim Gast genauso steht.
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = target.Id, BookId = tBook.Id, BookPuzzleId = t100.Id, SolvedAt = old, TimeSeconds = 99 });
        _db.CourseAttempts.Add(new CourseAttempt { UserId = target.Id, BookId = tBook.Id, BookPuzzleId = t100.Id, AttemptedAt = old, Solved = true });
        _db.CoursePuzzleResults.AddRange(
            new CoursePuzzleResult { UserId = guestId, BookId = gBook.Id, BookPuzzleId = g100.Id, SolvedAt = neu, TimeSeconds = 7 },
            new CoursePuzzleResult { UserId = guestId, BookId = gBook.Id, BookPuzzleId = g101.Id, SolvedAt = neu, TimeSeconds = 0 });
        _db.CourseAttempts.AddRange(
            new CourseAttempt { UserId = guestId, BookId = gBook.Id, BookPuzzleId = g100.Id, AttemptedAt = old, Solved = true },
            new CourseAttempt { UserId = guestId, BookId = gBook.Id, BookPuzzleId = g100.Id, AttemptedAt = neu, Solved = false });
        _db.CourseProgresses.Add(new CourseProgress { UserId = guestId, BookId = gBook.Id, LastMode = "training", UpdatedAt = neu });
        _db.CoursePins.Add(new CoursePin { UserId = guestId, BookId = gBook.Id });
        _db.CourseFlashcardMarks.Add(new CourseFlashcardMark { UserId = guestId, BookId = gBook.Id, BookPuzzleId = g101.Id });
        await _db.SaveChangesAsync();

        var result = await _sut.MergeAsync(target.Id, guest.Token);

        var t101 = await _db.BookPuzzles.SingleAsync(p => p.BookId == tBook.Id && p.ChessableOid == "101");
        var mine = await _db.CoursePuzzleResults.AsNoTracking().Where(r => r.UserId == target.Id).ToListAsync();
        Assert.Equal(2, mine.Count);
        Assert.All(mine, r => Assert.Equal(tBook.Id, r.BookId));
        Assert.Equal(neu, mine.Single(r => r.BookPuzzleId == t100.Id).SolvedAt);    // neuere Lösung des Gasts gewinnt
        Assert.Equal(7, mine.Single(r => r.BookPuzzleId == t100.Id).TimeSeconds);
        Assert.Contains(mine, r => r.BookPuzzleId == t101.Id);
        Assert.Equal(2, await _db.CourseAttempts.CountAsync(a => a.UserId == target.Id && a.BookPuzzleId == t100.Id)); // gleicher Versuch nur einmal
        Assert.Equal("training", (await _db.CourseProgresses.SingleAsync(p => p.UserId == target.Id && p.BookId == tBook.Id)).LastMode);
        Assert.True(await _db.CoursePins.AnyAsync(p => p.UserId == target.Id && p.BookId == tBook.Id));
        Assert.True(await _db.CourseFlashcardMarks.AnyAsync(m => m.UserId == target.Id && m.BookPuzzleId == t101.Id));
        Assert.Equal(2, await _db.CoursePuzzleResults.CountAsync(r => r.UserId == guestId));   // Kopie bleibt am Gast
        Assert.True(result.CourseProgressMerged >= 6);
    }

    [Fact]
    public async Task Merge_ExternalCourseProgress_MapsByLine()
    {
        var target = await RealUserAsync();
        var guest = await _sut.CreateAsync("Chrome");
        var guestId = (await _tokens.FindValidAsync(guest.Token))!.UserId;
        var pgn = RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Pgn3Games;
        await _external.ImportAsync(guestId, RookHub.Api.Tests.Repertoires.ExternalCourseImportCourseTargetTests.Input(pgn, "endgame"));
        var gBook = await _db.Books.SingleAsync(b => b.OwnerUserId == guestId);
        var gLines = await _db.BookPuzzles.Where(p => p.BookId == gBook.Id).OrderBy(p => p.Id).ToListAsync();
        _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = guestId, BookId = gBook.Id, BookPuzzleId = gLines[1].Id });
        _db.BookPuzzleAttempts.Add(new BookPuzzleAttempt { UserId = guestId, BookPuzzleId = gLines[1].Id, Solved = true, AttemptedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();

        await _sut.MergeAsync(target.Id, guest.Token);

        var tBook = await _db.Books.SingleAsync(b => b.OwnerUserId == target.Id);
        var tLine = await _db.BookPuzzles.SingleAsync(p => p.BookId == tBook.Id && p.Round == gLines[1].Round);
        var r = await _db.CoursePuzzleResults.SingleAsync(x => x.UserId == target.Id);
        Assert.Equal(tBook.Id, r.BookId);
        Assert.Equal(tLine.Id, r.BookPuzzleId);
        Assert.Equal(tLine.Id, (await _db.BookPuzzleAttempts.SingleAsync(a => a.UserId == target.Id)).BookPuzzleId);
    }

    /// <summary>Kapitel eines Kurses mit Lektionskennungen; je Linie (Lektion, Runde, Titel, Züge).</summary>
    private static string Course(params (int Lesson, string Round, string Title, string Moves)[] lines) => string.Join("\n", lines.Select(l =>
        $"[Event \"Kurs\"]\n[Round \"{l.Round}\"]\n[White \"{l.Title}\"]\n[Black \"Kapitel 1\"]\n[Result \"*\"]\n"
        + $"[ChesslyLessonId \"0b5c4d1e-3333-4f9b-9a51-{l.Lesson:d12}\"]\n[ChesslyLine \"1\"]\n\n{l.Moves} *\n"));

    private async Task<Dictionary<string, int>> CourseAsync(int userId, string pgn)
    {
        var imported = await _external.ImportAsync(userId, new RookHub.Api.DTOs.Repertoires.ExternalCourseImportInputDto
        {
            Source = "chessly", CourseId = "kurs-1", CourseName = "Kurs", Kind = "tactics", Target = "course", Pgn = pgn,
        });
        return await _db.BookPuzzles.Where(p => p.BookId == imported.CourseId).ToDictionaryAsync(p => p.Title!, p => p.Id);
    }

    /// <summary>Beide Kurse sind verschieden alt: im Konto kam vorne eine Lektion dazu, die Rundennummern sind verschoben, und eine
    /// Linie ist überarbeitet. Zugeordnet wird nach Lektion und Inhalt; die Nummer allein ordnet nichts zu.</summary>
    [Fact]
    public async Task Merge_CourseWithShiftedRounds_MapsByLessonAndContent_NeverByRoundAlone()
    {
        const string a = "1. e4 e5 2. Nf3 Nc6 3. Bb5", b = "1. d4 d5 2. c4 e6 3. Nc3", bLonger = "1. d4 d5 2. c4 e6 3. Nc3 Nf6",
            c = "1. c4 e5 2. Nc3 Nf6 3. g3", neu = "1. Nf3 d5 2. g3 Nf6 3. Bg2";
        var target = await RealUserAsync();
        var guestId = (await _tokens.FindValidAsync((await _sut.CreateAsync(null)).Token))!.UserId;
        var guest = await CourseAsync(guestId, Course((1, "1.1", "A", a), (2, "2.1", "B", b), (4, "4.1", "C", c)));
        var mine = await CourseAsync(target.Id, Course((3, "1.1", "Neu", neu), (1, "2.1", "A", a), (2, "3.1", "B", bLonger), (5, "4.1", "D", "1. f4 d5 2. Nf3 g6")));
        var guestBook = await _db.Books.SingleAsync(x => x.OwnerUserId == guestId);
        foreach (var id in guest.Values)
            _db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = guestId, BookId = guestBook.Id, BookPuzzleId = id, SolvedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();

        await GuestCourseProgressMerger.MergeAsync(_db, guestId, target.Id);

        var solved = await _db.CoursePuzzleResults.Where(r => r.UserId == target.Id).Select(r => r.BookPuzzleId).ToListAsync();
        Assert.Equal(new[] { mine["A"], mine["B"] }.Order(), solved.Order());   // C gibt es im Konto nicht, D und Neu bleiben offen
    }

    [Fact]
    public void MapRows_OidThenIdentityThenContent_TheRoundAloneMapsNothing()
    {
        BookPuzzle L(int id, string round, string moves, string? oid = null) => new() { Id = id, Round = round, Fen = "fen", Moves = moves, ChessableOid = oid };
        var map = CourseLineIdentity.MapRows("a.pgn",
            [L(1, "1", "e2e4", "A"), L(2, "9", "d2d4"), L(3, "3", "c2c4"), L(4, "4", "b2b4 b7b5", "B"), L(5, "5", "g2g3 g7g6"), L(6, "6", "a2a4 a7a5")], null,
            "b.pgn",
            [L(10, "7", "h2h4", "A"), L(20, "2", "d2d4"), L(30, "3", "g1f3"), L(40, "8", "b2b4 b7b5", "C"), L(50, "5", "g2g3 g7g6 f1g2")], null);
        Assert.Equal(10, map[1]);   // Oid
        Assert.Equal(20, map[2]);   // gleicher Inhalt, andere Runde
        Assert.False(map.ContainsKey(3));   // gleiche Runde, andere Linie
        Assert.Equal(40, map[4]);   // andere Oid, aber dieselbe Aufgabe
        Assert.Equal(50, map[5]);   // gleiche Runde und erkennbar dieselbe Linie, verlängert
        Assert.False(map.ContainsKey(6));
    }

    /// <summary>Zwei gleichzeitige Übernahmen desselben Gastprofils: genau eine gelingt, die Partien ziehen einmal um.</summary>
    [Fact]
    public async Task Merge_TwiceAtOnce_OnlyOneTakesTheProfileOver()
    {
        var first = await RealUserAsync("eins");
        var second = await RealUserAsync("zwei");
        var guest = await _sut.CreateAsync("Chrome");
        var merges = new TaskCompletionSource();
        var entered = 0;
        _sut.MergeEntered = async () => { if (Interlocked.Increment(ref entered) == 1) await merges.Task; };

        var a = _sut.MergeAsync(first.Id, guest.Token);
        var b = _sut.MergeAsync(second.Id, guest.Token);
        merges.SetResult();

        Assert.True((await a).Merged);
        var ex = await Assert.ThrowsAsync<GuestMergeException>(() => b);
        Assert.Equal(GuestAccountService.ErrGuestTokenInvalid, ex.Code);
        Assert.Equal(first.Id, (await _db.AppUsers.AsNoTracking().SingleAsync(u => u.IsGuest)).GuestMergedIntoUserId);
    }
}
