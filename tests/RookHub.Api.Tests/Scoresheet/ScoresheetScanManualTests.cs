using System.Text.Json.Nodes;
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

/// <summary>Fertige Lesung von Hand hinterlegen (<c>CreateManualAsync</c>).</summary>
public class ScoresheetScanManualTests : ScoresheetScanServiceTestBase
{
    /// <summary>Wunsch 2026-10-06: die OCR macht Claude in der Sitzung statt des Modells (Skill /formulare). Die fertige
    /// Lesung geht denselben Weg wie eine gelesene — offene Liga-Einlesung des Besitzers, ohne Modell-Aufruf.</summary>
    [Fact]
    public async Task CreateManual_UsesTheGivenReading_WithoutCallingTheModel()
    {
        var u = await UserAsync();
        var (scan, reason) = await _service.CreateManualAsync(u.Id,
            new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg"), new ScoresheetUpload(Jpeg(), "image/jpeg", "b.jpg") },
            Answer(Written), null);

        Assert.Null(reason);
        Assert.Equal("done", scan!.Status);
        Assert.Empty(_vision.PageCounts);
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((ScoresheetScan.PurposeLeague, ScoresheetScanService.ManualModel, 2), (row.Purpose, row.Model, row.PageCount));
        var state = (await _service.LeagueScanStateAsync(ScoresheetScanService.ScanActor.User(u.Id), row.Id))!;
        Assert.Equal(Written.Length, state.Plies.Count);
    }

    /// <summary>0.754.0: mit SheetPage werden weitere Fotos einer Seite Ansichten (zweites Exemplar auf demselben Foto).</summary>
    [Fact]
    public async Task CreateManual_WithSheetPages_StoresFurtherPhotosAsViews()
    {
        var u = await UserAsync();
        var (scan, reason) = await _service.CreateManualAsync(u.Id, new[]
        {
            new ScoresheetUpload(Jpeg(), "image/jpeg", "weiss.jpg", 1), new ScoresheetUpload(Jpeg(), "image/jpeg", "schwarz.jpg", 1),
        }, Answer(Written), null);

        Assert.Null(reason);
        var row = await _db.ScoresheetScans.Include(s => s.Views).SingleAsync();
        Assert.Equal((1, "weiss.jpg"), (row.PageCount, row.FileName));
        Assert.Equal((1, 1, "schwarz.jpg"), (row.Views.Single().Page, row.Views.Single().View, row.Views.Single().FileName));
        Assert.Equal("invalidLayout", (await _service.CreateManualAsync(u.Id, new[]
        {
            new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg", 1), new ScoresheetUpload(Jpeg(), "image/jpeg", "b.jpg", 3),
        }, Answer(Written), null)).Reason);
    }

    /// <summary>0.756.0: beim Übernehmen bleibt das zweite Exemplar (Ansicht) im Archiv — „Korrigieren" zeigt es wieder.</summary>
    [Fact]
    public async Task CreateManual_ForAClubGame_KeepsFurtherPhotosInTheArchive()
    {
        var u = await UserAsync();
        var game = new LeagueClubGame { White = "A", Black = "B", Pgn = "1. Nf3 d5 *", MovesHash = "x", Result = "*" };
        _db.LeagueClubGames.Add(game);
        await _db.SaveChangesAsync();

        var (_, reason) = await _service.CreateManualAsync(u.Id, new[]
        {
            new ScoresheetUpload(Jpeg(), "image/jpeg", "weiss.jpg", 1), new ScoresheetUpload(Jpeg(), "image/jpeg", "schwarz.jpg", 1),
        }, Answer(Written), game.Id);

        Assert.Null(reason);
        var state = (await _service.ClubEditStateAsync(game.Id))!;
        Assert.Equal(1, state.PageCount);
        Assert.Equal(new[] { 1 }, state.ViewCounts);
        Assert.Equal(1, (await _service.ClubPhotoAsync(game.Id, 1, view: 1))!.Value.PageCount);
        Assert.Null(await _service.ClubPhotoAsync(game.Id, 1, view: 2));
        Assert.Empty(await _db.ScoresheetScanViews.ToListAsync());
    }

    /// <summary>1.146.0: die Kästen auf dem zweiten Exemplar reisen mit der Lesung — beim Prüfen UND nach dem Übernehmen.</summary>
    [Fact]
    public async Task CreateManual_WithViewBoxes_StatesCarryThem()
    {
        var u = await UserAsync();
        var json = System.Text.Json.Nodes.JsonNode.Parse(Answer(Written))!;
        json["moves"]![0]!["viewBoxes"] = new System.Text.Json.Nodes.JsonObject { ["1"] = new System.Text.Json.Nodes.JsonArray(100, 200, 160, 230) };
        var game = new LeagueClubGame { White = "A", Black = "B", Pgn = "1. Nf3 d5 *", MovesHash = "x", Result = "*" };
        _db.LeagueClubGames.Add(game);
        await _db.SaveChangesAsync();

        var (scan, reason) = await _service.CreateManualAsync(u.Id, new[]
        {
            new ScoresheetUpload(Jpeg(), "image/jpeg", "weiss.jpg", 1), new ScoresheetUpload(Jpeg(), "image/jpeg", "schwarz.jpg", 1),
        }, json.ToJsonString(), game.Id);

        Assert.Null(reason);
        var state = (await _service.ClubEditStateAsync(game.Id))!;
        Assert.Equal(new[] { 100, 200, 160, 230 }, state.ViewBoxes![1][0]);
        Assert.All(state.ViewBoxes[1].Skip(1), b => Assert.Null(b));
    }

    /// <summary>R2-009: Bilder aus dem Stapel von Verein 1 an eine Vereinspartie von Verein 2 → abgelehnt (vorher still eine
    /// Einlesung von Verein 2 mit den Fotos von Verein 1). Gleicher Verein bzw. ohne Stapel-Verein bleibt wie bisher.</summary>
    [Fact]
    public async Task CreateManual_StapelUndPartieAusVerschiedenenVereinen_mixedClubs()
    {
        var u = await UserAsync();
        var game = new LeagueClubGame { ClubId = TestClubs.OtherId, White = "A", Black = "B", Pgn = "1. Nf3 d5 *", MovesHash = "x", Result = "*" };
        _db.LeagueClubGames.Add(game);
        await _db.SaveChangesAsync();
        ScoresheetUpload[] Pages() => [new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg")];

        var (scan, reason) = await _service.CreateManualAsync(u.Id, Pages(), Answer(Written), game.Id, clubId: TestClubs.HomeId);

        Assert.Equal(("mixedClubs", (ScoresheetScanDto?)null), (reason, scan));
        Assert.Empty(_db.ScoresheetScans);
        Assert.Null((await _service.CreateManualAsync(u.Id, Pages(), Answer(Written), game.Id, clubId: TestClubs.OtherId)).Reason);
    }

    [Fact]
    public async Task CreateManual_ForAClubGame_IsArchivedSoCorrectingShowsTheSheet()
    {
        var u = await UserAsync();
        var game = new LeagueClubGame { White = "A", Black = "B", Pgn = "1. Nf3 d5 *", MovesHash = "x", Result = "*" };
        _db.LeagueClubGames.Add(game);
        await _db.SaveChangesAsync();

        var (_, reason) = await _service.CreateManualAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") },
            Answer(Written), game.Id);

        Assert.Null(reason);
        Assert.True(await _service.HasClubSheetAsync(game.Id));
        var state = (await _service.ClubEditStateAsync(game.Id))!;
        Assert.Equal("Sf3", state.Written[0]);
        Assert.Equal(("clubGameNotFound", "invalidTranscription"),
            ((await _service.CreateManualAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "{}", 9999)).Reason,
             (await _service.CreateManualAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "{}", null)).Reason));
    }
}
