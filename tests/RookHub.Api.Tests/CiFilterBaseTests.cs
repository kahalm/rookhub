using System.Text.RegularExpressions;

namespace RookHub.Api.Tests;

/// <summary>
/// Vergleichsstand des Pfadfilters auf master: der Commit des letzten GRUENEN master-Laufs von docker.yml — dort sind die
/// Images wirklich entstanden. So holt der naechste Push nach, was ein roter oder ersetzter Lauf nicht gebaut hat.
/// Die Suche selbst prueft <c>scripts/tests/test_ci_filter_base.sh</c>; hier steht, dass beide Workflows sie gleich benutzen.
/// </summary>
public class CiFilterBaseTests
{
    private const string Docker = ".github/workflows/docker.yml";
    private const string Tests = ".github/workflows/test.yml";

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

    private static string Job(string workflow, string name)
    {
        var block = Regex.Match(Read(workflow), $@"(?ms)^  {Regex.Escape(name)}:\s*$(.*?)(?=^  [a-z]|\z)").Groups[1].Value;
        Assert.True(block.Length > 0, $"{workflow} kennt keinen Job '{name}'");
        return block;
    }

    private static string FilterStep(string workflow) =>
        Regex.Match(Job(workflow, "changes"), @"(?ms)^      - uses: dorny/paths-filter@[^\n]*$(.*?)(?=^      - |\z)").Groups[1].Value;

    [Fact]
    public void MasterPush_ComparesWithTheLastCommitWhoseImagesWereBuilt()
    {
        var job = Job(Docker, "changes");
        var step = Regex.Match(job, @"(?ms)^      - name: Vergleichsstand[^\n]*$(.*?)(?=^      - |\z)").Groups[1].Value;

        Assert.Contains("id: base", step);
        Assert.Contains("run: bash scripts/ci-filter-base.sh", step);
        // Tag und Handstart vergleichen nichts, dort laeuft ohnehin alles.
        Assert.Contains("if: github.event_name == 'push' && github.ref == 'refs/heads/master'", step);
        Assert.Contains("base: ${{ steps.base.outputs.base }}", FilterStep(Docker));
        Assert.True(job.IndexOf("id: base", StringComparison.Ordinal) < job.IndexOf("id: filter", StringComparison.Ordinal),
            "Der Vergleichsstand muss vor dem Filter feststehen.");
    }

    /// <summary>Verglichen die Tests mit einem anderen Stand als die Image-Jobs, entstuenden Images, deren Tests nicht liefen.</summary>
    [Fact]
    public void TestGate_UsesTheSameBaseAsTheImageBuilds()
    {
        Assert.Contains("filter-base: ${{ steps.base.outputs.base }}", Job(Docker, "changes"));
        Assert.Contains("filter-base: ${{ needs.changes.outputs.filter-base }}", Job(Docker, "tests"));
        Assert.Matches(@"(?m)^      filter-base:\s*\n        type: string\s*\n        required: false\s*\n        default: ''\s*$", Read(Tests));
        Assert.Contains("base: ${{ inputs.filter-base }}", FilterStep(Tests));
    }

    /// <summary>`all` = kein verlaesslicher Vergleichsstand: der Filter bleibt aus und JEDER Bereich gilt als beruehrt.</summary>
    [Theory]
    [InlineData(Docker, "steps.base.outputs.base")]
    [InlineData(Tests, "inputs.filter-base")]
    public void WithoutAReliableBase_EveryAreaCountsAsTouched(string workflow, string source)
    {
        Assert.Contains($"&& {source} != 'all'", FilterStep(workflow));

        var outputs = Regex.Match(Job(workflow, "changes"), @"(?ms)^    outputs:\s*$(.*?)(?=^    \S)").Groups[1].Value;
        var filters = Regex.Matches(outputs, @"(?m)^      (?<name>[a-z-]+): \$\{\{ (?<expr>.*steps\.filter\.outputs\..*) \}\}\s*$");
        Assert.Equal(Regex.Matches(outputs, @"steps\.filter\.outputs\.").Count, filters.Count);
        Assert.True(filters.Count >= 6);
        foreach (Match f in filters)
            Assert.Equal($"{source} == 'all' || steps.filter.outputs.{f.Groups["name"].Value}", f.Groups["expr"].Value);
    }

    /// <summary>Die Abfrage kommt mit Leserechten aus, und nur der Job, der sie braucht, liest Laeufe.</summary>
    [Fact]
    public void ChangesJobs_StayReadOnly()
    {
        static string[] Rights(string job) => Regex.Matches(
                Regex.Match(job, @"(?ms)^    permissions:\s*$(.*?)(?=^    \S)").Groups[1].Value, @"(?m)^      ([a-z-]+: [a-z]+)\s*$")
            .Select(m => m.Groups[1].Value).ToArray();

        Assert.Equal(["contents: read", "actions: read"], Rights(Job(Docker, "changes")));
        Assert.Equal(["contents: read", "pull-requests: read"], Rights(Job(Tests, "changes")));
    }
}
