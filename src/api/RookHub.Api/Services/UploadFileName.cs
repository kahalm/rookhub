using System.Text.RegularExpressions;

namespace RookHub.Api.Services;

/// <summary>
/// Dateiname eines Uploads, der gespeichert und angezeigt wird (S-14: kein Pfad). Vorher wurde jedes Zeichen außerhalb von
/// <c>[a-zA-Z0-9_.-]</c> zu „_“ — aus „Weiß – Königsindisch.pgn“ wurde „Wei____K_nigsindisch.pgn“ (d12-rk-pgn-filename-drops-umlaut).
/// Jetzt bleiben Buchstaben und Ziffern aller Schriften, Leerzeichen, Punkt, Klammern und Bindestriche; Pfadteile
/// (auch mit „\“), Steuer- und Sonderzeichen fallen weg, mehrere „_“ werden einer, „..“/leer → Ersatzname.
/// </summary>
public static partial class UploadFileName
{
    public const int MaxLength = 255;

    [GeneratedRegex(@"[^\p{L}\p{M}\p{N} _.()\-–]")]
    private static partial Regex Disallowed();

    [GeneratedRegex(@"_{2,}")]
    private static partial Regex RepeatedUnderscore();

    [GeneratedRegex(@"\s{2,}")]
    private static partial Regex RepeatedSpace();

    public static string Sanitize(string? fileName, string fallback = "upload.pgn")
    {
        var name = Path.GetFileName((fileName ?? string.Empty).Replace('\\', '/'));
        name = Disallowed().Replace(name.Normalize(System.Text.NormalizationForm.FormC), "_");
        name = RepeatedUnderscore().Replace(name, "_");
        name = RepeatedSpace().Replace(name, " ");
        name = name.Trim(' ', '_', '.');
        if (string.IsNullOrWhiteSpace(name) || name.StartsWith('.')) return fallback;
        return name.Length > MaxLength ? name[..MaxLength] : name;
    }
}
