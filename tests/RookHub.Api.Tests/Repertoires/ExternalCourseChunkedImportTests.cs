using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>
/// Große Kurse in Teilen (1.177.0, RepCheck ≥ 1.84.0). Anlass 19.12.2026: ein chessiverse-Kurs über 12 MB bekam als EINE Anfrage
/// 413 (nginx-HTML → „invalid json“ in der Erweiterung), langsame Uploads rissen nach 30 s ab (400 ohne Upstream).
/// </summary>
public class ExternalCourseChunkedImportTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly ExternalCourseUploadStore _store = new();
    private readonly ExternalCourseImportService _service;

    public ExternalCourseChunkedImportTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new ExternalCourseImportService(_db, TestServices.Repertoire(_db, new MemoryCache(new MemoryCacheOptions())),
            new PgnImportService(_db), _store);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync(string name = "toppy")
    {
        var user = new AppUser { Username = name, Email = name + "@example.com", PasswordHash = "hash" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    /// <summary>Synthetischer Kurs: viele Linien mit langem Kommentar, bis mindestens <paramref name="minChars"/> Zeichen.</summary>
    internal static string BigPgn(int minChars)
    {
        var sb = new StringBuilder();
        var comment = new string('x', 4000) + " Läufer ♗ ";
        for (var i = 1; sb.Length < minChars; i++)
            sb.Append($"[Event \"Big course: Line {i}\"]\n[Round \"{i}\"]\n[Result \"*\"]\n\n{{ {comment} }} 1. e4 e5 2. Nf3 Nc6 *\n\n");
        return sb.ToString();
    }

    /// <summary>Wie RepCheck: an Partiegrenzen in Stücke von höchstens <paramref name="max"/> Zeichen schneiden.</summary>
    private static List<string> Split(string pgn, int max)
    {
        var parts = new List<string>();
        var start = 0;
        while (start < pgn.Length)
        {
            var end = Math.Min(pgn.Length, start + max);
            if (end < pgn.Length)
            {
                var cut = pgn.LastIndexOf("[Event ", end, end - start, StringComparison.Ordinal);
                if (cut > start) end = cut;
            }
            parts.Add(pgn[start..end]);
            start = end;
        }
        return parts;
    }

    private static ExternalCourseImportInputDto Part(string uploadId, int part, int parts, string text, string? target = null) => new()
    {
        Source = "chessiverse", CourseId = "bigcourse", CourseName = "Big Course", Target = target,
        UploadId = uploadId, Part = part, Parts = parts, PgnPart = text,
    };

    [Fact]
    public async Task ImportAsync_CourseOver12MbInParts_AssemblesExactlyAndCreatesRepertoire()
    {
        var userId = await CreateUserAsync();
        var pgn = BigPgn(13 * 1024 * 1024);
        Assert.True(Encoding.UTF8.GetByteCount(pgn) > 12 * 1024 * 1024);
        var parts = Split(pgn, 3 * 1024 * 1024);
        Assert.True(parts.Count >= 5);

        ExternalCourseImportResultDto? res = null;
        for (var i = 0; i < parts.Count; i++)
        {
            res = await _service.ImportAsync(userId, Part("upload-0001", i, parts.Count, parts[i]));
            if (i < parts.Count - 1)
            {
                Assert.True(res.Pending);
                Assert.Equal(i + 1, res.Received);
                Assert.Equal(0, await _db.Repertoires.CountAsync());
            }
        }

        Assert.False(res!.Pending);
        Assert.True(res.Created);
        var file = await _db.RepertoireFiles.SingleAsync();
        Assert.Equal(pgn, file.PgnContent);
        Assert.Equal(0, _store.BufferedChars);
        Assert.Equal(0, _store.OpenUploads);
    }

    [Fact]
    public async Task ImportAsync_PartsOutOfOrderAndRepeated_SameResult()
    {
        var userId = await CreateUserAsync();
        var pgn = BigPgn(200_000);
        var parts = Split(pgn, 50_000);
        var n = parts.Count;
        // Rückwärts, Teil 1 doppelt (Wiederholung nach Netzfehler).
        for (var i = n - 1; i >= 1; i--)
            await _service.ImportAsync(userId, Part("upload-0002", i, n, parts[i]));
        await _service.ImportAsync(userId, Part("upload-0002", 1, n, parts[1]));
        var done = await _service.ImportAsync(userId, Part("upload-0002", 0, n, parts[0]));
        Assert.True(done.Created);
        Assert.Equal(pgn, (await _db.RepertoireFiles.SingleAsync()).PgnContent);

        // Der letzte Teil kommt noch einmal (Antwort ging verloren): dasselbe Ergebnis, nichts neu angelegt.
        var again = await _service.ImportAsync(userId, Part("upload-0002", 0, n, parts[0]));
        Assert.Equal(done.RepertoireId, again.RepertoireId);
        Assert.True(again.Created);
        Assert.Equal(1, await _db.RepertoireFiles.CountAsync());
    }

    [Fact]
    public async Task ImportAsync_SameContentAgainInParts_IsUnchanged()
    {
        var userId = await CreateUserAsync();
        var pgn = BigPgn(120_000);
        var parts = Split(pgn, 50_000);
        for (var i = 0; i < parts.Count; i++) await _service.ImportAsync(userId, Part("upload-0003", i, parts.Count, parts[i]));
        ExternalCourseImportResultDto? res = null;
        for (var i = 0; i < parts.Count; i++) res = await _service.ImportAsync(userId, Part("upload-0004", i, parts.Count, parts[i]));
        Assert.True(res!.Unchanged);
    }

    [Fact]
    public async Task ImportAsync_CourseTargetInParts_CreatesCourse()
    {
        var userId = await CreateUserAsync();
        var pgn = ExternalCourseImportCourseTargetTests.Pgn3Games;
        var parts = Split(pgn, 200);
        Assert.True(parts.Count >= 2);
        ExternalCourseImportResultDto? res = null;
        for (var i = 0; i < parts.Count; i++) res = await _service.ImportAsync(userId, Part("upload-0005", i, parts.Count, parts[i], "course"));
        Assert.Equal("course", res!.Target);
        Assert.True(res.Created);
        Assert.True(res.Lines > 0);
        var book = await _db.Books.SingleAsync();
        Assert.Equal(ExternalCourseImportService.ContentHash(pgn), book.SourceContentHash);
    }

    [Fact]
    public async Task ImportAsync_InvalidPartFields_Rejected()
    {
        var userId = await CreateUserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("short", 0, 2, "x")));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("upload-0006", 2, 2, "x")));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("upload-0006", 0, 1, "x")));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("upload-0006", 0, ExternalCourseUploadStore.MaxParts + 1, "x")));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("upload-0006", 0, 2, "")));
        // Ein Teil ohne Teilfelder im alten Format (pgn leer) bleibt der bekannte 400 — nichts gespeichert.
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId,
            new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "bigcourse", Pgn = "" }));
        Assert.Equal(0, await _db.Repertoires.CountAsync());
    }

    [Fact]
    public async Task ImportAsync_AssembledNotPgn_AbortsUploadAndFreesBuffer()
    {
        var userId = await CreateUserAsync();
        await _service.ImportAsync(userId, Part("upload-0007", 0, 2, "hello "));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.ImportAsync(userId, Part("upload-0007", 1, 2, "world")));
        Assert.Equal(0, _store.BufferedChars);
        Assert.Equal(0, _store.OpenUploads);
    }

    [Fact]
    public void Store_TooManyOpenUploadsPerUser_Busy()
    {
        for (var i = 0; i < ExternalCourseUploadStore.MaxOpenPerUser; i++)
            _store.Add(1, "chessiverse", "c" + i, "upload-1000", 0, 2, "a");
        var ex = Assert.Throws<DomainValidationException>(() => _store.Add(1, "chessiverse", "cx", "upload-1000", 0, 2, "a"));
        Assert.Equal(ApiErrorCodes.CourseUploadBusy, ex.Code);
        // Ein anderes Konto ist nicht betroffen.
        _store.Add(2, "chessiverse", "cx", "upload-1000", 0, 2, "a");
    }

    [Fact]
    public void Store_OverMaxTotal_CourseTooLargeAndDropped()
    {
        var big = new string('a', ExternalCourseUploadStore.MaxTotalChars / 2 + 1);
        _store.Add(1, "chessiverse", "c", "upload-2000", 0, 3, big);
        var ex = Assert.Throws<DomainValidationException>(() => _store.Add(1, "chessiverse", "c", "upload-2000", 1, 3, big));
        Assert.Equal(ApiErrorCodes.CourseTooLarge, ex.Code);
        Assert.Equal(0, _store.BufferedChars);
    }

    [Fact]
    public void Store_StaleUploadExpires()
    {
        var now = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var store = new ExternalCourseUploadStore(() => now);
        store.Add(1, "chessiverse", "c", "upload-3000", 0, 2, "abc");
        Assert.Equal(3, store.BufferedChars);
        now += ExternalCourseUploadStore.Lifetime + TimeSpan.FromSeconds(1);
        store.Add(1, "chessiverse", "d", "upload-3001", 0, 2, "z");
        Assert.Equal(1, store.BufferedChars);
        Assert.Equal(1, store.OpenUploads);
    }

    [Fact]
    public async Task GetAsync_Meta_ReturnsHashWithoutPgn()
    {
        var userId = await CreateUserAsync();
        const string pgn = "[Event \"A\"]\n[Result \"*\"]\n\n1. e4 e5 *\n";
        await _service.ImportAsync(userId, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "small", Pgn = pgn });
        var meta = await _service.GetAsync(userId, "chessiverse", "small", metaOnly: true);
        Assert.True(meta.Found);
        Assert.Null(meta.Pgn);
        Assert.Equal(ExternalCourseImportService.ContentHash(pgn), meta.Hash);
        Assert.Equal(pgn.Length, meta.Length);
        var full = await _service.GetAsync(userId, "chessiverse", "small");
        Assert.Equal(pgn, full.Pgn);
        Assert.Equal(meta.Hash, full.Hash);
    }

    [Fact]
    public async Task ImportAsync_WholeRequestOver10Mb_AcceptedUpToCourseLimit()
    {
        var userId = await CreateUserAsync();
        var pgn = BigPgn(11 * 1024 * 1024);
        var res = await _service.ImportAsync(userId, new ExternalCourseImportInputDto { Source = "chessiverse", CourseId = "big", Pgn = pgn });
        Assert.True(res.Created);
    }

    [Fact]
    public void CourseImport413_HasClearMessageAndCode()
    {
        var body = JsonSerializer.Serialize(ApiErrorResponses.BadRequestBody(413, new PathString("/api/extension/course-import")));
        Assert.Contains("\"code\":\"course_too_large\"", body);
        Assert.Contains("1.84.0", body);
        // Andere Pfade unverändert.
        Assert.Equal(JsonSerializer.Serialize(new { message = "Request body too large." }),
            JsonSerializer.Serialize(ApiErrorResponses.BadRequestBody(413, new PathString("/api/repertoires/1/files"))));
    }

    /// <summary>Bricht die Verbindung beim letzten Teil ab, läuft der Import zu Ende; der wiederholte Teil bekommt sein Ergebnis.</summary>
    [Theory]
    [InlineData("course")]
    [InlineData("repertoire")]
    public async Task ImportAsync_LastPartCancelled_FinishesAnyway_AndTheRepeatGetsTheResult(string target)
    {
        var userId = await CreateUserAsync();
        var parts = Split(ExternalCourseImportCourseTargetTests.Pgn3Games, 200);
        var n = parts.Count;
        for (var i = 0; i < n - 1; i++) await _service.ImportAsync(userId, Part("upload-cancel", i, n, parts[i], target));
        using var cts = new CancellationTokenSource();
        await cts.CancelAsync();
        try { await _service.ImportAsync(userId, Part("upload-cancel", n - 1, n, parts[n - 1], target), cts.Token); }
        catch (OperationCanceledException) { }

        var again = await _service.ImportAsync(userId, Part("upload-cancel", n - 1, n, parts[n - 1], target));

        Assert.False(again.Pending);
        Assert.True(again.Created);
        Assert.Equal(0, _store.OpenUploads);
    }

    /// <summary>Kommt der letzte Teil noch einmal, während der Import läuft, wartet er auf dessen Ergebnis.</summary>
    [Fact]
    public async Task Store_RepeatedPartWhileCompleting_WaitsForTheRunningResult()
    {
        Assert.Null(_store.Add(1, "chessiverse", "c", "u", 0, 2, "a").Pgn);
        Assert.Equal("ab", _store.Add(1, "chessiverse", "c", "u", 1, 2, "b").Pgn);

        var repeat = _store.Add(1, "chessiverse", "c", "u", 1, 2, "b");
        Assert.NotNull(repeat.Running);
        Assert.False(repeat.Running!.IsCompleted);
        _store.Complete(1, "chessiverse", "c", "u", new ExternalCourseImportResultDto { Name = "Kurs" });
        Assert.Equal("Kurs", (await repeat.Running).Name);
    }

    /// <summary>Scheitert der Import an der Technik (Datenbank), bleiben die Teile da: der wiederholte letzte Teil genügt.</summary>
    [Fact]
    public async Task ImportAsync_TechnicalFailure_KeepsTheParts()
    {
        var fail = true;
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new RejectAddedInterceptor(e => fail && e is RepertoireFile)).Options);
        db.AppUsers.Add(new AppUser { Id = 1, Username = "toppy", PasswordHash = "h" });
        await db.SaveChangesAsync();
        ExternalCourseImportService Service() => new(db, TestServices.Repertoire(db), new PgnImportService(db), _store);
        await Service().ImportAsync(1, Part("upload-retry", 0, 2, "[Event \"a\"]\n\n1. e4 e5 *\n\n"));
        var last = Part("upload-retry", 1, 2, "[Event \"b\"]\n\n1. d4 d5 *\n\n");
        await Assert.ThrowsAsync<DbUpdateException>(() => Service().ImportAsync(1, last));

        fail = false;
        db.ChangeTracker.Clear();
        var again = await Service().ImportAsync(1, last);

        Assert.False(again.Pending);
        Assert.Equal(2, again.Games);
    }
}
