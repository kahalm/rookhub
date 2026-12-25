using System.Security.Claims;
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

/// <summary>Kostenbremse, Nachdenken und Laufzeit-Deckel.</summary>
public class ScoresheetScanBudgetTests : ScoresheetScanServiceTestBase
{
    // ── Kostenbremse ────────────────────────────────────────────────────────

    [Fact]
    public void Budget_AnswerCap_ComesFromWhatIsLeft()
    {
        var b = new ScoresheetBudget(null);
        // Opus 5.5: 4 $ bzw. 20 $ je Million Tokens = 4 bzw. 20 Millionstel Dollar je Token.
        Assert.Equal(10_000 * 4 + 2_000 * 20, b.CostMicroUsd(10_000, 2_000));
        Assert.Equal(2_000_000, b.UserDailyMicroUsd);
        // Frisch: der volle Deckel (2 $ − 0,048 $ Eingabe-Reserve reicht für 97 600 Tokens → auf 64 000 gedeckelt).
        Assert.Equal(new CallAllowance(ScoresheetBudget.MaxOutputTokens, null), b.Allowance(0, 0, 0, false));
        // 1,5 $ verbraucht: (0,5 − 0,048) / 20e-6 = 22 600 Tokens.
        Assert.Equal(new CallAllowance(22_600, null), b.Allowance(1_500_000, 1_500_000, 1_500_000, false));
        // Unter 16 000 Tokens gesperrt — mit dem Grund des knappsten Budgets.
        Assert.Equal("userDailyBudget", b.Allowance(1_700_000, 0, 0, false).Blocked);
        Assert.Equal("userMonthlyBudget", b.Allowance(0, 9_700_000, 0, false).Blocked);
        Assert.Equal("globalBudget", b.Allowance(0, 0, 14_700_000, false).Blocked);
        // Admins: keine Nutzerbudgets, das Gesamtbudget gilt trotzdem.
        Assert.Null(b.Allowance(50_000_000, 50_000_000, 0, true).Blocked);
        Assert.Equal("globalBudget", b.Allowance(0, 0, 15_000_000, true).Blocked);
    }

    [Fact]
    public async Task Process_BooksTheTokens_OfEveryCall()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null, 8_000, 12_000));
        var scan = await UploadAndProcessAsync(u.Id);
        var row = await _db.ScoresheetScans.SingleAsync(s => s.Id == scan.Id);
        Assert.Equal(8_000, row.InputTokens);
        Assert.Equal(12_000, row.OutputTokens);
        Assert.Equal(8_000 * 4 + 12_000 * 20, row.CostMicroUsd);
    }

    [Fact]
    public async Task Process_FailedCall_IsBookedToo()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(null, "truncated", 8_000, 24_000));
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.Equal("failed", scan.Status);
        Assert.Equal("truncated", scan.Error);
        Assert.Equal([ScoresheetReadMode.Transcribe], _vision.Modes); // schon ohne Nachdenken: kein Rückfall mehr
        Assert.Equal(8_000 * 4 + 24_000 * 20, (await _db.ScoresheetScans.SingleAsync()).CostMicroUsd);
    }

    [Fact]
    public async Task Process_WithThinking_CutOffTwice_FailsTruncated_AndBooksBoth()
    {
        WithThinking();
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(null, "truncated", 8_000, 24_000));
        _vision.Answers.Enqueue(new(null, "truncated", 8_000, 10_000)); // auch der Rückfall ohne Nachdenken
        var scan = await UploadAndProcessAsync(u.Id);
        Assert.Equal("failed", scan.Status);
        Assert.Equal("truncated", scan.Error);
        Assert.Equal([ScoresheetReadMode.Full, ScoresheetReadMode.Transcribe], _vision.Modes);
        Assert.Equal(16_000 * 4 + 34_000 * 20, (await _db.ScoresheetScans.SingleAsync()).CostMicroUsd);
    }

    // ── Festgedacht (Prod 25.09.: 64 000 Tokens Nachdenken, keine Antwort) ─────────────────────────

    [Fact]
    public async Task Process_ThinkingCutOff_ReadsAgainWithoutThinking_AndStaysThereForTheSecondLook()
    {
        WithThinking();
        var u = await UserAsync();
        var broken = Written.ToArray();
        broken[40] = "Zz9";
        broken[41] = "Yy8";
        _vision.Answers.Enqueue(new(null, "truncated", 5_500, 40_000));  // mit Nachdenken: nichts
        _vision.Answers.Enqueue(new(Answer(broken), null, 5_500, 9_000)); // ohne: bleibt bei Zug 21 hängen
        _vision.Answers.Enqueue(new(Answer(Written), null, 9_000, 9_000)); // Nachfrage, ebenfalls ohne

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal(Written.Length, scan.MoveCount);
        Assert.Equal(3, scan.Rounds);
        Assert.Equal([ScoresheetReadMode.Full, ScoresheetReadMode.Transcribe, ScoresheetReadMode.Transcribe], _vision.Modes);
        Assert.Equal(ScoresheetReader.FullCallMaxTokens, _vision.MaxTokens[0]);
        Assert.Equal(ScoresheetReader.TranscribeCallMaxTokens, _vision.MaxTokens[1]);
        Assert.DoesNotContain("second look", _vision.Instructions[1]); // derselbe erste Auftrag, nur ohne Nachdenken
        Assert.Contains("second look", _vision.Instructions[2]);
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal(20_000 * 4 + 58_000 * 20, row.CostMicroUsd); // alle drei Aufrufe verbucht
    }

    [Fact]
    public async Task Process_ByDefault_ReadsWithoutThinking_AlsoTheSecondLook()
    {
        // Vorgabe seit 0.533.2 (Scoresheet:Thinking nicht gesetzt): nur abschreiben, auch die Nachfrage.
        var u = await UserAsync();
        var broken = Written.ToArray();
        broken[40] = "Zz9";
        broken[41] = "Yy8";
        _vision.Answers.Enqueue(new(Answer(broken), null));
        _vision.Answers.Enqueue(new(Answer(Written), null));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Equal([ScoresheetReadMode.Transcribe, ScoresheetReadMode.Transcribe], _vision.Modes);
        Assert.Equal(ScoresheetReader.TranscribeCallMaxTokens, _vision.MaxTokens[0]);
    }

    [Fact]
    public async Task Process_RuntimeCapMidCall_FailsWithTimeout_BooksTheWorstCase_AndRingsTheBell()
    {
        var u = await UserAsync();
        _vision.Hang = true;
        var (created, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        await _service.ClaimNextAsync(default);
        using var cap = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));

        await _service.ProcessAsync(created!.Id, cap.Token, shutdown: CancellationToken.None);

        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal(ScoresheetScanStatus.Failed, row.Status);
        Assert.Equal("timeout", row.Error);
        // Was der abgebrochene Aufruf gekostet hat, meldet niemand mehr — verbucht wird sein Deckel.
        Assert.Equal(ScoresheetReader.TranscribeCallMaxTokens, row.OutputTokens);
        Assert.Equal(ScoresheetBudget.ReserveInputTokens * 4L + ScoresheetReader.TranscribeCallMaxTokens * 20L, row.CostMicroUsd);
        var note = await _db.Notifications.SingleAsync(n => n.UserId == u.Id);
        Assert.Equal(NotificationType.ScoresheetFailed, note.Type);
        Assert.Contains("\"reason\":\"timeout\"", note.DataJson);
    }

    [Fact]
    public async Task Process_Shutdown_LeavesTheScanRunning_ForTheNextStart()
    {
        var u = await UserAsync();
        _vision.Hang = true;
        var (created, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        await _service.ClaimNextAsync(default);
        using var stop = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _service.ProcessAsync(created!.Id, stop.Token, stop.Token));

        Assert.Equal(ScoresheetScanStatus.Running, (await _db.ScoresheetScans.SingleAsync()).Status);
        Assert.Empty(_db.Notifications);
    }

    [Fact]
    public async Task Create_OverTheDailyBudget_IsRefused_ButNotForAdmins()
    {
        WithBudgets(userDaily: 1m);
        var u = await UserAsync();
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            UserId = u.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Done, CostMicroUsd = 700_000,
        });
        await _db.SaveChangesAsync();

        var (_, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        Assert.Equal("userDailyBudget", reason); // 0,30 $ übrig reichen nicht für 16 000 Antwort-Tokens + Eingabe

        var status = await _service.StatusAsync(u.Id);
        Assert.Equal("userDailyBudget", status.Blocked);
        Assert.Equal(70, status.BudgetUsedPercent);

        u.IsAdmin = true;
        await _db.SaveChangesAsync();
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
        Assert.True((await _service.StatusAsync(u.Id)).Unlimited);
    }

    [Fact]
    public async Task Create_TheGlobalBudget_StopsEveryone()
    {
        WithBudgets(userDaily: 100m, globalDaily: 5m);
        var rich = await UserAsync("rich");
        var other = await UserAsync("other");
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            UserId = rich.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Done, CostMicroUsd = 4_700_000,
        });
        await _db.SaveChangesAsync();
        Assert.Equal("globalBudget", (await _service.CreateAsync(other.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    [Fact]
    public async Task Process_WhenTheBudgetRunsOut_SkipsTheSecondLook_AndKeepsTheFirstReading()
    {
        WithBudgets(userDaily: 0.6m);
        var u = await UserAsync();
        var broken = Written.ToArray();
        broken[60] = "Zz9";
        broken[61] = "Yy8";
        // Die erste Lesung kostet 0,28 $ — danach reicht der Rest nicht mehr für eine brauchbare Antwort.
        _vision.Answers.Enqueue(new(Answer(broken), null, 20_000, 10_000));
        _vision.Answers.Enqueue(new(Answer(Written), null, 1, 1));

        var scan = await UploadAndProcessAsync(u.Id);

        Assert.Equal("done", scan.Status);
        Assert.Single(_vision.Instructions);           // keine Nachfrage
        Assert.Equal(27_600, _vision.MaxTokens[0]);    // (0,6 $ − 0,048 $) / 20e-6 — der Deckel kam aus dem Budget
        Assert.Equal(60, scan.MoveCount);              // die erste Lesung bleibt
        Assert.Equal(6, scan.UnresolvedCount);
    }

    [Fact]
    public async Task Process_WhenTheBudgetIsGoneBeforeTheFirstCall_FailsWithoutCalling()
    {
        WithBudgets(userDaily: 1m);
        var u = await UserAsync();
        var (scan, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        Assert.Null(reason);
        // Zwischen Hochladen und Lesen hat eine andere Einlesung das Budget aufgebraucht.
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            UserId = u.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Done, CostMicroUsd = 900_000,
        });
        await _db.SaveChangesAsync();

        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(scan!.Id, default);
        var dto = await _service.GetAsync(u.Id, scan.Id);
        Assert.Equal("failed", dto!.Status);
        Assert.Equal("userDailyBudget", dto.Error);
        Assert.Empty(_vision.Instructions);
    }
}
