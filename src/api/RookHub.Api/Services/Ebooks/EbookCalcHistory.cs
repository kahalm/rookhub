using System.Text.Json;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Kalkulationen zu FRÜHEREN Stellungen eines Diagramms. Wird die Stellung berichtigt, passt der vorhandene Baum nicht mehr aufs Brett;
/// er bleibt dann im selben Datensatz neben dem aktuellen stehen: als Feld <c>previous</c> (Liste von Bäumen) am Ende des
/// gespeicherten JSON. Nach außen geht es getrennt (<see cref="DTOs.Ebooks.EbookCalcDto.Previous"/>), der Baum selbst bleibt Zeichen für
/// Zeichen der des Geräts. Je Stellung höchstens ein früherer Baum.
/// </summary>
public static class EbookCalcHistory
{
    /// <summary>So steht es nur im Umschlag: in einem JSON-Text wären die Anführungszeichen maskiert.</summary>
    private const string Marker = ",\"previous\":[";

    /// <summary>Gespeicherter Text → aktueller Baum und frühere.</summary>
    public static (string Tree, List<string> Previous) Split(string stored)
    {
        var at = stored.IndexOf(Marker, StringComparison.Ordinal);
        if (at < 0) return (stored, []);
        try
        {
            using var list = JsonDocument.Parse(stored.AsMemory(at + Marker.Length - 1, stored.Length - at - Marker.Length));
            return (stored[..at] + "}", list.RootElement.EnumerateArray().Select(e => e.GetRawText()).ToList());
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return (stored, []); }
    }

    /// <summary>Gegenstück zu <see cref="Split"/>; ohne frühere Bäume bleibt der Text, wie er ist.</summary>
    public static string Join(string tree, IReadOnlyList<string> previous) =>
        previous.Count == 0 ? tree : tree.TrimEnd()[..^1] + Marker + string.Join(',', previous) + "]}";

    /// <summary>Einen Baum zu den früheren nehmen: gibt es zu seiner Stellung schon einen, werden beide zusammengeführt. Bäume ohne Zug
    /// und unlesbare entfallen.</summary>
    public static void Add(List<string> previous, string tree)
    {
        if (previous.Contains(tree) || EbookCalcTreeMerge.Position(tree) is not { } position || !EbookCalcTreeMerge.HasMoves(tree)) return;
        var at = previous.FindIndex(p => EbookCalcTreeMerge.Position(p) == position);
        if (at < 0) previous.Add(tree);
        else previous[at] = EbookCalcTreeMerge.Merge(previous[at], tree)!;
    }
}
