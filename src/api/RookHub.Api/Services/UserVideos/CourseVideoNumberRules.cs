using System.Globalization;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Einordnung gemeldeter Vimeo-Kennungen einer Kurs-Stelle in Vorschau und volles Video (1.196.0) — reine Funktionen über gezählten
/// Belegen, daher unabhängig von der Reihenfolge der Meldungen. Beschreibung: <c>docs/api/video-archiv.md</c>.
/// </summary>
internal static class CourseVideoNumberRules
{
    // Belege je Kennung. Wert = Zahl der Konten; 0 = nur von Gastprofil oder Kurs-Cache gesehen.
    internal const string Reporters = "n";          // so viele Konten haben diese Kennung gemeldet
    internal const string Cached = "cache";        // stand im Kurs-Cache
    internal const string Overhang = "clip";       // Abschnitte ragen deutlich über die Dauer hinaus
    internal const string Fits = "fit";            // Abschnitte liegen innerhalb der Dauer (samt Toleranz)
    internal const string Covers = "cover";        // letzter Abschnitt endet am Ende des Videos: es hat die volle Länge
    internal const string AmongPreviews = "pv";    // dieselbe Meldung enthielt Vorschau-Videos, das Konto hat also keinen Zugang
    internal const string AmongFull = "fu";        // vollständige Meldung ohne Vorschau, mehrere andere Videos mit voller Länge
    internal const string DurationPrefix = "d:";

    internal const int MaxCandidates = 12;
    internal const int MaxNumbersPerAccount = 4;
    internal const int MaxDurations = 8;

    /// <summary>Ein Video einer Meldung; <c>LastMarkerSec</c> = Ende des letzten Abschnitts, null = keine Abschnitte.</summary>
    internal sealed record Item(string? ChapterId, string? LessonId, string? VimeoId, double? DurationSec, double? LastMarkerSec);

    internal sealed record Observation(string ChapterId, string LessonId, string VimeoId, List<string> Facts);

    internal sealed class Candidate
    {
        public string Id { get; set; } = string.Empty;
        public Dictionary<string, int> Facts { get; set; } = [];
    }

    /// <summary>
    /// Belege einer Meldung. <paramref name="complete"/> = sie umfasst alle Kapitel des Kurses. Stellen mit mehreren verschiedenen
    /// Kennungen sind mehrdeutig (mehrere Videos je Kapitel) und bleiben weg.
    /// </summary>
    internal static List<Observation> Observe(IReadOnlyCollection<Item> items, bool complete)
    {
        var known = items.Where(i => i is { ChapterId: not null, VimeoId: not null }).ToList();
        var clip = known.Where(HasOverhang).Select(i => i.VimeoId!).ToHashSet(StringComparer.Ordinal);
        var covering = known.Where(ReachesEnd).Select(i => i.VimeoId!).ToHashSet(StringComparer.Ordinal);
        var allFull = complete && clip.Count == 0 && items.All(i => i.VimeoId != null);

        var result = new List<Observation>();
        foreach (var slot in known.GroupBy(i => (Chapter: i.ChapterId!, Lesson: i.LessonId ?? string.Empty)))
        {
            if (slot.Select(i => i.VimeoId).Distinct(StringComparer.Ordinal).Count() != 1) continue;
            var i = slot.First();
            var facts = new List<string>();
            if (i.DurationSec is { } d) facts.Add(DurationPrefix + Math.Round(d).ToString(CultureInfo.InvariantCulture));
            if (HasOverhang(i)) facts.Add(Overhang);
            else if (i is { DurationSec: not null, LastMarkerSec: not null }) facts.Add(Fits);
            if (ReachesEnd(i)) facts.Add(Covers);
            if (clip.Any(id => id != i.VimeoId)) facts.Add(AmongPreviews);
            if (allFull && covering.Count(id => id != i.VimeoId) >= 2) facts.Add(AmongFull);
            result.Add(new Observation(slot.Key.Chapter, slot.Key.Lesson, i.VimeoId!, facts));
        }
        return result;
    }

    private static bool HasOverhang(Item i) => UserCourseVideoCacheService.Overhangs(i.DurationSec, i.LastMarkerSec);

    /// <summary>Chessables Dauern sind auf ganze Minuten AUFgerundet: das volle Video endet nie nach seiner Dauer, aber bis zu 1 min davor.</summary>
    private static bool ReachesEnd(Item i) => i is { DurationSec: { } d, LastMarkerSec: { } end } && end <= d + 5 && end >= d - 150 && end > 0;

    /// <summary>
    /// Beide Spalten neu bestimmen. Eine schon belegte Spalte wird nie geleert und nur durch eine Kennung ersetzt, die mehr Konten
    /// belegen (<see cref="Keep"/>).
    /// </summary>
    internal static (string? Preview, string? Full) Classify(IReadOnlyCollection<Candidate> all, string? preview, string? full)
    {
        // Paar Vorschau/voll: a hat nachweislich nicht die volle Länge oder b ist deutlich länger.
        bool Pair(Candidate a, Candidate b) => !Has(a, Covers) && !IsClip(b) && MuchLonger(b, a);

        var bestFull = Best(all.Where(c => all.Any(o => Pair(o, c))));
        var newFull = Keep(all, full, bestFull);
        var bestPreview = Best(all.Where(c => c.Id != newFull && (IsClip(c) || all.Any(o => Pair(c, o)))));
        var newPreview = Keep(all, preview, bestPreview);

        // Dieselbe Kennung für alle (oft das Einleitungsvideo): volle Länge belegt UND von einem Konto ohne Zugang gemeldet.
        if (newFull is null && newPreview is null
            && Best(all) is { } same && !IsClip(same) && Has(same, AmongPreviews) && (Has(same, Covers) || Has(same, AmongFull)))
            return (same.Id, same.Id);
        return (newPreview, newFull);
    }

    /// <summary>Häufigste Dauer; bei Gleichstand die kürzere (eine erfundene lange Dauer macht aus keiner Vorschau ein volles Video).</summary>
    internal static double? Duration(Candidate? c) => c?.Facts.Where(f => f.Key.StartsWith(DurationPrefix, StringComparison.Ordinal))
        .Select(f => (Sec: double.Parse(f.Key.AsSpan(DurationPrefix.Length), CultureInfo.InvariantCulture), f.Value))
        .OrderByDescending(f => f.Value).ThenBy(f => f.Sec).Select(f => (double?)f.Sec).FirstOrDefault();

    internal static int Count(Candidate? c, string fact) => c is not null && c.Facts.TryGetValue(fact, out var n) ? n : 0;

    private static bool Has(Candidate c, string fact) => c.Facts.ContainsKey(fact);

    private static bool IsClip(Candidate c) => Has(c, Overhang) && (!Has(c, Fits) || Count(c, Overhang) > Count(c, Fits));

    private static bool MuchLonger(Candidate a, Candidate b)
        => Duration(a) is { } x && Duration(b) is { } y && x - y > UserCourseVideoCacheService.PreviewToleranceSec && x >= 1.5 * y;

    /// <summary>Die von den meisten Konten gemeldete Kennung; bei Gleichstand keine (nicht raten).</summary>
    private static Candidate? Best(IEnumerable<Candidate> candidates)
    {
        var top = candidates.OrderByDescending(c => Count(c, Reporters)).Take(2).ToList();
        return top.Count == 0 || (top.Count == 2 && Count(top[0], Reporters) == Count(top[1], Reporters)) ? null : top[0];
    }

    /// <summary>
    /// Belegtes bleibt, bis mindestens ZWEI Konten und mehr als bisher etwas anderes belegen. Nur was allein von Gastprofilen
    /// stammt, weicht schon einem Konto.
    /// </summary>
    private static string? Keep(IReadOnlyCollection<Candidate> all, string? current, Candidate? best)
    {
        if (current is null || best is null || best.Id == current) return current ?? best?.Id;
        var cur = all.FirstOrDefault(c => c.Id == current);
        var (have, want) = (Count(cur, Reporters), Count(best, Reporters));
        var guestsOnly = cur is not null && have == 0 && !Has(cur, Cached);
        return want > have && (want >= 2 || guestsOnly) ? best.Id : current;
    }
}
