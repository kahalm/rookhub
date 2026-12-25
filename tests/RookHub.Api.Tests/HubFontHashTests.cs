using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace RookHub.Api.Tests;

/// <summary>
/// nginx liefert <c>/fonts/*.woff2</c> ein Jahr <c>immutable</c> aus: eine ersetzte Schriftdatei unter gleichem Namen käme bei
/// niemandem an, der die Seite schon kennt (K25). Deshalb tragen die Schriften von LeagueHub und ClubHub die ersten acht Stellen
/// ihres SHA-256 im Namen. Wer eine Datei ersetzt, ohne sie umzubenennen, bekommt hier den neuen Namen genannt.
/// </summary>
public class HubFontHashTests
{
    private static string App
    {
        get
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
                dir = dir.Parent;
            Assert.NotNull(dir);
            return Path.Combine(dir!.FullName, "src", "frontend", "app");
        }
    }

    [Theory]
    [InlineData("leaguehub", 6)]
    [InlineData("clubhub", 8)]
    public void JedeSchrift_TraegtIhrenInhaltsHashImNamen_UndWirdVerwendet(string project, int expected)
    {
        var files = Directory.GetFiles(Path.Combine(App, $"public-{project}", "fonts"), "*.woff2");
        Assert.Equal(expected, files.Length);
        foreach (var file in files)
        {
            var hash = Convert.ToHexStringLower(SHA256.HashData(File.ReadAllBytes(file)))[..8];
            Assert.True(Path.GetFileNameWithoutExtension(file).EndsWith("-" + hash, StringComparison.Ordinal),
                $"{Path.GetFileName(file)}: Inhalt und Name passen nicht zusammen, der Name muss auf -{hash}.woff2 enden");
        }

        var scss = File.ReadAllText(Path.Combine(App, $"src-{project}", $"{project}.scss"));
        var used = Regex.Matches(scss, "url\\(\"/fonts/(?<f>[^\"]+)\"\\)").Select(m => m.Groups["f"].Value).Order(StringComparer.Ordinal);
        Assert.Equal(files.Select(f => Path.GetFileName(f)!).Order(StringComparer.Ordinal), used);
    }
}
