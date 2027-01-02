using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Regeln eines Analyseraums (<c>docs/api/analyseraeume.md</c>, „Regeln“): wie die Leitung wechselt, ob die anderen folgen, wer
/// schreibt und zeichnet. Leitung und Schreiben setzt der Server durch, Folgen ist eine Anzeigeregel des Browsers. Dazu kommen
/// Modus und Engine-Stufe des Raums, die es schon vorher gab.
/// </summary>
public static class RoomRules
{
    /// <summary>Leitung: jeder mit Bearbeitungsrecht darf sie nehmen (Räume von vor den Regeln).</summary>
    public const string LeadTake = "take";
    /// <summary>Nur Leitung und Besitzer geben sie weiter.</summary>
    public const string LeadGive = "give";
    /// <summary>Nur der Besitzer gibt sie weiter.</summary>
    public const string LeadFixed = "fixed";

    /// <summary>Folgen: jeder wählt selbst (Vorgabe), alle folgen und dürfen sich lösen, alle folgen fest.</summary>
    public const string FollowFree = "free";
    public const string FollowLoose = "loose";
    public const string FollowFixed = "fixed";

    /// <summary>Schreiben und zeichnen: nur Leitung und Besitzer, wer den Mitmach-Link hat (Vorgabe), alle im Raum.</summary>
    public const string WriteLeader = "leader";
    public const string WriteLink = "link";
    public const string WriteAll = "all";

    /// <summary>Operationen, die den gemeinsamen Baum oder seine Anmerkungen ändern.</summary>
    private static readonly HashSet<string> Writing = new(StringComparer.Ordinal)
    {
        "addMove", "remove", "promote", "mainline", "glyph", "comment", "editComment", "deleteComment", "shapes", "clearShapes",
    };

    public static AnalysisRoomRulesDto Of(AnalysisRoom row) => new() { Lead = row.LeadRule, Follow = row.FollowRule, Write = row.WriteRule };

    /// <summary>Regeln übernehmen; was fehlt, bleibt. <c>false</c> = unbekannter Wert, nichts geändert.</summary>
    public static bool TryApply(AnalysisRoom row, AnalysisRoomRulesDto? rules, string? mode, string? engine)
    {
        if (rules?.Lead is not (null or LeadTake or LeadGive or LeadFixed)
            || rules?.Follow is not (null or FollowFree or FollowLoose or FollowFixed)
            || rules?.Write is not (null or WriteLeader or WriteLink or WriteAll)
            || mode is not (null or AnalysisRoomService.ModeFree or AnalysisRoomService.ModeShared)
            || engine is not (null or AnalysisRoomService.EngineFree or AnalysisRoomService.EngineEval or AnalysisRoomService.EngineOff))
            return false;
        row.LeadRule = rules?.Lead ?? row.LeadRule;
        row.FollowRule = rules?.Follow ?? row.FollowRule;
        row.WriteRule = rules?.Write ?? row.WriteRule;
        row.Mode = mode ?? row.Mode;
        row.EngineMode = engine ?? row.EngineMode;
        return true;
    }

    /// <summary>Darf jemand mit Bearbeitungsrecht diese Operation nach der Schreibregel?</summary>
    public static bool MayWrite(AnalysisRoom row, string op, bool leader, bool owner) =>
        row.WriteRule != WriteLeader || leader || owner || !Writing.Contains(op);

    /// <summary>Regeln ändern und die Leitung geben: der Besitzer, sonst die Leitung — außer sie ist ihr nur geliehen.</summary>
    public static bool MayManage(AnalysisRoom row, bool leader, bool owner) =>
        owner || (leader && (row.OwnerUserId is null || row.LeadRule != LeadFixed));

    /// <summary>
    /// „Brett übernehmen“: der Besitzer immer. Die anderen nur, wenn die Regel es zulässt und keine Engine-Sperre gilt (sonst holte
    /// sich jeder die Engine über die Leitung), oder wenn die Leitung weg ist und niemand sonst sie geben kann.
    /// </summary>
    public static bool MayTakeLead(AnalysisRoom row, bool owner, bool leaderPresent)
    {
        if (owner) return true;
        if (row.LeadRule != LeadTake) return row.OwnerUserId is null && !leaderPresent;
        return !leaderPresent || AnalysisRoomService.NormalizeEngine(row.EngineMode) == AnalysisRoomService.EngineFree;
    }
}
