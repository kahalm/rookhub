using System.Text.RegularExpressions;

namespace RookHub.Api.Tests;

/// <summary>
/// Gedankenstrich in sichtbaren Servertexten: überall „ – “, nie „ — “ (Entscheidung des Betreibers 01.01.2027, Fund
/// d16-rk-en-gedankenstrich-gemischt, docs/DESIGN.md 6). Quellscan wie <see cref="NativeConfirmGuardTests"/>. Kommentare und Log-Zeilen
/// zählen nicht, ein allein stehendes „—“ (kein Wert) und Muster zum Lesen fremder Texte („[-–—]“) haben kein Leerzeichen daneben.
/// </summary>
public class EmDashGuardTests
{
    /// <summary>Dateien, deren Zeichenketten niemand als Oberflächentext sieht — mit Grund.</summary>
    private static readonly Dictionary<string, string> Exempt = new()
    {
        ["ClubFableExplanations.cs"] = "Prompt",
        ["MoveComparisonPrompts.cs"] = "Prompt",
        ["MoveComparisonClaims.cs"] = "Prompt (Hinweis für die zweite Anfrage)",
        ["ExplanationFacts.cs"] = "Prompt",
        ["GameMoveExplanationService.cs"] = "Prompt",
        ["GameRecapService.cs"] = "Prompt",
        ["GameRoastService.cs"] = "Prompt",
        ["CommentTranslator.cs"] = "Prompt",
        ["HintBoardCheck.cs"] = "Prompt",
        ["HintGenerationService.cs"] = "Prompt",
        ["ScoresheetVisionClient.cs"] = "Prompt",
        ["ChessMaxims.cs"] = "Prompt",
        ["AnalysisJobRunEnd.cs"] = "gespeicherte Gründe, das Frontend übersetzt sie am Wortlaut (job-error.util.ts, JobErrorTextTests)",
        ["BrokerFailurePolicy.cs"] = "gespeicherte Gründe, das Frontend übersetzt sie am Wortlaut (job-error.util.ts, JobErrorTextTests)",
        ["ScoresheetComments.cs"] = "Marke „sheet: —“ im PGN",
        ["ExternalDirectorySource.cs"] = "Betriebsmeldungen der nächtlichen Läufe",
        ["EbookSideMarks.cs"] = "interne Begründung der Zugrecht-Lesung",
        ["AdminSeeder.cs"] = "Konsole beim Start",
        ["EncryptionService.cs"] = "Abbruch beim Start",
        ["SecretConfigCheck.cs"] = "Abbruch beim Start",
        ["StartupChecks.cs"] = "Abbruch beim Start",
        ["DataProtectionSetup.cs"] = "Log beim Start",
    };

    private static readonly Regex Comments = new(@"/\*.*?\*/|(?<![:\\])//[^\n]*", RegexOptions.Compiled | RegexOptions.Singleline);
    private static readonly Regex Dash = new(@"\s—|—\s", RegexOptions.Compiled);
    private static readonly Regex LogCall = new(@"\bLog(Trace|Debug|Information|Warning|Error|Critical)?\(", RegexOptions.Compiled);

    /// <summary>Zeilennummern der Gedankenstriche „—“ außerhalb von Kommentaren und Log-Aufrufen.</summary>
    private static List<int> Lines(string source)
    {
        var code = Comments.Replace(source, m => new string('\n', m.Value.Count(c => c == '\n')));
        var hits = new List<int>();
        foreach (Match m in Dash.Matches(code))
        {
            var before = code[..m.Index];
            var start = new[] { ";\n", "{\n", "}\n" }.Max(s => before.LastIndexOf(s, StringComparison.Ordinal));
            if (!LogCall.IsMatch(before[Math.Max(0, start)..])) hits.Add(before.Count(c => c == '\n') + 1);
        }
        return hits;
    }

    [Fact]
    public void Lines_FindsTextButNotCommentsOrLogs()
    {
        Assert.Equal([1], Lines("throw new X(\"weg — neu\");\n"));
        Assert.Empty(Lines("// a — b\n/* c — d */\nlog.LogWarning(\"x\"\n  + \" — y\");\nreturn v ?? \"—\";\n"));
    }

    [Fact]
    public void VisibleTexts_UseEnDash()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml"))) dir = dir.Parent;
        Assert.NotNull(dir);
        var root = Path.Combine(dir!.FullName, "src", "api", "RookHub.Api");
        var files = Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories)
            .Where(f => !Regex.IsMatch(Path.GetRelativePath(root, f), @"(^|[\\/])(bin|obj|Migrations)[\\/]")).ToList();
        Assert.True(files.Count > 300, $"Nur {files.Count} Quelldateien gefunden – Pfad kaputt?");
        Assert.Empty(Exempt.Keys.Except(files.Select(f => Path.GetFileName(f)!)));
        var hits = files.Where(f => !Exempt.ContainsKey(Path.GetFileName(f)))
            .SelectMany(f => Lines(File.ReadAllText(f)).Select(n => $"{Path.GetRelativePath(root, f)}:{n}")).ToList();
        // Texte aus mitgelieferten Daten, z. B. die Merksätze auf /maxims (chess-maxims.json); JSON hat keine Kommentare.
        var assets = Directory.GetFiles(Path.Combine(root, "Assets"), "*.json", SearchOption.AllDirectories);
        Assert.Contains(assets, f => Path.GetFileName(f) == "chess-maxims.json");
        hits.AddRange(assets.SelectMany(f => File.ReadLines(f).Select((line, i) => (line, i)).Where(x => Dash.IsMatch(x.line))
            .Select(x => $"{Path.GetRelativePath(root, f)}:{x.i + 1}")));
        Assert.True(hits.Count == 0, "Gedankenstrich „—“ in einem sichtbaren Text, bitte „ – “ nehmen: " + string.Join(", ", hits));
    }
}
