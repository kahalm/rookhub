using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Authorization;
using RookHub.Api.Controllers.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Prüfliste der Stellungskorrekturen (1.151.0): auflisten, abhaken, zurücksetzen; Rechte der Endpunkte.</summary>
public class EbookCorrectionReviewTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private const string A = "8/8/8/8/8/8/8/K6k w - - 0 1";
    private const string B = "4k3/8/8/8/8/8/8/4K3 b - - 0 1";
    private const string C = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";

    private async Task<(AppUser Admin, AppUser Reader, Ebook Book, EbookDiagram Diagram)> SetupAsync(bool sideKnown = false)
    {
        var admin = await _kit.UserAsync("chef", admin: true);
        var reader = await _kit.UserAsync("leser");
        var group = await _kit.GroupAsync("Everyone", everyone: true);
        var book = await _kit.BookAsync("Silman", admin.Id, groupIds: group.Id);
        book.DiagramState = EbookDiagramState.Done; book.SolutionCheckState = EbookDiagramState.Done;
        var d = new EbookDiagram { EbookId = book.Id, Fen = A, Page = 7, FontFamily = "cnn", SideKnown = sideKnown };
        _kit.Db.EbookDiagrams.Add(d);
        await _kit.Db.SaveChangesAsync();
        return (admin, reader, book, d);
    }

    private Task CorrectAsync(AppUser user, Ebook book, EbookDiagram d, string fen)
        => _kit.Corrector.CorrectDiagramPositionAsync(user.Id, false, book.Id, d.Id, fen);

    [Fact]
    public async Task List_OpenNewestFirst_Paged_WithUserBookAndPositions()
    {
        var (_, reader, book, d) = await SetupAsync();
        await CorrectAsync(reader, book, d, B);
        await CorrectAsync(reader, book, d, C);

        var first = await _kit.Corrector.ListAsync(false, null, 1, 1);
        Assert.Equal((2, 2, 1), (first.Total, first.Open, first.Items.Count));
        var row = first.Items[0];
        Assert.Equal(("leser", "Silman", 7, B, C), (row.Username, row.EbookTitle, row.Page, row.OldFen, row.NewFen));
        Assert.True(row.DiagramExists && row.CanRevert);
        var second = (await _kit.Corrector.ListAsync(false, null, 2, 1)).Items.Single();
        Assert.Equal((A, B, false), (second.OldFen, second.NewFen, second.CanRevert));   // überholt: nicht mehr zurücksetzbar
        Assert.Equal(0, (await _kit.Corrector.ListAsync(false, book.Id + 1, 1, 10)).Total);
    }

    [Fact]
    public async Task Reviewed_LeavesOpenList_CanBeReopened()
    {
        var (admin, reader, book, d) = await SetupAsync();
        await CorrectAsync(reader, book, d, B);
        var id = (await _kit.Db.EbookDiagramCorrections.SingleAsync()).Id;

        var row = await _kit.Corrector.SetReviewedAsync(admin.Id, id, true);
        Assert.NotNull(row.ReviewedAt);
        Assert.Equal("chef", row.ReviewedBy);
        Assert.Empty((await _kit.Corrector.ListAsync(false, null, 1, 10)).Items);
        Assert.Single((await _kit.Corrector.ListAsync(true, null, 1, 10)).Items);

        row = await _kit.Corrector.SetReviewedAsync(admin.Id, id, false);
        Assert.Null(row.ReviewedAt);
        Assert.Null(row.ReviewedBy);
        await Assert.ThrowsAsync<NotFoundException>(() => _kit.Corrector.SetReviewedAsync(admin.Id, id + 99, true));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Revert_RestoresFenAndSideKnown_LogsOwnRow_QueuesCheck(bool sideKnown)
    {
        var (admin, reader, book, d) = await SetupAsync(sideKnown);
        await CorrectAsync(reader, book, d, B);
        book.SolutionCheckState = EbookDiagramState.Done;
        await _kit.Db.SaveChangesAsync();
        var id = (await _kit.Db.EbookDiagramCorrections.SingleAsync()).Id;

        var row = await _kit.Corrector.RevertAsync(admin.Id, id);

        Assert.True(row is { RevertedAt: not null, ReviewedAt: not null, ReviewedBy: "chef", CanRevert: false });
        Assert.Equal((A, sideKnown, "cnn"), (d.Fen, d.SideKnown, d.FontFamily));
        Assert.Equal(EbookDiagramState.Pending, book.SolutionCheckState);
        var log = await _kit.Db.EbookDiagramCorrections.SingleAsync(c => c.Id != id);
        Assert.Equal((EbookDiagramCorrection.RevertReason, admin.Id, B, A), (log.Reason, log.UserId, log.OldFen, log.NewFen));
        Assert.NotNull(log.ReviewedAt);
        Assert.Empty((await _kit.Corrector.ListAsync(false, null, 1, 10)).Items);
        await Assert.ThrowsAsync<ConflictException>(() => _kit.Corrector.RevertAsync(admin.Id, id));
    }

    [Fact]
    public async Task Revert_SideOnlyCorrection_AndLegacyRowWithoutOldSide()
    {
        var (admin, reader, book, d) = await SetupAsync();
        await CorrectAsync(reader, book, d, A);           // nur „Zugrecht jetzt bekannt“
        Assert.True(d.SideKnown);
        await _kit.Corrector.RevertAsync(admin.Id, (await _kit.Db.EbookDiagramCorrections.SingleAsync()).Id);
        Assert.Equal((A, false), (d.Fen, d.SideKnown));

        d.Fen = C; d.SideKnown = true;
        var legacy = new EbookDiagramCorrection { EbookId = book.Id, DiagramId = d.Id, UserId = admin.Id, OldFen = B, NewFen = C, ReviewedAt = DateTime.UtcNow };
        _kit.Db.EbookDiagramCorrections.Add(legacy);
        await _kit.Db.SaveChangesAsync();
        await _kit.Corrector.RevertAsync(admin.Id, legacy.Id);
        Assert.Equal((B, false), (d.Fen, d.SideKnown));   // früherer Stand nicht festgehalten → unbekannt
    }

    [Fact]
    public async Task Revert_LaterCorrectionOrMissingDiagram_409_NothingChanged()
    {
        var (admin, reader, book, d) = await SetupAsync();
        await CorrectAsync(reader, book, d, B);
        var id = (await _kit.Db.EbookDiagramCorrections.SingleAsync()).Id;
        await CorrectAsync(reader, book, d, C);
        await Assert.ThrowsAsync<ConflictException>(() => _kit.Corrector.RevertAsync(admin.Id, id));
        Assert.Equal(C, d.Fen);
        _kit.Db.EbookDiagrams.Remove(d);
        await _kit.Db.SaveChangesAsync();
        await Assert.ThrowsAsync<ConflictException>(() => _kit.Corrector.RevertAsync(admin.Id, id));
        Assert.Equal(2, await _kit.Db.EbookDiagramCorrections.CountAsync());
    }

    /// <summary>Geöffnet ist NUR der Einzel-Endpunkt, und der nicht anonym; alles andere hängt an <c>ebooks.manage</c>.</summary>
    [Fact]
    public void Endpoints_SingleForSignedIn_BulkAndReviewListForManagersOnly()
    {
        Assert.NotNull(typeof(EbooksController).GetCustomAttribute<AuthorizeAttribute>());
        var single = typeof(EbooksController).GetMethod(nameof(EbooksController.CorrectDiagramPosition))!;
        Assert.Null(single.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Equal("user-flag", single.GetCustomAttribute<EnableRateLimitingAttribute>()!.PolicyName);

        Assert.Contains(Permissions.EbooksManage, typeof(EbooksAdminController).GetCustomAttribute<HasPermissionAttribute>()!.Policy);
        foreach (var name in new[] { nameof(EbooksAdminController.BulkCorrectPositions), nameof(EbooksAdminController.DiagramCorrections),
                     nameof(EbooksAdminController.ReviewDiagramCorrection), nameof(EbooksAdminController.RevertDiagramCorrection) })
            Assert.Null(typeof(EbooksAdminController).GetMethod(name)!.GetCustomAttribute<AllowAnonymousAttribute>());
    }
}
