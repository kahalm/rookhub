using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Tests.Courses;

/// <summary>Sammlungen und Herausforderungen: geteilt sind genau die Satzaufgaben, nichts startet ungefragt, Vergleich nur unter Teilnehmern.</summary>
public class WoodpeckerChallengeTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTime Now = new(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);
        public override DateTimeOffset GetUtcNow() => new(Now);
    }

    private const int Anna = 1, Ben = 2, Cora = 3, Stranger = 4;
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly Clock _clock = new();
    private readonly WoodpeckerService _service;
    private readonly WoodpeckerChallengeService _challenges;
    private readonly int _open, _secret;

    /// <summary>„Offen“ (3 Aufgaben) ist für alle, „Geheim“ (2) gehört Anna. Anna ist mit Ben und Cora befreundet.</summary>
    public WoodpeckerChallengeTests()
    {
        foreach (var (id, name) in new[] { (Anna, "anna"), (Ben, "ben"), (Cora, "cora"), (Stranger, "fremd") })
            _db.AppUsers.Add(new AppUser { Id = id, Username = name, Email = name + "@t.com", PasswordHash = "h" });
        _db.Friendships.AddRange(new Friendship { RequesterId = Anna, AddresseeId = Ben, Status = FriendshipStatus.Accepted },
            new Friendship { RequesterId = Cora, AddresseeId = Anna, Status = FriendshipStatus.Accepted });
        _open = Book("Offen", 3);
        _secret = Book("Geheim", 2);
        foreach (var user in new[] { Ben, Cora }) _db.CourseShares.Add(new CourseShare { BookId = _open, OwnerId = Anna, RecipientId = user });
        _db.SaveChanges();
        _service = new WoodpeckerService(_db, _clock);
        _challenges = new WoodpeckerChallengeService(_db, _service, new FriendService(_db, new NotificationService(_db)), new NotificationService(_db), _clock);
    }

    public void Dispose() => _db.Dispose();

    private int Book(string name, int count)
    {
        var book = new Book { FileName = name + ".pgn", DisplayName = name, OwnerUserId = Anna, Source = new BookSource() };
        _db.Books.Add(book);
        _db.SaveChanges();
        _db.BookPuzzles.AddRange(Enumerable.Range(1, count).Select(i => new BookPuzzle
        {
            LineId = name + i, BookFileName = book.FileName, BookId = book.Id, Round = i.ToString(), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1a2",
        }));
        _db.SaveChanges();
        return book.Id;
    }

    private Task<WoodpeckerCollectionDto> SaveAsync(params int[] books) => _service.CreateCollectionAsync(Anna, false,
        new CreateWoodpeckerCollectionDto { Name = "Geheimer Name", Sources = books.Select(b => new WoodpeckerSourceDto { BookId = b }).ToList() });

    private Task<WoodpeckerInviteResultDto> InviteAsync(int collectionId, params int[] users) =>
        _challenges.InviteAsync(Anna, false, collectionId, new InviteWoodpeckerDto { Title = "Duell", UserIds = users.ToList() });

    private async Task SolveAsync(int user, int planId, int count, bool solved, int seconds)
    {
        for (var i = 0; i < count; i++)
        {
            var id = (await _service.GetNextAsync(user, planId)).Puzzle!.Id;
            await _service.RecordAttemptAsync(user, planId, new RecordWoodpeckerAttemptDto { BookPuzzleId = id, Solved = solved, TimeSeconds = seconds });
        }
    }

    [Fact]
    public async Task Collection_SavesWithoutTraining_StartsAgain_AndDeleteKeepsTraining()
    {
        var c = await SaveAsync(_open, _secret);
        Assert.Equal((5, 5), (c.Count, c.Playable));
        Assert.Empty(await _service.ListAsync(Anna));
        await _service.RenameCollectionAsync(Anna, c.Id, " Neu ");
        var plan = await _service.CreateAsync(Anna, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id });
        Assert.Equal(("Neu", "fixed", 5), (plan.Name, plan.Mode, plan.SetSize));
        await Assert.ThrowsAsync<ConflictException>(() => _service.CreateAsync(Anna, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id }));
        await _service.DeleteCollectionAsync(Anna, c.Id);
        Assert.Equal(5, (await _service.GetAsync(Anna, plan.Id)).SetSize);
    }

    [Fact]
    public async Task CollectedSet_BecomesCollection_OnlyWhenFinished()
    {
        var plan = await _service.CreateAsync(Anna, false, new CreateWoodpeckerPlanDto { BookIds = { _open } });
        await SolveAsync(Anna, plan.Id, 2, true, 5);
        await Assert.ThrowsAsync<ConflictException>(() => _service.CreateCollectionAsync(Anna, false, new() { PlanId = plan.Id }));
        await _service.FinishSetAsync(Anna, plan.Id);
        var c = await _service.CreateCollectionAsync(Anna, false, new() { PlanId = plan.Id });
        Assert.Equal(2, c.Count);
        Assert.Equal(c.Id, (await _service.CreateCollectionAsync(Anna, false, new() { PlanId = plan.Id })).Id);
    }

    [Fact]
    public async Task ForeignCollection_IsNotFound()
    {
        var c = await SaveAsync(_open);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.CreateAsync(Ben, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id }));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.RenameCollectionAsync(Ben, c.Id, "x"));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.DeleteCollectionAsync(Ben, c.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.InviteAsync(Ben, false, c.Id, new InviteWoodpeckerDto { Title = "x", UserIds = { Anna } }));
        Assert.Empty(await _service.GetCollectionsAsync(Ben, false));
    }

    [Fact]
    public async Task Accepted_PlaysExactlyTheSharedPuzzles_WithoutCourseAccess()
    {
        var all = await _db.BookPuzzles.Where(p => p.BookId == _secret).OrderBy(p => p.Id).ToListAsync();
        all[1].Chapter = "Zwei";   // bleibt außerhalb des Satzes
        await _db.SaveChangesAsync();
        var c = await _service.CreateCollectionAsync(Anna, false, new CreateWoodpeckerCollectionDto
            { Sources = new() { new() { BookId = _secret, Chapters = new() { "" } } } });
        var sent = await InviteAsync(c.Id, Ben, Cora, Stranger, Anna);
        Assert.Equal((2, 2), (sent.Sent, sent.Skipped));
        Assert.Equal(0, (await InviteAsync(c.Id, Ben)).Sent);
        Assert.All(_db.Notifications, n => Assert.Equal(NotificationType.WoodpeckerChallengeReceived, n.Type));

        var invite = Assert.Single((await _challenges.OverviewAsync(Ben)).Invites);
        Assert.Equal(("Duell", "anna", 1), (invite.Title, invite.FromUsername, invite.Count));
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.GetAsync(Ben, invite.Id));          // vor der Annahme
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.AcceptAsync(Stranger, invite.Id, false));
        await _challenges.DeclineAsync(Cora, invite.Id, false);                                             // nach Ablehnung
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.AcceptAsync(Cora, invite.Id, false));
        Assert.Empty(await _service.GetCollectionsAsync(Cora, false));

        var plan = await _challenges.AcceptAsync(Ben, invite.Id, false);
        Assert.True(plan.IsShared);
        Assert.Equal(all[0].Id, (await _service.GetNextAsync(Ben, plan.Id)).Puzzle!.Id);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.GetNextAsync(Cora, plan.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.RecordAttemptAsync(Ben, plan.Id, new() { BookPuzzleId = all[1].Id, Solved = true }));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SetSolvePointAsync(Ben, plan.Id, all[1].Id, new()));
        Assert.False(await CourseAccess.CanAccessAsync(_db, Ben, _secret, false));                          // der Kurs bleibt zu
        await Assert.ThrowsAsync<NotFoundException>(() => _service.CreateAsync(Ben, false, new() { BookIds = { _secret }, ArchiveCurrent = true }));

        // Aussteigen und Ende der Freundschaft: das Training bleibt spielbar, auch als Recap und beim Neustart.
        await _challenges.LeaveAsync(Ben, invite.Id);
        _db.Friendships.RemoveRange(_db.Friendships);
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await _service.RecordAttemptAsync(Ben, plan.Id, new() { BookPuzzleId = all[0].Id, Solved = true, TimeSeconds = 3 })).Cycles[0].Attempted);
        Assert.Null((await _service.SetSolvePointAsync(Ben, plan.Id, all[0].Id, new())).Plan.CompletedAt);
        (await _db.WoodpeckerPlans.FindAsync(plan.Id))!.CompletedAt = _clock.Now;
        await _db.SaveChangesAsync();
        var recap = (await _service.StartRecapAsync(Ben, plan.Id)).Recaps[0].Id;
        Assert.Equal(all[0].Id, (await _service.GetRecapNextAsync(Ben, plan.Id, recap)).Puzzle!.Id);
        Assert.Equal(1, (await _service.RecordRecapAttemptAsync(Ben, plan.Id, recap, new() { BookPuzzleId = all[0].Id, Solved = true })).Recaps[0].Solved);
        var copy = Assert.Single(await _service.GetCollectionsAsync(Ben, false));
        Assert.Equal((1, 1, false), (copy.Count, copy.Playable, copy.CanShare));
        var again = await _service.CreateAsync(Ben, false, new() { CollectionId = copy.Id, ArchiveCurrent = true });
        Assert.Equal(all[0].Id, (await _service.GetNextAsync(Ben, again.Id)).Puzzle!.Id);

        (await _db.Books.FindAsync(_secret))!.IsCalculation = true;
        await _db.SaveChangesAsync();
        Assert.Null((await _service.GetNextAsync(Ben, again.Id)).Puzzle);
    }

    [Fact]
    public async Task Resharing_NeedsOwnCourseAccess_AlsoThroughAnotherCollection()
    {
        _db.Friendships.Add(new Friendship { RequesterId = Ben, AddresseeId = Stranger, Status = FriendshipStatus.Accepted });
        await _db.SaveChangesAsync();
        await InviteAsync((await SaveAsync(_secret)).Id, Ben);
        var plan = await _challenges.AcceptAsync(Ben, (await _challenges.OverviewAsync(Ben)).Invites.Single().Id, false);
        Task Reshare(int id) => _challenges.InviteAsync(Ben, false, id, new InviteWoodpeckerDto { Title = "x", UserIds = { Stranger } });
        var copy = (await _service.GetCollectionsAsync(Ben, false)).Single().Id;
        await Assert.ThrowsAsync<DomainValidationException>(() => Reshare(copy));

        // Kopie löschen und den Satz des Trainings neu speichern: weiter spielbar, weiter nicht teilbar.
        await _service.DeleteCollectionAsync(Ben, copy);
        while ((await _service.GetNextAsync(Ben, plan.Id)).Puzzle is { } p)
            await _service.RecordAttemptAsync(Ben, plan.Id, new() { BookPuzzleId = p.Id, Solved = true });
        var saved = await _service.CreateCollectionAsync(Ben, false, new() { PlanId = plan.Id });
        Assert.Equal((2, false), (saved.Playable, saved.CanShare));
        await Assert.ThrowsAsync<DomainValidationException>(() => Reshare(saved.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.CreateCollectionAsync(Ben, false,
            new() { Sources = new() { new() { BookId = _secret } } }));
        Assert.Empty((await _challenges.OverviewAsync(Stranger)).Invites);
    }

    [Fact]
    public async Task Accept_NeedsArchiveConsent_AndSenderStillWithAccess()
    {
        var own = await _service.CreateAsync(Ben, false, new CreateWoodpeckerPlanDto { BookIds = { _open } });
        var c = await SaveAsync(_open, _secret);
        await InviteAsync(c.Id, Ben);
        var id = (await _challenges.OverviewAsync(Ben)).Invites.Single().Id;
        await Assert.ThrowsAsync<ConflictException>(() => _challenges.AcceptAsync(Ben, id, false));
        Assert.Null((await _service.GetAsync(Ben, own.Id)).ArchivedAt);
        Assert.Single((await _challenges.OverviewAsync(Ben)).Invites);
        (await _db.Books.FindAsync(_secret))!.OwnerUserId = Stranger;   // Anna hat den Kurs inzwischen verloren
        await _db.SaveChangesAsync();
        Assert.Equal(3, (await _challenges.AcceptAsync(Ben, id, true)).SetSize);
        Assert.NotNull((await _service.GetAsync(Ben, own.Id)).ArchivedAt);
    }

    [Fact]
    public async Task Compare_OnCommonPuzzles_ShowsShortenedSet_AndLeaveHides()
    {
        var c = await SaveAsync(_open, _secret);
        await InviteAsync(c.Id, Ben, Cora);
        var id = (await _challenges.OverviewAsync(Ben)).Invites.Single().Id;
        var ben = await _challenges.AcceptAsync(Ben, id, false);
        var anna = await _service.CreateAsync(Anna, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id });   // hängt sich an
        Assert.True(ben.InChallenge);                                   // die Absenderin nimmt von Anfang an teil
        Assert.True((await _service.GetAsync(Anna, anna.Id)).InChallenge);
        await SolveAsync(Anna, anna.Id, 3, true, 10);
        await SolveAsync(Ben, ben.Id, 2, false, 4);
        await _service.FinishSetAsync(Ben, ben.Id);

        var view = await _challenges.GetAsync(Anna, id);
        Assert.Equal(new[] { "cora" }, view.Pending);
        Assert.Equal(new[] { "anna", "ben" }, view.Members.Select(m => m.Username));
        var b = view.Members[1].Cycles.Single();
        Assert.Equal((2, 5, true), (b.Attempted, b.Total, b.Finished));
        Assert.Equal((2, 0, 2, 8, 20), (b.VersusMe!.Count, b.VersusMe.Solved, b.VersusMe.ThenSolved, b.VersusMe.TimeSeconds, b.VersusMe.ThenTimeSeconds));
        Assert.Empty((await _challenges.GetAsync(Ben, id)).Pending);   // Einladungen sieht nur der Absender
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.GetAsync(Cora, id));

        await _challenges.LeaveAsync(Ben, id);
        Assert.False((await _service.GetAsync(Anna, anna.Id)).InChallenge);
        Assert.Equal("anna", Assert.Single((await _challenges.GetAsync(Anna, id)).Members).Username);
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.GetAsync(Ben, id));
        Assert.Equal(2, (await _service.GetAsync(Ben, ben.Id)).SetSize);
        Assert.Equal(0, (await InviteAsync(c.Id, Ben)).Sent);          // 24 h Ruhe
        _clock.Now = _clock.Now.AddHours(25);
        Assert.Equal(1, (await InviteAsync(c.Id, Ben)).Sent);
        await _challenges.LeaveAsync(Anna, id);                         // letzte Teilnehmerin → alles weg
        Assert.Empty(_db.WoodpeckerChallenges);
        Assert.Empty((await _challenges.OverviewAsync(Cora)).Invites);
    }

    [Fact]
    public async Task Decline_KeepsCopyOnRequest_UnfriendedOrDeletedCollectionEndsInvite()
    {
        var c = await SaveAsync(_open, _secret);
        await InviteAsync(c.Id, Ben, Cora);
        var id = (await _challenges.OverviewAsync(Ben)).Invites.Single().Id;
        await _challenges.DeclineAsync(Ben, id, true);
        Assert.Empty(await _service.ListAsync(Ben));
        Assert.Equal(("Duell", 5), (await _service.GetCollectionsAsync(Ben, false)).Select(x => (x.Name, x.Count)).Single());

        var friendship = _db.Friendships.Single(f => f.RequesterId == Cora);
        _db.Friendships.Remove(friendship);
        await _db.SaveChangesAsync();
        Assert.Empty((await _challenges.OverviewAsync(Cora)).Invites);
        await Assert.ThrowsAsync<NotFoundException>(() => _challenges.AcceptAsync(Cora, id, false));

        await _service.DeleteCollectionAsync(Anna, c.Id);
        Assert.DoesNotContain(_db.WoodpeckerChallengeMembers, m => m.Status == WoodpeckerMemberStatus.Pending);
    }

    /// <summary>Aufgaben aus Partien des Absenders: der Empfänger spielt sie, sieht aber weder Spieler noch Partie.</summary>
    [Fact]
    public async Task Accepted_OwnGamePuzzles_ComeWithoutTheirOrigin()
    {
        foreach (var p in await _db.BookPuzzles.Where(p => p.BookId == _secret).ToListAsync())
            (p.Source, p.SourceGame, p.Title, p.Chapter, p.Comment) = ("tactic-harvest", "own:7:18", "Anna – Bert", "Anna – Bert (2026)", "gespielt wurde Ke2");
        await _db.SaveChangesAsync();
        var c = await SaveAsync(_secret);
        await InviteAsync(c.Id, Ben);
        var plan = await _challenges.AcceptAsync(Ben, Assert.Single((await _challenges.OverviewAsync(Ben)).Invites).Id, false);

        var got = (await _service.GetNextAsync(Ben, plan.Id)).Puzzle!;
        Assert.Equal("a1a2", got.Moves);
        Assert.Equal((null, null, null, null, ""), (got.Title, got.Chapter, got.Comment, got.SourceGame, got.LineId));
        // Einzeln nur für ihn, nicht für andere.
        var lines = new BookPuzzleService(_db, Microsoft.Extensions.Logging.Abstractions.NullLogger<BookPuzzleService>.Instance, new NoOpTaskQueue());
        Assert.Null((await lines.GetByIdAsync(got.Id, Ben))!.Title);
        Assert.Null(await lines.GetByIdAsync(got.Id, Stranger));

        var own = await _service.CreateAsync(Anna, false, new CreateWoodpeckerPlanDto { CollectionId = c.Id });
        Assert.Equal("Anna – Bert", (await _service.GetNextAsync(Anna, own.Id)).Puzzle!.Title);

        // Auch die Statistik nennt dem Empfänger keine Bezeichnung; mit Zugang zum Kurs steht sie da.
        foreach (var (user, id, label) in new[] { (Ben, plan.Id, ""), (Anna, own.Id, "Anna – Bert") })
        {
            await SolveAsync(user, id, 1, false, 9);
            await _service.FinishSetAsync(user, id);
            _clock.Now = _clock.Now.AddDays(3);
            await _service.StartNextCycleAsync(user, id);
            await SolveAsync(user, id, 1, false, 9);
            var stats = await _service.GetStatsAsync(user, id);
            Assert.Equal(label, Assert.Single(stats.Slowest).Label);
            Assert.Equal(label, Assert.Single(stats.AlwaysMissed).Label);
        }
    }

    /// <summary>Gewöhnliche Aufgaben eines geteilten Satzes behalten in der Statistik ihre Bezeichnung.</summary>
    [Fact]
    public async Task Accepted_OrdinaryPuzzles_KeepTheirLabelInStats()
    {
        foreach (var p in await _db.BookPuzzles.Where(p => p.BookId == _secret).ToListAsync()) p.Title = "Matt in zwei";
        await _db.SaveChangesAsync();
        var c = await SaveAsync(_secret);
        await InviteAsync(c.Id, Ben);
        var plan = await _challenges.AcceptAsync(Ben, Assert.Single((await _challenges.OverviewAsync(Ben)).Invites).Id, false);
        await SolveAsync(Ben, plan.Id, 1, false, 9);
        Assert.Equal("Matt in zwei", Assert.Single((await _service.GetStatsAsync(Ben, plan.Id)).Slowest).Label);
    }
}
