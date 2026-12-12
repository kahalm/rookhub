using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>
/// Golden-Tabelle der Statusentscheidung des Auftrags-Workers (Zerlegung Z11): jeder Zweig von
/// <see cref="AnalysisJobRunEnd.ClassifyRunEnd"/>, <see cref="AnalysisJobRunEnd.ClassifyStall"/> und
/// <see cref="BrokerFailurePolicy.OnStatus"/> mit Zielstatus, Meldung, Wartezeit und Fehlversuchs-Zähler. Die
/// Verdrahtung im Worker halten <see cref="AnalysisJobWorkerTransitionTests"/> und <see cref="AnalysisJobWorkerBrokerTests"/> fest.
/// </summary>
public class AnalysisJobRunEndTests
{
    private const int Max = AnalysisJob.MaxFruitlessAttempts;
    private static readonly TimeSpan MinRuntime = TimeSpan.FromSeconds(60);

    private static RunFacts Depth(int reached, int target = 20, int atStart = 10, bool cancelled = false, bool live = false,
        double runtimeSec = 1, int fruitless = 0, bool gotData = true)
        => new(TargetNodes: null, TargetDepth: target, ReachedDepth: reached, DepthAtStart: atStart,
            NodeGoalReached: false, CurrentNodes: 0, EngineFinished: false, PreviousNodes: null,
            DirectEngine: true, CancelledByUs: cancelled, LiveOnEngine: live, GotData: gotData,
            RunTime: TimeSpan.FromSeconds(runtimeSec), FruitlessMinRuntime: MinRuntime, FruitlessAttempts: fruitless);

    private static RunFacts Nodes(long target, long current, bool goalReached = false, bool bestMove = false, bool direct = true,
        bool cancelled = false, bool live = false, long? previous = null, bool gotData = true, double runtimeSec = 1)
        => new(TargetNodes: target, TargetDepth: 30, ReachedDepth: 5, DepthAtStart: 0,
            NodeGoalReached: goalReached, CurrentNodes: current, EngineFinished: bestMove, PreviousNodes: previous,
            DirectEngine: direct, CancelledByUs: cancelled, LiveOnEngine: live, GotData: gotData,
            RunTime: TimeSpan.FromSeconds(runtimeSec), FruitlessMinRuntime: MinRuntime, FruitlessAttempts: 0);

    private static string Show(RunOutcome o)
        => $"{o.Kind}|{o.Error ?? "-"}|{(o.Backoff is { } b ? ((int)b.TotalSeconds).ToString() : "-")}|{o.Fruitless}";

    /// <summary>Fall → (Tatsachen, erwarteter Übergang). <see cref="RunFacts"/> ist intern, deshalb geht nur der Name
    /// durch die Theorie.</summary>
    private static readonly Dictionary<string, (RunFacts Facts, string Expected)> RunEndCases = new()
    {
        // Tiefenauftrag
        ["Tiefe erreicht"] = (Depth(reached: 20), "Done|-|-|Reset"),
        ["Tiefe erreicht trotz eigenem Abbruch"] = (Depth(reached: 22, cancelled: true), "Done|-|-|Reset"),
        ["eigener Abbruch"] = (Depth(reached: 15, cancelled: true, live: true), "Paused|-|-|Keep"),
        ["Fortschritt"] = (Depth(reached: 15, atStart: 10, live: true), "Paused|Stream vor der Zieltiefe beendet|30|Reset"),
        ["Live verdrängt"] = (Depth(reached: 10, live: true, runtimeSec: 600), "Paused|-|30|Keep"),
        ["lange ohne Fortschritt"] = (Depth(reached: 10, runtimeSec: 60), "Paused|Stream vorzeitig beendet — wird fortgesetzt|30|Keep"),
        ["Sackgasse, erster Versuch"] = (Depth(reached: 10, fruitless: 0), "Paused|Stream vor der Zieltiefe beendet|30|Increment"),
        ["Sackgasse, letzter Versuch"] = (Depth(reached: 10, fruitless: Max - 1),
            $"Failed|Engine lieferte in {Max} Läufen sofort keine Bewertung|-|Increment"),
        // Knotenauftrag
        ["Knotenziel im Stream gesehen"] = (Nodes(50_000, 50_000, goalReached: true), "Done|-|-|Reset"),
        ["Stream endet knapp unter dem Ziel"] = (Nodes(100_000, 98_000), "Done|-|-|Reset"),
        ["knapp unter dem Ziel, aber eigener Abbruch"] = (Nodes(100_000, 98_000, cancelled: true), "Paused|-|-|Keep"),
        ["knapp unter dem Ziel ohne Daten"] = (Nodes(100_000, 98_000, gotData: false), "Paused|Stream vor der Zieltiefe beendet|30|Reset"),
        ["direkte Engine beendet selbst (Smart Pruning)"] = (Nodes(50_000, 39_000, bestMove: true), "Done|-|-|Reset"),
        ["Lichess-Engine beendet selbst, erster Lauf"] = (Nodes(50_000, 39_000, bestMove: true, direct: false),
            "Paused|Stream vor der Zieltiefe beendet|30|Reset"),
        ["Lichess-Engine beendet selbst, zweiter Lauf an derselben Stelle"] =
            (Nodes(50_000, 39_000, bestMove: true, direct: false, previous: 39_367), "Done|-|-|Reset"),
        ["weit unter dem Ziel ohne bestmove"] = (Nodes(100_000, 40_000), "Paused|Stream vor der Zieltiefe beendet|30|Reset"),
        ["bestmove, aber Live auf der Engine"] = (Nodes(50_000, 39_000, bestMove: true, live: true),
            "Paused|Stream vor der Zieltiefe beendet|30|Reset"),
        // Fremde Ausgabe (Provider-Versatz 16./17.11.2026): nie fertig, kein Fehlversuch — auch am Ziel und beim letzten Versuch
        ["fremde Ausgabe, Zieltiefe erreicht"] = (Depth(reached: 20) with { ForeignOutput = true },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
        ["fremde Ausgabe, letzter Versuch"] = (Depth(reached: 10, fruitless: Max - 1) with { ForeignOutput = true },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
        ["fremde Ausgabe, 4 Läufe auf 2 Engines"] = (Depth(reached: 20) with { ForeignOutput = true, ForeignRunsOfJob = 4, ForeignEnginesOfJob = 2 },
            "Failed|Engine-Ausgabe passte in 4 Läufen auf 2 Engines nicht zur Stellung — Stellung oder Prüfung fehlerhaft|-|Keep"),
        ["fremde Ausgabe, 9 Läufe auf 1 Engine"] = (Depth(reached: 20) with { ForeignOutput = true, ForeignRunsOfJob = 9, ForeignEnginesOfJob = 1 },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
        ["fremde Ausgabe, 3 Läufe auf 3 Engines"] = (Depth(reached: 20) with { ForeignOutput = true, ForeignRunsOfJob = 3, ForeignEnginesOfJob = 3 },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
        // Zeitdeckel (1.147.0, Prod-Auftrag 3823998): der Worker hat selbst beendet — fertig ab der Mindesttiefe
        ["Zeitdeckel mit Mindesttiefe"] = (Depth(reached: 14, cancelled: false, runtimeSec: 300) with { SoftCapped = true, SoftCapMinDepth = 14 },
            "Done|-|-|Reset"),
        ["Zeitdeckel über der Mindesttiefe"] = (Depth(reached: 17, runtimeSec: 400) with { SoftCapped = true, SoftCapMinDepth = 14 },
            "Done|-|-|Reset"),
        ["Zeitdeckel, Tiefe reicht nicht (Rückfall)"] = (Depth(reached: 13, atStart: 13, runtimeSec: 300) with { SoftCapped = true, SoftCapMinDepth = 14 },
            "Paused|Stream vorzeitig beendet — wird fortgesetzt|30|Keep"),
        ["Zeitdeckel, aber fremde Ausgabe"] = (Depth(reached: 15) with { SoftCapped = true, SoftCapMinDepth = 14, ForeignOutput = true },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
        ["ohne Zeitdeckel bleibt Tiefe 14 offen"] = (Depth(reached: 14, atStart: 14, runtimeSec: 300) with { SoftCapMinDepth = 14 },
            "Paused|Stream vorzeitig beendet — wird fortgesetzt|30|Keep"),
        ["fremde Ausgabe, Knotenziel gesehen"] = (Nodes(50_000, 50_000, goalReached: true, bestMove: true) with { ForeignOutput = true },
            $"Paused|{AnalysisJobRunEnd.ForeignOutputError}|10|Keep"),
    };

    public static TheoryData<string> RunEndCaseNames() => new(RunEndCases.Keys);

    [Theory]
    [MemberData(nameof(RunEndCaseNames))]
    public void ClassifyRunEnd_golden(string fall)
    {
        var (facts, expected) = RunEndCases[fall];
        Assert.Equal(expected, Show(AnalysisJobRunEnd.ClassifyRunEnd(facts)));
    }

    [Fact]
    public void GoalMet_nieBeiFremderAusgabe()
    {
        Assert.True(AnalysisJobRunEnd.GoalMet(Depth(reached: 20)));
        Assert.False(AnalysisJobRunEnd.GoalMet(Depth(reached: 20) with { ForeignOutput = true }));
        Assert.False(AnalysisJobRunEnd.GoalMet(Nodes(50_000, 50_000, goalReached: true) with { ForeignOutput = true }));
    }

    [Fact]
    public void EndedOwnSearch_nurBeiKnotenauftragUnterDemZiel()
    {
        Assert.True(AnalysisJobRunEnd.EndedOwnSearch(Nodes(50_000, 39_000, bestMove: true)));
        Assert.False(AnalysisJobRunEnd.EndedOwnSearch(Nodes(50_000, 49_000, bestMove: true)));   // knapp darunter = Ziel
        Assert.False(AnalysisJobRunEnd.EndedOwnSearch(Nodes(50_000, 50_000, goalReached: true, bestMove: true)));
        Assert.False(AnalysisJobRunEnd.EndedOwnSearch(Depth(reached: 10)));
    }

    [Theory]
    [InlineData(false, 0, 0, "Paused|Engine lieferte keine Daten|300|Keep")]
    [InlineData(false, Max - 1, 0, "Paused|Engine lieferte keine Daten|300|Keep")]   // ohne Daten zählt nichts
    [InlineData(true, 0, 17, "Paused|Engine blieb bei Tiefe 17 stehen|60|Increment")]
    [InlineData(true, Max - 1, 17, "Failed|Engine blieb in 3 Läufen stehen|-|Increment")]
    public void ClassifyStall_golden(bool gotData, int fruitless, int depth, string expected)
        => Assert.Equal(expected, Show(AnalysisJobRunEnd.ClassifyStall(gotData, fruitless, depth)));

    [Theory]
    [InlineData(400, true, 0, "Failed|Stellung abgewiesen: kaputt|-|Keep", false)]
    [InlineData(400, true, Max - 1, "Failed|Stellung abgewiesen: kaputt|-|Keep", false)]
    [InlineData(400, false, 0, "Paused|Broker antwortete 400|120|Increment", false)]
    [InlineData(400, false, Max - 1, "Failed|Broker antwortete 400 in 3 Läufen|-|Increment", false)]
    [InlineData(503, false, 0, "Paused|Broker antwortete 503|120|Keep", true)]
    [InlineData(503, true, Max - 1, "Paused|Broker antwortete 503|120|Keep", true)]
    [InlineData(504, true, 0, "Paused|Broker antwortete 504|120|Keep", true)]
    [InlineData(500, true, 0, "Paused|Broker antwortete 500|120|Keep", false)]
    [InlineData(401, false, 0, "Paused|Broker antwortete 401|120|Keep", false)]
    public void BrokerFailurePolicy_OnStatus_golden(int code, bool local, int fruitless, string expected, bool tryOther)
    {
        var d = BrokerFailurePolicy.OnStatus(code, local, fruitless, "kaputt");
        Assert.Equal(expected, Show(d.Outcome));
        Assert.Equal(tryOther, d.TryOtherEngine);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(Max - 1)]
    public void BrokerFailurePolicy_UngueltigeStellungVomLichessWeg_ScheitertSofort(int fruitless)
    {
        // RookHub hat die Stellung selbst abgewiesen (WorkSanitizer.PositionError) — kein Fehlversuch-Zähler,
        // kein Zwei-Minuten-Takt gegen Lichess.
        var d = BrokerFailurePolicy.OnStatus(400, localEngine: false, fruitless, "invalid work: x", invalidWork: true);
        Assert.Equal("Failed|Stellung abgewiesen: invalid work: x|-|Keep", Show(d.Outcome));
        Assert.False(d.TryOtherEngine);
    }

    [Fact]
    public void BrokerFailurePolicy_festeUebergaenge()
    {
        Assert.Equal("Paused|Lichess nicht erreichbar|60|Keep", Show(BrokerFailurePolicy.LichessUnreachable));
        Assert.Equal("Paused|Broker nicht erreichbar|60|Keep", Show(BrokerFailurePolicy.Unreachable));
        Assert.Equal("Paused|Broker antwortete nicht|300|Keep", Show(BrokerFailurePolicy.NoHeaders));
        Assert.Equal("Paused|Broker antwortete 503 — andere Engine|15|Keep",
            Show(BrokerFailurePolicy.SwitchedEngine(503, TimeSpan.FromSeconds(15))));
    }

    [Fact]
    public void MaxFruitlessAttempts_istDreiWieInDerTabelle() => Assert.Equal(3, Max);

    [Fact]
    public void SoftCapMet_nurTiefenauftraegeMitMindesttiefe()
    {
        Assert.True(AnalysisJobRunEnd.SoftCapMet(Depth(reached: 15) with { SoftCapped = true, SoftCapMinDepth = 14 }));
        Assert.False(AnalysisJobRunEnd.SoftCapMet(Depth(reached: 15) with { SoftCapMinDepth = 14 }));
        Assert.False(AnalysisJobRunEnd.SoftCapMet(Depth(reached: 13) with { SoftCapped = true, SoftCapMinDepth = 14 }));
        Assert.False(AnalysisJobRunEnd.SoftCapMet(Nodes(100_000, 40_000) with { SoftCapped = true, SoftCapMinDepth = 1 }));
    }

    [Theory]
    [InlineData(20, 14)]   // max(14, 20 − 6)
    [InlineData(30, 24)]   // Vertiefung: max(14, 30 − 6)
    [InlineData(16, 14)]
    [InlineData(12, 12)]   // nie über dem Ziel
    public void SoftTimeCap_MinDepthFor_vorgaben(int target, int expected)
        => Assert.Equal(expected, SoftTimeCap.MinDepthFor(target, floor: 14, gap: 6));

    [Theory]
    [InlineData(true, null, true, 300, true)]      // Partie-Analyse im Hintergrund (Stapel/Vertiefung)
    [InlineData(false, null, true, 300, false)]    // interaktiv (erster Durchgang eigener Partie, „Analysieren")
    [InlineData(true, 50_000L, true, 300, false)]  // Knotenauftrag (Lc0)
    [InlineData(true, null, false, 300, false)]    // Zugvergleich, Taktik-Ernte, Linien — keine Partie-Analyse
    [InlineData(true, null, true, 0, false)]       // abgeschaltet
    public void SoftTimeCap_AppliesTo(bool background, long? targetNodes, bool byGameAnalysis, int capSeconds, bool expected)
        => Assert.Equal(expected, SoftTimeCap.AppliesTo(background, targetNodes, byGameAnalysis, TimeSpan.FromSeconds(capSeconds)));

    [Fact]
    public void SoftTimeCap_Due_brauchtZeitUndTiefe()
    {
        var cap = new SoftTimeCap(TimeSpan.FromMinutes(5), MinDepth: 14);
        Assert.False(cap.Due(TimeSpan.FromMinutes(4), reachedDepth: 18));   // zu früh
        Assert.False(cap.Due(TimeSpan.FromMinutes(20), reachedDepth: 13));  // Tiefe reicht nicht — weiterrechnen
        Assert.True(cap.Due(TimeSpan.FromMinutes(5), reachedDepth: 14));
    }

    // ── Zugvergleiche + Stillstand mit Fortschritt (1.148.0) ───────────────────────────────────────────────

    [Theory]
    [InlineData(null, true, 300, true)]
    [InlineData(50_000L, true, 300, false)]   // Knotenauftrag
    [InlineData(null, false, 300, false)]     // kein Vergleichsauftrag
    [InlineData(null, true, 0, false)]        // aus
    public void SoftTimeCap_AppliesToComparison(long? nodes, bool comparison, int capSeconds, bool expected)
        => Assert.Equal(expected, SoftTimeCap.AppliesToComparison(nodes, comparison, TimeSpan.FromSeconds(capSeconds)));

    [Theory]
    [InlineData(30, 24, 24)]
    [InlineData(22, 24, 22)]   // eigener Vergleich mit Tiefe 22: nie über dem Ziel
    public void SoftTimeCap_ComparisonMinDepthFor(int target, int min, int expected)
        => Assert.Equal(expected, SoftTimeCap.ComparisonMinDepthFor(target, min));

    [Fact]
    public void ClassifyStall_MinDepthReached_IsDone_NotRestartedFromZero()
        => Assert.Equal("Done|-|-|Reset",
            Show(AnalysisJobRunEnd.ClassifyStall(true, fruitlessAttempts: 2, currentDepth: 27, reachedDepth: 26, depthAtStart: 0, softCapMinDepth: 24)));

    [Fact]
    public void ClassifyStall_ProgressInRun_PausesWithoutFruitlessAttempt()
        => Assert.Equal("Paused|Engine rechnete lange an Tiefe 23 — wird fortgesetzt|60|Reset",
            Show(AnalysisJobRunEnd.ClassifyStall(true, fruitlessAttempts: 2, currentDepth: 23, reachedDepth: 22, depthAtStart: 0, softCapMinDepth: 24)));

    [Fact]
    public void ClassifyStall_NoProgress_CountsAsBefore()
        => Assert.Equal($"Failed|Engine blieb in {Max} Läufen stehen|-|Increment",
            Show(AnalysisJobRunEnd.ClassifyStall(true, fruitlessAttempts: Max - 1, currentDepth: 23, reachedDepth: 22, depthAtStart: 22, softCapMinDepth: 24)));
}
