using System.Text.Json.Nodes;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Social;
using RookHub.Api.Controllers.Scoresheet;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Tests.Scoresheet;

/// <summary>Mehrere Seiten, Kästen je Seite und die Anweisungen an das Modell.</summary>
public class ScoresheetScanPagesTests : ScoresheetScanServiceTestBase
{
    /// <summary>Wunsch 2026-10-06: auch über einen LeagueHub-Teilen-Link geht ein Formular über mehrere Blätter.</summary>
    [Fact]
    public async Task CreateAnonymous_SeveralPhotos_AreOneScanWithPages()
    {
        var (scan, key, reason) = await _service.CreateAnonymousAsync(
            new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "s1.jpg"), new ScoresheetUpload(Jpeg(), "image/jpeg", "s2.jpg") },
            "auto", null, "iphash");

        Assert.Null(reason);
        Assert.NotNull(key);
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((2, ScoresheetScan.PurposeLeague), (row.PageCount, row.Purpose));
        Assert.Equal(2, (await _db.ScoresheetScanPages.SingleAsync()).Page);
        Assert.Equal(2, scan!.PageCount);
        var anon = ScoresheetScanService.ScanActor.Anonymous(key!);
        Assert.NotNull(await _service.LeagueScanPhotoAsync(anon, null, 2));
        Assert.Null(await _service.LeagueScanPhotoAsync(anon, null, 3));
        Assert.Null(await _service.LeagueScanPhotoAsync(ScoresheetScanService.ScanActor.Anonymous("fremd"), null, 2));
    }

    // ── Mehrere Seiten (0.600.0, Wunsch 2026-09-29: „2. Bild für 2. Seite von Partieformular (+ 3. Seite)") ──────────

    /// <summary>Beide Fotos gehen in EINEN Aufruf, jeder Eintrag kennt seine Seite, und jeder Kasten wird in den Pixeln
    /// SEINER Seite umgerechnet (Seite 1: 40×30, Seite 2: 80×50).</summary>
    [Fact]
    public async Task MultiPage_ReadsAllPhotosInOneCall_AndBoxesFollowTheirPage()
    {
        var u = await UserAsync();
        var json = JsonNode.Parse(Answer(Written))!;
        var moves = json["moves"]!.AsArray();
        for (var i = 0; i < moves.Count; i++) moves[i]!["page"] = i < 40 ? 1 : 2;
        moves[0]!["box"] = new JsonArray(4, 3, 8, 6);            // Seite 1 (40×30) → 100,100,200,200
        moves[40]!["box"] = new JsonArray(8, 5, 16, 10);          // Seite 2 (80×50) → 100,100,200,200
        moves[41]!["page"] = 7;                                   // Unsinn → auf die letzte Seite geklemmt
        _vision.Answers.Enqueue(new(json.ToJsonString(), null));

        var (created, reason) = await _service.CreateAsync(u.Id, new[]
        {
            new ScoresheetUpload(Jpeg(), "image/jpeg", "blatt1.jpg"),
            new ScoresheetUpload(Jpeg(80, 50), "image/jpeg", "blatt2.jpg"),
        }, "de");
        Assert.Null(reason);
        Assert.Equal(2, created!.PageCount);
        Assert.Equal(created.Id, await _service.ClaimNextAsync(default));
        await _service.ProcessAsync(created.Id, default);

        Assert.Equal(new[] { 2 }, _vision.PageCounts);
        Assert.Contains("continues over 2 photos", _vision.Instructions[0]);
        Assert.Contains("page 2 is 80 × 50 pixels", _vision.Instructions[0]);
        var scan = (await _service.GetAsync(u.Id, created.Id))!;
        Assert.Equal("done", scan.Status);
        var state = (await _service.EditStateAsync(u.Id, scan.SavedGameId!.Value))!;
        Assert.Equal(2, state.PageCount);
        Assert.Equal(state.Written.Count, state.Pages.Count);
        Assert.Equal(1, state.Pages[39]);
        Assert.Equal(2, state.Pages[40]);
        Assert.Equal(2, state.Pages[41]);
        Assert.Equal(new[] { 100, 100, 200, 200 }, state.Boxes[0]);
        Assert.Equal(new[] { 100, 100, 200, 200 }, state.Boxes[40]);

        // Das Foto je Seite; eine Seite, die es nicht gibt, ist keine.
        var page2 = (await _service.PhotoForGameAsync(u.Id, scan.SavedGameId.Value, 2))!.Value;
        Assert.Equal("blatt2.jpg", page2.FileName);
        Assert.Equal(2, page2.PageCount);
        Assert.Null(await _service.PhotoForGameAsync(u.Id, scan.SavedGameId.Value, 3));
        // Der Foto-Dialog blättert über den Header — ohne die Einlesung abzufragen.
        var ctrl = Controller(u.Id);
        Assert.IsType<FileContentResult>(await ctrl.Photo(scan.SavedGameId.Value, page: 2));
        Assert.Equal("2", ctrl.Response.Headers["X-Page-Count"].ToString());

        // Partie löschen: alle Fotos gehen, die Einlesung bleibt fürs Kontingent.
        Assert.True(await _games.DeleteAsync(u.Id, scan.SavedGameId.Value));
        _db.ChangeTracker.Clear();
        Assert.Empty(_db.ScoresheetScanPages);
        Assert.Empty((await _db.ScoresheetScans.SingleAsync()).Photo);
    }

    [Fact]
    public async Task MultiPage_AtMostThreePhotos_AndOneReadingForTheDay()
    {
        var u = await UserAsync();
        var four = Enumerable.Range(1, 4).Select(i => new ScoresheetUpload(Jpeg(), "image/jpeg", $"{i}.jpg")).ToList();
        Assert.Equal("tooManyPages", (await _service.CreateAsync(u.Id, four, "de")).Reason);
        Assert.Null((await _service.CreateAsync(u.Id, four.Take(3).ToList(), "de")).Reason);
        Assert.Equal(2, await _db.ScoresheetScanPages.CountAsync());
        // Drei Seiten sind EINE Einlesung — die des Tages ist damit verbraucht.
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    [Fact]
    public void MultiPage_PromptAndSchema_OnlyChangeWithMoreThanOnePage()
    {
        // Eine Seite: wörtlich der bisherige Auftrag und das bisherige Schema (die Referenz-Lesungen hängen daran).
        Assert.Equal(ScoresheetPrompt.FirstRead("de", (1500, 2000)), ScoresheetPrompt.FirstRead("de", new[] { (1500, 2000) }, 1));
        Assert.DoesNotContain("page", ScoresheetPrompt.FirstRead("de", (1500, 2000)));
        var single = ScoresheetPrompt.Schema()["properties"].GetProperty("moves").GetProperty("items");
        Assert.False(single.GetProperty("properties").TryGetProperty("page", out _));

        var multi = ScoresheetPrompt.Schema(multiPage: true)["properties"].GetProperty("moves").GetProperty("items");
        Assert.Equal("integer", multi.GetProperty("properties").GetProperty("page").GetProperty("type").GetString());
        Assert.Contains("page", multi.GetProperty("required").EnumerateArray().Select(e => e.GetString()));
        var prompt = ScoresheetPrompt.FirstRead("de", new[] { (1500, 2000), (1500, 1900) }, 2);
        Assert.Contains("ONE game continues over 2 photos", prompt);
        Assert.Contains("page 1 is 1500 × 2000 pixels, page 2 is 1500 × 1900 pixels", prompt);
        Assert.Contains("\"page\"", prompt);
        var repair = ScoresheetPrompt.Repair("de", "{}", new[] { "e4" }, 1, new ScannedPly("e5", "e5"),
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", new[] { "e5" }, new[] { (1500, 2000), (1500, 1900) }, 2);
        Assert.Contains("ONE game continues over 2 photos", repair);
    }

    [Fact]
    public void ClaudeContent_LabelsEachPage_OnlyWithMoreThanOnePhoto()
    {
        var one = ClaudeScoresheetVisionClient.Content(new[] { new byte[] { 1 } }, "read");
        Assert.Equal(2, one.Count);                              // Foto, Auftrag — wie bisher
        var two = ClaudeScoresheetVisionClient.Content(new[] { new byte[] { 1 }, new byte[] { 2 } }, "read");
        Assert.Equal(5, two.Count);                              // „Page 1:", Foto, „Page 2:", Foto, Auftrag
        Assert.True(two[0].TryPickText(out var label) && label.Text == "Page 1:");
        Assert.True(two[2].TryPickText(out var label2) && label2.Text == "Page 2:");
    }

    /// <summary>1.146.0: Kästen auf dem weiteren Foto (Exemplar des Gegners) stehen in 0..1000 je Foto-Nummer; unbrauchbare
    /// fallen als <c>null</c> weg, ein Foto ganz ohne Kasten erscheint nicht, ohne jeden Kasten bleibt es <c>null</c>.</summary>
    [Fact]
    public void NormalizedViewBoxes_PerView_InPromille()
    {
        ScoresheetTranscription.Entry E(Dictionary<string, List<int>>? v) => new() { Written = "e4", Box = new() { 1, 1, 9, 9 }, ViewBoxes = v };
        var t = new ScoresheetTranscription
        {
            Moves = new()
            {
                E(new() { ["1"] = new() { 120, 300, 180, 330 }, ["2"] = new() { 1, 2, 3 } }),
                E(null),
                E(new() { ["1"] = new() { 400, 300, 340, 330 } }),       // Ecken vertauscht → sortiert
                E(new() { ["1"] = new() { 120, 1700, 180, 1790 } }),     // Pixel statt Promille → weg
            },
        };
        var v = t.NormalizedViewBoxes()!;
        Assert.Equal(new[] { 1 }, v.Keys);
        Assert.Equal(new[] { 120, 300, 180, 330 }, v[1][0]);
        Assert.Null(v[1][1]);
        Assert.Equal(new[] { 340, 300, 400, 330 }, v[1][2]);
        Assert.Null(v[1][3]);
        Assert.Null(new ScoresheetTranscription { Moves = new() { E(null) } }.NormalizedViewBoxes());
    }

    /// <summary>Einlesungen von 0.550.0 haben keine Bildmaße: 0..1000 wird übernommen — greift aber ein Kasten über
    /// 1000 hinaus, waren es Pixel eines unbekannten Bildes (Dev, y bis 1790), und alle Kästen fallen weg.</summary>
    [Fact]
    public void NormalizedBoxes_WithoutImageSize_TrustsPromilleOnly()
    {
        ScoresheetTranscription T(params int[][] boxes) => new()
        {
            Moves = boxes.Select(b => new ScoresheetTranscription.Entry { Written = "e4", Box = b.ToList() }).ToList(),
        };
        Assert.Equal(new[] { 100, 50, 180, 80 }, T(new[] { 100, 50, 180, 80 }, new[] { 400, 60, 470, 90 }).NormalizedBoxes()[0]);
        Assert.All(T(new[] { 305, 470, 440, 540 }, new[] { 305, 1700, 440, 1790 }).NormalizedBoxes(), b => Assert.Null(b));
    }

    [Fact]
    public void Prompts_NameThePhotoSize_ForThePixelBoxes()
    {
        Assert.Contains("1500 × 2000 pixels", ScoresheetPrompt.FirstRead("de", (1500, 2000)));
        // Datum mit starkem Hang zu heuer (0.655.0) — auf jeder Lesung, ein- und mehrseitig
        var dated = ScoresheetPrompt.FirstRead("de", new[] { (1500, 2000), (1500, 1900) }, 2, new DateOnly(2026, 10, 4));
        Assert.Contains("Today is 2026-10-04", dated);
        Assert.Contains("assume 2026", dated);
        Assert.Contains("Today is", ScoresheetPrompt.FirstRead("de"));
        Assert.DoesNotContain("pixels", ScoresheetPrompt.FirstRead("de"));
        var repair = ScoresheetPrompt.Repair("de", "{}", new[] { "e4" }, 1, new ScannedPly("e5", "e5"),
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", new[] { "e5" }, (1500, 2000));
        Assert.Contains("1500 × 2000 pixels", repair);
    }

    [Fact]
    public void Schema_AsksForABoxPerEntry_AndBothPromptsExplainIt()
    {
        var items = ScoresheetPrompt.Schema()["properties"].GetProperty("moves").GetProperty("items");
        Assert.Equal("array", items.GetProperty("properties").GetProperty("box").GetProperty("type").GetString());
        Assert.Contains("box", items.GetProperty("required").EnumerateArray().Select(e => e.GetString()));
        Assert.Contains("PIXELS of the photo", ScoresheetPrompt.System);
        Assert.Contains("PIXELS of the photo", ScoresheetPrompt.TranscribeSystem);
    }

    /// <summary>Prod-Scan 8 (2026-09-28): „right column (21-35) … not included due to inconsistency" — das Modell ließ nach
    /// einer Korrektur die ganze zweite Spalte weg. Beide Aufträge verbieten das ausdrücklich.</summary>
    [Fact]
    public void BothPrompts_ForbidLeavingOutColumnsOrEntries()
    {
        Assert.Contains("Transcribe EVERY written move", ScoresheetPrompt.TranscribeSystem);
        Assert.Contains("ALWAYS all blocks that contain moves", ScoresheetPrompt.TranscribeSystem);
        Assert.Contains("Never leave out written moves", ScoresheetPrompt.System);
    }
}
