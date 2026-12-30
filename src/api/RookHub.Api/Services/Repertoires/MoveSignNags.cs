namespace RookHub.Api.Services.Repertoires;

/// <summary>Die Zeichen, die an einem Zug stehen können, und ihre NAG-Nummern (Zugzeichen 1–6, Bewertung 10 und 13–19).</summary>
internal static class MoveSignNags
{
    public static readonly Dictionary<string, int> Signs = new()
        { ["!"] = 1, ["?"] = 2, ["!!"] = 3, ["??"] = 4, ["!?"] = 5, ["?!"] = 6 };

    public static readonly Dictionary<string, int> Evaluations = new()
        { ["="] = 10, ["∞"] = 13, ["⩲"] = 14, ["⩱"] = 15, ["±"] = 16, ["∓"] = 17, ["+−"] = 18, ["−+"] = 19 };

    /// <summary><c>null</c> für 0 und Unbekanntes.</summary>
    public static string? ValueOf(Dictionary<string, int> nags, int nag) => nags.FirstOrDefault(n => n.Value == nag).Key;
}
