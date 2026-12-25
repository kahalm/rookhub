using RookHub.Api.DTOs.Club;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Club;

/// <summary>
/// Drei-Wege-Abgleich beim Ändern einer Einheit: was der Trainer geladen hatte (<see cref="ClubSessionInputDto.Base"/>), was er
/// jetzt schickt und was inzwischen gespeichert ist. Nur seine eigenen Änderungen gelten; hat jemand anders dasselbe anders
/// geändert, ist das ein Widerspruch (<see cref="ThrowIfConflicts"/>) — dann wird nichts gespeichert.
/// Ohne geladenen Stand (Seiten, die ihn noch nicht mitschicken) gilt die Eingabe ganz.
/// </summary>
internal sealed class ClubSessionMerge
{
    private readonly ClubSessionBaseDto? _base;
    private readonly Dictionary<int, Models.ClubAttendanceStatus?> _attendance;
    private readonly List<string> _conflicts = [];
    /// <summary>Mitglieder, deren Anwesenheit beide verschieden geändert haben — der Aufrufer kennt die Namen.</summary>
    public List<int> MemberConflicts { get; } = [];

    public ClubSessionMerge(ClubSessionBaseDto? loaded)
    {
        _base = loaded;
        _attendance = (loaded?.Attendance ?? []).GroupBy(a => a.MemberId).ToDictionary(g => g.Key, g => ClubService.ParseStatus(g.Last().Status));
    }

    public bool Active => _base != null;
    public DateOnly Date(DateOnly mine, DateOnly stored) =>
        Active && DateOnly.TryParseExact(_base!.Date, "yyyy-MM-dd", out var loaded) ? Merge(loaded, mine, stored, "Datum") : mine;
    public string? Topic(string? mine, string? stored, Func<string?, string?> clean) => Active ? Merge(clean(_base!.Topic), mine, stored, "Thema") : mine;
    public string? Notes(string? mine, string? stored, Func<string?, string?> clean) =>
        Active ? Merge(clean(_base!.Notes), mine, stored, "„Was wurde gemacht?“") : mine;

    public Models.ClubAttendanceStatus? Attendance(int memberId, Models.ClubAttendanceStatus? mine, Models.ClubAttendanceStatus? stored)
    {
        if (!Active) return mine;
        var loaded = _attendance.GetValueOrDefault(memberId);
        // Die Liste schickt für jeden ohne Haken „nicht da“. War er beim Laden noch gar nicht erfasst, ist das ihre Vorgabe und
        // keine Aussage dieses Trainers — ein inzwischen gesetzter Eintrag bleibt. Umgekehrt weicht die Vorgabe des anderen dem Haken.
        if (loaded == null && mine == Models.ClubAttendanceStatus.Absent && stored != null) return stored;
        if (loaded == null && mine == Models.ClubAttendanceStatus.Present && stored == Models.ClubAttendanceStatus.Absent) return mine;
        if (Equals(loaded, mine)) return stored;
        if (Equals(stored, loaded) || Equals(stored, mine)) return mine;
        MemberConflicts.Add(memberId);
        return stored;
    }

    /// <param name="names">Namen zu <see cref="MemberConflicts"/>.</param>
    public void ThrowIfConflicts(IEnumerable<string> names)
    {
        var what = _conflicts.Concat(MemberConflicts.Count > 0 ? [$"Anwesenheit von {string.Join(", ", names)}"] : Array.Empty<string>()).ToList();
        if (what.Count > 0)
            throw new ConflictException("Jemand anders hat diese Einheit inzwischen geändert, und zwar an derselben Stelle: "
                + $"{string.Join("; ", what)}. Gespeichert wurde nichts — lade den neuen Stand und trage deine Änderung dort ein.");
    }

    private T Merge<T>(T loaded, T mine, T stored, string what)
    {
        if (Equals(loaded, mine)) return stored;
        if (Equals(stored, loaded) || Equals(stored, mine)) return mine;
        _conflicts.Add(what);
        return stored;
    }
}
