using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Kontolöschung in fremden Analyseräumen (<c>docs/api/analyseraeume.md</c>, „Kontolöschung“): Kommentare behalten ihren Text und
/// verlieren Name und Kontonummer, „zuletzt gezogen von“ geht mit. Ablauf:
/// <list type="number">
/// <item><see cref="HoldAsync"/> — vor der Transaktion: die Schleusen aller Räume belegen, in denen das Konto vorkommt. Eine
/// Raum-Operation liest den ganzen Raum, ändert ihn und schreibt ihn zurück; ohne die Schleuse brächte eine gleichzeitige den
/// Namen wieder hinein.</item>
/// <item><see cref="ClearNamesAsync"/> — in der Transaktion der Kontolöschung.</item>
/// <item><see cref="FinishAsync"/> — nach dem Commit: der Speicher der offenen Räume (<see cref="AnalysisRoomHub.Forget"/>), eigene
/// Räume schließen, Schleusen frei; danach ein zweiter Durchgang für Räume, die inzwischen dazugekommen sind.</item>
/// </list>
/// </summary>
public sealed class AnalysisRoomErasure : IDisposable
{
    private readonly AnalysisRoomHub _hub;
    private readonly SortedDictionary<string, (AnalysisRoomHub.Handle Handle, IDisposable Gate)> _held = new(StringComparer.Ordinal);
    private readonly Dictionary<int, string> _names = [];
    /// <summary>Was in der Datenbank geändert wurde, je Konto und Raum (für den Speicher des Raums).</summary>
    private readonly Dictionary<(int UserId, string Token), Traces> _changed = [];

    /// <summary>Namen und Teilnehmer-Kennungen, unter denen ein Konto in einem Raum geschrieben hat.</summary>
    internal sealed record Traces(HashSet<string> Names, HashSet<string> Pids);

    private AnalysisRoomErasure(AnalysisRoomHub hub) => _hub = hub;

    /// <summary>Räume dieser Konten anhalten (immer in derselben Reihenfolge, damit zwei Löschungen nicht aufeinander warten).</summary>
    public static async Task<AnalysisRoomErasure> HoldAsync(AppDbContext db, AnalysisRoomHub hub, IReadOnlyCollection<int> userIds)
    {
        var rooms = new AnalysisRoomErasure(hub);
        try
        {
            var tokens = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var user in await db.AppUsers.AsNoTracking().Where(u => userIds.Contains(u.Id)).Select(u => new { u.Id, u.Username }).ToListAsync())
            {
                rooms._names[user.Id] = user.Username;
                tokens.UnionWith(await TokensAsync(db, user.Id, user.Username));
                tokens.UnionWith(hub.RoomsOf(user.Id));
            }
            // Eigene Räume gehen ganz; nur die offenen müssen ihre Ströme beenden.
            tokens.UnionWith((await db.AnalysisRooms.Where(r => r.OwnerUserId != null && userIds.Contains(r.OwnerUserId.Value))
                .Select(r => r.Token).ToListAsync()).Where(t => hub.Find(t) is not null));
            foreach (var token in tokens)
            {
                var handle = hub.Acquire(token);
                try { rooms._held[token] = (handle, await handle.LockAsync(default)); }
                catch { handle.Dispose(); throw; }
            }
            return rooms;
        }
        catch
        {
            rooms.Dispose();
            throw;
        }
    }

    /// <summary>Fremde Räume, in deren gespeichertem Stand das Konto steht: seine Nummer an einem Kommentar oder sein Name beim
    /// letzten Zug.</summary>
    private static IQueryable<AnalysisRoom> Rooms(AppDbContext db, int userId, string username)
    {
        var uid = $"\"uid\":{userId},";   // so schreibt RoomNotes die Kontonummer; ein Kommentartext trägt die Zeichen nur maskiert
        var name = AnalysisRoomService.CleanName(username);
        return db.AnalysisRooms.AsNoTracking()
            .Where(r => (r.OwnerUserId == null || r.OwnerUserId != userId)
                && ((r.NotesJson != null && r.NotesJson.Contains(uid)) || (name != null && r.LastMoveBy == name)));
    }

    private static Task<List<string>> TokensAsync(AppDbContext db, int userId, string username) =>
        Rooms(db, userId, username).Select(r => r.Token).ToListAsync();

    /// <summary>Name und Kontonummer aus den angehaltenen Räumen entfernen (Schritt der Kontolöschung, in deren Transaktion; ein
    /// wiederholter Versuch beginnt von vorn).</summary>
    internal async Task ClearNamesAsync(AppDbContext db, int userId, string username)
    {
        foreach (var token in (await TokensAsync(db, userId, username)).Where(_held.ContainsKey))
            if (await ClearRoomAsync(db, token, userId, username) is { } traces) _changed[(userId, token)] = traces;
    }

    /// <summary>Einen Raum bereinigen (unter seiner Schleuse) und gleich schreiben; <c>null</c> = nichts zu tun.</summary>
    private static async Task<Traces?> ClearRoomAsync(AppDbContext db, string token, int userId, string username)
    {
        var relational = db.Database.IsRelational();
        var rows = relational ? db.AnalysisRooms.AsNoTracking() : db.AnalysisRooms;
        var row = await rows.FirstOrDefaultAsync(r => r.Token == token);
        if (row is null) return null;
        var notes = RoomNotes.Parse(row.NotesJson);
        var (traces, lastMoveBy, changed) = Clear(notes, row.LastMoveBy, userId, username);
        if (!changed) return null;
        var notesJson = row.NotesJson is null ? null : notes.Serialize();
        var size = AnalysisRoomLimits.SizeOf(row.TreeJson, notesJson);
        // Neue Version: wer gerade getrennt ist, bekommt beim Wiederverbinden den Vollstand statt „nichts versäumt“.
        if (relational)
            await db.AnalysisRooms.Where(r => r.Id == row.Id).ExecuteUpdateAsync(u => u
                .SetProperty(r => r.NotesJson, notesJson).SetProperty(r => r.LastMoveBy, lastMoveBy)
                .SetProperty(r => r.SizeBytes, size).SetProperty(r => r.Version, r => r.Version + 1));
        else
        {
            (row.NotesJson, row.LastMoveBy, row.SizeBytes) = (notesJson, lastMoveBy, size);
            row.Version++;
        }
        return traces;
    }

    /// <summary>
    /// Die Regel, was zum Konto gehört. Sicher: Kommentare mit seiner Kontonummer — ihr Name und ihre Nummer gehen immer. Ein
    /// Kommentar ohne Nummer (als Gast geschrieben) verliert den Namen nur, wenn er aus demselben Browser stammt UND denselben
    /// Namen trägt; sonst könnte er von jemand anderem sein. „Zuletzt gezogen von“ trägt nie eine Nummer: es geht, sobald der Name
    /// passt — im Zweifel fehlt dort nur eine Angabe, die der nächste Zug ohnehin ersetzt.
    /// </summary>
    internal static (Traces Traces, string? LastMoveBy, bool Changed) Clear(RoomNotes notes, string? lastMoveBy, int userId, string username)
    {
        var own = notes.Comments.Where(c => c.Uid == userId).ToList();
        var names = own.Select(c => c.Name).Append(AnalysisRoomService.CleanName(username)).OfType<string>().Where(n => n.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var pids = own.Select(c => c.By).ToHashSet(StringComparer.Ordinal);
        own.AddRange(notes.Comments.Where(c => c.Uid is null && pids.Contains(c.By) && names.Contains(c.Name)));
        foreach (var c in own) (c.Name, c.Uid) = (string.Empty, null);
        var moved = lastMoveBy is not null && names.Contains(lastMoveBy);
        return (new Traces(names, pids), moved ? null : lastMoveBy, moved || own.Count > 0);
    }

    /// <summary>
    /// Nach dem Commit: <paramref name="erased"/> = die wirklich gelöschten Konten. Zuerst der Speicher ALLER angehaltenen Räume,
    /// ohne Datenbank — er kann nicht scheitern, und danach bringt kein offener Raum den Namen zurück. Erst dann je Raum der
    /// gespeicherte Stand; ein Fehler dort betrifft nur diesen Raum und wird am Ende gesammelt gemeldet.
    /// </summary>
    public async Task FinishAsync(AppDbContext db, IReadOnlyCollection<int> erased)
    {
        var errors = new List<Exception>();
        // Auch die angehaltenen Konten: ein wiederholter Versuch nach verlorener Commit-Antwort findet sie schon gelöscht vor.
        var ids = erased.Union(_names.Keys).ToList();
        foreach (var id in ids) _hub.MarkErased(id);
        foreach (var (token, (handle, _)) in _held)
            foreach (var id in ids) Forget(handle.Room, id, _changed.GetValueOrDefault((id, token)));
        foreach (var (token, (handle, _)) in _held)
            await RefreshAsync(db, token, handle.Room, ids.Any(id => _changed.ContainsKey((id, token))), errors);
        Dispose();

        // Räume, die während der Löschung dazugekommen sind. Neue entstehen ab hier nicht mehr (MarkErased).
        foreach (var id in ids.Where(_names.ContainsKey))
        {
            var tokens = _hub.RoomsOf(id);
            try { tokens = [.. tokens.Union(await TokensAsync(db, id, _names[id]), StringComparer.Ordinal)]; }
            catch (Exception ex) { errors.Add(ex); }
            foreach (var token in tokens)
            {
                using var handle = _hub.Acquire(token);
                using var gate = await handle.LockAsync(default);
                Forget(handle.Room, id, null);
                Traces? traces = null;
                try
                {
                    traces = await ClearRoomAsync(db, token, id, _names[id]);
                    if (!db.Database.IsRelational()) await db.SaveChangesAsync();
                }
                catch (Exception ex) { errors.Add(ex); }
                if (traces is not null) Forget(handle.Room, id, traces);
                await RefreshAsync(db, token, handle.Room, traces is not null, errors);
            }
        }
        if (errors.Count > 0) throw new AggregateException(errors);
    }

    /// <summary>Name und Konto aus dem Speicher des Raums (<see cref="AnalysisRoomHub.Forget"/>).</summary>
    private void Forget(AnalysisRoomHub.Room room, int userId, Traces? traces)
    {
        if (!_names.TryGetValue(userId, out var username)) return;
        AnalysisRoomHub.Forget(room, userId, (traces?.Names ?? []).Append(AnalysisRoomService.CleanName(username) ?? "?"), traces?.Pids ?? []);
    }

    /// <summary>Den Strömen des Raums den gespeicherten Stand schicken, falls er sich geändert hat; ein gelöschter Raum schließt.</summary>
    private static async Task RefreshAsync(AppDbContext db, string token, AnalysisRoomHub.Room room, bool changed, List<Exception> errors)
    {
        try
        {
            var row = await db.AnalysisRooms.AsNoTracking().FirstOrDefaultAsync(r => r.Token == token);
            if (row is null) AnalysisRoomHub.Close(room);
            else if (changed) AnalysisRoomHub.Resend(room, AnalysisRoomHub.Frame("snapshot", AnalysisRoomService.SnapshotData(row), row.Version));
        }
        catch (Exception ex)
        {
            errors.Add(ex);
            AnalysisRoomHub.Resend(room, null);
        }
    }

    /// <summary>Die Schleusen freigeben.</summary>
    public void Dispose()
    {
        foreach (var (handle, gate) in _held.Values)
        {
            gate.Dispose();
            handle.Dispose();
        }
        _held.Clear();
    }
}
