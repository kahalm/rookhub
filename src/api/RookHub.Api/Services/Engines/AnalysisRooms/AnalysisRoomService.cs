using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Analyseräume „Gemeinsam analysieren“ (1.079.0, Tabelle <c>AnalysisRooms</c>, <c>docs/api/analyseraeume.md</c>): anlegen
/// (auch ohne Konto — der Browser bekommt einmal einen Bearbeitungsschlüssel), lesen und Operationen anwenden. Jede Operation
/// läuft durch die Schleuse des Raums (<see cref="AnalysisRoomHub"/>): prüfen (Rechte, Legalität), speichern, Version + 1,
/// an alle offenen Ströme. Muster wie <c>SharedLiveViews</c> der Live-Bretter.
/// </summary>
public sealed partial class AnalysisRoomService
{
    public const int TokenLength = 10;
    public const int EditKeyLength = 24;
    public const int MaxNameLength = 32;
    public const string ModeFree = "free";
    public const string ModeShared = "shared";
    /// <summary>Beitritt zählt höchstens so oft als Aktivität (ein Schreibzugriff je Raum und Stunde reicht für die Frist).</summary>
    public static readonly TimeSpan TouchEvery = TimeSpan.FromHours(1);

    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    private readonly AppDbContext _db;
    private readonly AnalysisRoomHub _hub;
    private readonly int _expiryDays;

    public AnalysisRoomService(AppDbContext db, AnalysisRoomHub hub, RetentionOptions? retention = null)
    {
        _db = db;
        _hub = hub;
        _expiryDays = (retention ?? new RetentionOptions()).AnalysisRoomDays;
    }

    /// <summary>Uhr (Tests setzen eine feste).</summary>
    internal Func<DateTime> Clock { get; set; } = () => DateTime.UtcNow;

    public AnalysisRoomHub Hub => _hub;

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{8,32}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ParticipantRegex();

    public static bool IsToken(string? s) => s is { Length: TokenLength } && s.All(char.IsAsciiLetterOrDigit);
    public static bool IsParticipantId(string? s) => s is not null && ParticipantRegex().IsMatch(s);

    /// <summary>Anzeigename eines Gasts: getrimmt, ohne Steuerzeichen, höchstens <see cref="MaxNameLength"/> Zeichen; leer = null.</summary>
    public static string? CleanName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var s = new string(name.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (s.Length > MaxNameLength) s = s[..MaxNameLength].Trim();
        return s.Length == 0 ? null : s;
    }

    internal static string Hash(string key) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();

    /// <summary>Bearbeiten erlaubt? Konto des Erstellers ODER der richtige Schlüssel (zeitkonstant verglichen).</summary>
    public static bool CanEdit(AnalysisRoom row, int? userId, string? key)
    {
        if (row.OwnerUserId is { } owner && userId == owner) return true;
        if (string.IsNullOrEmpty(key) || key.Length > 64) return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Hash(key)), Encoding.ASCII.GetBytes(row.EditKeyHash));
    }

    private bool Expired(AnalysisRoom row) => row.LastActivityAt < Clock().AddDays(-_expiryDays);

    /// <summary>Name, unter dem jemand im Raum steht: angemeldet der Kontoname, sonst der eingegebene (ohne: „Gast“).</summary>
    public async Task<(string Name, bool User)> DisplayNameAsync(int? userId, string? guestName, CancellationToken ct)
    {
        if (userId is { } id)
        {
            var name = await _db.AppUsers.Where(u => u.Id == id).Select(u => u.Username).FirstOrDefaultAsync(ct);
            if (name is not null) return (CleanName(name) ?? "?", true);
        }
        return (CleanName(guestName) ?? "Gast", false);
    }

    public enum CreateResult { Ok, InvalidFen, InvalidParticipant }

    /// <summary>Neuer Raum aus Stellung + Baum des Analysebretts; jeder Zug wird geprüft (illegale fallen samt Teilbaum weg).</summary>
    public async Task<(CreateResult Result, AnalysisRoom? Row, string? Key)> CreateAsync(CreateAnalysisRoomRequest req, int? userId,
        CancellationToken ct)
    {
        var fen = string.IsNullOrWhiteSpace(req.StartFen) ? RoomChess.StartFen : req.StartFen.Trim();
        if (!RoomChess.IsValidFen(fen)) return (CreateResult.InvalidFen, null, null);
        if (!IsParticipantId(req.ParticipantId)) return (CreateResult.InvalidParticipant, null, null);
        var tree = RoomTree.FromDto(req.Tree, fen);
        var now = Clock();
        // Kommentare des Analysebretts werden Raumkommentare des Erstellers (der Baum trägt nur EINEN Text ohne Autor).
        var notes = new RoomNotes();
        notes.ColorOf(req.ParticipantId!);
        var creator = (await DisplayNameAsync(userId, req.Name, ct)).Name;
        foreach (var node in tree.All())
        {
            var text = RoomNotes.CleanText(node.C);
            node.C = null;
            if (text is null || notes.Comments.Count >= RoomNotes.MaxComments) continue;
            notes.Comments.Add(new RoomComment
            {
                Id = RoomNotes.NewId(), Path = RoomTree.Key(RoomTree.PathOf(node)),
                Text = text.Length > RoomNotes.MaxCommentLength ? text[..RoomNotes.MaxCommentLength] : text,
                By = req.ParticipantId!, Uid = userId, Name = creator, At = now,
            });
        }
        var current = req.Current ?? [];
        var pos = tree.Find(current) is not null ? RoomTree.Key(current) : "";
        var key = RandomNumberGenerator.GetString(Alphabet, EditKeyLength);
        for (var attempt = 0; ; attempt++)
        {
            var token = RandomNumberGenerator.GetString(Alphabet, TokenLength);
            if (await _db.AnalysisRooms.AnyAsync(r => r.Token == token, ct) && attempt < 5) continue;
            var row = new AnalysisRoom
            {
                Token = token, OwnerUserId = userId, EditKeyHash = Hash(key), StartFen = fen, TreeJson = tree.Serialize(), NotesJson = notes.Serialize(),
                Version = 0, Mode = ModeFree, LeaderId = req.ParticipantId, PositionPath = pos, CreatedAt = now, LastActivityAt = now,
            };
            _db.AnalysisRooms.Add(row);
            await _db.SaveChangesAsync(ct);
            return (CreateResult.Ok, row, key);
        }
    }

    /// <summary>Raum lesen (ohne Tracking); abgelaufen = <c>null</c>, auch wenn der Aufräumlauf ihn noch nicht entfernt hat.</summary>
    public async Task<AnalysisRoom?> GetAsync(string token, CancellationToken ct)
    {
        if (!IsToken(token)) return null;
        var row = await _db.AnalysisRooms.AsNoTracking().FirstOrDefaultAsync(r => r.Token == token, ct);
        return row is null || Expired(row) ? null : row;
    }

    public static AnalysisRoomDto ToDto(AnalysisRoom row, bool canEdit, bool isOwner, string? key = null) =>
        new(row.Token, row.StartFen, RoomTree.Parse(row.TreeJson).ToDto(), row.Version, row.Mode, row.LeaderId,
            RoomTree.ParseKey(row.PositionPath), row.LastMoveBy, canEdit, isOwner, key, RoomNotes.Parse(row.NotesJson).ToDto());

    public static object SnapshotData(AnalysisRoom row) => new
    {
        v = row.Version, startFen = row.StartFen, tree = RoomTree.Parse(row.TreeJson).ToDto(), mode = row.Mode,
        leader = row.LeaderId, pos = RoomTree.ParseKey(row.PositionPath), lastMoveBy = row.LastMoveBy,
        notes = RoomNotes.Parse(row.NotesJson).ToDto(),
    };

    public enum OpResult { Ok, NotFound, Forbidden, BadRequest, IllegalMove, NodeNotFound, NotLeader, TooLarge, CommentNotFound, TooLong, NotAuthor }

    /// <summary>Alle Operationen außer <c>cursor</c>.</summary>
    public static readonly IReadOnlySet<string> Ops = new HashSet<string>(StringComparer.Ordinal)
    {
        "addMove", "remove", "promote", "mainline", "goto", "mode", "lead",
        "glyph", "comment", "editComment", "deleteComment", "shapes", "clearShapes",
    };

    /// <summary>Eine Operation anwenden (außer <c>cursor</c>, siehe <see cref="SetCursor"/>).</summary>
    public async Task<(OpResult Result, AnalysisRoomOpEvent? Event)> ApplyAsync(string token, AnalysisRoomOpRequest req, int? userId,
        string? key, CancellationToken ct)
    {
        if (!IsToken(token)) return (OpResult.NotFound, null);
        if (!IsParticipantId(req.ParticipantId)) return (OpResult.BadRequest, null);
        var path = req.Path ?? [];
        if (path.Count > RoomTree.MaxPly || path.Any(u => !RoomChess.IsUciShape(u))) return (OpResult.BadRequest, null);
        path = [.. path.Select(u => u.ToLowerInvariant())];
        var kind = req.Op;
        if (kind is null || !Ops.Contains(kind)) return (OpResult.BadRequest, null);

        using var handle = _hub.Acquire(token);
        using var _ = await handle.LockAsync(ct);
        var room = handle.Room;
        var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
        if (row is null || Expired(row)) return (OpResult.NotFound, null);
        if (!CanEdit(row, userId, key)) return (OpResult.Forbidden, null);

        var pid = req.ParticipantId!;
        var isLeader = row.LeaderId == pid;
        var shared = row.Mode == ModeShared;
        var name = AnalysisRoomHub.NameOf(room, pid) ?? (await DisplayNameAsync(userId, req.Name, ct)).Name;
        var tree = RoomTree.Parse(row.TreeJson);
        var treeChanged = false;
        string? uci = null;
        var pos = RoomTree.ParseKey(row.PositionPath);
        var owner = row.OwnerUserId is { } ownerId && ownerId == userId;
        var notes = RoomNotes.Parse(row.NotesJson);
        var (color, notesChanged) = notes.ColorOf(pid);
        int? eventColor = null;
        string? glyph = null;
        RoomCommentDto? comment = null;
        string? commentId = null;
        IReadOnlyList<RoomShapeDto>? shapes = null;

        switch (kind)
        {
            case "addMove":
            {
                var parent = tree.Find(path);
                if (parent is null) return (OpResult.NodeNotFound, null);
                if (path.Count >= RoomTree.MaxPly) return (OpResult.TooLarge, null);
                var fen = RoomChess.FenAt(row.StartFen, path, room.Fens);
                var played = fen is null || req.Uci is null ? null : RoomChess.Play(fen, req.Uci.Trim().ToLowerInvariant());
                if (played is null) return (OpResult.IllegalMove, null);
                uci = played.Value.Uci;
                if (parent.Child(uci) is null)
                {
                    if (tree.Count >= RoomTree.MaxNodes) return (OpResult.TooLarge, null);
                    tree.Add(parent, uci);
                    treeChanged = true;
                }
                room.Fens[RoomTree.Key(path.Append(uci))] = played.Value.Fen;
                // Im gemeinsamen Brett zieht der Zug alle mit; im freien Modus nur der des Leiters (ihm folgt, wer „Folgen“ an hat).
                if (shared || isLeader) pos = [.. path, uci];
                row.LastMoveBy = name;
                break;
            }
            case "remove":
            {
                var node = path.Count == 0 ? null : tree.Find(path);
                if (node is null) return (OpResult.NodeNotFound, null);
                tree.Remove(node);
                treeChanged = true;
                // Stand die Raumstellung im gelöschten Teilbaum, rückt sie auf den Elternknoten.
                if (pos.Count >= path.Count && pos.Take(path.Count).SequenceEqual(path)) pos = [.. path.Take(path.Count - 1)];
                notes.Prune(RoomTree.Key(path));
                notesChanged = true;
                break;
            }
            case "promote":
            case "mainline":
            {
                var node = path.Count == 0 ? null : tree.Find(path);
                if (node is null) return (OpResult.NodeNotFound, null);
                if (kind == "promote") RoomTree.Promote(node); else RoomTree.MakeMainline(node);
                treeChanged = true;
                break;
            }
            case "goto":
            {
                if (!shared && !isLeader) return (OpResult.NotLeader, null);
                if (tree.Find(path) is null) return (OpResult.NodeNotFound, null);
                pos = path;
                break;
            }
            case "mode":
            {
                if (req.Mode is not (ModeFree or ModeShared)) return (OpResult.BadRequest, null);
                if (!isLeader && !owner) return (OpResult.NotLeader, null);
                row.Mode = req.Mode;
                break;
            }
            case "lead":
                row.LeaderId = pid;
                AnalysisRoomHub.SetLeader(room, pid);
                break;
            case "glyph":
            {
                var node = path.Count == 0 ? null : tree.Find(path);
                if (node is null) return (OpResult.NodeNotFound, null);
                var g = string.IsNullOrWhiteSpace(req.Glyph) ? null : req.Glyph.Trim();
                if (g is not null && !RoomNotes.Glyphs.Contains(g)) return (OpResult.BadRequest, null);
                node.G = g;
                glyph = g;
                treeChanged = true;
                break;
            }
            case "comment":
            {
                if (tree.Find(path) is null) return (OpResult.NodeNotFound, null);
                var text = RoomNotes.CleanText(req.Text);
                if (text is null) return (OpResult.BadRequest, null);
                if (text.Length > RoomNotes.MaxCommentLength) return (OpResult.TooLong, null);
                var at = RoomTree.Key(path);
                if (notes.Comments.Count >= RoomNotes.MaxComments || notes.CommentsAt(at) >= RoomNotes.MaxCommentsPerNode)
                    return (OpResult.TooLarge, null);
                var c = new RoomComment
                {
                    Id = RoomNotes.NewId(), Path = at, Text = text, By = pid, Uid = userId, Name = name, At = Clock(),
                };
                notes.Comments.Add(c);
                notesChanged = true;
                comment = RoomNotes.ToDto(c);
                path = RoomTree.ParseKey(at);
                break;
            }
            case "editComment":
            case "deleteComment":
            {
                var c = notes.Comment(req.CommentId);
                if (c is null) return (OpResult.CommentNotFound, null);
                var author = c.Uid is { } uid ? uid == userId : c.By == pid;
                if (!author && !isLeader && !owner) return (OpResult.NotAuthor, null);
                if (kind == "deleteComment")
                {
                    notes.Comments.Remove(c);
                    commentId = c.Id;
                }
                else
                {
                    var text = RoomNotes.CleanText(req.Text);
                    if (text is null) return (OpResult.BadRequest, null);
                    if (text.Length > RoomNotes.MaxCommentLength) return (OpResult.TooLong, null);
                    c.Text = text;
                    c.Edited = Clock();
                    comment = RoomNotes.ToDto(c);
                }
                notesChanged = true;
                path = RoomTree.ParseKey(c.Path);
                break;
            }
            case "shapes":
            {
                if (tree.Find(path) is null) return (OpResult.NodeNotFound, null);
                var clean = RoomNotes.CleanShapes(req.Shapes);
                if (clean is null) return (OpResult.BadRequest, null);
                if (!notes.SetShapes(RoomTree.Key(path), pid, clean)) return (OpResult.TooLarge, null);
                notesChanged = true;
                shapes = clean;
                eventColor = color;
                break;
            }
            case "clearShapes":
            {
                if (tree.Find(path) is null) return (OpResult.NodeNotFound, null);
                if (!isLeader && !owner) return (OpResult.NotLeader, null);
                notes.ClearShapes(RoomTree.Key(path));
                notesChanged = true;
                break;
            }
        }

        if (treeChanged) row.TreeJson = tree.Serialize();
        if (notesChanged) row.NotesJson = notes.Serialize();
        row.PositionPath = RoomTree.Key(pos);
        row.Version++;
        row.LastActivityAt = Clock();
        await _db.SaveChangesAsync(ct);
        var evt = new AnalysisRoomOpEvent(row.Version, kind, path, uci, row.Mode, row.LeaderId, pos, name, pid,
            req.ClientOpId is { Length: <= 64 } cid ? cid : null, row.LastMoveBy)
        {
            Glyph = glyph, Comment = comment, CommentId = commentId, Shapes = shapes, Color = eventColor,
        };
        AnalysisRoomHub.Publish(room, row.Version, AnalysisRoomHub.Frame("op", evt, row.Version));
        return (OpResult.Ok, evt);
    }

    /// <summary>Eigene Stelle im freien Modus melden (nur im Speicher, ohne Version). Nur wer gerade im Raum ist.</summary>
    public bool SetCursor(string token, AnalysisRoomOpRequest req)
    {
        if (!IsToken(token) || !IsParticipantId(req.ParticipantId)) return false;
        var path = req.Path ?? [];
        if (path.Count > RoomTree.MaxPly || path.Any(u => !RoomChess.IsUciShape(u))) return false;
        return _hub.SetCursor(token, req.ParticipantId!, [.. path.Select(u => u.ToLowerInvariant())]);
    }

    /// <summary>
    /// Beitritt eines Stroms unter der Schleuse: aktueller Stand, Platz im Raum, die ersten Rahmen (nichts, Nachschub ab
    /// <paramref name="since"/> oder Vollstand) und „zuletzt aktiv“ höchstens stündlich. <c>null</c> = Raum weg oder voll.
    /// </summary>
    public async Task<JoinResult> JoinAsync(string token, string participantId, string name, bool user, int? since, CancellationToken ct)
    {
        var handle = _hub.Acquire(token);
        try
        {
            using (await handle.LockAsync(ct))
            {
                var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
                if (row is null || Expired(row)) { handle.Dispose(); return new JoinResult(JoinStatus.NotFound, null, null); }
                if (AnalysisRoomHub.Connections(handle.Room) >= AnalysisRoomHub.MaxConnectionsPerRoom)
                {
                    handle.Dispose();
                    return new JoinResult(JoinStatus.Full, null, null);
                }
                // Feste Farbe je Teilnehmer: wer zum ersten Mal kommt, bekommt die nächste (steht im Vollstand und in „presence“).
                var notes = RoomNotes.Parse(row.NotesJson);
                var (color, newColor) = notes.ColorOf(participantId);
                if (newColor) row.NotesJson = notes.Serialize();
                if (Clock() - row.LastActivityAt > TouchEvery) row.LastActivityAt = Clock();
                if (newColor || _db.Entry(row).State == EntityState.Modified) await _db.SaveChangesAsync(ct);
                var first = new List<string> { "retry: 3000\n\n" };
                var replay = since is { } s ? AnalysisRoomHub.Replay(handle.Room, s, row.Version) : null;
                if (replay is not null) first.AddRange(replay);
                else first.Add(AnalysisRoomHub.Frame("snapshot", SnapshotData(row), row.Version));
                var sub = AnalysisRoomHub.Subscribe(handle.Room, first);
                AnalysisRoomHub.Join(handle.Room, participantId, name, user, row.LeaderId, color);
                return new JoinResult(JoinStatus.Ok, handle, sub);
            }
        }
        catch
        {
            handle.Dispose();
            throw;
        }
    }

    public enum JoinStatus { Ok, NotFound, Full }

    /// <summary>Ergebnis eines Beitritts; der Aufrufer gibt <see cref="Handle"/> beim Gehen frei (nach <see cref="Leave"/>).</summary>
    public sealed record JoinResult(JoinStatus Status, AnalysisRoomHub.Handle? Handle, AnalysisRoomHub.Subscriber? Subscriber);

    public static void Leave(JoinResult join, string participantId)
    {
        if (join.Handle is null || join.Subscriber is null) return;
        AnalysisRoomHub.Unsubscribe(join.Handle.Room, join.Subscriber);
        AnalysisRoomHub.Leave(join.Handle.Room, participantId);
        join.Handle.Dispose();
    }

    /// <summary>Aufbewahrungsfrist (Aufräumlauf): ohne Aktivität seit <c>Retention:AnalysisRoomDays</c> weg, dazu ein Gesamtdeckel
    /// <c>Retention:AnalysisRoomCap</c> (älteste zuerst) gegen ein Vollschreiben über den offenen Anlege-Weg.</summary>
    public static async Task<int> PruneAsync(AppDbContext db, DateTime now, RetentionOptions options, int chunkSize = RetentionDelete.ChunkSize,
        CancellationToken ct = default)
    {
        var cutoff = now.AddDays(-options.AnalysisRoomDays);
        var removed = await RetentionDelete.AllAsync(db, db.AnalysisRooms.Where(r => r.LastActivityAt < cutoff), chunkSize, ct);
        removed += await RetentionDelete.OverCapAsync(db, db.AnalysisRooms, r => r.LastActivityAt, options.AnalysisRoomCap, chunkSize, ct);
        return removed;
    }
}
