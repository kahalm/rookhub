using System.Text.RegularExpressions;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Chessable;
using static RookHub.Api.Services.Repertoires.RepertoireLineSource;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Überträgt den Lernstand der Linien (<see cref="RepertoireCardState"/>) auf ihre Stellungen und eigenen Züge
/// (<see cref="RepertoirePositionState"/>, Issue #7). Je Stellung und Zug zählt der beste Stand der Linien, die sie enthalten.
///
/// <para>Solange der Trainer nur Linien bewertet, läuft das je (Nutzer, Repertoire) nach jedem Training erneut. Ein Stand, dessen
/// Linie es noch gibt, folgt ihr dabei auch nach unten (Fehler → Stufe 1). Ein Stand von einer anderen Linie, die geändert oder
/// gelöscht wurde oder in einem anderen Repertoire steht, bleibt, bis ein besserer kommt: genau der ginge sonst verloren.</para>
/// </summary>
public sealed class RepertoirePositionTakeover(AppDbContext db)
{
    /// <summary>So lange muss das letzte Training her sein: eine laufende Sitzung löst sonst je Linie einen Lauf aus.</summary>
    public static readonly TimeSpan Quiet = TimeSpan.FromHours(1);

    private const int Batch = 1_000;

    /// <summary>Nutzer und Repertoires mit Training seit der letzten Übernahme.</summary>
    public async Task<List<(int UserId, int RepertoireId)>> PendingAsync(DateTime now, CancellationToken ct)
    {
        var trained = await db.RepertoireCardStates.AsNoTracking()
            .Where(c => c.Level > 0 && c.LastReviewedAt != null)
            .GroupBy(c => new { c.UserId, c.RepertoireId })
            .Select(g => new { g.Key.UserId, g.Key.RepertoireId, Last = g.Max(c => c.LastReviewedAt)!.Value }).ToListAsync(ct);
        var taken = await db.RepertoireTrainingPrefs.AsNoTracking().Where(p => p.PositionsTakenOverAt != null)
            .ToDictionaryAsync(p => (p.UserId, p.RepertoireId), p => p.PositionsTakenOverAt!.Value, ct);
        var quiet = now - Quiet;
        return trained.Where(t => t.Last <= quiet && !(taken.TryGetValue((t.UserId, t.RepertoireId), out var at) && t.Last <= at))
            .OrderBy(t => t.Last).Select(t => (t.UserId, t.RepertoireId)).ToList();
    }

    /// <summary>Übernimmt ein Repertoire eines Nutzers; liefert die Zahl der Stellungen mit Stand. Ein zweiter Lauf ändert nichts.</summary>
    public async Task<int> RunAsync(int userId, int repertoireId, DateTime now, CancellationToken ct)
    {
        db.ChangeTracker.Clear();   // Reste eines gescheiterten Laufs davor: der Dienst macht mit demselben Kontext weiter
        var cards = await db.RepertoireCardStates.AsNoTracking()
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId && c.Level > 0 && c.LastReviewedAt != null)
            .ToDictionaryAsync(c => c.CardKey, ct);
        var rep = await db.Repertoires.AsNoTracking().Where(r => r.Id == repertoireId)
            .Select(r => new { r.Color, Pgns = r.Files.OrderBy(f => f.Id).Select(f => f.PgnContent).ToList() }).FirstOrDefaultAsync(ct);
        if (rep == null) return 0;
        var own = (await RepertoireChapterColors.OwnAsync(db, userId, ct)).GetValueOrDefault(repertoireId) ?? [];
        var (best, lines) = Best(ParseRepertoire(repertoireId, string.Empty, string.Empty, shared: false, rep.Pgns), cards, own,
            RepertoireChapterColors.Parse(rep.Color), ct);

        foreach (var chunk in best.Chunk(Batch))
        {
            var hashes = chunk.Select(b => b.Key.KeyHash).Distinct().ToList();
            var known = await db.RepertoirePositionStates.Where(s => s.UserId == userId && hashes.Contains(s.KeyHash))
                .ToDictionaryAsync(s => (s.KeyHash, s.Move), ct);
            foreach (var (key, card) in chunk)
            {
                if (!known.TryGetValue(key, out var state))
                    db.RepertoirePositionStates.Add(state = new RepertoirePositionState { UserId = userId, KeyHash = key.KeyHash, Move = key.Move });
                else if (!(state.FromRepertoireId == repertoireId && lines.Contains(state.FromCardKey)) && !IsBetter(card, state.Level, state.LastReviewedAt))
                    continue;
                state.Level = card.Level;
                state.Reps = card.Reps;
                state.Lapses = card.Lapses;
                state.DueAt = card.DueAt;
                state.LastReviewedAt = card.LastReviewedAt!.Value;
                state.FromRepertoireId = repertoireId;
                state.FromCardKey = card.CardKey;
            }
            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
        }

        // Währenddessen zurückgesetzt? Dann gilt das Zurücksetzen, auch für das eben Geschriebene.
        var left = await db.RepertoireCardStates.Where(c => c.UserId == userId && c.RepertoireId == repertoireId).Select(c => c.CardKey).ToListAsync(ct);
        var gone = lines.Except(left).ToList();
        if (gone.Count > 0) await ForgetAsync(db, userId, repertoireId, gone, ct);

        await MarkTakenOverAsync(userId, repertoireId, now, ct);
        return best.Count;
    }

    /// <summary>Hält den Stand der Übernahme fest. Legt der Trainer die Zeile gleichzeitig an (Unique-Index auf Nutzer und Repertoire),
    /// gilt seine, und der Zeitpunkt kommt dort hinein.</summary>
    private async Task MarkTakenOverAsync(int userId, int repertoireId, DateTime now, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            var pref = await db.RepertoireTrainingPrefs.FirstOrDefaultAsync(p => p.UserId == userId && p.RepertoireId == repertoireId, ct);
            var isNew = pref == null;
            if (pref == null) db.RepertoireTrainingPrefs.Add(pref = new RepertoireTrainingPref { UserId = userId, RepertoireId = repertoireId });
            pref.PositionsTakenOverAt = now;
            try
            {
                await db.SaveChangesAsync(ct);
                return;
            }
            catch (DbUpdateException ex) when (isNew && attempt == 0 && AuthService.IsUniqueViolation(ex)) { }
            finally { db.ChangeTracker.Clear(); }
        }
    }

    /// <summary>Zurücksetzen: vergisst die Stände von diesen Linien (<c>null</c> = allen des Repertoires). Was andere Linien des
    /// Nutzers zu denselben Stellungen wissen, holt der nächste Lauf wieder.</summary>
    public static async Task ForgetAsync(AppDbContext db, int userId, int repertoireId, List<string>? lineKeys, CancellationToken ct)
    {
        var states = db.RepertoirePositionStates.Where(s => s.UserId == userId && s.FromRepertoireId == repertoireId);
        if (lineKeys != null) states = states.Where(s => lineKeys.Contains(s.FromCardKey));
        var prefs = db.RepertoireTrainingPrefs.Where(p => p.UserId == userId && p.PositionsTakenOverAt != null);
        if (db.Database.IsRelational())
        {
            if (await states.ExecuteDeleteAsync(ct) > 0) await prefs.ExecuteUpdateAsync(p => p.SetProperty(x => x.PositionsTakenOverAt, (DateTime?)null), ct);
            return;
        }
        var rows = await states.ToListAsync(ct);
        if (rows.Count == 0) return;
        db.RepertoirePositionStates.RemoveRange(rows);
        foreach (var p in await prefs.ToListAsync(ct)) p.PositionsTakenOverAt = null;
        await db.SaveChangesAsync(ct);
    }

    private static bool IsBetter(RepertoireCardState card, int level, DateTime reviewed) =>
        card.Level > level || card.Level == level && card.LastReviewedAt > reviewed;

    /// <summary>Je Stellung und eigenem Zug die Karte der besten Linie, dazu die Schlüssel der gefundenen Linien. Farbe und Auswahl
    /// der Linien wie im Trainer: Info-Linien fehlen, abgefragt wird die Hauptlinie.</summary>
    internal static (Dictionary<(long KeyHash, string Move), RepertoireCardState> Best, HashSet<string> Lines) Best(IReadOnlyList<RepGame> games,
        IReadOnlyDictionary<string, RepertoireCardState> cards, IReadOnlyDictionary<string, char> own, char? repertoire, CancellationToken ct = default)
    {
        var asked = games.Where(g => !g.IsInfo && g.Moves.Count > 0).ToList();
        var colors = RepertoireChapterColors.Of(
            asked.Select(g => new ParsedSection(g.LineName, g.Chapter, g.StartFen, g.Moves, ChessableColor: g.ChessableColor)), own, repertoire);
        var best = new Dictionary<(long, string), RepertoireCardState>();
        var lines = new HashSet<string>();
        foreach (var game in asked)
        {
            ct.ThrowIfCancellationRequested();
            if (Find(game, cards) is not var (card, sans)) continue;
            lines.Add(card.CardKey);
            foreach (var key in OwnMoves(game.StartFen, sans, colors[game.Chapter.Trim()]))
                if (!best.TryGetValue(key, out var other) || IsBetter(card, other.Level, other.LastReviewedAt!.Value)) best[key] = card;
        }
        return (best, lines);
    }

    /// <summary>Schreibweisen, die erst das Brett auf die von chess.js bringt: „Nf3e5“, „Ngf3“ ohne Not.</summary>
    private static readonly Regex Disambiguated = new("^(?:[KQRBN][a-h1-8]{1,2}|[a-h][1-8])[-x]?[a-h][1-8]", RegexOptions.Compiled);

    /// <summary>Karte der Linie und die Züge, mit denen sie sich nachspielen lässt. Der Umweg über das Brett ist teuer und nur nötig,
    /// wenn der Schlüssel aus dem Text nichts findet und die Schreibweise abweichen kann.</summary>
    private static (RepertoireCardState Card, List<string> Sans)? Find(RepGame game, IReadOnlyDictionary<string, RepertoireCardState> cards)
    {
        var sans = game.Moves.Select(m => m.San).Where(s => !s.Contains('.')).ToList();   // „e.p.“ ist kein Zug
        if (cards.TryGetValue(ChessableTrainedLineService.LineKeyFromSans(sans), out var card)) return (card, sans);
        if (!sans.Any(s => Disambiguated.IsMatch(s))) return null;
        return ChessableTrainedLineService.BoardCanonicalSans(sans, game.StartFen) is { } canonical
            && cards.TryGetValue(ChessableTrainedLineService.LineKeyFromSans(canonical), out card) ? (card, canonical) : null;
    }

    /// <summary>Schlüssel, unter dem der Trainer den Stand dieser Linie führt; <c>null</c> = Info-Linie oder ohne Züge, also nie abgefragt.</summary>
    internal static string? KeyOf(RepGame game)
    {
        var sans = game.Moves.Select(m => m.San).Where(s => !s.Contains('.')).ToList();
        if (game.IsInfo || sans.Count == 0) return null;
        return ChessableTrainedLineService.LineKeyFromSans(
            sans.Any(s => Disambiguated.IsMatch(s)) ? ChessableTrainedLineService.BoardCanonicalSans(sans, game.StartFen) ?? sans : sans);
    }

    /// <summary>Stellung und Zug jedes eigenen Zugs; ein unlesbarer Zug beendet die Linie.</summary>
    private static IEnumerable<(long, string)> OwnMoves(string? startFen, List<string> sans, char color)
    {
        if (BoardFor(startFen) is not { } board) yield break;
        foreach (var san in sans)
        {
            var before = board.Turn == (color == 'w' ? PieceColor.White : PieceColor.Black) ? board.ToFen() : null;
            bool played;
            try { played = board.Move(ChessableTrainedLineService.CanonicalSan(san)); }
            catch { played = false; }
            if (!played) yield break;
            if (before != null) yield return (RepertoirePositionIndexer.HashFen(before), PgnParser.ToUci(board.ExecutedMoves[^1]));
        }
    }
}
