using System.Text.Json;

namespace RookHub.Api.Services.BoardPhoto;

/// <summary>
/// Auftrag und Antwortschema für „Stellung aus Bild“.
///
/// <para>Claude nennt KEINE Feldnamen, sondern Figur + Fußpunkt in Pixeln; das Feld rechnet der Server aus den vier Ecken.
/// Am Testsatz vom 13.12.2026 (6 schräge Wettkampffotos, 1200×1600) lag genau darin der Unterschied: mit eingezeichnetem
/// Gitter und Feldnamen verschoben sich ganze Reihen (bis 23 falsche Felder trotz langem Nachdenken, 0,12–0,20 $), mit
/// einer Kachel je Feld 5–21, mit Fußpunkten 0–3 bei <c>effort: low</c>, 8 s und 0,03 $ (docs/api/stellung-aus-bild.md).</para>
/// </summary>
public static class BoardPhotoPrompt
{
    public const string Pieces = "KQRBNPkqrbnp";

    public const string System =
        """
        You find the pieces on a real chess board in a photograph taken at an angle. The pieces are three-dimensional. Only the board and a margin around it are shown; the rest is blanked out in grey.

        List every piece that stands on the board's 64 squares, each exactly once, from the front of the picture to the back. For each piece give the point where it touches the board: the CENTRE OF ITS ROUND BASE, in pixels of the picture (origin top-left). Not the head, not the middle of the body: the middle of the foot, on the board surface. If the foot is hidden by another piece, estimate where it stands from the visible part.

        Look actively for pieces that are largely hidden behind others: a second head, a strip of another body or base, a colour that does not belong.

        Shapes: pawn = ball on a short body; bishop = taller, pointed head with a slit and a small knob; queen = tall with a jagged coronet and a small ball; king = tallest, with a cross; rook = battlements; knight = horse's head (from behind only a curved mane). White = the light pieces, Black = the dark pieces.

        Pieces standing beside the board (captured pieces) and the clock do not count. Report what you see; do not add or correct pieces because it would be more plausible.

        "piece": K Q R B N P for White, k q r b n p for Black. "sure": false when the kind or the foot of the piece cannot be made out well; then name other possible kinds in "alternatives" (otherwise empty).
        "hidden": points (centre of the square, in pixels) of squares on which a piece could stand without being visible, because a hand, an arm or a large piece covers them. Leave it empty when there are none.
        """;

    public static string Instructions(int width, int height) =>
        $"The picture is {width} x {height} pixels (width x height). List the pieces.";

    /// <summary>Das Antwortschema (structured output).</summary>
    public static Dictionary<string, JsonElement> Schema()
    {
        var number = new { type = "integer" };
        var piece = new { type = "string", @enum = Pieces.Select(c => c.ToString()).ToArray() };
        return new()
        {
            ["type"] = JsonSerializer.SerializeToElement("object"),
            ["additionalProperties"] = JsonSerializer.SerializeToElement(false),
            ["required"] = JsonSerializer.SerializeToElement(new[] { "pieces", "hidden" }),
            ["properties"] = JsonSerializer.SerializeToElement(new
            {
                pieces = new
                {
                    type = "array",
                    items = new
                    {
                        type = "object",
                        additionalProperties = false,
                        required = new[] { "piece", "x", "y", "sure", "alternatives" },
                        properties = new
                        {
                            piece, x = number, y = number, sure = new { type = "boolean" },
                            alternatives = new { type = "array", items = piece },
                        },
                    },
                },
                hidden = new
                {
                    type = "array",
                    items = new
                    {
                        type = "object", additionalProperties = false, required = new[] { "x", "y" },
                        properties = new { x = number, y = number },
                    },
                },
            }),
        };
    }
}
