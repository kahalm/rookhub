using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Spaced-Repetition-Scheduling für den Repertoire-Trainer als feste 9-Stufen-Leiter (seit v0.245,
/// ersetzt die SM-2-Variante). Gewertet wird je Stellung und eigenem Zug
/// (<see cref="RepertoirePositionTraining"/>, Issue #7); der Stand der ganzen Linie läuft daneben weiter: richtig gespielt → +1 Stufe,
/// ein Fehler irgendwo in der Linie → zurück auf Stufe 1. Jede Stufe hat ein Intervall, das
/// bestimmt, wann die Linie wieder fällig wird; Intervalle sind pro Nutzer (global) einstellbar und
/// pro Repertoire übersteuerbar. Das Frontend liefert einen stabilen Linien-Schlüssel und ermittelt
/// aus den hier gelieferten Zuständen die fälligen Linien.
/// </summary>
public class RepertoireTrainingService
{
    private readonly AppDbContext _db;
    private readonly RepertoireAnalyzeService? _analyzeCache;
    private readonly RepertoirePositionTraining _positions;

    /// <param name="analyzeCache">Sein Positions-Set trägt die Kapitelfarben — eine neue Festlegung verwirft es.</param>
    public RepertoireTrainingService(AppDbContext db, RepertoireAnalyzeService? analyzeCache = null)
    {
        _db = db;
        _analyzeCache = analyzeCache;
        _positions = new RepertoirePositionTraining(db);
    }

    /// <summary>Eingebaute Standard-Intervalle der 9 Stufen (Vorgabe des Nutzers).</summary>
    public static readonly List<SrLevelDto> DefaultLevels = new()
    {
        new(4, "h"), new(10, "h"), new(24, "h"),
        new(2.5, "d"), new(1, "w"), new(2.5, "w"),
        new(1.5, "mo"), new(3, "mo"), new(6, "mo"),
    };

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    // ===== Konfiguration =====

    public static double HoursOf(SrLevelDto l) => l.Unit switch
    {
        "h" => l.Value,
        "d" => l.Value * 24,
        "w" => l.Value * 24 * 7,
        "mo" => l.Value * 24 * 30,
        _ => l.Value,
    };

    /// <summary>Genau 9 Stufen, jeder Wert &gt; 0 und Einheit gültig.</summary>
    public static bool ValidLevels(List<SrLevelDto>? levels) =>
        levels is { Count: 9 } &&
        levels.All(l => l.Value > 0 && l.Value <= 100_000 && l.Unit is "h" or "d" or "w" or "mo");

    private static List<SrLevelDto>? ParseLevels(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var levels = JsonSerializer.Deserialize<List<SrLevelDto>>(json, JsonOpts);
            return ValidLevels(levels) ? levels : null;
        }
        catch { return null; }
    }

    /// <summary>Effektive Konfiguration eines Repertoires (Override &gt; global &gt; Default) samt
    /// beider Ebenen, damit das Frontend sie bearbeiten kann. Null wenn das Repertoire nicht dem
    /// User gehört.</summary>
    public async Task<SrConfigDto?> GetConfigAsync(int userId, int repertoireId, CancellationToken ct = default)
    {
        // Trainieren erlaubt für Besitzer ODER Empfänger einer Freigabe; die pro-Repertoire-Intervalle
        // (rep.SrIntervalsJson) sind die des Besitzers, die globalen die des trainierenden Users.
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var rep = await _db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId, ct);
        if (rep == null) return null;

        var userLevels = ParseLevels((await GetSettingsAsync(userId, ct))?.IntervalsJson);
        var repLevels = ParseLevels(rep.SrIntervalsJson);

        var effective = repLevels ?? userLevels ?? DefaultLevels;
        var source = repLevels != null ? "repertoire" : userLevels != null ? "user" : "default";
        // Ein Wert, den die Liste nicht (mehr) kennt, gilt als „nichts gewählt“ — das Frontend fällt auf die Vorgabe.
        var pref = await _db.RepertoireTrainingPrefs.AsNoTracking()
            .Where(p => p.UserId == userId && p.RepertoireId == repertoireId)
            .Select(p => new { p.LineOrder, p.ChapterColorsJson, p.SkippedChaptersJson, p.DecisionsJson }).FirstOrDefaultAsync(ct);
        var lineOrder = pref?.LineOrder;
        return new SrConfigDto(effective, userLevels ?? DefaultLevels, repLevels, source)
        {
            // Ein gespeichertes „opponent“ bleibt stehen, auch wenn der Gegner später fehlt — das Frontend fällt dann
            // auf die Vorgabe (HasOpponent sagt ihm, ob der Wert gilt).
            LineOrder = RepertoireLineOrders.IsValid(lineOrder) ? lineOrder : null,
            HasOpponent = RepertoireOpponentDto.Parse(rep.OpponentJson) is not null,
            ChapterColors = ReadChapterColors(pref?.ChapterColorsJson, withAuto: true),
            SkippedChapters = ReadSkippedChapters(pref?.SkippedChaptersJson),
            Decisions = ReadDecisions(pref?.DecisionsJson),
            RepertoireColor = RepertoireChapterColors.Parse(rep.Color)?.ToString(),
        };
    }

    public const int MaxChapterColors = 1000;
    public const int MaxChapterNameLength = 200;

    /// <summary>Kapitel ausdrücklich zurück auf „Automatisch“. Steht als Wert im Konto, statt den Eintrag zu löschen: sonst hielte
    /// ein anderes Gerät seine alte Festlegung für noch nicht hochgeladen und brächte sie zurück.</summary>
    public const string AutoChapterColor = "auto";

    /// <summary>Eigene Kapitelfarben setzen (1.020.2): übergebene Kapitel überschreiben, die übrigen bleiben. null =
    /// kein Lesezugriff (404), false = ungültig (Farbe nicht w/b/auto, Name zu lang, zu viele).</summary>
    public async Task<bool?> SetChapterColorsAsync(int userId, int repertoireId, IReadOnlyDictionary<string, string> colors, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        if (colors.Count > MaxChapterColors
            || colors.Any(kv => kv.Key is null || kv.Key.Length > MaxChapterNameLength || kv.Value is not ("w" or "b" or AutoChapterColor)))
            return false;
        for (var attempt = 0; ; attempt++)
        {
            var pref = await _db.RepertoireTrainingPrefs.FirstOrDefaultAsync(p => p.UserId == userId && p.RepertoireId == repertoireId, ct);
            var merged = ReadChapterColors(pref?.ChapterColorsJson, withAuto: true) ?? new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (k, v) in colors) merged[k] = v;
            if (merged.Count > MaxChapterColors) return false;
            var json = System.Text.Json.JsonSerializer.Serialize(merged);
            if (pref == null)
                _db.RepertoireTrainingPrefs.Add(new RepertoireTrainingPref { UserId = userId, RepertoireId = repertoireId, ChapterColorsJson = json });
            else { pref.ChapterColorsJson = json; pref.UpdatedAt = DateTime.UtcNow; }
            try
            {
                await _db.SaveChangesAsync(ct);
                _analyzeCache?.Invalidate(userId);
                return true;
            }
            catch (DbUpdateException ex) when (pref == null && attempt == 0 && AuthService.IsUniqueViolation(ex)) { _db.ChangeTracker.Clear(); }
        }
    }

    /// <param name="withAuto">Auch <see cref="AutoChapterColor"/> liefern (für den Abgleich mit dem Gerät), sonst nur Farben.</param>
    internal static Dictionary<string, string>? ReadChapterColors(string? json, bool withAuto = false)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var d = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(json);
            return d?.Where(kv => kv.Value is "w" or "b" || withAuto && kv.Value == AutoChapterColor).ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.Ordinal);
        }
        catch (System.Text.Json.JsonException) { return null; }
    }

    /// <summary>Reihenfolge der Linien im Trainer für DIESEN Nutzer und dieses Repertoire setzen (0.996.0) — erlaubt für
    /// Besitzer UND Freigabe-Empfänger, jeder mit eigenem Wert (wie der SR-Fortschritt). Null ohne Lesezugriff bzw. bei
    /// unbekanntem Repertoire, false bei einem Wert außerhalb von <see cref="RepertoireLineOrders.All"/> — und bei
    /// <c>opponent</c> für ein Repertoire ohne gespeicherten Gegner (<see cref="RepertoireLineOrders.IsValidFor"/>).</summary>
    public async Task<bool?> SetLineOrderAsync(int userId, int repertoireId, string? order, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        if (!RepertoireLineOrders.IsValid(order)) return false;
        if (order == RepertoireLineOrders.Opponent)
        {
            var opponentJson = await _db.Repertoires.Where(r => r.Id == repertoireId).Select(r => r.OpponentJson).FirstOrDefaultAsync(ct);
            if (!RepertoireLineOrders.IsValidFor(order, RepertoireOpponentDto.Parse(opponentJson) is not null)) return false;
        }
        await SavePrefAsync(userId, repertoireId, p => p.LineOrder = order!, ct);
        return true;
    }

    /// <summary>Längster Kapitelname, der sich beim Lernen auslassen lässt.</summary>
    public const int MaxSkippedChapterLength = 1000;

    /// <summary>Kapitel, die DIESER Nutzer beim Lernen auslässt; die Liste ersetzt die gespeicherte, leer = alle lernen. null = kein
    /// Lesezugriff (404), false = ungültig (Name fehlt oder zu lang, zu viele).</summary>
    public async Task<bool?> SetSkippedChaptersAsync(int userId, int repertoireId, IReadOnlyCollection<string> chapters, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        if (chapters.Count > MaxChapterColors || chapters.Any(c => c is null || c.Length > MaxSkippedChapterLength)) return false;
        var json = chapters.Count == 0 ? null : JsonSerializer.Serialize(chapters.Distinct(StringComparer.Ordinal));
        await SavePrefAsync(userId, repertoireId, p => p.SkippedChaptersJson = json, ct);
        return true;
    }

    private static List<string>? ReadSkippedChapters(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<List<string>>(json); }
        catch (JsonException) { return null; }
    }

    public const int MaxDecisions = 1000;
    public const int MaxDecisionLines = 5000;
    private const int MaxDecisionKeyLength = 120;

    /// <summary>Entscheidungen DIESES Nutzers zwischen mehreren eigenen Zügen; ersetzt die gespeicherten, leer = keine. null = kein
    /// Lesezugriff (404), false = ungültig (Schlüssel fehlt oder zu lang, kein UCI-Zug, zu viele).</summary>
    public async Task<bool?> SetDecisionsAsync(int userId, int repertoireId, RepertoireDecisionsDto decisions, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        if (decisions.Choices.Count > MaxDecisions || decisions.Lines.Count > MaxDecisionLines
            || decisions.Choices.Any(c => !ValidChoice(c.Key, c.Value))
            || decisions.Lines.Keys.Any(k => k.Length is 0 or > MaxDecisionKeyLength)) return false;
        var json = decisions.Choices.Count + decisions.Lines.Count == 0 ? null : JsonSerializer.Serialize(decisions);
        await SavePrefAsync(userId, repertoireId, p => p.DecisionsJson = json, ct);
        return true;
    }

    /// <summary>Höchstens so viele Züge spielt man nebeneinander aus einer Stellung.</summary>
    private const int MaxChosenMoves = 8;

    /// <summary>Leer (alle lernen) oder ein bis <see cref="MaxChosenMoves"/> UCI-Züge, mit Leerzeichen getrennt.</summary>
    private static bool ValidChoice(string key, string? value) =>
        key.Length is > 0 and <= MaxDecisionKeyLength && value != null
        && (value.Length == 0 || value.Split(' ') is { Length: <= MaxChosenMoves } moves && moves.All(m => m.Length is 4 or 5));

    /// <summary>Alle Entscheidungen des Nutzers je lesbarem Repertoire (für den Gesamtbaum).</summary>
    public async Task<Dictionary<int, RepertoireDecisionsDto>> GetAllDecisionsAsync(int userId, CancellationToken ct = default)
    {
        var readable = RepertoireAccess.ReadableBy(_db, userId).Select(r => r.Id);
        return (await _db.RepertoireTrainingPrefs.AsNoTracking()
                .Where(p => p.UserId == userId && p.DecisionsJson != null && readable.Contains(p.RepertoireId))
                .Select(p => new { p.RepertoireId, p.DecisionsJson }).ToListAsync(ct))
            .Select(p => (p.RepertoireId, Decisions: ReadDecisions(p.DecisionsJson)))
            .Where(p => p.Decisions != null).ToDictionary(p => p.RepertoireId, p => p.Decisions!);
    }

    /// <summary>Entscheidungen einzelner Stellungen setzen oder (<c>null</c>) aufheben, die übrigen bleiben. Rückgabe wie
    /// <see cref="SetDecisionsAsync"/>.</summary>
    public async Task<bool?> PatchDecisionsAsync(int userId, int repertoireId, Dictionary<string, string?> choices, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        if (choices.Count is 0 or > MaxDecisions || choices.Any(c => !ValidChoice(c.Key, c.Value ?? ""))) return false;
        var full = false;
        await SavePrefAsync(userId, repertoireId, p =>
        {
            var decisions = ReadDecisions(p.DecisionsJson) ?? new RepertoireDecisionsDto();
            foreach (var (key, value) in choices)
                if (value == null) decisions.Choices.Remove(key); else decisions.Choices[key] = value;
            full = decisions.Choices.Count > MaxDecisions;
            if (!full) p.DecisionsJson = decisions.Choices.Count + decisions.Lines.Count == 0 ? null : JsonSerializer.Serialize(decisions);
        }, ct);
        return !full;
    }

    private static RepertoireDecisionsDto? ReadDecisions(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<RepertoireDecisionsDto>(json); }
        catch (JsonException) { return null; }
    }

    /// <summary>Eine Einstellung in die Zeile (Nutzer, Repertoire) schreiben. Wettlauf auf dem Unique-Index — zwei Geräte stellen
    /// gleichzeitig um: den verworfenen Insert vergessen, die Zeile des anderen laden und den eigenen Wert hineinschreiben
    /// (der letzte gewinnt).</summary>
    private async Task SavePrefAsync(int userId, int repertoireId, Action<RepertoireTrainingPref> set, CancellationToken ct)
    {
        if (await TrySavePrefAsync(userId, repertoireId, set, ct)) return;
        _db.ChangeTracker.Clear();
        if (!await TrySavePrefAsync(userId, repertoireId, set, ct))
            throw new DbUpdateException("Training preference could not be saved.");
    }

    /// <summary>Lesen und Schreiben unter der Zeilensperre: was ein paralleler Aufruf in dieselbe Zeile schrieb, bleibt.
    /// false = der Insert stieß auf die Zeile eines parallelen Aufrufs.</summary>
    private async Task<bool> TrySavePrefAsync(int userId, int repertoireId, Action<RepertoireTrainingPref> set, CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
            return await WritePrefAsync(await _db.RepertoireTrainingPrefs
                .FirstOrDefaultAsync(p => p.UserId == userId && p.RepertoireId == repertoireId, ct), userId, repertoireId, set, ct);

        return await _db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            _db.ChangeTracker.Clear();
            // READ COMMITTED: fehlt die Zeile noch, sperrte FOR UPDATE sonst die Lücke, und zwei erste Aufrufe verklemmten sich.
            await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            var rows = await _db.RepertoireTrainingPrefs
                .FromSqlInterpolated($"SELECT * FROM RepertoireTrainingPrefs WHERE UserId = {userId} AND RepertoireId = {repertoireId} FOR UPDATE")
                .ToListAsync(ct);
            var saved = await WritePrefAsync(rows.FirstOrDefault(), userId, repertoireId, set, ct);
            if (saved) await tx.CommitAsync(ct);
            return saved;
        });
    }

    private async Task<bool> WritePrefAsync(RepertoireTrainingPref? pref, int userId, int repertoireId, Action<RepertoireTrainingPref> set, CancellationToken ct)
    {
        var isNew = pref == null;
        if (pref == null) _db.RepertoireTrainingPrefs.Add(pref = new RepertoireTrainingPref { UserId = userId, RepertoireId = repertoireId });
        set(pref);
        pref.UpdatedAt = DateTime.UtcNow;
        try { await _db.SaveChangesAsync(ct); return true; }
        catch (DbUpdateException ex) when (isNew && AuthService.IsUniqueViolation(ex)) { return false; }
    }

    /// <summary>Globale Nutzer-Intervalle der 9 Stufen (fällt auf die eingebauten Defaults zurück).</summary>
    public async Task<List<SrLevelDto>> GetUserConfigAsync(int userId, CancellationToken ct = default)
        => ParseLevels((await GetSettingsAsync(userId, ct))?.IntervalsJson) ?? DefaultLevels;

    /// <summary>Setzt die globalen Nutzer-Intervalle (null → löscht die Einstellung = Defaults).
    /// Gibt false zurück, wenn die Stufen ungültig sind.</summary>
    public async Task<bool> SetUserConfigAsync(int userId, List<SrLevelDto>? levels, CancellationToken ct = default)
    {
        var settings = await GetSettingsAsync(userId, ct);
        if (levels == null)
        {
            if (settings != null) { _db.RepertoireSrSettings.Remove(settings); await _db.SaveChangesAsync(ct); }
            return true;
        }
        if (!ValidLevels(levels)) return false;
        var json = JsonSerializer.Serialize(levels, JsonOpts);
        if (settings == null)
        {
            settings = new RepertoireSrSettings { UserId = userId, IntervalsJson = json };
            _db.RepertoireSrSettings.Add(settings);
        }
        else { settings.IntervalsJson = json; settings.UpdatedAt = DateTime.UtcNow; }
        await _db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Setzt den pro-Repertoire-Override (null → löschen = wieder globale Defaults).
    /// Gibt null zurück, wenn das Repertoire nicht dem User gehört, false bei ungültigen Stufen.</summary>
    public async Task<bool?> SetRepertoireConfigAsync(int userId, int repertoireId, List<SrLevelDto>? levels, CancellationToken ct = default)
    {
        var rep = await _db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId && r.UserId == userId, ct);
        if (rep == null) return null;
        if (levels != null && !ValidLevels(levels)) return false;
        rep.SrIntervalsJson = levels == null ? null : JsonSerializer.Serialize(levels, JsonOpts);
        await _db.SaveChangesAsync(ct);
        return true;
    }

    private Task<RepertoireSrSettings?> GetSettingsAsync(int userId, CancellationToken ct) =>
        _db.RepertoireSrSettings.FirstOrDefaultAsync(s => s.UserId == userId, ct);

    // ===== Linien-Zustände + Review =====

    /// <summary>Alle Linien-SR-Zustände des Users für ein eigenes Repertoire; null wenn das
    /// Repertoire nicht existiert / nicht dem User gehört.</summary>
    public async Task<List<LineStateDto>?> GetLineStatesAsync(int userId, int repertoireId, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var lines = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId)
            .Select(c => new LineStateDto(c.CardKey, c.Level, c.Reps, c.Lapses, c.DueAt, c.LastReviewedAt, c.InPool, c.Paused))
            .ToListAsync(ct);
        var positions = await _positions.LineSummaryAsync(userId, repertoireId, ct);
        return positions.Count == 0 ? lines : lines.Select(l => positions.TryGetValue(l.LineKey, out var p)
            ? l with { PositionLevel = p.Level, PositionDueAt = p.DueAt } : l).ToList();
    }

    /// <summary>Lernstand der Stellungen dieses Repertoires; null ohne Lesezugriff.</summary>
    public async Task<List<PositionStateDto>?> GetPositionStatesAsync(int userId, int repertoireId, CancellationToken ct = default) =>
        await CanTrainAsync(userId, repertoireId, ct) ? await _positions.ListAsync(userId, repertoireId, ct) : null;

    /// <summary>Sieht ein anderes eigenes Repertoire diesen Zug vor? null ohne Lesezugriff.</summary>
    public async Task<MoveElsewhereDto?> GetMoveElsewhereAsync(int userId, int repertoireId, string fen, string after, CancellationToken ct = default) =>
        await CanTrainAsync(userId, repertoireId, ct) ? new MoveElsewhereDto(await _positions.ElsewhereAsync(userId, repertoireId, fen, after, ct)) : null;

    /// <summary>Linien, deren Stellungen alle einen Stand haben, nach Stellungen zählen. Fehlt der Linie selbst ein Stand (die Züge sind aus
    /// anderen Linien bekannt), bekommt sie einen und ist im Pool. null ohne Lesezugriff.</summary>
    public async Task<int?> CountByPositionAsync(int userId, int repertoireId, List<string> lineKeys, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var keys = lineKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        if (keys.Count == 0) return 0;
        var cards = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId && keys.Contains(c.CardKey)).ToDictionaryAsync(c => c.CardKey, ct);
        foreach (var key in keys)
        {
            if (!cards.TryGetValue(key, out var card))
                _db.RepertoireCardStates.Add(card = new RepertoireCardState { UserId = userId, RepertoireId = repertoireId, CardKey = key, DueAt = DateTime.UtcNow });
            (card.InPool, card.ByPosition) = (true, true);
        }
        await _db.SaveChangesAsync(ct);
        return keys.Count;
    }

    /// <summary>Bewertet eine geübte Linie (legt den Zustand bei Bedarf an) und plant sie neu.
    /// Null wenn das Repertoire nicht dem User gehört.</summary>
    public async Task<LineStateDto?> ReviewLineAsync(int userId, int repertoireId, LineReviewRequest req, CancellationToken ct = default)
    {
        // Besitzer ODER Empfänger einer Freigabe (eigener Fortschritt); Intervalle wie in GetConfigAsync.
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var rep = await _db.Repertoires.FirstOrDefaultAsync(r => r.Id == repertoireId, ct);
        if (rep == null) return null;

        var settingsJson = (await GetSettingsAsync(userId, ct))?.IntervalsJson;
        var hours = EffectiveHours(rep.SrIntervalsJson, settingsJson);

        var card = await _db.RepertoireCardStates
            .FirstOrDefaultAsync(c => c.UserId == userId && c.RepertoireId == repertoireId && c.CardKey == req.LineKey, ct);
        if (card == null)
        {
            card = new RepertoireCardState { UserId = userId, RepertoireId = repertoireId, CardKey = req.LineKey };
            _db.RepertoireCardStates.Add(card);
        }
        await ApplyAsync(card);

        try { await _db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (AuthService.IsUniqueViolation(ex))
        {
            // Race auf dem Unique-Index der Linie oder einer Stellung: parallelen Insert verwerfen,
            // vorhandene Zeile laden und erneut planen (idempotent).
            _db.ChangeTracker.Clear();
            card = await _db.RepertoireCardStates
                .FirstOrDefaultAsync(c => c.UserId == userId && c.RepertoireId == repertoireId && c.CardKey == req.LineKey, ct);
            if (card == null)   // der Wettlauf ging um eine Stellung, nicht um die Linie
            {
                card = new RepertoireCardState { UserId = userId, RepertoireId = repertoireId, CardKey = req.LineKey };
                _db.RepertoireCardStates.Add(card);
            }
            await ApplyAsync(card);
            await _db.SaveChangesAsync(ct);
        }

        return new LineStateDto(card.CardKey, card.Level, card.Reps, card.Lapses, card.DueAt, card.LastReviewedAt, card.InPool, card.Paused);

        async Task ApplyAsync(RepertoireCardState line)
        {
            var now = DateTime.UtcNow;
            line.InPool = true;   // eine bewertete Linie ist im Pool
            ScheduleLevel(line, req.Correct, hours, now, req.Hinted);
            if (!string.IsNullOrEmpty(req.Label)) line.ExpectedMove = req.Label;
            if (req.Positions is { Count: > 0 } positions)
                line.ByPosition = await _positions.ApplyAsync(userId, repertoireId, positions, hours, now, ct);
        }
    }

    /// <summary>Pausiert/aktiviert einen Satz Linien (Kapitel = dessen Linien-Schlüssel). Legt für
    /// zu pausierende, noch unbekannte Linien einen Zustand an (damit die Pause erhalten bleibt).
    /// Gibt die Anzahl betroffener Linien zurück, null wenn nicht eigenes Repertoire.</summary>
    public async Task<int?> SetPausedAsync(int userId, int repertoireId, List<string> lineKeys, bool paused, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var keys = lineKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        if (keys.Count == 0) return 0;
        var now = DateTime.UtcNow;
        var existing = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId && keys.Contains(c.CardKey))
            .ToListAsync(ct);
        var have = existing.Select(c => c.CardKey).ToHashSet();
        foreach (var c in existing) c.Paused = paused;
        if (paused)
        {
            foreach (var k in keys.Where(k => !have.Contains(k)))
                _db.RepertoireCardStates.Add(new RepertoireCardState
                {
                    UserId = userId, RepertoireId = repertoireId, CardKey = k,
                    Level = 0, InPool = false, Paused = true, DueAt = now,
                });
        }
        await _db.SaveChangesAsync(ct);
        return keys.Count;
    }

    /// <summary>Macht bereits im Pool befindliche Linien sofort fällig (DueAt = jetzt) und hebt eine
    /// etwaige Pause auf. Leere Liste = ganzer Kurs (alle Pool-Zustände). Null wenn nicht eigenes
    /// Repertoire.</summary>
    public async Task<int?> MakeDueAsync(int userId, int repertoireId, List<string> lineKeys, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var keys = lineKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        var q = _db.RepertoireCardStates.Where(c => c.UserId == userId && c.RepertoireId == repertoireId && c.InPool);
        if (keys.Count > 0) q = q.Where(c => keys.Contains(c.CardKey));
        var rows = await q.ToListAsync(ct);
        var now = DateTime.UtcNow;
        foreach (var c in rows) { c.DueAt = now; c.Paused = false; }
        await _db.SaveChangesAsync(ct);
        if (rows.Count > 0)
            await RepertoirePositionTakeover.ForEachStateAsync(_db, userId, repertoireId, rows.Select(c => c.CardKey).ToList(), s => s.DueAt = now, ct);
        return rows.Count;
    }

    /// <summary>Nimmt Linien in den Übungspool auf (Learn/„In Pool aufnehmen") — sofort fällig, Pause
    /// aufgehoben; Stufe bleibt (neue Linie = Stufe 0). Legt fehlende Zustände an. Gibt die Anzahl
    /// betroffener Linien zurück, null wenn nicht eigenes Repertoire.</summary>
    public async Task<int?> PromoteAsync(int userId, int repertoireId, List<string> lineKeys, CancellationToken ct = default, bool learned = false)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var keys = lineKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        if (keys.Count == 0) return 0;
        var now = DateTime.UtcNow;
        var existing = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId && keys.Contains(c.CardKey))
            .ToListAsync(ct);
        var have = existing.Select(c => c.CardKey).ToHashSet();
        foreach (var c in existing)
        {
            // Nochmal gelernt: die Linie läuft schon, ihre Fälligkeit bleibt.
            if (!(learned && c.InPool && !c.Paused)) c.DueAt = now;
            c.InPool = true; c.Paused = false;
            if (learned) c.LastReviewedAt = now;
        }
        foreach (var k in keys.Where(k => !have.Contains(k)))
            _db.RepertoireCardStates.Add(new RepertoireCardState
            {
                UserId = userId, RepertoireId = repertoireId, CardKey = k,
                Level = 0, InPool = true, Paused = false, DueAt = now, LastReviewedAt = learned ? now : null,
            });
        await _db.SaveChangesAsync(ct);
        return keys.Count;
    }

    /// <summary>Geltende Intervalle in Stunden (Index 0 = Stufe 1): Repertoire vor Nutzer vor Vorgabe.</summary>
    internal static double[] EffectiveHours(string? repertoireJson, string? userJson) =>
        (ParseLevels(repertoireJson) ?? ParseLevels(userJson) ?? DefaultLevels).Select(HoursOf).ToArray();

    internal static double HoursAt(int level, double[] hoursByLevel) => hoursByLevel[Math.Clamp(level - 1, 0, hoursByLevel.Length - 1)];

    /// <summary>Fälligkeit aus Stufe und letztem Training; <c>null</c>, solange die Linie nie bewertet wurde.</summary>
    internal static DateTime? DueFromLastReview(RepertoireCardState card, double[] hoursByLevel) =>
        card.Level > 0 ? card.LastReviewedAt?.AddHours(HoursAt(card.Level, hoursByLevel)) : null;

    /// <summary>9-Stufen-Leiter: richtig → +1 Stufe (max 9), falsch → Stufe 1. Fälligkeit aus dem
    /// Intervall der neuen Stufe. <paramref name="hoursByLevel"/> hat 9 Einträge (Index 0 = Stufe 1).</summary>
    internal static void ScheduleLevel(RepertoireCardState card, bool correct, double[] hoursByLevel, DateTime now, bool hinted = false)
    {
        if (correct && hinted) card.Level = Math.Clamp(card.Level, 1, 9);   // mit Tipp: bleibt stehen (kein Vorrücken, kein Fehler)
        else if (correct) { card.Level = Math.Min(Math.Max(card.Level, 0) + 1, 9); card.Reps++; }
        else { card.Level = 1; card.Lapses++; }
        card.DueAt = now.AddHours(HoursAt(card.Level, hoursByLevel));
        card.LastReviewedAt = now;
    }

    /// <summary>Löscht sämtliche Linien-SR-Zustände des Users für dieses Repertoire. Gibt die Anzahl
    /// gelöschter Zeilen zurück, oder null wenn das Repertoire nicht dem User gehört.</summary>
    public async Task<int?> ResetAsync(int userId, int repertoireId, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        await RepertoirePositionTakeover.ResetAsync(_db, userId, repertoireId, null, ct);
        var cards = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId)
            .ToListAsync(ct);
        if (cards.Count == 0) return 0;
        _db.RepertoireCardStates.RemoveRange(cards);
        await _db.SaveChangesAsync(ct);
        return cards.Count;
    }

    /// <summary>Löscht die SR-Zustände des Users NUR für die genannten Linien (Kapitel = alle seine Linien-Schlüssel).
    /// Anders als bei <see cref="MakeDueAsync"/> heißt eine leere Liste hier nie „ganzer Kurs", sondern „nichts" (0) —
    /// ein Aufruf ohne Schlüssel darf keinen Fortschritt löschen. Anzahl gelöschter Zeilen, null ohne Lesezugriff.</summary>
    public async Task<int?> ResetLinesAsync(int userId, int repertoireId, List<string> lineKeys, CancellationToken ct = default)
    {
        if (!await CanTrainAsync(userId, repertoireId, ct)) return null;
        var keys = lineKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        if (keys.Count == 0) return 0;
        await RepertoirePositionTakeover.ResetAsync(_db, userId, repertoireId, keys, ct);
        var cards = await _db.RepertoireCardStates
            .Where(c => c.UserId == userId && c.RepertoireId == repertoireId && keys.Contains(c.CardKey))
            .ToListAsync(ct);
        if (cards.Count == 0) return 0;
        _db.RepertoireCardStates.RemoveRange(cards);
        await _db.SaveChangesAsync(ct);
        return cards.Count;
    }

    /// <summary>Darf der User dieses Repertoire TRAINIEREN? Besitzer ODER Empfänger einer Freigabe.
    /// Der SR-Fortschritt (RepertoireCardState) ist ohnehin pro User — ein geteiltes Repertoire
    /// trainiert der Empfänger mit eigenem Fortschritt. (Das Bearbeiten der pro-Repertoire-Intervalle
    /// bleibt in <see cref="SetRepertoireConfigAsync"/> owner-only.)</summary>
    private Task<bool> CanTrainAsync(int userId, int repertoireId, CancellationToken ct)
        => RepertoireAccess.CanReadAsync(_db, repertoireId, userId, ct);
}
