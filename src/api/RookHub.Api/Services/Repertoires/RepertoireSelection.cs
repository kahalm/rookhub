using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Welche lesbaren Repertoires zählen im Gesamtbaum? Vorgabe: die eigenen ohne Gegner-Vorbereitungen. Geteilte und „Prep: …“
/// sind anfangs abgewählt. Die Anfrage nennt nur die Abweichungen davon, damit ein neues Repertoire von selbst dabei ist.
/// Ids, die der Nutzer nicht lesen darf, bleiben ohne Wirkung: gefragt wird nur für lesbare.
/// </summary>
internal sealed class RepertoireSelection(IEnumerable<int>? include, IEnumerable<int>? exclude)
{
    private readonly HashSet<int> _include = [.. include ?? []];
    private readonly HashSet<int> _exclude = [.. exclude ?? []];

    public bool Contains(int repertoireId, bool owned, bool prep) =>
        owned && !prep ? !_exclude.Contains(repertoireId) : _include.Contains(repertoireId);

    public bool Contains(int repertoireId, bool owned, string name, string? opponentJson) =>
        Contains(repertoireId, owned, PrepHistoryService.IsPreparation(name, opponentJson));
}
