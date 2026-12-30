using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace RookHub.Api.Tests;

/// <summary>Spielt einen gleichzeitigen Schreiber nach: läuft genau einmal, unmittelbar vor dem ersten Speichern, auf das
/// <paramref name="when"/> zutrifft. Wirft <paramref name="action"/>, scheitert dieses Speichern damit.</summary>
public sealed class BeforeSaveInterceptor(Func<DbContext, bool> when, Func<Task> action) : SaveChangesInterceptor
{
    private bool _done;

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        if (!_done && when(eventData.Context!))
        {
            _done = true;
            await action();
        }
        return await base.SavingChangesAsync(eventData, result, cancellationToken);
    }
}
