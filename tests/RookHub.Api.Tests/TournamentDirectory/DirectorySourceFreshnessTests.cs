using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.TournamentDirectory;

namespace RookHub.Api.Tests.TournamentDirectory;

/// <summary>Quellen, die seit Tagen schweigen, fallen im Log auf — leer, gescheitert oder gar nicht gelaufen.</summary>
public class DirectorySourceFreshnessTests : IDisposable
{
    private static readonly DateTime Now = DateTime.UtcNow;

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private void Add(DirectorySourceKind kind, int seenDaysAgo, int startsInDays = 30, bool removed = false)
    {
        var id = Guid.NewGuid().ToString("N")[..12];
        var entry = new TournamentDirectoryEntry
        {
            PublicId = id, Name = id, Federation = "NED", FirstSeenAt = Now, LastSeenAt = Now,
            StartDate = DateOnly.FromDateTime(Now).AddDays(startsInDays), RemovedAt = removed ? Now : null,
        };
        entry.Sources.Add(new TournamentDirectorySource
        {
            Kind = kind, ExternalId = id, FirstSeenAt = Now, LastSeenAt = Now.AddDays(-seenDaysAgo),
        });
        _db.TournamentDirectoryEntries.Add(entry);
    }

    [Fact]
    public async Task WarnStaleAsync_NamesOnlySourcesThatHaveBeenSilentForDays()
    {
        Add(DirectorySourceKind.DutchChessFederation, seenDaysAgo: 9);
        Add(DirectorySourceKind.DutchChessFederation, seenDaysAgo: 12);
        // Ein Eintrag veraltet, die Quelle liefert aber noch: nicht melden.
        Add(DirectorySourceKind.PolishChessFederation, seenDaysAgo: 20);
        Add(DirectorySourceKind.PolishChessFederation, seenDaysAgo: 0);
        // Von Hand, vergangen, zurueckgezogen: keine Aussage ueber die Quelle.
        Add(DirectorySourceKind.Manual, seenDaysAgo: 90);
        Add(DirectorySourceKind.WelshChessUnion, seenDaysAgo: 90, startsInDays: -5);
        Add(DirectorySourceKind.IrishChessUnion, seenDaysAgo: 90, removed: true);
        await _db.SaveChangesAsync();
        var log = new TestLogger<DirectorySourceFreshnessTests>();

        var stale = await DirectorySourceFreshness.WarnStaleAsync(_db, Now, log, CancellationToken.None);

        Assert.Equal([DirectorySourceKind.DutchChessFederation], stale);
        Assert.Equal([LogLevel.Warning], log.Levels);
        Assert.Contains(Now.AddDays(-9).ToString("yyyy-MM-dd"), Assert.Single(log.Messages));
        Assert.Contains("2 kuenftige", log.Messages[0]);
    }
}
