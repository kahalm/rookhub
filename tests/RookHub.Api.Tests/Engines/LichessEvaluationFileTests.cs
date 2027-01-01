using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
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
        // Der Lesefaden steht, bis der Test ihn loslässt: mit der Frist 0 allein war er manchmal schon fertig, dann kam der Wert doch.
        var storage = new ManualResetEventSlim();
        file.Timeout = TimeSpan.Zero;
        Assert.Empty(await file.FindAsync(new HangingKeys(storage, RepertoirePositionIndexer.HashFen(E4)), default));
        storage.Set();
        file.Timeout = TimeSpan.FromSeconds(30);
        Assert.Empty(await Find(file, E4));   // Pause
        _clock.Now += TimeSpan.FromMinutes(2);
        Assert.Single(await Find(file, E4));
    }

    /// <summary>Hängt schon das Öffnen (eine FIFO ohne Schreiber), kommt trotzdem nach der Frist eine Antwort, auch wenn Anfragen davor abgebrochen wurden.</summary>
    [Fact]
    public async Task HangingOpen_StillAnswersInTime()
    {
        if (!OperatingSystem.IsLinux()) return;
        using (var mkfifo = System.Diagnostics.Process.Start("mkfifo", [Target])) await mkfifo.WaitForExitAsync();
        var file = Reader();
        // Erst nur Abbrüche: mit kurzer Frist gewinnt auf einem ausgelasteten Rechner manchmal sie, dann käme eine leere Antwort statt des Abbruchs.
        file.Timeout = TimeSpan.FromMinutes(5);
        try
        {
            for (var i = 0; i < 6; i++)
            {
                using var gone = new CancellationTokenSource(20);
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() => file.FindAsync([1], gone.Token));
            }
            file.Timeout = TimeSpan.FromMilliseconds(300);
            Assert.Empty(await Find(file, E4).WaitAsync(TimeSpan.FromSeconds(20)));
        }
        finally
        {
            // Lässt die wartenden Fäden los: der eine bekommt ein leeres Ende, die übrigen finden keine Datei mehr.
            await Task.Run(() =>
            {
                using var writer = File.OpenHandle(Target, FileMode.Open, FileAccess.Write, FileShare.ReadWrite);
                File.Delete(Target);
            }).WaitAsync(TimeSpan.FromSeconds(20));
        }
    }

    [Fact]
    public async Task EnPassant_IsAPositionOfItsOwn_WithItsOwnValue()
    {
        const string with = "rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq d3", without = "rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq -";
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        Write([Line(with, "\"cp\":-66", 32), Line(without, "\"cp\":20", 55)]);

        var found = await new PositionEvaluationService(db, Reader()).FindAsync(1, [with + " 0 3", without + " 0 3"], default);

        Assert.Equal([(-66, 32), (20, 55)], found.Select(e => (e.Cp!.Value, e.Depth)));
    }

    [Fact]
    public void NothingFound_KeepsTheOldFile()
    {
        Write([Line(E4, "\"cp\":1", 20)]);
        var before = File.ReadAllBytes(Target);
        Assert.Throws<InvalidDataException>(() => Write([Line(E4, "\"cp\":1", 19)]));
        Assert.Equal(before, File.ReadAllBytes(Target));
        Assert.Equal([Target], Directory.EnumerateFileSystemEntries(_dir));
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
    [InlineData(43, 41, "lichess")]
    [InlineData(44, 30, "analysis")]
    public async Task Service_FileAgainstAnalysis_TheDeeperWins(int analysisDepth, int cp, string source)
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        Write([Line(E4, "\"cp\":41", 44)]);
        db.GameAnalysisPositions.Add(new GameAnalysisPosition
        {
            GameAnalysis = new GameAnalysis { UserId = 2, MultiPv = 1 }, Fen = E4 + " 0 1", CandidatesJson = """[{"uci":"e7e5","cp":-30}]""", Depth = analysisDepth,
        });
        await db.SaveChangesAsync();

        var found = Assert.Single(await new PositionEvaluationService(db, Reader()).FindAsync(1, [E4 + " 0 1"], default));

        Assert.Equal((cp, source), (found.Cp!.Value, found.Source));
    }

    [Theory]
    [InlineData("--alles-nach", "x.bin", "--bestand", "b.tsv")]
    [InlineData("--alles-nach", "x.bin", "--quelle", "fertig.tsv")]
    [InlineData("--alles-nach", "x.bin", "--max-mb", "5")]
    public void Options_WholeDownloadOnly(params string[] args) => Assert.Throws<ArgumentException>(() => Options.Parse(args));

    /// <summary>Ein Schlüssel, den der Lesefaden erst bekommt, wenn die Ablage wieder antwortet (spätestens nach einer Minute).</summary>
    private sealed class HangingKeys(ManualResetEventSlim storage, long key) : IReadOnlyCollection<long>
    {
        public int Count => 1;
        public IEnumerator<long> GetEnumerator()
        {
            storage.Wait(TimeSpan.FromMinutes(1));
            yield return key;
        }
        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 30, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
