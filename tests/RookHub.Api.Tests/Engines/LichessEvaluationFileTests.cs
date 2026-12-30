using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Repertoires;
using RookHub.Tools.LichessEvals;
using ZstdSharp;

namespace RookHub.Api.Tests.Engines;

/// <summary>Die Datei mit allen Lichess-Bewertungen: das Werkzeug schreibt, die API liest.</summary>
public class LichessEvaluationFileTests : IDisposable
{
    private const string E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -", E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
    private readonly string _dir = Directory.CreateTempSubdirectory("lichess-file-").FullName;
    private readonly Clock _clock = new();

    public void Dispose() => Directory.Delete(_dir, true);

    private string Target => Path.Combine(_dir, "alle.bin");
    private LichessEvaluationFile Reader(string? path = null) => new(path ?? Target, NullLogger<LichessEvaluationFile>.Instance, _clock);

    private static string Line(string fen, string value, int depth) =>
        $$"""{"fen":"{{fen}}","evals":[{"pvs":[{{{value}},"line":"a"}],"knodes":1,"depth":{{depth}}}]}""";

    private EvalFile.Result Write(IEnumerable<string> lines, int threads = 2)
    {
        using var compressor = new Compressor();
        return EvalFile.Write(new MemoryStream(compressor.Wrap(Encoding.UTF8.GetBytes(string.Join('\n', lines))).ToArray()), Target, 20, threads);
    }

    private static Task<IReadOnlyDictionary<long, LichessEvaluationFile.Value>> Find(LichessEvaluationFile file, params string[] fens) =>
        file.FindAsync(fens.Select(RepertoirePositionIndexer.HashFen).ToList(), default);

    [Fact]
    public async Task WrittenByTheTool_ReadByTheApi()
    {
        var result = Write([Line(E4, "\"cp\":-35", 30), Line(E4.Replace("KQkq -", "KQkq e3"), "\"cp\":41", 44), Line(E5, "\"mate\":-3", 22), Line(Start, "\"cp\":9", 19), "kaputt"]);

        Assert.Equal(new EvalFile.Result(5, 1, 1, 2), result);
        Assert.Equal([Target], Directory.EnumerateFileSystemEntries(_dir));
        var found = await Find(Reader(), E4, E5, Start);
        Assert.Equal(2, found.Count);
        Assert.Equal(new(41, null, 44), found[RepertoirePositionIndexer.HashFen(E4)]);
        Assert.Equal(new(null, -3, 22), found[RepertoirePositionIndexer.HashFen(E5)]);
    }

    [Fact]
    public async Task ManyBlocks_EveryPositionIsFound_AndNoOther()
    {
        // 3 000 Stellungen aus zwei Königen und zwei Bauern: neun Blöcke, der letzte nur zum Teil voll.
        static string Rank(int square, char piece) => (square > 0 ? square.ToString() : "") + piece + (square < 7 ? (7 - square).ToString() : "");
        var fens = (from a in Enumerable.Range(0, 8) from b in Enumerable.Range(0, 8) from c in Enumerable.Range(0, 8) from d in Enumerable.Range(0, 8)
                    select $"{Rank(a, 'k')}/{Rank(b, 'p')}/8/8/8/8/{Rank(c, 'P')}/{Rank(d, 'K')} w - -").ToList();
        Write(fens.Take(3000).Select((f, i) => Line(f, $"\"cp\":{i}", 20)), threads: 4);

        var found = await Find(Reader(), [.. fens]);

        Assert.Equal(3000, found.Count);
        Assert.All(fens.Take(3000).Select((f, i) => (f, i)), x => Assert.Equal(x.i, found[RepertoirePositionIndexer.HashFen(x.f)].Cp));
    }

    [Fact]
    public async Task NoFile_NoPath_OrADamagedOne_IsJustNoValue()
    {
        Assert.Empty(await Find(Reader(""), E4));
        Assert.Empty(await Find(Reader(), E4));
        Write([Line(E4, "\"cp\":1", 20)]);
        await using (var cut = File.OpenWrite(Target)) cut.SetLength(cut.Length - 1);
        Assert.Empty(await Find(Reader(), E4));
        await File.WriteAllTextAsync(Target, new string('x', 200));
        Assert.Empty(await Find(Reader(), E4));
    }

    [Fact]
    public async Task ReplacedFile_CountsAfterAMinute()
    {
        var file = Reader();
        Assert.Empty(await Find(file, E4));
        Write([Line(E4, "\"cp\":1", 20)]);
        Assert.Empty(await Find(file, E4));
        _clock.Now += TimeSpan.FromMinutes(2);
        Assert.Equal(1, Assert.Single(await Find(file, E4)).Value.Cp);
        Write([Line(E4, "\"cp\":2", 20), Line(E5, "\"cp\":3", 20)]);
        _clock.Now += TimeSpan.FromMinutes(2);
        Assert.Equal(2, (await Find(file, E4, E5)).Count);
    }

    [Fact]
    public async Task HangingStorage_AnswersWithoutAValue_ThenPauses()
    {
        Write([Line(E4, "\"cp\":1", 20)]);
        var file = Reader();
        file.Timeout = TimeSpan.Zero;
        Assert.Empty(await Find(file, E4));
        file.Timeout = TimeSpan.FromSeconds(30);
        Assert.Empty(await Find(file, E4));   // Pause
        _clock.Now += TimeSpan.FromMinutes(2);
        for (var i = 0; i < 100 && (await Find(file, E4)).Count == 0; i++) await Task.Delay(20);
        Assert.Single(await Find(file, E4));
    }

    [Fact]
    public async Task Service_TakesTheFileBeforeTheOwnValue()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        Write([Line(E4, "\"cp\":41", 44)]);
        var service = new PositionEvaluationService(db, Reader());
        await service.SaveAsync(1, new SavePositionEvaluationRequest { Fen = E4 + " 0 1", Cp = 11, Depth = 50, Engine = "Stockfish 18" }, default);
        await service.SaveAsync(1, new SavePositionEvaluationRequest { Fen = E5 + " 0 2", Cp = 12, Depth = 20, Engine = "Stockfish 18" }, default);

        var found = await service.FindAsync(1, [E4 + " 0 1", E5 + " 0 2", Start + " 0 1"], default);

        Assert.Equal([(41, 44, "lichess", "Stockfish"), (12, 20, "browser", "Stockfish 18")], found.Select(e => (e.Cp!.Value, e.Depth, e.Source, e.Engine!)));
    }

    [Theory]
    [InlineData("--alles-nach", "x.bin", "--bestand", "b.tsv")]
    [InlineData("--alles-nach", "x.bin", "--quelle", "fertig.tsv")]
    [InlineData("--alles-nach", "x.bin", "--max-mb", "5")]
    public void Options_WholeDownloadOnly(params string[] args) => Assert.Throws<ArgumentException>(() => Options.Parse(args));

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 30, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
