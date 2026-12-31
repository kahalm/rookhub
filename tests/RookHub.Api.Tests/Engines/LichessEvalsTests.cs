using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Chess;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Library;
using RookHub.Api.Services.Repertoires;
using RookHub.Tools.LichessEvals;
using ZstdSharp;

namespace RookHub.Api.Tests.Engines;

/// <summary>Das Werkzeug <c>tools/lichess-evals</c>: gleicher Stellungsschlüssel wie die API, tiefste Bewertung, fortsetzbarer Download.</summary>
public class LichessEvalsTests : IDisposable
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
    private const string E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
    private const string Endgame = "7r/1p3k2/p1bPR3/5p2/2B2P1p/8/PP4P1/3K4 b - -";
    private const long StartHash = -4547589788062872558, E4Hash = 2511088104434300109, EndgameHash = -788169284135872679;

    private readonly string _dir = Directory.CreateTempSubdirectory("lichess-evals-").FullName;

    public void Dispose() => Directory.Delete(_dir, true);

    private string File_(string name, string content)
    {
        var path = Path.Combine(_dir, name);
        File.WriteAllText(path, content);
        return path;
    }

    private static long? Hash(string fen) => EvalKey.TryHash(Encoding.UTF8.GetBytes(fen), out var h) ? h : null;

    private static Evaluation? Best(string evals) => EvalLine.Best(Encoding.UTF8.GetBytes($$"""{"fen":"{{E4}}","evals":[{{evals}}]}"""));

    [Theory]
    [InlineData(Start, StartHash)]
    [InlineData(E4, E4Hash)]
    [InlineData("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1", E4Hash)]
    [InlineData(Endgame, EndgameHash)]
    public void Key_LiteralValues_SameOnBothSides(string fen, long expected)
    {
        Assert.Equal(expected, Hash(fen));
        Assert.Equal(expected, GuessPositionKey.Hash(fen));
        Assert.Equal(expected, RepertoirePositionIndexer.HashFen(fen));
    }

    // Der zweite Wert ist der Schlüssel im Klartext: davon die ersten 8 Byte SHA-256.
    [Theory]
    [InlineData("rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq d3 0 3", " d3")]
    [InlineData("rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3", " f6")]
    [InlineData("rnbqkbnr/1ppppppp/8/pP6/8/8/P1PPPPPP/RNBQKBNR w KQkq a6 0 3", " a6")]
    [InlineData("rnbqkbnr/ppppppp1/8/8/6pP/8/PPPPPPP1/RNBQKBNR b KQkq h3 0 3", " h3")]
    [InlineData("rnbqkbnr/1ppppppp/8/p6P/8/8/PPPPPPP1/RNBQKBNR w KQkq a6 0 3", "")]   // der Bauer steht am anderen Rand
    [InlineData("rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq d6 0 3", "")]     // falsche Reihe
    [InlineData("rnbqkbnr/ppp1pppp/8/8/2p5/3P1N2/PP2PPPP/RNBQKB1R b KQkq d3 0 3", "")]    // kein Doppelschritt
    [InlineData("rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq", "")]
    public void Key_EnPassantCountsOnlyWithACapturingPawn_SameOnBothSides(string fen, string suffix)
    {
        var expected = RepertoirePositionIndexer.HashKey(string.Join(' ', fen.Split(' ')[..3]) + suffix);
        Assert.Equal(expected, EvaluationKey.Hash(fen));
        Assert.Equal(expected, Hash(fen));
    }

    [Theory]
    [InlineData("r3k2r/8/8/8/8/8/8/1R2K2R w KQkq -")]      // ein Recht ohne Turm fällt weg
    [InlineData("r3k2r/8/8/8/8/8/8/R3K2R w qkQK -")]
    [InlineData("4k3/8/8/8/8/8/8/4K3 w KQkq -")]
    [InlineData("8/8/8/8/8/8/8/4K3 w - -")]                // ein König fehlt
    [InlineData("4k3/8/8/8/8/8/8/4K4 w - -")]
    [InlineData("4k3/8/8/8/8/8/4K3 w - -")]
    [InlineData("4k3/8/8/8/8/8/8/4K3 x - -")]
    [InlineData("4k3/8/44/8/8/8/8/4K2x w - -")]
    [InlineData("")]
    public void Key_EdgeCases_MatchTheApi(string fen) => Assert.Equal(GuessPositionKey.Hash(fen), Hash(fen));

    [Fact]
    public void Key_Chess960Castling_IsSkipped() => Assert.Null(Hash("1r2k1r1/8/8/8/8/8/8/1R2K1R1 w GBgb -"));

    [Fact]
    public void Best_TakesTheDeepest_ThenMoreNodes_AndItsFirstLine()
    {
        Assert.Equal(new Evaluation(-31, null, 40), Best(
            """{"pvs":[{"cp":5,"line":"e7e5"}],"knodes":900,"depth":30},{"pvs":[{"cp":-30,"line":"c7c5"}],"knodes":10,"depth":40},{"pvs":[{"cp":-31,"line":"e7e5"},{"cp":80,"line":"a7a6"}],"knodes":20,"depth":40}"""));
        Assert.Equal(new Evaluation(null, -3, 22), Best("""{"pvs":[{"mate":-3,"line":"e7e5"}],"knodes":1,"depth":22}"""));
        Assert.Equal(new Evaluation(20_000, null, 9), Best("""{"pvs":[{"cp":30000,"line":"e7e5"}],"knodes":1,"depth":9}"""));
        Assert.Null(Best("""{"pvs":[],"knodes":1,"depth":22}"""));
    }

    [Fact]
    public void Scan_CountsPerThreshold_AndKeepsOnlyWantedPositions()
    {
        var games = File_("bestand.tsv", $"{E4Hash}\t7\n{StartHash}\t1\n12345\t2\n");
        var repertoire = File_("rep.tsv", $"{EndgameHash}\r\n{E4Hash}\r\n");
        static string Line(string fen, int cp, int depth) => $$"""{"fen":"{{fen}}","evals":[{"pvs":[{"cp":{{cp}},"line":"a"}],"knodes":1,"depth":{{depth}}}]}""";
        var data = string.Join('\n', Line(Start, 1, 50), Line(E4, 2, 30), Line(E4.Replace("KQkq -", "KQkq e3"), 3, 33), Line(E4, 4, 31), Line(Endgame, 5, 12), "kaputt", $$"""{"fen":"{{E4}}","evals":[{"pvs""");
        using var compressor = new Compressor();
        // Zwei Zstandard-Rahmen hintereinander sind erlaubt.
        var bytes = Encoding.UTF8.GetBytes(data);
        using var packed = new MemoryStream([.. compressor.Wrap(bytes.AsSpan(0, 200)), .. compressor.Wrap(bytes.AsSpan(200))]);

        var wanted = WantedPositions.Load(games, repertoire, 2);
        var result = Scan.Run(packed, wanted);

        Assert.Equal((7, 2, true), (result.Lines, result.Unreadable, result.Complete));
        Assert.Equal([(E4Hash, new Evaluation(3, null, 33))], wanted.Hits(20));
        Assert.Equal((3, 2, 1), wanted.Tally(2, 20));
        Assert.Equal((2, 2, 1), wanted.Tally(50, 20));   // Repertoire-Stellungen zählen bei jeder Schwelle
        Assert.Equal(-1, wanted.Find(StartHash));
    }

    [Fact]
    public void Load_MixedUpFiles_NamesTheLine()
    {
        var file = File_("x.tsv", "12\t3\nKeyHash\t4\n");
        Assert.Contains("Zeile 2", Assert.Throws<InvalidDataException>(() => WantedPositions.Load(file, null, 1)).Message);
        Assert.Throws<InvalidDataException>(() => WantedPositions.Load(null, file, 1));
        Assert.Throws<InvalidDataException>(() => WantedPositions.Load(File_("y.tsv", "12\n"), null, 1));
    }

    [Fact]
    public void Find_ManyKeys_FindsEachAndNoOther()
    {
        var random = new Random(1);
        var keys = Enumerable.Range(0, 5000).Select(_ => random.NextInt64(long.MinValue, long.MaxValue)).Append(long.MinValue).Append(long.MaxValue).ToHashSet();
        var wanted = WantedPositions.Load(null, File_("viele.tsv", string.Join('\n', keys)), 1);

        Assert.Equal(keys.Count, wanted.Count);
        Assert.Equal(keys.Count, keys.Select(wanted.Find).Where(i => i >= 0).Distinct().Count());
        Assert.All(Enumerable.Range(0, 1000).Select(_ => random.NextInt64()).Where(k => !keys.Contains(k)), k => Assert.Equal(-1, wanted.Find(k)));
    }

    [Fact]
    public void LineReader_GrowsBeyondItsBuffer()
    {
        var lines = new[] { "a", new string('b', 50), "", "cc" };
        var reader = new LineReader(new MemoryStream(Encoding.UTF8.GetBytes(string.Join('\n', lines))), 4);
        var read = new List<string>();
        while (reader.TryRead(out var line)) read.Add(Encoding.UTF8.GetString(line.Span));
        Assert.Equal(lines, read);
    }

    /// <summary>Erfundene Zugfolgen mit allem, woran das Nachspielen scheitern kann: beide Rochaden, en passant, Umwandlung mit
    /// Schlag, gefesselter zweiter Springer, zwei Türme auf einer Reihe, verlorene Rochaderechte.</summary>
    [Theory]
    [InlineData("e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6 Bg5 Bg4 Nbd2 Qd7 c3 O-O-O")]
    [InlineData("e4 a6 e5 d5 exd6 Nc6 dxc7 Nb4 cxd8=Q Kxd8 a3 Nc6")]
    [InlineData("e4 Nf6 e5 d5 exd6 exd6 d4 Be7 Nf3 O-O Bd3 Re8 O-O")]
    [InlineData("d4 e6 c4 Bb4 Nc3 Ne7 Nf3 O-O Bd2 d5 a3 Bxc3 Bxc3 Nd7 Rc1 Nf6 Nd2")]
    [InlineData("d4 e6 c4 Bb4 Nc3 f5 e3 Nf6 Ne2")]
    [InlineData("a4 h5 Ra3 Rh6 Rh3 Ra6 a5 b5 axb6 Rxb6 Rxh5 g6 Re5 Rb4 h4 Rxh4 Rhxh4")]
    [InlineData("a4 b5 axb5 a6 bxa6 Bb7 a7 Bxg2 axb8=N Bxh1 Rxa8 Bd5 Na6")]
    public void Board_SameKeysAsTheApi(string moves)
    {
        var board = new Board();
        var api = new ChessBoard();
        foreach (var san in moves.Split(' '))
        {
            Assert.True(board.TryPlay(Encoding.ASCII.GetBytes(san)), san);
            api.Move(san);
            Assert.Equal(RepertoirePositionIndexer.HashFen(api.ToFen()), board.Key());
        }
    }

    [Theory]
    [InlineData("e4 e5 Ke3")]
    [InlineData("e4 e5 O-O")]
    [InlineData("e4 d5 e4")]
    [InlineData("e4 e5 Nf3 Nc6 Nc3 Nf6 Nd5 Nxd5 Ne4")]
    [InlineData("d4 e6 c4 Bb4 Nd2 Nf6 Nb1")]                 // gefesselt
    [InlineData("d4 Nf6 Nf3 e6 Nd2")]                        // zwei Springer können dorthin
    [InlineData("e4 e5 Zz9")]
    [InlineData("e4 e5 e")]
    [InlineData("a4 b5 axb5 a6 bxa6 Bb7 a7 Bxg2 axb8")]      // Umwandlung ohne Figur
    public void Board_ImpossibleMove_LeavesThePositionAlone(string moves)
    {
        var board = new Board();
        var sans = moves.Split(' ');
        foreach (var san in sans[..^1]) Assert.True(board.TryPlay(Encoding.ASCII.GetBytes(san)), san);
        var before = board.Key();
        Assert.False(board.TryPlay(Encoding.ASCII.GetBytes(sans[^1])));
        Assert.Equal(before, board.Key());
    }

    [Theory]
    [InlineData(1)]
    [InlineData(4)]
    public void GameCounter_CountsGamesNotOccurrences(int threads)
    {
        var games = string.Concat(Enumerable.Repeat("e4 e5\n", 40_000).Append("e4 kaputt\r\n\n").Append("Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8 e4"));
        var output = new StringWriter();

        var result = GameCounter.Run(new MemoryStream(Encoding.UTF8.GetBytes(games)), output, 2, _dir, threads);

        Assert.Equal(new GameCounter.Result(40_002, 1, 2), result);
        Assert.Contains($"{E4Hash}\t40002\n", output.ToString());
        Assert.Empty(Directory.EnumerateFileSystemEntries(_dir));
        // Dieselbe Datei nimmt der nächste Schritt entgegen.
        Assert.Equal(2, WantedPositions.Load(File_("bestand.tsv", output.ToString()), null, 2).Count);
    }

    [Fact]
    public void GameCounter_StopsAfterThirtyPlies()
    {
        var shuffle = string.Join(' ', Enumerable.Repeat("Nf3 Nf6 Ng1 Ng8", 7).Append("e4 e5 d4 d5"));
        var output = new StringWriter();
        GameCounter.Run(new MemoryStream(Encoding.UTF8.GetBytes(shuffle)), output, 1, _dir, 1);
        Assert.Equal(6, output.ToString().Count(c => c == '\n'));   // vier Stellungen mit Springern, dazu e4 und e5
    }

    [Theory]
    [InlineData("fertig.tsv")]
    [InlineData("fertig.tsv.gz")]
    public void Table_WrittenAndReadAgain_IsTheSame(string name)
    {
        (long, Evaluation)[] hits = [(long.MinValue, new Evaluation(-31, null, 40)), (7, new Evaluation(null, 3, 22)), (8, new Evaluation(0, null, 20))];
        var path = Path.Combine(_dir, name);
        using (var table = EvalTable.Create(path)) Assert.Equal(3, EvalTable.Write(table, hits));

        Assert.True(EvalTable.IsTable(path));
        Assert.Equal(hits, EvalTable.Read(path));
        Assert.Equal(3, WantedPositions.Of(EvalTable.Read(path).Select(e => e.Key)).Count);
    }

    [Theory]
    [InlineData("7\t1\t2\t20")]
    [InlineData("7\t\t\t20")]
    [InlineData("7\t1\t\t0")]
    [InlineData("7\t1\t\t")]
    [InlineData("7\t\t0\t20")]
    [InlineData("7\t30000\t\t20")]
    [InlineData("7\t1\t20")]
    [InlineData("7\t1\t\t20\t5")]
    [InlineData("7\t1);DROP\t\t20")]
    public void Table_BadLine_IsNamed(string line)
    {
        var path = File_("x.tsv", $"# Kopf\n1\t2\t\t20\n{line}\n");
        Assert.Contains("Zeile 3", Assert.Throws<InvalidDataException>(() => EvalTable.Read(path).ToList()).Message);
    }

    [Fact]
    public void Sql_UsesTheSourceOfTheModel()
    {
        Assert.Equal((int)PositionEvaluationSource.Lichess, SqlScript.Source);
        var sql = new StringWriter();
        Assert.Equal(2, SqlScript.Write(sql, [(-5, new Evaluation(-31, null, 40)), (7, new Evaluation(null, 3, 22))]));
        Assert.Contains("VALUES (-5,-31,NULL,40),(7,NULL,3,22);", sql.ToString());
    }

    [Fact]
    public void Options_WithoutWriting_IsTheDefault()
    {
        var o = Options.Parse(["--bestand", "b", "--mindestens", "5"]);
        Assert.Equal((null, 5, 20), (o.Output, o.MinGames, o.MinDepth));
        Assert.Equal(("-", "b", null), (Options.Parse(["--partien", "-", "--bestand-nach", "b"]) is var c ? c.Moves : null, c.CountTo, c.Games));
        Assert.Null(Options.Parse(["--quelle", "fertig.tsv.gz"]).Games);
        foreach (var bad in new string[][] { [], ["--partien", "-"], ["--quelle", "x.zst"], ["--bestand"], ["--bestand", "b", "--tiefe", "-1"], ["--bestand", "b", "--foo", "1"] })
            Assert.Throws<ArgumentException>(() => Options.Parse(bad));
    }

    [Fact]
    public void Download_ConnectionLost_ContinuesAtTheSamePlace()
    {
        var content = Enumerable.Range(0, 1000).Select(i => (byte)i).ToArray();
        var server = new FlakyServer(content);
        using var download = new ResumingDownload(new HttpClient(server), "http://x/") { Pause = _ => TimeSpan.Zero };
        var read = new MemoryStream();
        download.CopyTo(read);

        Assert.Equal(content, read.ToArray());
        Assert.Equal([null, 300, 600, 900], server.Ranges);
    }

    [Fact]
    public void Download_FromTheMiddle_KeepsAbsolutePositions()
    {
        var content = Enumerable.Range(0, 1000).Select(i => (byte)i).ToArray();
        var server = new FlakyServer(content);
        using var download = new ResumingDownload(new HttpClient(server), "http://x/", default, 500) { Pause = _ => TimeSpan.Zero };
        var read = new MemoryStream();
        download.CopyTo(read);

        Assert.Equal(content[500..], read.ToArray());
        Assert.Equal((1000, 1000), (download.Position, download.Length));
        Assert.Equal([500, 800], server.Ranges);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(100)]
    [InlineData((1 << 20) - 7)]   // über das Pufferende hinweg
    public void Frames_FindStart_SkipsLookalikes(int at)
    {
        byte[] skippable = [0x50, 0x2A, 0x4D, 0x18, 4, 0, 0, 0, 9, 9, 9, 9];
        var data = new byte[at + 40];
        if (at >= 100) skippable.CopyTo(data, 20);   // ohne Rahmen dahinter
        skippable.CopyTo(data, at);
        new byte[] { 0x28, 0xB5, 0x2F, 0xFD }.CopyTo(data, at + 12);
        Assert.Equal(at, Frames.FindStart(new MemoryStream(data)));
        Assert.Equal(-1, Frames.FindStart(new MemoryStream(data[..(at + 14)])));
    }

    [Fact]
    public void Download_FileChanged_Stops()
    {
        using var download = new ResumingDownload(new HttpClient(new FlakyServer(new byte[1000]) { ChangeTag = true }), "http://x/") { Pause = _ => TimeSpan.Zero };
        Assert.Throws<InvalidDataException>(() => download.CopyTo(Stream.Null));
    }

    /// <summary>Bricht nach je 300 Byte ab.</summary>
    private sealed class FlakyServer(byte[] content) : HttpMessageHandler
    {
        public List<long?> Ranges { get; } = [];
        public bool ChangeTag { get; init; }

        protected override HttpResponseMessage Send(HttpRequestMessage request, CancellationToken ct)
        {
            var from = request.Headers.Range?.Ranges.Single().From;
            Ranges.Add(from);
            var rest = content.AsSpan((int)(from ?? 0)).ToArray();
            var response = new HttpResponseMessage(from is null ? HttpStatusCode.OK : HttpStatusCode.PartialContent)
            {
                Content = new StreamContent(new MemoryStream(rest, 0, Math.Min(300, rest.Length))),
            };
            response.Content.Headers.ContentLength = rest.Length;
            response.Headers.ETag = new EntityTagHeaderValue(ChangeTag ? $"\"{Ranges.Count}\"" : "\"a\"");
            return response;
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => Task.FromResult(Send(request, ct));
    }
}
