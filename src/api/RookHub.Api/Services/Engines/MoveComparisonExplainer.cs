using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using static RookHub.Api.Services.Engines.MoveComparisonPrompts;
using static RookHub.Api.Services.Engines.MoveComparisonSteps;

namespace RookHub.Api.Services.Engines;

/// <summary>Begründungen eines Zugvergleichs schreiben lassen (aus <see cref="MoveComparisonService"/> herausgezogen,
/// 2026-11-09): je schwächerem Kandidaten zwei bis fünf Sätze, Vereinspartien ab dem Stichtag über Fable, sonst lokal.
/// Protokolliert unter der Kategorie des Dienstes.</summary>
/// <param name="fable">Begründungen der Vereinspartien ab dem Stichtag über Claude Fable (0.911.0); <c>null</c> = nur lokal.</param>
/// <param name="maia">Seit 1.003.0: natürliche Züge für die Fakten (<see cref="MaiaNaturalMoves"/>); <c>null</c> = keine.</param>
internal sealed class MoveComparisonExplainer(IClaudeJsonClient llm, ClubFableExplanations? fable, ILogger<MoveComparisonService> logger,
    MaiaService? maia = null)
{
    /// <summary>Begründungen nur mit einem Modell auf eigener Hardware (über Claude kostete jeder Vergleich Geld).</summary>
    public bool LocalAvailable => llm.IsConfigured && llm.IsLocal;

    /// <summary>Je schwächerem Kandidaten eine Begründung schreiben lassen, dann fertig — auch wenn das Modell keine
    /// brauchbare liefert (sonst stünde der Vergleich für immer auf „wird erklärt").</summary>
    public async Task ExplainAsync(AppDbContext db, MoveComparison c, CancellationToken ct)
    {
        var id = c.Id;
        var system = SystemPrompt(c.Language);
        var natural = fable is null ? null : await MaiaNaturalMoves.ForAsync(db, maia, fable.MaiaMinProbability, c, ct);
        var pairs = WeakerCandidates(c).Select(w => (Line: w, Facts: PairFactsOf(c, w, fable?.Tries, natural))).Where(p => p.Facts is not null).ToList();
        // Vereinspartie ab dem Stichtag: erst Fable (eigener Kontext — der Abfrage-Kontext läuft nicht parallel), Rückfall lokal.
        var useFable = fable != null && await fable.AppliesAsync(db, c, ct);
        var fableTexts = new string?[pairs.Count];
        if (useFable && fable!.External)
        {
            // 1.052.0: über den Watcher (Abo) — solange ein Auftrag offen ist, bleibt der Vergleich „wird erklärt“ und auch das
            // lokale Modell schreibt nicht (es käme sonst der Antwort zuvor).
            var (waiting, external) = await fable.ExternalAsync(db, c, pairs.Select(p => (p.Line, p.Facts!)).ToList(), ct);
            if (waiting) return;
            fableTexts = external;
        }
        else if (useFable)
            for (var i = 0; i < pairs.Count; i++) fableTexts[i] = await fable!.ExplainAsync(db, pairs[i].Facts!, ct);
        using var gate = new SemaphoreSlim(MoveComparisonService.Parallel);
        var texts = await Task.WhenAll(pairs.Select(async (p, i) =>
        {
            if (fableTexts[i] is { } done) return done;
            // Neu angefordert (MoveComparisonService.ReexplainAsync) und Fable liefert nichts: die alte Begründung bleibt —
            // sie durch einen Text des lokalen Modells zu ersetzen, wäre ein Rückschritt.
            if (useFable && p.Line.Explanation != null) return null;
            if (!LocalAvailable) return null;
            await gate.WaitAsync(ct);
            try { return await ExplainPairAsync(p.Facts!, system, ct); }
            finally { gate.Release(); }
        }));
        // Eine vorhandene Begründung geht nur gegen eine neue weg (beim ersten Lauf steht ohnehin keine da).
        for (var i = 0; i < pairs.Count; i++) pairs[i].Line.Explanation = texts[i] ?? pairs[i].Line.Explanation;
        c.Status = MoveComparisonStatus.Done;
        MoveComparisonAttempts.Clear(c);
        if (c.Model is null || texts.Any(t => t != null))
        {
            var model = fableTexts.Any(t => t != null) ? fable!.Model : llm.TranslationModel;
            c.Model = model is { Length: > 80 } m ? m[..80] : model;
        }
        c.UpdatedAt = DateTime.UtcNow;
        c.FinishedAt = c.UpdatedAt;
        // Die Aufträge an den Watcher haben ihren Zweck erfüllt (ein neues Erklären legt neue an).
        db.ClubFableRequests.RemoveRange(await db.ClubFableRequests.Where(r => r.MoveComparisonId == id).ToListAsync(ct));
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Zugvergleich {Id}: {Saved} von {Total} Begruendungen", id, texts.Count(t => t != null), pairs.Count);
    }

    private async Task<string?> ExplainPairAsync(PairFacts facts, string system, CancellationToken ct)
    {
        var prompt = UserPrompt(facts);
        var hint = "IMPORTANT: your previous answer mentioned a move that is not in the lines above. Mention ONLY moves that appear in the lines above.";
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var json = await llm.CompleteJsonAsync("move-comparison", system,
                attempt == 0 ? prompt : prompt + "\n\n" + hint, Schema, 1500, ct);
            var text = TextOf(json);
            if (text is null) continue;
            if (!GameMoveExplanationService.MentionsOnly(text, facts.AllowedMoves()))
            {
                logger.LogInformation("Zugvergleich: Begruendung verworfen (nennt einen fremden Zug): {Text}", text);
                continue;
            }
            // 1.000.1/1.001.1: Deckung („ungedeckt“, „nur von X gedeckt“) und Bauernstruktur am Brett nachgeprüft.
            var (wrong, sole, pawns) = MoveComparisonClaims.Check(text, facts);
            if (wrong.Count > 0 || sole.Count > 0 || pawns.Count > 0)
            {
                logger.LogInformation("Zugvergleich: Begruendung verworfen (am Brett falsch: ungedeckt {Squares}, nur einfach gedeckt {Sole}, Bauernstruktur {Pawns})",
                    string.Join(", ", wrong), string.Join(", ", sole), string.Join(", ", pawns));
                hint = MoveComparisonClaims.Hint(wrong, sole, german: false, pawns);
                continue;
            }
            return text;
        }
        return null;
    }
}
