namespace RookHub.Api.Models;

/// <summary>
/// Lernstand EINER Stellung samt eigenem Zug für einen Nutzer, über alle Repertoires und Zugfolgen hinweg (Issue #7). Der Zug
/// gehört dazu, weil zwei Repertoires in derselben Stellung verschiedene Züge vorsehen können.
/// Der Trainer bewertet und plant danach (<c>RepertoirePositionTraining</c>); was nur aus dem Stand der Linien bekannt ist, bringt die
/// Übernahme (<c>RepertoirePositionTakeover</c>).
/// </summary>
public class RepertoirePositionState
{
    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Stellung VOR dem Zug, Schlüssel wie <see cref="RepertoireIndexPosition.KeyHash"/>.</summary>
    public long KeyHash { get; set; }

    /// <summary>Der eigene Zug in UCI (<c>e2e4</c>, <c>e7e8q</c>, Rochade <c>e1g1</c>).</summary>
    public string Move { get; set; } = string.Empty;

    /// <summary>Die Stellung als Text (Brett, Zugrecht, Rochade): aus dem Hash fände der Trainer sie nicht wieder. Leer = noch nicht nachgetragen.</summary>
    public string Fen { get; set; } = string.Empty;
    /// <summary>Stellung NACH dem Zug, Schlüssel wie <see cref="KeyHash"/>: so findet der Stellungsindex die Linien, die den Zug spielen.</summary>
    public long AfterHash { get; set; }

    /// <summary>Stufe 1–9 wie bei der Linie.</summary>
    public int Level { get; set; }
    public int Reps { get; set; }
    public int Lapses { get; set; }
    public DateTime DueAt { get; set; }
    public DateTime LastReviewedAt { get; set; }

    /// <summary>Repertoire der Linie, von der der Stand kommt. Ohne Fremdschlüssel: der Stand überlebt das Löschen des Repertoires.</summary>
    public int FromRepertoireId { get; set; }
    /// <summary><see cref="RepertoireCardState.CardKey"/> dieser Linie; leer = im Trainer selbst bewertet, dann ändert die Übernahme nichts mehr.</summary>
    public string FromCardKey { get; set; } = string.Empty;
}
