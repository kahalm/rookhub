using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Threading.Channels;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Tests.Tournaments.Live;

/// <summary>Lichess ohne Netz: Antworten je Pfad, Ströme als Kanäle, die der Test befüllt. Zählt die Abrufe.</summary>
internal sealed class FakeLichessLiveSource : ILichessLiveSource
{
    public Dictionary<string, string?> RoundPgn { get; } = new();
    public Dictionary<string, string?> Tours { get; } = new();
    public Dictionary<string, string?> ToursOfRound { get; } = new();
    public Dictionary<string, string?> Searches { get; } = new();
    public Dictionary<string, string?> CloudEvals { get; } = new();
    public string? Top { get; set; } = """{"active":[],"upcoming":[],"past":{"currentPageResults":[]}}""";

    public int StreamsOpened;
    public int StreamsClosed;
    public int RoundPgnCalls;
    public int SearchCalls;
    public int CloudEvalCalls;
    public readonly List<string> StreamedRounds = [];

    private readonly Dictionary<string, Channel<string>> _streams = new();

    /// <summary>Der Kanal hinter dem (nächsten) Strom einer Runde.</summary>
    public Channel<string> StreamOf(string roundId)
    {
        lock (_streams)
        {
            if (!_streams.TryGetValue(roundId, out var ch)) _streams[roundId] = ch = Channel.CreateUnbounded<string>();
            return ch;
        }
    }

    /// <summary>Läuft vor der Antwort auf den Runden-Export (bekommt die Nummer des Abrufs ab 1); darf werfen.</summary>
    public Action<int>? BeforeRoundPgn { get; set; }
    public Task<string?> GetRoundPgnAsync(string roundId, CancellationToken ct)
    {
        var call = Interlocked.Increment(ref RoundPgnCalls);
        BeforeRoundPgn?.Invoke(call);
        return Task.FromResult(RoundPgn.GetValueOrDefault(roundId));
    }

    private readonly ConcurrentDictionary<string, TaskCompletionSource> _opened = new();
    private TaskCompletionSource OpenedOf(string roundId) =>
        _opened.GetOrAdd(roundId, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));

    /// <summary>
    /// Wartet, bis der Hub den Strom der Runde geöffnet hat (danach zählt <see cref="StreamsOpened"/> ihn mit). Nötig vor jedem
    /// Vergleich der Stromzahl: Partien und Vollstand kommen aus dem Runden-PGN, der Hub öffnet den Strom erst DANACH —
    /// <c>Peek</c> oder ein Snapshot sagen also nichts über den Strom (CI-Ausfall 08.12.2026, Tag v1.122.1).
    /// </summary>
    public async Task StreamOpenedAsync(string roundId)
    {
        try { await OpenedOf(roundId).Task.WaitAsync(TimeSpan.FromSeconds(30)); }
        catch (TimeoutException) { Assert.Fail($"Der Hub hat den Lichess-Strom der Runde {roundId} nie geöffnet (30 s gewartet)."); }
    }

    public async IAsyncEnumerable<string> StreamRoundAsync(string roundId, [EnumeratorCancellation] CancellationToken ct)
    {
        Interlocked.Increment(ref StreamsOpened);
        lock (StreamedRounds) StreamedRounds.Add(roundId);
        OpenedOf(roundId).TrySetResult();
        var ch = StreamOf(roundId);
        yield return "";                                                   // verbunden (wie HttpLichessLiveSource)
        try
        {
            while (await ch.Reader.WaitToReadAsync(ct))
                while (ch.Reader.TryRead(out var s)) yield return s;
        }
        finally
        {
            Interlocked.Increment(ref StreamsClosed);
            lock (_streams) _streams.Remove(roundId);
        }
    }

    /// <summary>Lichess drosselt (429): jeder Turnier-Abruf wirft.</summary>
    public bool RateLimited { get; set; }
    public Task<string?> GetTourAsync(string tourId, CancellationToken ct) =>
        RateLimited ? throw new LichessRateLimitedException() : Task.FromResult(Tours.GetValueOrDefault(tourId));
    public int TourOfRoundCalls;
    /// <summary>Lichess drosselt (429) die Runden-Abrufe <c>/api/broadcast/-/-/{roundId}</c>.</summary>
    public bool TourOfRoundRateLimited { get; set; }
    /// <summary>Anderer Fehler beim Runden-Abruf (Netz, Zeitüberschreitung).</summary>
    public Exception? TourOfRoundError { get; set; }
    /// <summary>Läuft vor der Antwort auf einen Runden-Abruf (langsame oder scheiternde Quelle für EINE Runde).</summary>
    public Func<string, CancellationToken, Task>? BeforeTourOfRound { get; set; }
    public async Task<string?> GetTourOfRoundAsync(string roundId, CancellationToken ct)
    {
        Interlocked.Increment(ref TourOfRoundCalls);
        if (BeforeTourOfRound is { } before) await before(roundId, ct);
        if (TourOfRoundRateLimited) throw new LichessRateLimitedException();
        if (TourOfRoundError is { } error) throw error;
        return ToursOfRound.GetValueOrDefault(roundId);
    }
    public int TopCalls;
    public Task<string?> GetTopAsync(CancellationToken ct)
    {
        Interlocked.Increment(ref TopCalls);
        return Task.FromResult(Top);
    }

    public Task<string?> SearchAsync(string query, CancellationToken ct)
    {
        Interlocked.Increment(ref SearchCalls);
        return Task.FromResult(Searches.GetValueOrDefault(query) ?? """{"currentPageResults":[],"nextPage":null}""");
    }

    public Task<string?> CloudEvalAsync(string fen, CancellationToken ct)
    {
        Interlocked.Increment(ref CloudEvalCalls);
        return Task.FromResult(CloudEvals.GetValueOrDefault(fen));
    }

    public Dictionary<string, string?> TourPlayers { get; } = new();
    public int TourPlayersCalls;
    public Task<string?> GetTourPlayersAsync(string tourId, CancellationToken ct)
    {
        Interlocked.Increment(ref TourPlayersCalls);
        if (RateLimited) throw new LichessRateLimitedException();
        return Task.FromResult(TourPlayers.GetValueOrDefault(tourId));
    }
}

/// <summary>Bausteine für Übertragungs-PGN wie im echten Strom (österreichische Bundesliga, 25.11.2026).</summary>
internal static class LivePgn
{
    public static string Game(string gameId, string white, string black, string moves, string result = "*",
        string? whiteFide = null, string? blackFide = null, string? whiteTeam = null, string? blackTeam = null, string round = "1.1") =>
        $"[Event \"1. Bundesliga AUT 2026/2027\"]\n[Site \"Mayrhofen, Austria\"]\n[Round \"{round}\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n"
        + $"[Result \"{result}\"]\n[WhiteElo \"2616\"]\n[WhiteTitle \"GM\"]\n"
        + (whiteTeam is null ? "" : $"[WhiteTeam \"{whiteTeam}\"]\n") + (whiteFide is null ? "" : $"[WhiteFideId \"{whiteFide}\"]\n")
        + "[BlackElo \"2462\"]\n"
        + (blackTeam is null ? "" : $"[BlackTeam \"{blackTeam}\"]\n") + (blackFide is null ? "" : $"[BlackFideId \"{blackFide}\"]\n")
        + "[Variant \"Standard\"]\n"
        + $"[GameURL \"https://lichess.org/broadcast/1-bundesliga-austria-20262027/round-1/L3MX2oE3/{gameId}\"]\n\n"
        + moves + " " + result + "\n\n\n";
}
