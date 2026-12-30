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

/// <summary>Eingelesene Partie korrigieren, Rest auflösen, Foto abrufen, eigene Seite.</summary>
public class ScoresheetScanCorrectionTests : ScoresheetScanServiceTestBase
{
    [Fact]
    public async Task EditState_AndResolveRest_WorkOnTheOwnGameOnly()
    {
        var u = await UserAsync();
        var other = await UserAsync("other");
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var scan = await UploadAndProcessAsync(u.Id);
        var gameId = scan.SavedGameId!.Value;

        var state = await _service.EditStateAsync(u.Id, gameId);
        Assert.NotNull(state);
        Assert.Equal(Written, state!.Written);
        Assert.Equal(Written.Length, state.Plies.Count);
        Assert.Null(await _service.EditStateAsync(other.Id, gameId));
        Assert.Null(await _service.PhotoForGameAsync(other.Id, gameId));

        // Der Nutzer legt 25. exd4 fest — der Rest ab Eintrag 49 wird neu aufbereitet.
        var prefix = state.Plies.Take(49).Select(p => p.San).ToList();
        var rest = await _service.ResolveRestAsync(u.Id, gameId, prefix, 49);
        Assert.NotNull(rest);
        Assert.Equal(Written.Length - 49, rest!.Plies.Count);
        Assert.Equal("Qxd4", rest.Plies[0].San);
    }

    [Fact]
    public async Task ResolveRest_RefusesPrefixesLongerThanAGame_LikeSaving()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var gameId = (await UploadAndProcessAsync(u.Id)).SavedGameId!.Value;
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (anon, key, _) = await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, "ip");
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(anon!.Id, default);

        // Pendelzüge sind legal und enden nie von selbst — ohne Deckel spielte der Server jede Länge nach (Codereview
        // 2026-09-29, A6-014; Speichern der Partie deckelt bei 600).
        var shuffle = new[] { "Nf3", "Nf6", "Ng1", "Ng8" };
        var tooLong = Enumerable.Range(0, 601).Select(i => shuffle[i % 4]).ToList();
        var ex = await Assert.ThrowsAsync<ArgumentException>(() => _service.ResolveRestAsync(u.Id, gameId, tooLong, 0));
        Assert.Contains("max 600", ex.Message);
        ex = await Assert.ThrowsAsync<ArgumentException>(() =>
            _service.ResolveLeagueRestAsync(ScoresheetScanService.ScanActor.Anonymous(key!), null, tooLong, 0));
        Assert.Contains("max 600", ex.Message);
        Assert.Equal(600, ScoresheetScanService.MaxPrefixPlies);
        // Eine ganze Partie bis 600 Halbzüge geht weiter (ab dem Ende des Formulars: nur das Präfix wird nachgespielt).
        Assert.NotNull(await _service.ResolveRestAsync(u.Id, gameId, tooLong.Take(600).ToList(), Written.Length));
    }

    [Fact]
    public async Task DeleteGame_TakesThePhotoAlong_ButTheScanStillCountsForTheDay()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.True(await _games.DeleteAsync(u.Id, scan.SavedGameId!.Value));
        _db.ChangeTracker.Clear();

        // Foto, Modell-Antwort und Stand sind weg, Zeitpunkt und Kosten bleiben.
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Null(row.SavedGameId);
        Assert.Empty(row.Photo);
        Assert.Null(row.TranscriptionJson);
        Assert.Null(row.ResolutionJson);
        Assert.Equal(ScoresheetScanStatus.Done, row.Status);
        Assert.Empty(await _service.ListAsync(u.Id));

        // Löschen ist kein zweiter Versuch: das Kontingent bleibt verbraucht.
        Assert.Equal(1, (await _service.StatusAsync(u.Id)).UsedToday);
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    [Fact]
    public async Task Update_ReplacesMovesAndHeaders_AndDropsTheAnalysisLink()
    {
        var u = await UserAsync();
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto
        {
            Source = "lichess", Moves = new() { "e4", "e5", "Nf3" }, White = "a", Black = "b", WhiteElo = 1800, ExternalId = "x1",
        });
        var row = await _db.SavedGames.SingleAsync();
        row.GameAnalysisId = 42;
        await _db.SaveChangesAsync();

        var result = await Controller(u.Id).Update(saved.Id, new GameUpdateDto
        {
            Moves = new() { new() { San = "e4" }, new() { San = "c5", Comment = "Sizilianisch" }, new() { San = "Nf3" } },
            White = "Anna", Black = "Bert", Result = "1-0", Event = "Vereinsmeisterschaft", Date = "2026-06-05", Round = "3",
        });

        var dto = Assert.IsType<OkObjectResult>(result.Result).Value as SavedGameDetailDto;
        Assert.NotNull(dto);
        Assert.Contains("1. e4 c5 {Sizilianisch} 2. Nf3 1-0", dto!.Pgn);
        Assert.Contains("[WhiteElo \"1800\"]", dto.Pgn);           // nicht bearbeitete Header bleiben
        Assert.Contains("[Event \"Vereinsmeisterschaft\"]", dto.Pgn);
        Assert.Equal("Anna", dto.White);
        row = await _db.SavedGames.SingleAsync();
        Assert.Null(row.GameAnalysisId);
        Assert.Equal(3, row.MoveCount);
    }

    [Fact]
    public async Task Update_SameMoves_KeepsTheAnalysisLink()
    {
        var u = await UserAsync();
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto { Source = "lichess", Moves = new() { "e4", "e5" } });
        var row = await _db.SavedGames.SingleAsync();
        row.GameAnalysisId = 42;
        await _db.SaveChangesAsync();

        await Controller(u.Id).Update(saved.Id, new GameUpdateDto
        {
            Moves = new() { new() { San = "e4" }, new() { San = "e5" } }, White = "Neu",
        });
        Assert.Equal(42, (await _db.SavedGames.SingleAsync()).GameAnalysisId);
    }

    [Fact]
    public async Task Update_IllegalMove_Is400_AndNothingChanges()
    {
        var u = await UserAsync();
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto { Source = "lichess", Moves = new() { "e4", "e5" } });
        var before = (await _db.SavedGames.SingleAsync()).Pgn;

        var result = await Controller(u.Id).Update(saved.Id, new GameUpdateDto
        {
            Moves = new() { new() { San = "e4" }, new() { San = "Ke2" } },
        });
        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Equal(before, (await _db.SavedGames.SingleAsync()).Pgn);
    }

    /// <summary>Korrigieren am Zeichendeckel des Kontos (A6-007): ein WACHSENDES PGN ist 400 <c>quota</c> und ändert
    /// nichts — sonst blähte man viele kleine Partien hier einzeln auf. Ohne Wachstum geht Korrigieren weiter.</summary>
    [Fact]
    public async Task Update_GrowingPastTheCharsCap_Is400Quota_AndNothingChanges_ShrinkingStillWorks()
    {
        var u = await UserAsync();
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto { Source = "lichess", Moves = new() { "e4", "e5" } });
        var before = (await _db.SavedGames.SingleAsync()).Pgn;
        _games.PgnCharsPerUserCap = before.Length;                    // das Konto steht genau am Deckel

        var grown = await Controller(u.Id).Update(saved.Id, new GameUpdateDto
        {
            Moves = new() { new() { San = "e4", Comment = new string('k', 200) }, new() { San = "e5" } },
            Event = "RepCheck saved game",
        });
        var bad = Assert.IsType<BadRequestObjectResult>(grown.Result);
        Assert.Equal("quota", bad.Value!.GetType().GetProperty("reason")!.GetValue(bad.Value));
        Assert.Equal(before, (await _db.SavedGames.SingleAsync()).Pgn);

        // Kürzer („?" statt des Event-Namens) geht auch am Deckel.
        var shrunk = await Controller(u.Id).Update(saved.Id, new GameUpdateDto
        {
            Moves = new() { new() { San = "e4" }, new() { San = "e5" } },
        });
        Assert.IsType<OkObjectResult>(shrunk.Result);
        Assert.True((await _db.SavedGames.SingleAsync()).Pgn.Length < before.Length);
    }

    [Fact]
    public async Task Update_ForeignGame_Is404()
    {
        var u = await UserAsync();
        var other = await UserAsync("other");
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto { Source = "lichess", Moves = new() { "e4" } });
        var result = await Controller(other.Id).Update(saved.Id, new GameUpdateDto { Moves = new() { new() { San = "d4" } } });
        Assert.IsType<NotFoundResult>(result.Result);
    }

    [Fact]
    public async Task Photo_Download_HasTheFileName()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var scan = await UploadAndProcessAsync(u.Id);
        var c = Controller(u.Id);
        var file = Assert.IsType<FileContentResult>(await c.Photo(scan.SavedGameId!.Value, download: true));
        Assert.Equal("IMG_1.jpg", file.FileDownloadName);
        Assert.Equal("image/jpeg", file.ContentType);
        Assert.IsType<NotFoundResult>(await Controller(u.Id).Photo(999));
    }

    // ── Meine Seite (0.531.0) ────────────────────────────────────────────

    [Fact]
    public async Task Process_ChosenSide_IsStored_AndTurnsTheSharedView()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de", "black");
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(scan!.Id, default);

        var game = await _db.SavedGames.SingleAsync();
        Assert.Equal("black", game.OwnerSide);
        Assert.Equal("black", (await _games.GetAsync(u.Id, game.Id))!.OwnerSide);
        Assert.Equal("black", (await _games.GetSharedAsync(game.ShareToken))!.OwnerSide);
    }

    [Fact]
    public async Task Process_AutoSide_FindsTheProfileNameAmongThePlayers()
    {
        var u = await UserAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = u.Id, FirstName = "Patrick", LastName = "Oberschmid" });
        await _db.SaveChangesAsync();
        _vision.Answers.Enqueue(new(Answer(Written, white: "Didi", black: "P. Oberschmid"), null));
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.Equal("black", (await _db.SavedGames.SingleAsync(g => g.Id == scan.SavedGameId)).OwnerSide);
    }

    [Theory]
    [InlineData("Didi", "Patrick", "white")]           // eigener Name „Didi" steht bei Weiß
    [InlineData("Müller, Jörg", "Huber", "white")]
    [InlineData("Huber", "Jorg Muller", "black")]      // Akzente egal
    [InlineData("Muller", "Muller", null)]             // beide Seiten → keine Drehung
    [InlineData("Maier", "Huber", null)]               // keine Seite
    public void GuessOwnerSide_MatchesWholeWords_OnlyOneSide(string white, string black, string? expected)
    {
        var mine = white == "Didi" ? new[] { "Didi" } : new[] { "Müller", null, "Jörg" };
        Assert.Equal(expected, ScoresheetScanService.GuessOwnerSide(white, black, mine));
    }

    [Fact]
    public async Task Update_SetsAndClearsTheOwnSide()
    {
        var u = await UserAsync();
        var saved = await _games.SaveAsync(u.Id, new SaveGameInputDto { Source = "lichess", Moves = new() { "e4", "e5" } });
        var c = Controller(u.Id);
        var moves = new List<GameMoveInputDto> { new() { San = "e4" }, new() { San = "e5" } };

        var r1 = Assert.IsType<OkObjectResult>((await c.Update(saved.Id, new GameUpdateDto { Moves = moves, OwnerSide = "black" })).Result);
        Assert.Equal("black", ((SavedGameDetailDto)r1.Value!).OwnerSide);
        await c.Update(saved.Id, new GameUpdateDto { Moves = moves });          // null = unverändert
        Assert.Equal("black", (await _db.SavedGames.SingleAsync()).OwnerSide);
        await c.Update(saved.Id, new GameUpdateDto { Moves = moves, OwnerSide = "" });
        Assert.Null((await _db.SavedGames.SingleAsync()).OwnerSide);
    }
}
