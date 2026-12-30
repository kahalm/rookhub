using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Eigene Merkregeln ohne Vorschlag: der Nutzer schreibt den Satz, Belege sind Stellungen, die er selbst angehängt hat.</summary>
public sealed partial class RepertoirePlanAnalysis
{
    /// <summary>Steht die Stellung (erstes FEN-Feld) nach irgendeinem Zug einer Linie dieses Kapitels?</summary>
    public bool Occurs(string placement) => _lines.Any(l => l.Moves.Any(m => m.Fen == placement));

    /// <summary>Die Regel mit den Belegen, die HEUTE noch in den Linien stehen: <c>Hits</c> von <c>Total</c> angehängten.</summary>
    public PlanRuleDto Own(string key, IReadOnlyCollection<string> positions)
    {
        var spots = new List<PlanSpotDto>();
        foreach (var placement in positions)
        {
            (int Line, int Ply)? first = null;
            int lines = 0;
            for (int li = 0; li < _lines.Count; li++)
            {
                var ply = _lines[li].Moves.FindIndex(m => m.Fen == placement);
                if (ply < 0) continue;
                first ??= (li, ply);
                lines++;
            }
            if (first is { } f) spots.Add(new PlanSpotDto(f.Line, f.Ply, lines));
        }
        return new PlanRuleDto { Key = key, Group = key, Kind = "own", Level = NoLevel, Hits = spots.Count, Total = positions.Count,
            Evidence = spots, EvidenceCount = spots.Count };
    }
}
