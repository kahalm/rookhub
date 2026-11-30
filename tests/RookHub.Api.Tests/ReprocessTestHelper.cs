using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests;

/// <summary>
/// Stub-<see cref="ICourseReimporter"/> für Tests: zeichnet die angeforderten Re-Fetch-Aufrufe auf
/// und liefert eine konfigurierbare Import-Id (oder null = „kein Bearer / nicht möglich").
/// </summary>
public class StubCourseReimporter : ICourseReimporter
{
    public List<(int OwnerUserId, string Bid, string Target, string CourseName, int? TargetRepertoireId, bool? KnownCached, bool TrustOwnership)> Calls { get; } = new();
    public int? ReturnId { get; set; }
    /// <summary>Batch-Cache-Menge, die <see cref="GetCachedBidsAsync"/> liefert (leer = nichts gecacht).</summary>
    public HashSet<string> CachedBids { get; set; } = new();
    /// <summary>Wie oft der Batch-Cache-Abruf aufgerufen wurde (soll 1× je Reprocess-Lauf sein).</summary>
    public int GetCachedBidsCalls { get; private set; }

    public Task<int?> EnqueueReimportAsync(int ownerUserId, string bid, string target, string courseName, int? targetRepertoireId = null, bool? knownCached = null, bool trustOwnership = false, CancellationToken ct = default)
    {
        Calls.Add((ownerUserId, bid, target, courseName, targetRepertoireId, knownCached, trustOwnership));
        return Task.FromResult(ReturnId);
    }

    public Task<HashSet<string>> GetCachedBidsAsync(CancellationToken ct = default)
    {
        GetCachedBidsCalls++;
        return Task.FromResult(CachedBids);
    }
}

/// <summary>
/// Stub-<see cref="ICachedLineSource"/> für Tests: der geteilte piratechess-Linien-Cache als Wörterbuch
/// (oid → PGN der Linie, wie <c>GetCachedLinePgnsAsync</c> es liefert). Zeichnet jede Abfrage samt Modus auf
/// und kann eine bestimmte Abfrage werfen lassen (piratechess nicht erreichbar).
/// </summary>
public class StubCachedLineSource : ICachedLineSource
{
    public Dictionary<string, string> Lines { get; } = new(StringComparer.Ordinal);
    public List<(IReadOnlyList<string> Oids, string Mode)> PgnCalls { get; } = new();
    public int OidCalls { get; private set; }
    /// <summary>Die Kurs-Ids aller Abfragen (Existenz wie PGN), in Aufrufreihenfolge.</summary>
    public List<string> Bids { get; } = new();
    /// <summary>1-basierte Nummer der PGN-Abfrage, die wirft (null = keine).</summary>
    public int? ThrowOnPgnCall { get; set; }
    /// <summary>Läuft während jeder PGN-Abfrage — steht für einen anderen Weg, der in der Zwischenzeit schreibt.</summary>
    public Action? OnPgnCall { get; set; }

    public Task<HashSet<string>> GetCachedLineOidsAsync(string bid, IReadOnlyCollection<string> oids, CancellationToken ct = default)
    {
        OidCalls++;
        Bids.Add(bid);
        return Task.FromResult(oids.Where(Lines.ContainsKey).ToHashSet(StringComparer.Ordinal));
    }

    public Task<Dictionary<string, string>> GetCachedLinePgnsAsync(string bid, IEnumerable<string> oids, string mode = "None", CancellationToken ct = default)
    {
        Bids.Add(bid);
        var list = oids.ToList();
        PgnCalls.Add((list, mode));
        OnPgnCall?.Invoke();
        if (ThrowOnPgnCall == PgnCalls.Count)
            throw new ChessableProxyException(System.Net.HttpStatusCode.BadGateway, "piratechess nicht erreichbar");
        return Task.FromResult(list.Where(Lines.ContainsKey).ToDictionary(o => o, o => Lines[o], StringComparer.Ordinal));
    }
}

/// <summary>Baut einen <see cref="ImportReprocessService"/> für Tests (NullLogger, Stub-Reimporter).</summary>
public static class ReprocessTestHelper
{
    public static ImportReprocessService Build(AppDbContext db, ICourseReimporter? reimporter = null,
        ICachedLineSource? cachedLines = null)
        => new(db, new PgnImportService(db), reimporter ?? new StubCourseReimporter(),
               NullLogger<ImportReprocessService>.Instance, cachedLines: cachedLines);
}

/// <summary>Test-Doppel für <see cref="IReprocessLauncher"/>: merkt sich die aufgerufenen Läufe,
/// ohne einen echten Hintergrund-Task/Scope zu starten.</summary>
public sealed class RecordingReprocessLauncher : IReprocessLauncher
{
    public int CoursesCalls { get; private set; }
    public int RepertoiresCalls { get; private set; }
    public bool? LastLocalOnly { get; private set; }

    public void LaunchCourses(int userId, bool isAdmin, bool localOnly) { CoursesCalls++; LastLocalOnly = localOnly; }
    public void LaunchRepertoires(int userId, bool isAdmin, bool localOnly) { RepertoiresCalls++; LastLocalOnly = localOnly; }

    /// <summary>Laufende Läufe, die ein Test vorgibt (Schlüssel: Sektion + Nutzer).</summary>
    public Dictionary<(string Section, int UserId), ReprocessRun> Runs { get; } = new();
    public ReprocessRun? CurrentRun(string section, int userId) => Runs.GetValueOrDefault((section, userId));
}
