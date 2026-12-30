using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Club;
using RookHub.Api.Services.Club;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Zwei Trainer speichern dieselbe Einheit GLEICHZEITIG: die Zeilensperre reiht sie, jeder gleicht gegen den Stand
/// des anderen ab. InMemory kennt weder Sperre noch Unique-Index.</summary>
public class ClubSessionMergeSqlTests(ClubSessionMergeSqlFixture fixture) : IAsyncLifetime, IClassFixture<ClubSessionMergeSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private AppDbContext Context() => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current, o => o.EnableRetryOnFailure()).Options);
    private static ClubActor Manager() => new(1, true, false);

    [MySqlFact]
    public async Task SimultaneousSaves_KeepBothChanges()
    {
        int group, session;
        var members = new List<int>();
        await using (var db = Context())
        {
            var svc = new ClubService(db);
            group = (await svc.CreateGroupAsync(Manager(), new ClubGroupInputDto { Name = "Anfänger" })).Id;
            for (var i = 0; i < 6; i++)
                members.Add((await svc.CreateMemberAsync(Manager(), new ClubMemberInputDto { FirstName = "Kind " + i, GroupIds = [group] })).Id);
            session = (await svc.SaveSessionAsync(Manager(), group, new ClubSessionInputDto { Date = "2026-09-25", Topic = "Gabel" })).Id;
        }

        // Jeder hakt genau ein anderes Kind ab, alle vom selben (leeren) Stand aus.
        await Task.WhenAll(members.Select(async present =>
        {
            await using var db = Context();
            await new ClubService(db).SaveSessionAsync(Manager(), group, new ClubSessionInputDto
            {
                Date = "2026-09-25", Topic = "Gabel", Base = new ClubSessionBaseDto { Date = "2026-09-25", Topic = "Gabel" },
                Attendance = [.. members.Select(m => new ClubAttendanceInputDto { MemberId = m, Status = m == present ? "present" : null })],
            }, session);
        }));

        await using (var db = Context())
        {
            var s = await new ClubService(db).GetSessionAsync(Manager(), session);
            Assert.Equal(members, s.Attendance.Where(a => a.Status == "present").Select(a => a.MemberId).Order());
        }
    }
}

public sealed class ClubSessionMergeSqlFixture() : MariaDbClassFixture("clubmerge", withApp: false);
