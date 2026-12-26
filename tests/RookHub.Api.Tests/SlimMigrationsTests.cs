using System.Text.RegularExpressions;

namespace RookHub.Api.Tests;

/// <summary>
/// Der sparsame Bau (<c>-p:SlimMigrations=true</c>, <c>SlimMigrations.targets</c>) übersetzt alte Migrationen ohne ihr
/// Zielmodell. Geprüft wird das Muster aus der Datei selbst an den echten Migrationen: ändert EF die Form der
/// erzeugten Dateien, fällt es hier auf und nicht erst auf einem kleinen Rechner.
/// </summary>
public class SlimMigrationsTests
{
    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return dir!.FullName;
    }

    private static string ApiFile(string name) => Path.Combine(RepoRoot(), "src", "api", "RookHub.Api", name);

    private static Regex BodyPattern()
    {
        var match = Regex.Match(File.ReadAllText(ApiFile("SlimMigrations.targets")), "new Regex\\(@\"(?<p>[^\"]+)\"\\)");
        Assert.True(match.Success, "Muster in SlimMigrations.targets nicht gefunden");
        return new Regex(match.Groups["p"].Value);
    }

    [Fact]
    public void Pattern_EveryMigrationDesigner_LosesOnlyItsTargetModel()
    {
        var pattern = BodyPattern();
        var files = Directory.GetFiles(ApiFile("Migrations"), "*.Designer.cs");
        Assert.NotEmpty(files);

        foreach (var file in files)
        {
            var text = File.ReadAllText(file);
            var slim = pattern.Replace(text, "$1$3", 1);
            var name = Path.GetFileName(file);

            Assert.True(slim.Length < 3000, $"{name}: Zielmodell nicht entfernt");
            Assert.Matches(@"void BuildTargetModel\(ModelBuilder modelBuilder\)\s*\{\s*\}\s*\}\s*\}\s*$", slim);
            Assert.Equal(Head(text), Head(slim));
        }

        // Alles vor der Methode: Attribute (Kennung der Migration), Klasse, Namespace, usings.
        static string Head(string source) => source[..source.IndexOf("void BuildTargetModel", StringComparison.Ordinal)];
    }

    [Fact]
    public void Switch_IsOffByDefault_AndNotUsedForImages()
    {
        Assert.Contains("Project=\"SlimMigrations.targets\" Condition=\"'$(SlimMigrations)' == 'true'\"",
            File.ReadAllText(ApiFile("RookHub.Api.csproj")));
        Assert.DoesNotContain("SlimMigrations", File.ReadAllText(ApiFile("Dockerfile")));
        // Erlaubt nur in test.yml und nur an den Schritten, die testen oder ein Werkzeug probeweise bauen (Issue #49).
        // Alles andere (Images, Migrationen) übersetzt die Migrationen vollständig.
        foreach (var workflow in Directory.GetFiles(Path.Combine(RepoRoot(), ".github", "workflows"), "*.yml"))
            foreach (var line in File.ReadAllLines(workflow).Where(l => l.Contains("SlimMigrations")))
            {
                Assert.Equal("test.yml", Path.GetFileName(workflow));
                Assert.Matches(@"^      - run: dotnet (test tests/|build tools/)\S+ .*-p:SlimMigrations=true$", line);
            }
    }
}
