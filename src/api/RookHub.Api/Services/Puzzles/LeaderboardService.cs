using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Puzzles;

namespace RookHub.Api.Services.Puzzles;

/// <summary>
/// Berechnet die Bestenlisten für vier Kategorien — einzigartige Standard-Puzzles
/// (inkl. gelöster Wochenpost-Puzzles und Woodpecker-Aufgaben), abgeschlossene Endlos-Läufe, gelöste Kurs-Linien
/// und einzigartige Tagespuzzles — je Periode
/// (weekly/monthly/alltime, UTC-Grenzen). Nur eingeloggte Nutzer; anonyme
/// Versuche (UserId == null) zählen nicht, weil sie keine Identität für die Liste haben — ebenso Gastprofile
/// (<see cref="AppUser.IsGuest"/>), die nur eine technische Kennung tragen und sich nie anmelden.
/// </summary>
public class LeaderboardService
{
    private readonly AppDbContext _db;
    public LeaderboardService(AppDbContext db) => _db = db;

    public static readonly string[] Periods = { "weekly", "monthly", "alltime" };

    /// <summary>Untere (inklusive) UTC-Zeitgrenze der Periode; alltime = MinValue (keine Grenze).
    /// „weekly"/„monthly" sind ROLLIERENDE Fenster: die letzten 7 bzw. 31 Tage (taggenau, inkl. heute),
    /// NICHT Kalenderwoche/-monat.</summary>
    public static DateTime WindowStart(string period, DateTime nowUtc)
    {
        var today = nowUtc.Date;   // 00:00 UTC heute
        return period switch
        {
            // Letzte 7 Tage (heute + 6 vorherige).
            "weekly" => today.AddDays(-6),
            // Letzte 31 Tage (heute + 30 vorherige).
            "monthly" => today.AddDays(-30),
            _ => DateTime.MinValue,   // alltime
        };
    }

    public async Task<LeaderboardsDto> GetAsync(string period, int viewerId, int top = 5, int around = 2)
    {
        if (!Periods.Contains(period)) period = "alltime";
        var from = WindowStart(period, DateTime.UtcNow);

        // #puzzles: einzigartige gelöste Standard-Puzzles je Nutzer. Die Zählung läuft SERVER-SEITIG
        // als GROUP BY über eine DISTINCT-Subquery (SELECT UserId, COUNT(*) FROM (SELECT DISTINCT
        // UserId, PuzzleId …) GROUP BY UserId) — EF Core 9/Pomelo-übersetzbar, ohne COUNT(DISTINCT).
        // Vorher wurde JEDES distinct (UserId, PuzzleId)-Paar der gesamten (alltime = ganzen) Historie
        // in den Speicher gezogen, nur um daraus je Nutzer einen Zähler zu bilden.
        var puzzlePerUser = (await _db.PuzzleAttempts
            .Where(a => a.UserId != null && a.Solved && a.AttemptedAt >= from)
            .Select(a => new { UserId = a.UserId!.Value, a.PuzzleId })
            .Distinct()
            .GroupBy(x => x.UserId)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync())
            .ToDictionary(x => x.UserId, x => x.Count);

        // Wochenpost-Puzzles fließen in den allgemeinen Puzzle-Pool ein. WeeklyPostAttempt ist
        // idempotent je (WeeklyPostId, UserId, PuzzleIndex) → eine gelöste Zeile = ein einzigartig
        // gelöstes Wochenpost-Puzzle. Keine Überschneidung mit den Standard-Puzzles (andere Tabelle/
        // Identität), daher einfach je Nutzer auf die Standard-Zählung addieren.
        var weeklyPerUser = (await _db.WeeklyPostAttempts
            .Where(a => a.Solved && a.AttemptedAt >= from)
            .GroupBy(a => a.UserId)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync())
            .ToDictionary(x => x.UserId, x => x.Count);
        foreach (var kv in weeklyPerUser)
            puzzlePerUser[kv.Key] = puzzlePerUser.GetValueOrDefault(kv.Key) + kv.Value;

        // Woodpecker-Aufgaben zählen ebenfalls als Puzzle, je Nutzer und Zeitraum aber nur EINMAL — egal in wie
        // vielen Zyklen, Trainings oder Recaps (Nutzerwunsch 2026-12-08). Union = DISTINCT über beide Quellen. Was im
        // selben Zeitraum schon als Kurs-Linie zählt (auch aus dem Kurs übernommene Versuche), zählt hier nicht noch einmal.
        var woodpeckerPerUser = await _db.WoodpeckerAttempts
            .Where(a => a.Solved && a.AttemptedAt >= from)
            .Join(_db.WoodpeckerPlans, a => a.PlanId, p => p.Id, (a, p) => new { p.UserId, a.BookPuzzleId })
            .Union(_db.WoodpeckerRecapAttempts
                .Where(a => a.Solved && a.AttemptedAt >= from)
                .Join(_db.WoodpeckerRecaps, a => a.RecapId, r => r.Id, (a, r) => new { r.PlanId, a.BookPuzzleId })
                .Join(_db.WoodpeckerPlans, x => x.PlanId, p => p.Id, (x, p) => new { p.UserId, x.BookPuzzleId }))
            .Where(x => !_db.CourseAttempts.Any(c => c.UserId == x.UserId && c.BookPuzzleId == x.BookPuzzleId
                                                  && c.Solved && c.AttemptedAt >= from))
            .GroupBy(x => x.UserId)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync();
        foreach (var w in woodpeckerPerUser)
            puzzlePerUser[w.UserId] = puzzlePerUser.GetValueOrDefault(w.UserId) + w.Count;

        // #endlessruns: abgeschlossene Endlos-Läufe je Nutzer (jede Session = ein Lauf).
        var endlessPerUser = (await _db.EndlessSessions
            .Where(s => s.UserId != null && s.CreatedAt >= from)
            .GroupBy(s => s.UserId!.Value)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync())
            .ToDictionary(x => x.UserId, x => x.Count);

        // #lines from books: gelöste Kurs-Linien je Nutzer — Quelle sind die APPEND-ONLY
        // `CourseAttempts`, DISTINCT über (UserId, BookPuzzleId) für die einzigartige Zählung.
        //
        // Vorher zählte diese Kategorie `CoursePuzzleResults`. Die sind zwar idempotent, werden aber
        // bei jedem Kurs-Reset, Kapitel-Reset und beim Löschen von Linien/Büchern PHYSISCH entfernt:
        // wer montags 40 Linien löste und mittwochs den Kurs zurücksetzte, stand in der
        // Wochen-Bestenliste wieder bei 0, obwohl die 40 Lösungen dieser Woche stattgefunden haben.
        // Die anderen drei Kategorien hängen ohnehin an append-only Tabellen — nur hier war die
        // Quelle veränderlich.
        var linesPerUser = (await _db.CourseAttempts
            .Where(a => a.Solved && a.AttemptedAt >= from)
            .Select(a => new { a.UserId, a.BookPuzzleId })
            .Distinct()
            .GroupBy(x => x.UserId)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync())
            .ToDictionary(x => x.UserId, x => x.Count);

        // #daily puzzles: einzigartige gelöste Tagespuzzles je Nutzer. Gewertet wird NUR ein am
        // UTC-TAG der Daily-Zuordnung gelöster Versuch — vorher zählte JEDER gelöste Versuch an
        // einem Puzzle, das irgendwann Daily war (z. B. Buch-Browsing über den Zufallsmodus),
        // als „Tagespuzzle gelöst", sodass Buch-Löser echte Daily-Löser überholten.
        // BEWUSST zweistufig mit In-Memory-Abgleich (Reviews 2026-06-30 + 2026-08-07 haben die
        // Stelle beide angeklopft): SQL filtert auf Versuche AN Daily-Puzzles (IN-Liste, klein),
        // nur der Datums-Paar-Abgleich (Versuchstag == Daily-Tag) läuft im Speicher. Ihn in SQL zu
        // drücken hieße DateOnly-gegen-DateTime-Joins bzw. COUNT(DISTINCT)-Konstrukte — genau die
        // Sorte Ausdruck, die der MySQL-Provider gern NICHT übersetzt und die die InMemory-Tests
        // nicht abfangen würden. Wächst mit #Dailies × Löser (heute ~2k Zeilen); Revisit-Marke
        // liegt bei ~100× Nutzerwachstum (siehe docs/todo-archiv.md).
        var dailies = await _db.DailyPuzzles
            .Select(d => new { d.Date, d.BookPuzzleId })
            .ToListAsync();
        var dailyIds = dailies.Select(d => d.BookPuzzleId).Distinct().ToList();
        var dailyAttempts = await _db.BookPuzzleAttempts
            .Where(a => a.UserId != null && a.Solved && a.AttemptedAt >= from && dailyIds.Contains(a.BookPuzzleId))
            .Select(a => new { UserId = a.UserId!.Value, a.BookPuzzleId, a.AttemptedAt })
            .ToListAsync();
        var datesByPuzzle = dailies.GroupBy(d => d.BookPuzzleId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Date).ToHashSet());
        var dailyPerUser = dailyAttempts
            .Where(a => datesByPuzzle.TryGetValue(a.BookPuzzleId, out var dates)
                     && dates.Contains(DateOnly.FromDateTime(a.AttemptedAt)))
            .Select(a => new { a.UserId, Date = DateOnly.FromDateTime(a.AttemptedAt) })
            .Distinct()
            .GroupBy(x => x.UserId)
            .ToDictionary(g => g.Key, g => g.Count());

        // Identitäten (Name + Discord) für alle vorkommenden Nutzer einmal auflösen.
        var allIds = puzzlePerUser.Keys
            .Concat(endlessPerUser.Keys)
            .Concat(linesPerUser.Keys)
            .Concat(dailyPerUser.Keys)
            .Distinct()
            .ToList();

        // Gastprofile (RepCheck ohne Konto) VOR dem Ranking heraus, damit die Ränge lückenlos bleiben.
        var guestIds = await _db.AppUsers.Where(u => u.IsGuest && allIds.Contains(u.Id)).Select(u => u.Id).ToListAsync();
        foreach (var id in guestIds)
        {
            puzzlePerUser.Remove(id);
            endlessPerUser.Remove(id);
            linesPerUser.Remove(id);
            dailyPerUser.Remove(id);
        }

        var (names, profiles) = await ResolveUsersAsync(allIds);

        return new LeaderboardsDto
        {
            Period = period,
            Puzzles = BuildEntries(puzzlePerUser, names, profiles, viewerId, top, around),
            EndlessRuns = BuildEntries(endlessPerUser, names, profiles, viewerId, top, around),
            CourseLines = BuildEntries(linesPerUser, names, profiles, viewerId, top, around),
            DailyPuzzles = BuildEntries(dailyPerUser, names, profiles, viewerId, top, around),
        };
    }

    /// <summary>Baut die Kategorie als Top-<paramref name="top"/> PLUS dem Fenster ±<paramref name="around"/>
    /// um den Eintrag des Viewers. Jeder Eintrag trägt seinen ECHTEN Rang (1-basiert über die ganze
    /// Kategorie); die zurückgegebene Liste ist nach Rang sortiert und kann eine Lücke zwischen Top-Block
    /// und Viewer-Fenster haben. Steht der Viewer in den Top, gibt es einfach keine Lücke.</summary>
    private static List<LeaderboardEntryDto> BuildEntries(
        Dictionary<int, int> perUser,
        Dictionary<int, string> names,
        Dictionary<int, UserProfile> profiles,
        int viewerId,
        int top,
        int around)
    {
        // Vollständige, gerankte Reihenfolge (Count desc, dann Name) — Rang = Position+1.
        var ranked = perUser
            .Select(kv =>
            {
                profiles.TryGetValue(kv.Key, out var prof);
                names.TryGetValue(kv.Key, out var uname);
                return new LeaderboardEntryDto
                {
                    Name = prof?.DisplayName ?? uname ?? $"#{kv.Key}",
                    Count = kv.Value,
                    IsMe = kv.Key == viewerId,
                };
            })
            .OrderByDescending(e => e.Count)
            .ThenBy(e => e.Name)
            .ToList();
        for (var i = 0; i < ranked.Count; i++) ranked[i].Rank = i + 1;

        // Top-N immer; zusätzlich das ±-Fenster um den eigenen Platz (falls der Viewer gelistet ist).
        var meIdx = ranked.FindIndex(e => e.IsMe);
        return ranked
            .Where((e, i) => i < top || (meIdx >= 0 && Math.Abs(i - meIdx) <= around))
            .ToList(); // bereits nach Rang sortiert
    }

    private async Task<(Dictionary<int, string> names, Dictionary<int, UserProfile> profiles)> ResolveUsersAsync(List<int> userIds)
    {
        if (userIds.Count == 0)
            return (new Dictionary<int, string>(), new Dictionary<int, UserProfile>());
        var names = await _db.AppUsers.Where(u => userIds.Contains(u.Id))
            .Select(u => new { u.Id, u.Username })
            .ToDictionaryAsync(u => u.Id, u => u.Username);
        var profiles = await _db.UserProfiles.Where(p => userIds.Contains(p.UserId))
            .ToDictionaryAsync(p => p.UserId);
        return (names, profiles);
    }
}
