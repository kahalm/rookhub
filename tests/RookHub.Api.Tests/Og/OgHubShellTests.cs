using System.Text.RegularExpressions;

namespace RookHub.Api.Tests.Og;

/// <summary>
/// K26: LeagueHub und ClubHub hatten in ihrer <c>index.html</c> keine og-Tags, ein geteilter Link zeigte nur den Seitentitel.
/// </summary>
public class OgHubShellTests
{
    private static string Shell(string project) =>
        File.ReadAllText(Path.Combine(AppDir(), $"src-{project}", "index.html"));

    private static string AppDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return Path.Combine(dir!.FullName, "src", "frontend", "app");
    }

    private static Dictionary<string, string> Tags(string html) =>
        Regex.Matches(html, "<meta (?:property|name)=\"(?<k>(?:og|twitter):[^\"]+)\" content=\"(?<v>[^\"]+)\">")
            .ToDictionary(m => m.Groups["k"].Value, m => m.Groups["v"].Value);

    [Theory]
    [InlineData("leaguehub", "LeagueHub")]
    [InlineData("clubhub", "ClubHub")]
    public void IndexHtml_HasTitleDescriptionAndOwnImage(string project, string name)
    {
        var tags = Tags(Shell(project));
        Assert.Equal(name, tags["og:title"]);
        Assert.Equal(name, tags["og:site_name"]);
        Assert.False(string.IsNullOrWhiteSpace(tags["og:description"]));
        Assert.Equal("summary_large_image", tags["twitter:card"]);
        // Das Bild muss im EIGENEN Ordner liegen: fehlt es, lieferte die Adresse die index.html (SPA-Rueckfall).
        Assert.Equal("/og-image.png", tags["og:image"]);
        var png = File.ReadAllBytes(Path.Combine(AppDir(), $"public-{project}", "og-image.png"));
        Assert.Equal("PNG", System.Text.Encoding.ASCII.GetString(png, 1, 3));
        Assert.Equal(tags["og:image:width"], System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(png.AsSpan(16)).ToString());
        Assert.Equal(tags["og:image:height"], System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian(png.AsSpan(20)).ToString());
        Assert.Equal(("1200", "630"), (tags["og:image:width"], tags["og:image:height"]));
    }

    /// <summary>Genau dieses Tag ersetzt nginx fuer Vorschau-Abrufer durch die vollstaendige Adresse (<c>$rookhub_og_shell_tag</c>).</summary>
    [Theory]
    [InlineData("src")]
    [InlineData("src-turnier")]
    [InlineData("src-kidhub")]
    [InlineData("src-leaguehub")]
    [InlineData("src-clubhub")]
    public void IndexHtml_CarriesTheImageTagNginxReplaces(string source)
    {
        var html = File.ReadAllText(Path.Combine(AppDir(), source, "index.html"));
        Assert.Single(Regex.Matches(html, "property=\"og:image\" content=\"/og-image\\.png\""));
        Assert.Single(Regex.Matches(html, "property=\"og:image\""));
    }

    /// <summary>ClubHub ist eine Kartei von Kindern: die Vorschau in einem Chat sagt nichts darueber, was drinsteht.</summary>
    [Fact]
    public void ClubHub_PreviewIsNeutral()
    {
        // Auch die Vorlage des Bilds: ihr sichtbarer Text steht im Bild (K41).
        var picture = File.ReadAllText(Path.Combine(AppDir(), "..", "..", "..", "design", "og-clubhub.html"));
        var text = string.Join(' ', Tags(Shell("clubhub")).Values) + picture[picture.IndexOf("<body>", StringComparison.Ordinal)..];
        foreach (var word in new[] { "Kind", "Jugend", "Kartei", "Kontakt", "Anwesenheit" })
            Assert.DoesNotContain(word, text, StringComparison.OrdinalIgnoreCase);
    }
}
