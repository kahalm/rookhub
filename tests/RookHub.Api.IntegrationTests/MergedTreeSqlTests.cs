using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Gesamtbaum gegen ECHTES MariaDB: die gruppierte Abfrage mit LEFT JOIN auf die Ausgangsstellung, die binäre Kollation der
/// Kapitelnamen und die neue Farbspalte kennt InMemory nicht.
/// </summary>
public class MergedTreeSqlTests(MergedTreeSqlFixture fixture) : IAsyncLifetime, IClassFixture<MergedTreeSqlFixture>
{
    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string FenAfter(params string[] sans)
    {
        var b = new ChessBoard();
        foreach (var s in sans) b.Move(s);
        return b.ToFen();
    }

    private static string Line(string moves, string color, string chapter) =>
        $"[Event \"R\"]\n[White \"L\"]\n[Black \"{chapter}\"]\n[ChessableColor \"{color}\"]\n\n{moves} *\n\n";

    [MySqlFact]
    public async Task Tree_CountsJointLinesVariationsAndColors_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "tree", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        async Task<int> AddAsync(string name, string pgn)
        {
            var rep = new Repertoire { UserId = user.Id, Name = name, Kind = RepertoireKind.Opening };
            db.Repertoires.Add(rep);
            await db.SaveChangesAsync();
            db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
            await db.SaveChangesAsync();
            return rep.Id;
        }
        var a = await AddAsync("A", Line("1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. g3", "white", "K") + Line("1. d4 d5 2. c4 e6 3. Nf3 (3. Nc3 c5) 3... c6", "white", "K"));
        // Zwei Kapitel, die sich nur in Groß/klein unterscheiden: die Kollation der Spalte hält sie für gleich.
        var b = await AddAsync("B", Line("1. d4 Nf6 2. c4 e6 3. Nf3 d5", "white", "Caro") + Line("1. e4 e5", "white", "caro"));
        db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = user.Id, RepertoireId = b, ChapterColorsJson = "{\"caro\":\"b\"}" });
        await db.SaveChangesAsync();

        var indexer = new RepertoirePositionIndexer(db);
        foreach (var id in new[] { a, b }) await indexer.IndexAsync(id, CancellationToken.None);
        var svc = new MergedTreeService(db, indexer);
        Task<MergedTreeResultDto> TreeAsync(string fen, string color = "w") =>
            svc.GetAsync(user.Id, new MergedTreeRequestDto { Fen = fen, Color = color }, CancellationToken.None);

        var before = await TreeAsync(FenAfter("d4", "d5", "c4", "e6", "Nf3"));
        Assert.True(before.Known);
        Assert.Equal(new[] { ("Nf6", 2), ("c6", 1) }, before.Moves.Select(m => (m.San, m.LineCount)));
        Assert.False(before.Moves[0].Transposition);
        Assert.Equal(new[] { 2, 0 }, before.Repertoires.Select(r => r.MainlineCount));
        Assert.Equal(new[] { (a, false), (b, true) }, before.Moves[0].Repertoires.Select(r => (r.Id, r.Transposition)));

        var variation = await TreeAsync(FenAfter("d4", "d5", "c4", "e6", "Nc3"));
        Assert.Equal(new[] { 0, 0 }, variation.Repertoires.Select(r => r.MainlineCount));
        var c5 = Assert.Single(variation.Moves);
        Assert.Equal(("c5", true), (c5.San, c5.VariationOnly));

        Assert.Equal(new[] { ("d4", 3) }, (await TreeAsync(StartFen)).Moves.Select(m => (m.San, m.LineCount)));
        Assert.Equal(new[] { "e4" }, (await TreeAsync(StartFen, "b")).Moves.Select(m => m.San));
        // Grundstellung: gruppiert über die Linientabelle, mit binärer Kollation der Kapitel.
        Assert.Equal(new[] { 2, 1 }, (await TreeAsync(StartFen)).Repertoires.Select(r => r.MainlineCount));
        Assert.Equal(new[] { 0, 1 }, (await TreeAsync(StartFen, "b")).Repertoires.Select(r => r.MainlineCount));

        // Linienende: kein Zug mehr, aber bekannt. Matt: gar kein legaler Zug, also eine leere IN-Liste.
        var end = await TreeAsync(FenAfter("e4", "e5"), "b");
        Assert.True(end.Known);
        Assert.Empty(end.Moves);
        Assert.False((await TreeAsync(FenAfter("f3", "e5", "g4", "Qh4#"))).Known);

        var lookup = new RepertoirePositionLookupService(new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions())), db, indexer);
        Task<PositionLookupResultDto> LinesAsync(string color, params string[] sans) => lookup.LookupAsync(user.Id,
            new PositionLookupRequestDto { Fen = FenAfter(sans), Color = color, Include = [], Exclude = [a] }, CancellationToken.None);
        Assert.Equal(1, (await LinesAsync("b", "e4", "e5")).TotalLines);
        Assert.Equal(0, (await LinesAsync("w", "e4", "e5")).TotalLines);
        Assert.Equal(b, Assert.Single((await LinesAsync("w", "d4")).Repertoires).RepertoireId);

        // Festgelegte Farbe: B wird ganz Schwarz, der Hinweis zählt nur das nicht selbst gefärbte Kapitel („Caro“, nicht „caro“).
        var repertoires = new RepertoireService(db, new RepertoireAnalyzeService(db, new MemoryCache(new MemoryCacheOptions())), null!, null!);
        Assert.Equal(new DetectedColorsDto(1, 0), await repertoires.DetectedColorsAsync(b, user.Id));
        await repertoires.UpdateAsync(b, user.Id, new UpdateRepertoireDto { Color = "b" });
        Assert.Equal(new[] { ("d4", 2) }, (await TreeAsync(StartFen)).Moves.Select(m => (m.San, m.LineCount)));
        Assert.Equal(new[] { "d4", "e4" }, (await TreeAsync(StartFen, "b")).Moves.Select(m => m.San).Order());
    }

    /// <summary>Einfügen, Nachtragen, Lesen mit Kapitelfarbe und Ersetzen der eigenen Linien beim Speichern einer Notiz.</summary>
    [MySqlFact]
    public async Task Marks_ComeWithTheMoves_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "marks", PasswordHash = "x" };
        var rep = new Repertoire { User = user, Name = "A", Kind = RepertoireKind.Opening, WriteTarget = RepertoireWriteTarget.White };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        void File(string pgn, bool own) => db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length, IsOwnLines = own });
        File(Line("1. d4! d5 2. c4! $16 e6 (2... c6 $10)", "white", "Caro") + Line("1. d4 $6 d5 2. c4?? c6", "white", "caro"), false);
        await db.SaveChangesAsync();
        File(Line("1. d4 d5 2. c4 e5", "white", "Eigene"), true);
        db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { User = user, RepertoireId = rep.Id, ChapterColorsJson = "{\"caro\":\"b\"}" });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var indexer = new RepertoirePositionIndexer(db);
        async Task<string> MarksAsync(string fen, string color)
        {
            db.ChangeTracker.Clear();
            var r = await new MergedTreeService(db, indexer).GetAsync(user.Id, new MergedTreeRequestDto { Fen = fen, Color = color }, CancellationToken.None);
            return string.Join(" ", r.Moves.SelectMany(m => m.Marks.Select(k => $"{m.San}{k.Sign}{k.Evaluation}")));
        }

        Assert.Equal("c4!±", await MarksAsync(FenAfter("d4", "d5"), "w"));
        Assert.Equal("c4??", await MarksAsync(FenAfter("d4", "d5"), "b"));
        Assert.Equal("d4!", await MarksAsync(StartFen, "w"));
        Assert.Equal("c6=", await MarksAsync(FenAfter("d4", "d5", "c4"), "w"));

        await db.RepertoireIndexMarks.ExecuteDeleteAsync();
        await db.RepertoireIndexStates.ExecuteUpdateAsync(s => s.SetProperty(x => x.MarksVersion, 0));
        Assert.Equal("", await MarksAsync(StartFen, "w"));
        Assert.Contains(rep.Id, (await indexer.PendingWorkAsync([], CancellationToken.None)).WithoutMarks);
        Assert.Equal(RepertoirePositionIndexer.IndexOutcome.Indexed, await indexer.IndexMarksAsync(rep.Id, CancellationToken.None));
        Assert.Equal("d4!", await MarksAsync(StartFen, "w"));

        var cache = new MemoryCache(new MemoryCacheOptions());
        var own = new RepertoireOwnLinesService(db, new RepertoireService(db, new RepertoireAnalyzeService(db, cache), null!, null!));
        await own.NoteAsync(user.Id, rep.Id, new OwnLineDto { Moves = ["d4", "d5", "c4", "e5"], Color = "w" }, new OwnLineNoteDto { Sign = "!?" });
        Assert.Equal("c6= e5!?", await MarksAsync(FenAfter("d4", "d5", "c4"), "w"));
        Assert.Equal("d4!", await MarksAsync(StartFen, "w"));
    }

    [MySqlFact]
    public async Task Comments_ReadTheFoundLines_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "comments", PasswordHash = "x" };
        var rep = new Repertoire { User = user, Name = "A", Kind = RepertoireKind.Opening };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        var pgn = Line("{Vorab.} 1. d4 d5 2. c4 {Gambit.} 2... e6", "white", "K") + Line("1. c4 d5 2. d4 {Umgestellt.} 2... c6", "white", "L")
            + Line("1. d4 d5 2. c4 {Schwarz.} 2... c6", "black", "S");
        db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { User = user, RepertoireId = rep.Id, ChapterColorsJson = "{\"L\":\"w\"}" });
        await db.SaveChangesAsync();
        var indexer = new RepertoirePositionIndexer(db);
        await indexer.IndexAsync(rep.Id, CancellationToken.None);
        var svc = new PositionCommentService(db,
            new RepertoirePositionLookupService(new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions())), db, indexer));
        async Task<string[]> TextsAsync(string fen, string color) => (await svc.GetAsync(user.Id,
            new PositionCommentsRequestDto { Fen = fen, Color = color }, CancellationToken.None)).Comments.Select(c => $"{c.Text} {c.Places[0].Chapter}").ToArray();

        Assert.Equal(["Gambit. K", "Umgestellt. L"], await TextsAsync(FenAfter("d4", "d5", "c4"), "w"));
        Assert.Equal(["Schwarz. S"], await TextsAsync(FenAfter("d4", "d5", "c4"), "b"));
        Assert.Equal(["Vorab. K"], await TextsAsync(StartFen, "w"));
    }

    /// <summary>LIKE über den FEN-Anfang (Kollation ohne Groß/klein), eindeutiger Schlüssel je Konto und das Löschen über dem Deckel.</summary>
    [MySqlFact]
    public async Task Evaluations_AnalysisBeforeOwnValue_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        AppUser a = new() { Username = "eval", PasswordHash = "x" }, b = new() { Username = "evalb", PasswordHash = "x" };
        db.AppUsers.AddRange(a, b);
        string e4 = FenAfter("e4"), d4 = FenAfter("d4"), c4 = FenAfter("c4");
        var analysis = new GameAnalysis { User = b, Pgn = "1. e4", StartFen = StartFen, MultiPv = 1 };
        analysis.Positions.Add(new GameAnalysisPosition { Ply = 1, Fen = e4, GameMoveUci = "e7e5", GameMoveSan = "e5", Depth = 24, CandidatesJson = "[{\"uci\":\"e7e5\",\"cp\":-30}]" });
        analysis.Positions.Add(new GameAnalysisPosition { Ply = 2, Fen = d4.ToUpperInvariant().Replace(" B ", " b "), GameMoveUci = "d7d5", GameMoveSan = "d5", Depth = 24, CandidatesJson = "[{\"uci\":\"d7d5\",\"cp\":-99}]" });
        db.GameAnalyses.Add(analysis);
        await db.SaveChangesAsync();
        var svc = new PositionEvaluationService(db) { MaxPerUser = 2 };
        Task SaveAsync(int user, string fen, int cp, int depth = 20) =>
            svc.SaveAsync(user, new SavePositionEvaluationRequest { Fen = fen, Cp = cp, Depth = depth, Engine = "Stockfish 18" }, CancellationToken.None);

        foreach (var (user, fen, cp, depth) in new[] { (a.Id, StartFen, 5, 20), (b.Id, d4, 7, 20), (a.Id, d4, 11, 20), (a.Id, d4, 12, 24), (a.Id, c4, 13, 20) })
            await SaveAsync(user, fen, cp, depth);

        var found = await svc.FindAsync(a.Id, [StartFen, e4, d4, c4], CancellationToken.None);
        Assert.Equal(new[] { (e4, 30, 24, "analysis"), (d4, 12, 24, "browser"), (c4, 13, 20, "browser") }, found.Select(e => (e.Fen, e.Cp!.Value, e.Depth, e.Source)));
        Assert.Equal(3, await db.PositionEvaluations.CountAsync());
    }

    [MySqlFact]
    public async Task Tree_OwnFileNeedsBothPositions_AndTheTargetIsAlwaysSearched_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "owntree", PasswordHash = "x" };
        var rep = new Repertoire { User = user, Name = "A", Kind = RepertoireKind.Opening, WriteTarget = RepertoireWriteTarget.White };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        foreach (var (pgn, own) in new[] { (Line("1. d4 d5 2. c4 e6 3. Nf3 Nf6", "white", "K"), false), (Line("1. d4 Nf6 2. c4 e6 3. Nf3 d5", "white", "K"), true) })
        {
            db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = own ? "b.pgn" : "a.pgn", PgnContent = pgn, FileSize = pgn.Length, IsOwnLines = own });
            await db.SaveChangesAsync();
        }
        var indexer = new RepertoirePositionIndexer(db);
        await indexer.IndexAsync(rep.Id, CancellationToken.None);
        async Task<(string, bool, bool)> MoveAsync(params string[] sans)
        {
            var tree = await new MergedTreeService(db, indexer).GetAsync(user.Id,
                new MergedTreeRequestDto { Fen = FenAfter(sans), Color = "w", Exclude = [rep.Id] }, CancellationToken.None);
            return Assert.Single(tree.Moves.Select(m => (m.San, m.Own, m.OwnFile)));
        }

        Assert.Equal(("Nf6", true, false), await MoveAsync("d4", "d5", "c4", "e6", "Nf3"));
        Assert.Equal(("d5", true, true), await MoveAsync("d4", "Nf6", "c4", "e6", "Nf3"));
        Assert.Equal(("d4", true, true), await MoveAsync());

        var lookup = new RepertoirePositionLookupService(new RepertoireLineSource(db, new MemoryCache(new MemoryCacheOptions())), db, indexer);
        async Task<int> LinesAsync(string color) => (await lookup.LookupAsync(user.Id,
            new PositionLookupRequestDto { Fen = FenAfter("d4"), Color = color, Exclude = [rep.Id] }, CancellationToken.None)).TotalLines;
        Assert.Equal(2, await LinesAsync("w"));
        Assert.Equal(0, await LinesAsync("b"));
    }
}

public sealed class MergedTreeSqlFixture() : MariaDbClassFixture("mtree", withApp: false);
