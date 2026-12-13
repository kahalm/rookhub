using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Data;
using RookHub.Api.Migrations;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// „Stellung korrigieren“ für jeden Leser (1.151.0) durch die ECHTE Pipeline gegen MariaDB: Leser mit Zugang darf, anonym 401,
/// ohne Buchzugang 404, Sammel-Endpunkt und Prüfliste für Leser weiterhin 403; der Admin sieht den Namen, hakt ab, setzt zurück.
/// </summary>
[Collection(ApiFactoryCollection.Name)]
public class EbookCorrectionApiTests(EbookCorrectionFixture fixture) : IAsyncLifetime, IClassFixture<EbookCorrectionFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private const string Old = "8/8/8/8/8/8/8/K6k w - - 0 1";
    private const string New = "4k3/8/8/8/8/8/8/4K3 b - - 0 1";
    private const string AdminList = "/api/admin/ebooks/diagram-corrections";

    private async Task<(int Id, HttpClient Client)> UserAsync(string name, bool admin = false)
    {
        using var scope = fixture.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var user = new AppUser { Username = name, Email = name + "@test.invalid", IsAdmin = admin, PasswordHash = BCrypt.Net.BCrypt.HashPassword("egal-egal-2026") };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var client = fixture.Factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            (await scope.ServiceProvider.GetRequiredService<AuthService>().IssueTokenAsync(user)).Token);
        return (user.Id, client);
    }

    private async Task<(int Book, int Diagram)> BookAsync(int readerId)
    {
        await using var db = fixture.Schema.NewContext();
        var group = new Group { Name = "Leser", CreatedAt = DateTime.UtcNow };
        var book = new Ebook { Title = "Silman", Source = EbookSource.Library, DiagramState = EbookDiagramState.Done, DiagramCount = 1 };
        db.AddRange(group, book);
        await db.SaveChangesAsync();
        var d = new EbookDiagram { EbookId = book.Id, Fen = Old, Page = 7, FontFamily = "cnn" };
        db.UserGroups.Add(new UserGroup { UserId = readerId, GroupId = group.Id });
        db.EbookGroupAccesses.Add(new EbookGroupAccess { EbookId = book.Id, GroupId = group.Id });
        db.EbookDiagrams.Add(d);
        await db.SaveChangesAsync();
        return (book.Id, d.Id);
    }

    [MySqlFact]
    public async Task Reader_MayCorrectSingle_OthersNot_AdminReviewsAndReverts()
    {
        var (readerId, reader) = await UserAsync("ecr-leser");
        var (_, stranger) = await UserAsync("ecr-fremd");
        var (_, admin) = await UserAsync("ecr-chef", admin: true);
        var (book, diagram) = await BookAsync(readerId);
        var single = $"/api/ebooks/{book}/diagrams/{diagram}/position";
        var bulk = new { items = new[] { new { diagramId = diagram, fen = New, sideKnown = true } } };

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.Factory.CreateClient().PutAsJsonAsync(single, new { fen = New })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PutAsJsonAsync(single, new { fen = New })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.PostAsJsonAsync("/api/admin/ebooks/diagrams/positions", bulk)).StatusCode);

        var ok = await reader.PutAsJsonAsync(single, new { fen = New });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(New, (await ok.Content.ReadFromJsonAsync<JsonObject>())!["fen"]!.GetValue<string>());

        // Prüfliste: nur für Verwalter.
        var list = (await admin.GetFromJsonAsync<JsonObject>(AdminList))!;
        Assert.Equal(1, list["open"]!.GetValue<int>());
        var row = Assert.Single(list["items"]!.AsArray())!;
        var id = row["id"]!.GetValue<int>();
        Assert.Equal(("ecr-leser", "Silman", Old, New, true), (row["username"]!.GetValue<string>(), row["ebookTitle"]!.GetValue<string>(),
            row["oldFen"]!.GetValue<string>(), row["newFen"]!.GetValue<string>(), row["canRevert"]!.GetValue<bool>()));
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.GetAsync(AdminList)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.PutAsJsonAsync($"{AdminList}/{id}/reviewed", new { reviewed = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.PostAsync($"{AdminList}/{id}/revert", null)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"{AdminList}/{id}/reviewed", new { reviewed = true })).StatusCode);
        Assert.Empty((await admin.GetFromJsonAsync<JsonObject>(AdminList))!["items"]!.AsArray());
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync($"{AdminList}/{id}/revert", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"{AdminList}/{id}/revert", null)).StatusCode);
        Assert.Equal(2, (await admin.GetFromJsonAsync<JsonObject>($"{AdminList}?status=all&ebookId={book}"))!["total"]!.GetValue<int>());
        await using var db = fixture.Schema.NewContext();
        var d = await db.EbookDiagrams.SingleAsync(x => x.Id == diagram);
        Assert.Equal((Old, false), (d.Fen, d.SideKnown));
    }

    /// <summary>Die Migration darf zweimal laufen (abgebrochener Start) und hakt den Bestand ab.</summary>
    [MySqlFact]
    public async Task Migration_RunsAgain_AndMarksExistingRowsReviewed()
    {
        var (userId, _) = await UserAsync("ecr-alt");
        var (book, diagram) = await BookAsync(userId);
        await using var db = fixture.Schema.NewContext();
        var created = new DateTime(2026, 11, 28, 10, 0, 0, DateTimeKind.Utc);
        db.EbookDiagramCorrections.Add(new EbookDiagramCorrection { EbookId = book, DiagramId = diagram, UserId = userId, OldFen = Old, NewFen = New, Reason = "bulk", CreatedAt = created });
        await db.SaveChangesAsync();
        foreach (var op in new EbookCorrectionReview().UpOperations) await db.Database.ExecuteSqlRawAsync(Assert.IsType<SqlOperation>(op).Sql);
        var row = await db.EbookDiagramCorrections.AsNoTracking().SingleAsync();
        Assert.Equal((userId, created, (int?)null), (row.UserId, row.ReviewedAt, row.ReviewedByUserId));
    }
}

public sealed class EbookCorrectionFixture() : MariaDbClassFixture("ecr", withApp: true)
{
    protected override ApiFactory CreateFactory(string connectionString)
        => new(connectionString, new Dictionary<string, string?> { [RateLimitScale.ConfigKey] = "10" });
}
