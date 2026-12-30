namespace RookHub.Api.DTOs.Engines;

/// <summary>„Züge vergleichen" anlegen: Stellung + 2–4 Kandidatenzüge (UCI, Rochade auch als König-schlägt-Turm).</summary>
public class CreateMoveComparisonRequest
{
    public string? Fen { get; set; }
    public List<string>? Moves { get; set; }
    /// <summary>Zieltiefe; fehlt sie, gilt <c>MoveComparisonService.DefaultDepth</c>.</summary>
    public int? Depth { get; set; }
    /// <summary>Sprache der Begründungen (Oberfläche).</summary>
    public string? Lang { get; set; }
    public string? Title { get; set; }
}

/// <summary>Kann der Nutzer vergleichen (Engine vorhanden) und wird erklärt (Modell auf eigener Hardware)?</summary>
public record MoveComparisonStatusDto(bool EngineAvailable, bool OwnEngine, bool Explanations, int MaxCandidates,
    int DefaultDepth, int MaxDepth, int OpenComparisons, int MaxOpen);

/// <summary>Eine Antwort des Gegners nach einem Kandidaten (aus dessen eigener Rechnung).</summary>
public record MoveComparisonReplyDto(string Uci, string San, string? EvalText, IReadOnlyList<string> Line);

/// <summary>Eine der besten Antworten auf einen schwächeren Kandidaten, gespielt nach dem BESTEN: geht sie, wie steht
/// es danach, und was antwortet man selbst (<see cref="Line"/> beginnt mit dem eigenen Zug).</summary>
public record MoveComparisonTestDto(string ReplyUci, string ReplySan, string State, int Depth, string? EvalText,
    IReadOnlyList<string> Line);

/// <summary>Eine Zusatzlinie „Was, wenn …?" (1.224.0), nur an einem schwächeren Kandidaten und nur beim Lesen EINES Vergleichs.
/// <see cref="Kind"/> <c>defence</c>: ein anderer Zug in der Widerlegung dieses Kandidaten, <see cref="Path"/> = die Züge der
/// Widerlegung davor (SAN ab der Stellung nach dem Kandidaten). <c>bestMoveTry</c>: eine naheliegende andere Antwort auf den
/// BESTEN Zug, <see cref="Path"/> leer. <see cref="Line"/> = wie es nach <see cref="San"/> weitergeht.</summary>
public record MoveComparisonWhatIfDto(string Kind, IReadOnlyList<string> Path, string San, string? EvalText, IReadOnlyList<string> Line);

public record MoveComparisonCandidateDto(
    string Uci, string San, string State, int Depth, string? EvalText, bool IsBest,
    IReadOnlyList<MoveComparisonReplyDto> Replies, IReadOnlyList<MoveComparisonTestDto> Tests, string? Explanation,
    IReadOnlyList<MoveComparisonWhatIfDto> WhatIfs);

/// <summary>Bewertungen immer aus Sicht der Seite am Zug in <see cref="Fen"/> (<see cref="WhiteToMove"/>) — auch die der
/// Antworten und Erwiderungen, also dieselbe Sicht wie die Begründung (<c>+0.35</c> = gut für sie, <c>#3</c> sie setzt
/// matt, <c>#-2</c> sie wird matt; d3, vorher Weiß-Sicht). Kandidaten nach Stärke, der beste zuerst (noch nicht
/// gerechnete hinten). <see cref="Source"/>: <c>engine</c> / <c>analysis</c> (alles aus der vertieften Partie-Analyse) /
/// <c>mixed</c> (Teil aus der Analyse, Rest gerechnet) — 2026-11-09.</summary>
public record MoveComparisonDto(
    int Id, string Fen, string? Title, int Depth, string Status, string? Error, bool WhiteToMove, string? BestUci,
    string Language, bool ExplanationsAvailable, int Pending, int Total, DateTime CreatedAt, DateTime? FinishedAt,
    IReadOnlyList<MoveComparisonCandidateDto> Candidates, string Source = "engine");

public record MoveComparisonSummaryDto(int Id, string Fen, string? Title, string Status, DateTime CreatedAt,
    IReadOnlyList<string> Moves, string? BestSan);

/// <summary>Zugvergleich zu einem Fehler einer Vereinspartie (0.908.0): <see cref="Ply"/> = Halbzug des Fehlers,
/// <see cref="PlayedUci"/> = der Partiezug, <see cref="AnalysisBestUci"/> = der beste Zug laut Partie-Analyse (der Vergleich
/// rechnet tiefer und kann anders urteilen — <see cref="MoveComparisonDto.BestUci"/>).</summary>
public record ClubMistakeComparisonDto(int Ply, string PlayedUci, string AnalysisBestUci, MoveComparisonDto Comparison);
