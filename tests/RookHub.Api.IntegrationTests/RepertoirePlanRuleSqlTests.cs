using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Festgehaltene Merkregeln (Tabelle <c>RepertoirePlanRules</c>) gegen echtes MariaDB: Unique-Index, Sortierung der
/// Spalten, Cascades und die wiederholbare Migration — nichts davon kennt InMemory.</summary>
public class RepertoirePlanRuleSqlTests(RepertoirePlanRuleSqlFixture fixture) : IAsyncLifetime, IClassFixture<RepertoirePlanRuleSqlFixture>
{
    private const string Key = "r|e4|e5";
    private readonly List<AppDbContext> _contexts = new();

    public Task InitializeAsync() => fixture.ResetAsync();

    public async Task DisposeAsync()
    {
        foreach (var db in _contexts) await db.DisposeAsync();
    }

    private AppDbContext Fresh(params IInterceptor[] interceptors)
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseMySql(fixture.Schema.ConnectionString, DbServerVersion.Current).AddInterceptors(interceptors).Options);
        _contexts.Add(db);
        return db;
    }

    private static RepertoirePlanRuleService Service(AppDbContext db) => new(db, new RepertoirePlanService(db));

    private async Task<(int User, int Repertoire)> SeedAsync(string name)
    {
        var db = Fresh();
        var rep = new Repertoire { User = new AppUser { Username = name, PasswordHash = "x" }, Name = "Rep " + name, Color = "b" };
        rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = "[Event \"?\"]\n[White \"Linie\"]\n[Black \"plan\"]\n\n1. e4 e5 2. Nf3 Nc6 *\n\n"
            + "[Event \"?\"]\n[White \"Linie\"]\n[Black \"Plan\"]\n\n1. e4 e5 2. Nc3 Nf6 *\n" });
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        return (rep.UserId, rep.Id);
    }

    /// <summary>Der Wettlauf zweier Geräte: die Zeile des anderen entsteht GENAU zwischen Nachsehen und Einfügen.</summary>
    [MySqlFact]
    public async Task Save_LosesTheRaceForTheInsert_ChangesTheOtherRowInstead()
    {
        var (user, rep) = await SeedAsync("race");
        var rival = new RunBeforeFirstSave(async () =>
            await Service(Fresh()).SaveAsync(user, rep, new SavePlanRuleRequest("plan", Key, Text: "vom anderen Gerät"), default));

        var saved = await Service(Fresh(rival)).SaveAsync(user, rep, new SavePlanRuleRequest("plan", Key, Note: "von hier"), default);

        Assert.True(rival.Ran);
        var row = Assert.Single(await Fresh().RepertoirePlanRules.AsNoTracking().ToListAsync());
        Assert.Equal((saved.Id, "vom anderen Gerät", "von hier"), (row.Id, row.Text, row.Note));
    }

    [MySqlFact]
    public async Task ChapterAndKey_AreCaseSensitive_RowsDieWithTheRepertoire()
    {
        var (user, rep) = await SeedAsync("case");
        var service = Service(Fresh());
        await service.SaveAsync(user, rep, new SavePlanRuleRequest("plan", Key), default);
        await service.SaveAsync(user, rep, new SavePlanRuleRequest("Plan", Key), default);
        await service.SaveAsync(user, rep, new SavePlanRuleRequest("plan", "x|a", Text: "klein"), default);
        await service.SaveAsync(user, rep, new SavePlanRuleRequest("plan", "x|A", Text: "groß"), default);
        Assert.Equal(4, await Fresh().RepertoirePlanRules.CountAsync());

        var db = Fresh();
        await db.Repertoires.Where(r => r.Id == rep).ExecuteDeleteAsync();

        Assert.Equal(0, await db.RepertoirePlanRules.CountAsync());
    }

    /// <summary>Umziehen aus einem verschwundenen Kapitel, während ein zweites Gerät dieselbe Regel im Ziel anlegt: eine Zeile, nichts verloren.</summary>
    [MySqlFact]
    public async Task Move_LosesTheRaceForTheTarget_MergesInstead()
    {
        var (user, rep) = await SeedAsync("move");
        var db = Fresh();
        db.RepertoirePlanRules.Add(new RepertoirePlanRule { UserId = user, RepertoireId = rep, Chapter = "PLAN", RuleKey = Key, Note = "alt" });
        await db.SaveChangesAsync();
        var rival = new RunBeforeFirstSave(async () =>
            await Service(Fresh()).SaveAsync(user, rep, new SavePlanRuleRequest("plan", Key, Note: "neu"), default));

        Assert.Empty(await Service(Fresh(rival)).MoveAsync(user, rep, new MovePlanRulesRequest("PLAN", "plan"), default));

        Assert.True(rival.Ran);
        var row = Assert.Single(await Fresh().RepertoirePlanRules.AsNoTracking().ToListAsync());
        Assert.Equal(("plan", "neu\nalt"), (row.Chapter, row.Note));
    }

    /// <summary>Abgebrochener Start: die Tabelle steht, der Eintrag in der Migrationsliste fehlt. Der nächste Start läuft trotzdem durch.</summary>
    [MySqlFact]
    public async Task Migration_RunsAgain_WhenTheTableIsAlreadyThere()
    {
        var db = Fresh();
        await db.Database.ExecuteSqlRawAsync("DELETE FROM `__EFMigrationsHistory` WHERE `MigrationId` LIKE '%\\_RepertoirePlanRules'");
        Assert.Single(await db.Database.GetPendingMigrationsAsync());

        await db.Database.MigrateAsync();

        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        Assert.Equal(0, await db.RepertoirePlanRules.CountAsync());
    }

    private sealed class RunBeforeFirstSave(Func<Task> run) : SaveChangesInterceptor
    {
        public bool Ran { get; private set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (!Ran) { Ran = true; await run(); }
            return result;
        }
    }
}

public sealed class RepertoirePlanRuleSqlFixture() : MariaDbClassFixture("planrules", withApp: false);
