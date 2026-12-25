using System.Text.RegularExpressions;

namespace RookHub.Api.Tests.Og;

/// <summary>
/// K26: LeagueHub und ClubHub hatten in ihrer <c>index.html</c> keine og-Tags, ein geteilter Link zeigte nur den Seitentitel.
/// </summary>
public class OgHubShellTests
{
    private static string Shell(string project)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return File.ReadAllText(Path.Combine(dir!.FullName, "src", "frontend", "app", $"src-{project}", "index.html"));
    }

    private static Dictionary<string, string> Tags(string html) =>
        Regex.Matches(html, "<meta (?:property|name)=\"(?<k>(?:og|twitter):[^\"]+)\" content=\"(?<v>[^\"]+)\">")
            .ToDictionary(m => m.Groups["k"].Value, m => m.Groups["v"].Value);

    [Theory]
    [InlineData("leaguehub", "LeagueHub")]
    [InlineData("clubhub", "ClubHub")]
    public void IndexHtml_HasTitleAndDescription_AndPromisesNoMissingImage(string project, string name)
    {
        var tags = Tags(Shell(project));
        Assert.Equal(name, tags["og:title"]);
        Assert.Equal(name, tags["og:site_name"]);
        Assert.False(string.IsNullOrWhiteSpace(tags["og:description"]));
        // Ohne eigenes Vorschaubild keine og:image-Zeile: die Adresse lieferte sonst die index.html (SPA-Rueckfall).
        Assert.DoesNotContain("og:image", tags.Keys);
        Assert.Equal("summary", tags["twitter:card"]);
    }

    /// <summary>ClubHub ist eine Kartei von Kindern: die Vorschau in einem Chat sagt nichts darueber, was drinsteht.</summary>
    [Fact]
    public void ClubHub_PreviewIsNeutral()
    {
        var text = string.Join(' ', Tags(Shell("clubhub")).Values);
        foreach (var word in new[] { "Kind", "Jugend", "Kartei", "Kontakt", "Anwesenheit" })
            Assert.DoesNotContain(word, text, StringComparison.OrdinalIgnoreCase);
    }
}
