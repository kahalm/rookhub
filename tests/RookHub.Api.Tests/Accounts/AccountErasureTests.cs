using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Tests.Accounts;

/// <summary>Kontolöschung: Punktepartien anderer auf den Analysen des Kontos, Stapel-Analysen, übernommene Gastprofile und
/// der Abgleich aller Beziehungen, die ein Löschen aufhalten können.</summary>
public class AccountErasureTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly ProfileService _profile;

    public AccountErasureTests() => _profile = TestServices.Profile(_db, new NoOpTaskQueue());

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> UserAsync(string name, int? mergedInto = null)
    {
        var u = new AppUser { Username = name, Email = $"{name}@test.invalid", PasswordHash = "x", GuestMergedIntoUserId = mergedInto,
            Profile = new UserProfile { DisplayName = name } };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private async Task<GameAnalysis> AnalysisAsync(int userId, GameAnalysisOrigin origin = GameAnalysisOrigin.Guess, GameAnalysisStatus status = GameAnalysisStatus.Done)
    {
        var a = new GameAnalysis
        {
            UserId = userId, Origin = origin, Status = status, IsPublic = true, Title = "Meine Partie", White = "Anna", Black = "Bert", Event = "Liga",
            Pgn = "[White \"Anna\"]\n\n1. e4 {geheim} e5 *", StartFen = "8/8/8/8/8/8/8/K6k w - - 0 1", OpeningLine = "e4 e5", PlyCount = 2, EngineOwnerUserId = userId,
            RefineDepth = 30, RefineMultiPv = 5,
            Positions = [new() { Ply = 0, Fen = "f0", GameMoveUci = "e2e4", GameMoveSan = "e4", AnalysisJobId = 7, CandidatesJson = "[]" },
                         new() { Ply = 1, Fen = "f1", GameMoveUci = "e7e5", GameMoveSan = "e5", CandidatesJson = "[]" }],
        };
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        return a;
    }

    private async Task<int> SessionAsync(int analysisId, int? userId, GuessSessionStatus status = GuessSessionStatus.Done)
    {
        var s = new GuessSession { GameAnalysisId = analysisId, UserId = userId, AnonymousSessionId = userId is null ? "anon-1" : null, Status = status,
            Moves = [new() { Ply = 0, PlayedUci = "e2e4", Grade = GuessGrade.GameMove }] };
        _db.GuessSessions.Add(s);
        await _db.SaveChangesAsync();
        return s.Id;
    }

    [Fact]
    public async Task GuessResultsOfOthers_Stay_WithoutTheContentOfTheErasedAccount()
    {
        var (owner, other) = (await UserAsync("besitzer"), await UserAsync("anderer"));
        var used = await AnalysisAsync(owner.Id);
        var unused = await AnalysisAsync(owner.Id);
        var running = await SessionAsync(used.Id, other.Id, GuessSessionStatus.Running);
        var anonymous = await SessionAsync(used.Id, null);
        await SessionAsync(used.Id, owner.Id);
        _db.CommentSets.Add(new CommentSet { GameAnalysisId = used.Id, Language = "de" });
        await _db.SaveChangesAsync();

        await _profile.EraseUserAsync(owner.Id);

        Assert.Equal([running, anonymous], await _db.GuessSessions.AsNoTracking().OrderBy(s => s.Id).Select(s => s.Id).ToListAsync());
        Assert.All(await _db.GuessSessions.AsNoTracking().Include(s => s.Moves).ToListAsync(), s =>
        {
            Assert.Equal((GuessSessionStatus.Done, 1), (s.Status, s.Moves.Count));
        });
        var shell = await _db.GameAnalyses.AsNoTracking().SingleAsync();
        Assert.Equal(used.Id, shell.Id);
        Assert.Equal(("", null, null, null, null, null), (shell.Pgn, shell.Title, shell.White, shell.Black, shell.Event, shell.OpeningLine));
        Assert.Equal((false, GameAnalysisStatus.Failed, 0), (shell.IsPublic, shell.Status, shell.PlyCount));
        Assert.Empty(_db.GameAnalysisPositions);
        Assert.Empty(_db.CommentSets);
        Assert.NotEqual(unused.Id, shell.Id);
    }

    [Fact]
    public async Task OwnGuessSessionsOnForeignAnalyses_Go_TheAnalysisStays()
    {
        var (owner, other) = (await UserAsync("besitzer"), await UserAsync("anderer"));
        var foreign = await AnalysisAsync(other.Id);
        await SessionAsync(foreign.Id, owner.Id);

        await _profile.EraseUserAsync(owner.Id);

        Assert.Empty(_db.GuessSessions);
        Assert.Equal("Meine Partie", (await _db.GameAnalyses.AsNoTracking().SingleAsync()).Title);
    }

    [Fact]
    public async Task EndgameTrainer_GoesWithTheAccount_OthersStay()
    {
        var (owner, other) = (await UserAsync("besitzer"), await UserAsync("anderer"));
        foreach (var id in new[] { owner.Id, other.Id })
        {
            _db.EndgameProgresses.Add(new EndgameProgress { UserId = id, DeviceId = "geraet", Key = "queen", Solved = 1 });
            _db.EndgameSettings.Add(new EndgameSetting { UserId = id, Key = "hard", Value = "on" });
            _db.EndgameDevices.Add(new EndgameDevice { UserId = id, DeviceId = "geraet", Seq = 1 });
        }
        await _db.SaveChangesAsync();

        await _profile.EraseUserAsync(owner.Id);

        Assert.Equal(other.Id, (await _db.EndgameProgresses.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(other.Id, (await _db.EndgameSettings.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(other.Id, (await _db.EndgameDevices.AsNoTracking().SingleAsync()).UserId);
    }

    [Fact]
    public async Task HiddenGameCheckSpots_GoWithTheAccount_OthersStay()
    {
        var (owner, other) = (await UserAsync("besitzer"), await UserAsync("anderer"));
        foreach (var id in new[] { owner.Id, other.Id })
        {
            _db.RepertoireGameCheckHides.Add(new RepertoireGameCheckHide { UserId = id, Color = "w", KeyHash = 1, Uci = "e2e4" });
            _db.RepertoireGameCountSettings.Add(new RepertoireGameCountSettings { UserId = id, Enabled = true });
            _db.RepertoireCountedGames.Add(new RepertoireCountedGame { UserId = id, GameKey = "saved#1", Source = "pgn", Color = "w" });
        }
        await _db.SaveChangesAsync();

        await _profile.EraseUserAsync(owner.Id);

        Assert.Equal(other.Id, (await _db.RepertoireGameCheckHides.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(other.Id, (await _db.RepertoireGameCountSettings.AsNoTracking().SingleAsync()).UserId);
        Assert.Equal(other.Id, (await _db.RepertoireCountedGames.AsNoTracking().SingleAsync()).UserId);
    }

    /// <summary>Ein zweites, noch angemeldetes Gerät schreibt nach der Löschung nichts mehr.</summary>
    [Fact]
    public async Task IssuedTokens_StopWorkingAtOnce_AlsoThoseOfMergedGuests()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var (owner, other) = (await UserAsync("besitzer"), await UserAsync("anderer"));
        var guest = await UserAsync("gast", owner.Id);
        foreach (var id in new[] { owner.Id, guest.Id, other.Id }) Assert.True(await AuthUserValidation.IsActiveUserAsync(_db, cache, id));

        await TestServices.Profile(_db, new NoOpTaskQueue(), cache: cache).EraseUserAsync(owner.Id);

        Assert.False(await AuthUserValidation.IsActiveUserAsync(_db, cache, owner.Id));
        Assert.False(await AuthUserValidation.IsActiveUserAsync(_db, cache, guest.Id));
        Assert.True(await AuthUserValidation.IsActiveUserAsync(_db, cache, other.Id));
    }

    /// <summary>Meister-, Vereins- und Liga-Partien laufen nur technisch unter dem Konto der Haus-Engine: fertige bleiben allen
    /// erhalten, unfertige legt der Stapel unter der nächsten Haus-Engine neu an.</summary>
    [Fact]
    public async Task FinishedBatchAnalyses_StayReadable_UnfinishedGo()
    {
        var owner = await UserAsync("haus");
        var library = await AnalysisAsync(owner.Id, GameAnalysisOrigin.Library);
        var league = await AnalysisAsync(owner.Id, GameAnalysisOrigin.League);
        await AnalysisAsync(owner.Id, GameAnalysisOrigin.Club, GameAnalysisStatus.Running);
        await AnalysisAsync(owner.Id, GameAnalysisOrigin.SavedGame);
        _db.MoveComparisons.AddRange(
            new MoveComparison { UserId = owner.Id, GameAnalysisId = league.Id, Ply = 1, Fen = "f1", Status = MoveComparisonStatus.Done },
            new MoveComparison { UserId = owner.Id, GameAnalysisId = league.Id, Ply = 2, Fen = "f2", Status = MoveComparisonStatus.Replies },
            new MoveComparison { UserId = owner.Id, Fen = "f3", Status = MoveComparisonStatus.Done });
        await _db.SaveChangesAsync();

        await _profile.EraseUserAsync(owner.Id);

        var left = await _db.GameAnalyses.AsNoTracking().Include(a => a.Positions).OrderBy(a => a.Id).ToListAsync();
        Assert.Equal([library.Id, league.Id], left.Select(a => a.Id));
        Assert.All(left, a =>
        {
            Assert.Equal((GameAnalysisStatus.Done, "Anna", true, (int?)null), (a.Status, a.White, a.IsPublic, a.RefineDepth));
            Assert.Equal([null, null], a.Positions.Select(p => p.AnalysisJobId));
        });
        Assert.Equal("f1", (await _db.MoveComparisons.AsNoTracking().SingleAsync()).Fen);
    }

    [Fact]
    public async Task MergedGuestProfiles_GoWithTheAccount_AcrossSeveralSteps()
    {
        var owner = await UserAsync("konto");
        var other = await UserAsync("anderer");
        var guest = await UserAsync("gast-1", owner.Id);
        var inner = await UserAsync("gast-2", guest.Id);
        var foreign = await UserAsync("gast-3", other.Id);
        foreach (var u in new[] { owner, guest, inner, foreign })
            _db.Repertoires.Add(new Repertoire { UserId = u.Id, Name = "R" + u.Id });
        await _db.SaveChangesAsync();

        await _profile.EraseUserAsync(owner.Id);

        Assert.Equal([foreign.Id], await _db.Repertoires.AsNoTracking().Select(r => r.UserId).ToListAsync());
        var users = await _db.AppUsers.AsNoTracking().Include(u => u.Profile).ToDictionaryAsync(u => u.Id);
        Assert.All(new[] { owner.Id, guest.Id, inner.Id }, id =>
        {
            Assert.NotNull(users[id].DeletedAt);
            Assert.StartsWith("deleted_", users[id].Username);
            Assert.Null(users[id].Profile!.DisplayName);
        });
        Assert.All(new[] { other.Id, foreign.Id }, id => Assert.Null(users[id].DeletedAt));
    }

    [Fact]
    public async Task GuestCycle_Terminates()
    {
        var a = await UserAsync("a");
        var b = await UserAsync("b", a.Id);
        a.GuestMergedIntoUserId = b.Id;
        await _db.SaveChangesAsync();
        await _profile.EraseUserAsync(a.Id);
        Assert.Equal(2, await _db.AppUsers.CountAsync(u => u.DeletedAt != null));
    }

    /// <summary>
    /// Jede Beziehung, die ein Löschen AUFHÄLT (weder Cascade noch SetNull). Die Nutzerzeile selbst wird nur anonymisiert, dort
    /// blockiert also nichts; aufhalten können Beziehungen auf Zeilen, die der Löschkern entfernt. Kommt eine dazu, hier
    /// eintragen UND prüfen, dass der Löschkern (<c>Services/Accounts/Erasure</c>) bzw. der Buch-Löschpfad sie vorher räumt —
    /// auch die Zeilen ANDERER Konten.
    /// </summary>
    [Fact]
    public void EveryBlockingRelation_IsKnown()
    {
        string[] known =
        [
            // Ziel ist die Nutzerzeile: sie bleibt (anonymisiert) stehen.
            "CourseShare.OwnerId -> AppUser", "CourseShare.RecipientId -> AppUser", "Friendship.AddresseeId -> AppUser",
            "Friendship.RequesterId -> AppUser", "PuzzleChallenge.FromUserId -> AppUser", "PuzzleChallenge.ToUserId -> AppUser",
            "RepertoireCardState.UserId -> AppUser", "RepertoireShare.OwnerId -> AppUser", "RepertoireShare.RecipientId -> AppUser",
            "RevengeNotification.AvengerUserId -> AppUser", "RevengeNotification.TargetUserId -> AppUser",
            // Aufgaben persönlicher Bücher: BookPuzzleDependents räumt sie, eigener Wächter in BookPuzzleDependentsTests.
            "BookPuzzleAttempt.BookPuzzleId -> BookPuzzle", "CalculationTree.BookPuzzleId -> BookPuzzle", "CourseAttempt.BookPuzzleId -> BookPuzzle",
            "CourseFlashcardMark.BookPuzzleId -> BookPuzzle", "CourseInfoView.BookPuzzleId -> BookPuzzle", "CourseLineEbookRef.BookPuzzleId -> BookPuzzle",
            "CourseLineReset.BookPuzzleId -> BookPuzzle", "CoursePuzzleResult.BookPuzzleId -> BookPuzzle", "DailyPuzzle.BookPuzzleId -> BookPuzzle",
            "WoodpeckerAttempt.BookPuzzleId -> BookPuzzle", "WoodpeckerCollectionItem.BookPuzzleId -> BookPuzzle",
            "WoodpeckerRecapAttempt.BookPuzzleId -> BookPuzzle", "WoodpeckerSetItem.BookPuzzleId -> BookPuzzle", "WoodpeckerSolvePoint.BookPuzzleId -> BookPuzzle",
            // Punktepartien, auch die anderer: AnalysisDataEraser behält dafür die geleerte Analyse.
            "GuessSession.GameAnalysisId -> GameAnalysis",
            // Ziel gehört keinem Konto bzw. bleibt bei der Kontolöschung stehen.
            "LeagueBatchUpload.ClubId -> LeagueClub", "LeagueClubDraft.ClubId -> LeagueClub", "LeagueClubGame.ClubId -> LeagueClub",
            "LeagueClubMember.ClubId -> LeagueClub", "LeagueGameMove.ClubId -> LeagueClub", "LeagueShare.ClubId -> LeagueClub",
            "ScoresheetScan.ClubId -> LeagueClub", "LibraryGame.DuplicateOfId -> LibraryGame", "RevengeNotification.PuzzleId -> Puzzle",
            "UserVideo.VideoFileId -> VideoFile",
        ];
        var blocking = _db.Model.GetEntityTypes().SelectMany(t => t.GetForeignKeys())
            .Where(fk => fk.DeleteBehavior is not (DeleteBehavior.Cascade or DeleteBehavior.SetNull))
            .Select(fk => $"{fk.DeclaringEntityType.ClrType.Name}.{string.Join("+", fk.Properties.Select(p => p.Name))} -> {fk.PrincipalEntityType.ClrType.Name}");
        Assert.Equal(known.Order(StringComparer.Ordinal), blocking.Order(StringComparer.Ordinal));
    }
}
