using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Diagramm-Werkzeuge der Verwalter durch die ECHTE Pipeline gegen MariaDB: Recht, JSON-Form, Schreiben, je Buch alles oder nichts.</summary>
[Collection(ApiFactoryCollection.Name)]
public class EbookDiagramAdminApiTests(EbookDiagramAdminFixture fixture) : IAsyncLifetime, IClassFixture<EbookDiagramAdminFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync()
    {
        if (Directory.Exists(fixture.Root)) Directory.Delete(fixture.Root, recursive: true);
        return Task.CompletedTask;
    }

    private const string Fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";

    private async Task<HttpClient> UserAsync(string name, bool admin)
    {
        using var scope = fixture.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var user = new AppUser { Username = name, Email = name + "@test.invalid", IsAdmin = admin, PasswordHash = BCrypt.Net.BCrypt.HashPassword("egal-egal-2026") };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var client = fixture.Factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
            (await scope.ServiceProvider.GetRequiredService<AuthService>().IssueTokenAsync(user)).Token);
        return client;
    }

    /// <summary>Buch mit PDF (nur Zeile) und EPUB (Kapitel 1: a, b, c) samt den übergebenen Diagrammen.</summary>
    private async Task<int> BookAsync(params EbookDiagram[] diagrams)
    {
        var rel = $"files/{Guid.NewGuid():N}.epub";
        Directory.CreateDirectory(Path.Combine(fixture.Root, "files"));
        using (var zip = ZipFile.Open(Path.Combine(fixture.Root, rel), ZipArchiveMode.Create))
        {
            void Add(string name, string text) { using var w = new StreamWriter(zip.CreateEntry(name).Open()); w.Write(text); }
            Add("META-INF/container.xml", """<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>""");
            Add("book.opf", """<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="x" href="x.xhtml"/></manifest><spine><itemref idref="x"/></spine></package>""");
            Add("x.xhtml", "<img src='a.gif'/><img src='b.gif'/><img src='c.gif'/>");
        }
        await using var db = fixture.Schema.NewContext();
        var book = new Ebook
        {
            Title = "Nunn", Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done, SolutionCheckState = EbookDiagramState.Done,
            DiagramCount = diagrams.Length, PageCount = 20,
            Files = [new() { Format = "pdf", RelativePath = rel + ".pdf", FileName = "x.pdf" }, new() { Format = "epub", RelativePath = rel, FileName = "x.epub" }],
        };
        db.Ebooks.Add(book);
        await db.SaveChangesAsync();
        foreach (var d in diagrams) d.EbookId = book.Id;
        db.EbookDiagrams.AddRange(diagrams);
        await db.SaveChangesAsync();
        return book.Id;
    }

    private static EbookDiagram Diagram(double y, string? image) => new()
        { Page = 5, X = 0.1, Y = y, W = 0.3, H = 0.2, Fen = Fen, FontFamily = "cnn", ImageRef = image, EpubChapter = image == null ? null : 1 };

    [MySqlFact]
    public async Task ImageRefs_OnlyForManagers_SwapIsWritten_BadBookStaysUntouched()
    {
        const string url = "/api/admin/ebooks/diagrams/image-refs";
        var admin = await UserAsync("eda-chef", admin: true);
        var reader = await UserAsync("eda-leser", admin: false);
        EbookDiagram a = Diagram(0.1, "a.gif"), b = Diagram(0.5, "b.gif"), x = Diagram(0.1, "a.gif"), y = Diagram(0.5, null);
        await BookAsync(a, b);
        var bad = await BookAsync(x, y);
        object Body(bool dryRun) => new
        {
            items = new object[]
            {
                new { diagramId = a.Id, oldImageRef = "a.gif", imageRef = "b.gif", epubChapter = 1 },
                new { diagramId = b.Id, oldImageRef = "b.gif", imageRef = "a.gif", epubChapter = 1 },
                new { diagramId = y.Id, oldImageRef = (string?)null, imageRef = "c.gif", epubChapter = 1 },
                new { diagramId = x.Id, oldImageRef = "c.gif", imageRef = (string?)null, epubChapter = (int?)null },
            },
            reason = "it", dryRun,
        };
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.Factory.CreateClient().PostAsJsonAsync(url, Body(true))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await reader.PostAsJsonAsync(url, Body(true))).StatusCode);

        async Task<string> RunAsync(bool dryRun)
        {
            var res = await admin.PostAsJsonAsync(url, Body(dryRun));
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var json = (await res.Content.ReadFromJsonAsync<JsonObject>())!;
            Assert.Equal(bad, Assert.Single(json["blockedBooks"]!.AsArray())!["ebookId"]!.GetValue<int>());
            Assert.Equal(dryRun ? 0 : 2, json["saved"]!.GetValue<int>());
            Assert.Equal(["ok", "ok", "ok", "conflict"], json["items"]!.AsArray().Select(i => i!["status"]!.GetValue<string>()));
            await using var db = fixture.Schema.NewContext();
            return string.Join(" ", await db.EbookDiagrams.OrderBy(d => d.Id).Select(d => d.ImageRef ?? "-").ToListAsync());
        }
        Assert.Equal("a.gif b.gif a.gif -", await RunAsync(dryRun: true));
        Assert.Equal("b.gif a.gif a.gif -", await RunAsync(dryRun: false));
    }
}

public sealed class EbookDiagramAdminFixture() : MariaDbClassFixture("eda", withApp: true)
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "rookhub-it-ebooks", Guid.NewGuid().ToString("N"));

    protected override ApiFactory CreateFactory(string connectionString)
        => new(connectionString, new Dictionary<string, string?> { ["Ebooks:Root"] = Root, [RateLimitScale.ConfigKey] = "10" });
}
