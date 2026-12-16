using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>Ein Kalenderjahr in der Zeitzone des Nutzers. Alle Zeitstempel der Datenbank sind UTC; welcher Tag, welcher Monat
/// und welche Stunde es war, entscheidet die Ortszeit.</summary>
internal sealed class YearReviewPeriod
{
    public int Year { get; }
    public TimeZoneInfo Zone { get; }
    public DateOnly Today { get; }
    public DateOnly FirstDay => new(Year, 1, 1);
    public DateOnly LastDay => new(Year, 12, 31);
    public bool Running => Today <= LastDay;
    public DateOnly Through => Running ? Today : LastDay;

    public YearReviewPeriod(int year, string? timeZone, DateTime nowUtc)
    {
        Year = year;
        Zone = ZoneOf(timeZone);
        Today = DateOnly.FromDateTime(Local(nowUtc));
    }

    /// <summary>Unbekannt oder leer → Europe/Vienna (Heimat der Seite), nie UTC.</summary>
    public static TimeZoneInfo ZoneOf(string? id) =>
        EngineScheduleRules.ResolveZone(id) ?? TimeZoneInfo.FindSystemTimeZoneById(QuietHours.DefaultTimeZone);

    public DateTime Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Zone);

    /// <summary>Untergrenze für Abfragen: ein Tag Vorlauf, weil der 1. Jänner östlich von Greenwich noch am 31.12. UTC beginnt.
    /// Gefiltert wird danach genau nach Ortszeit.</summary>
    public DateTime LoadFromUtc => DateTime.SpecifyKind(new DateTime(Year, 1, 1).AddDays(-1), DateTimeKind.Utc);
    /// <summary>Obergrenze für Abfragen (ausschließlich), mit einem Tag Nachlauf.</summary>
    public DateTime LoadToUtc => DateTime.SpecifyKind(new DateTime(Year + 1, 1, 1).AddDays(1), DateTimeKind.Utc);

    public bool Contains(DateOnly day) => day.Year == Year;
}
