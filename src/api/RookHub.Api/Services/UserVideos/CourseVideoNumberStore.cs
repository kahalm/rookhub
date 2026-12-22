using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;
using static RookHub.Api.Services.UserVideos.CourseVideoNumberRules;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Schreibt die gemeinsame Ablage der Vorschau- und vollen Vimeo-Kennungen (<see cref="CourseVideoNumber"/>, 1.196.0). Bewusst ohne
/// lesende Methode: keine Antwort darf eine volle Kennung eines anderen Kontos enthalten. Eine Störung hier berührt die private
/// Video-Liste nie; geloggt wird nur die Fehlerart, nie eine Kennung.
/// </summary>
public sealed class CourseVideoNumberStore(AppDbContext db, ILogger<CourseVideoNumberStore> logger)
{
    internal const int MaxSlotsPerCourse = 3000;
    internal const int MaxListsPerAccount = 500;
    private const int MaxAttempts = 8;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private enum Origin { Account, Guest, Cache }

    /// <summary>
    /// Meldung eines Kontos (gerade gesendete Kapitel seiner Video-Liste). Je Konto zählt jeder Beleg einmal; Gastprofile liefern
    /// Belege, zählen aber nicht (sie sind beliebig oft anlegbar).
    /// </summary>
    internal Task RecordListAsync(int listId, bool guest, string source, string courseId, List<CourseVideoChapterDto> chapters,
        List<Item> items, CancellationToken ct)
    {
        var seen = chapters.Where(c => c.Seen).Select(c => c.ChapterId!).ToHashSet(StringComparer.Ordinal);
        var current = items.Where(i => i.ChapterId != null && seen.Contains(i.ChapterId)).ToList();
        return RecordAsync(guest ? Origin.Guest : Origin.Account, listId, source, courseId,
            Observe(current, complete: seen.Count == chapters.Count), ct);
    }

    /// <summary>Stand des geteilten Kurs-Caches (ein Abruf eines Kontos, Herkunft unerheblich): liefert Belege, zählt nicht als Konto.</summary>
    internal Task RecordCacheAsync(string courseId, ChessableCourseVideosDto index, CancellationToken ct)
    {
        var items = index.Chapters.Take(UserVideoLimits.MaxListItems).Where(c => c.VimeoId is null || UserVideoUploadService.IsVimeoId(c.VimeoId))
            .Select(c => new Item(UserVideoUploadService.Trim(c.ChapterId, 100), null, c.VimeoId,
                c.DurationSec is > 0 and < 100_000 ? c.DurationSec : null,
                c.Markers.Count > 0 ? c.Markers.Max(m => m.EndSec ?? m.StartSec) : null)).ToList();
        // Kapitel ohne Video sind im Cache nicht von „nicht gelesen“ zu unterscheiden → nie als vollständig werten.
        return RecordAsync(Origin.Cache, null, UserVideoSources.Chessable, courseId, Observe(items, complete: false), ct);
    }

    internal static Item ToItem(CourseVideoItemDto i) => new(i.ChapterId, i.LessonId, i.VimeoId, i.DurationSec,
        i.Markers?.Select(m => m.EndSec ?? m.StartSec).Where(s => s != null).DefaultIfEmpty(null).Max());

    private async Task RecordAsync(Origin origin, int? listId, string source, string courseId, List<Observation> observations, CancellationToken ct)
    {
        if (observations.Count == 0) return;
        try
        {
            for (var attempt = 1; ; attempt++)
            {
                try
                {
                    await ApplyAsync(origin, listId, source, courseId, observations, ct);
                    return;
                }
                catch (DbUpdateException) when (attempt < MaxAttempts)
                {
                    // Gleichzeitige Meldung zum selben Kurs: alles verwerfen und auf dem neuen Stand wiederholen.
                    Detach();
                    await Task.Delay(Random.Shared.Next(5, 40 * attempt), ct);
                }
            }
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("Gemeinsame Kursvideo-Ablage: Meldung nicht übernommen ({Error}).", ex.GetType().Name);
        }
        finally { Detach(); }
    }

    private void Detach()
    {
        foreach (var e in db.ChangeTracker.Entries().Where(e => e.Entity is CourseVideoNumber or UserCourseVideoReport).ToList())
            e.State = EntityState.Detached;
    }

    private async Task ApplyAsync(Origin origin, int? listId, string source, string courseId, List<Observation> observations, CancellationToken ct)
    {
        UserCourseVideoReport? report = null;
        var marks = new Dictionary<string, Dictionary<string, List<string>>>(StringComparer.Ordinal);
        if (origin == Origin.Account)
        {
            report = await db.UserCourseVideoReports.FirstOrDefaultAsync(r => r.UserCourseVideoListId == listId, ct);
            if (report is not null) marks = JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, List<string>>>>(report.MarksJson, Json) ?? marks;
            observations = observations.Where(o => !AllMarked(marks, o)).ToList();
            if (observations.Count == 0) return;   // Regelfall beim erneuten Speichern: nichts Neues
        }

        var rows = (await db.CourseVideoNumbers.Where(n => n.Source == source && n.CourseId == courseId).ToListAsync(ct))
            .ToDictionary(n => (n.ChapterId, n.LessonId));
        var (now, marked) = (DateTime.UtcNow, false);
        foreach (var o in observations)
        {
            if (!rows.TryGetValue((o.ChapterId, o.LessonId), out var row))
            {
                if (rows.Count >= MaxSlotsPerCourse) continue;
                row = new CourseVideoNumber { Source = source, CourseId = courseId, ChapterId = o.ChapterId, LessonId = o.LessonId, CreatedAt = now };
            }
            var candidates = JsonSerializer.Deserialize<List<Candidate>>(row.CandidatesJson, Json) ?? [];
            if (!Add(origin, candidates, o, row, marks, ref marked)) continue;

            (row.PreviewVimeoId, row.FullVimeoId) = Classify(candidates, row.PreviewVimeoId, row.FullVimeoId);
            row.PreviewDurationSec = Duration(candidates.FirstOrDefault(c => c.Id == row.PreviewVimeoId));
            row.FullDurationSec = Duration(candidates.FirstOrDefault(c => c.Id == row.FullVimeoId));
            row.CandidatesJson = JsonSerializer.Serialize(candidates, Json);
            row.UpdatedAt = now;
            row.Version++;
            if (rows.TryAdd((o.ChapterId, o.LessonId), row)) db.CourseVideoNumbers.Add(row);
        }
        if (marked)
        {
            if (report is null) db.UserCourseVideoReports.Add(report = new UserCourseVideoReport { UserCourseVideoListId = listId!.Value });
            report.MarksJson = JsonSerializer.Serialize(marks, Json);
            report.Version++;
        }
        await db.SaveChangesAsync(ct);   // Belege und Merker in EINER Transaktion: kein Konto zählt doppelt
    }

    /// <summary>Belege einer Beobachtung eintragen; falsch = es hat sich nichts geändert.</summary>
    private static bool Add(Origin origin, List<Candidate> candidates, Observation o, CourseVideoNumber row,
        Dictionary<string, Dictionary<string, List<string>>> marks, ref bool marked)
    {
        List<string>? mine = null;
        if (origin == Origin.Account)
        {
            var slot = marks.GetValueOrDefault(SlotKey(o));
            mine = slot?.GetValueOrDefault(o.VimeoId);
            if (mine is null && slot?.Count >= MaxNumbersPerAccount) return false;
        }

        var candidate = candidates.FirstOrDefault(c => c.Id == o.VimeoId);
        if (candidate is null)
        {
            if (candidates.Count >= MaxCandidates)
            {
                // Platz schaffen nur auf Kosten reiner Gast-Meldungen, nie für eine solche und nie aus einer belegten Spalte.
                var spare = origin == Origin.Guest ? null : candidates.FirstOrDefault(c => Count(c, Reporters) == 0
                    && !c.Facts.ContainsKey(Cached) && c.Id != row.PreviewVimeoId && c.Id != row.FullVimeoId);
                if (spare is null) return false;
                candidates.Remove(spare);
            }
            candidates.Add(candidate = new Candidate { Id = o.VimeoId });
        }

        if (origin == Origin.Account && mine is null)
        {
            if (!marks.TryGetValue(SlotKey(o), out var slot)) marks[SlotKey(o)] = slot = new(StringComparer.Ordinal);
            slot[o.VimeoId] = mine = [];
        }
        var changed = false;
        foreach (var fact in o.Facts.Prepend(Reporters).Concat(origin == Origin.Cache ? [Cached] : Array.Empty<string>()))
        {
            var isDuration = fact.StartsWith(DurationPrefix, StringComparison.Ordinal);
            var present = candidate.Facts.TryGetValue(fact, out var count);
            var roomLeft = present || !isDuration || candidate.Facts.Keys.Count(IsDuration) < MaxDurations;
            if (mine is not null && !mine.Contains(fact))
            {
                // Je Konto zählt nur die erste Dauer einer Kennung, weitere sind bloß „gesehen“.
                var counts = !isDuration || !mine.Any(IsDuration);
                mine.Add(fact);
                marked = changed = true;
                if (roomLeft) candidate.Facts[fact] = count + (counts ? 1 : 0);
            }
            else if (!present && roomLeft)
            {
                candidate.Facts[fact] = 0;
                changed = true;
            }
        }
        return changed;

        static bool IsDuration(string f) => f.StartsWith(DurationPrefix, StringComparison.Ordinal);
    }

    private static bool AllMarked(Dictionary<string, Dictionary<string, List<string>>> marks, Observation o)
        => marks.TryGetValue(SlotKey(o), out var slot) && slot.TryGetValue(o.VimeoId, out var mine) && o.Facts.All(mine.Contains);

    /// <summary>Eindeutig auch bei Sonderzeichen in den Kennungen: Länge des Kapitels voran.</summary>
    private static string SlotKey(Observation o) => $"{o.ChapterId.Length}:{o.ChapterId}{o.LessonId}";
}
