using RookHub.Api.Models;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Welche lesbaren Repertoires zählen im Gesamtbaum? Vorgabe: die eigenen ohne Gegner-Vorbereitungen. Geteilte und „Prep: …“
/// sind anfangs abgewählt. Das eigene Schreibziel der Farbe ist immer dabei, egal was die Listen sagen.
/// Die Anfrage nennt nur die Abweichungen davon, damit ein neues Repertoire von selbst dabei ist.
/// Ids, die der Nutzer nicht lesen darf, bleiben ohne Wirkung: gefragt wird nur für lesbare.
/// <para>Mit <c>only</c> zählen genau diese Repertoires (Baum eines einzelnen Repertoires), auch das Schreibziel nur, wenn es dabeisteht.</para>
/// </summary>
/// <param name="color">Angefragte Farbe (<c>w</c>/<c>b</c>); <c>null</c> = keine, dann gibt es kein Ziel.</param>
internal sealed class RepertoireSelection(IEnumerable<int>? include, IEnumerable<int>? exclude, char? color, IEnumerable<int>? only = null)
{
    private readonly RepertoireWriteTarget _target = color is { } c ? TargetOf(c) : RepertoireWriteTarget.None;
    private readonly HashSet<int> _include = [.. include ?? []];
    private readonly HashSet<int> _exclude = [.. exclude ?? []];
    private readonly HashSet<int>? _only = only is null ? null : [.. only];

    public static RepertoireWriteTarget TargetOf(char color) => color == 'w' ? RepertoireWriteTarget.White : RepertoireWriteTarget.Black;

    /// <summary>Ist es das eigene Schreibziel der angefragten Farbe? Das eines anderen zählt nie.</summary>
    public bool IsTarget(bool owned, RepertoireWriteTarget writeTarget) => owned && (writeTarget & _target) != 0;

    public bool Contains(int repertoireId, bool owned, bool prep, RepertoireWriteTarget writeTarget) =>
        _only?.Contains(repertoireId) ?? IsTarget(owned, writeTarget) || (owned && !prep ? !_exclude.Contains(repertoireId) : _include.Contains(repertoireId));

    public bool Contains(int repertoireId, bool owned, string name, string? opponentJson, RepertoireWriteTarget writeTarget) =>
        Contains(repertoireId, owned, PrepHistoryService.IsPreparation(name, opponentJson), writeTarget);
}
