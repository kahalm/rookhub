using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Aufgabenblätter: die Zwischenablage (Sammelkorb) und die benannten Blätter eines Nutzers.
///
/// <para>Stellungen werden beim Senden AUSGESCHRIEBEN (FEN + Ausrichtung) statt verlinkt — ein Blatt
/// ist damit ein fester Ausdruck-Entwurf, den ein Neuimport des Kurses nicht mehr verändert. Die
/// Herkunft (Quelle/ID/Buch) bleibt nur als Vermerk erhalten.</para>
/// </summary>
public class WorksheetService
{
    /// <summary>Obergrenze je Blatt (40 volle Seiten à 6 Diagramme) — hält Druckansicht und Antwort klein.</summary>
    public const int MaxItemsPerSheet = 240;

    /// <summary>Erlaubte Dichten (Diagramme je A4-Seite).</summary>
    public static readonly int[] AllowedPerPage = { 1, 2, 4, 6, 8, 9, 12, 16 };

    /// <summary>Wählbare Brett-Themen (Frontend `WORKSHEET_BOARD_THEMES`): zwei Schwarzweiß-Druckvarianten
    /// und die flachen App-Themen.</summary>
    public static readonly string[] AllowedBoardThemes = { "bw", "bwgray", "brown", "blue", "green", "gray", "wood" };

    /// <summary>Höchstens so viele Mitbearbeiter je Blatt.</summary>
    public const int MaxCollaborators = 50;

    private readonly AppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly FriendService _friends;

    public WorksheetService(AppDbContext db, NotificationService notifications, FriendService friends)
    {
        _db = db;
        _notifications = notifications;
        _friends = friends;
    }

    /// <summary>Die eine Zwischenablage des Nutzers; legt sie beim ersten Zugriff an.</summary>
    public async Task<Worksheet> GetOrCreateClipboardAsync(int userId)
    {
        var clip = await _db.Worksheets.FirstOrDefaultAsync(w => w.UserId == userId && w.IsClipboard);
        if (clip != null) return clip;

        clip = new Worksheet { UserId = userId, IsClipboard = true, Name = string.Empty };
        _db.Worksheets.Add(clip);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            // Zwei parallele Tabs haben gleichzeitig gesendet → die zuerst angelegte Ablage gewinnt.
            _db.Entry(clip).State = EntityState.Detached;
            var winner = await _db.Worksheets.FirstOrDefaultAsync(w => w.UserId == userId && w.IsClipboard);
            if (winner == null) throw;   // kein Rennen, sondern ein echter Schreibfehler
            clip = winner;
        }
        return clip;
    }

    /// <summary>Übersicht: Zwischenablage zuerst, danach die benannten Blätter (zuletzt geändert zuerst).</summary>
    public async Task<List<WorksheetSummaryDto>> ListAsync(int userId)
    {
        // Themen kommen als CSV aus der Spalte und werden ERST NACH dem Laden zerlegt — `ParseThemes`
        // ist C# und ließe sich nicht in SQL übersetzen.
        // Eigene Blätter zuerst (Zwischenablage voran), danach die mit mir zum Mitbearbeiten geteilten (1.144.0).
        var raw = await Accessible(userId)
            .OrderByDescending(w => w.UserId == userId)
            .ThenByDescending(w => w.IsClipboard)
            .ThenByDescending(w => w.UpdatedAt)
            .Select(w => new
            {
                w.Id, w.UserId, w.Name, w.IsClipboard, w.PerPage, w.BoardTheme, w.Description, w.Themes, w.ShareToken,
                w.AllWhiteToMove, w.CreatedAt, w.UpdatedAt, w.Version,
                ItemCount = w.Items.Count,
                CollaboratorCount = w.Collaborators.Count,
                OwnerUsername = w.User.Username,
                OwnerDisplayName = w.User.Profile != null ? w.User.Profile.DisplayName : null,
            })
            .ToListAsync();

        var rows = raw.Select(w => new WorksheetSummaryDto
        {
            Id = w.Id,
            Name = w.Name,
            IsClipboard = w.IsClipboard,
            PerPage = w.PerPage,
            BoardTheme = w.BoardTheme,
            // Die Notiz ist nur für den Besitzer — Mitbearbeiter sehen sie nicht.
            Description = w.UserId == userId ? w.Description : null,
            ItemCount = w.ItemCount,
            Themes = ParseThemes(w.Themes),
            ShareToken = w.ShareToken,
            AllWhiteToMove = w.AllWhiteToMove,
            CreatedAt = w.CreatedAt,
            UpdatedAt = w.UpdatedAt,
            IsOwner = w.UserId == userId,
            OwnerName = w.UserId == userId ? null : (string.IsNullOrWhiteSpace(w.OwnerDisplayName) ? w.OwnerUsername : w.OwnerDisplayName),
            CollaboratorCount = w.CollaboratorCount,
            Version = w.Version,
        }).ToList();

        // Ohne Zwischenablage wirkt die Übersicht leer, obwohl es sie immer gibt → anlegen und voranstellen.
        if (!rows.Any(r => r.IsClipboard))
        {
            var clip = await GetOrCreateClipboardAsync(userId);
            rows.Insert(0, new WorksheetSummaryDto
            {
                Id = clip.Id, Name = clip.Name, IsClipboard = true, PerPage = clip.PerPage, BoardTheme = clip.BoardTheme,
                ItemCount = 0, CreatedAt = clip.CreatedAt, UpdatedAt = clip.UpdatedAt,
            });
        }
        return rows;
    }

    /// <summary>Ein Blatt samt Stellungen; <c>null</c>, wenn es dem Nutzer weder gehört noch mit ihm geteilt ist.</summary>
    public async Task<WorksheetDto?> GetAsync(int userId, int id)
    {
        var sheet = await LoadAsync(userId, id);
        return sheet == null ? null : await ToDtoAsync(sheet, userId);
    }

    /// <summary>Die Zwischenablage samt Stellungen (legt sie bei Bedarf an).</summary>
    public async Task<WorksheetDto> GetClipboardAsync(int userId)
    {
        var clip = await GetOrCreateClipboardAsync(userId);
        return await GetAsync(userId, clip.Id) ?? ToDto(clip, userId);
    }

    /// <summary>Leeres benanntes Blatt anlegen — gleich GETEILT (Nutzerwunsch 02.12.2026: Teilen ist
    /// Standard, damit der QR-Code schon auf dem ersten Ausdruck steht; abschalten geht weiter).</summary>
    public async Task<WorksheetDto> CreateAsync(int userId, string name, int? perPage, string? description = null)
    {
        var now = DateTime.UtcNow;
        var sheet = new Worksheet
        {
            UserId = userId,
            Name = CleanName(name),
            PerPage = NormalizePerPage(perPage),
            ShareToken = await NewUniqueTokenAsync(),
            SharedAt = now,
            Description = CleanDescription(description),
        };
        _db.Worksheets.Add(sheet);
        await _db.SaveChangesAsync();
        return ToDto(sheet, userId);
    }

    /// <summary>
    /// „Als Aufgabenblatt speichern": die Stellungen der Zwischenablage WANDERN in ein neues benanntes
    /// Blatt — danach ist die Ablage leer und frei fürs nächste Blatt.
    /// </summary>
    public Task<WorksheetDto?> SaveClipboardAsAsync(int userId, string name, int? perPage) => RetryAsync<WorksheetDto?>(async () =>
    {
        var clip = await LoadOwnAsync(userId, (await GetOrCreateClipboardAsync(userId)).Id);
        if (clip == null || clip.Items.Count == 0) return null;

        var sheet = new Worksheet
        {
            UserId = userId,
            Name = CleanName(name),
            PerPage = NormalizePerPage(perPage ?? clip.PerPage),
            BoardTheme = clip.BoardTheme,   // das in der Ablage gewählte Brett wandert mit
            AllWhiteToMove = clip.AllWhiteToMove,
            ShareToken = await NewUniqueTokenAsync(),   // benannte Blätter sind standardmäßig geteilt
            SharedAt = DateTime.UtcNow,
        };
        _db.Worksheets.Add(sheet);

        var order = 0;
        foreach (var item in clip.Items.OrderBy(i => i.SortOrder).ThenBy(i => i.Id).ToList())
        {
            item.Worksheet = sheet;
            item.SortOrder = order++;
        }
        Touch(clip);
        await _db.SaveChangesAsync();

        return await GetAsync(userId, sheet.Id);
    });

    /// <summary>Umbenennen und/oder Dichte ändern. Die Zwischenablage behält ihren (leeren) Namen.</summary>
    public Task<WorksheetDto?> UpdateAsync(int userId, int id, UpdateWorksheetDto dto) => RetryAsync<WorksheetDto?>(async () =>
    {
        var sheet = await LoadAsync(userId, id);
        if (sheet == null) return null;
        CheckBase(sheet, dto.BaseVersion);

        if (dto.Name != null && !sheet.IsClipboard) sheet.Name = CleanName(dto.Name);
        if (dto.PerPage.HasValue) sheet.PerPage = NormalizePerPage(dto.PerPage);
        if (dto.Themes != null) sheet.Themes = string.Join(',', NormalizeThemes(dto.Themes));
        if (dto.BoardTheme != null && AllowedBoardThemes.Contains(dto.BoardTheme)) sheet.BoardTheme = dto.BoardTheme;
        if (dto.Description != null && sheet.UserId == userId) sheet.Description = CleanDescription(dto.Description);
        if (dto.AllWhiteToMove.HasValue) sheet.AllWhiteToMove = dto.AllWhiteToMove.Value;
        if (dto.InfoLinesEnabled.HasValue)
            foreach (var info in sheet.Items.Where(i => i.IsInfoLine)) info.IsDisabled = !dto.InfoLinesEnabled.Value;
        Touch(sheet);
        await _db.SaveChangesAsync();
        return await ToDtoAsync(sheet, userId);
    });

    /// <summary>Blatt löschen — nur der Besitzer (ein Mitbearbeiter bekommt 403; er kann das Blatt verlassen).
    /// Die Zwischenablage wird nur GELEERT (sie gehört zum Nutzer, nicht zum Blatt).</summary>
    public Task<bool> DeleteAsync(int userId, int id) => RetryAsync<bool>(async () =>
    {
        var sheet = await LoadAsync(userId, id);
        if (sheet == null) return false;
        if (sheet.UserId != userId) throw new ForbiddenException(OwnerOnlyMessage);

        if (sheet.IsClipboard)
        {
            _db.WorksheetItems.RemoveRange(sheet.Items);
            Touch(sheet);
        }
        else
        {
            _db.Worksheets.Remove(sheet);
        }
        await _db.SaveChangesAsync();
        return true;
    });

    /// <summary>Alle Stellungen eines Blatts entfernen (das Blatt selbst bleibt).</summary>
    public Task<WorksheetDto?> ClearAsync(int userId, int id, int? baseVersion = null) => RetryAsync<WorksheetDto?>(async () =>
    {
        var sheet = await LoadAsync(userId, id);
        if (sheet == null) return null;
        CheckBase(sheet, baseVersion);

        _db.WorksheetItems.RemoveRange(sheet.Items);
        sheet.Items.Clear();
        Touch(sheet);
        await _db.SaveChangesAsync();
        return await ToDtoAsync(sheet, userId);
    });

    /// <summary>
    /// „An Aufgabenblatt senden": Stellungen anhängen. <paramref name="worksheetId"/> <c>null</c>/<c>0</c>
    /// zielt auf die Zwischenablage. Schon vorhandene Stellungen (gleiche FEN + Ausrichtung) werden
    /// übersprungen, damit zweimal Senden nicht doppelt druckt.
    /// </summary>
    public Task<AddWorksheetItemsResultDto?> AddItemsAsync(int userId, int? worksheetId, List<NewWorksheetItemDto> items) => RetryAsync<AddWorksheetItemsResultDto?>(async () =>
    {
        var target = worksheetId is null or 0
            ? await GetOrCreateClipboardAsync(userId)
            : await Accessible(userId).FirstOrDefaultAsync(w => w.Id == worksheetId);
        if (target == null) return null;

        var existing = await _db.WorksheetItems
            .Where(i => i.WorksheetId == target.Id)
            .Select(i => new { i.Fen, i.Orientation, i.SortOrder })
            .ToListAsync();

        var seen = existing.Select(e => Key(e.Fen, e.Orientation)).ToHashSet();
        var order = existing.Count == 0 ? 0 : existing.Max(e => e.SortOrder) + 1;
        var count = existing.Count;

        var result = new AddWorksheetItemsResultDto
        {
            WorksheetId = target.Id, Name = target.Name, IsClipboard = target.IsClipboard,
        };

        foreach (var dto in items)
        {
            var fen = (dto.Fen ?? string.Empty).Trim();
            if (!IsPlausibleFen(fen)) { result.Skipped++; continue; }

            var orientation = NormalizeOrientation(dto.Orientation);
            if (!seen.Add(Key(fen, orientation))) { result.Skipped++; continue; }
            if (count >= MaxItemsPerSheet) { result.Full = true; break; }

            _db.WorksheetItems.Add(new WorksheetItem
            {
                WorksheetId = target.Id,
                SortOrder = order++,
                Fen = fen,
                Orientation = orientation,
                Heading = Clean(dto.Heading, 200),
                Text = Clean(dto.Text, 2000),
                SolutionMoves = CleanUciMoves(dto.SolutionMoves),
                SourceThemes = CleanSourceThemes(dto.SourceThemes),
                Source = dto.Source,
                SourceId = dto.SourceId,
                BookId = dto.BookId,
                IsInfoLine = dto.IsInfoLine,
                IsDisabled = dto.IsInfoLine,   // Info-Linien standardmäßig aus (Wunsch 02.12.2026)
            });
            result.Added++;
            count++;
        }

        Touch(target);
        await _db.SaveChangesAsync();
        result.Total = count;
        result.Version = target.Version;
        return result;
    });

    /// <summary>Überschrift/Begleittext/Ausrichtung einer Aufgabe ändern (nur gesetzte Felder wirken).</summary>
    public Task<WorksheetItemUpdateResultDto?> UpdateItemAsync(int userId, int id, int itemId, UpdateWorksheetItemDto dto) => RetryAsync<WorksheetItemUpdateResultDto?>(async () =>
    {
        var item = await FindItemAsync(userId, id, itemId);
        if (item == null) return null;
        CheckBase(item.Worksheet, dto.BaseVersion);

        if (dto.Heading != null) item.Heading = Clean(dto.Heading, 200);
        if (dto.Text != null) item.Text = Clean(dto.Text, 2000);
        if (dto.Orientation != null) item.Orientation = NormalizeOrientation(dto.Orientation);
        if (dto.IsDisabled.HasValue) item.IsDisabled = dto.IsDisabled.Value;
        Touch(item.Worksheet);
        await _db.SaveChangesAsync();
        return ToUpdateResult(item);
    });

    /// <summary>Eine Aufgabe vom Blatt nehmen.</summary>
    public Task<bool> DeleteItemAsync(int userId, int id, int itemId) => RetryAsync<bool>(async () =>
    {
        var item = await FindItemAsync(userId, id, itemId);
        if (item == null) return false;

        _db.WorksheetItems.Remove(item);
        Touch(item.Worksheet);
        await _db.SaveChangesAsync();
        return true;
    });

    /// <summary>
    /// Neue Reihenfolge setzen. Übergeben werden die Item-IDs in Wunsch-Abfolge; unbekannte IDs
    /// werden ignoriert, nicht genannte Aufgaben hängen sich hinten an (eine halbe Liste vom Client
    /// darf keine Stellung verschwinden lassen).
    /// </summary>
    public Task<WorksheetDto?> ReorderAsync(int userId, int id, List<int> itemIds, int? baseVersion = null) => RetryAsync<WorksheetDto?>(async () =>
    {
        var sheet = await LoadAsync(userId, id);
        if (sheet == null) return null;
        CheckBase(sheet, baseVersion);

        var byId = sheet.Items.ToDictionary(i => i.Id);
        var order = 0;
        foreach (var itemId in itemIds.Distinct())
            if (byId.Remove(itemId, out var item)) item.SortOrder = order++;
        foreach (var rest in byId.Values.OrderBy(i => i.SortOrder).ThenBy(i => i.Id))
            rest.SortOrder = order++;

        Touch(sheet);
        await _db.SaveChangesAsync();
        return await ToDtoAsync(sheet, userId);
    });

    // ===== Teilen =====

    /// <summary>
    /// Öffentlichen Link einschalten (idempotent: ein vorhandener bleibt, damit gedruckte QR-Codes
    /// gültig bleiben). Die Zwischenablage teilt man nicht — sie ist Arbeitsfläche, ihr Inhalt
    /// wechselt ständig; ein Link darauf zeigte morgen etwas anderes.
    /// </summary>
    public Task<string?> ShareAsync(int userId, int id) => RetryAsync<string?>(async () =>
    {
        var sheet = await LoadOwnAsync(userId, id);
        if (sheet == null || sheet.IsClipboard) return null;

        if (string.IsNullOrEmpty(sheet.ShareToken))
        {
            sheet.ShareToken = await NewUniqueTokenAsync();
            sheet.SharedAt = DateTime.UtcNow;
            Touch(sheet);
            await _db.SaveChangesAsync();
        }
        return sheet.ShareToken;
    });

    /// <summary>Link abschalten. Ein späteres Teilen erzeugt ein NEUES Token — gedruckte QR-Codes
    /// laufen danach ins Leere, und genau dafür ist das Abschalten da.</summary>
    public Task<bool> UnshareAsync(int userId, int id) => RetryAsync<bool>(async () =>
    {
        var sheet = await LoadOwnAsync(userId, id);
        if (sheet == null) return false;

        sheet.ShareToken = null;
        sheet.SharedAt = null;
        Touch(sheet);
        await _db.SaveChangesAsync();
        return true;
    });

    /// <summary>Das geteilte Blatt hinter dem Link (ohne Anmeldung); <c>null</c> bei unbekanntem Token.</summary>
    public async Task<SharedWorksheetDto?> GetSharedAsync(string token)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;

        var sheet = await _db.Worksheets
            .Include(w => w.Items)
            .FirstOrDefaultAsync(w => w.ShareToken == token);
        if (sheet == null) return null;

        return new SharedWorksheetDto
        {
            Name = sheet.Name,
            BoardTheme = sheet.BoardTheme,
            AllWhiteToMove = sheet.AllWhiteToMove,
            // Ausgeschaltete Aufgaben (u. a. Info-Linien) stehen nur in der Bearbeitung, nicht hinter dem Link.
            Items = sheet.Items.Where(i => !i.IsDisabled).OrderBy(i => i.SortOrder).ThenBy(i => i.Id).Select(i => new SharedWorksheetItemDto
            {
                Fen = i.Fen,
                Orientation = i.Orientation,
                Heading = i.Heading,
                Text = i.Text,
                SolutionMoves = i.SolutionMoves,
            }).ToList(),
        };
    }

    // ===== Mitbearbeiter (1.144.0) =====

    /// <summary>Die Mitbearbeiter eines Blatts (sehen dürfen Besitzer und Mitbearbeiter); <c>null</c> = kein Zugriff.</summary>
    public async Task<List<WorksheetCollaboratorDto>?> GetCollaboratorsAsync(int userId, int id)
    {
        if (!await Accessible(userId).AnyAsync(w => w.Id == id)) return null;
        return await _db.WorksheetCollaborators
            .Where(c => c.WorksheetId == id)
            .OrderBy(c => c.AddedAt)
            .Select(c => new WorksheetCollaboratorDto
            {
                UserId = c.UserId,
                Username = c.User.Username,
                DisplayName = c.User.Profile != null ? c.User.Profile.DisplayName : null,
                SharedAt = c.AddedAt,
            })
            .ToListAsync();
    }

    /// <summary>
    /// Mitbearbeiter hinzufügen — nur der Besitzer, nur benannte Blätter, BELIEBIGE RookHub-Nutzer (nicht nur Freunde:
    /// ein Trainer teilt mit Kollegen). Idempotent (schon dabei → <c>duplicate</c>, man selbst → <c>self</c>, unbekannt
    /// oder gelöscht → <c>not_found</c>); jeder neue bekommt eine Glocke mit Link aufs Blatt.
    /// </summary>
    public async Task<AddWorksheetCollaboratorsResultDto?> AddCollaboratorsAsync(int userId, int id, List<int> userIds)
    {
        var sheet = await LoadOwnAsync(userId, id);
        if (sheet == null) return null;
        if (sheet.IsClipboard)
            throw new DomainValidationException("The clipboard cannot be shared — save it as a worksheet first.");
        var sheetName = sheet.Name;

        var candidates = userIds.Distinct().ToList();
        var deleted = (await _db.AppUsers.Where(u => candidates.Contains(u.Id) && u.DeletedAt != null)
            .Select(u => u.Id).ToListAsync()).ToHashSet();
        var present = await _db.WorksheetCollaborators.Where(c => c.WorksheetId == id).Select(c => c.UserId).ToListAsync();
        var fresh = candidates.Count(u => u != userId && !deleted.Contains(u) && !present.Contains(u));
        if (present.Count + fresh > MaxCollaborators)
            throw new DomainValidationException($"At most {MaxCollaborators} people can edit a worksheet.");

        var outcome = await ShareServiceBatch.ShareAsync(_db, _friends, userId,
            candidates.Where(u => !deleted.Contains(u)).ToList(),
            isAdmin: true,   // „isAdmin“ = auch an Nicht-Freunde: beim Blatt ausdrücklich gewollt (Wunsch 11.12.2026)
            loadAlreadySharedAsync: async ids => (await _db.WorksheetCollaborators
                .Where(c => c.WorksheetId == id && ids.Contains(c.UserId))
                .Select(c => c.UserId).ToListAsync()).ToHashSet(),
            addShare: uid => _db.WorksheetCollaborators.Add(new WorksheetCollaborator { WorksheetId = id, UserId = uid }),
            onSharedAsync: async added =>
            {
                var owner = await _db.AppUsers.Where(u => u.Id == userId)
                    .Select(u => new { u.Username, Display = u.Profile != null ? u.Profile.DisplayName : null })
                    .FirstAsync();
                await _notifications.CreateManyAsync(added, NotificationType.WorksheetShared, new Dictionary<string, string>
                {
                    ["username"] = string.IsNullOrWhiteSpace(owner.Display) ? owner.Username : owner.Display!,
                    ["sheetName"] = sheetName,
                }, $"/worksheets/{id}");
            });

        var result = new AddWorksheetCollaboratorsResultDto
        {
            Shared = outcome.Shared,
            Skipped = outcome.Skipped.Select(s => new WorksheetCollaboratorSkipDto { UserId = s.UserId, Reason = s.Reason }).ToList(),
        };
        result.Skipped.AddRange(deleted.Select(d => new WorksheetCollaboratorSkipDto { UserId = d, Reason = "not_found" }));
        return result;
    }

    /// <summary>
    /// Mitbearbeiter entfernen: der Besitzer jeden, ein Mitbearbeiter nur sich selbst („Blatt verlassen“).
    /// <c>false</c> = Blatt nicht sichtbar; idempotent, wenn der Nutzer gar nicht dabei war.
    /// </summary>
    public async Task<bool> RemoveCollaboratorAsync(int userId, int id, int collaboratorUserId)
    {
        var sheet = await Accessible(userId).FirstOrDefaultAsync(w => w.Id == id);
        if (sheet == null) return false;
        if (sheet.UserId != userId && collaboratorUserId != userId) throw new ForbiddenException(OwnerOnlyMessage);

        var row = await _db.WorksheetCollaborators.FirstOrDefaultAsync(c => c.WorksheetId == id && c.UserId == collaboratorUserId);
        if (row == null) return true;
        _db.WorksheetCollaborators.Remove(row);
        await _db.SaveChangesAsync();
        return true;
    }

    private const string OwnerOnlyMessage = "Only the owner of this worksheet can do that.";

    private Task<string> NewUniqueTokenAsync()
        => ShareTokens.NewUniqueAsync(t => _db.Worksheets.AnyAsync(w => w.ShareToken == t));

    // ===== intern =====

    /// <summary>Blätter, die der Nutzer sehen und bearbeiten darf: eigene und die mit ihm geteilten (1.144.0).</summary>
    private IQueryable<Worksheet> Accessible(int userId)
        => _db.Worksheets.Where(w => w.UserId == userId || w.Collaborators.Any(c => c.UserId == userId));

    private Task<Worksheet?> LoadAsync(int userId, int id)
        => Accessible(userId).Include(w => w.Items).FirstOrDefaultAsync(w => w.Id == id);

    /// <summary>Eigenes Blatt; <c>null</c> = nicht sichtbar (404), Mitbearbeiter → 403 (Besitzer-Aktion).</summary>
    private async Task<Worksheet?> LoadOwnAsync(int userId, int id)
    {
        var sheet = await LoadAsync(userId, id);
        if (sheet != null && sheet.UserId != userId) throw new ForbiddenException(OwnerOnlyMessage);
        return sheet;
    }

    private async Task<WorksheetItem?> FindItemAsync(int userId, int id, int itemId)
        => await _db.WorksheetItems
            .Include(i => i.Worksheet)
            .FirstOrDefaultAsync(i => i.Id == itemId && i.WorksheetId == id
                && (i.Worksheet.UserId == userId || i.Worksheet.Collaborators.Any(c => c.UserId == userId)));

    /// <summary>Jede Änderung: Zeitstempel und Änderungszähler weiter.</summary>
    private static void Touch(Worksheet sheet)
    {
        sheet.UpdatedAt = DateTime.UtcNow;
        sheet.Version++;
    }

    /// <summary>
    /// Schutz vor stillem Überschreiben: hat der Client einen Stand mitgeschickt und ein Mitbearbeiter inzwischen
    /// geändert, gilt die Änderung nicht (409 <c>worksheet_conflict</c>; der Client lädt neu).
    /// </summary>
    private static void CheckBase(Worksheet sheet, int? baseVersion)
    {
        if (baseVersion.HasValue && baseVersion.Value != sheet.Version)
            throw Conflict();
    }

    /// <summary>So oft wird eine Änderung insgesamt versucht, wenn jemand anderes gleichzeitig speichert.</summary>
    private const int MaxSaveAttempts = 4;

    /// <summary>
    /// Lädt, ändert und speichert ein Blatt. Hat inzwischen jemand anderes gespeichert (<see cref="Worksheet.Version"/> ist das
    /// Nebenläufigkeits-Kennzeichen), läuft <paramref name="change"/> auf dem neuen Stand noch einmal — mit <c>baseVersion</c>
    /// meldet <see cref="CheckBase"/> dann den Konflikt, ohne bleiben beide Änderungen erhalten.
    /// </summary>
    private async Task<T> RetryAsync<T>(Func<Task<T>> change)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { return await change(); }
            catch (DbUpdateConcurrencyException)
            {
                _db.ChangeTracker.Clear();
                if (attempt >= MaxSaveAttempts) throw Conflict();
            }
        }
    }

    private static ConflictException Conflict() =>
        new("Someone else changed this worksheet in the meantime. It has been reloaded — please check and try again.")
        { Code = ApiErrorCodes.WorksheetConflict };

    private static string Key(string fen, string orientation) => fen + '|' + orientation;

    /// <summary>Erlaubte Dichte erzwingen (2/4/6); alles andere fällt auf 6 zurück.</summary>
    public static int NormalizePerPage(int? perPage)
        => perPage.HasValue && AllowedPerPage.Contains(perPage.Value) ? perPage.Value : 6;

    private static string NormalizeOrientation(string? orientation)
        => string.Equals(orientation?.Trim(), "black", StringComparison.OrdinalIgnoreCase) ? "black" : "white";

    /// <summary>Leer/Leerraum = keine Beschreibung; sonst getrimmt und auf 2000 Zeichen gekürzt.</summary>
    private static string? CleanDescription(string? text)
    {
        var cleaned = (text ?? string.Empty).Trim();
        if (cleaned.Length == 0) return null;
        return cleaned.Length > 2000 ? cleaned[..2000] : cleaned;
    }

    private static string CleanName(string name)
    {
        var cleaned = (name ?? string.Empty).Trim();
        return cleaned.Length > 120 ? cleaned[..120] : cleaned;
    }

    /// <summary>
    /// Lösungszüge säubern: nur echte UCI-Halbzüge (<c>e2e4</c>, <c>e7e8q</c>) bleiben stehen. Der
    /// Client schickt sie, also wird hier geprüft statt vertraut — was hier landet, geht später
    /// ohne Anmeldung über den geteilten Link wieder hinaus.
    /// </summary>
    public static string CleanUciMoves(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return string.Empty;
        var moves = value.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(m => UciMove.IsMatch(m))
            .ToList();

        var joined = string.Join(' ', moves);
        if (joined.Length <= 1000) return joined;

        // Deckel der Spalte: lieber die Lösung hinten kappen als den Satz abschneiden.
        while (moves.Count > 0 && string.Join(' ', moves).Length > 1000) moves.RemoveAt(moves.Count - 1);
        return string.Join(' ', moves);
    }

    private static readonly Regex UciMove = new("^[a-h][1-8][a-h][1-8][qrbnQRBN]?$", RegexOptions.Compiled);

    /// <summary>
    /// Themen säubern: getrimmt, ohne Kommas (die trennen die Spalte), höchstens 40 Zeichen je
    /// Thema und 12 Themen je Blatt, dedupliziert OHNE Rücksicht auf Groß-/Kleinschreibung (die
    /// erste Schreibweise gewinnt — „Gabel" und „gabel" sind dasselbe Fach).
    /// </summary>
    public static List<string> NormalizeThemes(IEnumerable<string>? themes)
    {
        var result = new List<string>();
        foreach (var raw in themes ?? Enumerable.Empty<string>())
        {
            var theme = (raw ?? string.Empty).Replace(',', ' ').Trim();
            if (theme.Length == 0) continue;
            if (theme.Length > 40) theme = theme[..40].Trim();
            if (result.Any(t => string.Equals(t, theme, StringComparison.OrdinalIgnoreCase))) continue;
            result.Add(theme);
            if (result.Count >= 12) break;
        }
        return result;
    }

    /// <summary>Themen-CSV → Liste (leer bleibt leer; anders als beim Kurs gibt es keinen Default).</summary>
    public static List<string> ParseThemes(string? csv)
        => string.IsNullOrWhiteSpace(csv)
            ? new List<string>()
            : NormalizeThemes(csv.Split(',', StringSplitOptions.RemoveEmptyEntries));

    /// <summary>Quellthemen des Puzzles (leerzeichengetrennt) auf die Spaltenbreite bringen.</summary>
    private static string CleanSourceThemes(string? value)
    {
        var cleaned = string.Join(' ', (value ?? string.Empty)
            .Split(new[] { ' ', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        if (cleaned.Length <= 200) return cleaned;

        // Auf der Spaltenbreite kappen, aber am Wortende — ein halbes Thema schlägt niemand vor.
        var cut = cleaned.LastIndexOf(' ', 199);
        return cut > 0 ? cleaned[..cut] : cleaned[..200];
    }

    private static string Clean(string? value, int max)
    {
        var cleaned = (value ?? string.Empty).Trim();
        return cleaned.Length > max ? cleaned[..max] : cleaned;
    }

    /// <summary>
    /// Grobprüfung der FEN: acht durch <c>/</c> getrennte Reihen und eine Zugpartei. BEWUSST ohne
    /// Legalitätsprüfung — Kurse enthalten Muster-Diagramme mit absichtlich illegalen Stellungen
    /// (zwei Könige zu wenig o. ä.), und die sollen aufs Blatt dürfen.
    /// </summary>
    public static bool IsPlausibleFen(string fen)
    {
        if (string.IsNullOrWhiteSpace(fen) || fen.Length > 120) return false;
        var parts = fen.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2) return false;
        if (parts[0].Split('/').Length != 8) return false;
        return parts[1] is "w" or "b";
    }

    /// <summary>Blatt-DTO samt Besitzername und Mitbearbeiterzahl (eine kleine Abfrage).</summary>
    private async Task<WorksheetDto> ToDtoAsync(Worksheet sheet, int userId)
    {
        var dto = ToDto(sheet, userId);
        dto.CollaboratorCount = await _db.WorksheetCollaborators.CountAsync(c => c.WorksheetId == sheet.Id);
        if (!dto.IsOwner)
            dto.OwnerName = await _db.AppUsers.Where(u => u.Id == sheet.UserId)
                .Select(u => u.Profile != null && u.Profile.DisplayName != null && u.Profile.DisplayName != "" ? u.Profile.DisplayName : u.Username)
                .FirstOrDefaultAsync();
        return dto;
    }

    private static WorksheetDto ToDto(Worksheet sheet, int userId) => new()
    {
        Id = sheet.Id,
        Name = sheet.Name,
        IsClipboard = sheet.IsClipboard,
        PerPage = sheet.PerPage,
        BoardTheme = sheet.BoardTheme,
        // Die Notiz ist nur für den Besitzer — Mitbearbeiter sehen sie nicht.
        Description = sheet.UserId == userId ? sheet.Description : null,
        IsOwner = sheet.UserId == userId,
        Version = sheet.Version,
        ItemCount = sheet.Items.Count,
        Themes = ParseThemes(sheet.Themes),
        ShareToken = sheet.ShareToken,
        AllWhiteToMove = sheet.AllWhiteToMove,
        CreatedAt = sheet.CreatedAt,
        UpdatedAt = sheet.UpdatedAt,
        Items = sheet.Items.OrderBy(i => i.SortOrder).ThenBy(i => i.Id).Select(ToDto).ToList(),
    };

    private static WorksheetItemUpdateResultDto ToUpdateResult(WorksheetItem item)
    {
        var dto = new WorksheetItemUpdateResultDto { SheetVersion = item.Worksheet.Version };
        Fill(dto, item);
        return dto;
    }

    private static void Fill(WorksheetItemDto dto, WorksheetItem item)
    {
        var src = ToDto(item);
        dto.Id = src.Id; dto.SortOrder = src.SortOrder; dto.Fen = src.Fen; dto.Orientation = src.Orientation;
        dto.Heading = src.Heading; dto.Text = src.Text; dto.SolutionMoves = src.SolutionMoves; dto.SourceThemes = src.SourceThemes;
        dto.Source = src.Source; dto.SourceId = src.SourceId; dto.BookId = src.BookId; dto.IsInfoLine = src.IsInfoLine;
        dto.IsDisabled = src.IsDisabled;
    }

    private static WorksheetItemDto ToDto(WorksheetItem item) => new()
    {
        Id = item.Id,
        SortOrder = item.SortOrder,
        Fen = item.Fen,
        Orientation = item.Orientation,
        Heading = item.Heading,
        Text = item.Text,
        SolutionMoves = item.SolutionMoves,
        SourceThemes = item.SourceThemes,
        Source = item.Source.ToString(),
        SourceId = item.SourceId,
        BookId = item.BookId,
        IsInfoLine = item.IsInfoLine,
        IsDisabled = item.IsDisabled,
    };
}
