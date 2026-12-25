using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Services.Accounts;

/// <summary>Fehler beim Übernehmen eines Gastprofils; <see cref="Code"/> geht als <c>code</c> an RepCheck.</summary>
public sealed class GuestMergeException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

/// <summary>
/// Gastprofile der RepCheck-Erweiterung (1.171.0): RepCheck legt ohne RookHub-Konto ein anonymes Profil samt
/// Extension-Token an und importiert darüber Kurse wie ein verbundenes Konto. Verbindet der Nutzer später ein echtes
/// Konto, zieht <see cref="MergeAsync"/> alles hinüber und widerruft die Gast-Tokens.
///
/// <para><b>Vorgabe des Users (19.12.2026): kein automatisches Aufräumen und keine Limits/Kontingente für Gäste.</b>
/// Es gibt deshalb weder einen Aufräumlauf noch einen Deckel je Gast; es gelten nur die allgemeinen Schranken
/// (Rate-Limit <c>auth</c> je Adresse beim Anlegen, Größen-/Drossel-Grenzen der Endpunkte, Token-Laufzeit).</para>
/// </summary>
public partial class GuestAccountService
{
    public const string UsernamePrefix = "gast-";
    /// <summary>Nur für Tests: läuft, sobald eine Übernahme ihren Gast geprüft hat.</summary>
    internal Func<Task>? MergeEntered { get; set; }

    public const string ErrGuestTokenInvalid = "guest_token_invalid";
    public const string ErrCallerIsGuest = "guest_account";
    /// <summary>Anhang an einen umgezogenen Repertoire-Namen, der im Konto schon vergeben ist.</summary>
    public const string RenameSuffix = " (Gast)";

    private readonly AppDbContext _db;
    private readonly ApiTokenService _tokens;
    private readonly ChessableImportService _chessable;
    private readonly ExternalCourseImportService _externalCourses;
    private readonly RepertoireService _repertoires;
    private readonly ILogger<GuestAccountService> _logger;

    public GuestAccountService(AppDbContext db, ApiTokenService tokens, ChessableImportService chessable,
        ExternalCourseImportService externalCourses, RepertoireService repertoires, ILogger<GuestAccountService> logger)
    {
        _db = db;
        _tokens = tokens;
        _chessable = chessable;
        _externalCourses = externalCourses;
        _repertoires = repertoires;
        _logger = logger;
    }

    [GeneratedRegex(@"^chessable-u(\d+)-(\d{1,12})\.pgn$")]
    private static partial Regex ChessableBookFile();

    [GeneratedRegex(@"^chessable-(\d{1,12})\.pgn$")]
    private static partial Regex ChessableRepertoireFile();

    /// <summary>Normierter Browsername für den Token-Namen (nie Freitext vom Client).</summary>
    internal static string ClientLabel(string? client) => (client ?? string.Empty).Trim().ToLowerInvariant() switch
    {
        "chrome" => "Chrome",
        "firefox" => "Firefox",
        "edge" => "Edge",
        _ => "Browser",
    };

    /// <summary>Legt ein Gastprofil (ohne Passwort-Login, ohne E-Mail) und ein Extension-Token dafür an.</summary>
    public async Task<GuestCreatedDto> CreateAsync(string? client, CancellationToken ct = default, string? installId = null)
    {
        AppUser? user = null;
        for (var attempt = 0; attempt < 5 && user is null; attempt++)
        {
            var name = UsernamePrefix + Convert.ToHexString(RandomNumberGenerator.GetBytes(5)).ToLowerInvariant();
            if (await _db.AppUsers.AnyAsync(u => u.Username == name, ct)) continue;
            user = new AppUser
            {
                Username = name,
                // Zufälliges, nie herausgegebenes Passwort: der Hash ist nur Pflichtfeld. Die Anmeldung sperrt Gäste zusätzlich.
                PasswordHash = PasswordHashing.Hash(SecretTokens.NewRaw(32)),
                IsGuest = true,
                Profile = new UserProfile(),
            };
        }
        if (user is null) throw new InvalidOperationException("Could not allocate a guest name.");

        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync(ct);
        var token = await _tokens.CreateAsync(user.Id, $"RepCheck-Gast ({ClientLabel(client)})", ApiTokenService.DefaultScope, null);
        if (installId is not null)
            await ExtensionUsage.RegisterInstallAsync(_db, user.Id, installId, null, client, DateTime.UtcNow, ct);

        using (Serilog.Context.LogContext.PushProperty("LogTags", "auth,extension"))
            _logger.LogInformation("GuestAccount: created guest {UserId} {UserName}", user.Id, user.Username);

        return new GuestCreatedDto
        {
            Token = token.RawToken,
            TokenId = token.Id,
            Username = user.Username,
            Guest = true,
            ExpiresAt = token.ExpiresAt,
        };
    }

    /// <summary>
    /// Übernimmt das Gastprofil hinter <paramref name="guestRawToken"/> in das echte Konto <paramref name="targetUserId"/>:
    /// <list type="bullet">
    /// <item>Repertoires ziehen als Ganzes um (Name im Konto vergeben → Anhang „ (Gast)").</item>
    /// <item>Kollision gleicher Kurs: Kurs einer anderen Lernseite (Datei <c>&lt;quelle&gt;-&lt;kurs&gt;.pgn</c>) → der NEUERE Stand
    /// gewinnt; Chessable-Repertoire (bid) → Linien werden ans Repertoire des Kontos angehängt (dedupliziert wie der Live-Import).</item>
    /// <item>Chessable-Kursbücher (<c>chessable-u{gast}-{bid}.pgn</c>) → ihre Quelle läuft durch denselben Anhänge-Weg ins Buch
    /// <c>chessable-u{konto}-{bid}.pgn</c> (legt es an, wenn es fehlt; vorhandene Linien bleiben).</item>
    /// <item>Import-Verlauf, Trainingszeit, gemerkte Stellungen, Sitzungszüge ziehen um; getReview-Linien und schwierige Züge nur,
    /// wenn das Konto für dieselbe Linie noch nichts hat.</item>
    /// <item>Seit 1.179.0 auch gespeicherte Partien, ihre Analysen, Glocken-Abos, Benachrichtigungen und geteilte Linien
    /// (<see cref="MoveGameRowsAsync"/>).</item>
    /// </list>
    /// Danach werden alle Tokens des Gasts widerrufen und die Übernahme am Gast vermerkt. Was zusammengeführt statt umgezogen
    /// wurde, bleibt als Kopie am Gast liegen (kein Löschen, kein Aufräumen).
    /// </summary>
    public async Task<GuestMergeResultDto> MergeAsync(int targetUserId, string? guestRawToken, CancellationToken ct = default)
    {
        // Je Gast eine Übernahme zur Zeit: die zweite findet den Token danach widerrufen vor.
        var guestId = (await _tokens.FindValidAsync(guestRawToken ?? string.Empty, ct))?.UserId
            ?? throw new GuestMergeException(ErrGuestTokenInvalid, "Unknown, expired or already merged guest token.");
        return await Chessable.ChessableLiveAppend.WithAppendLockAsync($"guest-merge:{guestId}",
            () => MergeCoreAsync(targetUserId, guestRawToken, ct), ct);
    }

    private async Task<GuestMergeResultDto> MergeCoreAsync(int targetUserId, string? guestRawToken, CancellationToken ct)
    {
        var target = await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == targetUserId, ct)
            ?? throw new GuestMergeException(ErrGuestTokenInvalid, "Account not found.");
        if (target.IsGuest)
            throw new GuestMergeException(ErrCallerIsGuest, "Only a real account can take over a guest profile.");

        var token = await _tokens.FindValidAsync(guestRawToken ?? string.Empty, ct);
        var guest = token is null ? null : await _db.AppUsers.FirstOrDefaultAsync(u => u.Id == token.UserId, ct);
        if (token is null || token.Scope != ApiTokenService.DefaultScope || guest is null || !guest.IsGuest
            || guest.DeletedAt is not null || guest.GuestMergedIntoUserId is not null || guest.Id == target.Id)
            throw new GuestMergeException(ErrGuestTokenInvalid, "Unknown, expired or already merged guest token.");

        if (MergeEntered is not null) await MergeEntered();
        var result = new GuestMergeResultDto { GuestUsername = guest.Username };
        await MergeRepertoiresAsync(guest.Id, target.Id, result, ct);
        await MergeChessableBooksAsync(guest.Id, target.Id, result, ct);
        await MergeExternalCourseBooksAsync(guest.Id, target.Id, result, ct);
        // Lernstand der Kursbücher erst NACH deren Import: die Ziel-Aufgaben müssen schon existieren (1.183.0).
        result.CourseProgressMerged = await GuestCourseProgressMerger.MergeAsync(_db, guest.Id, target.Id, ct);
        result.RowsMoved = await MoveRowsAsync(guest.Id, target.Id, ct);
        result.VideosMoved = await MoveVideoLinksAsync(guest.Id, target.Id, ct);
        // Video-Listen der Kurse (1.190.0) zählen nicht als übernommene Videos.
        await UserCourseVideoListService.MoveGuestListsAsync(_db, guest.Id, target.Id, ct);
        // Trichter-Meilensteine (1.181.0) zählen nicht als übernommene Daten.
        await ExtensionUsage.MergeAsync(_db, guest.Id, target.Id, ct);

        var guestTokens = await _db.UserApiTokens.Where(t => t.UserId == guest.Id).ToListAsync(ct);
        _db.UserApiTokens.RemoveRange(guestTokens);
        guest.GuestMergedIntoUserId = target.Id;
        guest.GuestMergedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        _repertoires.InvalidateUserCaches(target.Id);

        result.Merged = true;
        using (Serilog.Context.LogContext.PushProperty("LogTags", "auth,extension"))
            _logger.LogInformation(
                "GuestAccount: merged guest {GuestId} {GuestName} into user {UserId}: {Moved} repertoires moved, {Merged} merged, {Courses} courses, {Rows} rows",
                guest.Id, guest.Username, target.Id, result.RepertoiresMoved, result.RepertoiresMerged, result.CoursesMerged, result.RowsMoved);
        return result;
    }

    /// <summary>Quelle/Kurs-Id aus einem Kursdateinamen eines <c>course-import</c> (<c>&lt;quelle&gt;-&lt;kurs&gt;.pgn</c>), sonst <c>null</c>.</summary>
    internal static (string Source, string CourseId)? ExternalCourseOf(string fileName)
    {
        if (!fileName.EndsWith(".pgn", StringComparison.Ordinal)) return null;
        var dash = fileName.IndexOf('-');
        if (dash <= 0) return null;
        var source = fileName[..dash];
        if (!ExternalCourseImportService.Sources.Contains(source)) return null;
        try { return ExternalCourseImportService.Validate(source, fileName[(dash + 1)..^4]); }
        catch (DomainValidationException) { return null; }
    }

    private async Task MergeRepertoiresAsync(int guestId, int targetId, GuestMergeResultDto result, CancellationToken ct)
    {
        var guestReps = await _db.Repertoires.Include(r => r.Files).Where(r => r.UserId == guestId).OrderBy(r => r.Id).ToListAsync(ct);
        foreach (var rep in guestReps)
        {
            // Mit eigenen Zügen zieht das Repertoire als Ganzes um: das Zusammenführen in einen Kurs ließe sie zurück
            // bzw. mischte sie in die Kursdatei.
            if (!rep.Files.Any(f => f.IsOwnLines)
                && (await TryMergeExternalCourseAsync(rep, targetId, ct) || await TryMergeChessableRepertoireAsync(rep, targetId, ct)))
            {
                result.RepertoiresMerged++;
                continue;
            }
            var names = await _db.Repertoires.Where(r => r.UserId == targetId).Select(r => r.Name).ToListAsync(ct);
            rep.Name = FreeName(rep.Name, names);
            rep.UserId = targetId;
            rep.WriteTarget = RepertoireWriteTarget.None;   // das Konto hat je Farbe schon sein eigenes Ziel
            rep.UpdatedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
            result.RepertoiresMoved++;
        }
    }

    /// <summary>Name, der im Konto noch frei ist: unverändert, sonst „ (Gast)", dann „ (Gast 2)" …</summary>
    internal static string FreeName(string name, IReadOnlyCollection<string> taken)
    {
        bool Taken(string n) => taken.Any(t => string.Equals(t, n, StringComparison.OrdinalIgnoreCase));
        if (!Taken(name)) return name;
        for (var i = 1; ; i++)
        {
            var suffix = i == 1 ? RenameSuffix : $" (Gast {i})";
            var basis = name.Length + suffix.Length > 200 ? name[..(200 - suffix.Length)] : name;
            if (!Taken(basis + suffix)) return basis + suffix;
        }
    }

    /// <summary>Kurs einer anderen Lernseite, den das Konto schon hat: der neuere Stand gewinnt. <c>true</c> = erledigt (nicht umziehen).</summary>
    private async Task<bool> TryMergeExternalCourseAsync(Repertoire rep, int targetId, CancellationToken ct)
    {
        var handled = false;
        foreach (var file in rep.Files.OrderBy(f => f.Id))
        {
            if (ExternalCourseOf(file.FileName) is not { } course) continue;
            var theirs = await _db.RepertoireFiles
                .Where(f => f.FileName == file.FileName && f.Repertoire.UserId == targetId)
                .OrderByDescending(f => f.Id)
                .Select(f => new { f.UploadedAt, f.PgnContent })
                .FirstOrDefaultAsync(ct);
            if (theirs is null) continue;   // Konto kennt den Kurs nicht → Repertoire zieht als Ganzes um
            handled = true;
            if (file.UploadedAt <= theirs.UploadedAt || theirs.PgnContent == file.PgnContent) continue;
            await _externalCourses.ImportAsync(targetId, new ExternalCourseImportInputDto
            {
                Source = course.Source, CourseId = course.CourseId, CourseName = rep.Name, Pgn = file.PgnContent ?? string.Empty,
            });
        }
        return handled;
    }

    /// <summary>Chessable-Repertoire eines Kurses, den das Konto schon als Repertoire hat: Linien anhängen. <c>true</c> = erledigt.</summary>
    private async Task<bool> TryMergeChessableRepertoireAsync(Repertoire rep, int targetId, CancellationToken ct)
    {
        var bid = rep.ChessableCourseId;
        if (string.IsNullOrEmpty(bid))
            bid = rep.Files.Select(f => ChessableRepertoireFile().Match(f.FileName)).FirstOrDefault(m => m.Success)?.Groups[1].Value;
        if (string.IsNullOrEmpty(bid)) return false;
        var fileName = ChessableImportTargets.RepertoireFileName(bid);
        var hasTarget = await _db.Repertoires.AnyAsync(r => r.UserId == targetId
            && (r.ChessableCourseId == bid || r.Files.Any(f => f.FileName == fileName)), ct);
        if (!hasTarget) return false;
        foreach (var file in rep.Files.OrderBy(f => f.Id))
        {
            if (string.IsNullOrWhiteSpace(file.PgnContent)) continue;
            await _chessable.AppendLiveAsync(targetId, bid, RepertoirePgnCleanup.WithoutHidden(file.PgnContent), rep.Name, "repertoire", ct);
        }
        return true;
    }

    private async Task MergeChessableBooksAsync(int guestId, int targetId, GuestMergeResultDto result, CancellationToken ct)
    {
        var prefix = $"chessable-u{guestId}-";
        var books = await _db.Books.Include(b => b.Source)
            .Where(b => b.OwnerUserId == guestId && b.FileName.StartsWith(prefix))
            .OrderBy(b => b.Id).ToListAsync(ct);
        foreach (var book in books)
        {
            var m = ChessableBookFile().Match(book.FileName);
            var pgn = book.Source?.SourcePgn;
            if (!m.Success || m.Groups[1].Value != guestId.ToString(System.Globalization.CultureInfo.InvariantCulture)
                || string.IsNullOrWhiteSpace(pgn)) continue;
            await _chessable.AppendLiveAsync(targetId, m.Groups[2].Value, pgn, book.DisplayName, "book", ct);
            result.CoursesMerged++;
        }
    }

    /// <summary>Quelle/Kurs-Id aus dem internen Dateinamen eines KURSES aus <c>course-import</c> (Ziel <c>course</c>,
    /// <c>&lt;quelle&gt;-u{nutzer}-&lt;kurs&gt;.pgn</c>) dieses Nutzers, sonst <c>null</c>.</summary>
    internal static (string Source, string CourseId)? ExternalCourseBookOf(string fileName, int userId)
    {
        var dash = fileName.IndexOf('-');
        if (dash <= 0 || !fileName.EndsWith(".pgn", StringComparison.Ordinal)) return null;
        var source = fileName[..dash];
        var marker = $"-u{userId.ToString(System.Globalization.CultureInfo.InvariantCulture)}-";
        if (!ExternalCourseImportService.Sources.Contains(source) || string.CompareOrdinal(fileName, dash, marker, 0, marker.Length) != 0)
            return null;
        var start = dash + marker.Length;
        if (start >= fileName.Length - 4) return null;
        try { return ExternalCourseImportService.Validate(source, fileName[start..^4]); }
        catch (DomainValidationException) { return null; }
    }

    /// <summary>
    /// Kurse aus <c>course-import</c> mit Ziel <c>course</c> (1.173.0, Chessly-Taktik/Mittelspiel/Endspiel): ihr gespeichertes PGN läuft
    /// durch denselben Import ins Konto (legt den Kurs dort an bzw. aktualisiert ihn). Hat das Konto denselben Kurs schon in einem
    /// jüngeren Stand, bleibt der. Der Gast-Kurs bleibt als Kopie liegen (kein Löschen).
    /// </summary>
    private async Task MergeExternalCourseBooksAsync(int guestId, int targetId, GuestMergeResultDto result, CancellationToken ct)
    {
        var marker = $"-u{guestId.ToString(System.Globalization.CultureInfo.InvariantCulture)}-";
        var candidates = await _db.Books.Where(b => b.OwnerUserId == guestId && b.FileName.Contains(marker))
            .OrderBy(b => b.Id).Select(b => new { b.Id, b.FileName, b.DisplayName, b.Themes, b.UpdatedAt }).ToListAsync(ct);
        foreach (var c in candidates)
        {
            if (ExternalCourseBookOf(c.FileName, guestId) is not { } course) continue;
            var targetFile = ExternalCourseImportService.CourseFileNameFor(course.Source, targetId, course.CourseId);
            var theirs = await _db.Books.Where(b => b.FileName == targetFile && b.OwnerUserId == targetId)
                .Select(b => (DateTime?)b.UpdatedAt).FirstOrDefaultAsync(ct);
            if (theirs is not null && theirs >= c.UpdatedAt) continue;
            // Roh-PGN EINES Kurses dieses Gasts — genau dieser Text wird ins Konto importiert.
            var book = await _db.Books.AsNoTracking().Include(b => b.Source).FirstAsync(b => b.Id == c.Id, ct);
            var pgn = book.Source?.SourcePgn;
            if (string.IsNullOrWhiteSpace(pgn)) continue;
            // Vor der Grenze gespeichert und zu tief geschachtelt: der Import lehnte ihn ab — dieser Kurs bleibt liegen, der Rest zieht um.
            if (PgnMoveTree.VariationDepthOf(pgn) > PgnMoveTree.MaxVariationDepth) continue;
            await _externalCourses.ImportAsync(targetId, new ExternalCourseImportInputDto
            {
                Source = course.Source, CourseId = course.CourseId, CourseName = c.DisplayName, Kind = c.Themes,
                Target = ExternalCourseImportService.TargetCourse, Pgn = pgn,
            }, ct);
            result.CoursesMerged++;
        }
    }

    /// <summary>
    /// Seit 1.179.0 dürfen Gäste auch Partien speichern/analysieren lassen und Linien teilen („Gäste dürfen vorerst alles",
    /// 20.12.2026) — diese Zeilen ziehen mit: gespeicherte Partien samt Teilen-Link und Analyse-Verknüpfung (außer das Konto hat
    /// dieselbe Plattform-Partie schon, dann bleibt die Gast-Kopie liegen), die Analysen des Gasts, seine Glocken-Abos und
    /// Benachrichtigungen (nur ohne gleiche Zeile im Konto, eindeutige Schlüssel) und geteilte Linien (gleiche Linie im Konto
    /// → der Link des Kontos gilt, die Gast-Zeile bleibt).
    /// </summary>
    private async Task<int> MoveGameRowsAsync(int guestId, int targetId, CancellationToken ct)
    {
        var moved = 0;
        var ownGames = (await _db.SavedGames.Where(g => g.UserId == targetId && g.ExternalId != null)
                .Select(g => new { g.Source, g.ExternalId }).ToListAsync(ct))
            .Select(g => g.Source + "|" + g.ExternalId).ToHashSet(StringComparer.Ordinal);
        foreach (var g in await _db.SavedGames.Where(g => g.UserId == guestId).ToListAsync(ct))
            if (g.ExternalId is null || ownGames.Add(g.Source + "|" + g.ExternalId)) { g.UserId = targetId; moved++; }

        foreach (var a in await _db.GameAnalyses.Where(a => a.UserId == guestId).ToListAsync(ct))
        { a.UserId = targetId; moved++; }

        var ownWatch = (await _db.GameAnalysisWatchers.Where(w => w.UserId == targetId)
                .Select(w => new { w.GameAnalysisId, w.LeagueClubGameId }).ToListAsync(ct))
            .Select(w => w.GameAnalysisId + ":" + w.LeagueClubGameId).ToHashSet(StringComparer.Ordinal);
        foreach (var w in await _db.GameAnalysisWatchers.Where(w => w.UserId == guestId).ToListAsync(ct))
            if (ownWatch.Add(w.GameAnalysisId + ":" + w.LeagueClubGameId)) { w.UserId = targetId; moved++; }

        foreach (var n in await _db.Notifications.Where(n => n.UserId == guestId).ToListAsync(ct))
        { n.UserId = targetId; moved++; }

        var ownLines = (await _db.SharedLines.Where(s => s.OwnerUserId == targetId).Select(s => s.LineHash).ToListAsync(ct))
            .ToHashSet(StringComparer.Ordinal);
        foreach (var s in await _db.SharedLines.Where(s => s.OwnerUserId == guestId).ToListAsync(ct))
            if (ownLines.Add(s.LineHash)) { s.OwnerUserId = targetId; moved++; }
        return moved;
    }

    /// <summary>
    /// Video-Archiv (1.182.0): die Verknüpfungen des Gasts mit gemeinsamen Videodateien ziehen samt seinen Kurs-/Lektionsangaben
    /// und Sprungmarken ins Konto. Hat das Konto dasselbe Video (Quelle + Vimeo-Kennung) schon, bleibt die Gast-Verknüpfung liegen
    /// (keine Dublette; die Datei hängt dann an beiden, kein Aufräumen). Der Abspielstand (1.187.0) hängt an der Verknüpfung und
    /// zieht mit; bei einer liegen bleibenden Gast-Verknüpfung übernimmt das Konto ihn, wenn es selbst noch keinen hat.
    /// </summary>
    private async Task<int> MoveVideoLinksAsync(int guestId, int targetId, CancellationToken ct)
    {
        var ownLinks = (await _db.UserVideos.Where(v => v.UserId == targetId).Select(v => new { v.Id, v.Source, v.VimeoId }).ToListAsync(ct))
            .ToDictionary(v => v.Source + "|" + v.VimeoId, v => v.Id, StringComparer.Ordinal);
        var moved = 0;
        var kept = new Dictionary<int, int>();   // Gast-Verknüpfung → Verknüpfung des Kontos
        foreach (var v in await _db.UserVideos.Where(v => v.UserId == guestId).OrderBy(v => v.Id).ToListAsync(ct))
        {
            var key = v.Source + "|" + v.VimeoId;
            if (ownLinks.TryGetValue(key, out var targetLink)) { kept[v.Id] = targetLink; continue; }
            ownLinks[key] = v.Id;
            v.UserId = targetId;
            moved++;
        }
        if (kept.Count > 0)
        {
            var guestLinks = kept.Keys.ToList();
            var targetLinks = kept.Values.ToList();
            var targetHas = (await _db.UserVideoProgress.Where(p => targetLinks.Contains(p.UserVideoId)).Select(p => p.UserVideoId).ToListAsync(ct))
                .ToHashSet();
            foreach (var p in await _db.UserVideoProgress.Where(p => guestLinks.Contains(p.UserVideoId)).ToListAsync(ct))
            {
                var target = kept[p.UserVideoId];
                if (!targetHas.Add(target)) continue;
                _db.UserVideoProgress.Add(new UserVideoProgress
                {
                    UserVideoId = target, PositionSec = p.PositionSec, DurationSec = p.DurationSec, WatchedAt = p.WatchedAt, UpdatedAt = p.UpdatedAt,
                });
            }
        }
        // Stand in Videos aus geteilten Kursen: ans Konto, wo es dort noch keinen hat.
        var targetShared = (await _db.UserVideoSharedProgress.Where(p => p.UserId == targetId).Select(p => p.UserVideoId).ToListAsync(ct)).ToHashSet();
        foreach (var p in await _db.UserVideoSharedProgress.Where(p => p.UserId == guestId && p.UserVideo!.UserId != targetId).ToListAsync(ct))
        {
            _db.UserVideoSharedProgress.Remove(p);
            if (!targetShared.Add(p.UserVideoId)) continue;
            _db.UserVideoSharedProgress.Add(new UserVideoSharedProgress
            {
                UserId = targetId, UserVideoId = p.UserVideoId, PositionSec = p.PositionSec, DurationSec = p.DurationSec,
                WatchedAt = p.WatchedAt, UpdatedAt = p.UpdatedAt,
            });
        }
        return moved;
    }

    private async Task<int> MoveRowsAsync(int guestId, int targetId, CancellationToken ct)
    {
        var moved = 0;
        foreach (var i in await _db.ChessableImports.Where(i => i.UserId == guestId && i.Status != ChessableImportStatus.Running).ToListAsync(ct))
        { i.UserId = targetId; moved++; }
        foreach (var a in await _db.ChessableActivities.Where(a => a.UserId == guestId).ToListAsync(ct))
        { a.UserId = targetId; moved++; }
        foreach (var p in await _db.RememberedPositions.Where(p => p.UserId == guestId).ToListAsync(ct))
        { p.UserId = targetId; moved++; }
        foreach (var s in await _db.ChessableSessionMoves.Where(s => s.UserId == guestId).ToListAsync(ct))
        { s.UserId = targetId; moved++; }

        var ownReview = (await _db.ChessableReviewLines.Where(r => r.UserId == targetId).Select(r => new { r.Bid, r.Oid }).ToListAsync(ct))
            .Select(r => r.Bid + ":" + r.Oid).ToHashSet(StringComparer.Ordinal);
        foreach (var r in await _db.ChessableReviewLines.Where(r => r.UserId == guestId).ToListAsync(ct))
            if (ownReview.Add(r.Bid + ":" + r.Oid)) { r.UserId = targetId; moved++; }

        moved += await MoveGameRowsAsync(guestId, targetId, ct);

        var ownProblems = (await _db.ChessableProblemMoves.Where(r => r.UserId == targetId).Select(r => new { r.Bid, r.Oid }).ToListAsync(ct))
            .Select(r => r.Bid + ":" + r.Oid).ToHashSet(StringComparer.Ordinal);
        foreach (var r in await _db.ChessableProblemMoves.Where(r => r.UserId == guestId).ToListAsync(ct))
            if (ownProblems.Add(r.Bid + ":" + r.Oid)) { r.UserId = targetId; moved++; }

        await _db.SaveChangesAsync(ct);
        return moved;
    }
}
