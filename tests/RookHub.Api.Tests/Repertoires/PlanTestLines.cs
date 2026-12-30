using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Erfundene Linien für die Tests der Seite „Pläne“. Aus Sicht von Schwarz, alle nach 1.d4 Sf6 2.c4 e6 3.Sf3 d5 4.Sc3 Le7.</summary>
internal static class PlanTestLines
{
    public const string Chapter = "Testkapitel";
    private const string Start = "1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 Be7 ";

    /// <summary>Drei Linien mit Lf4 (…c5, dann …a6 und …b5), drei mit Lg5 (…c6, auf h3 folgt …h6).</summary>
    public static readonly (string Name, string Moves)[] Bishop =
    [
        ("Lf4 mit e3", Start + "5. Bf4 O-O 6. e3 c5 7. Be2 a6 8. O-O b5"),
        ("Lf4 mit Tc1", Start + "5. Bf4 O-O 6. Rc1 c5 7. e3 a6 8. Be2 b5"),
        ("Lf4 mit a3", Start + "5. Bf4 O-O 6. a3 c5 7. e3 a6 8. Bd3 b5"),
        ("Lg5 mit e3", Start + "5. Bg5 O-O 6. e3 c6 7. h3 h6"),
        ("Lg5 mit Tc1", Start + "5. Bg5 O-O 6. Rc1 c6 7. h3 h6"),
        ("Lg5 mit Dc2", Start + "5. Bg5 O-O 6. Qc2 c6 7. h3 h6"),
    ];

    /// <summary>Auf a4 kommt …a5: dreimal sofort, zweimal einen Zug später, einmal gar nicht.</summary>
    public static readonly (string Name, string Moves)[] Pair =
    [
        ("Lc4", "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. a4 a5"),
        ("Sc3", "1. e4 e5 2. Nf3 Nc6 3. Nc3 Nf6 4. a4 a5"),
        ("d3", "1. e4 e5 2. Nf3 Nc6 3. d3 Nf6 4. a4 a5"),
        ("Le2", "1. e4 e5 2. Nf3 Nc6 3. Be2 Nf6 4. a4 d6 5. O-O a5"),
        ("g3", "1. e4 e5 2. Nf3 Nc6 3. g3 Nf6 4. a4 d6 5. Bg2 a5"),
        ("Lb5", "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. a4 d6 5. O-O Be7"),
    ];

    public static string Pgn(string chapter, params (string Name, string Moves)[] lines) =>
        string.Concat(lines.Select(l => $"[Event \"?\"]\n[White \"{l.Name}\"]\n[Black \"{chapter}\"]\n\n{l.Moves} *\n\n"));

    public static List<RepertoirePlanAnalysis.SourceLine> Source(params (string Name, string Moves)[] lines) =>
        PgnMoveTree.ParseSections(Pgn(Chapter, lines))
            .Select((s, i) => new RepertoirePlanAnalysis.SourceLine(i, s.White ?? "", s.Moves)).ToList();
}
