using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Serverseitige Repertoire-Analyse fuer die Browser-Extension. Statt das vollstaendige PGN
/// an den Client zu schicken, sendet der Client die Zugliste der aktuell betrachteten Partie
/// und der Server vergleicht sie gegen ein gecachtes, normalisiertes Positions-Set des Users.
///
/// Transpositions: das Set enthaelt alle in der Repertoire-PGN erreichbaren Stellungen (Varianten inklusive) als
/// Stellungsschluessel <see cref="RepertoireReach.Key"/> (Brett + Seite + Rochaderechte, ohne en-passant, seit 1.050.0). Damit erkennen
/// wir Zugumstellungen, die dieselbe Zielstellung ueber eine andere Reihenfolge erreichen.
///
/// <para><b>Farbe</b>: je Stellung steht dabei, aus Linien welcher Trainingsfarbe sie stammt (<see cref="LineColors"/>, eigene
/// Festlegung, Farbe des Repertoires oder [ChessableColor]; anders als im Trainer wird nicht geraten, ohne feste Farbe zählt das Kapitel für beide). Ist bekannt, welche Seite der Nutzer in der Partie hatte, zählen nur Linien dieser
/// Farbe: ein Zug aus dem Schwarz-Repertoire macht in einer Weißpartie keine Abweichung ungeschehen. Sonst zählen beide.</para>
///
/// Cache: per User + RepertoireKind, 15 min absolute / 5 min sliding TTL. Invalidiert von
/// <see cref="RepertoireService"/> bei Upload/Delete/Update-Operationen.
///
/// <para><b>Deckel</b> (Codereview 2026-09-29, N8-005): Der Neuaufbau liest alle markierten PGNs des Kontos und spielt
/// jeden Halbzug nach — vorher verwarf JEDE Anfrage mit <c>refresh</c> den Cache, parallele Anfragen bauten dasselbe Set
/// mehrfach gleichzeitig, und der Cache hatte keine Größengrenze. Jetzt: <c>refresh</c> baut höchstens einmal je Konto
/// und <see cref="RefreshCooldown"/> neu (sonst gilt der Cache); je Konto läuft höchstens EIN Neuaufbau, weitere Anfragen
/// warten darauf und lesen dann den Cache; im ganzen Prozess laufen höchstens <see cref="PositionSetBuildGate"/>-viele
/// Neuaufbauten gleichzeitig, große (<see cref="SmallBuildUnits"/>) nie auf allen Plätzen (sonst
/// <see cref="PositionSetBusyException"/>); ein Set liest höchstens
/// <see cref="MaxPgnBytesPerSet"/> PGN, und ein KONTO hält über alle Arten zusammen höchstens
/// <see cref="MaxPositionsPerAccount"/> Stellungen (darüber: Teil-Set, <c>RepertoireTruncated</c> in der Antwort);
/// der Cache ist ein eigener (<see cref="CacheServiceKey"/>) mit <see cref="CacheSizeLimit"/> Stellungen, und ein Set,
/// das er abweist, wird nach einer Verdichtung erneut eingestellt (<see cref="Put"/>).</para>
///
/// Der PGN-Parser liegt seit 0.499.6 in <see cref="PgnMoveTree"/> — er stand hier und in
/// <see cref="RepertoireLineSource"/> als wörtliche Kopie.
/// </summary>
public class RepertoireAnalyzeService
{
    /// <summary>DI-Schlüssel des eigenen Caches mit Größengrenze (Program.cs). Der allgemeine <see cref="IMemoryCache"/>
    /// hat keine: dort eine Grenze zu setzen hieße, jedem anderen Eintrag im Prozess eine Größe zu geben.</summary>
    public const string CacheServiceKey = "repertoire-position-sets";
    /// <summary>Größengrenze des eigenen Caches in Stellungen (Size eines Eintrags = Stellungen seines Sets). Gemessen
    /// rund 190 Byte je Stellung — 2 Mio. sind knapp 400 MB, vier volle Konten.</summary>
    public const long CacheSizeLimit = 2_000_000;
    /// <summary>Höchstens so viele Stellungen je KONTO, über alle Arten zusammen (rund 95 MB und 10 s Aufbau bei dichtem
    /// PGN): ein Set bekommt, was die gecachten Sets der anderen Arten des Kontos übrig lassen, darüber bleibt es ein
    /// Teil-Set. Ein Viertel des Caches — ein Konto allein kann ihn so nicht so weit füllen, dass er sein eigenes Set
    /// abweist. Ein großes echtes Repertoire hat einige zehntausend.</summary>
    public const int MaxPositionsPerAccount = 500_000;
    /// <summary>Höchstens so viel PGN je Set, gemessen an <see cref="RepertoireFile.FileSize"/> (Bytes, in jedem
    /// Schreibweg gepflegt und nie kleiner als die Zeichenzahl — die Texte bleiben dafür in der Datenbank). Summe der
    /// Dateien in Id-Reihenfolge; eine Datei, die nicht mehr passt, bleibt draußen. Ohne Deckel lud ein Neuaufbau bis
    /// 500 × 1000 × 10 MB; mit Abstand über 16 MB, weil Chessable-Importe ohne Grenze an eine Datei anhängen und
    /// Kommentare mehrsprachig tragen. Gelesen wird in Portionen (<see cref="PgnBatchBytes"/>), nicht alles auf einmal.</summary>
    public const long MaxPgnBytesPerSet = 64L * 1024 * 1024;
    /// <summary>So viel PGN holt eine Abfrage höchstens auf einmal (eine größere Datei kommt allein); ist das Konto beim
    /// Stellungsdeckel angekommen, bleiben die übrigen Portionen in der Datenbank.</summary>
    public const long PgnBatchBytes = 16L * 1024 * 1024;
    /// <summary><c>refresh</c> baut je Konto höchstens einmal in diesem Zeitraum neu; der Knopf „Aktualisieren" der
    /// Erweiterung braucht nicht mehr — Upload, Löschen und Ändern verwerfen den Cache ohnehin.</summary>
    public static readonly TimeSpan RefreshCooldown = TimeSpan.FromMinutes(1);
    /// <summary>Die Pause bis zum nächsten <c>refresh</c> dauert mindestens so viele Mal so lange wie der Aufbau selbst: ein Konto
    /// hält den Platz für große Aufbauten so höchstens ein Sechstel der Zeit. Gezählt wird ab dem Ende des Aufbaus.</summary>
    public const int RefreshPauseFactor = 5;
    /// <summary>Bis hierhin ist ein Aufbau „klein“ (Einheiten von <see cref="ReplayBudget"/>, rund 3500 Linien zu 28 Halbzügen; ein
    /// bis zwei Sekunden). Gezählt wird nach dem Zerlegen des PGN, vor dem Nachspielen; darüber beginnt der Aufbau auf dem Platz für
    /// große neu — verworfen statt angehalten, damit Wartende keinen Speicher halten. Beim nächsten Mal geht das Set gleich dorthin.</summary>
    public const long SmallBuildUnits = 100_000;
    /// <summary>Mehr PGN als das ist auch ohne Nachspielen groß (Lesen und Zerlegen).</summary>
    public const long SmallBuildBytes = 8L * 1024 * 1024;

    private readonly AppDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly ILogger<RepertoireAnalyzeService>? _logger;
    private readonly PositionSetBuildGate _buildGate;

    /// <summary>Sperren und gecachte Arten je Konto — am Cache-Objekt aufgehängt, damit sie genau so weit geteilt sind
    /// wie der Cache selbst (in der API ein Singleton, in Tests je Test ein eigener).</summary>
    private sealed class CacheBook
    {
        public readonly ConcurrentDictionary<int, SemaphoreSlim> Gates = new();
        /// <summary>Welche Arten ein Konto je in den Cache gestellt hat — auch Zahlen außerhalb von
        /// <see cref="RepertoireKind"/> (der Enum-Konverter nimmt sie an). Aufgeräumt wird beim Nachsehen.</summary>
        public readonly ConcurrentDictionary<int, ConcurrentDictionary<int, byte>> Kinds = new();
        /// <summary>Sets, deren letzter Aufbau groß war (<see cref="SmallBuildUnits"/>).</summary>
        public readonly ConcurrentDictionary<(int UserId, RepertoireKind Kind), byte> Large = new();
    }

    private static readonly ConditionalWeakTable<IMemoryCache, CacheBook> Books = new();

    private CacheBook Book => Books.GetValue(_cache, _ => new CacheBook());

    public RepertoireAnalyzeService(AppDbContext db, [FromKeyedServices(CacheServiceKey)] IMemoryCache cache,
        ILogger<RepertoireAnalyzeService>? logger = null, PositionSetBuildGate? buildGate = null)
    {
        _db = db;
        _cache = cache;
        _logger = logger;
        _buildGate = buildGate ?? PositionSetBuildGate.Shared;
    }

    /// <summary>Wie viele Sets DIESE Instanz (= eine Anfrage) gebaut hat — für Tests.</summary>
    internal int SetsBuilt { get; private set; }

    /// <summary>Stellungsdeckel je Konto (<see cref="MaxPositionsPerAccount"/>) — Tests setzen ihn klein.</summary>
    internal int PositionsPerAccount { get; init; } = MaxPositionsPerAccount;

    /// <summary>Grenze kleiner Aufbauten (<see cref="SmallBuildUnits"/>) — Tests setzen sie klein.</summary>
    internal long SmallUnits { get; init; } = SmallBuildUnits;

    /// <summary>Läuft, sobald ein Aufbau seinen Platz hat (<c>true</c> = großer) — nur Tests setzen es.</summary>
    internal Func<bool, Task>? BuildEntered { get; init; }

    private static string CacheKey(int userId, RepertoireKind kind) =>
        $"ext:posset:{userId}:{(int)kind}";

    private static string RefreshKey(int userId) => $"ext:posset:refresh:{userId}";

    /// <summary>Cache-Eintrag eines Users invalidieren (z. B. nach PGN-Upload/-Delete) — alle Arten, auch die außerhalb
    /// von <see cref="RepertoireKind"/>, die das Konto gecacht hat.</summary>
    public void Invalidate(int userId)
    {
        CacheGenerations.Invalidated(_cache, userId);
        foreach (var k in Enum.GetValues<RepertoireKind>())
            _cache.Remove(CacheKey(userId, k));
        if (Book.Kinds.TryGetValue(userId, out var kinds))
            foreach (var k in kinds.Keys)
                _cache.Remove(CacheKey(userId, (RepertoireKind)k));
    }

    public async Task<AnalyzeGameResponseDto> AnalyzeAsync(int userId, AnalyzeGameRequestDto dto)
    {
        var color = await OwnColorAsync(userId, dto);
        var set = await GetPositionSetAsync(userId, dto.Kind, dto.Refresh);

        var response = new AnalyzeGameResponseDto
        {
            RepertoireFileCount = set.FileCount,
            RepertoireTruncated = set.Truncated,
            // Leerzustand (1.179.0): ohne markierte Datei dieser Art kann nichts geprüft werden — erkennbar statt stumm.
            Code = set.FileCount == 0 ? AnalyzeGameResponseDto.CodeNoRepertoire
                // Ein gekapptes Set weiß nicht, ob die Farbe fehlt oder nur nicht mehr gelesen wurde.
                : set.Truncated || set.HasLinesOf(color) ? null : AnalyzeGameResponseDto.CodeNoRepertoireForColor,
        };

        if (dto.Moves.Count == 0) return response;

        // Walk the game with Gera.Chess, collect per-ply in-rep flags.
        var board = new ChessBoard();
        // Tiefer als PgnMoveTree.MaxLinePlies reicht auch keine Repertoire-Linie: dahinter gibt es nichts zu vergleichen.
        var plies = Math.Min(dto.Moves.Count, PgnMoveTree.MaxLinePlies);
        var inRep = new List<bool>(plies);
        for (int i = 0; i < plies; i++)
        {
            var san = dto.Moves[i];
            bool moved;
            try { moved = board.Move(san); }
            catch { moved = false; }
            if (!moved)
            {
                response.IllegalMoveAt = i;
                break;
            }
            inRep.Add(set.Contains(PositionKey(board.ToFen()), color));
        }

        // Keine Linie der gespielten Farbe (auch, weil ein gekapptes Set sie nicht mehr gelesen hat): es gibt nichts zu
        // vergleichen — sonst wäre schon Zug 1 eine Abweichung.
        if (set.FileCount > 0 && !set.HasLinesOf(color)) return response;

        // Last in-repertoire ply (transposition-aware: gaps are temporary excursions).
        int lastIn = -1;
        for (int i = inRep.Count - 1; i >= 0; i--)
            if (inRep[i]) { lastIn = i; break; }

        int deviation = -1;
        for (int i = 0; i < inRep.Count; i++)
        {
            if (inRep[i]) response.InRepertoire.Add(i);
            else if (i <= lastIn) response.Gaps.Add(i);
            else if (deviation == -1) deviation = i;
        }
        response.Deviation = deviation;

        if (deviation >= 0)
        {
            var before = BoardBeforeMove(dto.Moves, deviation);
            response.FenBeforeDeviation = before.ToFen();
            response.Reason = ReasonOf(set, before, color);
        }
        return response;
    }

    /// <summary>Warum endet der Vergleich hier? <paramref name="before"/> ist die Stellung vor der Abweichung, also immer eine des
    /// Repertoires. <c>null</c> = nicht zu sagen: gar kein Repertoire, nur ein Teil-Set (der Folgezug kann fehlen), oder es ginge
    /// weiter und die Farbe des Nutzers ist unbekannt.</summary>
    private static string? ReasonOf(CachedPositionSet set, ChessBoard before, LineColors color)
    {
        if (set.FileCount == 0 || set.Truncated) return null;
        if (!Continues(set, before, color)) return AnalyzeGameResponseDto.ReasonRepertoireEnd;
        if (color == LineColors.Both) return null;
        var toMove = before.Turn == PieceColor.White ? LineColors.White : LineColors.Black;
        return toMove == color ? AnalyzeGameResponseDto.ReasonOwnDeviation : AnalyzeGameResponseDto.ReasonOpponentDeviation;
    }

    /// <summary>Führt ein legaler Zug wieder in eine Stellung des Repertoires? Geprüft wird die Zielstellung, nicht der Zug: so zählt
    /// auch eine Fortsetzung, die das Repertoire nur über eine andere Zugfolge kennt.</summary>
    private static bool Continues(CachedPositionSet set, ChessBoard board, LineColors color)
    {
        foreach (var move in board.Moves(generateSan: false))
        {
            if (!board.Move(move)) continue;
            var known = set.Contains(PositionKey(board.ToFen()), color);
            board.Cancel();
            if (known) return true;
        }
        return false;
    }

    /// <summary>Welche Farbe hatte der Nutzer in der Partie? Spielernamen gegen seinen Namen auf der Plattform, wie bei gespeicherten
    /// Partien. Ohne Namen, ohne bekannte Plattform und ohne EINDEUTIGEN Treffer: beide.</summary>
    private async Task<LineColors> OwnColorAsync(int userId, AnalyzeGameRequestDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.White) && string.IsNullOrWhiteSpace(dto.Black)) return LineColors.Both;
        if (string.Equals(dto.White?.Trim(), dto.Black?.Trim(), StringComparison.OrdinalIgnoreCase)) return LineColors.Both;
        var source = SavedGameService.NormalizeSource(dto.Source);
        if (source is not ("chess.com" or "lichess")) return LineColors.Both;
        var names = await _db.UserProfiles.AsNoTracking().Where(p => p.UserId == userId)
            .Select(p => new { p.LichessUsername, p.ChessComUsername }).FirstOrDefaultAsync();
        return ColorOf(SavedGameSharing.SideByName(source, dto.White, dto.Black, names?.LichessUsername, names?.ChessComUsername));
    }

    private static LineColors ColorOf(string? side) => side switch
    {
        "white" => LineColors.White,
        "black" => LineColors.Black,
        _ => LineColors.Both,
    };

    /// <summary>
    /// „Buchzüge" einer Partie für den Partie-Rückblick (seit 0.522.0): die Halbzüge, deren Stellung DANACH in einem
    /// Repertoire des Nutzers steht, das er für die Erweiterung markiert hat (<c>UseForExtension</c>) — über ALLE
    /// Repertoire-Arten, mit Zugumstellungen. Gezählt wird wie in <see cref="AnalyzeAsync"/>: Buch sind die
    /// Repertoire-Züge VOR der Abweichung (dem ersten Zug nach dem letzten Repertoire-Zug); ein Zwischenzug, der das
    /// Repertoire kurz verlässt, ist selbst kein Buchzug.
    /// </summary>
    /// <param name="fensAfterPly">Je Halbzug die Stellung DANACH (Index = Halbzug, 0-basiert).</param>
    /// <param name="ownSide">Seite des Nutzers in der Partie (<c>white</c>/<c>black</c>): nur Linien dieser Farbe zählen;
    /// <c>null</c> = unbekannt, beide zählen.</param>
    public async Task<List<int>> BookPliesAsync(int userId, IReadOnlyList<string> fensAfterPly, string? ownSide = null)
    {
        var color = ColorOf(ownSide);
        var result = new List<int>();
        if (fensAfterPly.Count == 0) return result;
        var sets = new List<CachedPositionSet>();
        foreach (var kind in Enum.GetValues<RepertoireKind>())
        {
            CachedPositionSet set;
            try { set = await GetPositionSetAsync(userId, kind); }
            // Alle Plätze für Neuaufbauten belegt: diesmal ohne Buchzüge — der Rückblick selbst soll daran nicht scheitern,
            // und eine halbe Auswahl der Arten setzte die Abweichung an die falsche Stelle.
            catch (PositionSetBusyException) { return result; }
            if (set.FileCount > 0 && set.HasLinesOf(color)) sets.Add(set);
        }
        if (sets.Count == 0) return result;

        var inRep = fensAfterPly.Select(PositionKey).Select(key => sets.Any(s => s.Contains(key, color))).ToList();
        var lastIn = inRep.LastIndexOf(true);
        for (var i = 0; i <= lastIn; i++)
            if (inRep[i]) result.Add(i);
        return result;
    }

    /// <param name="refresh">Cache verwerfen und neu bauen — höchstens einmal je Konto und <see cref="RefreshCooldown"/>
    /// (nach langen Aufbauten seltener, <see cref="RefreshPauseFactor"/>), sonst gilt der Cache.</param>
    /// <exception cref="PositionSetBusyException">Es muss gebaut werden, aber alle Plätze der
    /// <see cref="PositionSetBuildGate"/> bleiben belegt (bei <paramref name="refresh"/> gilt dann der alte Eintrag, falls
    /// es einen gibt).</exception>
    private async Task<CachedPositionSet> GetPositionSetAsync(int userId, RepertoireKind kind, bool refresh = false)
    {
        var key = CacheKey(userId, kind);
        if (!refresh && _cache.TryGetValue<CachedPositionSet>(key, out var cached) && cached != null)
            return cached;

        // Je Konto EIN Neuaufbau zur Zeit: wer wartet, findet danach den Cache gefüllt.
        var gate = Book.Gates.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync();
        try
        {
            var rebuild = refresh && !_cache.TryGetValue(RefreshKey(userId), out _);
            _cache.TryGetValue(key, out cached);
            if (!rebuild && cached != null) return cached;

            CachedPositionSet? entry = null;
            int generation;
            bool large;
            TimeSpan took;
            do   // höchstens zweimal: klein begonnen, dabei als groß erkannt
            {
                large = Book.Large.ContainsKey((userId, kind));
                // Im ganzen Prozess nur wenige Neuaufbauten zugleich (Reihenfolge immer Konto → Prozess, also kein Deadlock).
                if (!await _buildGate.TryEnterAsync(large))
                    return cached ?? throw new PositionSetBusyException();
                var clock = Stopwatch.StartNew();
                generation = CacheGenerations.Current(_cache, userId);
                try
                {
                    if (BuildEntered is not null) await BuildEntered(large);
                    entry = await BuildAsync(userId, kind, AccountBudget(userId, kind), large);
                }
                finally
                {
                    _buildGate.Exit(large);
                }
                took = clock.Elapsed;
            } while (entry is null);

            if (rebuild || large)
            {
                _cache.Remove(key);   // zuerst: macht Platz für die Sperrmarke, auch in einem randvollen Cache
                Put(RefreshKey(userId), true, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = RefreshPause(took),
                    Priority = CacheItemPriority.NeverRemove,   // eine Verdichtung (Put) gibt den Refresh nicht frei
                    Size = 1,
                });
            }
            // Wurde das Repertoire inzwischen geändert, gilt das Set nur für diese Antwort.
            if (CacheGenerations.Current(_cache, userId) == generation) Store(userId, kind, entry);
            if (CacheGenerations.Current(_cache, userId) != generation) _cache.Remove(key);
            return entry;
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>So lange gilt nach einem Aufbau der Cache, auch mit <c>refresh</c>.</summary>
    internal static TimeSpan RefreshPause(TimeSpan took) =>
        took * RefreshPauseFactor > RefreshCooldown ? took * RefreshPauseFactor : RefreshCooldown;

    /// <summary>Wie viele Stellungen das Set der Art <paramref name="kind"/> noch haben darf: der Deckel je Konto minus
    /// die gecachten Sets seiner ANDEREN Arten. Läuft unter der Sperre des Kontos.</summary>
    private int AccountBudget(int userId, RepertoireKind kind)
    {
        long used = 0;
        if (Book.Kinds.TryGetValue(userId, out var kinds))
            foreach (var k in kinds.Keys)
            {
                if (k == (int)kind) continue;
                if (_cache.TryGetValue<CachedPositionSet>(CacheKey(userId, (RepertoireKind)k), out var other) && other != null)
                    used += other.Positions.Count;
                else kinds.TryRemove(k, out _);   // abgelaufen, verdrängt oder verworfen
            }
        return (int)Math.Clamp(PositionsPerAccount - used, 1, PositionsPerAccount);
    }

    /// <summary>Stufen der Verdichtung, wenn der Cache ein Set abweist (Anteil der Einträge, älteste zuerst).</summary>
    private static readonly double[] CompactionSteps = { 0.25, 0.5, 1.0 };

    private void Store(int userId, RepertoireKind kind, CachedPositionSet entry)
    {
        Book.Kinds.GetOrAdd(userId, _ => new ConcurrentDictionary<int, byte>()).TryAdd((int)kind, 0);
        var stored = Put(CacheKey(userId, kind), entry, new MemoryCacheEntryOptions
        {
            AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(15),
            SlidingExpiration = TimeSpan.FromMinutes(5),
            Size = Math.Max(1, entry.Positions.Count),
        });
        if (!stored)
            _logger?.LogWarning("Positions-Set passt nicht in den Cache: Konto {UserId}, Art {Kind}, {Positions} Stellungen",
                userId, kind, entry.Positions.Count);
    }

    /// <summary>
    /// In den Cache stellen — und nachsehen, ob der Eintrag dort ANGEKOMMEN ist. Ein <see cref="MemoryCache"/> mit
    /// Größengrenze weist einen Eintrag ab, der nicht mehr hineinpasst, und verdichtet selbst nur oberhalb seines
    /// Niedrigwassers (95 %): lag der Füllstand zwischen „Grenze minus Eintrag" und dem Niedrigwasser, blieb das Set
    /// draußen und JEDE weitere Anfrage baute neu, auch ohne <c>refresh</c> (Codereview N8-005, Nacharbeit). Dann wird
    /// hier verdichtet (abgelaufene und am längsten nicht gelesene Einträge zuerst) und erneut eingestellt.
    /// </summary>
    /// <returns><c>false</c> = auch nach voller Verdichtung kein Platz.</returns>
    private bool Put(string key, object value, MemoryCacheEntryOptions options)
    {
        _cache.Set(key, value, options);
        if (_cache.TryGetValue(key, out _)) return true;
        if (_cache is not MemoryCache memory) return false;
        foreach (var share in CompactionSteps)
        {
            memory.Compact(share);
            _cache.Set(key, value, options);
            if (_cache.TryGetValue(key, out _)) return true;
        }
        return false;
    }

    /// <param name="large">Auf dem Platz für große Aufbauten: ohne die Grenze <see cref="SmallBuildUnits"/>.</param>
    /// <returns><c>null</c> = zu groß für einen kleinen Aufbau; das Set ist jetzt als groß vermerkt.</returns>
    private async Task<CachedPositionSet?> BuildAsync(int userId, RepertoireKind kind, int maxPositions, bool large)
    {
        var files = _db.RepertoireFiles
            .Where(f => f.Repertoire.UserId == userId && f.Repertoire.Kind == kind && f.Repertoire.UseForExtension);

        // Erst die Größen (die Texte bleiben in der Datenbank), dann nur die Dateien, die in den Deckel passen.
        var sizes = await files.OrderBy(f => f.Id).Select(f => new { f.Id, f.RepertoireId, f.FileSize }).ToListAsync();
        var picked = new List<PickedFile>(sizes.Count);
        long bytes = 0;
        foreach (var s in sizes)
        {
            var size = Math.Max(0, s.FileSize);
            if (bytes + size > MaxPgnBytesPerSet) continue;
            bytes += size;
            picked.Add(new PickedFile(s.Id, s.RepertoireId, size));
        }
        if (!large && bytes > SmallBuildBytes) return TooLarge();
        var ownColors = await RepertoireChapterColors.OwnAsync(_db, userId);
        var fixedColors = await RepertoireChapterColors.FixedAsync(_db.Repertoires.Where(r => r.UserId == userId));

        // Portionsweise lesen und nachspielen — ist der Stellungsdeckel erreicht, bleibt der Rest in der Datenbank. Die Farbe eines
        // Kapitels steht erst fest, wenn ALLE Dateien des Repertoires gelesen sind: Repertoires bleiben deshalb zusammen, und eines,
        // das nicht in eine Portion passt, wird zweimal gelesen (Farben, dann Züge) statt ganz im Speicher gehalten.
        var positions = new PositionSetBuilder(maxPositions, new ReplayBudget());
        long units = 0;
        var capped = false;
        foreach (var part in Parts(picked))
        {
            var tallies = new Dictionary<int, RepertoireChapterColors.Tally>();
            var texts = new List<FileLines>();
            foreach (var batch in part)
            {
                texts = await ReadAsync(files, batch);
                foreach (var file in texts)
                {
                    if (!tallies.TryGetValue(file.RepertoireId, out var tally)) tallies[file.RepertoireId] = tally = new();
                    Count(tally, file.Lines);
                    units += file.Lines.Sum(l => Units(l.Section.Moves, ply: 0));
                    if (!large && units > SmallUnits) return TooLarge();
                }
            }
            var colors = tallies.ToDictionary(t => t.Key, t => new ChapterSides(
                SidesOf(t.Value, ownColors.GetValueOrDefault(t.Key) ?? NoColors, fixedColors.TryGetValue(t.Key, out var all) ? all : null),
                fixedColors.ContainsKey(t.Key) ? Side(all) : null));
            foreach (var batch in part)
            {
                if (part.Count > 1) texts = await ReadAsync(files, batch);
                foreach (var file in texts)
                {
                    capped = positions.Add(file.Lines, colors[file.RepertoireId]);
                    if (capped) break;
                }
                if (capped) break;
            }
            if (capped) break;
        }

        SetsBuilt++;
        if (large && bytes <= SmallBuildBytes && units <= SmallUnits) Book.Large.TryRemove((userId, kind), out _);   // geschrumpft

        var truncated = capped || picked.Count < sizes.Count;
        if (truncated)
            _logger?.LogWarning(
                "Positions-Set gekappt: Konto {UserId}, Art {Kind}, {Used}/{Files} Dateien, {Positions} Stellungen",
                userId, kind, picked.Count, sizes.Count, positions.Positions.Count);
        // FileCount = alle markierten Dateien der Art (wie vor dem Deckel): „verbunden, aber keine Eröffnungen" meldet
        // die Erweiterung nur, wenn es wirklich keine gibt — ein Teil-Set sagt RepertoireTruncated.
        return new CachedPositionSet(positions.Positions, positions.Colors, sizes.Count, truncated);

        CachedPositionSet? TooLarge()
        {
            Book.Large[(userId, kind)] = 0;
            return null;
        }
    }

    /// <summary>Für welche Farbe(n) die Stellungen je Kapitel zählen (Issue #2): gefiltert wird nur bei eigener Festlegung, Farbe des Repertoires oder
    /// <c>[ChessableColor]</c>; eine geratene Farbe zählt für beide — eine übersehene Abweichung stört weniger als ein Kapitel, das in
    /// der Prüfung fehlt. Partien- und Übungskapitel ohne eigene Festlegung fehlen hier wie reine Info-Kapitel: ihre Stellungen
    /// zählen für beide, aber sie sind kein Repertoire einer Farbe (<see cref="CachedPositionSet.Colors"/>).
    /// Eine Farbe des Repertoires gilt für alle.</summary>
    private static Dictionary<string, LineColors> SidesOf(RepertoireChapterColors.Tally tally, IReadOnlyDictionary<string, char> own,
        char? repertoire = null) =>
        tally.Settled(own, repertoire)
            .Where(x => repertoire != null || own.ContainsKey(x.Key) || !TrainingLinesService.IsGamesOrExercisesChapter(x.Key))
            .ToDictionary(x => x.Key, x => Side(x.Value), StringComparer.Ordinal);

    private static LineColors Side(char? color) => color switch { 'w' => LineColors.White, 'b' => LineColors.Black, _ => LineColors.Both };

    /// <param name="Rest">Kapitel ohne eigenen Eintrag (nur Info-Linien): Farbe des Repertoires, <c>null</c> = für beide, und
    /// sie zählen nicht als Repertoire einer Farbe.</param>
    private readonly record struct ChapterSides(IReadOnlyDictionary<string, LineColors> Chapters, LineColors? Rest);

    private static readonly IReadOnlyDictionary<string, char> NoColors = new Dictionary<string, char>();

    private static async Task<List<FileLines>> ReadAsync(IQueryable<RepertoireFile> files, List<int> ids)
    {
        var texts = await files.Where(f => ids.Contains(f.Id)).OrderBy(f => f.Id)
            .Select(f => new { f.RepertoireId, f.PgnContent }).ToListAsync();
        return texts.Select(t => new FileLines(t.RepertoireId, ParsePgn(RepertoirePgnCleanup.WithoutHidden(t.PgnContent))))   // ohne ausgeblendete Altlasten
            .ToList();
    }

    /// <summary>Was das Nachspielen einer Linie samt Varianten höchstens kostet (<see cref="ReplayBudget"/>).</summary>
    private static long Units(List<PgnMove> moves, int ply)
    {
        long units = 0;
        foreach (var move in moves)
        {
            foreach (var variation in move.Variations) units += Units(variation, ply);
            units += ReplayBudget.Cost(ply++);
        }
        return units;
    }

    private readonly record struct PickedFile(int Id, int RepertoireId, long Bytes);

    /// <summary>Die Linien EINER Datei.</summary>
    private sealed record FileLines(int RepertoireId, List<ParsedLine> Lines);

    /// <summary>Teile aus GANZEN Repertoires: mehrere kleine teilen sich eine Portion, ein Repertoire über
    /// <see cref="PgnBatchBytes"/> bildet einen eigenen Teil aus mehreren Portionen.</summary>
    private static IEnumerable<List<List<int>>> Parts(List<PickedFile> files)
    {
        var shared = new List<PickedFile>();
        foreach (var repertoire in files.GroupBy(f => f.RepertoireId).Select(g => g.ToList()))
        {
            if (shared.Count > 0 && Batches([.. shared, .. repertoire]).Count > 1)
            {
                yield return Batches(shared);
                shared = [];
            }
            shared.AddRange(repertoire);
        }
        if (shared.Count > 0) yield return Batches(shared);
    }

    /// <summary>Ids in Portionen bis <see cref="PgnBatchBytes"/> (und höchstens 500 je IN-Liste).</summary>
    private static List<List<int>> Batches(List<PickedFile> files)
    {
        var batches = new List<List<int>>();
        long bytes = 0;
        foreach (var f in files)
        {
            if (batches.Count == 0 || bytes + f.Bytes > PgnBatchBytes || batches[^1].Count >= 500)
            {
                batches.Add([]);
                bytes = 0;
            }
            batches[^1].Add(f.Id);
            bytes += f.Bytes;
        }
        return batches;
    }

    /// <summary>Trainingsfarbe(n) der Linien, aus denen eine Stellung stammt.</summary>
    [Flags]
    private enum LineColors : byte { None = 0, White = 1, Black = 2, Both = White | Black }

    /// <param name="Colors">Alle Farben, von denen es überhaupt Linien gibt. Reine Info-, Partien- und Übungskapitel zählen nicht:
    /// eine Einleitung oder Musterpartie macht aus einem Weiß-Repertoire keines für Schwarz.</param>
    private sealed record CachedPositionSet(Dictionary<string, LineColors> Positions, LineColors Colors, int FileCount, bool Truncated)
    {
        public bool Contains(string key, LineColors color) => (Positions.GetValueOrDefault(key) & color) != 0;

        /// <summary>Gibt es Linien der Farbe? Ohne bestimmte Farbe immer wahr.</summary>
        public bool HasLinesOf(LineColors color) => color == LineColors.Both || (Colors & color) != 0;
    }

    // ─── PGN → Position Set ────────────────────────────────────────────────
    // Port der JS-Implementierung in repcheck.user.js: tokenize → parse mit
    // Varianten → walk mit Cancel() statt Reparse.

    /// <summary>Die Stellungen EINES Repertoires (<paramref name="pgnTexts"/> = seine Dateien) ohne Farben — für Tests.</summary>
    /// <param name="capped"><c>true</c> = bei <paramref name="maxPositions"/> Stellungen abgebrochen (Teil-Set).</param>
    internal static HashSet<string> BuildPositionSet(List<string> pgnTexts, out bool capped,
        int maxPositions = MaxPositionsPerAccount)
    {
        var lines = pgnTexts.SelectMany(ParsePgn).ToList();
        var tally = new RepertoireChapterColors.Tally();
        Count(tally, lines);
        var builder = new PositionSetBuilder(maxPositions, new ReplayBudget());
        capped = builder.Add(lines, new ChapterSides(SidesOf(tally, NoColors), null));
        return builder.Positions.Keys.ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Info-Linien (Erklärungen) bestimmen die Farbe nicht mit, wie im Trainer; ihre Stellungen zählen trotzdem.</summary>
    private static void Count(RepertoireChapterColors.Tally tally, List<ParsedLine> lines)
    {
        foreach (var line in lines)
            if (!line.IsInfo) tally.Add(line.Section);
    }

    /// <summary>Sammelt Stellungen samt Farbe bis zum Deckel. Am Anfang steht nur die Ausgangsstellung, für beide Farben.</summary>
    /// <remarks>Bewusst ohne Abbruch-Token der Anfrage: das Ergebnis landet im Cache, und bei einem großen Bestand käme es sonst
    /// nie zustande, wenn der Aufrufer nicht wartet. Begrenzt ist der Aufbau durch <see cref="ReplayBudget"/>.</remarks>
    private sealed class PositionSetBuilder(int maxPositions, ReplayBudget budget)
    {
        public Dictionary<string, LineColors> Positions { get; } = new(StringComparer.Ordinal)
        {
            [PositionKey(new ChessBoard().ToFen())] = LineColors.Both,
        };
        public LineColors Colors { get; private set; }

        /// <summary>Die Stellungen der Linien aufnehmen, jede in der Farbe ihres Kapitels (<see cref="SidesOf"/>).</summary>
        /// <returns><c>true</c> = beim Deckel abgebrochen, obwohl noch Züge kamen.</returns>
        public bool Add(List<ParsedLine> lines, ChapterSides sides)
        {
            foreach (var line in lines)
            {
                if (Positions.Count >= maxPositions || budget.Exhausted) return true;
                // Unbrauchbare [FEN] → Linie überspringen statt aus der Grundstellung zu spielen
                // (das würde falsche Stellungen als „im Repertoire" markieren).
                ChessBoard board;
                if (line.Section.StartFen == null) board = new ChessBoard();
                else { try { board = ChessBoard.LoadFromFen(line.Section.StartFen); } catch { continue; } }
                // Fehlt das Kapitel (nur Info-Linien, Partien, Übungen), zählen seine Stellungen für beide.
                var known = sides.Chapters.TryGetValue(RepertoireChapterColors.Chapter(line.Section), out var color);
                if (!known) color = sides.Rest ?? LineColors.Both;
                if (known || sides.Rest != null) Colors |= color;
                try
                {
                    Mark(board, color);   // Startstellung der Linie zählt mit
                    if (Walk(board, line.Section.Moves, color, ply: 0)) return true;
                }
                catch
                {
                    // Einzelne kaputte Linie nicht den ganzen Build kippen lassen.
                }
            }
            return false;
        }

        private void Mark(ChessBoard board, LineColors color) =>
            CollectionsMarshal.GetValueRefOrAddDefault(Positions, PositionKey(board.ToFen()), out _) |= color;

        /// <returns><c>true</c> = beim Deckel abgebrochen.</returns>
        private bool Walk(ChessBoard board, List<PgnMove> moves, LineColors color, int ply)
        {
            int movesMade = 0;
            var full = false;
            foreach (var move in moves)
            {
                // Varianten zweigen VOR diesem Zug ab.
                foreach (var variation in move.Variations)
                    if (Walk(board, variation, color, ply + movesMade)) { full = true; break; }

                if (full || Positions.Count >= maxPositions || !budget.Take(ply + movesMade)) { full = true; break; }
                bool ok;
                try { ok = board.Move(move.San); }
                catch { ok = false; }
                if (!ok) break;
                movesMade++;
                Mark(board, color);
            }
            for (int i = 0; i < movesMade; i++) board.Cancel();
            return full;
        }
    }

    /// <summary>Schlüssel des Stellungs-Sets: <see cref="RepertoireReach.Key"/> (Brett + Seite + Rochade). Bis 1.049.x stand hier
    /// <see cref="NormalizeFen"/> MIT e.p.-Feld — Gera.Chess setzt es nach jedem Doppelschritt, also verfehlte eine Zugumstellung,
    /// deren letzter Zug ein Doppelschritt ist (1.d4 e6 2.c4 d5 statt 1.d4 d5 2.c4 e6), das Repertoire (Erweiterung, Buchzüge).</summary>
    internal static string PositionKey(string fen) => RepertoireReach.Key(fen);

    public static string NormalizeFen(string fen)
    {
        // Halbzug- und Vollzugzaehler weglassen: fuer Repertoire-Matching irrelevant.
        var parts = fen.Split(' ');
        return parts.Length >= 4 ? string.Join(' ', parts.Take(4)) : fen;
    }

    private static ChessBoard BoardBeforeMove(List<string> moves, int idx)
    {
        var board = new ChessBoard();
        for (int i = 0; i < idx && i < moves.Count; i++)
        {
            try { if (!board.Move(moves[i])) break; }
            catch { break; }
        }
        return board;
    }

    // ─── PGN → Linien ──────────────────────────────────────────────

    private static readonly Regex EventSplit = new(@"(?=\[Event\s)", RegexOptions.Compiled);

    /// <summary>Eine Linie; <paramref name="IsInfo"/> = Erklärung, die der Trainer nicht abfragt.</summary>
    private sealed record ParsedLine(ParsedSection Section, bool IsInfo);

    /// <summary>Die ZUG-TRAGENDEN Abschnitte eines PGN. Zug-lose interessieren hier nicht (sie
    /// tragen keine Stellung bei) — anders als bei <see cref="RepertoireLineSource"/>, wo ihre
    /// Position den <c>gameIndex</c> hält; deshalb filtert jeder Aufrufer selbst.</summary>
    private static List<ParsedLine> ParsePgn(string text)
    {
        var lines = new List<ParsedLine>();
        if (string.IsNullOrWhiteSpace(text)) return lines;
        try
        {
            foreach (var raw in EventSplit.Split(text))
            {
                var info = RepertoireChapterColors.IsInfo(raw);
                lines.AddRange(PgnMoveTree.ParseSections(raw).Where(s => s.Moves.Count > 0).Select(s => new ParsedLine(s, info)));
            }
            if (lines.Count == 0)
            {
                // Kein einziger Abschnitt mit Zügen: ein PGN ganz ohne Header (oder mit Header UND
                // Movetext in derselben Zeile) — dann den GANZEN Text als Movetext lesen.
                var (moves, _) = PgnMoveTree.ParseMoveTokens(PgnMoveTree.Tokenize(text), 0);
                if (moves.Count > 0) lines.Add(new ParsedLine(new ParsedSection(null, null, null, moves), false));
            }
        }
        catch
        {
            // Einzelne kaputte PGN nicht den ganzen Build kippen lassen.
        }
        return lines;
    }
}
