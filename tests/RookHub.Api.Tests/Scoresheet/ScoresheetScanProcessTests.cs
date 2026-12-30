using System.Text.Json.Nodes;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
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

/// <summary>Einlesung verarbeiten: Lesen, zweiter Blick, Drehung, Engine-Prüfung.</summary>
public class ScoresheetScanProcessTests : ScoresheetScanServiceTestBase
{
    [Fact]
    public async Task Process_WrittenClockTimes_BecomeClkComments_ImplausibleOneDropped()
    {
        var u = await UserAsync();
        // Weiß notiert nach Zug 1, 2 und 3 seine Restzeit, Schwarz nach Zug 1; „9" nach 1:20 wäre ein verlesener Wert
        // (gleich danach wieder 1:15 — der Sprung nach oben passt nicht).
        var clocks = new Dictionary<int, string> { [0] = "1:29", [1] = "88'", [2] = "1.20", [4] = "9", [6] = "1:15", [8] = "1:14" };
        _vision.Answers.Enqueue(new(Answer(Written, clocks: clocks), null));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        var game = await _db.SavedGames.SingleAsync(g => g.Id == scan.SavedGameId);
        Assert.Contains("1. Nf3 {[%clk 1:29:00]} d5 {[%clk 1:28:00]} 2. g3 {[%clk 1:20:00]} Nf6 3. Bg2 e6 4. O-O {[%clk 1:15:00]}", game.Pgn);
        Assert.DoesNotContain("[%clk 0:09:00]", game.Pgn);
        // Der Stand je Halbzug für die Korrekturseite trägt die Uhren mit.
        var state = await _service.EditStateAsync(u.Id, game.Id);
        Assert.Equal("1:29:00", state!.Plies[0].Clock);
        Assert.Null(state.Plies[4].Clock);
        Assert.Equal("1:14:00", state.Plies[8].Clock);
    }

    [Fact]
    public async Task Process_ReadsTheSheet_AndStoresAGameWithThePhoto()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal(Written.Length, scan.MoveCount);
        Assert.Equal(1, scan.Rounds);
        Assert.Equal(0, scan.UnresolvedCount);
        var game = await _db.SavedGames.SingleAsync(g => g.Id == scan.SavedGameId);
        Assert.Equal(SavedGameService.ScoresheetSource, game.Source);
        Assert.Equal("Didi", game.White);
        Assert.Equal("0-1", game.Result);
        Assert.Equal(new DateTime(2026, 6, 5), game.PlayedAt!.Value.Date);
        Assert.Contains("[Event \"Simultan 2026\"]", game.Pgn);
        Assert.Contains("[Round \"1\"]", game.Pgn);
        Assert.Contains("25. exd4", game.Pgn);
        // Der reparierte Lesefehler steht als Kommentar im PGN — mit dem, was auf dem Formular stand.
        Assert.Contains("{sheet: Qxd4}", game.Pgn);

        var photo = await _service.PhotoForGameAsync(u.Id, game.Id);
        Assert.NotNull(photo);
        Assert.Equal("IMG_1.jpg", photo!.Value.FileName);
        Assert.True(photo.Value.Data.Length > 0);

        // In der Partienliste trägt die Partie ihre Einlesung (⋮-Menü: Foto anzeigen/herunterladen).
        var list = await _games.ListAsync(u.Id);
        Assert.Equal(scan.Id, list.Single().ScanId);

        // Glocke: fertig gelesen, mit Link direkt auf die Korrekturseite.
        var note = await _db.Notifications.SingleAsync(n => n.UserId == u.Id);
        Assert.Equal(NotificationType.ScoresheetRead, note.Type);
        Assert.Equal($"/games/{game.Id}/edit", note.Link);
        Assert.Contains("\"moves\":\"66\"", note.DataJson);
    }

    [Fact]
    public async Task Process_WhenTheReadingGetsStuck_AsksAgainWithThePositionAndLegalMoves()
    {
        var u = await UserAsync();
        var broken = Written.ToArray();
        broken[40] = "Zz9"; // 21. Lh3 unlesbar gelesen …
        broken[41] = "Yy8"; // … und der Folgezug auch: kein Joker kann das überbrücken
        _vision.Answers.Enqueue(new(Answer(broken), null));
        _vision.Answers.Enqueue(new(Answer(Written), null));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal(2, scan.Rounds);
        Assert.Equal(Written.Length, scan.MoveCount);
        Assert.Equal(2, _vision.Instructions.Count);
        var repair = _vision.Instructions[1];
        Assert.Contains("second look", repair);
        Assert.Contains("Legal moves there are:", repair);
        Assert.Contains("move 21", repair);
    }

    [Fact]
    public async Task Process_KeepsTheBetterReading_WhenTheSecondLookIsWorse()
    {
        var u = await UserAsync();
        var broken = Written.ToArray();
        broken[60] = "Zz9";
        broken[61] = "Yy8";
        _vision.Answers.Enqueue(new(Answer(broken), null));                 // bis Zug 30 gut
        _vision.Answers.Enqueue(new(Answer(Written.Take(10)), null));       // Nachfrage: schlechter
        _vision.Answers.Enqueue(new(null, "failed"));                       // dritte Runde scheitert

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal(60, scan.MoveCount);
        Assert.Equal(6, scan.UnresolvedCount);
        var game = await _db.SavedGames.SingleAsync();
        Assert.Contains("sheet, not resolved: Zz9 Yy8", game.Pgn);
    }

    [Fact]
    public async Task Process_Refusal_FailsWithReason()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(null, "refused"));
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.Equal("failed", scan.Status);
        Assert.Equal("refused", scan.Error);
        Assert.Empty(_db.SavedGames);
        var note = await _db.Notifications.SingleAsync();
        Assert.Equal(NotificationType.ScoresheetFailed, note.Type);
        Assert.Contains("refused", note.DataJson);
    }

    [Fact]
    public async Task Process_NoMoves_Fails()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Array.Empty<string>()), null));
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.Equal("failed", scan.Status);
        Assert.Equal("noMoves", scan.Error);
    }

    [Fact]
    public async Task ClaimNext_GivesUpAfterMaxAttempts()
    {
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto");
        var row = await _db.ScoresheetScans.SingleAsync();
        row.Attempts = ScoresheetScanService.MaxAttempts;
        await _db.SaveChangesAsync();

        Assert.Null(await _service.ClaimNextAsync(default));
        Assert.Equal("failed", (await _service.GetAsync(u.Id, scan!.Id))!.Status);
    }

    [Fact]
    public async Task RequeueInterrupted_PutsRunningScansBack()
    {
        var u = await UserAsync();
        await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto");
        await _service.ClaimNextAsync(default);
        Assert.Equal(1, await _service.RequeueInterruptedAsync(default));
        Assert.Equal(ScoresheetScanStatus.Pending, (await _db.ScoresheetScans.SingleAsync()).Status);
    }

    /// <summary>Die Korrekturseite zeigt je Eintrag einen Ausschnitt des Fotos. Das Modell liefert die Kästen in
    /// PIXELN des Bildes, das es bekam (hier das 40×30-Test-JPEG); die Einlesung hängt die Maße an die gespeicherte
    /// Antwort, und die Korrekturseite bekommt 0..1000 — am selben Index wie <c>Written</c>.</summary>
    [Fact]
    public async Task EditState_ConvertsPixelBoxesToPromille_AndDropsBrokenOnes()
    {
        var u = await UserAsync();
        var json = JsonNode.Parse(Answer(Written))!;
        var moves = json["moves"]!.AsArray();
        moves[0]!["box"] = new JsonArray(4, 3, 8, 6);            // → 100,100,200,200
        moves[1]!["box"] = new JsonArray(20, 15, 10, 9);         // Ecken vertauscht → sortiert
        moves[2]!["box"] = new JsonArray(10, 20, 30);            // drei Werte → unbrauchbar
        moves[3]!["box"] = new JsonArray(4, 3, 400, 6);          // ragt weit aus dem Bild → anderes Bild, verworfen
        moves[4]!["box"] = new JsonArray(10, 10, 10, 12);        // keine Breite → unbrauchbar
        _vision.Answers.Enqueue(new(json.ToJsonString(), null));
        var scan = await UploadAndProcessAsync(u.Id);

        var state = (await _service.EditStateAsync(u.Id, scan.SavedGameId!.Value))!;

        Assert.Equal(state.Written.Count, state.Boxes.Count);
        Assert.Equal(new[] { 100, 100, 200, 200 }, state.Boxes[0]);
        Assert.Equal(new[] { 250, 300, 500, 500 }, state.Boxes[1]);
        Assert.Null(state.Boxes[2]);
        Assert.Null(state.Boxes[3]);
        Assert.Null(state.Boxes[4]);
        Assert.Null(state.Boxes[5]);                              // ohne Kasten
        var stored = JsonNode.Parse((await _db.ScoresheetScans.SingleAsync()).TranscriptionJson!)!;
        Assert.Equal(40, (int)stored["imageWidth"]!);
        Assert.Equal(30, (int)stored["imageHeight"]!);
    }

    /// <summary>Gemeldet 2026-10-05 (LeagueHub-Formular 24): quer fotografiert. Die Kästen der ersten Lesung verraten es —
    /// das Foto wird aufrecht gedreht, noch einmal gelesen, und das GESPEICHERTE Foto ist danach das aufrechte.</summary>
    [Fact]
    public async Task Process_SidewaysPhoto_IsTurnedUpright_AndReadAgain()
    {
        var u = await UserAsync();
        var json = JsonNode.Parse(Answer(Written))!;
        var moves = json["moves"]!.AsArray();
        for (var i = 0; i < moves.Count; i++)
        {
            // Aufrecht stünde Zug n in Zeile n, Weiß links (x 100, Schwarz x 400); quer gedreht wie Formular 24: (x, y) → (2000 − y, x).
            // Die Erkennung braucht nur die Richtungen, nicht die Maße des Test-Fotos.
            var (x, y) = (100 + (i % 2) * 300, 100 + (i / 2) * 40);
            var (px, py) = (2000 - y, x);
            moves[i]!["box"] = new JsonArray(px - 10, py - 10, px + 10, py + 10);
        }
        _vision.Answers.Enqueue(new(json.ToJsonString(), null));
        _vision.Answers.Enqueue(new(Answer(Written), null));             // die aufrechte Lesung

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal(2, _vision.PageCounts.Count);                        // zweimal gelesen
        var stored = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((30, 40), ScoresheetImage.Size(stored.Photo));        // aufrecht gespeichert
    }

    [Fact]
    public async Task Process_UprightPhoto_IsReadOnce()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        await UploadAndProcessAsync(u.Id);
        Assert.Single(_vision.PageCounts);
    }

    /// <summary>10.Tc1 als „Te1" gelesen (siehe <see cref="ScoresheetPlausibilityTests"/>): legal, also nimmt der Auflöser
    /// ihn — die Engine-Attrappe sieht ab dort ein Zickzack (Turm auf e1 = Schwarz am Zug gewinnt ihn).</summary>
    private static readonly string[] MisreadRookSheet =
    {
        "e4", "e5", "Sf3", "Sc6", "Lc4", "Lc5", "Sc3", "Sf6", "d3", "d6", "Lg5", "h6", "Lh4", "g5", "Lg3", "Lg4",
        "0-0", "Dd7", "Te1", "0-0-0", "a3", "a6", "b4", "La7", "Sd5", "Sxd5", "Lxd5", "Thg8", "h3", "Le6", "c4", "f6",
        "Da4", "Kb8",
    };

    private static int RookOnE1Loses(string fen)
        => ScoresheetResolver.Squares(fen)[60] == 'R' && fen.Split(' ')[1] == "b" ? -900 : 0;

    [Fact]
    public async Task Process_WithEngine_CorrectsAMisreadMove_AndMarksIt()
    {
        var u = await UserAsync();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, engine: new FakeScoresheetEngine(RookOnE1Loses));
        _vision.Answers.Enqueue(new(Answer(MisreadRookSheet), null));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        var game = await _db.SavedGames.SingleAsync(g => g.Id == scan.SavedGameId);
        Assert.Contains("10. Rc1", game.Pgn);
        Assert.Contains("{sheet: Te1}", game.Pgn);
        var row = await _db.ScoresheetScans.SingleAsync(s => s.Id == scan.Id);
        var ply = JsonNode.Parse(row.ResolutionJson!)!["plies"]![18]!;
        Assert.Equal("Rc1", (string?)ply["san"]);
        Assert.Equal("replaced", (string?)ply["check"]);
        Assert.True((bool)ply["uncertain"]!);
    }

    [Fact]
    public async Task Process_EngineCheckSwitchedOff_KeepsTheReading()
    {
        var u = await UserAsync();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:Plausibility"] = "false",
        }).Build();
        var engine = new FakeScoresheetEngine(RookOnE1Loses);
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, config, engine);
        _vision.Answers.Enqueue(new(Answer(MisreadRookSheet), null));

        var scan = await UploadAndProcessAsync(u.Id);

        var game = await _db.SavedGames.SingleAsync(g => g.Id == scan.SavedGameId);
        Assert.Contains("10. Re1", game.Pgn);
        Assert.Equal(0, engine.Lines);
    }
}
