using RookHub.Api.Exceptions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Tests.Social;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// Aufgabenblätter: Zwischenablage als Sammelkorb, „Als Aufgabenblatt speichern" (Stellungen
/// WANDERN), Umsortieren, Begleittexte — und die Grenzen (fremdes Blatt, kaputte FEN, volles Blatt).
/// </summary>
public class WorksheetServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly WorksheetService _service;

    public WorksheetServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        _service = TestServices.Worksheets(_db);
    }

    public void Dispose() => _db.Dispose();

    private const string Fen1 = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 4 4";
    private const string Fen2 = "8/8/8/4k3/8/4K3/4P3/8 w - - 0 1";

    private async Task<AppUser> CreateUserAsync(string username = "kahalm")
    {
        var user = new AppUser { Username = username, Email = $"{username}@test.com", PasswordHash = "hash", Profile = new UserProfile() };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    private static List<NewWorksheetItemDto> Items(params string[] fens)
        => fens.Select(f => new NewWorksheetItemDto { Fen = f }).ToList();

    [Fact]
    public async Task Clipboard_is_created_on_first_access_and_stays_the_only_one()
    {
        var user = await CreateUserAsync();

        var first = await _service.GetOrCreateClipboardAsync(user.Id);
        var second = await _service.GetOrCreateClipboardAsync(user.Id);

        Assert.Equal(first.Id, second.Id);
        Assert.Single(_db.Worksheets.Where(w => w.UserId == user.Id && w.IsClipboard));
    }

    [Fact]
    public async Task List_shows_the_clipboard_first_even_when_it_was_never_touched()
    {
        var user = await CreateUserAsync();
        await _service.CreateAsync(user.Id, "Mittwochstraining", 4);

        var list = await _service.ListAsync(user.Id);

        Assert.True(list[0].IsClipboard);
        Assert.Equal(2, list.Count);
        Assert.Equal("Mittwochstraining", list[1].Name);
        Assert.Equal(4, list[1].PerPage);
    }

    [Fact]
    public async Task Sending_without_target_lands_in_the_clipboard()
    {
        var user = await CreateUserAsync();

        var result = await _service.AddItemsAsync(user.Id, null, Items(Fen1, Fen2));

        Assert.NotNull(result);
        Assert.True(result!.IsClipboard);
        Assert.Equal(2, result.Added);
        Assert.Equal(2, result.Total);
        var clip = await _service.GetClipboardAsync(user.Id);
        Assert.Equal(new[] { 0, 1 }, clip.Items.Select(i => i.SortOrder));
    }

    [Fact]
    public async Task Sending_the_same_position_twice_does_not_print_it_twice()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));

        var result = await _service.AddItemsAsync(user.Id, null, Items(Fen1, Fen2));

        Assert.Equal(1, result!.Added);
        Assert.Equal(1, result.Skipped);
        Assert.Equal(2, result.Total);
    }

    [Fact]
    public async Task Same_position_from_the_other_side_is_a_separate_task()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));

        var result = await _service.AddItemsAsync(user.Id, null, new List<NewWorksheetItemDto>
        {
            new() { Fen = Fen1, Orientation = "black" },
        });

        Assert.Equal(1, result!.Added);
    }

    [Fact]
    public async Task Broken_fens_are_skipped_instead_of_poisoning_the_sheet()
    {
        var user = await CreateUserAsync();

        var result = await _service.AddItemsAsync(user.Id, null, Items("kaputt", "", Fen1));

        Assert.Equal(1, result!.Added);
        Assert.Equal(2, result.Skipped);
    }

    [Fact]
    public async Task Pattern_diagrams_with_illegal_positions_are_allowed()
    {
        // Kurse enthalten Muster-Diagramme (hier: gar keine Könige) — die gehören aufs Blatt.
        var user = await CreateUserAsync();

        var result = await _service.AddItemsAsync(user.Id, null, Items("8/8/8/3q4/8/8/8/8 w - - 0 1"));

        Assert.Equal(1, result!.Added);
    }

    [Fact]
    public async Task A_full_sheet_says_so_instead_of_silently_swallowing_positions()
    {
        var user = await CreateUserAsync();
        var many = Enumerable.Range(0, WorksheetService.MaxItemsPerSheet + 5)
            .Select(i => new NewWorksheetItemDto { Fen = $"8/8/8/8/8/8/8/{7 - i % 8}K1k4 w - - 0 {i}" })
            .ToList();

        var result = await _service.AddItemsAsync(user.Id, null, many);

        Assert.True(result!.Full);
        Assert.Equal(WorksheetService.MaxItemsPerSheet, result.Total);
    }

    [Fact]
    public async Task Saving_the_clipboard_moves_the_positions_and_leaves_it_empty()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1, Fen2));

        var saved = await _service.SaveClipboardAsAsync(user.Id, "  Mittwochstraining  ", 2);

        Assert.NotNull(saved);
        Assert.Equal("Mittwochstraining", saved!.Name);
        Assert.Equal(2, saved.PerPage);
        Assert.Equal(2, saved.Items.Count);
        var clip = await _service.GetClipboardAsync(user.Id);
        Assert.Empty(clip.Items);
    }

    [Fact]
    public async Task Saving_an_empty_clipboard_creates_nothing()
    {
        var user = await CreateUserAsync();

        Assert.Null(await _service.SaveClipboardAsAsync(user.Id, "Leer", null));
        Assert.Empty(_db.Worksheets.Where(w => !w.IsClipboard));
    }

    [Fact]
    public async Task Reordering_with_a_partial_list_keeps_every_position()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1, Fen2, "8/8/8/8/8/8/4K3/4k3 w - - 0 1"));
        var clip = await _service.GetClipboardAsync(user.Id);
        var ids = clip.Items.Select(i => i.Id).ToList();

        var reordered = await _service.ReorderAsync(user.Id, clip.Id, new List<int> { ids[2], ids[0] });

        Assert.Equal(new[] { ids[2], ids[0], ids[1] }, reordered!.Items.Select(i => i.Id));
    }

    [Fact]
    public async Task Heading_and_text_can_be_set_per_position()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var clip = await _service.GetClipboardAsync(user.Id);

        var updated = await _service.UpdateItemAsync(user.Id, clip.Id, clip.Items[0].Id, new UpdateWorksheetItemDto
        {
            Heading = "Grundreihenschwäche",
            Text = "Weiß droht Matt — wie verteidigt Schwarz?",
            Orientation = "black",
        });

        Assert.Equal("Grundreihenschwäche", updated!.Heading);
        Assert.Equal("black", updated.Orientation);
    }

    [Fact]
    public async Task Deleting_the_clipboard_only_empties_it()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var clip = await _service.GetClipboardAsync(user.Id);

        Assert.True(await _service.DeleteAsync(user.Id, clip.Id));

        var after = await _service.GetClipboardAsync(user.Id);
        Assert.Equal(clip.Id, after.Id);
        Assert.Empty(after.Items);
    }

    [Fact]
    public async Task Deleting_a_named_sheet_removes_it_with_its_positions()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var sheet = await _service.SaveClipboardAsAsync(user.Id, "Weg damit", null);

        Assert.True(await _service.DeleteAsync(user.Id, sheet!.Id));

        Assert.Null(await _service.GetAsync(user.Id, sheet.Id));
        Assert.Empty(_db.WorksheetItems.Where(i => i.WorksheetId == sheet.Id));
    }

    [Fact]
    public async Task A_foreign_sheet_is_neither_readable_nor_writable()
    {
        var owner = await CreateUserAsync("owner");
        var stranger = await CreateUserAsync("stranger");
        await _service.AddItemsAsync(owner.Id, null, Items(Fen1));
        var sheet = await _service.SaveClipboardAsAsync(owner.Id, "Meins", null);

        Assert.Null(await _service.GetAsync(stranger.Id, sheet!.Id));
        Assert.Null(await _service.AddItemsAsync(stranger.Id, sheet.Id, Items(Fen2)));
        Assert.Null(await _service.ReorderAsync(stranger.Id, sheet.Id, new List<int>()));
        Assert.False(await _service.DeleteAsync(stranger.Id, sheet.Id));
        Assert.Null(await _service.UpdateItemAsync(stranger.Id, sheet.Id, sheet.Items[0].Id, new UpdateWorksheetItemDto { Heading = "geklaut" }));
    }

    [Fact]
    public async Task The_clipboard_keeps_its_name_when_someone_tries_to_rename_it()
    {
        var user = await CreateUserAsync();
        var clip = await _service.GetClipboardAsync(user.Id);

        var updated = await _service.UpdateAsync(user.Id, clip.Id, new UpdateWorksheetDto { Name = "Heimlich benannt", PerPage = 2 });

        Assert.Equal(string.Empty, updated!.Name);
        Assert.Equal(2, updated.PerPage);
    }

    // ===== Themen =====

    [Fact]
    public async Task Themes_are_set_on_the_sheet_and_come_back_in_the_list()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Mittwoch", null);

        var updated = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto
        {
            Themes = new List<string> { "rookEndgame", "Turmendspiel" },
        });

        Assert.Equal(new[] { "rookEndgame", "Turmendspiel" }, updated!.Themes);
        var listed = (await _service.ListAsync(user.Id)).First(w => !w.IsClipboard);
        Assert.Equal(new[] { "rookEndgame", "Turmendspiel" }, listed.Themes);
    }

    [Fact]
    public async Task Themes_untouched_when_the_update_does_not_mention_them()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Mittwoch", null);
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Themes = new List<string> { "fork" } });

        var renamed = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Name = "Donnerstag" });

        Assert.Equal(new[] { "fork" }, renamed!.Themes);
        Assert.Equal("Donnerstag", renamed.Name);
    }

    [Fact]
    public async Task An_empty_theme_list_clears_them()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Mittwoch", null);
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Themes = new List<string> { "fork" } });

        var cleared = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Themes = new List<string>() });

        Assert.Empty(cleared!.Themes);
    }

    [Fact]
    public async Task The_source_themes_of_a_sent_position_ride_along_for_the_suggestions()
    {
        var user = await CreateUserAsync();

        await _service.AddItemsAsync(user.Id, null, new List<NewWorksheetItemDto>
        {
            new() { Fen = Fen1, SourceThemes = "backRankMate fork" },
        });

        var clip = await _service.GetClipboardAsync(user.Id);
        Assert.Equal("backRankMate fork", clip.Items[0].SourceThemes);
    }

    [Fact]
    public void Themes_are_trimmed_deduplicated_and_capped()
    {
        var normalized = WorksheetService.NormalizeThemes(new[]
        {
            "  fork  ", "FORK", "", "rook,endgame", new string('x', 60),
        });

        Assert.Equal("fork", normalized[0]);                       // getrimmt
        Assert.Equal(3, normalized.Count);                          // „FORK" ist dasselbe Fach
        Assert.Equal("rook endgame", normalized[1]);                // Komma trennt die Spalte → Leerzeichen
        Assert.Equal(40, normalized[2].Length);                     // auf Spaltenbreite gekappt
    }

    [Fact]
    public void At_most_twelve_themes_fit_on_a_sheet()
        => Assert.Equal(12, WorksheetService.NormalizeThemes(
            Enumerable.Range(0, 20).Select(i => $"thema{i}")).Count);

    // ===== Teilen =====

    [Fact]
    public async Task Sharing_creates_a_link_and_keeps_it_on_a_second_call()
    {
        // Ein zweites „Teilen" darf kein neues Token geben — sonst wären gedruckte QR-Codes tot.
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var sheet = await _service.SaveClipboardAsAsync(user.Id, "Mittwoch", null);

        var first = await _service.ShareAsync(user.Id, sheet!.Id);
        var second = await _service.ShareAsync(user.Id, sheet.Id);

        Assert.False(string.IsNullOrWhiteSpace(first));
        Assert.Matches(ShareTokensTests.Format, first);
        Assert.Equal(first, second);
    }

    [Fact]
    public async Task New_named_sheets_are_shared_by_default_the_clipboard_is_not()
    {
        // Nutzerwunsch 02.12.2026: Teilen ist Standard — der QR-Code steht schon auf dem ersten Ausdruck.
        var user = await CreateUserAsync();
        var created = await _service.CreateAsync(user.Id, "Kapitel 3", null);
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var saved = await _service.SaveClipboardAsAsync(user.Id, "Mittwoch", null);
        var clip = await _service.GetClipboardAsync(user.Id);

        Assert.Matches(ShareTokensTests.Format, created.ShareToken!);
        Assert.Matches(ShareTokensTests.Format, saved!.ShareToken!);
        Assert.NotEqual(created.ShareToken, saved.ShareToken);
        Assert.Equal("Kapitel 3", (await _service.GetSharedAsync(created.ShareToken!))!.Name);
        Assert.Null(clip.ShareToken);
        // Teilen bleibt idempotent, Abschalten bleibt möglich.
        Assert.Equal(created.ShareToken, await _service.ShareAsync(user.Id, created.Id));
        Assert.True(await _service.UnshareAsync(user.Id, created.Id));
        Assert.Null(await _service.GetSharedAsync(created.ShareToken!));
    }

    [Fact]
    public async Task The_clipboard_cannot_be_shared_it_is_a_workbench()
    {
        var user = await CreateUserAsync();
        var clip = await _service.GetClipboardAsync(user.Id);

        Assert.Null(await _service.ShareAsync(user.Id, clip.Id));
    }

    [Fact]
    public async Task Stopping_the_sharing_kills_the_old_link_for_good()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));
        var sheet = await _service.SaveClipboardAsAsync(user.Id, "Mittwoch", null);
        var token = await _service.ShareAsync(user.Id, sheet!.Id);

        Assert.True(await _service.UnshareAsync(user.Id, sheet.Id));

        Assert.Null(await _service.GetSharedAsync(token!));
        var again = await _service.ShareAsync(user.Id, sheet.Id);
        Assert.NotEqual(token, again);   // neues Teilen = neuer Link
    }

    [Fact]
    public async Task The_shared_sheet_carries_the_positions_with_their_solutions()
    {
        var user = await CreateUserAsync();
        await _service.AddItemsAsync(user.Id, null, new List<NewWorksheetItemDto>
        {
            new() { Fen = Fen1, Orientation = "black", Heading = "Grundreihe", Text = "Wie geht es weiter?", SolutionMoves = "e1e2 d8d1" },
            new() { Fen = Fen2 },
        });
        var sheet = await _service.SaveClipboardAsAsync(user.Id, "Mittwoch", null);
        var token = await _service.ShareAsync(user.Id, sheet!.Id);

        var shared = await _service.GetSharedAsync(token!);

        Assert.Equal("Mittwoch", shared!.Name);
        Assert.Equal(2, shared.Items.Count);
        Assert.Equal("Grundreihe", shared.Items[0].Heading);
        Assert.Equal("e1e2 d8d1", shared.Items[0].SolutionMoves);
        Assert.Equal(string.Empty, shared.Items[1].SolutionMoves);   // ohne Lösung = nur zum Rechnen
    }

    [Fact]
    public async Task An_unknown_token_is_simply_not_found()
        => Assert.Null(await _service.GetSharedAsync("gibtsnicht"));

    [Fact]
    public async Task A_foreign_sheet_cannot_be_shared_or_unshared()
    {
        var owner = await CreateUserAsync("owner2");
        var stranger = await CreateUserAsync("stranger2");
        await _service.AddItemsAsync(owner.Id, null, Items(Fen1));
        var sheet = await _service.SaveClipboardAsAsync(owner.Id, "Meins", null);

        Assert.Null(await _service.ShareAsync(stranger.Id, sheet!.Id));
        Assert.False(await _service.UnshareAsync(stranger.Id, sheet.Id));
    }

    [Theory]
    [InlineData("e2e4 e7e5", "e2e4 e7e5")]
    [InlineData("e7e8q", "e7e8q")]
    [InlineData("  e2e4   e7e5  ", "e2e4 e7e5")]
    [InlineData("e2e4 <script> e7e5", "e2e4 e7e5")]
    [InlineData("z9z9", "")]
    [InlineData(null, "")]
    public void Only_real_uci_halfmoves_survive_as_a_solution(string? raw, string expected)
        => Assert.Equal(expected, WorksheetService.CleanUciMoves(raw));

    [Fact]
    public void An_absurdly_long_solution_is_cut_to_fit_the_column()
    {
        var long_ = string.Join(' ', Enumerable.Repeat("e2e4", 400));   // 1999 Zeichen

        var cleaned = WorksheetService.CleanUciMoves(long_);

        Assert.True(cleaned.Length <= 1000);
        Assert.StartsWith("e2e4 e2e4", cleaned);
    }

    [Theory]
    [InlineData(1, 1)]
    [InlineData(2, 2)]
    [InlineData(4, 4)]
    [InlineData(6, 6)]
    [InlineData(8, 8)]
    [InlineData(9, 9)]
    [InlineData(12, 12)]
    [InlineData(16, 16)]
    [InlineData(5, 6)]
    [InlineData(20, 6)]
    [InlineData(null, 6)]
    public void Only_the_offered_densities_fit_on_a_page(int? requested, int expected)
        => Assert.Equal(expected, WorksheetService.NormalizePerPage(requested));

    // ===== Brett-Thema + Beschreibung (Wunsch 02.12.2026) =====

    [Fact]
    public async Task Board_theme_is_stored_unknown_values_are_ignored_and_the_shared_page_carries_it()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Mittwoch", null);
        Assert.Null(sheet.BoardTheme);                     // Standard (Schwarzweiß) entscheidet das Frontend

        var green = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { BoardTheme = "green" });
        Assert.Equal("green", green!.BoardTheme);
        var still = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { BoardTheme = "realwood" });
        Assert.Equal("green", still!.BoardTheme);

        Assert.Equal("green", (await _service.GetSharedAsync(sheet.ShareToken!))!.BoardTheme);
        Assert.Equal("green", (await _service.ListAsync(user.Id)).Single(w => w.Id == sheet.Id).BoardTheme);
    }

    [Fact]
    public async Task Description_is_set_on_create_editable_and_private()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Discovered attack", null,
            "  Aus Kurs „1001 Chess Exercises for Beginners“ (#452), Kapitel „Discovered attack“  ");
        Assert.Equal("Aus Kurs „1001 Chess Exercises for Beginners“ (#452), Kapitel „Discovered attack“", sheet.Description);
        Assert.Equal(sheet.Description, (await _service.ListAsync(user.Id)).Single(w => w.Id == sheet.Id).Description);

        // Die geteilte Seite kennt KEIN Beschreibungsfeld.
        Assert.Null(typeof(SharedWorksheetDto).GetProperty("Description"));

        var edited = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Description = "Für U12" });
        Assert.Equal("Für U12", edited!.Description);
        var untouched = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { PerPage = 9 });
        Assert.Equal("Für U12", untouched!.Description);
        Assert.Equal(9, untouched.PerPage);
        var cleared = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { Description = "   " });
        Assert.Null(cleared!.Description);
    }

    [Fact]
    public async Task Info_lines_arrive_disabled_in_order_and_stay_off_the_shared_page_until_switched_on()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Discovered attack", null);
        await _service.AddItemsAsync(user.Id, sheet.Id, new List<NewWorksheetItemDto>
        {
            new() { Fen = Fen1, IsInfoLine = true, Source = WorksheetItemSource.Book, SourceId = 1 },
            new() { Fen = Fen2, Source = WorksheetItemSource.Book, SourceId = 2 },
        });

        var loaded = (await _service.GetAsync(user.Id, sheet.Id))!;
        Assert.Equal(new[] { 1, 2 }, loaded.Items.Select(i => i.SourceId!.Value));   // Kursreihenfolge
        Assert.True(loaded.Items[0].IsInfoLine);
        Assert.True(loaded.Items[0].IsDisabled);
        Assert.False(loaded.Items[1].IsInfoLine);
        Assert.False(loaded.Items[1].IsDisabled);
        Assert.Single((await _service.GetSharedAsync(sheet.ShareToken!))!.Items);

        // Alle Info-Linien einschalten → auf der geteilten Seite; einzeln wieder aus.
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { InfoLinesEnabled = true });
        Assert.Equal(2, (await _service.GetSharedAsync(sheet.ShareToken!))!.Items.Count);
        var info = loaded.Items[0];
        var off = await _service.UpdateItemAsync(user.Id, sheet.Id, info.Id, new UpdateWorksheetItemDto { IsDisabled = true });
        Assert.True(off!.IsDisabled);
        Assert.Single((await _service.GetSharedAsync(sheet.ShareToken!))!.Items);

        // Normale Aufgaben lassen sich genauso ausschalten; der Sammelschalter rührt sie nicht an.
        await _service.UpdateItemAsync(user.Id, sheet.Id, loaded.Items[1].Id, new UpdateWorksheetItemDto { IsDisabled = true });
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { InfoLinesEnabled = true });
        var after = (await _service.GetAsync(user.Id, sheet.Id))!;
        Assert.False(after.Items[0].IsDisabled);
        Assert.True(after.Items[1].IsDisabled);
    }

    [Fact]
    public async Task Saving_the_clipboard_keeps_its_board_theme()
    {
        var user = await CreateUserAsync();
        var clip = await _service.GetClipboardAsync(user.Id);
        await _service.UpdateAsync(user.Id, clip.Id, new UpdateWorksheetDto { BoardTheme = "bwgray" });
        await _service.AddItemsAsync(user.Id, null, Items(Fen1));

        var saved = await _service.SaveClipboardAsAsync(user.Id, "Mittwoch", null);

        Assert.Equal("bwgray", saved!.BoardTheme);
    }

    [Fact]
    public async Task All_white_to_move_is_a_display_option_the_stored_fen_stays_and_list_and_shared_page_carry_it()
    {
        var user = await CreateUserAsync();
        var sheet = await _service.CreateAsync(user.Id, "Mittwoch", null);
        await _service.AddItemsAsync(user.Id, sheet.Id, Items(Fen1));
        Assert.False(sheet.AllWhiteToMove);

        var on = await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { AllWhiteToMove = true });

        Assert.True(on!.AllWhiteToMove);
        Assert.Equal(Fen1, on.Items[0].Fen);   // gespiegelt wird nur in der Anzeige
        Assert.True((await _service.ListAsync(user.Id)).Single(w => w.Id == sheet.Id).AllWhiteToMove);
        var shared = (await _service.GetSharedAsync(on.ShareToken!))!;
        Assert.True(shared.AllWhiteToMove);
        Assert.Equal(Fen1, shared.Items[0].Fen);

        // Eine Änderung ohne den Schalter lässt ihn stehen; ausdrücklich false schaltet ab.
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { PerPage = 4 });
        Assert.True((await _service.GetAsync(user.Id, sheet.Id))!.AllWhiteToMove);
        await _service.UpdateAsync(user.Id, sheet.Id, new UpdateWorksheetDto { AllWhiteToMove = false });
        Assert.False((await _service.GetAsync(user.Id, sheet.Id))!.AllWhiteToMove);
    }

    // ===== Mitbearbeiter (1.144.0) =====

    private async Task<(AppUser Owner, AppUser Helper, WorksheetDto Sheet)> SharedSheetAsync()
    {
        var owner = await CreateUserAsync("trainer");
        var helper = await CreateUserAsync("kollege");
        await _service.AddItemsAsync(owner.Id, null, Items(Fen1, Fen2));
        var sheet = await _service.SaveClipboardAsAsync(owner.Id, "Gabeln", null);
        await _service.UpdateAsync(owner.Id, sheet!.Id, new UpdateWorksheetDto { Description = "nur für mich" });
        var added = await _service.AddCollaboratorsAsync(owner.Id, sheet.Id, new List<int> { helper.Id });
        Assert.Equal(1, added!.Shared);
        return (owner, helper, (await _service.GetAsync(owner.Id, sheet.Id))!);
    }

    [Fact]
    public async Task A_collaborator_can_read_extend_reorder_and_edit_the_sheet_without_being_a_friend()
    {
        var (owner, helper, sheet) = await SharedSheetAsync();

        var seen = await _service.GetAsync(helper.Id, sheet.Id);
        Assert.NotNull(seen);
        Assert.False(seen!.IsOwner);
        Assert.Equal("trainer", seen.OwnerName);
        Assert.Null(seen.Description);   // Besitzer-Notiz bleibt privat
        Assert.Equal(1, seen.CollaboratorCount);

        Assert.NotNull(await _service.AddItemsAsync(helper.Id, sheet.Id, Items("8/8/8/8/8/2k5/8/K7 w - - 0 1")));
        Assert.NotNull(await _service.UpdateItemAsync(helper.Id, sheet.Id, sheet.Items[0].Id, new UpdateWorksheetItemDto { Heading = "Aufgabe 1" }));
        Assert.NotNull(await _service.ReorderAsync(helper.Id, sheet.Id, sheet.Items.Select(i => i.Id).Reverse().ToList()));
        Assert.NotNull(await _service.UpdateAsync(helper.Id, sheet.Id, new UpdateWorksheetDto { Name = "Gabeln II", Description = "überschrieben" }));
        Assert.True(await _service.DeleteItemAsync(helper.Id, sheet.Id, sheet.Items[1].Id));

        var mine = (await _service.GetAsync(owner.Id, sheet.Id))!;
        Assert.Equal("Gabeln II", mine.Name);
        Assert.Equal("nur für mich", mine.Description);   // Mitbearbeiter darf die Notiz nicht ändern
        Assert.Equal(2, mine.Items.Count);
    }

    [Fact]
    public async Task Owner_only_actions_are_forbidden_for_a_collaborator_and_strangers_still_see_nothing()
    {
        var (owner, helper, sheet) = await SharedSheetAsync();
        var stranger = await CreateUserAsync("fremd");

        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ForbiddenException>(() => _service.DeleteAsync(helper.Id, sheet.Id));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ForbiddenException>(() => _service.ShareAsync(helper.Id, sheet.Id));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ForbiddenException>(() => _service.UnshareAsync(helper.Id, sheet.Id));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ForbiddenException>(
            () => _service.AddCollaboratorsAsync(helper.Id, sheet.Id, new List<int> { stranger.Id }));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ForbiddenException>(
            () => _service.RemoveCollaboratorAsync(helper.Id, sheet.Id, owner.Id));

        Assert.Null(await _service.GetAsync(stranger.Id, sheet.Id));
        Assert.Null(await _service.GetCollaboratorsAsync(stranger.Id, sheet.Id));
        Assert.Null(await _service.AddCollaboratorsAsync(stranger.Id, sheet.Id, new List<int> { stranger.Id }));
        Assert.False(await _service.RemoveCollaboratorAsync(stranger.Id, sheet.Id, helper.Id));
        Assert.Null(await _service.UpdateItemAsync(stranger.Id, sheet.Id, sheet.Items[0].Id, new UpdateWorksheetItemDto { Heading = "x" }));
        Assert.NotNull(await _service.GetAsync(owner.Id, sheet.Id));
    }

    [Fact]
    public async Task Sharing_skips_self_unknown_and_duplicates_and_rings_the_bell_once()
    {
        var (owner, helper, sheet) = await SharedSheetAsync();

        var again = await _service.AddCollaboratorsAsync(owner.Id, sheet.Id, new List<int> { helper.Id, owner.Id, 999_999 });
        Assert.Equal(0, again!.Shared);
        Assert.Equal(new[] { "duplicate", "not_found", "self" }, again.Skipped.Select(s => s.Reason).OrderBy(r => r));

        var bell = Assert.Single(_db.Notifications.Where(n => n.UserId == helper.Id));
        Assert.Equal(NotificationType.WorksheetShared, bell.Type);
        Assert.Equal($"/worksheets/{sheet.Id}", bell.Link);
        Assert.Contains("Gabeln", bell.DataJson);
    }

    [Fact]
    public async Task Shared_sheets_appear_in_the_list_of_the_collaborator_after_his_own()
    {
        var (_, helper, sheet) = await SharedSheetAsync();
        await _service.CreateAsync(helper.Id, "Eigenes", null);

        var list = await _service.ListAsync(helper.Id);
        var shared = list.Single(w => w.Id == sheet.Id);
        Assert.False(shared.IsOwner);
        Assert.Equal("trainer", shared.OwnerName);
        Assert.Null(shared.Description);
        Assert.True(list.FindIndex(w => w.Name == "Eigenes") < list.FindIndex(w => w.Id == sheet.Id));
    }

    [Fact]
    public async Task A_collaborator_can_leave_and_the_owner_can_remove_him()
    {
        var (owner, helper, sheet) = await SharedSheetAsync();
        Assert.Single((await _service.GetCollaboratorsAsync(helper.Id, sheet.Id))!);

        Assert.True(await _service.RemoveCollaboratorAsync(helper.Id, sheet.Id, helper.Id));
        Assert.Null(await _service.GetAsync(helper.Id, sheet.Id));

        await _service.AddCollaboratorsAsync(owner.Id, sheet.Id, new List<int> { helper.Id });
        Assert.True(await _service.RemoveCollaboratorAsync(owner.Id, sheet.Id, helper.Id));
        Assert.Empty((await _service.GetCollaboratorsAsync(owner.Id, sheet.Id))!);
    }

    [Fact]
    public async Task A_stale_base_version_is_rejected_instead_of_silently_overwriting()
    {
        var (owner, helper, sheet) = await SharedSheetAsync();
        var stale = sheet.Version;

        var updated = await _service.UpdateItemAsync(helper.Id, sheet.Id, sheet.Items[0].Id,
            new UpdateWorksheetItemDto { Text = "vom Kollegen", BaseVersion = stale });
        Assert.Equal(stale + 1, updated!.SheetVersion);

        var ex = await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() => _service.UpdateItemAsync(owner.Id, sheet.Id,
            sheet.Items[0].Id, new UpdateWorksheetItemDto { Text = "vom Trainer", BaseVersion = stale }));
        Assert.Equal(RookHub.Api.Exceptions.ApiErrorCodes.WorksheetConflict, ex.Code);
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(
            () => _service.UpdateAsync(owner.Id, sheet.Id, new UpdateWorksheetDto { Name = "x", BaseVersion = stale }));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(
            () => _service.ReorderAsync(owner.Id, sheet.Id, new List<int>(), stale));
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() => _service.ClearAsync(owner.Id, sheet.Id, stale));

        var fresh = (await _service.GetAsync(owner.Id, sheet.Id))!;
        Assert.Equal("vom Kollegen", fresh.Items.Single(i => i.Id == sheet.Items[0].Id).Text);
        Assert.NotNull(await _service.UpdateAsync(owner.Id, sheet.Id, new UpdateWorksheetDto { Name = "ok", BaseVersion = fresh.Version }));
    }

    [Fact]
    public async Task The_clipboard_cannot_get_collaborators()
    {
        var owner = await CreateUserAsync("clipowner");
        var other = await CreateUserAsync("clipother");
        var clip = await _service.GetOrCreateClipboardAsync(owner.Id);
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.DomainValidationException>(
            () => _service.AddCollaboratorsAsync(owner.Id, clip.Id, new List<int> { other.Id }));
    }

    // ===== Gleichzeitige Änderungen =====

    /// <summary>Ein zweiter Mitbearbeiter speichert zwischen Laden und Speichern des ersten.</summary>
    private static (AppDbContext Mine, AppDbContext Other) Racing(Func<AppDbContext, Task> otherWrites)
    {
        var name = Guid.NewGuid().ToString();
        var other = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).Options);
        var mine = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name)
            .AddInterceptors(new BeforeSaveInterceptor(_ => true, async () => { await otherWrites(other); other.ChangeTracker.Clear(); })).Options);
        return (mine, other);
    }

    private static async Task<(int UserId, int SheetId)> SeedSheetAsync(AppDbContext db)
    {
        var user = new AppUser { Username = "paul", PasswordHash = "h", Profile = new UserProfile() };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var sheet = await TestServices.Worksheets(db).CreateAsync(user.Id, "Blatt", 6);
        db.ChangeTracker.Clear();
        return (user.Id, sheet.Id);
    }

    [Fact]
    public async Task Update_with_a_base_version_reports_a_change_made_while_saving()
    {
        var (userId, sheetId) = (0, 0);
        var (mine, other) = Racing(db => TestServices.Worksheets(db).UpdateAsync(userId, sheetId, new UpdateWorksheetDto { Name = "vom anderen" }));
        await using var _1 = mine; await using var _2 = other;
        (userId, sheetId) = await SeedSheetAsync(other);
        var version = (await other.Worksheets.AsNoTracking().SingleAsync()).Version;

        var ex = await Assert.ThrowsAsync<ConflictException>(() => TestServices.Worksheets(mine)
            .UpdateAsync(userId, sheetId, new UpdateWorksheetDto { Name = "meins", BaseVersion = version }));

        Assert.Equal(ApiErrorCodes.WorksheetConflict, ex.Code);
        Assert.Equal("vom anderen", (await other.Worksheets.AsNoTracking().SingleAsync()).Name);
    }

    /// <summary>Mehrere Zeilen in einem Speichern prüft <c>ConcurrentEditsSqlTests</c> — InMemory macht ein halbes nicht rückgängig.</summary>
    [Fact]
    public async Task Without_a_base_version_both_changes_survive_and_both_count()
    {
        var (userId, sheetId) = (0, 0);
        var (mine, other) = Racing(db => TestServices.Worksheets(db).AddItemsAsync(userId, sheetId, Items(Fen1)));
        await using var _1 = mine; await using var _2 = other;
        (userId, sheetId) = await SeedSheetAsync(other);
        var version = (await other.Worksheets.AsNoTracking().SingleAsync()).Version;

        var saved = await TestServices.Worksheets(mine).UpdateAsync(userId, sheetId, new UpdateWorksheetDto { Name = "meins" });

        Assert.Equal((version + 2, "meins", Fen1), (saved!.Version, saved.Name, Assert.Single(saved.Items).Fen));
        var sheet = await other.Worksheets.AsNoTracking().Include(w => w.Items).SingleAsync();
        Assert.Equal((version + 2, "meins", 1), (sheet.Version, sheet.Name, sheet.Items.Count));
    }
}
