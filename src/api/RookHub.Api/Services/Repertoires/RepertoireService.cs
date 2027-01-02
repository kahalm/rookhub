using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Prep;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

public class RepertoireService
{
    private readonly AppDbContext _db;
    private readonly RepertoireAnalyzeService _analyzeCache;
    private readonly RepertoirePositionLookupService? _positionLookup;
    private readonly FriendService _friends;
    private readonly NotificationService _notifications;
    public const long MaxFileSize = 10 * 1024 * 1024; // 10 MB

    // S-13: PGN-Heuristik. Linear (kein katastrophisches Backtracking); 2s-Timeout als Defense-in-depth.
    // Tag-Pair wie [Event "..."] bzw. echter erster Zug 1. e4 / 1. Nf3 / 1. O-O — nicht blosse Teilstrings.
    private static readonly Regex PgnTagPair = new(@"\[[A-Za-z][A-Za-z0-9_]*\s+""", RegexOptions.Compiled, TimeSpan.FromSeconds(2));
    private static readonly Regex PgnFirstMove = new(@"\b1\.\s*(O-O|[NBRQKa-h])", RegexOptions.Compiled, TimeSpan.FromSeconds(2));
    public const int MaxRepertoiresPerUser = 500;
    public const int MaxFilesPerRepertoire = 1000;

    // friends/notifications verpflichtend (siehe CourseService). positionLookup bleibt optional:
    // der ist ECHT optional — der Dienst ruft ihn mit ?. auf und kommt ohne ihn aus.
    /// <summary>Läuft der RookHub-EIGENE Chessable-Weg? (siehe <see cref="StaleContentRule"/>)</summary>
    private readonly bool _chessableEnabled;

    public RepertoireService(AppDbContext db, RepertoireAnalyzeService analyzeCache, FriendService friends, NotificationService notifications, RepertoirePositionLookupService? positionLookup = null, IConfiguration? configuration = null)
    {
        _chessableEnabled = ChessableSwitch.IsEnabled(configuration);
        _db = db;
        _analyzeCache = analyzeCache;
        _positionLookup = positionLookup;
        _notifications = notifications;
        _friends = friends;
    }

    /// <summary>Beide Repertoire-Positions-Caches eines Users invalidieren (Extension-Analyse + Stellungssuche).</summary>
    private void InvalidateCaches(int userId)
    {
        _analyzeCache.Invalidate(userId);
        _positionLookup?.Invalidate(userId);
    }

    /// <summary>Wie <see cref="InvalidateCaches"/>, für Dienste außerhalb (Übernahme eines Gastprofils, 1.171.0).</summary>
    public void InvalidateUserCaches(int userId) => InvalidateCaches(userId);

    /// <summary>Stellungssuche-Cache aller Empfänger eines geteilten Repertoires invalidieren — deren
    /// Index enthält dieses Repertoire ebenfalls (Extension-Analyse nutzt nur eigene, daher hier nicht).
    /// <paramref name="recipientIds"/> wird bei Lösch-Operationen VOR dem Entfernen der Shares übergeben.</summary>
    private async Task InvalidateRecipientPositionCachesAsync(int repertoireId, IEnumerable<int>? recipientIds = null)
    {
        if (_positionLookup == null) return;
        var ids = recipientIds?.ToList() ?? await _db.RepertoireShares
            .Where(s => s.RepertoireId == repertoireId)
            .Select(s => s.RecipientId)
            .ToListAsync();
        foreach (var rid in ids) _positionLookup.Invalidate(rid);
    }

    /// <summary>Nach einer Änderung am Inhalt eines Repertoires von außerhalb: dieselben Caches wie nach einem Hochladen.</summary>
    public async Task InvalidateContentCachesAsync(int userId, int repertoireId)
    {
        InvalidateCaches(userId);
        await InvalidateRecipientPositionCachesAsync(repertoireId);
    }

    /// <summary>Gehört das Repertoire dem User? (Schreib-/Verwaltungs-Rechte — nur der Besitzer.)</summary>
    public Task<bool> IsOwnerAsync(int repertoireId, int userId)
        => _db.Repertoires.AnyAsync(r => r.Id == repertoireId && r.UserId == userId);

    /// <summary>Darf der User das Repertoire LESEN/trainieren? Regel zentral in <see cref="RepertoireAccess"/>.</summary>
    public Task<bool> CanAccessAsync(int repertoireId, int userId)
        => RepertoireAccess.CanReadAsync(_db, repertoireId, userId);

    /// <summary>
    /// S-13-Heuristik: Sieht der Inhalt nach echtem PGN aus (Tag-Pair ODER echter erster Zug)?
    /// Wiederverwendbar von anderen PGN-Uploads (z. B. Wochenpost), damit die Validierung
    /// nicht dupliziert wird.
    /// </summary>
    public static bool LooksLikePgn(string content) =>
        PgnTagPair.IsMatch(content) || PgnFirstMove.IsMatch(content);

    /// <summary>Varianten tiefer als <see cref="PgnMoveTree.MaxVariationDepth"/> ablehnen (400): der Parser schnitte sie ohnehin
    /// ab — lieber gleich sagen als still Teile der Datei ignorieren. Aufrufen, BEVOR etwas angelegt ist, sonst bliebe ein
    /// leeres Repertoire bzw. ein leerer Kurs.</summary>
    public static void EnsureVariationDepth(string content)
    {
        if (PgnMoveTree.VariationDepthOf(content) > PgnMoveTree.MaxVariationDepth)
            throw new DomainValidationException($"PGN variations are nested too deeply (maximum {PgnMoveTree.MaxVariationDepth} levels).");
    }

    private static readonly Regex OwnGameStart = new(@"^\[Event [^\r\n]*", RegexOptions.Compiled | RegexOptions.Multiline);

    public async Task<List<RepertoireDto>> GetAllAsync(int userId)
    {
        var owned = await _db.Repertoires
            .Where(r => r.UserId == userId)
            .Select(r => new RepertoireDto
            {
                Id = r.Id,
                Name = r.Name,
                Description = r.Description,
                IsPublic = r.IsPublic,
                Kind = r.Kind,
                CreatedAt = r.CreatedAt,
                UpdatedAt = r.UpdatedAt,
                FileCount = r.Files.Count,
                UseForExtension = r.UseForExtension,
                UseForPreparation = r.UseForPreparation,
                UseForReview = r.UseForReview,
                ChessableCourseId = r.ChessableCourseId,
                OwnEditsLocked = r.OwnEditsLocked,
                OwnLinesAllowed = r.OwnLinesAllowed,
                OwnLinesPrivate = r.OwnLinesPrivate,
                WriteTarget = r.WriteTarget,
                Color = r.Color
            })
            .ToListAsync();

        var opponents = await _db.Repertoires.Where(r => r.UserId == userId && r.OpponentJson != null)
            .ToDictionaryAsync(r => r.Id, r => r.OpponentJson);
        foreach (var r in owned) r.IsPreparation = PrepHistoryService.IsPreparation(r.Name, opponents.GetValueOrDefault(r.Id));

        // Von anderen mit mir geteilte Repertoires (Sektion „Mit mir geteilt" + „von X"-Badge).
        var shared = await _db.RepertoireShares
            .Where(s => s.RecipientId == userId)
            .Select(s => new RepertoireDto
            {
                Id = s.Repertoire.Id,
                Name = s.Repertoire.Name,
                Description = s.Repertoire.Description,
                IsPublic = s.Repertoire.IsPublic,
                Kind = s.Repertoire.Kind,
                CreatedAt = s.Repertoire.CreatedAt,
                UpdatedAt = s.Repertoire.UpdatedAt,
                FileCount = s.Repertoire.Files.Count(f => !f.IsOwnLines || !s.Repertoire.OwnLinesPrivate),
                UseForExtension = false, // Geteilte Repertoires werden NICHT von MEINER Extension analysiert.
                ChessableCourseId = s.Repertoire.ChessableCourseId,
                Color = s.Repertoire.Color,
                IsShared = true,
                SharedByUsername = s.Owner.Username
            })
            .ToListAsync();

        var all = owned.Concat(shared).ToList();
        await MarkNeedsReimportAsync(all);
        await FillLastTrainedAsync(all, userId);
        await FillDueAsync(all, userId);
        await FillLineColorsAsync(all, userId);
        return all;
    }

    /// <summary>Jüngstes Training des Nutzers je Repertoire (eine gruppierte Abfrage über seine Linien-Zustände).</summary>
    private async Task FillLastTrainedAsync(List<RepertoireDto> items, int userId)
    {
        if (items.Count == 0) return;
        var last = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.LastReviewedAt != null)
            .GroupBy(c => c.RepertoireId)
            .Select(g => new { RepertoireId = g.Key, Last = g.Max(c => c.LastReviewedAt) })
            .ToDictionaryAsync(x => x.RepertoireId, x => x.Last);
        foreach (var i in items) i.LastTrainedAt = last.GetValueOrDefault(i.Id);
    }

    /// <summary>Jetzt fällige Linien je Repertoire, Regel wie im Trainer (im Pool, nicht pausiert). Ein Lernstand ohne Linie (geändert,
    /// gelöscht) zählt nicht, sonst ginge die Zahl nie auf null; solange der Index die Schlüssel noch nicht trägt, zählt er mit. Linien, deren
    /// Stellungen einen eigenen Stand haben, sind mit der ersten fälligen Stellung fällig.</summary>
    private async Task FillDueAsync(List<RepertoireDto> items, int userId)
    {
        if (items.Count == 0) return;
        var now = DateTime.UtcNow;
        var due = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.InPool && !c.Paused && !c.ByPosition && c.DueAt <= now)
            .Where(c => _db.RepertoireIndexLines.Any(l => l.RepertoireId == c.RepertoireId && l.LineKey == c.CardKey)
                || !_db.RepertoireIndexStates.Any(s => s.RepertoireId == c.RepertoireId && s.MarksVersion == RepertoireMarkIndex.CurrentVersion))
            .GroupBy(c => c.RepertoireId)
            .Select(g => new { RepertoireId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.RepertoireId, x => x.Count);
        var byPosition = await new RepertoirePositionTraining(_db).DueLinesAsync(userId, now);
        foreach (var i in items) i.DueCount = i.UseForReview ? due.GetValueOrDefault(i.Id) + byPosition.GetValueOrDefault(i.Id) : null;
    }

    private async Task FillLineColorsAsync(List<RepertoireDto> items, int userId)
    {
        foreach (var i in items) i.LineColor = i.Color;
        var auto = items.Where(i => i.Color == null).Select(i => i.Id).ToList();
        if (auto.Count == 0) return;
        var chapters = await _db.RepertoireIndexLines.AsNoTracking().Where(l => auto.Contains(l.RepertoireId) && l.Color != null)
            .Select(l => new { l.RepertoireId, l.Chapter, l.Color }).Distinct().ToListAsync();
        if (chapters.Count == 0) return;
        var own = await RepertoireChapterColors.OwnAsync(_db, userId, default);
        var colors = chapters.GroupBy(c => c.RepertoireId).ToDictionary(g => g.Key, g => g
            .Select(c => own.GetValueOrDefault(c.RepertoireId)?.TryGetValue(c.Chapter.Trim(), out var set) == true ? set : char.ToLowerInvariant(c.Color![0]))
            .Distinct().ToList());
        foreach (var i in items)
            if (i.Color == null && colors.TryGetValue(i.Id, out var found)) i.LineColor = found is [var only] ? only.ToString() : "both";
    }

    /// <summary>
    /// (!)-Markierung: welche dieser Repertoires sind veraltet UND hier nicht aufbereitbar (Chessable-
    /// Repertoire ohne die modernen Marker, während der eigene Chessable-Weg aus ist)? Eigene Abfrage,
    /// auf die VERALTETEN eingeschränkt. Den Marker liest sie aus der gespeicherten Markierung
    /// (<see cref="RepertoireFile.HasChessableOid"/>) — bis 1.056.x lief hier ein LIKE über die PGN-Texte (Prod: 0,5–4,5 s).
    /// Dieselbe Regel wie der Aktualisieren-Lauf (<see cref="StaleContentRule"/>).
    /// </summary>
    private async Task MarkNeedsReimportAsync(List<RepertoireDto> items)
    {
        if (items.Count == 0) return;
        var ids = items.Select(i => i.Id).ToList();
        var stale = await _db.Repertoires
            .Where(r => ids.Contains(r.Id))
            .Where(StaleContentRule.IsStaleRepertoire)
            .Where(StaleContentRule.RepertoireCanBeStale)
            .Select(r => new
            {
                r.Id,
                // Chessable-Herkunft: die hinterlegte Kurs-Id ODER ein Dateiname aus dem Chessable-Import.
                IsChessable = r.ChessableCourseId != null && r.ChessableCourseId != ""
                    || r.Files.Any(f => f.FileName.StartsWith("chessable-")),
                SourceModern = r.Files.Any(f => f.HasChessableOid),
                CacheMissed = r.CacheMissAt != null && r.CacheMissAt >= r.UpdatedAt,   // Repertoire.CacheMissAt gilt, solange nicht älter als UpdatedAt
            })
            .ToListAsync();
        var flagged = stale
            .Where(r => StaleContentRule.ActionForRepertoire(r.IsChessable, r.SourceModern, _chessableEnabled, r.CacheMissed)
                == StaleAction.Manual)
            .Select(r => r.Id)
            .ToHashSet();
        if (flagged.Count == 0) return;
        foreach (var item in items) item.NeedsReimport = flagged.Contains(item.Id);
    }

    public async Task<RepertoireDetailDto> GetByIdAsync(int id, int userId)
    {
        // Lesend: Besitzer ODER Empfänger einer Freigabe (Bearbeiten bleibt in UpdateAsync owner-only).
        // ZUERST prüfen, dann laden — und die Dateien nur als Kopfdaten: Include(r => r.Files) zog sämtliche
        // PgnContent-/ChessableOidsCache-LONGTEXTs (bis 1000 × 10 MB) in den Speicher, auch für eine FREMDE Id
        // vor dem 404, obwohl die Antwort nur Name, Größe und Datum braucht (Codereview N8-004).
        if (!await CanAccessAsync(id, userId))
            throw new NotFoundException("Repertoire not found.");
        var rep = await _db.Repertoires.AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id)
            ?? throw new NotFoundException("Repertoire not found.");
        var files = await _db.RepertoireFiles.AsNoTracking()
            .Where(f => f.RepertoireId == id && (!f.IsOwnLines || rep.UserId == userId || !rep.OwnLinesPrivate))
            .OrderBy(f => f.Id)
            .Select(f => new RepertoireFileDto
            {
                Id = f.Id,
                FileName = f.FileName,
                FileSize = f.FileSize,
                UploadedAt = f.UploadedAt,
                IsOwnLines = f.IsOwnLines
            })
            .ToListAsync();

        var direct = rep.UserId == userId && !rep.OwnEditsLocked && !PrepHistoryService.IsPreparation(rep.Name, rep.OpponentJson)
            && files.Any(f => !f.IsOwnLines) && !await RepertoireCourse.IsAsync(_db, rep, files.Select(f => f.FileName), default);

        return new RepertoireDetailDto
        {
            Id = rep.Id,
            Name = rep.Name,
            Description = rep.Description,
            IsPublic = rep.IsPublic,
            Kind = rep.Kind,
            CreatedAt = rep.CreatedAt,
            UpdatedAt = rep.UpdatedAt,
            Files = files,
            UseForExtension = rep.UseForExtension,
            UseForPreparation = rep.UseForPreparation,
            UseForReview = rep.UseForReview,
            ChessableCourseId = rep.ChessableCourseId,
            IsOwner = rep.UserId == userId,
            DirectAllowed = direct,
            OwnEditsLocked = rep.UserId == userId && rep.OwnEditsLocked,
            OwnLinesAllowed = rep.UserId == userId && rep.OwnLinesAllowed,
            OwnLinesPrivate = rep.UserId == userId && rep.OwnLinesPrivate,
            WriteTarget = rep.UserId == userId ? rep.WriteTarget : RepertoireWriteTarget.None,
            Color = rep.Color,
            Opponent = RepertoireOpponentDto.Parse(rep.OpponentJson),
        };
    }

    public async Task<RepertoireDto> CreateAsync(int userId, CreateRepertoireDto dto)
    {
        var count = await _db.Repertoires.CountAsync(r => r.UserId == userId);
        if (count >= MaxRepertoiresPerUser)
            throw new DomainValidationException($"Maximum of {MaxRepertoiresPerUser} repertoires per user reached.");

        var rep = new Repertoire
        {
            UserId = userId,
            Name = dto.Name,
            Description = dto.Description,
            IsPublic = dto.IsPublic,
            Kind = dto.Kind,
            UseForExtension = dto.UseForExtension,
            UseForPreparation = dto.UseForPreparation ?? dto.UseForExtension,
            UseForReview = dto.UseForReview,
            ChessableCourseId = string.IsNullOrWhiteSpace(dto.ChessableCourseId) ? null : dto.ChessableCourseId,
            Color = FixedColor(dto.Color)
        };
        // Leer angelegt = nichts aufzubereiten. Mit Kurs-Id bleibt es bei 0: dann füllt „Aktualisieren" es per Abruf.
        if (rep.ChessableCourseId == null) rep.ImportVersion = ImportPipeline.CurrentVersion;

        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();

        return new RepertoireDto
        {
            Id = rep.Id,
            Name = rep.Name,
            Description = rep.Description,
            IsPublic = rep.IsPublic,
            Kind = rep.Kind,
            CreatedAt = rep.CreatedAt,
            UpdatedAt = rep.UpdatedAt,
            FileCount = 0,
            UseForExtension = rep.UseForExtension,
            UseForPreparation = rep.UseForPreparation,
            UseForReview = rep.UseForReview,
            ChessableCourseId = rep.ChessableCourseId,
            Color = rep.Color
        };
    }

    /// <summary>Legt ein Repertoire aus fertigem PGN an (eine Datei) — für „Kurs → Repertoire umwandeln".
    /// <see cref="Repertoire.UseForExtension"/> standardmäßig aus (wie bei importierten Chessable-Kursen);
    /// im Bearbeiten-Dialog aktivierbar. Wirft <see cref="DomainValidationException"/> bei Nicht-PGN.</summary>
    public async Task<RepertoireDto> CreateFromPgnAsync(int userId, string name, string fileName, string pgn,
        RepertoireKind kind = RepertoireKind.None, long? maxSize = null)
    {
        if (string.IsNullOrWhiteSpace(pgn) || !LooksLikePgn(pgn))
            throw new DomainValidationException("The content does not look like a valid PGN.");
        EnsureVariationDepth(pgn);
        var trimmed = string.IsNullOrWhiteSpace(name) ? "Repertoire" : name.Trim();
        if (trimmed.Length > 200) trimmed = trimmed[..200];

        var dto = await CreateAsync(userId, new CreateRepertoireDto { Name = trimmed, Kind = kind, UseForExtension = false });
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        try { await UploadFileAsync(dto.Id, userId, fileName, stream, maxSize: maxSize); }
        catch
        {
            await DiscardNewAsync(dto.Id, userId);
            throw;
        }
        dto.FileCount = 1;
        return dto;
    }

    /// <summary>Ein eben angelegtes Repertoire wieder entfernen, dessen Datei sich nicht speichern ließ — sonst bliebe ein leeres stehen.
    /// Scheitert auch das, zählt der ursprüngliche Fehler.</summary>
    internal async Task DiscardNewAsync(int id, int userId)
    {
        foreach (var e in _db.ChangeTracker.Entries<RepertoireFile>()
            .Where(e => e.State == EntityState.Added && e.Entity.RepertoireId == id).ToList())
            e.State = EntityState.Detached;
        try { await DeleteAsync(id, userId); }
        catch (Exception ex) when (ex is DbUpdateException or KeyNotFoundException) { }
    }

    private static string? FixedColor(string? color) => color is "w" or "b" ? color : null;

    /// <summary>Kapitel je erkannter Farbe aus dem Stellungsindex, ohne die der Nutzer selbst festgelegt hat und ohne reine
    /// Info-Kapitel. Ohne fertigen Index 0/0. <c>null</c> = kein Lesezugriff.</summary>
    public async Task<DetectedColorsDto?> DetectedColorsAsync(int id, int userId, CancellationToken ct = default)
    {
        if (!await RepertoireAccess.CanReadAsync(_db, id, userId, ct)) return null;
        if (!await _db.RepertoireIndexStates.AnyAsync(s => s.RepertoireId == id && s.Complete, ct)) return new DetectedColorsDto(0, 0);
        var ownHidden = await RepertoireAccess.OwnLinesHidden(_db, userId).AnyAsync(r => r == id, ct);
        var lines = _db.RepertoireIndexLines.AsNoTracking().Where(l => l.RepertoireId == id && l.Color != null && !(l.IsOwn && ownHidden));
        // Binär: sonst fasste DISTINCT „Caro“ und „caro“ zusammen.
        var chapters = await (_db.Database.IsRelational()
            ? lines.Select(l => new { Chapter = EF.Functions.Collate(l.Chapter, "utf8mb4_bin"), l.Color })
            : lines.Select(l => new { l.Chapter, l.Color })).Distinct().ToListAsync(ct);
        var own = (await RepertoireChapterColors.OwnAsync(_db, userId, ct)).GetValueOrDefault(id)?.Keys
            .Select(RepertoirePositionIndexer.Clip).ToHashSet(StringComparer.Ordinal) ?? [];
        int Count(string color) => chapters.Count(c => c.Color == color && !own.Contains(c.Chapter));
        return new DetectedColorsDto(Count("w"), Count("b"));
    }

    /// <summary>Speichert Angaben, die keine Stellung ändern (Name, Beschreibung, Art, Freigaben), mit neuem <c>UpdatedAt</c>. Ein
    /// gültiger Stellungsindex zieht mit, statt neu gebaut zu werden, aber nur, wenn <c>UpdatedAt</c> noch das geladene ist: die
    /// bedingte Änderung sperrt die Zeile bis zum Commit. Hat inzwischen jemand den Inhalt geändert, bleibt der Index veraltet.</summary>
    private async Task SaveKeepingIndexAsync(Repertoire rep)
    {
        var (id, previous, updated) = (rep.Id, rep.UpdatedAt, DateTime.UtcNow);
        rep.UpdatedAt = updated;
        if (!_db.Database.IsRelational())
        {
            var state = await _db.RepertoireIndexStates.FirstOrDefaultAsync(s => s.RepertoireId == id && s.SourceUpdatedAt == previous);
            if (state is not null && await _db.Repertoires.AsNoTracking().AnyAsync(r => r.Id == id && r.UpdatedAt == previous))
                state.SourceUpdatedAt = updated;
            await _db.SaveChangesAsync();
            return;
        }
        await _db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync();
            // Zuerst schreiben, nicht lesen: wartet auf einen laufenden Schreiber und vergleicht mit dessen Stand.
            if (await _db.Repertoires.Where(r => r.Id == id && r.UpdatedAt == previous)
                    .ExecuteUpdateAsync(s => s.SetProperty(r => r.UpdatedAt, updated)) == 1)
                await _db.RepertoireIndexStates.Where(s => s.RepertoireId == id && s.SourceUpdatedAt == previous)
                    .ExecuteUpdateAsync(u => u.SetProperty(s => s.SourceUpdatedAt, updated));
            await _db.SaveChangesAsync(acceptAllChangesOnSuccess: false);   // ein neuer Versuch schreibt alles noch einmal
            await tx.CommitAsync();
        });
        _db.ChangeTracker.AcceptAllChanges();
    }

    public async Task<RepertoireDto> UpdateAsync(int id, int userId, UpdateRepertoireDto dto)
    {
        var rep = await _db.Repertoires
            .FirstOrDefaultAsync(r => r.Id == id && r.UserId == userId)
            ?? throw new NotFoundException("Repertoire not found.");

        var nameChanged = dto.Name != null && dto.Name != rep.Name;
        if (dto.Name != null) rep.Name = dto.Name;
        if (dto.Description != null) rep.Description = dto.Description;
        if (dto.IsPublic.HasValue) rep.IsPublic = dto.IsPublic.Value;
        var kindChanged = dto.Kind.HasValue && dto.Kind.Value != rep.Kind;
        if (dto.Kind.HasValue) rep.Kind = dto.Kind.Value;
        // Aenderung am Extension-Flag aendert das analysierte Positions-Set → Cache verwerfen.
        var extChanged = dto.UseForExtension.HasValue && dto.UseForExtension.Value != rep.UseForExtension;
        if (dto.UseForExtension.HasValue) rep.UseForExtension = dto.UseForExtension.Value;
        if (dto.UseForPreparation.HasValue) rep.UseForPreparation = dto.UseForPreparation.Value;
        if (dto.UseForReview.HasValue) rep.UseForReview = dto.UseForReview.Value;
        if (dto.UpdateChessableCourseId)
        {
            var courseId = string.IsNullOrWhiteSpace(dto.ChessableCourseId) ? null : dto.ChessableCourseId;
            // Leeres Repertoire nachträglich verknüpft: wie bei CreateAsync per Abruf füllbar machen.
            if (courseId != null && courseId != rep.ChessableCourseId && !await _db.RepertoireFiles.AnyAsync(f => f.RepertoireId == id))
                rep.ImportVersion = 0;
            rep.ChessableCourseId = courseId;
        }
        if (dto.OwnEditsLocked.HasValue) rep.OwnEditsLocked = dto.OwnEditsLocked.Value;
        if (dto.OwnLinesAllowed.HasValue) rep.OwnLinesAllowed = dto.OwnLinesAllowed.Value;
        var privateChanged = dto.OwnLinesPrivate.HasValue && dto.OwnLinesPrivate.Value != rep.OwnLinesPrivate;
        if (dto.OwnLinesPrivate.HasValue) rep.OwnLinesPrivate = dto.OwnLinesPrivate.Value;
        var lockedNow = rep.OwnLinesLocked && (dto.OwnEditsLocked.HasValue || dto.OwnLinesAllowed.HasValue);
        if (lockedNow)
        {
            // Gesperrt ist kein Schreibziel. Immer mitschreiben, auch unverändert: eine gleichzeitige Wahl des Ziels
            // (RepertoireWriteTargetService) hätte sonst nach dem Laden hier Bestand.
            rep.WriteTarget = RepertoireWriteTarget.None;
            _db.Entry(rep).Property(r => r.WriteTarget).IsModified = true;
        }
        var colorChanged = dto.Color != null && FixedColor(dto.Color) != rep.Color;
        if (colorChanged) rep.Color = FixedColor(dto.Color);
        if (colorChanged && rep.Color != null && !lockedNow)
        {
            // Wer auf eine Farbe festgelegt ist, kann nicht Schreibziel der anderen sein (mitschreiben wie bei der Sperre).
            rep.WriteTarget &= RepertoireSelection.TargetOf(rep.Color[0]);
            _db.Entry(rep).Property(r => r.WriteTarget).IsModified = true;
        }
        // Sperre, Schreibziel und Farbe ändern den Inhalt nicht: an UpdatedAt hängt der Stellungsindex.
        if (dto.OwnEditsLocked is null && dto.OwnLinesAllowed is null && dto.Color is null || _db.Entry(rep).Properties.Any(p => p.IsModified
                && p.Metadata.Name is not (nameof(Repertoire.OwnEditsLocked) or nameof(Repertoire.OwnLinesAllowed) or nameof(Repertoire.WriteTarget)
                    or nameof(Repertoire.Color))))
            await SaveKeepingIndexAsync(rep);
        else
            await _db.SaveChangesAsync();
        if (kindChanged || extChanged) _analyzeCache.Invalidate(userId);
        // Mit neuem UpdatedAt: die Empfänger halten den Text sonst für unverändert.
        if (colorChanged || privateChanged) await InvalidateContentCachesAsync(userId, id);
        // Stellungssuche zeigt Name/Kind je Treffer → auch bei Namens-/Kind-Änderung verwerfen
        // (eigener Cache + der aller Freigabe-Empfänger).
        if (kindChanged || nameChanged)
        {
            _positionLookup?.Invalidate(userId);
            await InvalidateRecipientPositionCachesAsync(id);
        }

        var fileCount = await _db.RepertoireFiles.CountAsync(f => f.RepertoireId == id);

        return new RepertoireDto
        {
            Id = rep.Id,
            Name = rep.Name,
            Description = rep.Description,
            IsPublic = rep.IsPublic,
            Kind = rep.Kind,
            CreatedAt = rep.CreatedAt,
            UpdatedAt = rep.UpdatedAt,
            FileCount = fileCount,
            UseForExtension = rep.UseForExtension,
            UseForPreparation = rep.UseForPreparation,
            UseForReview = rep.UseForReview,
            ChessableCourseId = rep.ChessableCourseId,
            OwnEditsLocked = rep.OwnEditsLocked,
            OwnLinesAllowed = rep.OwnLinesAllowed,
            OwnLinesPrivate = rep.OwnLinesPrivate,
            WriteTarget = rep.WriteTarget,
            Color = rep.Color
        };
    }

    /// <summary>
    /// „Eigene Änderungen sperren“: wirft 409 <c>own_edits_locked</c>, wenn das EIGENE Repertoire gesperrt ist. Nur an den
    /// Wegen des NUTZERS aufrufen — <see cref="UploadFileAsync"/>/<see cref="DeleteFileAsync"/> bedienen auch Kurs-Import und
    /// Prep und prüfen deshalb nicht. Fremde oder unbekannte Ids gehen durch; ihr 404 kommt vom Aufgerufenen.
    /// </summary>
    public async Task EnsureOwnEditsAllowedAsync(int repertoireId, int userId)
    {
        if (await _db.Repertoires.AnyAsync(r => r.Id == repertoireId && r.UserId == userId && r.OwnEditsLocked))
            throw new ConflictException("Your own changes are locked for this repertoire.") { Code = ApiErrorCodes.OwnEditsLocked };
    }

    public async Task DeleteAsync(int id, int userId)
    {
        var rep = await _db.Repertoires.FirstOrDefaultAsync(r => r.Id == id && r.UserId == userId)
            ?? throw new NotFoundException("Repertoire not found.");

        // Empfänger VOR dem Entfernen der Shares merken (danach nicht mehr abfragbar).
        var recipientIds = await _db.RepertoireShares
            .Where(s => s.RepertoireId == id).Select(s => s.RecipientId).ToListAsync();
        // Freigaben explizit entfernen (FK-Cascade greift bei InMemory-Tests nicht).
        _db.RepertoireShares.RemoveRange(_db.RepertoireShares.Where(s => s.RepertoireId == id));
        // Öffentliche Linien-Links (/l/) dieses Repertoires gehen mit (Codereview A2-006): vorher überlebten sie das
        // Löschen und lieferten PGN, Titel und Repertoirenamen weiter aus. SharedLine.RepertoireId ist kein FK.
        _db.SharedLines.RemoveRange(_db.SharedLines.Where(s => s.RepertoireId == id && s.OwnerUserId == userId));
        _db.Repertoires.Remove(rep);
        await _db.SaveChangesAsync();
        InvalidateCaches(userId);
        await InvalidateRecipientPositionCachesAsync(id, recipientIds);
    }

    // --- Repertoire mit ausgewählten Personen teilen (analog CourseService) -------------------

    private async Task<Repertoire> EnsureOwnedAsync(int userId, int repertoireId)
    {
        var rep = await _db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId)
            ?? throw new NotFoundException("Repertoire not found.");
        if (rep.UserId != userId)
            throw new ForbiddenException("Only the owner can share this repertoire.");
        return rep;
    }

    /// <summary>Teilt ein eigenes Repertoire mit mehreren (befreundeten) Nutzern. Idempotent:
    /// bereits geteilte → <c>duplicate</c>, Fremde → <c>not_friends</c>, unbekannte → <c>not_found</c>,
    /// man selbst → <c>self</c>. Legt je neuem Empfänger eine In-App-Benachrichtigung an.
    /// Admins dürfen an Nicht-Freunde teilen. Die Mechanik (Skip-Gründe, Unique-Race) teilt sich
    /// diese Methode mit dem Kurs-Teilen in <see cref="ShareServiceBatch"/>.</summary>
    public async Task<RepertoireShareResultDto> ShareAsync(int userId, int repertoireId, List<int> recipientUserIds, bool isAdmin)
    {
        var rep = await EnsureOwnedAsync(userId, repertoireId);

        var outcome = await ShareServiceBatch.ShareAsync(_db, _friends, userId, recipientUserIds, isAdmin,
            loadAlreadySharedAsync: async ids => (await _db.RepertoireShares
                .Where(s => s.RepertoireId == repertoireId && ids.Contains(s.RecipientId))
                .Select(s => s.RecipientId)
                .ToListAsync()).ToHashSet(),
            addShare: rid => _db.RepertoireShares.Add(new RepertoireShare
            {
                RepertoireId = repertoireId, OwnerId = userId, RecipientId = rid, SharedAt = DateTime.UtcNow,
            }),
            onSharedAsync: async toNotify =>
            {
                var ownerName = await _db.AppUsers.Where(u => u.Id == userId).Select(u => u.Username).FirstOrDefaultAsync() ?? "?";
                await _notifications.CreateManyAsync(toNotify, NotificationType.RepertoireShared,
                    new Dictionary<string, string> { ["username"] = ownerName, ["repertoireName"] = rep.Name }, "/repertoires");

                // Neue Empfänger: Stellungssuche-Cache verwerfen, damit das Repertoire dort sofort auftaucht.
                foreach (var rid in toNotify) _positionLookup?.Invalidate(rid);
            });

        return new RepertoireShareResultDto
        {
            Shared = outcome.Shared,
            Skipped = outcome.Skipped.Select(s => new RepertoireShareSkipDto { UserId = s.UserId, Reason = s.Reason }).ToList(),
        };
    }

    /// <summary>Mit welchen Nutzern ist dieses eigene Repertoire aktuell geteilt? (Für den Dialog.)</summary>
    public async Task<List<RepertoireShareRecipientDto>> GetShareRecipientsAsync(int userId, int repertoireId)
    {
        await EnsureOwnedAsync(userId, repertoireId);
        return await _db.RepertoireShares
            .Where(s => s.RepertoireId == repertoireId && s.OwnerId == userId)
            .OrderBy(s => s.SharedAt)
            .Select(s => new RepertoireShareRecipientDto
            {
                UserId = s.RecipientId,
                Username = s.Recipient.Username,
                DisplayName = s.Recipient.Profile != null ? s.Recipient.Profile.DisplayName : null,
                SharedAt = s.SharedAt,
            })
            .ToListAsync();
    }

    /// <summary>Nimmt die Freigabe für einen Empfänger zurück (idempotent). Nur der Besitzer.</summary>
    public async Task UnshareAsync(int userId, int repertoireId, int recipientId)
    {
        await EnsureOwnedAsync(userId, repertoireId);
        var share = await _db.RepertoireShares.FirstOrDefaultAsync(s =>
            s.RepertoireId == repertoireId && s.OwnerId == userId && s.RecipientId == recipientId);
        if (share == null) return;
        _db.RepertoireShares.Remove(share);
        // Öffentliche Linien-Links (/l/{token}), die DIESER Empfänger aus dem Repertoire angelegt hat,
        // mit dem Widerruf entfernen — der Snapshot würde sonst die Freigabe überleben und den Inhalt
        // dauerhaft öffentlich lassen. (Neu-Anlegen können Empfänger seit dem Owner-only-Umbau in
        // SharedLineService.CreateAsync ohnehin nicht mehr; das hier räumt den Altbestand ab.)
        _db.SharedLines.RemoveRange(_db.SharedLines.Where(l =>
            l.RepertoireId == repertoireId && l.OwnerUserId == recipientId));
        await _db.SaveChangesAsync();
        // Empfänger verliert Zugriff → Stellungssuche-Cache verwerfen, damit das Repertoire verschwindet.
        _positionLookup?.Invalidate(recipientId);
    }

    /// <summary>Schranke für „in Linien aufteilen“ — Tests setzen eine eigene.</summary>
    internal PgnConversionGate ConversionGate { get; init; } = PgnConversionGate.Shared;

    /// <param name="splitLines">„Varianten in einzelne Linien aufteilen" (1.174.0): jede Partie mit Varianten wird in ihre
    /// Linien zerlegt (<see cref="PgnTreeMerger.ToLines"/>), Standard aus.</param>
    /// <param name="maxSize">Größte Datei; Standard <see cref="MaxFileSize"/>. Nur der Kurs-Import der Erweiterung nimmt mehr
    /// (<see cref="ExternalCourseImportService.MaxCourseChars"/>, 1.177.0).</param>
    /// <param name="replacedFileIds">Dateien, die der Aufrufer gleich danach löscht (Ersetzen). Bleibt daneben keine andere
    /// Datei, ist das Repertoire danach ganz auf dem aktuellen Stand; kommt die Datei nur DAZU, bleibt ein veraltetes veraltet.</param>
    public async Task<RepertoireFileDto> UploadFileAsync(int repertoireId, int userId, string fileName, Stream fileStream, bool splitLines = false,
        long? maxSize = null, IReadOnlyCollection<int>? replacedFileIds = null)
    {
        var limit = maxSize ?? MaxFileSize;
        var rep = await _db.Repertoires
            .Include(r => r.Files)
            .FirstOrDefaultAsync(r => r.Id == repertoireId && r.UserId == userId)
            ?? throw new NotFoundException("Repertoire not found.");

        if (rep.Files.Count >= MaxFilesPerRepertoire)
            throw new DomainValidationException($"Maximum of {MaxFilesPerRepertoire} files per repertoire reached.");

        // Byte-Länge: UTF-8 kann bis zu 3 Byte je Zeichen brauchen — die Zeichen-Schranke prüft unten der Text selbst.
        if (fileStream.CanSeek && fileStream.Length > (maxSize is null ? MaxFileSize : limit * 3))
            throw new DomainValidationException($"File size exceeds maximum of {limit / 1024 / 1024} MB.");

        // S-14: Sanitize filename to prevent path traversal
        // d12: Umlaute/ß bleiben (UploadFileName), Pfadteile und Sonderzeichen nicht.
        var safeFileName = UploadFileName.Sanitize(fileName);

        using var reader = new StreamReader(fileStream);
        var content = await reader.ReadToEndAsync();

        // S-24: Content-length check after ReadToEnd (for non-seekable streams)
        if (content.Length > limit)
            throw new DomainValidationException($"File content exceeds maximum of {limit / 1024 / 1024} MB.");

        // S-13: PGN content validation — verlangt ein echtes Tag-Pair ODER einen echten ersten Zug,
        // nicht nur die Teilstrings "[Event" / "1." irgendwo (die auch beliebigen Text durchlassen).
        if (!LooksLikePgn(content))
            throw new DomainValidationException("File does not appear to be valid PGN content.");

        EnsureVariationDepth(content);

        PgnTreeMerger.LinesResult? split = null;
        if (splitLines)
        {
            var whole = content;
            split = await ConversionGate.RunAsync(() => PgnTreeMerger.ToLines(whole, maxChars: (int)MaxFileSize));
            content = split.Pgn;
        }

        // Chessable-Kurs-ID aus [Site]-Tag (piratechess-Export) automatisch übernehmen,
        // wenn noch keine ID am Repertoire gesetzt ist.
        if (rep.ChessableCourseId == null)
        {
            var siteMatch = Regex.Match(content, @"\[Site\s+""https://www\.chessable\.com/course/(\d+)/?""", RegexOptions.None, TimeSpan.FromSeconds(2));
            if (siteMatch.Success)
                rep.ChessableCourseId = siteMatch.Groups[1].Value;
        }

        var file = new RepertoireFile
        {
            RepertoireId = repertoireId,
            FileName = safeFileName,
            PgnContent = content,
            FileSize = split is not null ? Encoding.UTF8.GetByteCount(content) : fileStream.CanSeek ? fileStream.Length : content.Length
        };

        // Frischer Inhalt = aktuelle Pipeline — aber nur, wenn kein älterer daneben liegen bleibt: sonst fielen die veralteten
        // Dateien aus dem „Aktualisieren"-Lauf, ohne je aufbereitet zu werden. (Vor dem Add: danach stünde die neue mit in Files.)
        if (rep.Files.All(f => replacedFileIds?.Contains(f.Id) == true))
            rep.ImportVersion = ImportPipeline.CurrentVersion;
        _db.RepertoireFiles.Add(file);
        rep.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        InvalidateCaches(userId);
        await InvalidateRecipientPositionCachesAsync(repertoireId);

        return new RepertoireFileDto
        {
            Id = file.Id,
            FileName = file.FileName,
            FileSize = file.FileSize,
            UploadedAt = file.UploadedAt,
            SplitGames = split?.SplitGames,
            Lines = split?.Lines,
            DroppedLines = split?.Dropped,
        };
    }

    public async Task<(string FileName, string Content)> DownloadFileAsync(int repertoireId, int fileId, int userId)
    {
        // Lesend: Besitzer ODER Empfänger einer Freigabe (Regel zentral in RepertoireAccess).
        var file = await _db.RepertoireFiles
            .FirstOrDefaultAsync(f => f.Id == fileId && f.RepertoireId == repertoireId
                && (!f.IsOwnLines || f.Repertoire.UserId == userId || !f.Repertoire.OwnLinesPrivate));
        if (file == null || !await RepertoireAccess.CanReadAsync(_db, repertoireId, userId))
            throw new NotFoundException("File not found.");

        // Download: interne Marker raus, Info-Linien mit „Info | " im White-Header (wie der Gesamt-Download).
        return (file.FileName, PgnParser.ForDownload(DirectLines.WithoutTag(RepertoirePgnCleanup.WithoutHidden(file.PgnContent))));
    }

    public async Task DeleteFileAsync(int repertoireId, int fileId, int userId)
    {
        var file = await _db.RepertoireFiles
            .Include(f => f.Repertoire)
            .FirstOrDefaultAsync(f => f.Id == fileId && f.RepertoireId == repertoireId && f.Repertoire.UserId == userId)
            ?? throw new NotFoundException("File not found.");

        _db.RepertoireFiles.Remove(file);
        file.Repertoire.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        InvalidateCaches(userId);
        await InvalidateRecipientPositionCachesAsync(repertoireId);
    }

    /// <summary>Kopfzeile, an der die Oberfläche eine Linie der eigenen Datei erkennt; steht nur in der Antwort, nie in der Datenbank.</summary>
    public const string OwnLineTag = "[RookHubOwn \"1\"]";

    /// <param name="withoutOwnLines">Ohne die eigene Datei (<see cref="RepertoireFile.IsOwnLines"/>).</param>
    /// <param name="onlyOwnLines">Nur die eigene Datei.</param>
    /// <param name="tagOwn">Ihre Linien mit <see cref="OwnLineTag"/> kennzeichnen, nur für den Besitzer.</param>
    public async Task<string> GetCombinedPgnAsync(int repertoireId, int userId, bool withoutOwnLines = false, bool onlyOwnLines = false,
        bool tagOwn = false)
    {
        // Lesend: Besitzer ODER Empfänger einer Freigabe (Recipient braucht das PGN zum Trainieren).
        // ZUERST prüfen, dann laden: sonst las jede Anfrage auf eine FREMDE Id den ganzen Dateibestand samt
        // ChessableOidsCache aus der DB, bevor 404 kam (Codereview N8-004). Geladen wird nur noch PgnContent.
        if (!await CanAccessAsync(repertoireId, userId))
            throw new NotFoundException("Repertoire not found.");
        var pgns = await _db.RepertoireFiles.AsNoTracking()
            .Where(f => f.RepertoireId == repertoireId && !(withoutOwnLines && f.IsOwnLines) && !(onlyOwnLines && !f.IsOwnLines)
                && (!f.IsOwnLines || f.Repertoire.UserId == userId || !f.Repertoire.OwnLinesPrivate))
            .OrderBy(f => f.IsOwnLines).ThenBy(f => f.Id)
            .Select(f => new { f.PgnContent, f.IsOwnLines, Mine = f.Repertoire.UserId == userId })
            .ToListAsync();

        // Ausgeblendete Altlasten (RepertoirePgnCleanup) nie ausliefern — gleich gefiltert und in derselben
        // Reihenfolge (File.Id, eigene zuletzt) wie RepertoireLineSource, damit gameIndex zwischen Server und Client dieselbe Linie meint.
        return string.Join("\n\n", pgns.Select(f =>
        {
            var pgn = RepertoirePgnCleanup.WithoutHidden(f.PgnContent);
            if (!tagOwn || !f.Mine) return DirectLines.WithoutTag(pgn);
            return f.IsOwnLines ? OwnGameStart.Replace(pgn, "$0\n" + OwnLineTag) : pgn;
        }));
    }

    /// <summary>
    /// Liste der Repertoires fuer einen Extension-Client. <paramref name="kind"/> filtert auf
    /// eine Kategorie (z. B. <see cref="RepertoireKind.Opening"/>); <c>null</c> = alle Kinds.
    /// </summary>
    public async Task<List<ExtensionRepertoireDto>> GetExtensionListAsync(int userId, RepertoireKind? kind = null, bool all = false)
    {
        var q = _db.Repertoires.Where(r => r.UserId == userId && (all || r.UseForExtension));
        if (kind.HasValue)
            q = q.Where(r => r.Kind == kind.Value);
        return await q
            .Select(r => new ExtensionRepertoireDto
            {
                Id = r.Id,
                Name = r.Name,
                FileCount = r.Files.Count,
                Kind = r.Kind,
                TotalSizeBytes = r.Files.Sum(f => f.FileSize),
                ChessableCourseId = r.ChessableCourseId,
                UseForExtension = r.UseForExtension,
            })
            .ToListAsync();
    }

    /// <summary>Ids der eigenen Repertoires, die auf dem Chessable-Kurs <paramref name="bid"/> beruhen (<c>ChessableCourseId</c>) —
    /// vor und nach einem Browser-Import verglichen, um ein NEU angelegtes zu erkennen (1.179.0).</summary>
    public async Task<HashSet<int>> ChessableRepertoireIdsAsync(int userId, string bid, CancellationToken ct = default)
        => (await _db.Repertoires.AsNoTracking().Where(r => r.UserId == userId && r.ChessableCourseId == bid)
            .Select(r => r.Id).ToListAsync(ct)).ToHashSet();

    /// <summary>
    /// RepCheck „Neue Repertoires automatisch für die Prüfung verwenden" (1.179.0): markiert die eben NEU angelegten Repertoires
    /// <paramref name="ids"/> für die Erweiterung — nur eigene, nur Eröffnungs-Repertoires, nur wenn noch aus — und verwirft das
    /// Positions-Set. Liefert die Zahl der umgeschalteten.
    /// </summary>
    public async Task<int> MarkNewForExtensionAsync(int userId, IEnumerable<int> ids, CancellationToken ct = default)
    {
        var list = ids.Distinct().ToList();
        if (list.Count == 0) return 0;
        var reps = await _db.Repertoires
            .Where(r => r.UserId == userId && list.Contains(r.Id) && r.Kind == RepertoireKind.Opening && !r.UseForExtension)
            .ToListAsync(ct);
        foreach (var r in reps) r.UseForExtension = r.UseForPreparation = true;   // frisch angelegt: beides zusammen, wie beim Anlegen von Hand
        if (reps.Count == 0) return 0;
        await _db.SaveChangesAsync(ct);
        _analyzeCache.Invalidate(userId);
        return reps.Count;
    }
}
