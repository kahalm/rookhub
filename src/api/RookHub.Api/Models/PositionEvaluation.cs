using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>Woher eine gespeicherte Bewertung stammt.</summary>
public enum PositionEvaluationSource : byte
{
    /// <summary>Stockfish im Browser des Kontos.</summary>
    Browser = 0,
    /// <summary>Lichess-Download, für alle Konten (<c>UserId</c> leer), eingespielt mit <c>tools/lichess-evals</c>.</summary>
    Lichess = 1,
}

/// <summary>
/// Engine-Bewertung einer Stellung für den Gesamtbaum, je Konto eine. Eine tiefere ersetzt die flachere. Bewertungen aus
/// Partie-Analysen stehen nicht hier, die liest <c>PositionEvaluationService</c> an ihrem Ort.
///
/// <para><see cref="UserId"/> darf leer sein: dafür ist Platz für Werte, die für alle Konten gelten (Import mit
/// <c>tools/lichess-evals</c>). Gelesen werden sie noch nicht.</para>
/// </summary>
public class PositionEvaluation
{
    public long Id { get; set; }

    public int? UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Wie im Stellungsindex: Hash über Brett, Zugrecht und Rochade (<c>RepertoirePositionIndexer.HashFen</c>).</summary>
    public long KeyHash { get; set; }

    /// <summary>Hundertstelbauern aus Sicht von Weiß; genau eines von beiden ist gesetzt.</summary>
    public int? Cp { get; set; }

    /// <summary>Matt in so vielen Zügen, positiv = Weiß setzt matt.</summary>
    public int? Mate { get; set; }

    public int Depth { get; set; }

    [Required, MaxLength(60)] public string Engine { get; set; } = string.Empty;

    public PositionEvaluationSource Source { get; set; }

    public DateTime UpdatedAt { get; set; }
}
