using System.Text.RegularExpressions;

namespace RookHub.Api.Tests.Accounts;

/// <summary>
/// Jede Datenart aus <c>docs/api/speicherdauer.md</c> steht in der Fristen-Tabelle der Datenschutzseite
/// (<c>features/legal/privacy-periods.ts</c>) oder ist hier mit Begründung ausgenommen. Neue Zeile in der Übersicht ⇒ hier zuordnen.
/// </summary>
public class PrivacyPeriodsDocTests
{
    /// <summary>Eindeutiger Teil der ersten Spalte → Zeile der Datenschutzseite.</summary>
    private static readonly Dictionary<string, string> Rows = new()
    {
        ["`EndlessProgresses`"] = "endless",
        ["`GuessSessions`"] = "attempts",
        ["`BookPuzzleAttempts`"] = "attempts",
        ["`SharedPuzzleAttempts`"] = "attempts",
        ["(`PuzzleAttempts`)"] = "attempts",
        ["`MarkedPositions`"] = "marksAnon",
        ["`AnonymousChessableReviewLines`"] = "extension",
        ["`LeagueClubDrafts`"] = "leagueDrafts",
        ["Formular-Einlesungen ohne Konto"] = "scoresheetAnon",
        ["`ScoresheetScans.AnonIpHash`"] = "ipHash",
        ["Stapel-Uploads ohne Konto (Teilen-Link"] = "scoresheetBatchAnon",
        ["`LeagueBatchUploads.AnonIpHash`"] = "ipHash",
        ["E-Book-Uploads ohne Konto"] = "ebooks",
        ["`SharedLiveViews`"] = "liveViews",
        ["`AnalysisRooms`"] = "analysisRoomsAnon,analysisRooms",
        ["`ExtensionUninstallFeedbacks`"] = "repcheckBye",
        ["`VisitorDays`"] = "visitorCountry",
        ["Benachrichtigungen (gelesen)"] = "notifications",
        ["Admin-/Direktnachrichten"] = "messages",
        ["Formular-Einlesungen, gescheitert"] = "scoresheetFailed",
        ["Formular-Einlesungen, übernommen"] = "scoresheetSaved",
        ["Stapel-Uploads mit Konto"] = "scoresheetBatch",
        ["`ScoresheetScanArchives`"] = "scoresheetArchive",
        ["`SharedSessionService`"] = "sharedLogin",
        ["Discord-Verknüpfungs-Token"] = "linkCodes",
        ["ClubHub-Verknüpfungscode"] = "linkCodes",
        ["`RctTrainingDays`"] = "account",
        ["`EndgameProgresses`"] = "account",
        ["`RepertoireGameCheckHides`"] = "account",
        ["`RepertoireCountedGames`"] = "account",
        ["`OnlineGameTimes`"] = "account",
        ["`ChessableActivities`"] = "account",
        ["`TrainingLessons`"] = "account",
        ["`ExtensionMilestones`"] = "repcheckUsage",
        ["`ExtensionActivityDays`"] = "repcheckDays",
        ["`UserVideoSharedProgress`"] = "account",
        ["`UserCourseVideoLists`"] = "courseVideos",
        ["`GameAnalyses` samt"] = "account",
        ["`PositionEvaluations`"] = "positionEvaluations",
        ["`AppUsers.GuestMergedIntoUserId`"] = "account",
        ["Konto selbst"] = "account",
        ["Logs (IP"] = "logs",
        ["Datenbank-Sicherungen"] = "backups",
    };

    /// <summary>Bewusst nicht in der Tabelle der Datenschutzseite.</summary>
    private static readonly Dictionary<string, string> Exempt = new()
    {
        ["`GameAnalysisWatchers`"] = "Vormerkung für eine Benachrichtigung, geht mit ihr",
        ["`BoardPhotoReads`"] = "im Absatz „Stellung aus Bild“ unter „KI-Dienste“ beschrieben",
        ["`PasswordResetTokens`"] = "kurzlebiger Einmal-Code (nur Hash)",
        ["`AuthHandoffTokens`"] = "kurzlebiger Einmal-Code (nur Hash)",
        ["`EngineThroughputBuckets`"] = "Betriebszähler ohne Personenbezug",
        ["`CourseVideoNumbers`"] = "ohne Kontobezug; im Absatz „Kursvideos“ beschrieben",
        ["Fertige Analysen von Meister-"] = "gehören keinem Konto; Liga-Daten im Abschnitt „LeagueHub“",
        ["Videos und JSON-Dateien der Trainerstunden"] = "liegen außerhalb von RookHub",
    };

    /// <summary>Zeilen der Datenschutzseite, deren Frist nicht aus dieser API stammt.</summary>
    private static readonly string[] Foreign = ["botDm"];

    [Fact]
    public void EveryRetentionRow_IsOnThePrivacyPageOrExplicitlyExempt()
    {
        var known = Rows.Keys.Concat(Exempt.Keys).ToList();
        var kinds = File.ReadAllLines(Path.Combine(RepoRoot(), "docs", "api", "speicherdauer.md"))
            .Where(l => l.StartsWith("| ") && !l.StartsWith("| Datenart"))
            .Select(l => l[2..].Split(" | ")[0]).ToList();
        Assert.NotEmpty(kinds);

        Assert.All(kinds, kind => Assert.True(known.Count(kind.Contains) == 1,
            $"„{kind}“: genau einer Zeile von privacy-periods.ts zuordnen oder hier mit Begründung ausnehmen"));
        Assert.All(known, k => Assert.True(kinds.Any(kind => kind.Contains(k)), $"„{k}“ steht nicht mehr in speicherdauer.md"));
    }

    [Fact]
    public void PrivacyPage_ShowsExactlyTheAssignedRows()
    {
        var source = File.ReadAllText(Path.Combine(
            RepoRoot(), "src", "frontend", "app", "src", "app", "features", "legal", "privacy-periods.ts"));
        var shown = Regex.Matches(source, @"rows: \[([^\]]*)\]")
            .SelectMany(m => Regex.Matches(m.Groups[1].Value, "'([^']+)'").Select(x => x.Groups[1].Value)).ToList();

        var assigned = Rows.Values.SelectMany(v => v.Split(',')).Concat(Foreign).Distinct().Order();
        Assert.Equal(assigned, shown.Order());
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.dev.yml")))
            dir = dir.Parent;
        Assert.NotNull(dir);
        return dir!.FullName;
    }
}
