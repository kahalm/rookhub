namespace RookHub.Api.Models;

/// <summary>
/// Eine Zeile des Stellungsindex des Rohbestands (1.136.0): „Partie <see cref="LibraryGameId"/> steht nach
/// <see cref="Ply"/> Halbzügen in Stellung <see cref="KeyHash"/>, und als Nächstes kam <see cref="NextSan"/>".
///
/// <para>Wofür: der Stellungsfilter der Punktepartie (<c>/guess</c>) kannte nur Zugfolgen (<see cref="LibraryGame.OpeningLine"/>,
/// Präfix-Suche). Eine Stellung, die über eine andere Zugfolge entsteht (Zugumstellung), fand er nicht — und eine FEN, die
/// jemand einfügt oder vom Analysebrett mitbringt, hat gar keine Zugfolge. Der Index macht aus jeder der ersten
/// <see cref="Services.Library.LibraryGameReader.OpeningPlies"/> Stellungen einer Partie einen Schlüssel.</para>
///
/// <para>Bewusst ohne Fremdschlüssel (wie <see cref="RepertoireIndexPosition"/>): gelesen wird immer über einen Verbund
/// mit <see cref="LibraryGame"/>, Reste einer gelöschten Partie sind damit unsichtbar. Gepflegt im Hintergrund
/// (<c>LibraryPositionIndexWorker</c>) über <see cref="LibraryGame.PositionsVersion"/>.</para>
/// </summary>
public class LibraryGamePosition
{
    /// <summary>64-Bit-Hash des Stellungsschlüssels (Brett + Zugrecht + Rochade, ohne e.p.-Feld und Zähler) —
    /// <c>GuessPositionKey.Hash</c>.</summary>
    public long KeyHash { get; set; }

    public int LibraryGameId { get; set; }

    /// <summary>Gespielte Halbzüge bis zu dieser Stellung (1 = nach dem ersten Zug von Weiß). Teil des Schlüssels: dieselbe
    /// Stellung kann in einer Partie zweimal stehen (Zugwiederholung).</summary>
    public short Ply { get; set; }

    /// <summary>Der Zug, der in der Partie folgte, in der Form der <see cref="LibraryGame.OpeningLine"/> („Nf3", ohne
    /// Schachzeichen); <c>null</c>, wo die gespeicherte Zeile endet.</summary>
    public string? NextSan { get; set; }
}
