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
/// <para>Läuft je (Nutzer, Repertoire) nach jedem Training erneut. Was der Trainer selbst je Stellung bewertet hat
/// (<see cref="RepertoirePositionState.FromCardKey"/> leer), bleibt unberührt. Ein Stand, dessen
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
            foreach (var (key, (card, move)) in chunk)
            {
                var isNew = !known.TryGetValue(key, out var state);
                if (state == null)
                    db.RepertoirePositionStates.Add(state = new RepertoirePositionState { UserId = userId, KeyHash = key.KeyHash, Move = key.Move });
                (state.Fen, state.AfterHash) = (move.Fen, move.AfterHash);
                if (!isNew && state.FromCardKey.Length == 0) continue;
                if (!isNew && !(state.FromRepertoireId == repertoireId && lines.Contains(state.FromCardKey)) && !IsBetter(card, state.Level, state.LastReviewedAt))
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
        if (db.Database.IsRelational())
        {
            if (await states.ExecuteDeleteAsync(ct) > 0) await TakeOverAgainAsync(db, userId, ct);
            return;
        }
        var rows = await states.ToListAsync(ct);
        if (rows.Count == 0) return;
        db.RepertoirePositionStates.RemoveRange(rows);
        await db.SaveChangesAsync(ct);
        await TakeOverAgainAsync(db, userId, ct);
    }

    private static async Task TakeOverAgainAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        foreach (var p in await db.RepertoireTrainingPrefs.Where(p => p.UserId == userId && p.PositionsTakenOverAt != null).ToListAsync(ct))
            p.PositionsTakenOverAt = null;
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Zurücksetzen im Trainer: vergisst jede Stellung samt Zug dieser Linien (<c>null</c> = aller), auch was andere Repertoires dazu
    /// beigetragen haben; sonst gälte die Linie gleich wieder als gelernt.</summary>
    public static async Task ResetAsync(AppDbContext db, int userId, int repertoireId, List<string>? lineKeys, CancellationToken ct)
    {
        var any = false;
        await ForEachStateAsync(db, userId, repertoireId, lineKeys, s => { db.RepertoirePositionStates.Remove(s); any = true; }, ct);
        await ForgetAsync(db, userId, repertoireId, lineKeys, ct);
        if (any) await TakeOverAgainAsync(db, userId, ct);
    }

    /// <summary>Ändert die vorhandenen Stände aller Stellungen und eigenen Züge dieser Linien und speichert.</summary>
    public static async Task ForEachStateAsync(AppDbContext db, int userId, int repertoireId, List<string>? lineKeys,
        Action<RepertoirePositionState> change, CancellationToken ct)
    {
        if (!await db.RepertoirePositionStates.AnyAsync(s => s.UserId == userId, ct)) return;
        var rep = await db.Repertoires.AsNoTracking().Where(r => r.Id == repertoireId)
            .Select(r => new { r.Color, Pgns = r.Files.OrderBy(f => f.Id).Select(f => f.PgnContent).ToList() }).FirstOrDefaultAsync(ct);
        if (rep == null) return;
        var own = (await RepertoireChapterColors.OwnAsync(db, userId, ct)).GetValueOrDefault(repertoireId) ?? [];
        var asked = Asked(ParseRepertoire(repertoireId, string.Empty, string.Empty, shared: false, rep.Pgns));
        var colors = Colors(asked, own, RepertoireChapterColors.Parse(rep.Color));
        var keys = lineKeys?.ToHashSet();
        var moves = new HashSet<(long, string)>();
        foreach (var game in asked)
        {
            ct.ThrowIfCancellationRequested();
            if (keys != null && (KeyOf(game) is not { } key || !keys.Contains(key))) continue;
            foreach (var m in OwnMoves(game.StartFen, game.Moves.Select(m => m.San).Where(s => !s.Contains('.')).ToList(), colors[game.Chapter.Trim()]))
                moves.Add((m.KeyHash, m.Move));
        }
        foreach (var chunk in moves.Select(m => m.Item1).Distinct().Chunk(Batch))
        {
            var hashes = chunk.ToList();
            foreach (var state in await db.RepertoirePositionStates.Where(s => s.UserId == userId && hashes.Contains(s.KeyHash)).ToListAsync(ct))
                if (moves.Contains((state.KeyHash, state.Move))) change(state);
            await db.SaveChangesAsync(ct);
        }
    }

    private static List<RepGame> Asked(IReadOnlyList<RepGame> games) => games.Where(g => !g.IsInfo && g.Moves.Count > 0).ToList();

    private static Dictionary<string, char> Colors(List<RepGame> asked, IReadOnlyDictionary<string, char> own, char? repertoire) =>
        RepertoireChapterColors.Of(
            asked.Select(g => new ParsedSection(g.LineName, g.Chapter, g.StartFen, g.Moves, ChessableColor: g.ChessableColor)), own, repertoire);

    /// <summary>Ein eigener Zug: Stellung davor (Schlüssel und Text), Zug in UCI, Stellung danach.</summary>
    internal readonly record struct OwnMove(long KeyHash, string Move, string Fen, long AfterHash);

    private static bool IsBetter(RepertoireCardState card, int level, DateTime reviewed) =>
        card.Level > level || card.Level == level && card.LastReviewedAt > reviewed;

    /// <summary>Je Stellung und eigenem Zug die Karte der besten Linie, dazu die Schlüssel der gefundenen Linien. Farbe und Auswahl
    /// der Linien wie im Trainer: Info-Linien fehlen, abgefragt wird die Hauptlinie.</summary>
    internal static (Dictionary<(long KeyHash, string Move), (RepertoireCardState Card, OwnMove Move)> Best, HashSet<string> Lines) Best(IReadOnlyList<RepGame> games,
        IReadOnlyDictionary<string, RepertoireCardState> cards, IReadOnlyDictionary<string, char> own, char? repertoire, CancellationToken ct = default)
    {
        var asked = Asked(games);
        var colors = Colors(asked, own, repertoire);
        var best = new Dictionary<(long, string), (RepertoireCardState Card, OwnMove Move)>();
        var lines = new HashSet<string>();
        foreach (var game in asked)
        {
            ct.ThrowIfCancellationRequested();
            if (Find(game, cards) is not var (card, sans)) continue;
            lines.Add(card.CardKey);
            foreach (var move in OwnMoves(game.StartFen, sans, colors[game.Chapter.Trim()]))
                if (!best.TryGetValue((move.KeyHash, move.Move), out var other) || IsBetter(card, other.Card.Level, other.Card.LastReviewedAt!.Value))
                    best[(move.KeyHash, move.Move)] = (card, move);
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
    private static IEnumerable<OwnMove> OwnMoves(string? startFen, List<string> sans, char color)
    {
        if (BoardFor(startFen) is not { } board) yield break;
        foreach (var san in sans)
        {
            var before = board.Turn == (color == 'w' ? PieceColor.White : PieceColor.Black) ? board.ToFen() : null;
            bool played;
            try { played = board.Move(ChessableTrainedLineService.CanonicalSan(san)); }
            catch { played = false; }
            if (!played) yield break;
            if (before != null)
                yield return new OwnMove(RepertoirePositionIndexer.HashFen(before), PgnParser.ToUci(board.ExecutedMoves[^1]), RepertoireReach.Key(before),
                    RepertoirePositionIndexer.HashFen(board.ToFen()));
        }
    }
}
