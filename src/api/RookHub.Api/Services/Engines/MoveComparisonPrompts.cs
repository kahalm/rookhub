using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Chess;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using static RookHub.Api.Services.Engines.MoveComparisonBoard;
using static RookHub.Api.Services.Engines.MoveComparisonEval;

namespace RookHub.Api.Services.Engines;

/// <summary>Fakten und Texte für die Begründung eines Zugvergleichs (aus <see cref="MoveComparisonService"/> herausgezogen,
/// 2026-11-09): was das Modell für ein Paar „besser/schwächer" bekommt (<see cref="PairFacts"/>), System- und Nutzer-Prompt,
/// Antwort-Schema und das Lesen der Antwort.</summary>
internal static class MoveComparisonPrompts
{
    internal static readonly JsonNode Schema = JsonNode.Parse(
        """{"type":"object","properties":{"explanation":{"type":"string"}},"required":["explanation"],"additionalProperties":false}""")!;

    internal static string? TextOf(string? json)
    {
        if (json == null) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var text = doc.RootElement.TryGetProperty("explanation", out var e) && e.ValueKind == JsonValueKind.String
                ? e.GetString()?.Trim() : null;
            return string.IsNullOrWhiteSpace(text) || text.Length > 1500 ? null : text;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>Eine Antwort nach dem besten Zug: geht sie, wie steht es dann (Sicht des Lesers), was antwortet er.</summary>
    internal sealed record ReplyTest(string ReplySan, MoveComparisonLineState State, string? Eval, IReadOnlyList<string> Answer);

    /// <summary>Alles, was das Modell für „warum ist <see cref="BestSan"/> besser als <see cref="WeakSan"/>" bekommt —
    /// Bewertungen aus Sicht des LESERS (der Seite am Zug), Linien als SAN.</summary>
    internal sealed record PairFacts(
        string Fen, bool MoverWhite, int Depth,
        string BestSan, string BestFen, string? BestEval, IReadOnlyList<Pv> BestReplies,
        string WeakSan, string WeakFen, string? WeakEval, IReadOnlyList<Pv> WeakReplies,
        IReadOnlyList<ReplyTest> Tests, IReadOnlyList<MoveComparisonDefences.Decision>? Defences = null,
        IReadOnlyList<MoveComparisonBestMoveTries.Try>? Tries = null)
    {
        /// <summary>Jeder Zug, den der Text nennen darf: beide Kandidaten, alle gegebenen Linien, die Antwort-Tests, — seit
        /// 0.971.0 — die anderen Verteidigungen in der Widerlegung samt ihrer Linien und — seit 0.974.0 — die
        /// verlockenden, tief widerlegten Antworten auf den besten Zug samt ihrer Linien.
        /// Seit 0.999.6 fehlen die Antworten, die die Drohung des besten Zuges übergehen (<see cref="IgnoresThreat"/>), samt
        /// ihrer Linien — der Text soll sie nicht besprechen (steht der Zug woanders, etwa als Antwort auf den schwächeren
        /// Zug, bleibt er dort erlaubt). Seit 1.001.1 ebenso die anderen Verteidigungen, die offensichtlich Material einstellen
        /// (<see cref="MoveComparisonDefences.Defence.ObviousLoss"/>, Befund Vereinspartie 261: 20...Lxf4 21.Lxf4).</summary>
        public IEnumerable<string> AllowedMoves()
        {
            var threats = Threats();
            var tests = Tests.Where(t => !IgnoresThreat(this, threats, t.ReplySan, t.Answer, t.Eval)).ToList();
            var tries = (Tries ?? []).Where(t => !IgnoresThreat(this, threats, t.San, t.Line, t.Eval));
            return new[] { BestSan, WeakSan }
                .Concat(BestReplies.SelectMany(p => p.Line)).Concat(WeakReplies.SelectMany(p => p.Line))
                .Concat(tests.Select(t => t.ReplySan)).Concat(tests.SelectMany(t => t.Answer))
                .Concat((Defences ?? []).SelectMany(d => d.Prefix.Append(d.MainSan)
                    .Concat(d.Defences.Where(x => x.ObviousLoss is null).SelectMany(x => x.Line.Prepend(x.San)))))
                .Concat(tries.SelectMany(t => t.Line.Prepend(t.San)));
        }

        /// <summary>Die Drohungen des besten Zuges (<see cref="ThreatsOf"/>).</summary>
        public IReadOnlyList<Threat> Threats() => ThreatsOf(this);
    }

    /// <summary>Eine Figur des Gegners, die der beste Zug angreift: <see cref="Piece"/> wie in der FEN, auf
    /// <see cref="Square"/>.</summary>
    internal sealed record Threat(char Piece, string Square)
    {
        public string Name => ExplanationFacts.PieceName(char.ToLowerInvariant(Piece));
    }

    /// <summary>
    /// Was der beste Zug selbst droht (Befund Vereinspartie 260, Nagy – Schwaz, 22.11.2026: gegen den besten Zug 15...Td8
    /// rechneten die „same answers“ 16.Tc1 und 16.a3 — die einfach die Dame auf d1 einstellen —, und Fable erklärte lang
    /// „auf 16.Tc1 oder 16.a3 geht 16...Txd1 17.Tfxd1 mit Damengewinn“; der Nutzer: „es reicht zu sagen, Weiß muss die Dame
    /// wegziehen“): die Figuren des Gegners (ohne Bauern und König), die die gezogene Figur nach dem besten Zug angreift
    /// und die entweder mehr wert sind als sie oder ungedeckt stehen. Kein Schachgebot (das nennen die Gabel-Fakten).
    /// </summary>
    internal static List<Threat> ThreatsOf(PairFacts f)
    {
        var result = new List<Threat>();
        try
        {
            var board = ChessBoard.LoadFromFen(f.Fen);
            var move = Array.Find(board.Moves(generateSan: true), m => m.San == f.BestSan);
            if (move is null || move.IsCheck) return result;
            if (BoardGeometry.FromFen(f.BestFen) is not { } geo) return result;
            var to = move.NewPosition.ToString();
            var piece = geo.PieceAt(to);
            if (piece == '\0') return result;
            var white = char.IsUpper(piece);
            foreach (var square in geo.AttackedFrom(to))
            {
                var target = geo.PieceAt(square);
                if (target == '\0' || char.IsUpper(target) == white || char.ToLowerInvariant(target) is 'p' or 'k') continue;
                if (PieceValue(target) > PieceValue(piece) || geo.Attackers(square, !white).Count == 0)
                    result.Add(new Threat(target, square));
            }
        }
        catch
        {
            // Stellung nicht lesbar — dann eben ohne.
        }
        return result.OrderByDescending(t => PieceValue(t.Piece)).ThenBy(t => t.Square, StringComparer.Ordinal).ToList();
    }

    /// <summary>
    /// Übergeht eine Antwort des Gegners auf den besten Zug dessen Drohung (<see cref="ThreatsOf"/>)? Ja, wenn sie weder
    /// schlägt noch Schach gibt, danach noch eine bedrohte Figur auf ihrem Feld steht und die Antwort mindestens
    /// <see cref="IgnoredThreatPawns"/> Bauern schlechter ausgeht als die beste Antwort des Gegners auf den besten Zug —
    /// bzw. <see cref="IgnoredThreatTakenPawns"/>, wenn der erste Zug der Erwiderung des Lesers die Figur schlägt (seit
    /// 1.000.1: eine Gegendrohung, nach der das Schlagen nur ausgleicht, bleibt eine echte Wahl). Fälle: Partie 260,
    /// Fehler 1 (15...Td8 greift die Dame an, 16.Tc1/16.a3) und Fehler 5 (21...b6 greift den Springer c5 an,
    /// 22.Db3/22.Tfd1 stellen ihn nach 22...bxc5 ein). Solche Antworten sind keine echte Wahl und erscheinen
    /// nicht als Linie (Befund Vereinspartie 260, siehe <see cref="ThreatsOf"/>).
    /// </summary>
    internal static bool IgnoresThreat(PairFacts f, IReadOnlyList<Threat> threats, string replySan, IReadOnlyList<string> answer, string? eval)
    {
        if (threats.Count == 0 || replySan.Contains('x') || replySan.Contains('+') || replySan.Contains('#')) return false;
        if (AfterMove(f.BestFen, replySan) is not { } after) return false;
        var still = threats.Where(t => PieceAt(after, t.Square) == t.Piece).ToList();
        if (still.Count == 0) return false;
        if (ScoreOf(eval) is not { } e || ScoreOf(f.BestEval) is not { } b) return false;
        // Schlägt die Erwiderung die bedrohte Figur, genügt ein klarer Verlust (Gegendrohung wie 22.e4 Dxc5 mit Ausgleich
        // in Partie 260, Fehler 5, bleibt eine echte Wahl); sonst muss die Antwort deutlich Material kosten.
        var takes = answer.Count > 0 && CaptureSquare(answer[0]) is { } sq && still.Any(t => t.Square == sq);
        return e - b >= (takes ? IgnoredThreatTakenPawns : IgnoredThreatPawns);
    }

    /// <summary>Ab so vielen Bauern über der Bewertung nach der besten Antwort gilt eine Antwort, die die Drohung übergeht,
    /// als Einsteller.</summary>
    internal const double IgnoredThreatPawns = 3.0;

    /// <summary>Wie <see cref="IgnoredThreatPawns"/>, wenn die Erwiderung die bedrohte Figur gleich schlägt.</summary>
    internal const double IgnoredThreatTakenPawns = 2.0;

    private static string? CaptureSquare(string san)
    {
        var x = san.IndexOf('x');
        return x >= 0 && x + 3 <= san.Length ? san.Substring(x + 1, 2) : null;
    }

    /// <summary>Zielfeld eines SAN-Zuges in der Stellung, <c>null</c>, wenn er dort nicht geht.</summary>
    private static string? DestinationOf(string fen, string san)
    {
        try
        {
            return Array.Find(ChessBoard.LoadFromFen(fen).Moves(generateSan: true), m => m.San == san)?.NewPosition.ToString();
        }
        catch { return null; }
    }

    private static int PieceValue(char piece) => char.ToLowerInvariant(piece) switch
    { 'p' => 1, 'n' => 3, 'b' => 3, 'r' => 5, 'q' => 9, 'k' => 100, _ => 0 };

    private static string ThreatText(IReadOnlyList<Threat> threats)
        => ExplanationFacts.JoinAnd(threats.Select(t => $"the {t.Name} on {t.Square}").ToList());

    /// <param name="tries">Schwellen für die verlockenden Antworten auf den besten Zug
    /// (<see cref="MoveComparisonBestMoveTries"/>); <c>null</c> = die Vorgaben.</param>
    /// <param name="natural">Seit 1.003.0 die natürlichen Züge laut Maia (<see cref="MaiaNaturalMoves"/>); <c>null</c> = keine.</param>
    internal static PairFacts? PairFactsOf(MoveComparison c, MoveComparisonLine weak, MoveComparisonBestMoveTries.Settings? tries = null,
        MaiaNaturalMoves? natural = null)
    {
        var best = c.Lines.FirstOrDefault(l => l.Kind == MoveComparisonLineKind.Candidate && l.CandidateUci == c.BestUci);
        if (best is null) return null;
        var moverWhite = FenFields.WhiteToMove(c.Fen);
        var bestSan = SanOf(c.Fen, best.CandidateUci);
        var weakSan = SanOf(c.Fen, weak.CandidateUci);
        if (bestSan is null || weakSan is null) return null;
        var weakReplies = Pvs(weak.Fen, weak.ResultJson);
        var tests = c.Lines.Where(l => l.Kind == MoveComparisonLineKind.Reply && l.CandidateUci == weak.CandidateUci
                && l.State != MoveComparisonLineState.Skipped)
            .OrderBy(l => l.Ordinal)
            .Select(l =>
            {
                var san = weakReplies.FirstOrDefault(p => p.Uci == l.ReplyUci)?.San ?? l.ReplyUci ?? "?";
                if (l.State == MoveComparisonLineState.Illegal) return new ReplyTest(san, l.State, null, []);
                var pvs = Pvs(l.Fen, l.ResultJson);
                var ev = EvalOf(l.Fen, l.ResultJson);
                return new ReplyTest(san, l.State, ev is null ? null : MoverText(ev, moverWhite), pvs.FirstOrDefault()?.Line ?? []);
            })
            .ToList();
        return new PairFacts(c.Fen, moverWhite, c.Depth,
            bestSan, best.Fen, EvalOf(best.Fen, best.ResultJson) is { } be ? MoverText(be, moverWhite) : null, Pvs(best.Fen, best.ResultJson),
            weakSan, weak.Fen, EvalOf(weak.Fen, weak.ResultJson) is { } we ? MoverText(we, moverWhite) : null, weakReplies,
            tests, MoveComparisonDefences.Of(c, weak, natural),
            MoveComparisonBestMoveTries.Of(c, weak, tries ?? MoveComparisonBestMoveTries.Settings.Default, natural));
    }

    /// <summary>Der Auftrag an das lokale Modell. Seit 0.999.6 (Befund Vereinspartie 260, 15...Sb4 statt 15...Td8,
    /// 22.11.2026: der Text erklärte lang, warum 16.Tc1 und 16.a3 gegen Td8 die Dame verlieren) mit der Regel: droht der
    /// bessere Zug selbst etwas (ein „Concretely … attacks …“-Fakt), genügt ein kurzer Halbsatz dazu, und als „not a real
    /// option“ vermerkte Antworten werden nicht besprochen (<see cref="ThreatsOf"/>, <see cref="IgnoresThreat"/>). Seit 0.999.7
    /// (Befund Vereinspartie 260, Fehler 4, 20...Td8): Materialgewinn nur mit dem Zug, der ihn bringt („material is decided
    /// only at …“ aus <see cref="ExplanationFacts.LineEvents"/>).</summary>
    internal static string SystemPrompt(string lang) =>
        $"""
        You are a friendly, precise chess coach. The reader is to move and considered two candidate moves; the engine
        rates one of them higher. Explain WHY it is better. Write in {GameMoveExplanationService.LanguageName(lang)}, three
        to five short sentences, at most 90 words:
        1. What the opponent's best answer to the weaker move achieves — name it and take what it does from the
           "Concretely" facts.
        2. Why that answer does not work (as well) against the better move: either it is not possible at all, or the
           reader's reply from the given line punishes it — name that reply and what it achieves, again from the facts.
        3. What it means in plain words, from the evaluations (e.g. the better move keeps a clear advantage, the weaker one
           only leads to an equal position). You may add the evaluations in pawns with a decimal POINT and one decimal, in
           every language (e.g. +0.8 against -0.4).
        If the facts say the two moves are almost equal, say that first and keep it short.
        The evaluation of each move is the one after the opponent's BEST answer; a line marked "WEAKER answer" never changes
        it — never call the better move equal because such a line ends equal.
        If a "Concretely" fact says the better move attacks a piece (a direct threat), say so in one short clause (e.g. it
        attacks the queen, your opponent must move it away) and go on with your opponent's best answer to the better move.
        Never discuss answers marked "not a real option" — nobody leaves a piece hanging. Focus on the question a club
        player really asks: explain the moves that are not obvious, never an obvious blunder where the opponent simply
        recaptures. If a line ends with a pawn weakness a club player sees at once (a "pawn structure" fact: isolated,
        doubled or backward pawn) and the evaluation stays about equal anyway, say in one sentence, from the facts, why it
        does not matter (e.g. the pawn is passed, or the other side has counterplay with a majority). Never claim anything
        about the pawn structure (isolated, passed, doubled, backward, majority) that no fact states.
        Call a piece undefended or hanging only if a fact says "defended by nothing". State who is ahead in material only
        from the "in pieces" fact, never from the evaluation.
        Never give the evaluation itself as the reason: "the engine rates it higher" or "it keeps the advantage" only
        restate THAT it is better, not WHY. Claim an attack, a threat, a capture or a material gain ONLY if a "Concretely"
        fact says so — if none does, describe what the moves of the lines do (which piece goes where), without inventing
        tactics. Avoid empty phrases like "more active" or "better coordination" unless you say exactly what.
        Use ONLY the facts and lines given — never calculate your own variations and never mention a move that is not in
        the given lines. Name at most the first two moves of a line — never recite a whole engine line; but if a fact
        says "material is decided only at" a later move, name that move too before you claim any material gain. Write moves
        exactly as given, in English algebraic notation (e.g. Nf3, Bxh7+, O-O); every other word in
        {GameMoveExplanationService.LanguageName(lang)}, no English words. Address the reader as "you", informally where the
        language distinguishes (German "du", French "tu", …); the other side is "your opponent". Do not mention which
        colour the reader plays. No centipawns, no percentages. Return the JSON object {"{"}"explanation": "..."{"}"}.
        """;

    /// <param name="detailed">Der ausführliche Faktenblock für Fable (0.971.0): Figurenliste, Gabel-Fakten
    /// (<see cref="ExplanationFacts.CheckForks"/>), die anderen Verteidigungen in der Widerlegung
    /// (<see cref="MoveComparisonDefences"/>) und — seit 0.974.0 — die verlockenden, tief widerlegten Antworten auf den
    /// besten Zug (<see cref="MoveComparisonBestMoveTries"/>). Das lokale Modell bekommt ihn NICHT — sein Auftrag (90 Wörter, höchstens zwei
    /// Züge je Linie) ist dafür nicht gebaut. Für beide gilt seit 0.999.6: Droht der beste Zug selbst etwas
    /// (<see cref="ThreatsOf"/>), steht das als geprüftes Faktum da, und Antworten, die die Drohung übergehen und die Figur
    /// einstellen (<see cref="IgnoresThreat"/>), stehen in „The same answers against …“ und „Obvious replies …“ nur noch mit
    /// dem Vermerk „not a real option, do not discuss“ — ohne Bewertung und Linie (Befund Vereinspartie 260).</param>
    internal static string UserPrompt(PairFacts f, bool detailed = false)
    {
        var you = f.MoverWhite ? "White" : "Black";
        var number = MoveNumber(f.Fen) + (f.MoverWhite ? "." : "...");
        var best = number + f.BestSan;
        var weak = number + f.WeakSan;
        var lines = new List<string> { $"Position (FEN): {f.Fen}" };
        if (detailed && PieceList(f.Fen) is { } pieces) lines.Add($"Pieces in this position, before the move — {pieces}");
        lines.AddRange(
        [
            $"The reader plays {you} and is to move. The engine compared the reader's candidate moves at depth {f.Depth}.",
            "Each evaluation of a candidate is the one after the opponent's BEST answer — lines with weaker answers further down do not change it.",
            $"Better move: {best} — evaluation from the reader's view afterwards: {f.BestEval ?? "?"}{Level(f.BestEval)}.",
            $"Weaker move: {weak} — evaluation from the reader's view afterwards: {f.WeakEval ?? "?"}{Level(f.WeakEval)}.",
        ]);
        if (ExplanationFacts.Parse(f.BestEval) is { Mate: null } b && ExplanationFacts.Parse(f.WeakEval) is { Mate: null } w
            && b.Level == w.Level && b.Pawns - w.Pawns < 0.3)
            lines.Add($"The two moves are almost equal (difference {(b.Pawns - w.Pawns).ToString("0.0", CultureInfo.InvariantCulture)} pawns).");

        if (f.WeakReplies.Count > 0)
        {
            lines.Add($"After {weak}, the opponent's best answers (evaluation from the reader's view, engine line):");
            foreach (var p in f.WeakReplies)
                lines.Add($"- {Numbered(f.WeakFen, [p.San])} ({p.MoverEval(f.MoverWhite)}): {Numbered(f.WeakFen, p.Line)}");
            var top = f.WeakReplies[0].Line;
            var facts = WithForks(detailed ? ExplanationFacts.CheckForks(f.WeakFen, top) : [],
                // Abzugsangriff und verlorene Figur nur für Fable (detailed), wie im Block der naheliegenden Antworten.
                (detailed ? ExplanationFacts.DiscoveredAttacks(f.WeakFen, top) : [])
                    .Concat(ExplanationFacts.FirstMoveAttacks(f.WeakFen, top)).Concat(ExplanationFacts.Coverage(f.WeakFen, top))
                    .Concat(detailed ? ExplanationFacts.HangingCaptures(f.Fen, top, leads: [f.WeakSan]) : [])
                    .Concat(ExplanationFacts.LineEvents(f.Fen, top, gainerWhite: !f.MoverWhite, lead: f.WeakSan))
                    .Concat(PawnStructure.AtLineEnd(f.Fen, f.WeakFen, top) is { } weakPawns ? [weakPawns] : [])
                    .Concat(detailed ? ExplanationFacts.Pins(f.WeakFen, top) : []));
            if (facts.Count > 0)
                lines.Add($"Concretely, after {weak} and the opponent's best answer line: {string.Join("; ", facts)}.");
            if (detailed && f.Defences is { Count: > 0 } decisions) lines.AddRange(DefenceBlock(f, decisions, you, weak));
        }

        var threats = f.Threats();
        if (threats.Count > 0)
            lines.Add($"Concretely, {best} attacks {ThreatText(threats)} — a direct threat: the opponent must react to it "
                      + "(move the piece away, protect it or block the line). One short sentence is enough for this; replies "
                      + "that ignore the threat and simply lose the piece are not real options.");

        if (f.Tests.Count > 0)
        {
            lines.Add($"The same answers against {best}:");
            foreach (var t in f.Tests)
            {
                var reply = Numbered(f.BestFen, [t.ReplySan]);
                if (t.State == MoveComparisonLineState.Illegal) { lines.Add($"- {reply}: not possible after {best}."); continue; }
                if (t.State == MoveComparisonLineState.Failed || t.Eval is null) { lines.Add($"- {reply}: could not be calculated."); continue; }
                if (IgnoresThreat(f, threats, t.ReplySan, t.Answer, t.Eval))
                {
                    lines.Add($"- {reply}: ignores the threat to {ThreatText(threats)} — not a real option, do not discuss.");
                    continue;
                }
                var answer = t.Answer.Count > 0 && AfterMove(f.BestFen, t.ReplySan) is { } afterReply
                    ? $" The reader's best reply, with the engine line: {Numbered(afterReply, t.Answer)}." : "";
                // 1.003.0 (Befund Vereinspartie 260, Vergleich 2832: 23.Sb3 Db6 ≈ 0 machte 22...Ld7 im Text „ausgeglichen“, nach der
                // besten Antwort 23.b4 steht es −1,25): eine schwächere Antwort des Gegners sagt nichts über den Wert des besten Zuges.
                var weaker = ScoreOf(t.Eval) is { } te && ScoreOf(f.BestEval) is { } be && te - be >= 0.3
                    ? $" This is a WEAKER answer for the opponent: after his best answer the better move stands at {f.BestEval}{Level(f.BestEval)}"
                      + " — never describe the better move by this line's evaluation." : "";
                lines.Add($"- {reply}: evaluation from the reader's view {t.Eval}{Level(t.Eval)}.{weaker}{answer}");
                if (t.Answer.Count > 0 && AfterMove(f.BestFen, t.ReplySan) is { } fenAfter)
                {
                    var facts = ExplanationFacts.FirstMoveAttacks(fenAfter, t.Answer).Concat(ExplanationFacts.Coverage(fenAfter, t.Answer))
                        .Concat(ExplanationFacts.LineEvents(f.BestFen, t.Answer, gainerWhite: f.MoverWhite, lead: t.ReplySan)).ToList();
                    if (facts.Count > 0) lines.Add($"  Concretely, after {best} {t.ReplySan} and the reader's reply line: {string.Join("; ", facts)}.");
                }
            }
        }
        if (f.BestReplies.Count > 0)
        {
            var p = f.BestReplies[0];
            lines.Add($"The opponent's best answer to {best} itself: {Numbered(f.BestFen, [p.San])} ({p.MoverEval(f.MoverWhite)}): {Numbered(f.BestFen, p.Line)}");
            // 1.001.1 (Befund Vereinspartie 261, 21...h5): auffällige Bauernstruktur am Ende der Hauptlinie des besten Zuges.
            if (PawnStructure.AtLineEnd(f.Fen, f.BestFen, p.Line) is { } bestPawns)
                lines.Add($"Concretely, after {best} and that line: {bestPawns}.");
        }
        if (detailed && f.Tries is { Count: > 0 } tries) lines.AddRange(TryBlock(f, tries, best, threats));
        lines.Add($"Reader: plays {you} — \"you\" is the reader, {(f.MoverWhite ? "Black" : "White")} is \"your opponent\".");
        return string.Join('\n', lines);
    }

    /// <summary>
    /// Der Block „Other defences in the refutation line“ (0.971.0): je Entscheidung des Verteidigers, was er dort an Zügen
    /// hat, und je gerechneter anderer Verteidigung Bewertung, Engine-Linie und geprüfte Fakten (Gabel, Feld, Materialbilanz
    /// ab der Stellung VOR dem Fehlzug). Ist eine Verteidigung etwa so gut wie die Hauptlinie, steht das dabei — dann
    /// scheitert sie nicht. Stellt sie offensichtlich Material ein (1.001.1, <see cref="MoveComparisonDefences.Defence.ObviousLoss"/>),
    /// steht nur „obviously loses material (… simply recaptures) — do not discuss“ da, ohne Bewertung, Linie und Fakten.
    /// </summary>
    private static List<string> DefenceBlock(PairFacts f, IReadOnlyList<MoveComparisonDefences.Decision> decisions, string you, string weak)
    {
        var lines = new List<string>
        {
            $"Other defences in the refutation line (the opponent's best answer line after {weak}) and why they fail — each "
            + $"calculated by the engine at depth {f.Depth}; evaluation from the reader's view, engine line, checked facts:",
        };
        foreach (var d in decisions)
        {
            var main = Numbered(d.FenBefore, [d.MainSan]);
            var after = Numbered(f.WeakFen, d.Prefix);
            var has = d.InCheck ? $"{you} is in check and has" : $"{you} has";
            lines.Add(d.Complete
                ? $"After {after} {has} exactly {d.LegalMoves} legal moves: {d.MainSan} (the main line above), {string.Join(", ", d.Defences.Select(x => x.San))}."
                : $"After {after} {has} {d.LegalMoves} legal moves; besides {main} (the main line above) only the following were calculated — do not discuss the others.");
            foreach (var x in d.Defences)
            {
                var alt = Numbered(d.FenBefore, [x.San]);
                if (x.ObviousLoss is { } taker)
                {
                    // 1.001.1: einfacher Wiederschlag/Schlag — keine Frage, die sich ein Klubspieler stellt.
                    var verb = CaptureSquare(taker) is { } sq && sq == DestinationOf(d.FenBefore, x.San) ? "recaptures" : "captures";
                    lines.Add($"- {alt} instead of {main}: obviously loses material ({Numbered(x.FenAfter, [taker])} simply {verb}) — do not discuss.");
                    continue;
                }
                var holds = HoldsAsWell(x.Eval, f.WeakEval) ? " — about as good as the main line, so this defence does NOT fail" : "";
                var engine = x.Line.Count > 0 ? $" Engine line: {Numbered(x.FenAfter, x.Line)}." : "";
                // 1.003.0: ein Zug, den Maia einem Menschen dieser Stärke zutraut — die Frage, die der Leser hat.
                var nat = x.Natural is { } n ? $" ({n.Note})" : "";
                lines.Add($"- {alt}{nat} instead of {main}: evaluation from the reader's view {x.Eval}{Level(x.Eval)}{holds}.{engine}");
                if (x.Line.Count == 0) continue;
                var facts = WithForks(ExplanationFacts.CheckForks(x.FenAfter, x.Line),
                    x.SquareFacts.Concat(ExplanationFacts.DiscoveredAttacks(x.FenAfter, x.Line))
                        .Concat(ExplanationFacts.FirstMoveAttacks(x.FenAfter, x.Line).Concat(ExplanationFacts.Coverage(x.FenAfter, x.Line)))
                        .Concat(ExplanationFacts.HangingCaptures(d.FenBefore, x.Line, leads: [x.San]))
                        .Concat(ExplanationFacts.LineEvents(f.Fen, x.Line, gainerWhite: !f.MoverWhite, lead: f.WeakSan, leads: [.. d.Prefix, x.San]))
                        .Concat(ExplanationFacts.Pins(d.FenBefore, [x.San, .. x.Line])));
                if (facts.Count > 0) lines.Add($"  Concretely, after {alt}: {string.Join("; ", facts)}.");
            }
        }
        return lines;
    }

    /// <summary>
    /// Der Block „Obvious replies to the better move“ (0.974.0): die Züge des Gegners, die auf den ersten Blick gut
    /// aussehen (flache Sicht) und in der tiefen Rechnung klar scheitern — die Frage, die der Leser am Brett zuerst hat
    /// (Auswahl: <see cref="MoveComparisonBestMoveTries"/>). Je Antwort ihr Platz in der flachen Sicht, die Bewertung gegen
    /// die nach der besten Antwort, die Erwiderung des Lesers mit Engine-Linie und geprüfte Fakten: Gabel, Abzugsangriff
    /// (<see cref="ExplanationFacts.DiscoveredAttacks"/>), verlorene Figur (<see cref="ExplanationFacts.HangingCaptures"/>),
    /// Materialbilanz ab der Stellung VOR dem besten Zug. Antworten, die eine Drohung des besten Zuges übergehen
    /// (<see cref="IgnoresThreat"/>, seit 0.999.6), stehen nur noch mit einem Vermerk da.
    /// </summary>
    private static List<string> TryBlock(PairFacts f, IReadOnlyList<MoveComparisonBestMoveTries.Try> tries, string best,
        IReadOnlyList<Threat> threats)
    {
        var main = f.BestReplies.Count > 0 ? Numbered(f.BestFen, [f.BestReplies[0].San]) : null;
        var lines = new List<string>
        {
            $"Obvious replies to the better move {best} — the first thing the reader asks at the board: natural moves a human of "
            + "the opponent's strength would play (Maia), taking the piece that just moved, and moves that look good at first sight; "
            + $"each calculated to depth {f.Depth}, with whether it fails or holds; evaluation from the reader's view, "
            + "the reader's reply with the engine line, checked facts:",
        };
        foreach (var t in tries)
        {
            var reply = Numbered(f.BestFen, [t.San]);
            if (IgnoresThreat(f, threats, t.San, t.Line, t.Eval))
            {
                lines.Add($"- {reply}: ignores the threat to {ThreatText(threats)} — not a real option, do not discuss.");
                continue;
            }
            var notes = new List<string>();
            if (t.Natural is { } n) notes.Add(n.Note);
            if (t.Takes is not null) notes.Add(t.TakesMoved ? t.Takes + ", the piece that just moved" : t.Takes);
            if (t.FirstSight.Length > 0) notes.Add($"looks good at first sight: {t.FirstSight}");
            var sight = notes.Count > 0 ? $" ({string.Join("; ", notes)})" : "";
            var against = main is null ? "" : $", against {f.BestEval ?? "?"} after the opponent's best answer {main}";
            // 1.003.0 (Befund Vereinspartie 260, 23.Sxd7 Txd7: „löst die Fesselung nicht, auf 24.e4 rettet 24...Tc7“): greift die
            // Linie danach eine gefesselte Figur an, ist es mehr als ein Tausch.
            var pins = ExplanationFacts.Pins(f.BestFen, [t.San, .. t.Line]);
            var pinFight = pins.Any(p => p.Contains(" attacks the pinned ", StringComparison.Ordinal));
            var verdict = t.Verdict switch
            {
                MoveComparisonBestMoveTries.Verdict.Holds when pinFight =>
                    " — about as good as the best answer, so it does NOT fail, but it is more than a trade: say in one sentence from the pin facts below what stays pinned, what attacks the pinned piece and which reply saves it",
                MoveComparisonBestMoveTries.Verdict.Fails => " — this reply fails",
                MoveComparisonBestMoveTries.Verdict.Weaker => " — weaker for the opponent than the best answer, but it does not lose; say in half a sentence what it costs",
                _ => t.TakesMoved || t.Takes is not null
                    ? " — about as good as the best answer, so it does NOT fail: just a trade, say so in half a sentence"
                    : " — about as good as the best answer, so it does NOT fail: it holds, say so in half a sentence",
            };
            var engine = t.Line.Count > 0 ? $" The reader's reply, with the engine line: {Numbered(t.FenAfter, t.Line)}." : "";
            lines.Add($"- {reply}{sight}: evaluation from the reader's view {t.Eval}{Level(t.Eval)}{against}{verdict}.{engine}");
            if (t.Line.Count == 0) continue;
            var facts = WithForks(ExplanationFacts.CheckForks(t.FenAfter, t.Line),
                ExplanationFacts.DiscoveredAttacks(t.FenAfter, t.Line)
                    .Concat(ExplanationFacts.FirstMoveAttacks(t.FenAfter, t.Line).Concat(ExplanationFacts.Coverage(t.FenAfter, t.Line)))
                    .Concat(ExplanationFacts.HangingCaptures(f.BestFen, t.Line, leads: [t.San]))
                    .Concat(ExplanationFacts.LineEvents(f.Fen, t.Line, gainerWhite: f.MoverWhite, lead: f.BestSan, leads: [t.San]))
                    .Concat(pins));
            if (facts.Count > 0) lines.Add($"  Concretely, after {best} {reply}: {string.Join("; ", facts)}.");
        }
        return lines;
    }

    /// <summary>Gabel-Fakten voran; „X gives check“ fällt weg, wenn die Gabel desselben Zuges das Schach schon nennt.</summary>
    private static List<string> WithForks(List<string> forks, IEnumerable<string> others)
        => forks.Concat(others.Where(o => !(o.EndsWith(" gives check", StringComparison.Ordinal) && forks.Any(k => k.StartsWith(o + " and ", StringComparison.Ordinal))))).ToList();

    /// <summary>Hält die andere Verteidigung etwa so gut wie die Hauptlinie (höchstens 0,3 Bauern schlechter)? Dann ist sie
    /// keine gescheiterte Verteidigung — die Engine-Linie des Kandidaten war an der Stelle nur eine von mehreren.</summary>
    private static bool HoldsAsWell(string? altEval, string? mainEval)
        => ScoreOf(altEval) is { } a && ScoreOf(mainEval) is { } main && a >= main - 0.3;

    /// <summary>Bewertungstext als Rangwert (Matt ± 1000) zum Vergleichen; <c>null</c> = unlesbar.</summary>
    private static double? ScoreOf(string? evalText)
        => ExplanationFacts.Parse(evalText) is { } e ? (e.Mate is int m ? (m >= 0 ? 1000 - m : -1000 - m) : e.Pawns) : null;

    /// <summary>Die Figuren der Stellung in Worten („White: king g2, queen e3, rooks a1 c3, …“) — Modelle lesen eine FEN
    /// unzuverlässig (Befund Vereinspartie 245: „der Läufer steht in der c-Linie vor dem König“, der König stand auf b8).
    /// Bewusst keine SAN-ähnlichen Kürzel wie „Kb8“: die läse die Zugprüfung im Text als Zug.</summary>
    internal static string? PieceList(string fen)
    {
        if (BoardGeometry.FromFen(fen) is not { } geo) return null;
        string Side(bool white)
        {
            var all = geo.Pieces(white);
            return string.Join(", ", "kqrbnp"
                .Select(t => (Type: t, Squares: all.Where(p => char.ToLowerInvariant(p.Piece) == t).Select(p => p.Square).OrderBy(q => q, StringComparer.Ordinal).ToList()))
                .Where(g => g.Squares.Count > 0)
                .Select(g => $"{ExplanationFacts.PieceName(g.Type)}{(g.Squares.Count > 1 ? "s" : "")} {string.Join(' ', g.Squares)}"));
        }
        return $"White: {Side(true)}. Black: {Side(false)}.";
    }

    private static string Level(string? moverEval)
        => ExplanationFacts.Parse(moverEval) is { } e ? $" ({ExplanationFacts.LevelName(e)})" : "";

    private static string MoveNumber(string fen)
        => fen.Split(' ') is { Length: >= 6 } parts && int.TryParse(parts[5], out var n) ? n.ToString(CultureInfo.InvariantCulture) : "?";

    private static string Numbered(string fen, IReadOnlyList<string> sans) => GameRecapService.Numbered(fen, sans);
}
