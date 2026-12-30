using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using static RookHub.Api.Services.Engines.MoveComparisonBoard;
using static RookHub.Api.Services.Engines.MoveComparisonEval;

namespace RookHub.Api.Services.Engines;

/// <summary>Ein Zugvergleich als DTO für die Seite (aus <see cref="MoveComparisonService"/> herausgezogen, 2026-11-09):
/// Kandidaten mit Bewertung, besten Antworten und Tests, geordnet nach Stärke; Status-Texte.</summary>
internal static class MoveComparisonView
{
    /// <param name="jobs">Zwischenstand der noch laufenden Aufträge (Id → Ergebnis, erreichte Tiefe) — solange gerechnet
    /// wird, zeigt die Seite ihn statt des gespeicherten Ergebnisses.</param>
    /// <param name="whatIfs">Auch die Zusatzlinien „Was, wenn …?" (<see cref="WhatIfs"/>) — nur für die Vergleichsseite; die
    /// Liste aller Fehler einer Partie zeigt sie nicht und spart sich das Nachspielen.</param>
    internal static MoveComparisonDto Build(MoveComparison c, IReadOnlyDictionary<int, (string? Json, int Depth)> jobs, bool explanationsAvailable,
        bool whatIfs = false)
    {
        (string? Json, int Depth) Current(MoveComparisonLine l)
            => l.AnalysisJobId is int id && jobs.TryGetValue(id, out var j) ? j : (l.ResultJson, l.ReachedDepth);

        var moverWhite = FenFields.WhiteToMove(c.Fen);
        var best = c.Lines.FirstOrDefault(l => l.Kind == MoveComparisonLineKind.Candidate && l.CandidateUci == c.BestUci);
        var candidates = c.Lines.Where(l => l.Kind == MoveComparisonLineKind.Candidate)
            .Select(l =>
            {
                var (json, depth) = Current(l);
                var ev = EvalOf(l.Fen, json);
                var replies = Pvs(l.Fen, json);
                var tests = c.Lines.Where(r => r.Kind == MoveComparisonLineKind.Reply && r.CandidateUci == l.CandidateUci
                        && r.State != MoveComparisonLineState.Skipped)   // ein anderer Zug — nicht zeigen (ReplyTransfers)
                    .OrderBy(r => r.Ordinal)
                    .Select(r =>
                    {
                        var (rj, rd) = Current(r);
                        var san = replies.FirstOrDefault(p => p.Uci == r.ReplyUci)?.San ?? r.ReplyUci ?? "?";
                        var answer = r.State == MoveComparisonLineState.Illegal ? [] : Pvs(r.Fen, rj).FirstOrDefault()?.Line ?? [];
                        return new MoveComparisonTestDto(r.ReplyUci ?? "", san, StateText(r.State), rd,
                            r.State == MoveComparisonLineState.Illegal ? null : ShownText(EvalOf(r.Fen, rj), moverWhite), answer);
                    })
                    .ToList();
                var explanation = l.Explanation is null ? null : PieceLetters.Convert(l.Explanation, "en", c.Language);
                return (Dto: new MoveComparisonCandidateDto(l.CandidateUci, SanOf(c.Fen, l.CandidateUci) ?? l.CandidateUci,
                        StateText(l.State), depth, ShownText(ev, moverWhite), l.CandidateUci == c.BestUci,
                        replies.Select(p => new MoveComparisonReplyDto(p.Uci, p.San, PvText(p, moverWhite), p.Line)).ToList(), tests, explanation,
                        whatIfs ? WhatIfs(c, l) : []),
                    Score: ev is null ? double.MinValue : moverWhite ? ev.Score : -ev.Score, l.Ordinal, Ranked: l.State == MoveComparisonLineState.Done);
            })
            .ToList();
        // Erst gerechnet, dann nach Stärke — solange noch gerechnet wird, bleibt die Reihenfolge der Auswahl (sonst
        // sprängen die Zeilen mit jedem Zwischenstand).
        var ordered = c.BestUci is null
            ? candidates.OrderBy(x => x.Ordinal)
            : candidates.OrderByDescending(x => x.Ranked).ThenByDescending(x => x.Score).ThenBy(x => x.Ordinal);
        return new MoveComparisonDto(c.Id, c.Fen, c.Title, c.Depth, StatusText(c.Status),
            c.Status is MoveComparisonStatus.Done or MoveComparisonStatus.Failed ? c.Error : null,   // davor steht dort nur der Vermerk über Anläufe
            moverWhite, c.BestUci,
            c.Language, explanationsAvailable, c.Lines.Count(l => l.State == MoveComparisonLineState.Pending), c.Lines.Count,
            c.CreatedAt, c.FinishedAt, ordered.Select(x => x.Dto).ToList(), SourceText(c.Source));
    }

    /// <summary>
    /// Die gespeicherten Zusatzlinien zu einem schwächeren Kandidaten (1.224.0) — nichts wird dafür gerechnet, ohne solche
    /// Zeilen (eigene Vergleiche, Altbestand) ist die Liste leer. Gelesen wie für die Begründung, also nur fertige Zeilen, die noch
    /// zur Stellung passen. Offensichtliche Einsteller bleiben weg (<see cref="MoveComparisonDefences.Defence.ObviousLoss"/>, auch
    /// der Text erklärt sie nicht), ebenso Antworten, die schon in der Tabelle der Antwort-Tests stehen.
    /// </summary>
    private static List<MoveComparisonWhatIfDto> WhatIfs(MoveComparison c, MoveComparisonLine weak)
    {
        var result = new List<MoveComparisonWhatIfDto>();
        if (c.BestUci is null || weak.State != MoveComparisonLineState.Done || weak.CandidateUci == c.BestUci) return result;
        var moverWhite = FenFields.WhiteToMove(c.Fen);
        string? Shown(MoveComparisonLineKind kind, string fen) => c.Lines.FirstOrDefault(l => l.Kind == kind && l.Fen == fen
            && l.State == MoveComparisonLineState.Done) is { } row ? ShownText(EvalOf(row.Fen, row.ResultJson), moverWhite) : null;

        foreach (var decision in MoveComparisonDefences.Of(c, weak))
            foreach (var d in decision.Defences.Where(d => d.ObviousLoss is null))
                result.Add(new MoveComparisonWhatIfDto("defence", decision.Prefix, d.San, Shown(MoveComparisonLineKind.Defence, d.FenAfter), d.Line));
        foreach (var t in MoveComparisonBestMoveTries.Of(c, weak, MoveComparisonBestMoveTries.Settings.Default))
            if (Shown(MoveComparisonLineKind.BestMoveTry, t.FenAfter) is { } eval)   // sonst aus einem Antwort-Test gelesen
                result.Add(new MoveComparisonWhatIfDto("bestMoveTry", [], t.San, eval, t.Line));
        return result;
    }

    internal static string StatusText(MoveComparisonStatus s) => s switch
    {
        MoveComparisonStatus.Candidates => "candidates",
        MoveComparisonStatus.Replies => "replies",
        MoveComparisonStatus.Explaining => "explaining",
        MoveComparisonStatus.Done => "done",
        MoveComparisonStatus.Waiting => "waiting",
        _ => "failed",
    };

    internal static string SourceText(MoveComparisonSource? s) => s switch
    {
        MoveComparisonSource.Analysis => "analysis",
        MoveComparisonSource.Mixed => "mixed",
        _ => "engine",
    };

    internal static string StateText(MoveComparisonLineState s) => s switch
    {
        MoveComparisonLineState.Pending => "pending",
        MoveComparisonLineState.Done => "done",
        MoveComparisonLineState.Illegal => "illegal",
        _ => "failed",
    };
}
