using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

public class EbookServiceTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    [Fact]
    public async Task Upload_StoresFile_Hashes_AndTakesTitleFromFileName()
    {
        var user = await _kit.UserAsync("u");
        var dto = await _kit.UploadAsync(user.Id, false, EbookTestKit.TinyPdf(), "Silmans_Endgame_Course.pdf");

        Assert.Equal("Silmans Endgame Course", dto.Title);
        Assert.Equal("pdf", dto.PrimaryFormat);
        Assert.True(dto.IsOwner);
        Assert.True(dto.CanManage);
        Assert.Equal("upload", dto.Source);
        var file = await _kit.Db.EbookFiles.SingleAsync();
        Assert.Equal(64, file.Sha256!.Length);
        Assert.True(File.Exists(_kit.Storage.ResolvePath(EbookSource.Upload, file.RelativePath)));
        Assert.StartsWith("files/", file.RelativePath);
        Assert.Equal(EbookCoverState.Pending, (await _kit.Db.Ebooks.SingleAsync()).CoverState);
    }

    [Fact]
    public async Task Upload_RejectsUnknownFormat_AndEmptyFile_WithoutLeavingFiles()
    {
        var user = await _kit.UserAsync("u");
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => _kit.UploadAsync(user.Id, false, [1, 2, 3], "virus.exe"));
        Assert.Equal(ApiErrorCodes.EbookFormatUnsupported, ex.Code);
        var ex2 = await Assert.ThrowsAsync<DomainValidationException>(() => _kit.UploadAsync(user.Id, false, [], "leer.pdf"));
        Assert.Equal(ApiErrorCodes.EbookFileEmpty, ex2.Code);
        Assert.Empty(Directory.GetFiles(Path.Combine(_kit.Root, "files"), "*", SearchOption.AllDirectories));
        Assert.Empty(_kit.Db.Ebooks);
    }

    [Fact]
    public async Task Upload_SameContentTwice_Is409_AndSecondFileIsRemoved()
    {
        var user = await _kit.UserAsync("u");
        await _kit.UploadAsync(user.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var ex = await Assert.ThrowsAsync<ConflictException>(() => _kit.UploadAsync(user.Id, false, EbookTestKit.TinyPdf(), "b.pdf"));
        Assert.Equal(ApiErrorCodes.EbookDuplicateFile, ex.Code);
        Assert.Single(Directory.GetFiles(Path.Combine(_kit.Root, "files"), "*", SearchOption.AllDirectories));
    }

    [Fact]
    public async Task Upload_EnforcesQuota_ForUsers_NotForManagers()
    {
        using var kit = new EbookTestKit(quota: 100);
        var user = await kit.UserAsync("u");
        var admin = await kit.UserAsync("a", admin: true);
        var big = new byte[120];
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() => kit.UploadAsync(user.Id, false, big, "big.epub"));
        Assert.Equal(ApiErrorCodes.EbookQuotaExceeded, ex.Code);
        var ok = await kit.UploadAsync(admin.Id, true, big, "big.epub");
        Assert.Equal("big", ok.Title);
    }

    [Fact]
    public async Task Upload_LargerThanMaxFile_IsRejected_EvenWhenLengthIsUnderstated()
    {
        using var kit = new EbookTestKit(maxFile: 50);
        var user = await kit.UserAsync("u");
        var bytes = new byte[80];
        // declaredLength lügt (0) — die Sicherung beim Schreiben greift trotzdem.
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() =>
            kit.Service.UploadAsync(user.Id, true, new MemoryStream(bytes), "x.pdf", 0, new EbookMetaDto()));
        Assert.Equal(ApiErrorCodes.EbookFileTooLarge, ex.Code);
        Assert.Empty(Directory.GetFiles(Path.Combine(kit.Root, "files"), "*", SearchOption.AllDirectories));
    }

    [Fact]
    public async Task Upload_WithoutConfiguredRoot_FailsWithCode()
    {
        using var kit = new EbookTestKit();
        var storage = new EbookStorage(Microsoft.Extensions.Options.Options.Create(new EbookOptions()), Microsoft.Extensions.Logging.Abstractions.NullLogger<EbookStorage>.Instance);
        var service = new EbookService(kit.Db, storage, Microsoft.Extensions.Logging.Abstractions.NullLogger<EbookService>.Instance);
        var user = await kit.UserAsync("u");
        var ex = await Assert.ThrowsAsync<DomainValidationException>(() =>
            service.UploadAsync(user.Id, false, new MemoryStream(EbookTestKit.TinyPdf()), "x.pdf", 10, new EbookMetaDto()));
        Assert.Equal(ApiErrorCodes.EbooksNotConfigured, ex.Code);
    }

    [Fact]
    public async Task Groups_UserMayShareOnlyWithOwnGroupsAndEveryone_ManagerWithAny()
    {
        var owner = await _kit.UserAsync("owner");
        var mine = await _kit.GroupAsync("Meine", false, owner.Id);
        var foreign = await _kit.GroupAsync("Fremd", false);
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);

        var options = await _kit.Service.GroupOptionsAsync(owner.Id, false);
        Assert.Equal(["Everyone", "Meine"], options.Select(o => o.Name));
        Assert.True(options[0].IsEveryone);
        Assert.Equal(3, (await _kit.Service.GroupOptionsAsync(owner.Id, true)).Count);

        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf",
            new EbookMetaDto { GroupIds = [mine.Id, foreign.Id, everyone.Id, 4242] });
        Assert.Equal(new[] { everyone.Id, mine.Id }.Order(), dto.GroupIds!.Order());

        var updated = await _kit.Service.UpdateAsync(owner.Id, false, dto.Id, new EbookMetaDto { GroupIds = [foreign.Id] });
        Assert.Empty(updated.GroupIds!);   // fremde Gruppe still verworfen → keine Freigabe mehr

        var byManager = await _kit.Service.UpdateAsync(owner.Id, true, dto.Id, new EbookMetaDto { GroupIds = [foreign.Id] });
        Assert.Equal([foreign.Id], byManager.GroupIds!);
    }

    [Fact]
    public async Task Update_ChangesOnlyGivenFields_AndNormalizesTags()
    {
        var owner = await _kit.UserAsync("owner");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf",
            new EbookMetaDto { Title = "Alt", Author = "Jemand", Year = 1999, Tags = ["Endspiel"] });

        var updated = await _kit.Service.UpdateAsync(owner.Id, false, dto.Id,
            new EbookMetaDto { Tags = [" Taktik ", "taktik", "Endspiel", "", new string('x', 60)], Year = 0 });
        Assert.Equal("Alt", updated.Title);
        Assert.Equal("Jemand", updated.Author);
        Assert.Null(updated.Year);
        Assert.Equal(["Taktik", "Endspiel", new string('x', 40)], updated.Tags);

        await Assert.ThrowsAsync<DomainValidationException>(() =>
            _kit.Service.UpdateAsync(owner.Id, false, dto.Id, new EbookMetaDto { Title = "   " }));
    }

    [Fact]
    public async Task Update_And_Delete_ByForeignUser_Are404Or403()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        var secret = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var open = await _kit.UploadAsync(owner.Id, false, [1, 2, 3, 4], "b.epub", new EbookMetaDto { GroupIds = [everyone.Id] });

        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.UpdateAsync(other.Id, false, secret.Id, new EbookMetaDto { Title = "x" }));
        await Assert.ThrowsAsync<ForbiddenException>(() => _kit.Service.UpdateAsync(other.Id, false, open.Id, new EbookMetaDto { Title = "x" }));
        await Assert.ThrowsAsync<ForbiddenException>(() => _kit.Service.DeleteAsync(other.Id, false, open.Id));
        Assert.Equal(2, await _kit.Db.Ebooks.CountAsync());
    }

    [Fact]
    public async Task Delete_RemovesRows_FileAndProgress()
    {
        var owner = await _kit.UserAsync("owner");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        await _kit.Service.SetProgressAsync(owner.Id, false, dto.Id, 5, 100);
        var path = _kit.Storage.ResolvePath(EbookSource.Upload, (await _kit.Db.EbookFiles.SingleAsync()).RelativePath);
        Assert.True(File.Exists(path));

        await _kit.Service.DeleteAsync(owner.Id, false, dto.Id);

        Assert.False(File.Exists(path));
        Assert.Empty(_kit.Db.Ebooks);
        Assert.Empty(_kit.Db.EbookFiles);
        Assert.Empty(_kit.Db.EbookProgresses);
    }

    [Fact]
    public async Task Delete_NeverTouchesLibraryFiles()
    {
        var admin = await _kit.UserAsync("admin", admin: true);
        var libFile = Path.Combine(_kit.LibraryRoot, "Autor", "Buch.pdf");
        Directory.CreateDirectory(Path.GetDirectoryName(libFile)!);
        await File.WriteAllBytesAsync(libFile, EbookTestKit.TinyPdf());
        var book = new Ebook { Title = "Buch", OwnerUserId = admin.Id, Source = EbookSource.Library };
        book.Files.Add(new EbookFile { Format = "pdf", RelativePath = "Autor/Buch.pdf", FileName = "Buch.pdf", SizeBytes = 1 });
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();

        await _kit.Service.DeleteAsync(admin.Id, true, book.Id);

        Assert.True(File.Exists(libFile));
        Assert.Empty(_kit.Db.Ebooks);
    }

    [Fact]
    public async Task List_ProcessingOnlyWhileDiagramsPendingOrBacklog()
    {
        var owner = await _kit.UserAsync("owner");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        await _kit.BookAsync("Fertig", owner.Id, "pdf", "", everyone.Id);
        await _kit.BookAsync("Lückenfüller", owner.Id, "pdf", "", everyone.Id);
        foreach (var b in _kit.Db.Ebooks)
        {
            b.DiagramState = EbookDiagramState.Done; b.SolutionCheckState = EbookDiagramState.Pending;   // Lösungsprüfung läuft still
            b.DiagramsBacklog = b.Title == "Lückenfüller";
        }
        await _kit.Db.SaveChangesAsync();
        var list = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { Sort = "title" });
        Assert.Equal([false, true], list.Items.Select(i => i.Processing));
    }

    [Fact]
    public async Task List_Searches_FiltersByTag_Pages_AndBuildsFacetsOverAllVisible()
    {
        var owner = await _kit.UserAsync("owner");
        var reader = await _kit.UserAsync("reader");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        await _kit.BookAsync("Endgame Course", owner.Id, "pdf", "Endspiel,Lehrbuch", everyone.Id);
        await _kit.BookAsync("Amateur's Mind", owner.Id, "pdf", "Strategie", everyone.Id);
        await _kit.BookAsync("Endspielstudien", owner.Id, "djvu", "Endspielstudien,Lehrbuch", everyone.Id);
        await _kit.BookAsync("Geheim", owner.Id, "pdf", "Endspiel");   // nicht freigegeben

        var all = await _kit.Service.ListAsync(reader.Id, false, new EbookQuery { Sort = "title" });
        Assert.Equal(3, all.Total);
        Assert.Equal(["Amateur's Mind", "Endgame Course", "Endspielstudien"], all.Items.Select(i => i.Title));
        Assert.Equal(["Lehrbuch", "Endspiel", "Endspielstudien", "Strategie"], all.Tags.Select(t => t.Tag));
        Assert.Equal(2, all.Tags[0].Count);
        Assert.All(all.Items, i => Assert.False(i.CanManage));
        Assert.All(all.Items, i => Assert.Null(i.GroupIds));

        var search = await _kit.Service.ListAsync(reader.Id, false, new EbookQuery { Search = "endgame" });
        Assert.Equal(["Endgame Course"], search.Items.Select(i => i.Title));
        Assert.Equal(4, search.Tags.Count);   // Facette bleibt vollständig

        var tag = await _kit.Service.ListAsync(reader.Id, false, new EbookQuery { Tag = "Endspiel" });
        Assert.Equal(["Endgame Course"], tag.Items.Select(i => i.Title));   // kein Teilwort-Treffer auf „Endspielstudien"

        // Autor-Filter (0.796.0): Teil des Autorenfelds, ohne Groß-/Kleinschreibung.
        foreach (var b in _kit.Db.Ebooks) b.Author = b.Title == "Endgame Course" ? "Mark Dvoretsky, Artur Yusupov" : b.Title == "Amateur's Mind" ? "Jeremy Silman" : "";
        await _kit.Db.SaveChangesAsync();
        var byAuthor = await _kit.Service.ListAsync(reader.Id, false, new EbookQuery { Author = "artur yusupov" });
        Assert.Equal(["Endgame Course"], byAuthor.Items.Select(i => i.Title));

        var page2 = await _kit.Service.ListAsync(reader.Id, false, new EbookQuery { Sort = "title", Page = 2, PageSize = 2 });
        Assert.Equal(["Endspielstudien"], page2.Items.Select(i => i.Title));
        Assert.Equal(2, page2.Page);

        var mine = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { Mine = true });
        Assert.Equal(4, mine.Total);
        Assert.All(mine.Items, i => Assert.NotNull(i.GroupIds));
    }

    [Fact]
    public async Task List_FiltersByLanguageAndTranslation_WithFacetsOverAllVisible()
    {
        var owner = await _kit.UserAsync("owner");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        foreach (var (title, lang) in new (string, string?)[] { ("Deutsch A", "de"), ("Deutsch B", "de"), ("English", "en"), ("Unklar", null) })
            (await _kit.BookAsync(title, owner.Id, "epub", null, everyone.Id)).Language = lang;
        var a = _kit.Db.Ebooks.Single(b => b.Title == "Deutsch A");
        var b2 = _kit.Db.Ebooks.Single(b => b.Title == "Deutsch B");
        _kit.Db.EbookTranslations.Add(new EbookTranslation { EbookId = a.Id, Language = "en", State = EbookTranslationState.Done });
        _kit.Db.EbookTranslations.Add(new EbookTranslation { EbookId = b2.Id, Language = "en", State = EbookTranslationState.Pending });
        await _kit.Db.SaveChangesAsync();

        async Task<EbookListDto> List(string? language, string? translation) => await _kit.Service.ListAsync(owner.Id, false,
            new EbookQuery { Sort = "title", Language = language, Translation = translation });
        async Task<string[]> Titles(string? language, string? translation) => (await List(language, translation)).Items.Select(i => i.Title).ToArray();

        Assert.Equal(["Deutsch A", "Deutsch B"], await Titles("de", null));
        Assert.Equal(["English"], await Titles("EN", null));
        Assert.Equal(["Unklar"], await Titles("unknown", null));
        // Nur FERTIGE Übersetzungen zählen (Deutsch B steht noch in der Warteschlange).
        Assert.Equal(["Deutsch A"], await Titles(null, "en"));
        Assert.Equal(["Deutsch A"], await Titles("de", "en"));

        // Sprach-Facette ohne den eigenen Sprachfilter (alle Sprachen bleiben wählbar); null = unbestimmt. Die
        // Übersetzungs-Facette gilt unter dem Sprachfilter: unter den englischen Büchern ist keines übersetzt.
        var filtered = await List("en", null);
        Assert.Equal([("de", 2), ("en", 1), (null, 1)], filtered.Languages.Select(f => (f.Language, f.Count)));
        Assert.Empty(filtered.Translations);
        Assert.Equal([("en", 1)], (await List("de", null)).Translations.Select(f => (f.Language, f.Count)));

        // Andere Filter zählen mit (0.879.1, UI-Sweep): mit Schlagwort nur noch die Sprachen der passenden Bücher.
        a.Tags = "Endspiel";
        await _kit.Db.SaveChangesAsync();
        var tagged = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { Tag = "Endspiel" });
        Assert.Equal([("de", 1)], tagged.Languages.Select(f => (f.Language, f.Count)));
        Assert.Equal([("en", 1)], tagged.Translations.Select(f => (f.Language, f.Count)));
    }

    [Fact]
    public async Task List_Readable_OwnLanguagesPlusTranslated_TranslatedTitleShownAndSearchable()
    {
        var owner = await _kit.UserAsync("owner");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        foreach (var (title, lang) in new (string, string?)[] { ("Deutsch", "de"), ("English", "en"), ("Русский", "ru"), ("Русский 2", "ru"), ("Unklar", null) })
            (await _kit.BookAsync(title, owner.Id, "epub", null, everyone.Id)).Language = lang;
        var ru = _kit.Db.Ebooks.Single(b => b.Title == "Русский");
        var ru2 = _kit.Db.Ebooks.Single(b => b.Title == "Русский 2");
        _kit.Db.EbookTranslations.Add(new EbookTranslation { EbookId = ru.Id, Language = "en", State = EbookTranslationState.Done, Title = "Russian Book" });
        _kit.Db.EbookTranslations.Add(new EbookTranslation { EbookId = ru2.Id, Language = "en", State = EbookTranslationState.Pending });
        await _kit.Db.SaveChangesAsync();

        async Task<EbookListDto> List(EbookQuery q) { q.Sort = "title"; return await _kit.Service.ListAsync(owner.Id, false, q); }
        // Eigene Sprache + Englisch + russisches Buch mit fertiger englischer Übersetzung; ohne fertige Übersetzung nicht.
        var readable = await List(new EbookQuery { Readable = "de, EN" });
        Assert.Equal(["Deutsch", "English", "Русский"], readable.Items.Select(i => i.Title));
        Assert.Equal("Russian Book", readable.Items.Single(i => i.Id == ru.Id).TranslatedTitles["en"]);
        Assert.Empty(readable.Items.Single(i => i.Title == "Deutsch").TranslatedTitles);
        // Sprach-Chips bleiben vollständig (ohne den Lesbar-Filter), damit „Russisch“ wählbar bleibt …
        Assert.Contains(readable.Languages, f => f.Language == "ru" && f.Count == 2);
        // … und eine gewählte Sprache hebt den Lesbar-Filter auf.
        Assert.Equal(["Русский", "Русский 2"], (await List(new EbookQuery { Readable = "de,en", Language = "ru" })).Items.Select(i => i.Title));
        // Ohne Readable (oder „all“) alles.
        Assert.Equal(5, (await List(new EbookQuery())).Total);
        Assert.Equal(5, (await List(new EbookQuery { Readable = "all" })).Total);
        // Suche trifft auch den übersetzten Titel.
        Assert.Equal(["Русский"], (await List(new EbookQuery { Search = "russian" })).Items.Select(i => i.Title));
    }

    [Fact]
    public async Task Update_TitleChanged_ResetsTranslatedTitles()
    {
        var owner = await _kit.UserAsync("owner");
        var book = await _kit.BookAsync("Alt", owner.Id, "epub");
        _kit.Db.EbookTranslations.Add(new EbookTranslation { EbookId = book.Id, Language = "en", State = EbookTranslationState.Done, Title = "Old" });
        await _kit.Db.SaveChangesAsync();

        await _kit.Service.UpdateAsync(owner.Id, false, book.Id, new EbookMetaDto { Title = "Alt" });
        Assert.Equal("Old", _kit.Db.EbookTranslations.Single().Title);   // gleicher Titel → bleibt
        await _kit.Service.UpdateAsync(owner.Id, false, book.Id, new EbookMetaDto { Title = "Neu" });
        Assert.Null(_kit.Db.EbookTranslations.Single().Title);
    }

    [Fact]
    public async Task List_FiltersByEloRange_BooksWithoutEloDropOut_AndZeroIsBeginner()
    {
        var owner = await _kit.UserAsync("owner");
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        foreach (var (title, elo) in new (string, int?)[] { ("Anfänger", 0), ("Klub", 1400), ("Stark", 2100), ("Zeitschrift", null) })
            (await _kit.BookAsync(title, owner.Id, "pdf", null, everyone.Id)).TargetMinElo = elo;
        await _kit.Db.SaveChangesAsync();

        async Task<string[]> Titles(int? min, int? max) => (await _kit.Service.ListAsync(owner.Id, false,
            new EbookQuery { Sort = "title", MinElo = min, MaxElo = max })).Items.Select(i => i.Title).ToArray();
        Assert.Equal(["Anfänger", "Klub", "Stark", "Zeitschrift"], await Titles(null, null));
        Assert.Equal(["Klub", "Stark"], await Titles(1400, null));
        Assert.Equal(["Anfänger", "Klub"], await Titles(null, 1800));
        Assert.Equal(["Klub"], await Titles(1000, 2000));
        Assert.Equal(["Anfänger"], await Titles(0, 0));

        // 0 lässt sich jetzt setzen (Anfänger), vorher fiel alles unter 100 auf „keine Angabe“
        var stark = _kit.Db.Ebooks.Single(b => b.Title == "Stark");
        var dto = await _kit.Service.UpdateAsync(owner.Id, true, stark.Id, new EbookMetaDto { TargetMinElo = 0 });
        Assert.Equal(0, dto.TargetMinElo);
    }

    [Fact]
    public async Task List_SortRecent_PutsLastReadFirst_AndCarriesProgress()
    {
        var owner = await _kit.UserAsync("owner");
        var a = await _kit.BookAsync("A", owner.Id);
        var b = await _kit.BookAsync("B", owner.Id);
        var c = await _kit.BookAsync("C", owner.Id);
        await _kit.Service.SetProgressAsync(owner.Id, false, c.Id, 7, 50);
        await Task.Delay(5);
        await _kit.Service.SetProgressAsync(owner.Id, false, a.Id, 3, 20);

        var recent = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { Sort = "recent" });
        Assert.Equal(["A", "C", "B"], recent.Items.Select(i => i.Title));
        Assert.Equal(3, recent.Items[0].Progress!.Page);
        Assert.Equal(20, recent.Items[0].Progress!.PageCount);
        Assert.Null(recent.Items[2].Progress);
        _ = b;
    }

    [Fact]
    public async Task DefaultBoardMode_DefaultsToSolve_CanBeSetAndReset()
    {
        var owner = await _kit.UserAsync("owner");
        var b = await _kit.BookAsync("B", owner.Id);
        Assert.Equal("solve", (await _kit.Service.GetAsync(owner.Id, false, b.Id)).DefaultBoardMode);
        Assert.Equal("calc", (await _kit.Service.UpdateAsync(owner.Id, false, b.Id, new EbookMetaDto { DefaultBoardMode = "CALC" })).DefaultBoardMode);
        Assert.Equal("calc", (await _kit.Service.UpdateAsync(owner.Id, false, b.Id, new EbookMetaDto { Title = "B2" })).DefaultBoardMode);   // null = unverändert
        Assert.Equal("solve", (await _kit.Service.UpdateAsync(owner.Id, false, b.Id, new EbookMetaDto { DefaultBoardMode = "quatsch" })).DefaultBoardMode);
    }

    [Fact]
    public async Task Sort_Newest_ByPublicationYear_WithoutYearLast()
    {
        var owner = await _kit.UserAsync("owner");
        var old = await _kit.BookAsync("Alt 1902", owner.Id);
        old.Year = 1902;
        var none = await _kit.BookAsync("Ohne Jahr", owner.Id);
        var recent = await _kit.BookAsync("Neu 2021", owner.Id);
        recent.Year = 2021;
        var mid = await _kit.BookAsync("Mitte 1990", owner.Id);
        mid.Year = 1990;
        old.CreatedAt = DateTime.UtcNow.AddMinutes(5);   // zuletzt aufgenommen — zählt erst nach dem Jahr
        await _kit.Db.SaveChangesAsync();
        var list = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { Sort = "newest" });
        Assert.Equal(["Neu 2021", "Mitte 1990", "Alt 1902", "Ohne Jahr"], list.Items.Select(i => i.Title));
        // Ohne Angabe ist das auch der Standard (0.778.1).
        var plain = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery());
        Assert.Equal(["Neu 2021", "Mitte 1990", "Alt 1902", "Ohne Jahr"], plain.Items.Select(i => i.Title));
        _ = none;
    }

    [Fact]
    public async Task Progress_RequiresVisibility_AndUpserts()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var book = await _kit.BookAsync("A", owner.Id);

        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.SetProgressAsync(other.Id, false, book.Id, 2, null));
        Assert.Null(await _kit.Service.GetProgressAsync(owner.Id, false, book.Id));
        await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 2, 90);
        var p = await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 9, null);
        Assert.Equal(9, p.Page);
        Assert.Equal(90, p.PageCount);   // Seitenzahl bleibt, wenn der Leser keine schickt
        Assert.Single(_kit.Db.EbookProgresses);
        await Assert.ThrowsAsync<DomainValidationException>(() => _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 0, null));
    }

    [Fact]
    public async Task SetProgress_SameStateRecently_DoesNotWrite_ChangedOrStaleDoes()
    {
        var owner = await _kit.UserAsync("owner");
        var book = await _kit.BookAsync("A", owner.Id);
        await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 4, 90, locator: "epubcfi(/6/2)");
        var row = await _kit.Db.EbookProgresses.SingleAsync();
        var stamp = row.UpdatedAt = DateTime.UtcNow.AddSeconds(-20);
        await _kit.Db.SaveChangesAsync();

        // Gleicher Stand (auch ohne Seitenzahl/Locator) → keine Schreibung, UpdatedAt bleibt.
        await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 4, 90, locator: "epubcfi(/6/2)");
        await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 4, null);
        Assert.Equal(stamp, row.UpdatedAt);

        // Andere Seite → geschrieben.
        var moved = await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 5, null);
        Assert.Equal(5, moved.Page);
        Assert.True(row.UpdatedAt > stamp);

        // Gleicher Stand, aber älter als ProgressTouchInterval → „zuletzt gelesen“ wird aufgefrischt.
        row.UpdatedAt = DateTime.UtcNow - EbookService.ProgressTouchInterval - TimeSpan.FromSeconds(5);
        await _kit.Db.SaveChangesAsync();
        var old = row.UpdatedAt;
        await _kit.Service.SetProgressAsync(owner.Id, false, book.Id, 5, null);
        Assert.True(row.UpdatedAt > old);
    }

    [Fact]
    public async Task SetGroups_Bulk_SkipsForeignBooks_AndReportsCount()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var group = await _kit.GroupAsync("G", false, owner.Id, other.Id);
        var everyone = await _kit.GroupAsync("Everyone", everyone: true);
        var mine1 = await _kit.BookAsync("M1", owner.Id);
        var mine2 = await _kit.BookAsync("M2", owner.Id, "pdf", null, everyone.Id);
        var foreign = await _kit.BookAsync("F", other.Id, "pdf", null, group.Id);

        var updated = await _kit.Service.SetGroupsAsync(owner.Id, false, [mine1.Id, mine2.Id, foreign.Id, 999], [group.Id]);

        Assert.Equal(2, updated);
        var access = await _kit.Db.EbookGroupAccesses.ToListAsync();
        Assert.Equal([group.Id], access.Where(a => a.EbookId == mine1.Id).Select(a => a.GroupId));
        Assert.Equal([group.Id], access.Where(a => a.EbookId == mine2.Id).Select(a => a.GroupId));   // Everyone ersetzt
        Assert.Equal([group.Id], access.Where(a => a.EbookId == foreign.Id).Select(a => a.GroupId)); // unberührt
    }

    [Fact]
    public async Task ResolveFile_PrefersPdf_AndReportsMissingFileWithCode()
    {
        var owner = await _kit.UserAsync("owner");
        var dto = await _kit.UploadAsync(owner.Id, false, EbookTestKit.TinyPdf(), "a.pdf");
        var (_, file, full) = await _kit.Service.ResolveFileAsync(owner.Id, false, dto.Id, null);
        Assert.Equal("pdf", file.Format);
        Assert.True(File.Exists(full));

        File.Delete(full);
        var ex = await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.ResolveFileAsync(owner.Id, false, dto.Id, null));
        Assert.Equal(ApiErrorCodes.EbookFileMissing, ex.Code);
        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.ResolveFileAsync(owner.Id, false, dto.Id, 424242));
    }

    [Fact]
    public void Storage_RefusesPathsThatEscapeTheRoot()
    {
        Assert.Throws<InvalidOperationException>(() => _kit.Storage.ResolvePath(EbookSource.Upload, "../../etc/passwd"));
        Assert.Throws<InvalidOperationException>(() => _kit.Storage.ResolvePath(EbookSource.Library, "/etc/passwd"));
        Assert.EndsWith(Path.Combine("files", "a.pdf"), _kit.Storage.ResolvePath(EbookSource.Upload, "files/a.pdf"));
    }

    [Fact]
    public void Formats_NormalizeTags_And_TitleFromFileName()
    {
        Assert.Equal(["A", "b"], EbookFormats.ParseTagCsv(" A ; a, b ,, "));
        Assert.Equal(EbookFormats.MaxTags, EbookFormats.NormalizeTags(Enumerable.Range(0, 50).Select(i => "t" + i)).Count);
        Assert.Equal("My Book", EbookFormats.TitleFromFileName("My__Book.PDF"));
        Assert.Equal("pdf", EbookFormats.FormatOf("x.PDF"));
        Assert.Null(EbookFormats.FormatOf("x.exe"));
        Assert.Null(EbookFormats.FormatOf("noext"));
    }

    [Fact]
    public async Task Diagrams_OnlyWhenDone_InReadingOrder_AndHiddenForStrangers()
    {
        var owner = await _kit.UserAsync("owner");
        var other = await _kit.UserAsync("other");
        var book = await _kit.BookAsync("Buch", owner.Id);
        _kit.Db.EbookDiagrams.AddRange(
            new EbookDiagram { EbookId = book.Id, Page = 5, Y = 0.6, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1" },
            new EbookDiagram { EbookId = book.Id, Page = 5, Y = 0.1, Fen = "8/8/8/8/8/8/8/K5k1 b - - 0 1", Label = "7" },
            new EbookDiagram { EbookId = book.Id, Page = 2, Y = 0.5, Fen = "8/8/8/8/8/8/8/K4k2 w - - 0 1" });
        await _kit.Db.SaveChangesAsync();

        var pending = await _kit.Service.GetDiagramsAsync(owner.Id, false, book.Id);
        Assert.Equal("pending", pending.State);
        Assert.Empty(pending.Items);

        book.DiagramState = EbookDiagramState.Done;
        book.DiagramCount = 3;
        await _kit.Db.SaveChangesAsync();
        var done = await _kit.Service.GetDiagramsAsync(owner.Id, false, book.Id);
        Assert.Equal("done", done.State);
        Assert.Equal([2, 5, 5], done.Items.Select(d => d.Page));
        Assert.Equal("7", done.Items[1].Label);
        Assert.Equal(3, (await _kit.Service.GetAsync(owner.Id, false, book.Id)).DiagramCount);

        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.GetDiagramsAsync(other.Id, false, book.Id));

        Assert.Equal(1, await _kit.Service.RescanDiagramsAsync());
        Assert.Equal(EbookDiagramState.Pending, (await _kit.Db.Ebooks.SingleAsync()).DiagramState);

        await _kit.Service.DeleteAsync(owner.Id, false, book.Id);
        Assert.Empty(_kit.Db.EbookDiagrams);
    }

    /// <summary>0.975.0: der Leser bekommt je Diagramm, ob und wie gelöst wird (<c>BookSolverLine.ForReader</c>).</summary>
    [Fact]
    public async Task Diagrams_CarryWhoSolves_FromTheOneRule()
    {
        var owner = await _kit.UserAsync("owner");
        var book = await _kit.BookAsync("Buch", owner.Id);
        book.DiagramState = EbookDiagramState.Done;
        const string fork = "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1";
        _kit.Db.EbookDiagrams.AddRange(
            // Seite am Zug setzt matt.
            new EbookDiagram { EbookId = book.Id, Page = 1, Fen = "6k1/5p1p/5P1Q/8/8/8/8/K7 w - - 0 1", SolutionUci = "h6g7", SolutionSource = "book", SolutionCheck = EbookSolutionCheck.Confirmed },
            // „Alekhine: Move by Move“, S. 154: Schwarz am Zug, Weiß setzt matt.
            new EbookDiagram { EbookId = book.Id, Page = 2, Fen = "3r1k2/P4pbp/2R3p1/8/5P2/6P1/Pn3P1P/4R1K1 b - - 0 30", SolutionUci = "d8a8 c6b6 a8a7 b6b8", SolutionSource = "book", SolutionCheck = EbookSolutionCheck.Confirmed, EngineEval = -9998 },
            // Seite am Zug verliert, die Linie endet nicht matt → nicht bestimmbar.
            new EbookDiagram { EbookId = book.Id, Page = 3, Fen = fork, SolutionUci = "d5c7 e8d7 c7a8", SolutionSource = "book", SolutionCheck = EbookSolutionCheck.Confirmed, EngineEval = -450 },
            // Linie nicht nachspielbar.
            new EbookDiagram { EbookId = book.Id, Page = 4, Fen = fork, SolutionUci = "d5d7", SolutionSource = "book", EngineEval = 500 },
            // Ausgeglichen bzw. ohne Linie: wie bisher.
            new EbookDiagram { EbookId = book.Id, Page = 5, Fen = fork, SolutionUci = "d5c7 e8d7 c7a8", SolutionSource = "book", EngineEval = 20 },
            new EbookDiagram { EbookId = book.Id, Page = 6, Fen = fork });
        await _kit.Db.SaveChangesAsync();

        var items = (await _kit.Service.GetDiagramsAsync(owner.Id, false, book.Id)).Items;

        Assert.Equal([true, true, false, false, true, true], items.Select(d => d.Solvable));
        Assert.Equal([false, true, false, false, false, false], items.Select(d => d.OpponentFirst));
        Assert.Equal("d8a8 c6b6 a8a7 b6b8", items[1].SolutionUci);   // die gespeicherte Linie bleibt unverändert
    }

    [Fact]
    public async Task ReportDiagram_ToggleCountsForManagers_AndListSurvivesRescan()
    {
        var owner = await _kit.UserAsync("owner");
        var reader = await _kit.UserAsync("reader");
        var stranger = await _kit.UserAsync("stranger");
        var g = await _kit.GroupAsync("G", false, reader.Id);
        var book = await _kit.BookAsync("Buch", owner.Id, "pdf", null, g.Id);
        book.DiagramState = EbookDiagramState.Done; book.DiagramCount = 1;
        var d = new EbookDiagram { EbookId = book.Id, Page = 3, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", FontFamily = "Hastings" };
        _kit.Db.EbookDiagrams.Add(d);
        await _kit.Db.SaveChangesAsync();

        Assert.True(await _kit.Service.ReportDiagramAsync(reader.Id, false, book.Id, d.Id, true, " Dame fehlt "));
        Assert.True(await _kit.Service.ReportDiagramAsync(reader.Id, false, book.Id, d.Id, true, null));   // idempotent
        Assert.Single(_kit.Db.EbookDiagramReports);
        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.ReportDiagramAsync(stranger.Id, false, book.Id, d.Id, true, null));
        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Service.ReportDiagramAsync(reader.Id, false, book.Id, 999, true, null));

        var asReader = (await _kit.Service.GetDiagramsAsync(reader.Id, false, book.Id)).Items.Single();
        Assert.True(asReader.ReportedByMe);
        Assert.Equal(0, asReader.ReportCount);   // Zahl nur für Verwalter
        Assert.Equal(1, (await _kit.Service.GetDiagramsAsync(owner.Id, true, book.Id)).Items.Single().ReportCount);

        Assert.False(await _kit.Service.ReportDiagramAsync(reader.Id, false, book.Id, d.Id, false, null));
        Assert.Empty(_kit.Db.EbookDiagramReports);
        await _kit.Service.ReportDiagramAsync(reader.Id, false, book.Id, d.Id, true, " Dame fehlt ");

        var list = await _kit.Service.ListDiagramReportsAsync();
        Assert.Equal("Dame fehlt", list.Single().Note);
        Assert.Equal("Hastings", list.Single().FontFamily);
        _kit.Db.EbookDiagrams.Remove(d); await _kit.Db.SaveChangesAsync();   // Neuerkennung ersetzt die Zeilen
        Assert.False((await _kit.Service.ListDiagramReportsAsync()).Single().DiagramExists);

    }

    [Fact]
    public async Task List_WithDiagrams_OnlyBooksWithAtLeast100RecognisedDiagrams()
    {
        var owner = await _kit.UserAsync("owner");
        var a = await _kit.BookAsync("A", owner.Id);
        var b = await _kit.BookAsync("B", owner.Id);
        var c = await _kit.BookAsync("C", owner.Id);
        var d = await _kit.BookAsync("D", owner.Id);
        a.DiagramState = EbookDiagramState.Done; a.DiagramCount = 100;
        b.DiagramState = EbookDiagramState.Done; b.DiagramCount = 0;
        c.DiagramState = EbookDiagramState.Done; c.DiagramCount = 99;
        d.DiagramState = EbookDiagramState.Pending; d.DiagramCount = 500;
        await _kit.Db.SaveChangesAsync();
        var r = await _kit.Service.ListAsync(owner.Id, false, new EbookQuery { WithDiagrams = true });
        Assert.Equal(["A", "D"], r.Items.Select(i => i.Title).Order());   // D wird neu erkannt: bis dahin gelten die vorhandenen
        Assert.Equal(("done", 500, true), r.Items.Where(i => i.Title == "D").Select(i => (i.DiagramState, i.DiagramCount, i.Processing)).Single());
    }

    [Fact]
    public async Task GetDiagrams_BookBeingReadAgain_ShowsExistingOnes_FirstRunShowsPending()
    {
        var owner = await _kit.UserAsync("owner");
        var again = await _kit.BookAsync("Neu", owner.Id);
        var first = await _kit.BookAsync("Erstmals", owner.Id);
        again.DiagramState = first.DiagramState = EbookDiagramState.Pending;
        again.DiagramCount = 1;
        _kit.Db.EbookDiagrams.Add(new EbookDiagram { EbookId = again.Id, Page = 1, W = 0.1, H = 0.1, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1" });
        await _kit.Db.SaveChangesAsync();
        var shown = await _kit.Service.GetDiagramsAsync(owner.Id, false, again.Id);
        Assert.Equal(("done", 1), (shown.State, shown.Items.Count));
        Assert.Equal("pending", (await _kit.Service.GetDiagramsAsync(owner.Id, false, first.Id)).State);
    }
}
