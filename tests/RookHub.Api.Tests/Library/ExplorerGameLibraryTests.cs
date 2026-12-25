using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Library;

/// <summary>
/// Explorer-/Lichess-Partie als Punktepartie (1.137.0): wiederfinden über den Zughash, sonst einlesen und anfordern —
/// ohne Dubletten, auch beim zweiten Mal.
/// </summary>
public class ExplorerGameLibraryTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly FakeLibrary _games;

    private const string Bacrot = """
[Event "Test Masters"]
[White "Bacrot, Etienne"]
[Black "Pujos, Joel"]
[Result "1-0"]
[Date "2003.??.??"]

1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 1-0
""";

    /// <summary>Dieselben Züge, andere Kopfzeilen und mit Kommentar — wie aus einer gekauften Sammlung.</summary>
    private const string Annotated = """
[Event "Sammlung"]
[White "Bacrot"]
[Black "Pujos"]
[Result "1-0"]

1. e4 e5 2. f4 {Königsgambit} exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 1-0
""";

    private sealed class FakeLibrary(AppDbContext db, LibraryGameService library, string? pgn)
        : ExplorerGameLibrary(db,
            new LocalExplorerClient(new HttpClient(), NullLogger<LocalExplorerClient>.Instance),
            new LichessGameClient(new HttpClient(), new ConfigurationBuilder().Build(), NullLogger<LichessGameClient>.Instance),
            library, new MemoryCache(new MemoryCacheOptions()))
    {
        public string? Pgn { get; set; } = pgn;
        public bool Master { get; set; }
        public int Fetches { get; private set; }
        public override Task<LichessFetch<string>> PgnAsync(string source, string id, CancellationToken ct)
        {
            Fetches++;
            return Task.FromResult(new LichessFetch<string>(true, Pgn, Master: Master));
        }
    }

    public ExplorerGameLibraryTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var jobs = new AnalysisJobService(_db, null);
        var comments = new CommentSetService(_db, NullLogger<CommentSetService>.Instance);
        var analyses = new GameAnalysisService(_db, jobs, comments, NullLogger<GameAnalysisService>.Instance);
        _games = new FakeLibrary(_db, TestServices.LibraryGames(_db, analyses), Bacrot);
    }

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> UserAsync()
    {
        var user = new AppUser { Username = "u", Email = "u@t.com", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = user.Id, User = user, EncryptedToken = "enc", BackgroundEngineIds = "eei_u" });
        await _db.SaveChangesAsync();
        return user;
    }

    private async Task<LibraryGame> LibraryAsync(string pgn, LibraryGameStatus status = LibraryGameStatus.New)
    {
        var g = PgnParser.SplitGames(pgn).First();
        var row = LibraryGameReader.From(pgn, g.Headers, g.MoveText, "sammlung.pgn")!;
        row.Status = status;
        _db.LibraryGames.Add(row);
        await _db.SaveChangesAsync();
        return row;
    }

    [Theory]
    [InlineData("masters", "n16zQTOA", "n16zQTOA")]
    [InlineData("lichess", "NqQzxGhB", "NqQzxGhB")]
    [InlineData("lichess", "NqQzxGhBabcd", "NqQzxGhB")]   // Spieler-Adresse: Partie + Farbe
    [InlineData("lichess", "../x", null)]
    [InlineData("masters", "NqQzxGhBabcd", null)]
    [InlineData("chesscom", "NqQzxGhB", null)]
    public void NormalizeId_jeQuelle(string source, string id, string? expected)
        => Assert.Equal(expected, ExplorerGameLibrary.NormalizeId(source, id));

    [Fact]
    public async Task Fehlt_imBestand_wirdEingelesen_undAngefordert_zweitesMalOhneDublette()
    {
        var user = await UserAsync();

        var (reachable, libId, result) = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);

        Assert.True(reachable);
        Assert.NotNull(result?.Analysis);
        var row = await _db.LibraryGames.SingleAsync();
        Assert.Equal(libId, row.Id);
        Assert.Equal("explorer:lichess", row.SourceFile);
        Assert.Equal("NqQzxGhB", row.ExternalGameId);
        Assert.Equal("Bacrot, Etienne", row.White);

        var again = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        Assert.True(again.Result!.AlreadyPlayable);
        Assert.Equal(result!.Analysis!.Id, again.Result.Analysis!.Id);
        Assert.Single(await _db.LibraryGames.ToListAsync());

        var state = await _games.StateAsync(user.Id, Bacrot, default);
        Assert.Equal(row.Id, state.LibraryGameId);
        Assert.Equal(result.Analysis.Id, state.GameAnalysisId);
        Assert.NotNull(state.AnalysisStatus);
    }

    [Fact]
    public async Task Vorhanden_kommentierteFassung_gewinnt_nichtsWirdEingelesen()
    {
        var user = await UserAsync();
        await LibraryAsync(Bacrot.Replace("Test Masters", "Zweite Quelle"), LibraryGameStatus.Rejected);
        var annotated = await LibraryAsync(Annotated);

        var (_, libId, result) = await _games.RequestAsync(user.Id, "masters", "n16zQTOA", default);

        Assert.Equal(annotated.Id, libId);
        Assert.Equal(annotated.Id, (await _db.GameAnalyses.SingleAsync(a => a.Id == result!.Analysis!.Id)).LibraryGameId);
        Assert.Equal(2, await _db.LibraryGames.CountAsync());
        Assert.True((await _games.StateAsync(null, Bacrot, default)).Annotated);
    }

    [Fact]
    public async Task Ohne_Anmeldung_zaehltNurFreigegebenUndFertig()
    {
        var game = await LibraryAsync(Bacrot);
        var user = await UserAsync();
        _db.GameAnalyses.Add(new GameAnalysis { UserId = user.Id, LibraryGameId = game.Id, Pgn = Bacrot, Status = GameAnalysisStatus.Running });
        await _db.SaveChangesAsync();

        var anon = await _games.StateAsync(null, Bacrot, default);
        Assert.Equal(game.Id, anon.LibraryGameId);
        Assert.Null(anon.GameAnalysisId);

        var mine = await _games.StateAsync(user.Id, Bacrot, default);
        Assert.Equal("running", mine.AnalysisStatus);
    }

    [Fact]
    public async Task GibtEsNicht_keinEintrag()
    {
        var user = await UserAsync();
        _games.Pgn = null;
        var (reachable, libId, result) = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        Assert.True(reachable);
        Assert.Null(libId);
        Assert.Null(result);
        Assert.Empty(await _db.LibraryGames.ToListAsync());
    }

    [Fact]
    public void LichessKontosuche_liestNdjson()
    {
        const string ndjson = """
{"id":"NqQzxGhB","speed":"blitz","createdAt":1700000000000,"winner":"white","players":{"white":{"user":{"name":"DrNykterstein"},"rating":3200},"black":{"aiLevel":8}},"opening":{"name":"King's Gambit"}}
kaputt
{"id":"zu-kurz"}
""";
        var games = LichessGameClient.ParseUserGames(ndjson);
        var g = Assert.Single(games);
        Assert.Equal("DrNykterstein", g.White);
        Assert.Equal(3200, g.WhiteRating);
        Assert.Equal("Stockfish 8", g.Black);
        Assert.Equal("King's Gambit", g.Opening);
        Assert.Equal("white", g.Winner);
    }

    [Theory]
    [InlineData("DrNykterstein", true)]
    [InlineData("a", false)]
    [InlineData("Bacrot Etienne", false)]
    [InlineData("x/../y", false)]
    public void Kontoname(string name, bool ok) => Assert.Equal(ok, LichessGameClient.IsUserName(name));

    /// <summary>Eine abgelehnte Anforderung hinterlässt keine eben erst eingelesene Partie; eine vorhandene bleibt.</summary>
    [Fact]
    public async Task Abgelehnt_eingeleseneZeile_verschwindetWieder_vorhandeneBleibt()
    {
        var user = new AppUser { Username = "ohne-engine", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();

        var (reachable, libId, result) = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        Assert.True(reachable);
        Assert.Null(result!.Analysis);
        Assert.NotNull(result.Reason);
        Assert.Null(libId);
        Assert.Equal(0, await _db.LibraryGames.CountAsync());

        var row = await LibraryAsync(Bacrot);
        (_, libId, result) = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        Assert.Null(result!.Analysis);
        Assert.Equal(row.Id, libId);
        Assert.Equal(1, await _db.LibraryGames.CountAsync());
    }

    private async Task<int> SearchTotalAsync() => (await new LibraryGameSearchService(_db).SearchAsync(new())).Total;

    /// <summary>Eine gewöhnliche Lichess-Partie bekommt, wer sie anfordert — zu den Meisterpartien zählt sie nicht.</summary>
    [Fact]
    public async Task GewoehnlicheLichessPartie_stehtNichtUnterDenMeisterpartien_bleibtAberSpielbar()
    {
        var user = await UserAsync();
        var (_, libId, result) = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);

        Assert.Equal(LibraryGameStatus.OnDemand, (await _db.LibraryGames.SingleAsync()).Status);
        Assert.Equal(0, await SearchTotalAsync());
        Assert.Equal(0, (await new GuessOpeningTree(_db).BranchAsync(null, onlyPlayable: false)).Total);
        Assert.Equal(result!.Analysis!.Id, (await _games.StateAsync(user.Id, Bacrot, default)).GameAnalysisId);
        Assert.NotNull(await TestServices.LibraryGames(_db).ViewAsync(libId!.Value, null));
        var again = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        Assert.Equal((libId, true), (again.LibraryGameId, again.Result!.AlreadyPlayable));
    }

    [Theory]
    [InlineData("masters", false)]
    [InlineData("lichess", true)]   // Lichess lieferte die Partie aus seiner Meister-Datenbank
    public async Task Meisterpartie_bleibtSichtbar(string source, bool master)
    {
        var user = await UserAsync();
        _games.Master = master;
        await _games.RequestAsync(user.Id, source, "NqQzxGhB", default);

        Assert.Equal(LibraryGameStatus.New, (await _db.LibraryGames.SingleAsync()).Status);
        Assert.Equal(1, await SearchTotalAsync());
    }

    /// <summary>Dieselben Züge erst als gewöhnliche, dann als Meisterpartie: eine Zeile, jetzt mit den Kopfdaten der Meisterpartie;
    /// die vorhandene Analyse bleibt daran hängen.</summary>
    [Fact]
    public async Task GewoehnlicheZeile_wirdZurMeisterpartie_wennDieseAngefordertWird()
    {
        var user = await UserAsync();
        _games.Pgn = Bacrot.Replace("Bacrot, Etienne", "blitzer1");
        var first = await _games.RequestAsync(user.Id, "lichess", "NqQzxGhB", default);
        _games.Pgn = Bacrot;
        var second = await _games.RequestAsync(user.Id, "masters", "n16zQTOA", default);

        var row = await _db.LibraryGames.AsNoTracking().SingleAsync();
        Assert.Equal((LibraryGameStatus.New, "Bacrot, Etienne", "explorer:masters", "n16zQTOA"), (row.Status, row.White, row.SourceFile, row.ExternalGameId));
        Assert.Equal((row.Id, first.Result!.Analysis!.Id), (second.LibraryGameId, second.Result!.Analysis!.Id));
        Assert.Equal(1, await SearchTotalAsync());
    }

    /// <summary>Abgelehnt: die Zeile bleibt, was sie war.</summary>
    [Fact]
    public async Task GewoehnlicheZeile_bleibtBeiAblehnungUnveraendert()
    {
        var row = await LibraryAsync(Bacrot.Replace("Bacrot, Etienne", "blitzer1"), LibraryGameStatus.OnDemand);
        var user = new AppUser { Username = "ohne-engine", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();

        var (_, libId, result) = await _games.RequestAsync(user.Id, "masters", "n16zQTOA", default);

        Assert.Null(result!.Analysis);
        Assert.Equal(row.Id, libId);
        var after = await _db.LibraryGames.AsNoTracking().SingleAsync();
        Assert.Equal((LibraryGameStatus.OnDemand, "blitzer1", "sammlung.pgn"), (after.Status, after.White, after.SourceFile));
    }

    /// <summary>Steht die Meisterpartie schon im Bestand, gewinnt sie vor der gewöhnlichen mit denselben Zügen.</summary>
    [Fact]
    public async Task Meisterpartie_gewinntVorGewoehnlicher()
    {
        await LibraryAsync(Bacrot, LibraryGameStatus.OnDemand);
        var master = await LibraryAsync(Bacrot);
        Assert.Equal(master.Id, (await _games.FindAsync(ExplorerGameLibrary.MovesHashOf(Bacrot)!, default))!.Id);
    }

    /// <summary>Woher das PGN kommt, stellt der Abruf fest — auch noch, wenn es aus dem Zwischenspeicher kommt.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Lichess_sagtObDiePartieAusDerMeisterDatenbankStammt(bool master)
    {
        var handler = new Answering(r => Task.FromResult(r.RequestUri!.Host == "explorer.lichess.ovh" || !master
            ? new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(Bacrot) }
            : new HttpResponseMessage(System.Net.HttpStatusCode.NotFound)));
        var sut = new ExplorerGameLibrary(_db, new LocalExplorerClient(new HttpClient(), NullLogger<LocalExplorerClient>.Instance),
            Lichess(handler), TestServices.LibraryGames(_db), new MemoryCache(new MemoryCacheOptions()));

        for (var i = 0; i < 2; i++)
        {
            var r = await sut.PgnAsync("lichess", "NqQzxGhB", default);
            Assert.Equal((Bacrot, master), (r.Value, r.Master));
        }
        Assert.Equal(master ? 2 : 1, handler.Calls);
    }

    private sealed class Answering(Func<HttpRequestMessage, Task<HttpResponseMessage>> answer) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Interlocked.Increment(ref Calls);
            return answer(request);
        }
    }

    private static LichessGameClient Lichess(HttpMessageHandler handler, TimeSpan? wait = null) =>
        new(new HttpClient(handler), new ConfigurationBuilder().Build(), NullLogger<LichessGameClient>.Instance)
        { MaxQueueWait = wait ?? TimeSpan.FromSeconds(10) };

    /// <summary>Die Abrufe bei Lichess laufen nacheinander; wer zu lange anstünde, bekommt „gerade nicht erreichbar“ statt zu warten.</summary>
    [Fact]
    public async Task Lichess_warteschlangeIstZeitlichBegrenzt()
    {
        var release = new TaskCompletionSource<HttpResponseMessage>();
        var started = new TaskCompletionSource();
        var slow = Lichess(new Answering(_ => { started.TrySetResult(); return release.Task; })).PgnAsync("NqQzxGhB", default);
        await started.Task;
        try
        {
            var waiting = Lichess(new Answering(_ => release.Task), TimeSpan.FromMilliseconds(50)).PgnAsync("AAAAAAAA", default);
            Assert.Same(waiting, await Task.WhenAny(waiting, Task.Delay(TimeSpan.FromSeconds(5))));
            var r = await waiting;
            Assert.Equal((false, true), (r.Reachable, r.RateLimited));
        }
        finally
        {
            release.SetResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(Bacrot) });
        }
        Assert.Equal(Bacrot, (await slow).Value);
    }

    /// <summary>„Gibt es nicht“ wird kurz gemerkt, eine verweigerte Antwort (Zugang) nicht.</summary>
    [Theory]
    [InlineData(System.Net.HttpStatusCode.NotFound, 1)]
    [InlineData(System.Net.HttpStatusCode.Unauthorized, 2)]
    public async Task Lichess_unbekanntePartie_wirdGemerkt(System.Net.HttpStatusCode code, int rounds)
    {
        var handler = new Answering(_ => Task.FromResult(new HttpResponseMessage(code)));
        var sut = new ExplorerGameLibrary(_db, new LocalExplorerClient(new HttpClient(), NullLogger<LocalExplorerClient>.Instance),
            Lichess(handler), TestServices.LibraryGames(_db), new MemoryCache(new MemoryCacheOptions()));

        Assert.Null((await sut.PgnAsync("lichess", "ZZZZZZZZ", default)).Value);
        var perRound = handler.Calls;
        Assert.Null((await sut.PgnAsync("lichess", "ZZZZZZZZ", default)).Value);

        Assert.Equal(perRound * rounds, handler.Calls);
    }
}
