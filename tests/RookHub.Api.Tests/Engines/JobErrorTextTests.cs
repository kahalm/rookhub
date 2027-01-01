using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Tests.Engines;

/// <summary>
/// Gründe an Aufträgen (<c>LastError</c>) übersetzt die Oberfläche anhand ihres Wortlauts. Wer hier einen Text ändert,
/// ändert auch <c>features/analysis/job-error.util.ts</c> und dessen Spec (dieselben literalen Werte).
/// </summary>
public class JobErrorTextTests
{
    private static readonly TimeSpan MinRuntime = TimeSpan.FromSeconds(60);

    private static RunFacts Facts(int reached, double seconds = 1, int fruitless = 0, bool foreign = false, int runs = 0, int engines = 0)
        => new(TargetNodes: null, TargetDepth: 30, ReachedDepth: reached, DepthAtStart: 10, NodeGoalReached: false, CurrentNodes: 0,
            EngineFinished: false, PreviousNodes: null, DirectEngine: true, CancelledByUs: false, LiveOnEngine: false, GotData: true,
            RunTime: TimeSpan.FromSeconds(seconds), FruitlessMinRuntime: MinRuntime, FruitlessAttempts: fruitless, ForeignOutput: foreign,
            ForeignRunsOfJob: runs, ForeignEnginesOfJob: engines);

    [Fact]
    public void BrokerErrors_KeepTheTextsTheFrontendTranslates()
    {
        Assert.Equal("Lichess nicht erreichbar", BrokerFailurePolicy.LichessUnreachable.Error);
        Assert.Equal("Broker nicht erreichbar", BrokerFailurePolicy.Unreachable.Error);
        Assert.Equal("Broker antwortete nicht", BrokerFailurePolicy.NoHeaders.Error);
        Assert.Equal("Broker antwortete 404 — andere Engine", BrokerFailurePolicy.SwitchedEngine(404, TimeSpan.Zero).Error);
        Assert.Equal("Broker antwortete 503", BrokerFailurePolicy.OnStatus(503, false, 0, null).Outcome.Error);
        Assert.Equal("Broker antwortete 400 in 5 Läufen", BrokerFailurePolicy.OnStatus(400, false, 4, null).Outcome.Error);
        Assert.Equal("Stellung abgewiesen: no kings", BrokerFailurePolicy.OnStatus(400, true, 0, "no kings").Outcome.Error);
    }

    [Fact]
    public void RunErrors_KeepTheTextsTheFrontendTranslates()
    {
        Assert.Equal("Engine lieferte Ausgabe einer anderen Stellung — verworfen, Provider wird neu synchronisiert",
            AnalysisJobRunEnd.ForeignOutputError);
        Assert.Equal("Engine-Ausgabe passte in 6 Läufen auf 2 Engines nicht zur Stellung — Stellung oder Prüfung fehlerhaft",
            AnalysisJobRunEnd.ClassifyRunEnd(Facts(10, foreign: true, runs: 6, engines: 2)).Error);
        Assert.Equal("Stream vor der Zieltiefe beendet", AnalysisJobRunEnd.ClassifyRunEnd(Facts(12)).Error);
        Assert.Equal("Stream vorzeitig beendet — wird fortgesetzt", AnalysisJobRunEnd.ClassifyRunEnd(Facts(10, seconds: 90)).Error);
        Assert.Equal("Engine lieferte in 5 Läufen sofort keine Bewertung", AnalysisJobRunEnd.ClassifyRunEnd(Facts(10, fruitless: 4)).Error);
        Assert.Equal("Engine lieferte keine Daten", AnalysisJobRunEnd.ClassifyStall(false, 0, 0).Error);
        Assert.Equal("Engine rechnete lange an Tiefe 27 — wird fortgesetzt", AnalysisJobRunEnd.ClassifyStall(true, 0, 27, 26, 20, null).Error);
        Assert.Equal("Engine blieb in 5 Läufen stehen", AnalysisJobRunEnd.ClassifyStall(true, 4, 0).Error);
        Assert.Equal("Engine blieb bei Tiefe 0 stehen", AnalysisJobRunEnd.ClassifyStall(true, 0, 0).Error);
    }

    [Fact]
    public void FixedReasons_KeepTheTextsTheFrontendTranslates()
    {
        Assert.Equal("Haus-Engine nicht mehr freigegeben", EngineOwnerResolver.HouseEngineWithdrawnError);
        Assert.Equal("Durch Zugkorrektur der Partie ersetzt", SavedGameCorrection.SupersededByCorrectionError);
        Assert.Equal("Kein Lichess-Token hinterlegt", AnalysisJobEngineResolver.NoTokenError);
        Assert.Equal("Engine nicht (mehr) registriert", AnalysisJobEngineResolver.EngineGoneError);
        Assert.Equal("Keine Hintergrund-Engine konfiguriert", GameAnalysisPump.NoEngineError);
        Assert.Equal("Unerwarteter Fehler im Lauf", AnalysisJobWorker.UnexpectedError);
    }
}
