using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Models;
using RookHub.Api.Services.Og;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Turnierkarte der Link-Vorschau gegen ECHTES MariaDB: die Suche nach dem geltenden Eintrag eines zusammengeführten.</summary>
public class OgWithdrawnEntrySqlTests(OgWithdrawnEntrySqlFixture fixture) : IAsyncLifetime, IClassFixture<OgWithdrawnEntrySqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static TournamentDirectoryEntry Entry(string id, string name, bool removed) => new()
    {
        PublicId = id, Name = name, Federation = "POL", LocationText = "Musterstadt", RemovedAt = removed ? DateTime.UtcNow : null,
        StartDate = new DateOnly(2027, 1, 16), EndDate = new DateOnly(2027, 1, 17),
    };

    [MySqlFact]
    public async Task CurrentEntry_FindsTheActiveOne_AndTellsMergedFromWithdrawn()
    {
        await using var db = fixture.Schema.NewContext();
        var gone = Entry("x4", "Anderes Turnier", removed: true);
        gone.Sources.Add(new TournamentDirectorySource { Kind = DirectorySourceKind.ChessResults, ExternalId = "x4" });
        db.TournamentDirectoryEntries.AddRange(Entry("x1", "Winteropen", removed: true), Entry("x2", "Winteropen", removed: false),
            Entry("x3", "Unter altem Namen", removed: true), gone);
        await db.SaveChangesAsync();
        var meta = new OgMetaService(null!, null!, null!, null!, db, NullLogger<OgMetaService>.Instance);

        async Task<(string, bool)> Current(string id)
        {
            var (entry, withdrawn) = await meta.CurrentEntryAsync(await db.TournamentDirectoryEntries.AsNoTracking().SingleAsync(e => e.PublicId == id), default);
            return (entry.PublicId, withdrawn);
        }
        Assert.Equal(("x2", false), await Current("x1"));
        Assert.Equal(("x3", false), await Current("x3"));     // Vermerk abgewandert
        Assert.Equal(("x4", true), await Current("x4"));
    }
}

public sealed class OgWithdrawnEntrySqlFixture() : MariaDbClassFixture("ogwithdrawn", withApp: false);
