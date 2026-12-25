using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using Microsoft.Extensions.Caching.Memory;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Zählt je Cache und Konto, wie oft dessen Repertoire-Einträge verworfen wurden. Wer einen Eintrag lange aufbaut, merkt sich den
/// Stand vorher und legt nur ab, wenn seitdem nichts verworfen wurde — sonst stünde der alte Inhalt noch Minuten im Cache.
/// </summary>
internal static class CacheGenerations
{
    private static readonly ConditionalWeakTable<IMemoryCache, ConcurrentDictionary<int, int>> Books = new();

    public static int Current(IMemoryCache cache, int userId) =>
        Books.TryGetValue(cache, out var book) && book.TryGetValue(userId, out var n) ? n : 0;

    /// <summary>VOR dem Entfernen aus dem Cache aufrufen: ein gleichzeitiges Ablegen sieht dann entweder den neuen Stand oder wird
    /// vom Entfernen miterfasst.</summary>
    public static void Invalidated(IMemoryCache cache, int userId) =>
        Books.GetValue(cache, _ => new()).AddOrUpdate(userId, 1, (_, n) => n + 1);
}
