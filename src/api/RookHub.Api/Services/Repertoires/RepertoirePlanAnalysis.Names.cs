namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Ein Name je Zug. Die Schreibweise hängt vom Rest des Bretts ab: Der Turm von a1 zieht mal „Tc1“, mal „Tac1“ (der andere könnte
/// auch hin). Gezählt und verglichen wird deshalb nach Figur und Zielfeld, nicht nach dem Text.
/// </summary>
public sealed partial class RepertoirePlanAnalysis
{
    private sealed class MoveName
    {
        public required string Origin;
        public string Name = "";
        public readonly Dictionary<string, int> Written = new(StringComparer.Ordinal);
        public int Count => Written.Values.Sum();
    }

    /// <summary>(eigene Seite?, kürzeste Schreibweise) → je Figur, die den Zug im Kapitel macht, ihr Name dafür.</summary>
    private readonly Dictionary<(bool Mine, string Bare), List<MoveName>> _names = new();

    /// <summary>Ohne die Angabe, WELCHE der gleichen Figuren zieht (<c>Rac1</c> → <c>Rc1</c>). Bauern und Rochade bleiben. Schachzeichen
    /// hat <see cref="PgnMoveTree"/> schon entfernt.</summary>
    private static string BareSan(string san)
    {
        if (san.Length < 4 || !"NBRQK".Contains(san[0])) return san;
        return san[0] + (san.Contains('x') ? "x" : "") + san[^2..];
    }

    /// <summary>Gibt jedem Zug seinen Namen: die kürzeste Schreibweise. Gehen im Kapitel mehrere gleiche Figuren auf das Feld, behält
    /// jede ihre häufigste genaue Schreibweise (<c>Rac1</c>, <c>Rfc1</c>).</summary>
    private void NameMoves()
    {
        foreach (var line in _lines)
            for (int k = 0; k < line.Moves.Count; k++)
            {
                var m = line.Moves[k];
                var key = (IsMine(k), BareSan(m.San));
                if (!_names.TryGetValue(key, out var list)) _names[key] = list = [];
                var entry = list.Find(e => e.Origin == m.Origin);
                if (entry is null) list.Add(entry = new MoveName { Origin = m.Origin });
                entry.Written[m.San] = entry.Written.GetValueOrDefault(m.San) + 1;
            }

        foreach (var ((_, bare), list) in _names)
            foreach (var entry in list)
                entry.Name = list.Count == 1 ? bare : entry.Written.Where(w => w.Key != bare)
                    .OrderByDescending(w => w.Value).ThenBy(w => w.Key, StringComparer.Ordinal).Select(w => w.Key).FirstOrDefault() ?? bare;

        foreach (var line in _lines)
            for (int k = 0; k < line.Moves.Count; k++)
            {
                var m = line.Moves[k];
                line.Moves[k] = m with { Name = _names[(IsMine(k), BareSan(m.San))].Find(e => e.Origin == m.Origin)!.Name };
            }
    }

    /// <summary>Der heutige Name zu einer beliebigen Schreibweise; unbekannte Züge bleiben, wie sie sind.</summary>
    private string NameOf(bool mine, string san, string? origin = null)
    {
        if (!_names.TryGetValue((mine, BareSan(san)), out var list)) return san;
        if (origin is not null) return list.Find(e => e.Origin == origin)?.Name ?? san;
        if (list.Count == 1) return list[0].Name;
        if (list.Exists(e => e.Name == san)) return san;
        return list.Where(e => e.Written.ContainsKey(san)).OrderByDescending(e => e.Count).FirstOrDefault()?.Name ?? san;
    }

    /// <summary>
    /// Die heutige Fassung einer Regel-Kennung. Kommt im Kapitel eine zweite Figur für dasselbe Feld dazu, wird aus <c>Rc1</c>
    /// <c>Rac1</c>; eine früher festgehaltene Regel gehört trotzdem weiter zu ihrem Vorschlag.
    /// </summary>
    public string CurrentKey(string key)
    {
        var p = key.Split('|');
        switch (p[0])
        {
            case "w" when p.Length >= 5:
                p[2] = NameOf(true, p[2], p[1]);
                for (int i = 3; i < p.Length; i += 2)
                    if (p[i].StartsWith("z:", StringComparison.Ordinal)) p[i] = "z:" + NameOf(false, p[i][2..]);
                break;
            case "o" when p.Length == 3:
                p[1] = NameOf(true, p[1]);
                p[2] = NameOf(true, p[2]);
                break;
            case "r" or "p" when p.Length == 3:
                p[1] = NameOf(false, p[1]);
                p[2] = NameOf(true, p[2]);
                break;
        }
        return string.Join('|', p);
    }
}
