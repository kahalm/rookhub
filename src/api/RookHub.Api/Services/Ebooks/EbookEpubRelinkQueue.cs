using RookHub.Api.DTOs.Ebooks;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Arbeitsliste der EPUB-Nachverknüpfung (1.073.0, <see cref="EbookEpubRelinker"/>), im Prozess (Singleton). Zwei Quellen:
/// <list type="bullet">
/// <item>der Admin-Lauf (<c>POST /api/admin/ebooks/relink-epub</c>): ein Buch oder alle betroffenen, wahlweise trocken; höchstens
/// EIN Lauf zugleich, Stand und Ergebnis je Buch über <see cref="Snapshot"/>;</item>
/// <item>automatisch: der Bibliotheks-Import hängt einem schon erkannten Buch ein EPUB an (<see cref="EnqueueAuto"/>) — immer echt.</item>
/// </list>
/// Abgearbeitet wird ein Buch je Takt vom <see cref="EbookEpubRelinkWorker"/> (große EPUBs blockieren so weder die API noch
/// laufen sie in einen Anfrage-Timeout). Geht beim Neustart verloren — der Admin-Lauf „alle“ findet liegengebliebene Bücher wieder.
/// </summary>
public class EbookEpubRelinkQueue
{
    private readonly object _gate = new();
    private readonly Queue<int> _auto = new();
    private readonly HashSet<int> _autoSet = new();
    private Job? _job;

    private sealed class Job
    {
        public Guid Id { get; } = Guid.NewGuid();
        public bool DryRun { get; init; }
        public int? EbookId { get; init; }
        public DateTime StartedAt { get; } = DateTime.UtcNow;
        public DateTime? FinishedAt { get; set; }
        public bool Cancelled { get; set; }
        public int Total { get; init; }
        public Queue<int> Remaining { get; init; } = new();
        public List<EbookEpubRelinkBookDto> Books { get; } = new();
        public bool Running => FinishedAt == null;
    }

    /// <summary>Einen Admin-Lauf beginnen; <c>null</c>, wenn noch einer läuft.</summary>
    public EbookEpubRelinkJobDto? TryStart(IReadOnlyList<int> ebookIds, bool dryRun, int? singleId)
    {
        lock (_gate)
        {
            if (_job is { Running: true }) return null;
            _job = new Job { DryRun = dryRun, EbookId = singleId, Total = ebookIds.Count, Remaining = new Queue<int>(ebookIds) };
            if (ebookIds.Count == 0) _job.FinishedAt = DateTime.UtcNow;
            return SnapshotLocked();
        }
    }

    /// <summary>Laufenden Admin-Lauf anhalten (das gerade bearbeitete Buch wird noch fertig). <c>false</c>, wenn keiner läuft.</summary>
    public bool Cancel()
    {
        lock (_gate)
        {
            if (_job is not { Running: true }) return false;
            _job.Remaining.Clear();
            _job.Cancelled = true;
            _job.FinishedAt = DateTime.UtcNow;
            return true;
        }
    }

    /// <summary>Buch nach dem Anhängen eines EPUB automatisch (echt) verknüpfen; doppelt eingereiht zählt einmal.</summary>
    public void EnqueueAuto(IEnumerable<int> ebookIds)
    {
        lock (_gate)
            foreach (var id in ebookIds)
                if (_autoSet.Add(id)) _auto.Enqueue(id);
    }

    public int AutoPending { get { lock (_gate) return _auto.Count; } }

    /// <summary>Nächstes Buch: erst die automatischen (wenige, frisch eingelesen), dann der Admin-Lauf.
    /// <paramref name="jobId"/> ist <c>null</c> bei automatischen.</summary>
    public bool TryTake(out int ebookId, out bool dryRun, out Guid? jobId)
    {
        lock (_gate)
        {
            if (_auto.Count > 0)
            {
                ebookId = _auto.Dequeue();
                _autoSet.Remove(ebookId);
                (dryRun, jobId) = (false, null);
                return true;
            }
            if (_job is { Running: true } j && j.Remaining.Count > 0)
            {
                ebookId = j.Remaining.Dequeue();
                (dryRun, jobId) = (j.DryRun, j.Id);
                return true;
            }
            (ebookId, dryRun, jobId) = (0, false, null);
            return false;
        }
    }

    /// <summary>Ergebnis eines Buchs aus dem Admin-Lauf <paramref name="jobId"/> eintragen (ein abgebrochener/ersetzter Lauf nimmt nichts mehr an).</summary>
    public void Report(Guid jobId, EbookEpubRelinkBookDto result)
    {
        lock (_gate)
        {
            if (_job == null || _job.Id != jobId) return;
            _job.Books.Add(result);
            if (_job.Running && _job.Remaining.Count == 0) _job.FinishedAt = DateTime.UtcNow;
        }
    }

    public EbookEpubRelinkJobDto Snapshot()
    {
        lock (_gate) return SnapshotLocked();
    }

    private EbookEpubRelinkJobDto SnapshotLocked()
    {
        var j = _job;
        if (j == null) return new EbookEpubRelinkJobDto { Exists = false };
        return new EbookEpubRelinkJobDto
        {
            Exists = true, JobId = j.Id, DryRun = j.DryRun, EbookId = j.EbookId, Running = j.Running, Cancelled = j.Cancelled,
            StartedAt = j.StartedAt, FinishedAt = j.FinishedAt, Total = j.Total, Done = j.Books.Count,
            Diagrams = j.Books.Sum(b => b.Diagrams), LinkedBefore = j.Books.Sum(b => b.LinkedBefore),
            LinkedAfter = j.Books.Sum(b => b.LinkedAfter), Unmatched = j.Books.Sum(b => b.Unmatched),
            Books = j.Books.ToList(),
        };
    }
}
