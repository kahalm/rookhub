using System.Globalization;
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
    /// <summary>Raumname (1.103.0): höchstens so lang.</summary>
    public const int MaxTitleLength = 120;
    /// <summary>„Meine Analyseräume“: höchstens so viele Einträge (die zuletzt aktiven).</summary>
    public const int MaxListed = 200;
    public const string ModeFree = "free";
    public const string ModeShared = "shared";
    /// <summary>Engine-Stufen (Phase 3): frei, nur „Bewertung zeigen“, aus — eine ANZEIGEREGEL für Nicht-Leiter, kein Schutz.</summary>
    public const string EngineFree = "free";
    public const string EngineEval = "eval";
    public const string EngineOff = "off";
    /// <summary>Geteilte Engine-Linien: höchstens so oft je Raum (der Browser drosselt selbst auf 1/s und nur bei Änderung).</summary>
    public static readonly TimeSpan LinesEvery = TimeSpan.FromMilliseconds(900);
    public const int MaxSharedLines = 5;
    public const int MaxSharedPv = 24;
    /// <summary>Beitritt zählt höchstens so oft als Aktivität (ein Schreibzugriff je Raum und Stunde reicht für die Frist).</summary>
    public static readonly TimeSpan TouchEvery = TimeSpan.FromHours(1);

    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    private readonly AppDbContext _db;
    private readonly AnalysisRoomHub _hub;
    private readonly AnalysisRoomGuard _guard;
    private readonly RetentionOptions _retention;

    public AnalysisRoomService(AppDbContext db, AnalysisRoomHub hub, RetentionOptions? retention = null, AnalysisRoomGuard? guard = null)
    {
        _db = db;
        _hub = hub;
        _retention = retention ?? new RetentionOptions();
        _guard = guard ?? new AnalysisRoomGuard();
    }

    /// <summary>Uhr (Tests setzen eine feste).</summary>
    internal Func<DateTime> Clock { get; set; } = () => DateTime.UtcNow;

    public AnalysisRoomHub Hub => _hub;

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{8,32}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ParticipantRegex();

    public static bool IsToken(string? s) => s is { Length: TokenLength } && s.All(char.IsAsciiLetterOrDigit);
    public static bool IsParticipantId(string? s) => s is not null && ParticipantRegex().IsMatch(s);

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{16,64}\z", RegexOptions.CultureInvariant)]
    private static partial Regex SecretRegex();

    /// <summary>Geheimes Teilnehmer-Token (Phase 3): 16–64 Zeichen, vom Browser erzeugt, nie sichtbar für andere.</summary>
    public static bool IsParticipantSecret(string? s) => s is not null && SecretRegex().IsMatch(s);

    /// <summary>Nachweis für den Strom (EventSource kann keinen Header schicken): aus dem gespeicherten Hash abgeleitet — taugt nur
    /// zum Beitreten unter der eigenen Kennung, nicht für Operationen (die brauchen das Token selbst).</summary>
    public static string Proof(string secretHash) => Hash("room-stream:" + secretHash)[..ProofLength];

    private const int ProofLength = 32;

    /// <summary>Zusatz am Nachweis für Leute mit Bearbeitungsrecht: ihr Strom zählt nicht gegen die Obergrenze des Raums (der Strom
    /// selbst trägt weder Konto noch Schlüssel). Aus dem nie ausgegebenen Hash des Bearbeitungsschlüssels abgeleitet.</summary>
    private static string EditorMark(AnalysisRoom row, string proof) => Hash($"room-editor:{row.EditKeyHash}:{proof}")[..ProofLength];

    /// <summary>Zusatz am Nachweis für Angemeldete: der Strom kennt das Konto nur von hier und zeigt dessen Namen. Kontonummer
    /// (8 Hex-Stellen) + Marke aus dem nie ausgegebenen Hash des Bearbeitungsschlüssels, also nicht selbst zu bilden.</summary>
    private static string AccountMark(AnalysisRoom row, string proof, int userId)
    {
        var id = userId.ToString("x8", CultureInfo.InvariantCulture);
        return id + Hash($"room-account:{row.EditKeyHash}:{proof}:{id}")[..ProofLength];
    }

    private const int AccountMarkLength = 8 + ProofLength;

    /// <summary>Nachweis zerlegen: Kennungs-Nachweis, Bearbeitungsrecht, Konto. Jeder Zusatz gilt nur mit seiner Marke; ein
    /// Nachweis ohne Konto (Gast, vor dem Zusatz ausgestellt) gilt weiter.</summary>
    private static (string? Identity, bool Editor, int? UserId) ReadProof(AnalysisRoom row, string? proof)
    {
        if (proof is not { Length: >= ProofLength }) return (null, false, null);
        var (identity, rest) = (proof[..ProofLength], proof[ProofLength..]);
        int? userId = null;
        if (rest.Length is AccountMarkLength or AccountMarkLength + ProofLength)
        {
            var account = rest[^AccountMarkLength..];
            if (int.TryParse(account[..8], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var id)
                && Same(account, AccountMark(row, identity, id))) userId = id;
            rest = rest[..^AccountMarkLength];
        }
        return (identity, Same(rest, EditorMark(row, identity)), userId);
    }

    internal static bool Same(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(a), Encoding.ASCII.GetBytes(b));

    /// <summary>Anzeigename eines Gasts: getrimmt, ohne Steuerzeichen, höchstens <see cref="MaxNameLength"/> Zeichen; leer = null.</summary>
    public static string? CleanName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var s = new string(name.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (s.Length > MaxNameLength) s = s[..MaxNameLength].Trim();
        return s.Length == 0 ? null : s;
    }

    internal static string Hash(string key) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();

    /// <summary>Bearbeiten erlaubt? Konto des Erstellers, der richtige Schlüssel (zeitkonstant verglichen) oder die Regel „alle
    /// schreiben“. Was die Schreibregel davon übrig lässt, sagt <see cref="RoomRules.MayWrite"/>.</summary>
    public static bool CanEdit(AnalysisRoom row, int? userId, string? key)
    {
        if (row.OwnerUserId is { } owner && userId == owner) return true;
        if (row.WriteRule == RoomRules.WriteAll) return true;
        if (string.IsNullOrEmpty(key) || key.Length > 64) return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Hash(key)), Encoding.ASCII.GetBytes(row.EditKeyHash));
    }

    /// <summary>Räume mit Besitzer-Konto verfallen nicht (1.103.0, „Meine Analyseräume“) — nur Gast-Räume nach der Frist.</summary>
    private bool Expired(AnalysisRoom row) => row.OwnerUserId is null && row.LastActivityAt < Clock().AddDays(-_retention.AnalysisRoomDays);

    /// <summary>Raumname säubern: Steuerzeichen/Zeilenumbrüche → Leerzeichen, Leerraum zusammengefasst, gekürzt; leer = <c>null</c>.</summary>
    public static string? CleanTitle(string? title)
    {
        if (string.IsNullOrWhiteSpace(title)) return null;
        var t = string.Join(' ', new string([.. title.Select(c => char.IsControl(c) ? ' ' : c)])
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (t.Length > MaxTitleLength) t = t[..MaxTitleLength].TrimEnd();
        return t.Length == 0 ? null : t;
    }

    /// <summary>Name, unter dem jemand im Raum steht: angemeldet der Kontoname, sonst der eingegebene (ohne: „Gast“).</summary>
    public async Task<(string Name, bool User)> DisplayNameAsync(int? userId, string? guestName, CancellationToken ct)
    {
        if (userId is { } id)
        {
            var name = await _db.AppUsers.Where(u => u.Id == id && u.DeletedAt == null).Select(u => u.Username).FirstOrDefaultAsync(ct);
            if (name is not null) return (CleanName(name) ?? "?", true);
        }
        return (CleanName(guestName) ?? "Gast", false);
    }

    public enum CreateResult
    {
        Ok, InvalidFen, InvalidParticipant,
        /// <summary>Züge und Kommentare ergeben mehr als <see cref="AnalysisRoomLimits.RoomBytes"/>.</summary>
        TooLarge,
        /// <summary>Heute sind für diesen Anschluss bzw. dieses Konto genug Räume angelegt (Stück bzw. Bytes).</summary>
        DailyLimit,
        /// <summary>Der Platz für Gast-Räume (<c>Retention:AnalysisRoomGuestMegabytes</c>) ist vergeben.</summary>
        StorageFull,
        /// <summary>Das Konto hat so viele Räume bzw. Bytes, wie es haben darf.</summary>
        AccountFull,
    }

    /// <summary>Hat der Topf, zu dem ein Raum gehört (das Konto bzw. alle Gast-Räume zusammen), für <paramref name="more"/> Bytes
    /// keinen Platz mehr? Die Summe kommt aus dem Index über <see cref="AnalysisRoom.SizeBytes"/>.</summary>
    private async Task<bool> StorageFullAsync(int? ownerUserId, long more, CancellationToken ct)
    {
        var used = await _db.AnalysisRooms.Where(r => r.OwnerUserId == ownerUserId).SumAsync(r => (long)r.SizeBytes, ct);
        return used + more > (ownerUserId is null ? _retention.AnalysisRoomGuestMegabytes * 1024L * 1024L : AnalysisRoomLimits.MaxBytesPerAccount);
    }

    /// <summary>Zuwachs eines Gast-Raums dem Anschluss des Aufrufers anrechnen (<see cref="AnalysisRoomLimits.GuestBytesPerAddressAndDay"/>);
    /// <c>false</c> = für heute genug. Räume mit Konto zählen gegen dessen Platz (<see cref="StorageFullAsync"/>).</summary>
    private bool MayGrow(int? ownerUserId, string? address, long bytes) =>
        ownerUserId is not null || _guard.TryGrow(AddressKey(address), bytes, AnalysisRoomLimits.GuestBytesPerAddressAndDay, Clock());

    private static string AddressKey(string? address) => "ip:" + (address ?? "?");

    /// <summary>Neuer Raum aus Stellung + Baum des Analysebretts; jeder Zug wird geprüft (illegale fallen samt Teilbaum weg).
    /// Grenzen: <see cref="AnalysisRoomLimits"/>; <paramref name="address"/> = Anschluss eines Gasts (<see cref="IpBucket"/>).</summary>
    public async Task<(CreateResult Result, AnalysisRoom? Row, string? Key)> CreateAsync(CreateAnalysisRoomRequest req, int? userId,
        CancellationToken ct, string? address = null)
    {
        var fen = string.IsNullOrWhiteSpace(req.StartFen) ? RoomChess.StartFen : req.StartFen.Trim();
        if (!RoomChess.IsValidFen(fen)) return (CreateResult.InvalidFen, null, null);
        if (!IsParticipantId(req.ParticipantId)) return (CreateResult.InvalidParticipant, null, null);
        var now = Clock();
        // Mengen vor dem Aufbau der Stellungen: der kostet je Zug knapp eine Millisekunde.
        if (userId is { } account)
        {
            if (await _db.AnalysisRooms.CountAsync(r => r.OwnerUserId == account, ct) >= AnalysisRoomLimits.MaxRoomsPerAccount)
                return (CreateResult.AccountFull, null, null);
            if (!_guard.TryTake("u:" + account, AnalysisRoomLimits.RoomsPerAccountAndDay, now)) return (CreateResult.DailyLimit, null, null);
        }
        else if (!_guard.TryTake(AddressKey(address), AnalysisRoomLimits.GuestRoomsPerAddressAndDay, now))
            return (CreateResult.DailyLimit, null, null);
        var tree = RoomTree.FromDto(req.Tree, fen, ct);
        // Kommentare des Analysebretts werden Raumkommentare des Erstellers (der Baum trägt nur EINEN Text ohne Autor).
        var notes = new RoomNotes();
        notes.ColorOf(req.ParticipantId!);
        if (req.ParticipantSecret is not null && notes.Claim(req.ParticipantId!, req.ParticipantSecret) == RoomNotes.ClaimResult.Missing)
            return (CreateResult.InvalidParticipant, null, null);
        var creator = (await DisplayNameAsync(userId, req.Name, ct)).Name;
        foreach (var node in tree.All().Prepend(tree.Root))
        {
            var text = RoomNotes.CleanText(node.C);
            node.C = null;
            if (text is null || notes.Comments.Count >= RoomNotes.MaxComments) continue;
            notes.Comments.Add(new RoomComment
            {
                Id = RoomNotes.NewId(), Path = RoomTree.Key(RoomTree.PathOf(node)),
                Text = text.Length > RoomNotes.MaxCommentLength ? text[..RoomNotes.MaxCommentLength] : text,
                By = req.ParticipantId!, Uid = userId, Name = creator, At = now, Seed = true,
            });
        }
        var current = req.Current ?? [];
        var pos = tree.Find(current) is not null ? RoomTree.Key(current) : "";
        var (treeJson, notesJson) = (tree.Serialize(), notes.Serialize());
        var size = AnalysisRoomLimits.SizeOf(treeJson, notesJson);
        if (size - notes.ParticipantBytes > AnalysisRoomLimits.RoomBytes(userId) - AnalysisRoomLimits.ParticipantReserveBytes)
            return (CreateResult.TooLarge, null, null);
        if (await StorageFullAsync(userId, size, ct)) return (userId is null ? CreateResult.StorageFull : CreateResult.AccountFull, null, null);
        if (!MayGrow(userId, address, size)) return (CreateResult.DailyLimit, null, null);
        var key = RandomNumberGenerator.GetString(Alphabet, EditKeyLength);
        for (var attempt = 0; ; attempt++)
        {
            var token = RandomNumberGenerator.GetString(Alphabet, TokenLength);
            if (await _db.AnalysisRooms.AnyAsync(r => r.Token == token, ct) && attempt < 5) continue;
            var row = new AnalysisRoom
            {
                Token = token, OwnerUserId = userId, Title = CleanTitle(req.Title), EditKeyHash = Hash(key), StartFen = fen, TreeJson = treeJson, NotesJson = notesJson,
                SizeBytes = size,
                Version = 0, Mode = ModeFree, LeaderId = req.ParticipantId, PositionPath = pos, CreatedAt = now, LastActivityAt = now,
                SourceLine = req.Study ? RoomTree.Key(tree.Mainline()) : null,
            };
            RoomRules.TryApply(row, req.Rules, req.Mode, req.Engine);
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
            RoomTree.ParseKey(row.PositionPath), row.LastMoveBy, canEdit, isOwner, key, RoomNotes.Parse(row.NotesJson).ToDto(),
            NormalizeEngine(row.EngineMode), row.Title, RoomRules.Of(row),
            isOwner && row.SourceLine is not null ? RoomTree.ParseKey(row.SourceLine) : null, row.OwnerUserId is not null);

    /// <summary>Engine-Stufe aus der Spalte (unbekannt/leer = frei).</summary>
    public static string NormalizeEngine(string? engine) => engine is EngineEval or EngineOff ? engine : EngineFree;

    public static object SnapshotData(AnalysisRoom row) => new
    {
        v = row.Version, startFen = row.StartFen, tree = RoomTree.Parse(row.TreeJson).ToDto(), mode = row.Mode,
        leader = row.LeaderId, pos = RoomTree.ParseKey(row.PositionPath), lastMoveBy = row.LastMoveBy,
        notes = RoomNotes.Parse(row.NotesJson).ToDto(), engine = NormalizeEngine(row.EngineMode), title = row.Title,
        rules = RoomRules.Of(row),
    };

    public enum OpResult
    {
        Ok, NotFound, Forbidden, BadRequest, IllegalMove, NodeNotFound, NotLeader, TooLarge, CommentNotFound, TooLong, NotAuthor,
        /// <summary>Phase 3: Teilnehmer-Token fehlt oder passt nicht zur Kennung (403 <c>room_participant_mismatch</c>).</summary>
        ParticipantMismatch,
        /// <summary>Phase 3: geteilte Linien zu schnell hintereinander (429 <c>room_lines_throttled</c>).</summary>
        Throttled,
        /// <summary>Gast-Räume sind über diesen Anschluss heute schon genug gewachsen (429 <c>room_daily_growth</c>).</summary>
        DailyGrowth,
    }

    /// <summary>Alle Operationen außer <c>cursor</c>.</summary>
    public static readonly IReadOnlySet<string> Ops = new HashSet<string>(StringComparer.Ordinal)
    {
        "addMove", "remove", "promote", "mainline", "goto", "mode", "lead",
        "glyph", "comment", "editComment", "deleteComment", "shapes", "clearShapes", "engine", "rules", "giveLead",
    };

    /// <summary>Eine Operation anwenden (außer <c>cursor</c>, siehe <see cref="SetCursor"/>); <paramref name="address"/> =
    /// Anschluss des Aufrufers (<see cref="IpBucket"/>), dem der Zuwachs eines Gast-Raums angerechnet wird.</summary>
    public async Task<(OpResult Result, AnalysisRoomOpEvent? Event)> ApplyAsync(string token, AnalysisRoomOpRequest req, int? userId,
        string? key, CancellationToken ct, string? secret = null, string? address = null)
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
        userId = _hub.Enter(room, userId);
        var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
        if (row is null || Expired(row)) return (OpResult.NotFound, null);
        if (!CanEdit(row, userId, key)) return (OpResult.Forbidden, null);

        var pid = req.ParticipantId!;
        var isLeader = row.LeaderId == pid;
        var shared = row.Mode == ModeShared;
        // Leer = Konto gelöscht (die Oberfläche zeigt dort eine neutrale Angabe).
        var name = AnalysisRoomHub.NameOf(room, pid);
        if (name is null)
        {
            (name, var account) = await DisplayNameAsync(userId, req.Name, ct);
            if (!account) name = AnalysisRoomHub.Shown(room, pid, name);
        }
        var tree = RoomTree.Parse(row.TreeJson);
        var treeChanged = false;
        string? uci = null;
        var pos = RoomTree.ParseKey(row.PositionPath);
        var owner = row.OwnerUserId is { } ownerId && ownerId == userId;
        if (!RoomRules.MayWrite(row, kind, isLeader, owner)) return (OpResult.Forbidden, null);
        var notes = RoomNotes.Parse(row.NotesJson);
        var sizeBefore = row.SizeBytes > 0 ? row.SizeBytes : AnalysisRoomLimits.SizeOf(row.TreeJson, row.NotesJson);
        var participantsBefore = notes.ParticipantBytes;
        var contentBefore = sizeBefore - participantsBefore;
        // Phase 3: die öffentliche Kennung allein reicht nicht — das geheime Teilnehmer-Token muss dazu passen (bzw. bekommt sie).
        if (!Owns(room, notes, pid, secret)) return (OpResult.ParticipantMismatch, null);
        var (color, notesChanged) = TakeSeat(row, room, notes, pid, secret!, address);
        AnalysisRoomHub.Link(room, pid, userId);
        var engine = NormalizeEngine(row.EngineMode);
        var stopLines = false;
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
                var fen = RoomChess.FenAt(row.StartFen, path);
                var played = fen is null || req.Uci is null ? null : RoomChess.Play(fen, req.Uci.Trim().ToLowerInvariant());
                if (played is null) return (OpResult.IllegalMove, null);
                uci = played.Value.Uci;
                if (parent.Child(uci) is null)
                {
                    if (tree.Count >= RoomTree.MaxNodes) return (OpResult.TooLarge, null);
                    tree.Add(parent, uci, pid);
                    treeChanged = true;
                }
                // Im gemeinsamen Brett zieht der Zug alle mit; im freien Modus nur der des Leiters (ihm folgt, wer „Folgen“ an hat).
                if (shared || isLeader) pos = [.. path, uci];
                row.LastMoveBy = name.Length == 0 ? null : name;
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
                if (!RoomRules.MayManage(row, isLeader, owner)) return (OpResult.NotLeader, null);
                row.Mode = req.Mode;
                break;
            }
            case "lead":
                if (!isLeader && !RoomRules.MayTakeLead(row, owner, row.LeaderId is { } current && AnalysisRoomHub.IsPresent(room, current)))
                    return (OpResult.NotLeader, null);
                if (row.LeaderId != pid) stopLines = true;
                row.LeaderId = pid;
                AnalysisRoomHub.SetLeader(room, pid);
                break;
            case "giveLead":
                if (!RoomRules.MayManage(row, isLeader, owner)) return (OpResult.NotLeader, null);
                if (!IsParticipantId(req.To) || !(AnalysisRoomHub.IsEditorPresent(room, req.To!)
                        || (row.WriteRule == RoomRules.WriteAll && AnalysisRoomHub.IsPresent(room, req.To!))))
                    return (OpResult.BadRequest, null);
                stopLines = row.LeaderId != req.To;
                row.LeaderId = req.To;
                AnalysisRoomHub.SetLeader(room, req.To);
                break;
            case "rules":
                if (!RoomRules.MayManage(row, isLeader, owner)) return (OpResult.NotLeader, null);
                if (!RoomRules.TryApply(row, req.Rules, req.Mode, req.Engine)) return (OpResult.BadRequest, null);
                stopLines = NormalizeEngine(row.EngineMode) != engine;
                break;
            case "engine":
            {
                if (req.Engine is not (EngineFree or EngineEval or EngineOff)) return (OpResult.BadRequest, null);
                if (!RoomRules.MayManage(row, isLeader, owner)) return (OpResult.NotLeader, null);
                row.EngineMode = req.Engine;
                // Neue Stufe = geteilte Linien aus: wer trotz Sperre zeigen will, teilt danach ausdrücklich neu.
                stopLines = true;
                break;
            }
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
                // Ohne Namen = Konto des Autors gelöscht: ändern dürfen dann nur noch Leitung und Besitz.
                var author = c.Name.Length > 0 && (c.Uid is { } uid ? uid == userId : c.By == pid);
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

        var treeJson = treeChanged ? tree.Serialize() : row.TreeJson;
        var notesJson = notesChanged ? notes.Serialize() : row.NotesJson;
        var size = AnalysisRoomLimits.SizeOf(treeJson, notesJson);
        var content = size - notes.ParticipantBytes;
        // Nur was den Raum wachsen lässt, wird abgelehnt: löschen, blättern und übernehmen geht auch in einem vollen Raum.
        if (content > contentBefore)
        {
            if (content > AnalysisRoomLimits.RoomBytes(row.OwnerUserId) - AnalysisRoomLimits.ParticipantReserveBytes) return (OpResult.TooLarge, null);
            if (size / AnalysisRoomLimits.GrowthStepBytes > sizeBefore / AnalysisRoomLimits.GrowthStepBytes
                && await StorageFullAsync(row.OwnerUserId, size - sizeBefore, ct)) return (OpResult.TooLarge, null);
            if (!MayGrow(row.OwnerUserId, address, content - contentBefore)) return (OpResult.DailyGrowth, null);
        }
        (row.TreeJson, row.NotesJson, row.SizeBytes) = (treeJson, notesJson, size);
        row.PositionPath = RoomTree.Key(pos);
        row.Version++;
        row.LastActivityAt = Clock();
        await _db.SaveChangesAsync(ct);
        var evt = new AnalysisRoomOpEvent(row.Version, kind, path, uci, row.Mode, row.LeaderId, pos, name, pid,
            req.ClientOpId is { Length: <= 64 } cid ? cid : null, row.LastMoveBy)
        {
            Glyph = glyph, Comment = comment, CommentId = commentId, Shapes = shapes, Color = eventColor,
            Engine = NormalizeEngine(row.EngineMode), Rules = RoomRules.Of(row),
        };
        AnalysisRoomHub.Publish(room, row.Version, AnalysisRoomHub.Frame("op", evt, row.Version));
        if (stopLines) AnalysisRoomHub.StopLines(room);
        return (OpResult.Ok, evt);
    }

    /// <summary>
    /// Gehört die Kennung diesem Teilnehmer-Token? Gespeicherte Beteiligte zählen zuerst, dann die im offenen Raum gemerkten
    /// (Zuschauer); eine Kennung, die niemand hat, ist frei.
    /// </summary>
    private static bool Owns(AnalysisRoomHub.Room room, RoomNotes notes, string pid, string? secret)
    {
        if (!IsParticipantSecret(secret)) return false;
        var hash = Hash(secret!);
        if (notes.Secrets.TryGetValue(pid, out var stored)) return Same(stored, hash);
        return AnalysisRoomHub.ProofOf(room, pid) is not { } known || Same(known, Proof(hash));
    }

    /// <summary>
    /// Jemanden MIT Bearbeitungsrecht als Beteiligten in <paramref name="notes"/> eintragen (Token und Farbe). Er wird nie abgewiesen:
    /// ist die Liste voll, gehen Kennungen ohne Beitrag (<see cref="RoomNotes.FreeSeat"/>); geht auch das nicht oder ist das Tagesmaß
    /// des Anschlusses erreicht, steht er wie ein Zuschauer nur im Speicher. <c>Changed</c> = es gibt etwas zu speichern.
    /// </summary>
    private (int Color, bool Changed) TakeSeat(AnalysisRoom row, AnalysisRoomHub.Room room, RoomNotes notes, string pid, string secret, string? address)
    {
        var proof = Proof(Hash(secret));
        var shown = AnalysisRoomHub.ColorOf(room, pid) ?? (notes.Colors.TryGetValue(pid, out var had) ? had
            : notes.NextColor(AnalysisRoomHub.OtherColors(room, notes.Colors)));
        var (color, changed) = (shown, false);
        if (!notes.Secrets.ContainsKey(pid) || !notes.Colors.ContainsKey(pid))
        {
            // Erst an einer Kopie: was nicht gespeichert werden darf, soll auch nicht mit der nächsten Änderung hineinrutschen.
            var trial = new RoomNotes
            {
                Comments = notes.Comments, Shapes = notes.Shapes,
                Colors = new Dictionary<string, int>(notes.Colors, StringComparer.Ordinal),
                Secrets = new Dictionary<string, string>(notes.Secrets, StringComparer.Ordinal),
            };
            var before = notes.ParticipantBytes;
            if (trial.FreeSeat(p => p == pid || p == row.LeaderId || AnalysisRoomHub.IsPresent(room, p))
                && trial.Claim(pid, secret) is RoomNotes.ClaimResult.Ok or RoomNotes.ClaimResult.Claimed)
            {
                (color, _) = trial.ColorOf(pid, shown);
                if (MayGrow(row.OwnerUserId, address, trial.ParticipantBytes - before))
                {
                    (notes.Colors, notes.Secrets) = (trial.Colors, trial.Secrets);
                    changed = true;
                }
            }
        }
        else color = notes.Colors[pid];
        AnalysisRoomHub.Remember(room, pid, proof, color);
        return (color, changed);
    }

    /// <summary>Eigene Stelle im freien Modus melden (nur im Speicher, ohne Version). Nur wer gerade im Raum ist — und mit dem
    /// Teilnehmer-Token, das zur Kennung gehört (Phase 3).</summary>
    public bool SetCursor(string token, AnalysisRoomOpRequest req, string? secret = null)
    {
        if (!IsToken(token) || !IsParticipantId(req.ParticipantId) || !IsParticipantSecret(secret)) return false;
        var path = req.Path ?? [];
        if (path.Count > RoomTree.MaxPly || path.Any(u => !RoomChess.IsUciShape(u))) return false;
        return _hub.SetCursor(token, req.ParticipantId!, Hash(secret!), [.. path.Select(u => u.ToLowerInvariant())], req.Private);
    }

    /// <summary>
    /// Teilnehmer-Token anmelden (<c>join</c>, Phase 3) — der Browser tut das, BEVOR er den Strom öffnet und seine Kennung damit
    /// für andere sichtbar wird. Kein Bearbeitungsrecht nötig: Zuschauer stehen nur im Speicher des offenen Raums und belegen
    /// keinen gespeicherten Platz; mit Bearbeitungsrecht (Besitzer-Konto oder <paramref name="key"/>) wird man eingetragen
    /// (<see cref="TakeSeat"/>). Antwort = Nachweis für den Strom (<see cref="Proof"/>); <c>null</c> + Ergebnis bei Fehler.
    /// </summary>
    public async Task<(OpResult Result, string? Proof)> ClaimAsync(string token, string? pid, string? secret, CancellationToken ct,
        int? userId = null, string? address = null, string? key = null)
    {
        if (!IsToken(token)) return (OpResult.NotFound, null);
        if (!IsParticipantId(pid) || !IsParticipantSecret(secret)) return (OpResult.BadRequest, null);
        using var handle = _hub.Acquire(token);
        using var _ = await handle.LockAsync(ct);
        userId = _hub.Enter(handle.Room, userId);
        var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
        if (row is null || Expired(row)) return (OpResult.NotFound, null);
        var notes = RoomNotes.Parse(row.NotesJson);
        if (!Owns(handle.Room, notes, pid!, secret)) return (OpResult.ParticipantMismatch, null);
        var proof = Proof(Hash(secret!));
        var editor = CanEdit(row, userId, key);
        if (!editor) AnalysisRoomHub.Remember(handle.Room, pid!, proof);
        else if (TakeSeat(row, handle.Room, notes, pid!, secret!, address).Changed)
        {
            row.NotesJson = notes.Serialize();
            row.SizeBytes = AnalysisRoomLimits.SizeOf(row.TreeJson, row.NotesJson);
            await _db.SaveChangesAsync(ct);
        }
        AnalysisRoomHub.Link(handle.Room, pid!, userId);
        // „Meine Analyseräume“ (1.103.0): mit Konto beigetreten → der Raum steht auch in dessen Liste.
        if (userId is { } uid && row.OwnerUserId != uid
            && !await _db.AnalysisRoomMembers.AnyAsync(m => m.RoomId == row.Id && m.UserId == uid, ct))
        {
            _db.AnalysisRoomMembers.Add(new AnalysisRoomMember { RoomId = row.Id, UserId = uid, JoinedAt = Clock() });
            await _db.SaveChangesAsync(ct);
        }
        return (OpResult.Ok, proof + (editor ? EditorMark(row, proof) : "") + (userId is { } account ? AccountMark(row, proof, account) : ""));
    }

    /// <summary>
    /// Engine-Ausgabe des Leiters an alle (<c>lines</c>, Phase 3) — nur im Speicher und im Strom, ohne Version, nie in der
    /// Datenbank. Nur der Leiter (gerade im Raum, mit seinem Teilnehmer-Token); höchstens alle <see cref="LinesEvery"/>. Ohne
    /// <c>Lines</c> = Teilen beenden. Die Engine-Sperre gilt hier nicht: Teilen IST die ausdrückliche Freigabe durch den Leiter.
    /// </summary>
    public OpResult PublishLines(string token, AnalysisRoomOpRequest req, string? secret)
    {
        if (!IsToken(token) || !IsParticipantId(req.ParticipantId)) return OpResult.BadRequest;
        if (!IsParticipantSecret(secret)) return OpResult.ParticipantMismatch;
        var room = _hub.Find(token);
        if (room is null) return OpResult.NotFound;
        var pid = req.ParticipantId!;
        if (!AnalysisRoomHub.SecretMatches(room, pid, Hash(secret!))) return OpResult.ParticipantMismatch;
        if (!AnalysisRoomHub.IsLeaderPresent(room, pid)) return OpResult.NotLeader;
        if (req.Lines is null)
        {
            AnalysisRoomHub.StopLines(room);
            return OpResult.Ok;
        }
        var clean = CleanLines(req.Lines);
        if (clean is null) return OpResult.BadRequest;
        return AnalysisRoomHub.ShareLines(room, pid, clean.Value.Path, clean.Value.Depth, clean.Value.Lines, Clock(), LinesEvery)
            ? OpResult.Ok : OpResult.Throttled;
    }

    /// <summary>Geteilte Linien prüfen: Weg und Züge in UCI-Form, ≤ 5 Linien, je ≤ 24 Halbzüge, Bewertung cp ODER matt. <c>null</c> = ungültig.</summary>
    internal static (List<string> Path, int Depth, List<SharedEngineLineDto> Lines)? CleanLines(SharedEngineLinesDto dto)
    {
        var path = dto.Path ?? [];
        if (path.Count > RoomTree.MaxPly || path.Any(u => !RoomChess.IsUciShape(u))) return null;
        if (dto.Depth is < 0 or > 200 || dto.Lines is null || dto.Lines.Count is 0 or > MaxSharedLines) return null;
        var lines = new List<SharedEngineLineDto>();
        foreach (var l in dto.Lines)
        {
            if (l is null || (l.Cp is null) == (l.Mate is null)) return null;
            if (l.Cp is { } cp && Math.Abs(cp) > 100_000) return null;
            if (l.Mate is { } m && Math.Abs(m) > 500) return null;
            var pv = l.Pv ?? [];
            if (pv.Count is 0 || pv.Any(u => !RoomChess.IsUciShape(u))) return null;
            lines.Add(new SharedEngineLineDto
            {
                Cp = l.Cp, Mate = l.Mate, Pv = [.. pv.Take(MaxSharedPv).Select(u => u.ToLowerInvariant())],
            });
        }
        return ([.. path.Select(u => u.ToLowerInvariant())], dto.Depth, lines);
    }

    /// <summary>
    /// Beitritt eines Stroms unter der Schleuse: aktueller Stand, Platz im Raum, die ersten Rahmen (nichts, Nachschub ab
    /// <paramref name="since"/> oder Vollstand) und „zuletzt aktiv“ höchstens stündlich. Speichert
    /// sonst nichts: wer nur zusieht, belegt keinen dauerhaften Platz. Voll (<see cref="AnalysisRoomHub.MaxConnectionsPerRoom"/>
    /// Ströme) gilt nicht für Leute mit Bearbeitungsrecht (Nachweis aus <see cref="ClaimAsync"/>). Der Name kommt vom Konto im
    /// Nachweis, ohne Konto gilt <paramref name="guestName"/>.
    /// </summary>
    public async Task<JoinResult> JoinAsync(string token, string participantId, string? guestName, int? since, CancellationToken ct,
        string? proof = null)
    {
        var handle = _hub.Acquire(token);
        try
        {
            using (await handle.LockAsync(ct))
            {
                var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
                if (row is null || Expired(row)) { handle.Dispose(); return new JoinResult(JoinStatus.NotFound, null, null); }
                var (identity, editor, account) = ReadProof(row, proof);
                if (!editor && AnalysisRoomHub.Connections(handle.Room) >= AnalysisRoomHub.MaxConnectionsPerRoom)
                {
                    handle.Dispose();
                    return new JoinResult(JoinStatus.Full, null, null);
                }
                var notes = RoomNotes.Parse(row.NotesJson);
                // Phase 3: gehört die Kennung einem Teilnehmer-Token (gespeichert oder im offenen Raum gemerkt), braucht der Strom
                // dessen Nachweis (sonst könnte jemand unter fremder Kennung in der Anwesenheitsliste auftauchen und deren Namen
                // überschreiben).
                var known = notes.Secrets.TryGetValue(participantId, out var secretHash) ? Proof(secretHash) : AnalysisRoomHub.ProofOf(handle.Room, participantId);
                if (known is not null && (identity is null || !Same(known, identity)))
                {
                    handle.Dispose();
                    return new JoinResult(JoinStatus.Forbidden, null, null);
                }
                // Farbe je Teilnehmer (steht in „presence“): die gespeicherte, sonst die, unter der er in diesem Raum schon war, sonst die
                // nächste — für Zuschauer nur im Speicher.
                var color = notes.Colors.TryGetValue(participantId, out var stored) ? stored
                    : AnalysisRoomHub.ColorOf(handle.Room, participantId) ?? notes.NextColor(AnalysisRoomHub.OtherColors(handle.Room, notes.Colors));
                AnalysisRoomHub.Remember(handle.Room, participantId, identity, color);
                account = _hub.Enter(handle.Room, account);
                AnalysisRoomHub.Link(handle.Room, participantId, account);
                var (name, user) = await DisplayNameAsync(account, guestName, ct);
                if (Clock() - row.LastActivityAt > TouchEvery) row.LastActivityAt = Clock();
                if (_db.Entry(row).State == EntityState.Modified) await _db.SaveChangesAsync(ct);
                var first = new List<string> { "retry: 3000\n\n" };
                var replay = since is { } s ? AnalysisRoomHub.Replay(handle.Room, s, row.Version) : null;
                if (replay is not null) first.AddRange(replay);
                else first.Add(AnalysisRoomHub.Frame("snapshot", SnapshotData(row), row.Version));
                // Teilt der Leiter gerade seine Engine, sieht ein Neuer das sofort (nicht erst beim nächsten Update).
                if (AnalysisRoomHub.CurrentLinesFrame(handle.Room) is { } lines) first.Add(lines);
                var sub = AnalysisRoomHub.Subscribe(handle.Room, first);
                name = AnalysisRoomHub.Shown(handle.Room, participantId, name);
                AnalysisRoomHub.Join(handle.Room, participantId, name, user && name.Length > 0, row.LeaderId, color, editor);
                return new JoinResult(JoinStatus.Ok, handle, sub);
            }
        }
        catch
        {
            handle.Dispose();
            throw;
        }
    }

    public enum JoinStatus { Ok, NotFound, Full, Forbidden }

    /// <summary>Ergebnis eines Beitritts; der Aufrufer gibt <see cref="Handle"/> beim Gehen frei (nach <see cref="Leave"/>).</summary>
    public sealed record JoinResult(JoinStatus Status, AnalysisRoomHub.Handle? Handle, AnalysisRoomHub.Subscriber? Subscriber);

    public static void Leave(JoinResult join, string participantId)
    {
        if (join.Handle is null || join.Subscriber is null) return;
        AnalysisRoomHub.Unsubscribe(join.Handle.Room, join.Subscriber);
        AnalysisRoomHub.Leave(join.Handle.Room, participantId);
        join.Handle.Dispose();
    }

    public enum OwnerResult { Ok, NotFound, Forbidden }

    /// <summary>Raum umbenennen (1.103.0) — nur das Besitzer-Konto. Version + 1 und Ereignis <c>title</c> an alle im Raum.</summary>
    public async Task<OwnerResult> RenameAsync(string token, int userId, string? title, CancellationToken ct)
    {
        if (!IsToken(token)) return OwnerResult.NotFound;
        using var handle = _hub.Acquire(token);
        using var _ = await handle.LockAsync(ct);
        var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
        if (row is null || Expired(row)) return OwnerResult.NotFound;
        if (row.OwnerUserId != userId) return OwnerResult.Forbidden;
        row.Title = CleanTitle(title);
        row.Version++;
        row.LastActivityAt = Clock();
        await _db.SaveChangesAsync(ct);
        var evt = new AnalysisRoomOpEvent(row.Version, "title", [], null, row.Mode, row.LeaderId, RoomTree.ParseKey(row.PositionPath),
            null, null, null, row.LastMoveBy) { Title = row.Title ?? "", Engine = NormalizeEngine(row.EngineMode), Rules = RoomRules.Of(row) };
        AnalysisRoomHub.Publish(handle.Room, row.Version, AnalysisRoomHub.Frame("op", evt, row.Version));
        return OwnerResult.Ok;
    }

    /// <summary>Raum löschen (1.103.0) — nur das Besitzer-Konto; Mitgliedschaften gehen mit (Kaskade, unter InMemory ausdrücklich).
    /// Offene Ströme bekommen <c>gone</c> und enden; danach 404.</summary>
    public async Task<OwnerResult> DeleteAsync(string token, int userId, CancellationToken ct)
    {
        if (!IsToken(token)) return OwnerResult.NotFound;
        using var handle = _hub.Acquire(token);
        using var _ = await handle.LockAsync(ct);
        var row = await _db.AnalysisRooms.FirstOrDefaultAsync(r => r.Token == token, ct);
        if (row is null || Expired(row)) return OwnerResult.NotFound;
        if (row.OwnerUserId != userId) return OwnerResult.Forbidden;
        _db.AnalysisRoomMembers.RemoveRange(await _db.AnalysisRoomMembers.Where(m => m.RoomId == row.Id).ToListAsync(ct));
        _db.AnalysisRooms.Remove(row);
        await _db.SaveChangesAsync(ct);
        AnalysisRoomHub.Close(handle.Room);
        return OwnerResult.Ok;
    }

    /// <summary>Aus „Meine Analyseräume“ austreten (1.103.0): ein Mitglied (nicht der Besitzer) nimmt den Raum aus seiner Liste.</summary>
    public async Task<bool> LeaveListAsync(string token, int userId, CancellationToken ct)
    {
        if (!IsToken(token)) return false;
        var room = await _db.AnalysisRooms.Where(r => r.Token == token).Select(r => (int?)r.Id).FirstOrDefaultAsync(ct);
        if (room is null) return false;
        var rows = await _db.AnalysisRoomMembers.Where(m => m.RoomId == room && m.UserId == userId).ToListAsync(ct);
        if (rows.Count == 0) return false;
        _db.AnalysisRoomMembers.RemoveRange(rows);
        await _db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>„Meine Analyseräume“ (1.103.0): eigene Räume und solche, denen das Konto beigetreten ist — zuletzt aktive zuerst.</summary>
    public async Task<List<AnalysisRoomListItemDto>> ListMineAsync(int userId, CancellationToken ct)
    {
        var memberRooms = _db.AnalysisRoomMembers.Where(m => m.UserId == userId).Select(m => m.RoomId);
        var ids = await _db.AnalysisRooms.AsNoTracking()
            .Where(r => r.OwnerUserId == userId || memberRooms.Contains(r.Id))
            .OrderByDescending(r => r.LastActivityAt).Take(MaxListed).Select(r => r.Id).ToListAsync(ct);
        var items = new List<AnalysisRoomListItemDto>(ids.Count);
        // In kleinen Portionen: ein Raum darf bis zu 2 MB haben, 200 auf einmal wären zu viel für den Speicher.
        foreach (var chunk in ids.Chunk(ListChunk))
        {
            var rows = await _db.AnalysisRooms.AsNoTracking().Where(r => chunk.Contains(r.Id)).ToListAsync(ct);
            items.AddRange(rows.Where(r => !Expired(r)).OrderByDescending(r => r.LastActivityAt).Select(r =>
            {
                var notes = RoomNotes.Parse(r.NotesJson);
                var online = _hub.Find(r.Token) is { } live ? AnalysisRoomHub.PeopleCount(live) : 0;
                return new AnalysisRoomListItemDto(r.Token, r.Title, r.StartFen, RoomTree.ParseKey(r.PositionPath), r.CreatedAt,
                    r.LastActivityAt, Math.Max(notes.Colors.Keys.Union(notes.Secrets.Keys).Count(), online), online, r.OwnerUserId == userId, RoomTree.Parse(r.TreeJson).All().Count());
            }));
        }
        return items;
    }

    /// <summary>„Meine Analyseräume“: so viele Räume werden auf einmal geladen.</summary>
    private const int ListChunk = 10;

    /// <summary>Aufbewahrungsfrist (Aufräumlauf): ohne Aktivität seit <c>Retention:AnalysisRoomDays</c> weg, dazu ein Gesamtdeckel
    /// <c>Retention:AnalysisRoomCap</c> (älteste zuerst) und die Bytes aller Gast-Räume (<see cref="PruneBytesAsync"/>). Trägt
    /// zuerst <see cref="AnalysisRoom.SizeBytes"/> bei Räumen von vor der Spalte nach.</summary>
    public static async Task<int> PruneAsync(AppDbContext db, DateTime now, RetentionOptions options, int chunkSize = RetentionDelete.ChunkSize,
        CancellationToken ct = default)
    {
        // Räume mit Besitzer-Konto bleiben (1.103.0): die löscht der Besitzer selbst bzw. die Kontolöschung.
        await BackfillSizesAsync(db, ct);
        var cutoff = now.AddDays(-options.AnalysisRoomDays);
        var guests = db.AnalysisRooms.Where(r => r.OwnerUserId == null);
        var removed = await RetentionDelete.AllAsync(db, guests.Where(r => r.LastActivityAt < cutoff), chunkSize, ct);
        removed += await RetentionDelete.OverCapAsync(db, guests, r => r.LastActivityAt, options.AnalysisRoomCap, chunkSize, ct);
        removed += await PruneBytesAsync(db, options.AnalysisRoomGuestMegabytes * 1024L * 1024L, chunkSize, ct);
        return removed;
    }

    /// <summary>Belegen die Gast-Räume mehr als neun Zehntel von <paramref name="cap"/>, gehen Räume, bis drei
    /// Viertel erreicht sind — so ist nach jedem Lauf wieder Platz für neue. Zuerst die großen (ab
    /// <see cref="AnalysisRoomLimits.LargeRoomBytes"/>), darin die am längsten unbenutzten: die vielen kleinen belegen kaum Platz
    /// und bleiben.</summary>
    internal static async Task<int> PruneBytesAsync(AppDbContext db, long cap, int chunkSize, CancellationToken ct)
    {
        var guests = db.AnalysisRooms.Where(r => r.OwnerUserId == null);
        var used = await guests.SumAsync(r => (long)r.SizeBytes, ct);
        if (used <= cap / 10 * 9) return 0;
        var removed = 0;
        while (used > cap / 4 * 3)
        {
            var oldest = await guests.OrderByDescending(r => r.SizeBytes >= AnalysisRoomLimits.LargeRoomBytes)
                .ThenBy(r => r.LastActivityAt).ThenBy(r => r.Id).Select(r => new { r.Id, r.SizeBytes })
                .Take(chunkSize).ToListAsync(ct);
            var ids = new List<int>();
            foreach (var r in oldest)
            {
                if (used <= cap / 4 * 3) break;
                ids.Add(r.Id);
                used -= r.SizeBytes;
            }
            if (ids.Count == 0) break;
            removed += await RetentionDelete.AllAsync(db, guests.Where(r => ids.Contains(r.Id)), chunkSize, ct);
        }
        return removed;
    }

    /// <summary>Größe der Räume von vor der Spalte nachtragen, portionsweise (nicht in der Migration: die Länge liest die großen
    /// Spalten). Mindestens 1: 0 heißt immer „noch nicht gezählt“.</summary>
    internal static async Task BackfillSizesAsync(AppDbContext db, CancellationToken ct)
    {
        if (db.Database.IsRelational())
        {
            while (await db.Database.ExecuteSqlRawAsync(
                       "UPDATE `AnalysisRooms` SET `SizeBytes` = GREATEST(1, LENGTH(`TreeJson`) + COALESCE(LENGTH(`NotesJson`), 0)) WHERE `SizeBytes` = 0 LIMIT 200", ct) > 0) { }
            return;
        }
        foreach (var r in await db.AnalysisRooms.Where(r => r.SizeBytes == 0).ToListAsync(ct))
            r.SizeBytes = Math.Max(1, AnalysisRoomLimits.SizeOf(r.TreeJson, r.NotesJson));
        await db.SaveChangesAsync(ct);
    }
}
