using System.Threading.Channels;

namespace RookHub.Api.Services.Tournaments.Live;

/// <summary>
/// Ein Eintrag im gemeinsamen Strom eines Zuschauers: Ereignis der eigenen Runde (<see cref="Event"/> allein), Ereignis einer
/// fremden Runde (dazu <see cref="External"/>) oder die Meldung, dass eine fremde Runde nicht zu haben ist (<see cref="Failed"/>).
/// </summary>
public readonly record struct LiveStreamItem(LiveEvent? Event, ExternalRoundInfo? External = null, (string Round, string Code)? Failed = null);

/// <summary>
/// Die fremden Runden EINER Verbindung (<c>?ext=</c>/<c>?extra=</c>): prüfen, dass die Quelle sie kennt, Platz belegen, im Hub
/// mitschauen — nur die gewählten Partien. Läuft NEBEN der eigenen Runde, und jede fremde Runde für sich: eine langsame oder
/// gestörte Quelle hält weder die eigene Runde noch die übrigen Bretter auf. Antwortet die Quelle gerade nicht, meldet der Strom
/// das einmal (<c>live_lichess_busy</c> / <c>live_chesscom_unavailable</c>) und versucht es nach
/// <see cref="ExternalRoundRegistry.RetryDelays"/> erneut, dann nicht mehr. Platz und Abo hängen am Block, der sie braucht —
/// jeder Ausgang (Ende, Abbruch, Fehler) gibt sie frei.
/// </summary>
public sealed class ExternalBoardsFeed(IReadOnlyList<ExternalBoardRef> refs, string? ownRoundId, bool eval, BroadcastLiveHub hub,
    ExternalRoundRegistry rounds)
{
    /// <summary>Läuft, bis der Zuschauer geht (<paramref name="ct"/>) oder keine der Runden mehr etwas liefert.</summary>
    public Task RunAsync(ChannelWriter<LiveStreamItem> to, CancellationToken ct) => Task.WhenAll(
        refs.Where(r => r.RoundId != ownRoundId).GroupBy(r => r.RoundId)
            .Select(g => RunRoundAsync(g.Key, g.Select(r => r.GameId).ToHashSet(StringComparer.Ordinal), to, ct)));

    private async Task RunRoundAsync(string roundId, IReadOnlySet<string> games, ChannelWriter<LiveStreamItem> to, CancellationToken ct)
    {
        void Fail(string code) => to.TryWrite(new LiveStreamItem(null, Failed: (roundId, code)));
        try
        {
            for (var attempt = 0; ; attempt++)
            {
                var (info, code) = await rounds.TryResolveAsync(roundId, ct);
                if (info is not null)
                {
                    using var seat = rounds.TryWatch(roundId);
                    if (seat is null) { Fail("live_ext_limit"); return; }
                    await using var sub = hub.Subscribe(roundId, info.Finished, eval, games);
                    await foreach (var e in sub.Events.ReadAllAsync(ct)) to.TryWrite(new LiveStreamItem(e, info));
                    return;
                }
                if (code is null) { Fail("live_ext_not_found"); return; }
                if (attempt == 0) Fail(code);
                if (attempt >= rounds.RetryDelays.Count) return;
                await Task.Delay(rounds.RetryDelays[attempt], ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { /* Zuschauer weg */ }
    }
}
