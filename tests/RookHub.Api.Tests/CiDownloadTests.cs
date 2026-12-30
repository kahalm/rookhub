using System.Text.RegularExpressions;

namespace RookHub.Api.Tests;

/// <summary>
/// Downloads beim Bauen (Dockerfiles, Workflows, Actions, Modell-Skripte): eine kurze Stoerung der Gegenstelle wird mit
/// begrenzter Wiederholung ueberbrueckt, und was geladen wurde, muss zur festgeschriebenen Pruefsumme passen.
/// </summary>
public class CiDownloadTests
{
    private static readonly string[] Skipped = ["node_modules", "bin", "obj", ".git", "runs", ".angular", "dist"];

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return dir!.FullName;
    }

    private static string Read(string relativePath) =>
        File.ReadAllText(Path.Combine(RepoRoot(), relativePath.Replace('/', Path.DirectorySeparatorChar)));

    private static IEnumerable<string> Files(string dir) =>
        Directory.EnumerateFiles(dir).Concat(Directory.EnumerateDirectories(dir)
            .Where(d => !Skipped.Contains(Path.GetFileName(d)) && new DirectoryInfo(d).LinkTarget is null)
            .SelectMany(Files));

    /// <summary>Dateien, die beim Bauen etwas aus dem Netz holen koennen (Modell-Skripte: test_maia_fetch.sh).</summary>
    private static List<string> BuildFiles()
    {
        var root = RepoRoot();
        return new[] { ".github", "engine-provider", "kibana-init", "src", "tools" }
            .SelectMany(d => Files(Path.Combine(root, d)))
            .Where(f => Path.GetFileName(f).StartsWith("Dockerfile", StringComparison.Ordinal)
                || (f.Contains(".github", StringComparison.Ordinal) && f.EndsWith(".yml", StringComparison.Ordinal)))
            .Select(f => Path.GetRelativePath(root, f).Replace(Path.DirectorySeparatorChar, '/'))
            .Order(StringComparer.Ordinal).ToList();
    }

    /// <summary>Befehle ohne Kommentarzeilen, Fortsetzungen (`\`) in einer Zeile.</summary>
    private static IEnumerable<string> Commands(string file)
    {
        var text = string.Join('\n', Read(file).Split('\n').Where(l => !l.TrimStart().StartsWith('#')));
        return Regex.Replace(text, @"\\\r?\n\s*", " ").Split('\n');
    }

    [Fact]
    public void EveryCurlDownload_RetriesALimitedNumberOfTimes()
    {
        var files = BuildFiles();
        Assert.Contains("engine-provider/Dockerfile", files);
        Assert.Contains(".github/actions/dotnet-sdk/action.yml", files);

        var bare = new List<string>();
        var seen = 0;
        foreach (var file in files)
        foreach (Match call in Commands(file).SelectMany(l => Regex.Matches(l, @"\bcurl -[^;|]*")))
        {
            var line = call.Value;
            if (line.Contains("-X POST", StringComparison.Ordinal)) continue;   // Ausloesen ist kein Download (deploy.yml)
            seen++;
            if (!Regex.IsMatch(line, @"--retry [1-9] ") || !line.Contains("--retry-all-errors ", StringComparison.Ordinal)
                || !line.Contains("--retry-delay ", StringComparison.Ordinal) || !line.Contains("--connect-timeout ", StringComparison.Ordinal)
                || !line.Contains("--max-time ", StringComparison.Ordinal))
                bare.Add($"{file}: {line.Trim()}");
        }
        Assert.True(seen >= 7, $"nur {seen} Downloads gefunden");
        Assert.True(bare.Count == 0, "Download ohne begrenzte Wiederholung:\n  " + string.Join("\n  ", bare));
    }

    [Fact]
    public void EngineProviderImages_VerifyWhatTheyDownload()
    {
        var stockfish = Read("engine-provider/Dockerfile");
        Assert.Matches(@"(?m)^ARG SF_SHA256=[0-9a-f]{64}\r?$", stockfish);
        Assert.Contains("echo \"${SF_SHA256}  /tmp/sf.tar.gz\" | sha256sum -c -", stockfish);
        var lc0 = Read("engine-provider/lc0/Dockerfile");
        Assert.Matches(@"(?m)^ARG LC0_NET_SHA256=[0-9a-f]{64}\r?$", lc0);
        Assert.Contains("echo \"${LC0_NET_SHA256}  ", lc0);
        foreach (var file in new[] { stockfish, lc0 })
        {
            Assert.Matches(@"(?m)^ARG PROVIDER_SHA256=[0-9a-f]{64}\r?$", file);
            Assert.Contains("echo \"${PROVIDER_SHA256}  /opt/provider.py\" | sha256sum -c -", file);
        }
    }

    /// <summary>`git clone` und `gh release download` wiederholen nicht von selbst — sie stehen in einer begrenzten Schleife.</summary>
    [Theory]
    [InlineData("engine-provider/lc0/Dockerfile", "git clone ")]
    [InlineData(".github/workflows/docker.yml", "gh release download ")]
    public void OtherDownloads_RunInALimitedLoop(string file, string command)
    {
        var loops = Regex.Matches(Read(file), @"for try in 1 2 3 4 5; do(?<body>[\s\S]*?)\bdone\b").Select(m => m.Groups["body"].Value);
        var body = Assert.Single(loops, b => b.Contains(command, StringComparison.Ordinal));
        Assert.Contains("sleep ", body);
        Assert.Contains("exit 1", body);
    }
}
