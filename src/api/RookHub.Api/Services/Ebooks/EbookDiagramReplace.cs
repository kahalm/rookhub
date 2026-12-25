using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Eine neue Erkennung über die vorhandenen Diagramme eines Buchs legen (Gegenstück zu <see cref="EbookDiagramMerge"/>, das nur
/// ergänzt). An der Id eines Diagramms hängen die Kalkulationen der Leser (die Datenbank löscht sie mit dem Diagramm), Partie,
/// Kurs-Verweise, Meldungen und Korrekturen — deshalb wird abgeglichen statt gelöscht und neu angelegt:
/// <list type="bullet">
/// <item><b>Gleiche Stelle, gleiche Aufstellung:</b> dieselbe Zeile, mit den neuen Angaben (Lage, Schrift, Buchlösung). Ein bekanntes
/// Zugrecht, eine Lösung und eine Bildzuordnung gehen nicht verloren, wenn die neue Erkennung keine hat.</item>
/// <item><b>Gleiche Stelle, andere Lesung:</b> die neue Lesung ersetzt das Diagramm — außer es ist <i>festgehalten</i> (von Hand
/// oder per Auftrag berichtigt, Partie von außen, feste Lösung), trägt Kalkulationen oder ist lesbar und das neue nicht. Dann
/// bleibt das alte, und an dieser Stelle kommt nichts dazu: der Baum eines Lesers passt nur zu der Stellung, an der er entstand.</item>
/// <item><b>Nicht wiedergefunden:</b> das Diagramm entfällt — außer es ist festgehalten, trägt Kalkulationen oder seine Seite bzw.
/// sein Bild im EPUB ließ sich diesmal nicht lesen.</item>
/// </list>
/// </summary>
public static class EbookDiagramReplace
{
    /// <param name="Added">Neue Zeilen.</param>
    /// <param name="Removed">Zu löschende Zeilen.</param>
    /// <param name="Updated">Zeilen, die Id und Anhang behalten und neue Angaben bekamen.</param>
    /// <param name="Kept">Zeilen, die trotz anderer oder fehlender Lesung unverändert stehen bleiben.</param>
    public sealed record Outcome(List<EbookDiagram> Added, List<EbookDiagram> Removed, int Updated, int Kept);

    public static Outcome Apply(IReadOnlyList<EbookDiagram> existing, IReadOnlyList<EbookDiagram> found,
        IReadOnlySet<int> pinned, IReadOnlySet<int> withCalc, IReadOnlySet<int> unreadPages,
        IReadOnlySet<string>? unreadImages = null)
    {
        var match = Match(existing, found);
        var used = new HashSet<EbookDiagram>(ReferenceEqualityComparer.Instance);
        var removed = new List<EbookDiagram>();
        int updated = 0, kept = 0;
        foreach (var o in existing)
        {
            var held = pinned.Contains(o.Id) || withCalc.Contains(o.Id);
            if (!match.TryGetValue(o, out var n))
            {
                var unread = o.W > 0 ? unreadPages.Contains(o.Page) : o.ImageRef != null && unreadImages?.Contains(o.ImageRef) == true;
                if (held || unread) kept++; else removed.Add(o);
                continue;
            }
            var calc = withCalc.Contains(o.Id);
            if (!pinned.Contains(o.Id) && Placement(o) == Placement(n) && (!calc || SideAfter(o, n) == Side(o)))
            {
                Update(o, n, calc);
                updated++;
            }
            else if (held || (EbookDiagramVisibility.IsReadable(o) && !EbookDiagramVisibility.IsReadable(n))) kept++;
            else { removed.Add(o); continue; }
            used.Add(n);
        }
        return new Outcome(found.Where(n => !used.Contains(n)).ToList(), removed, updated, kept);
    }

    private static string Placement(EbookDiagram d) => d.Fen.Split(' ')[0];
    private static string Side(EbookDiagram d) => d.Fen.Split(' ') is { Length: > 1 } p ? p[1] : "w";

    /// <summary>Zugrecht nach dem Abgleich: ein bekanntes weicht nicht der bloßen Vorgabe „Weiß“.</summary>
    private static string SideAfter(EbookDiagram o, EbookDiagram n) => o.SideKnown && !n.SideKnown ? Side(o) : Side(n);

    private static void Update(EbookDiagram o, EbookDiagram n, bool calc)
    {
        var sameSide = SideAfter(o, n) == Side(o);
        // Mit Kalkulation bleibt die FEN wörtlich: der Baum nennt sie als seine Ausgangsstellung. Sonst gilt die neue, außer die alte
        // trägt mehr (Zugrecht; Zugnummer aus der Buchlösung).
        var keepFen = sameSide && (calc || (o.SideKnown && !n.SideKnown) || (n.SolutionUci == null && o.SolutionUci != null));
        if (n.SolutionUci != null)
        {
            if (!sameSide || n.SolutionUci != o.SolutionUci || o.SolutionSource != n.SolutionSource)
            {
                o.SolutionCheck = EbookSolutionCheck.Unchecked;
                o.EngineEval = null;
            }
            (o.SolutionUci, o.SolutionSan, o.SolutionText, o.SolutionPage, o.SolutionSource) = (n.SolutionUci, n.SolutionSan, n.SolutionText, n.SolutionPage, n.SolutionSource);
        }
        else if (!sameSide)
        {
            (o.SolutionUci, o.SolutionSan, o.SolutionText, o.SolutionPage, o.SolutionSource) = (null, null, null, null, null);
            o.SolutionCheck = EbookSolutionCheck.Unchecked;
            o.EngineEval = null;
        }
        if (!keepFen) o.Fen = n.Fen;
        o.SideKnown |= n.SideKnown;
        // Bildzuordnung: eine vorhandene bleibt (sie kann von Hand berichtigt sein); wechselt die Quelle zwischen PDF und EPUB,
        // gilt die Angabe der neuen, und das alte Kapitel wandert mit.
        if (o.W > 0 != n.W > 0)
        {
            if (n.ImageRef != null || n.W <= 0) (o.ImageRef, o.EpubChapter) = (n.ImageRef, n.EpubChapter);
            else if (o.ImageRef != null) o.EpubChapter = o.Page;
        }
        else if (o.ImageRef == null) (o.ImageRef, o.EpubChapter) = (n.ImageRef, n.EpubChapter);
        (o.Page, o.X, o.Y, o.W, o.H) = (n.Page, n.X, n.Y, n.W, n.H);
        o.Label = n.Label ?? o.Label;
        o.Caption = n.Caption ?? o.Caption;
        o.FontFamily = n.FontFamily;
        o.Confidence = n.Confidence;
    }

    /// <summary>Welches neue Diagramm ist welches alte? Erst die Lage auf der Seite, dann das EPUB-Bild, dann dieselbe Aufstellung auf
    /// derselben Seite; wechselt die Quelle zwischen PDF und EPUB (Seiten gegen Kapitel), eine Aufstellung, die auf beiden Seiten
    /// genau einmal übrig ist.</summary>
    internal static Dictionary<EbookDiagram, EbookDiagram> Match(IReadOnlyList<EbookDiagram> existing, IReadOnlyList<EbookDiagram> found)
    {
        var match = new Dictionary<EbookDiagram, EbookDiagram>(ReferenceEqualityComparer.Instance);
        var taken = new HashSet<EbookDiagram>(ReferenceEqualityComparer.Instance);
        void Pair(EbookDiagram o, EbookDiagram n) { if (!match.ContainsKey(o) && !taken.Contains(n)) { match[o] = n; taken.Add(n); } }
        List<EbookDiagram> OpenOld() => existing.Where(o => !match.ContainsKey(o)).ToList();
        List<EbookDiagram> OpenNew() => found.Where(n => !taken.Contains(n)).ToList();

        var byPage = found.Where(Boxed).ToLookup(n => n.Page);
        foreach (var (o, n, _, _) in existing.Where(Boxed)
                     .SelectMany(o => byPage[o.Page].Where(n => EbookDiagramMerge.SamePlace(o, n))
                         .Select(n => (Old: o, New: n, Same: Placement(o) == Placement(n), Distance: Distance(o, n))))
                     .OrderByDescending(x => x.Same).ThenBy(x => x.Distance).ToList())
            Pair(o, n);

        var byImage = OpenNew().Where(n => n.ImageRef != null).ToLookup(n => n.ImageRef!, StringComparer.Ordinal);
        foreach (var o in OpenOld().Where(o => o.ImageRef != null))
            if (byImage[o.ImageRef!].FirstOrDefault(n => !taken.Contains(n)) is { } n) Pair(o, n);

        var byPosition = OpenNew().ToLookup(n => (n.Page, Boxed(n), Placement(n)));
        foreach (var o in OpenOld().OrderBy(o => o.Page).ThenBy(o => o.Y))
            if (byPosition[(o.Page, Boxed(o), Placement(o))].FirstOrDefault(n => !taken.Contains(n)) is { } n) Pair(o, n);

        var oldOnce = OpenOld().GroupBy(Placement).Where(g => g.Count() == 1).Select(g => g.Single());
        var newOnce = OpenNew().GroupBy(Placement).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.Single());
        foreach (var o in oldOnce.ToList())
            if (newOnce.TryGetValue(Placement(o), out var n) && Boxed(o) != Boxed(n)) Pair(o, n);
        return match;
    }

    private static bool Boxed(EbookDiagram d) => d.W > 0 && d.H > 0;

    private static double Distance(EbookDiagram a, EbookDiagram b) =>
        Math.Abs(a.X + a.W / 2 - b.X - b.W / 2) + Math.Abs(a.Y + a.H / 2 - b.Y - b.H / 2);
}
