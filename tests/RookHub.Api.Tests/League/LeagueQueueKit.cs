using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.League;

/// <summary>Scopes mit eigenem DbContext auf eine InMemory-Datenbank — wie sie der Hintergrundaufbau der Liga-Warteschlange
/// bekommt. <see cref="Gate"/> hält einen Aufbau an, <see cref="Fail"/> lässt ihn scheitern.</summary>
internal sealed class LeagueQueueScopes(string database) : IServiceScopeFactory
{
    private readonly ServiceProvider _services = new ServiceCollection()
        .AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(database)).BuildServiceProvider();
    private int _created;

    public ManualResetEventSlim Gate { get; } = new(initialState: true);
    public volatile bool Fail;
    public int Created => Volatile.Read(ref _created);

    public IServiceScope CreateScope()
    {
        Interlocked.Increment(ref _created);
        Gate.Wait(TimeSpan.FromSeconds(30));
        if (Fail) throw new InvalidOperationException("Datenbank weg");
        return _services.GetRequiredService<IServiceScopeFactory>().CreateScope();
    }

    /// <summary>Eine Warteschlange, deren erste Liste schon steht.</summary>
    public async Task<LeagueAnalysisQueue> ReadyQueueAsync(DateTime? now = null)
    {
        var queue = new LeagueAnalysisQueue(this, NullLogger<LeagueAnalysisQueue>.Instance);
        queue.RefreshIfDue(now ?? DateTime.UtcNow, default);
        await queue.Building;
        return queue;
    }
}
