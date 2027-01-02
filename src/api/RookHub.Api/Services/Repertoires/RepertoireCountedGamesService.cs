using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Partien zählen als Wiederholung“ (Issue #91): was in einer eigenen Partie richtig oder falsch gespielt wurde, ändert den Lernstand der
/// Stellung (<see cref="RepertoirePositionState"/>), als wäre sie zum Zeitpunkt der Partie abgefragt worden. Freiwillig und nur für
/// Partien ab dem Tag des Einschaltens.
///
/// <para>Gewertet wird je eigener Zug, dessen Stellung gelernt ist und in einer nicht pausierten Linie steht. Der gelernte Zug ist richtig: fällig
/// rückt er eine Stufe vor, sonst ändert sich nichts. Ein anderer Zug wirft nur diese Stellung auf Stufe 1, außer er führt in eine Stellung aus
/// einem eigenen Repertoire oder ist unter „Partien prüfen“ ausgeblendet. Wurde die Stellung nach der Partie schon geübt, gilt das.</para>
///
/// <para>Jede Partie zählt einmal und lässt sich zurücknehmen, solange die Stellung seither nicht geübt wurde.</para>
/// </summary>
public class RepertoireCountedGamesService(AppDbContext db, RepertoirePositionIndexer indexer, OnlineGameFetcher online)
{
    /// <summary>So viele Partien je Lauf, die ältesten zuerst; der Rest folgt im nächsten.</summary>
    public const int BatchSize = 100;
    /// <summary>Später nachgetragene Partien zählen höchstens so lange.</summary>
    public const int MaxAgeDays = 90;
    /// <summary>Höchstens so viele gemerkte Partien je Konto; darüber fallen die ältesten weg.</summary>
    public const int MaxKept = 2000;
    public const int PageSize = 20;
    /// <summary>Die Plattformen fragt der Hintergrunddienst je Konto höchstens so oft.</summary>
    public static readonly TimeSpan OnlineEvery = TimeSpan.FromHours(3);
    /// <summary>Ohne Bullet (Abweichungen sind oft Absicht oder Mausfehler) und ohne Fernpartien (dort darf man nachsehen).</summary>
    private static readonly string[] DefaultSpeeds = ["blitz", "rapid", "classical", RepertoireOwnGames.UnknownSpeed];

    private readonly RepertoireOwnGames _games = new(db, online);
    private readonly RepertoirePositionTraining _positions = new(db);
    private readonly RepertoireIndexReadiness _readiness = new(db, indexer);

    /// <inheritdoc cref="RepertoireIndexReadiness.InlineBudget"/>
    public TimeSpan InlineBudget
    {
        get => _readiness.InlineBudget;
        set => _readiness.InlineBudget = value;
    }

    // ─── Einstellung ────────────────────────────────────────────────────

    public async Task<GameCountSettingsDto> GetSettingsAsync(int userId, CancellationToken ct)
    {
        var settings = await db.RepertoireGameCountSettings.AsNoTracking().FirstOrDefaultAsync(s => s.UserId == userId, ct);
        var excluded = Excluded(settings);
        var names = await db.UserProfiles.AsNoTracking().Where(p => p.UserId == userId)
            .Select(p => new { p.LichessUsername, p.ChessComUsername }).FirstOrDefaultAsync(ct);
        return new GameCountSettingsDto
        {
            Enabled = settings?.Enabled == true,
            Since = settings?.Enabled == true ? DateOnly.FromDateTime(settings.Since) : null,
            Speeds = settings is { Speeds.Length: > 0 } ? [.. settings.Speeds.Split(',')] : [.. DefaultSpeeds],
            Online = settings?.Online == true,
            WithoutNames = string.IsNullOrWhiteSpace(names?.LichessUsername) && string.IsNullOrWhiteSpace(names?.ChessComUsername),
            LastRunAt = settings?.LastRunAt,
            Repertoires = (await RepertoiresAsync(userId, ct)).Where(r => r.Reviewed).OrderBy(r => r.Name).ThenBy(r => r.Id)
                .Select(r => new GameCountRepertoireDto { Id = r.Id, Name = r.Name, Counts = !excluded.Contains(r.Id) }).ToList(),
        };
    }

    public async Task<GameCountSettingsDto> SaveSettingsAsync(int userId, GameCountSettingsRequestDto dto, DateTime now, CancellationToken ct)
    {
        if (dto.Speeds.Count == 0) throw new DomainValidationException("Choose at least one speed.") { Code = "invalid_speed" };
        var speeds = RepertoireOwnGames.ParseSpeeds(dto.Speeds);
        var settings = await db.RepertoireGameCountSettings.FirstOrDefaultAsync(s => s.UserId == userId, ct);
        if (settings == null) db.RepertoireGameCountSettings.Add(settings = new RepertoireGameCountSettings { UserId = userId });
        if (dto.Enabled && !settings.Enabled) settings.Since = now.Date;
        // Neue Plattform-Auswahl: nicht erst nach Stunden abrufen.
        if (dto.Online && !settings.Online) settings.LastOnlineAt = null;
        settings.Enabled = dto.Enabled;
        settings.Speeds = string.Join(',', RepertoireOwnGames.Speeds.Where(speeds.Contains));
        settings.Online = dto.Online;
        settings.ExcludedJson = dto.Excluded is { Count: > 0 } ids ? JsonSerializer.Serialize(ids.Distinct().Order()) : null;
        await db.SaveChangesAsync(ct);
        return await GetSettingsAsync(userId, ct);
    }

    private static HashSet<int> Excluded(RepertoireGameCountSettings? settings) =>
        settings?.ExcludedJson is { Length: > 0 } json ? JsonSerializer.Deserialize<HashSet<int>>(json)! : [];

    private sealed record Source(int Id, string Name, bool Reviewed, string? SrIntervalsJson, DateTime UpdatedAt, long Bytes);

    /// <summary>Eigene und trainierte Repertoires. „Wiederholen“ ist bei einem geteilten die Sache des Besitzers, da zählt allein der Lernstand.</summary>
    private async Task<List<Source>> RepertoiresAsync(int userId, CancellationToken ct)
    {
        var rows = await RepertoireAccess.ReadableBy(db, userId).AsNoTracking().Select(r => new
        {
            r.Id, r.Name, r.SrIntervalsJson, r.UpdatedAt, Owned = r.UserId == userId, r.UseForReview,
            Trained = db.RepertoireCardStates.Any(c => c.UserId == userId && c.RepertoireId == r.Id && c.InPool),
            Bytes = r.Files.Sum(f => (long?)f.FileSize) ?? 0,
        }).ToListAsync(ct);
        return rows.Where(r => r.Owned || r.Trained)
            .Select(r => new Source(r.Id, r.Name, r.Trained && (r.UseForReview || !r.Owned), r.SrIntervalsJson, r.UpdatedAt, r.Bytes)).ToList();
    }

    // ─── Lauf ───────────────────────────────────────────────────────────

    /// <summary>Nutzer mit eingeschalteter Wertung, am längsten Wartende zuerst.</summary>
    public Task<List<int>> EnabledUsersAsync(CancellationToken ct) =>
        db.RepertoireGameCountSettings.Where(s => s.Enabled).OrderBy(s => s.LastRunAt).ThenBy(s => s.UserId).Select(s => s.UserId).ToListAsync(ct);

    /// <summary>Wertet die neuen Partien eines Nutzers.</summary>
    /// <param name="askPlatforms">Die Plattformen gleich fragen, auch wenn der letzte Abruf noch nicht lange her ist.</param>
    public async Task<GameCountRunDto> RunAsync(int userId, bool askPlatforms, DateTime now, CancellationToken ct)
    {
        var run = new GameCountRunDto();
        var settings = await db.RepertoireGameCountSettings.FirstOrDefaultAsync(s => s.UserId == userId, ct);
        if (settings is not { Enabled: true }) return run;

        var sources = await RepertoiresAsync(userId, ct);
        // Ohne den vollständigen Vergleich sähe ein Zug aus einem noch fehlenden Repertoire wie ein Fehler aus.
        var fresh = await _readiness.FreshAsync(sources.Select(r => new RepertoireIndexReadiness.Source(r.Id, r.UpdatedAt, r.Bytes)).ToList(), ct);
        run.Pending = sources.Count(r => !fresh.Contains(r.Id));
        if (run.Pending > 0) return run;

        var (games, asked) = await NewGamesAsync(settings, askPlatforms, run, now, ct);
        var excluded = Excluded(settings);
        var intervals = await db.RepertoireSrSettings.AsNoTracking().Where(s => s.UserId == userId).Select(s => s.IntervalsJson).FirstOrDefaultAsync(ct);
        var scope = new Scope(userId, sources.Select(r => r.Id).ToList(),
            sources.Where(r => r.Reviewed && !excluded.Contains(r.Id)).ToDictionary(r => r.Id, r => RepertoireTrainingService.EffectiveHours(r.SrIntervalsJson, intervals)),
            await RepertoireColorFilter.LoadAsync(db, userId, 'w', ct), await RepertoireColorFilter.LoadAsync(db, userId, 'b', ct));
        await _games.LoadPgnAsync(games, ct);
        var played = RepertoireOwnGames.Replay(games, new GameCheckResultDto()).ToDictionary(g => Key(g.Game));
        foreach (var game in games)
        {
            // Nicht lesbare und doppelte Partien werden auch gemerkt, sonst kämen sie in jedem Lauf wieder.
            var row = Row(userId, game, now);
            if (played.TryGetValue(row.GameKey, out var replay)) await CountAsync(scope, replay, row, ct);
            db.RepertoireCountedGames.Add(row);
            await db.SaveChangesAsync(ct);
            if (row.Right + row.Wrong > 0) run.Games++;
        }
        settings.LastRunAt = now;
        if (asked) settings.LastOnlineAt = now;
        await PruneAsync(userId, ct);
        await db.SaveChangesAsync(ct);
        return run;
    }

    private static string Key(RepertoireOwnGames.Game game) =>
        SavedGamePgn.Clip(game.ExternalId is { Length: > 0 } id ? $"{game.Source}#{id}" : $"saved#{game.Id}", 160)!;

    private static RepertoireCountedGame Row(int userId, RepertoireOwnGames.Game game, DateTime now) => new()
    {
        UserId = userId, GameKey = Key(game), SavedGameId = game.Id, Url = SavedGamePgn.Clip(game.Url, 300), White = SavedGamePgn.Clip(game.White, 200),
        Black = SavedGamePgn.Clip(game.Black, 200), Result = SavedGamePgn.Clip(game.Result, 20), Source = SavedGamePgn.Clip(game.Source, 30)!,
        Color = game.Color.ToString(), PlayedAt = game.PlayedAt, CountedAt = now,
    };

    /// <summary>Die noch nicht gewerteten Partien, älteste zuerst, höchstens <see cref="BatchSize"/>.</summary>
    /// <returns>Dazu, ob beide Plattformen geantwortet haben.</returns>
    private async Task<(List<RepertoireOwnGames.Game> Games, bool Asked)> NewGamesAsync(RepertoireGameCountSettings settings, bool askPlatforms,
        GameCountRunDto run, DateTime now, CancellationToken ct)
    {
        var speeds = RepertoireOwnGames.ParseSpeeds([.. settings.Speeds.Split(',')]);
        var oldest = now.Date.AddDays(-MaxAgeDays);
        var from = settings.Since > oldest ? settings.Since : oldest;
        var result = new GameCheckResultDto();
        var games = await _games.SavedAsync(settings.UserId, DateOnly.FromDateTime(from), speeds, result, ct);
        var asked = false;
        if (settings.Online && (askPlatforms || settings.LastOnlineAt is not { } last || now - last >= OnlineEvery))
        {
            // Zwei Tage Überlappung für laufende Partien. Fernpartien tragen den Tag ihres Beginns, da hilft nur der ganze Zeitraum.
            var since = settings.LastOnlineAt is { } at && !speeds.Contains("daily") && at.Date.AddDays(-2) > from ? at.Date.AddDays(-2) : from;
            games = await _games.WithOnlineAsync(games, settings.UserId, DateOnly.FromDateTime(since), speeds, result, ct);
            run.Online = result.Online;
            asked = result.Online.All(o => o.Status is "ok" or "noName" or "notFound") && !result.Online.Any(o => o.Truncated);
        }
        var known = (await db.RepertoireCountedGames.Where(g => g.UserId == settings.UserId).Select(g => g.GameKey).ToListAsync(ct))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        // Der Tag einer Turnierpartie kann in der Zukunft liegen: sie zählt, wenn er da ist.
        return (games.Where(g => g.PlayedAt <= now).OrderBy(g => g.PlayedAt).ThenBy(g => g.Id).Where(g => known.Add(Key(g))).Take(BatchSize).ToList(), asked);
    }

    /// <param name="All">Jedes eigene oder trainierte Repertoire: ein Zug daraus ist nie ein Fehler.</param>
    /// <param name="Hours">Repertoires, deren Lernstand Partien ändern, mit ihren Intervallen.</param>
    private sealed record Scope(int UserId, List<int> All, Dictionary<int, double[]> Hours, RepertoireColorFilter White, RepertoireColorFilter Black);

    /// <summary>Vergleicht eine Partie mit dem Lernstand und ändert ihn; speichern muss der Aufrufer.</summary>
    private async Task CountAsync(Scope scope, RepertoireOwnGames.Played game, RepertoireCountedGame row, CancellationToken ct)
    {
        var color = game.Game.Color;
        var filter = color == 'w' ? scope.White : scope.Black;
        var own = Enumerable.Range(0, game.Hashes.Length).Where(i => i % 2 == (color == 'w' ? 0 : 1))
            .Select(i => (Index: i, Before: i == 0 ? RepertoirePositionTraining.StartHash : game.Hashes[i - 1], After: game.Hashes[i])).ToList();
        var hashes = own.Select(m => m.Before).Distinct().ToList();
        var training = await _positions.InTrainingAsync(scope.UserId, hashes, scope.Hours.Keys, color, filter, ct);
        if (training.Count == 0) return;
        var states = (await db.RepertoirePositionStates.Where(s => s.UserId == scope.UserId && hashes.Contains(s.KeyHash)).ToListAsync(ct))
            .Where(s => training.ContainsKey((s.KeyHash, s.Move))).ToLookup(s => s.KeyHash);

        // Dieselbe Stellung kann in einer Partie mehrmals vorkommen: ein Fehler zählt vor einem richtigen Zug.
        var played = own.Where(m => states.Contains(m.Before))
            .Select(m => (Move: m, Learned: states[m.Before].FirstOrDefault(s => s.AfterHash == m.After))).ToList();
        var others = played.Where(p => p.Learned == null).ToList();
        var mistakes = new Dictionary<long, (int Index, string San)>();
        if (others.Count > 0)
        {
            var known = await _positions.KnownAsync(others.Select(p => p.Move.After).Distinct().ToList(), scope.All, filter, ct);
            var hidden = (await db.RepertoireGameCheckHides.AsNoTracking()
                .Where(h => h.UserId == scope.UserId && h.Color == row.Color && hashes.Contains(h.KeyHash))
                .Select(h => new { h.KeyHash, h.Uci }).ToListAsync(ct)).Select(h => (h.KeyHash, h.Uci)).ToHashSet();
            foreach (var (move, _) in others.Where(p => !known.Contains(p.Move.After)))
            {
                var uci = RepertoireOwnGames.Successors(RepertoireOwnGames.BoardAt(game.Sans, move.Index)).First(s => s.Hash == move.After).Uci;
                if (!hidden.Contains((move.Before, uci))) mistakes.TryAdd(move.Before, (move.Index, game.Sans[move.Index]));
            }
        }

        var changes = new List<Change>();
        foreach (var (before, mistake) in mistakes)
        {
            row.Wrong++;
            var learned = states[before].OrderBy(s => s.Move, StringComparer.Ordinal).ToList();
            var names = RepertoireOwnGames.Successors(RepertoireOwnGames.BoardAt(game.Sans, mistake.Index));
            foreach (var state in learned)
                Change(state, false, mistake.Index, mistake.San, names.FirstOrDefault(n => n.Uci == state.Move)?.San ?? state.Move);
        }
        foreach (var right in played.Where(p => p.Learned != null && !mistakes.ContainsKey(p.Move.Before)).DistinctBy(p => p.Move.Before))
        {
            row.Right++;
            if (right.Learned!.DueAt <= game.Game.PlayedAt) Change(right.Learned, true, right.Move.Index, game.Sans[right.Move.Index], null);
        }
        if (changes.Count > 0) row.ChangesJson = JsonSerializer.Serialize(changes.OrderBy(c => c.Ply));

        void Change(RepertoirePositionState state, bool right, int index, string san, string? expected)
        {
            // Seit der Partie geübt: das ist der jüngere Stand.
            if (state.LastReviewedAt >= game.Game.PlayedAt) return;
            var from = Stand.Of(state);
            state.Level = right ? Math.Min(state.Level + 1, 9) : 1;
            if (right) state.Reps++; else state.Lapses++;
            state.LastReviewedAt = game.Game.PlayedAt;
            state.DueAt = game.Game.PlayedAt.AddHours(RepertoireTrainingService.HoursAt(state.Level, scope.Hours[training[(state.KeyHash, state.Move)]]));
            state.FromCardKey = string.Empty;   // wie im Trainer bewertet: die Übernahme aus den Linien fasst den Stand nicht mehr an
            changes.Add(new Change(index + 1, san, expected, right, state.KeyHash, state.Move, from, Stand.Of(state)));
        }
    }

    private async Task PruneAsync(int userId, CancellationToken ct)
    {
        var rows = db.RepertoireCountedGames.Where(g => g.UserId == userId);
        var over = await rows.CountAsync(ct) - MaxKept;
        if (over > 0) db.RepertoireCountedGames.RemoveRange(await rows.OrderBy(g => g.PlayedAt).ThenBy(g => g.Id).Take(over).ToListAsync(ct));
    }

    // ─── Anzeige und Rücknahme ──────────────────────────────────────────

    private sealed record Change(int Ply, string San, string? Expected, bool Right, long KeyHash, string Move, Stand Before, Stand After);

    private sealed record Stand(int Level, DateTime DueAt, DateTime LastReviewedAt, int Reps, int Lapses, string FromCardKey)
    {
        public static Stand Of(RepertoirePositionState s) => new(s.Level, s.DueAt, s.LastReviewedAt, s.Reps, s.Lapses, s.FromCardKey);

        /// <summary>Die Datenbank kürzt Zeiten auf Mikrosekunden.</summary>
        public bool Is(RepertoirePositionState s) => s.Level == Level && Close(s.DueAt, DueAt) && Close(s.LastReviewedAt, LastReviewedAt);

        public void Write(RepertoirePositionState s) =>
            (s.Level, s.DueAt, s.LastReviewedAt, s.Reps, s.Lapses, s.FromCardKey) = (Level, DueAt, LastReviewedAt, Reps, Lapses, FromCardKey);

        private static bool Close(DateTime a, DateTime b) => Math.Abs(a.Ticks - b.Ticks) < TimeSpan.TicksPerMillisecond;
    }

    private static List<Change> Changes(RepertoireCountedGame row) =>
        row.ChangesJson is { Length: > 0 } json ? JsonSerializer.Deserialize<List<Change>>(json)! : [];

    /// <summary>Gewertete Partien, die jüngste zuerst; ohne die, in denen keine gelernte Stellung vorkam.</summary>
    public async Task<CountedGamesDto> ListAsync(int userId, int skip, CancellationToken ct)
    {
        var games = db.RepertoireCountedGames.AsNoTracking().Where(g => g.UserId == userId && g.Right + g.Wrong > 0);
        var rows = await games.OrderByDescending(g => g.PlayedAt).ThenByDescending(g => g.Id).Skip(Math.Max(0, skip)).Take(PageSize).ToListAsync(ct);
        return new CountedGamesDto { Total = await games.CountAsync(ct), Games = await DtosAsync(rows, ct) };
    }

    private async Task<List<CountedGameDto>> DtosAsync(List<RepertoireCountedGame> rows, CancellationToken ct)
    {
        var ids = rows.Where(r => r.SavedGameId != null).Select(r => r.SavedGameId!.Value).ToList();
        var saved = (await db.SavedGames.Where(g => ids.Contains(g.Id)).Select(g => g.Id).ToListAsync(ct)).ToHashSet();
        return rows.Select(r => new CountedGameDto
        {
            Id = r.Id, GameId = r.SavedGameId is { } id && saved.Contains(id) ? id : null, Url = r.Url, White = r.White, Black = r.Black, Result = r.Result,
            Color = r.Color, PlayedAt = r.PlayedAt, Counted = r.Counted, Right = r.Right, Wrong = r.Wrong,
            Moves = Changes(r).Select(c => new CountedMoveDto
            {
                Ply = c.Ply, San = c.San, Expected = c.Expected, Right = c.Right, LevelBefore = c.Before.Level, LevelAfter = c.After.Level, DueAt = c.After.DueAt,
            }).ToList(),
        }).ToList();
    }

    /// <summary>„Nicht werten“ stellt den Stand von vor der Partie her, „Doch werten“ den danach. Eine seither geübte Stellung bleibt, wie sie ist.</summary>
    public async Task<CountedGameDto> SetCountedAsync(int userId, int id, bool counted, CancellationToken ct)
    {
        var row = await db.RepertoireCountedGames.FirstOrDefaultAsync(g => g.Id == id && g.UserId == userId, ct)
            ?? throw new NotFoundException("Game not found.");
        var kept = 0;
        if (row.Counted != counted)
        {
            var changes = Changes(row);
            var hashes = changes.Select(c => c.KeyHash).Distinct().ToList();
            var states = await db.RepertoirePositionStates.Where(s => s.UserId == userId && hashes.Contains(s.KeyHash)).ToDictionaryAsync(s => (s.KeyHash, s.Move), ct);
            foreach (var change in changes)
            {
                var (from, to) = counted ? (change.Before, change.After) : (change.After, change.Before);
                if (states.TryGetValue((change.KeyHash, change.Move), out var state) && from.Is(state)) to.Write(state);
                else kept++;
            }
            row.Counted = counted;
            await db.SaveChangesAsync(ct);
        }
        var dto = (await DtosAsync([row], ct))[0];
        dto.Kept = kept;
        return dto;
    }
}
