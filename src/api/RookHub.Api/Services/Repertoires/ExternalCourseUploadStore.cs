using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Teil-Uploads von <c>POST /api/extension/course-import</c> (1.177.0, RepCheck ≥ 1.84.0): ein großer Kurs kommt in mehreren
/// Anfragen (<c>uploadId</c>, <c>part</c>, <c>parts</c>, Text in <c>pgnPart</c>), weil eine einzige Anfrage über 12 MB an der
/// Rumpf-Schranke scheiterte (413, gemeldet 19.12.2026: chessiverse-Kurs eines Nutzers, die Erweiterung zeigte nur „invalid json")
/// und ein langsamer Upload nach 30 s abriss (Firefox legt den Hintergrund der Erweiterung nach 30 s Leerlauf schlafen — nginx
/// schrieb 400 ohne Upstream). Die Teile liegen bis zum letzten nur im Speicher (eine API-Instanz, kein Schema): fehlt nach
/// <see cref="Lifetime"/> noch ein Teil, verfällt der Upload. Gleiche Teilnummer erneut = überschreibt (Wiederholung nach
/// Netzfehler), Reihenfolge egal; der vollständige Text = die Teile in Nummernfolge aneinandergehängt. Das Ergebnis eines
/// abgeschlossenen Uploads bleibt kurz gemerkt, damit ein wiederholter letzter Teil dieselbe Antwort bekommt statt neu
/// anzufangen.
/// <para>Schranken (DoS): je Upload höchstens <see cref="MaxParts"/> Teile und <see cref="MaxTotalChars"/> Zeichen, je Konto
/// <see cref="MaxOpenPerUser"/> offene Uploads, alle zusammen <see cref="MaxBufferedChars"/> Zeichen.</para>
/// </summary>
public sealed class ExternalCourseUploadStore
{
    public const int MaxParts = 64;
    /// <summary>Größter zusammengesetzter Kurs (Zeichen) — zugleich die Schranke des Imports (<see cref="ExternalCourseImportService.MaxCourseChars"/>).</summary>
    public const int MaxTotalChars = ExternalCourseImportService.MaxCourseChars;
    public const int MaxOpenPerUser = 3;
    public const long MaxBufferedChars = 160L * 1024 * 1024;
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);
    public static readonly TimeSpan ResultLifetime = TimeSpan.FromMinutes(10);

    private sealed class Upload
    {
        public required string[] Parts;
        public long Chars;
        public DateTime Touched;
        public bool Completing;
        /// <summary>Ein Import scheiterte an der Technik; die Teile warten auf einen neuen Anlauf.</summary>
        public bool Failed;
        /// <summary>Ergebnis des laufenden Imports für wiederholte Teile.</summary>
        public TaskCompletionSource<ExternalCourseImportResultDto> Outcome = NewOutcome();

        public static TaskCompletionSource<ExternalCourseImportResultDto> NewOutcome() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    private sealed record Done(ExternalCourseImportResultDto Result, DateTime At);

    private readonly object _lock = new();
    private readonly Dictionary<string, Upload> _open = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Done> _done = new(StringComparer.Ordinal);
    private long _buffered;
    private readonly Func<DateTime> _now;

    public ExternalCourseUploadStore() : this(() => DateTime.UtcNow) { }
    internal ExternalCourseUploadStore(Func<DateTime> now) => _now = now;

    private static string Key(int userId, string source, string courseId, string uploadId) => $"{userId}|{source}|{courseId}|{uploadId}";

    /// <summary>Ergebnis eines Teils: entweder noch offen (<see cref="Received"/> von <see cref="Parts"/>) oder vollständig
    /// (<see cref="Pgn"/> gesetzt — der Aufrufer importiert und meldet mit <see cref="Complete"/>, <see cref="Abort"/> oder <see cref="Release"/>),
    /// oder schon erledigt (<see cref="Finished"/>), oder der Import läuft gerade (<see cref="Running"/> — sein Ergebnis).</summary>
    public sealed record AddResult(int Received, int Parts, string? Pgn, ExternalCourseImportResultDto? Finished,
        Task<ExternalCourseImportResultDto>? Running = null);

    public AddResult Add(int userId, string source, string courseId, string uploadId, int part, int parts, string text)
    {
        if (parts < 2 || parts > MaxParts)
            throw new DomainValidationException($"parts must be between 2 and {MaxParts}.");
        if (part < 0 || part >= parts)
            throw new DomainValidationException("part out of range.");
        var key = Key(userId, source, courseId, uploadId);
        lock (_lock)
        {
            Sweep();
            if (_done.TryGetValue(key, out var done))
                return new AddResult(parts, parts, null, done.Result);
            if (!_open.TryGetValue(key, out var up))
            {
                var prefix = $"{userId}|";
                var mine = _open.Where(o => o.Key.StartsWith(prefix, StringComparison.Ordinal)).ToList();
                // Ein gescheiterter Upload hält keinen Platz frei.
                if (mine.Count >= MaxOpenPerUser && mine.FirstOrDefault(o => o.Value.Failed) is { Value: not null } stale)
                {
                    Drop(stale.Key, stale.Value);
                    mine.Remove(stale);
                }
                if (mine.Count >= MaxOpenPerUser)
                    throw new DomainValidationException("Too many unfinished course uploads — wait a moment and try again.")
                        { Code = ApiErrorCodes.CourseUploadBusy };
                up = new Upload { Parts = new string[parts] };
                _open[key] = up;
            }
            if (up.Parts.Length != parts)
                throw new DomainValidationException("parts differs from the first part of this upload.");
            if (up.Completing)
                return new AddResult(parts, parts, null, null, up.Outcome.Task);
            var old = up.Parts[part]?.Length ?? 0;
            var delta = (long)text.Length - old;
            if (up.Chars + delta > MaxTotalChars)
            {
                Drop(key, up);
                throw new DomainValidationException($"The course exceeds the maximum of {MaxTotalChars / 1024 / 1024} MB.")
                    { Code = ApiErrorCodes.CourseTooLarge };
            }
            if (_buffered + delta > MaxBufferedChars)
                throw new DomainValidationException("The server is busy with other course uploads — try again in a few minutes.")
                    { Code = ApiErrorCodes.CourseUploadBusy };
            up.Parts[part] = text;
            up.Chars += delta;
            _buffered += delta;
            up.Touched = _now();
            var received = up.Parts.Count(p => p is not null);
            if (received < parts) return new AddResult(received, parts, null, null);
            up.Completing = true;
            up.Failed = false;
            return new AddResult(parts, parts, string.Concat(up.Parts), null);
        }
    }

    /// <summary>Import gelungen: Teile freigeben, Ergebnis für Wiederholungen merken.</summary>
    public void Complete(int userId, string source, string courseId, string uploadId, ExternalCourseImportResultDto result)
    {
        var key = Key(userId, source, courseId, uploadId);
        lock (_lock)
        {
            if (_open.TryGetValue(key, out var up))
            {
                Drop(key, up);
                up.Outcome.TrySetResult(result);
            }
            _done[key] = new Done(result, _now());
        }
    }

    /// <summary>Der Kurs selbst ist unbrauchbar: Upload verwerfen (der nächste Versuch fängt mit neuer uploadId an).</summary>
    public void Abort(int userId, string source, string courseId, string uploadId, Exception error)
    {
        var key = Key(userId, source, courseId, uploadId);
        lock (_lock)
        {
            if (!_open.TryGetValue(key, out var up)) return;
            Drop(key, up);
            Fail(up.Outcome, error);
        }
    }

    /// <summary>Der Import scheiterte an der Technik: die Teile bleiben, ein wiederholter Teil startet ihn neu.</summary>
    public void Release(int userId, string source, string courseId, string uploadId, Exception error)
    {
        var key = Key(userId, source, courseId, uploadId);
        lock (_lock)
        {
            if (!_open.TryGetValue(key, out var up)) return;
            var outcome = up.Outcome;
            up.Outcome = Upload.NewOutcome();
            up.Completing = false;
            up.Failed = true;
            up.Touched = _now();
            Fail(outcome, error);
        }
    }

    private static void Fail(TaskCompletionSource<ExternalCourseImportResultDto> outcome, Exception error)
    {
        outcome.TrySetException(error);
        _ = outcome.Task.Exception;   // gelesen: ohne Wartende ist es kein unbeobachteter Fehler
    }

    internal long BufferedChars { get { lock (_lock) return _buffered; } }
    internal int OpenUploads { get { lock (_lock) return _open.Count; } }

    private void Drop(string key, Upload up)
    {
        _open.Remove(key);
        _buffered -= up.Chars;
    }

    private void Sweep()
    {
        var now = _now();
        foreach (var (k, up) in _open.Where(e => !e.Value.Completing && now - e.Value.Touched > Lifetime).ToList())
            Drop(k, up);
        foreach (var k in _done.Where(e => now - e.Value.At > ResultLifetime).Select(e => e.Key).ToList())
            _done.Remove(k);
    }
}
