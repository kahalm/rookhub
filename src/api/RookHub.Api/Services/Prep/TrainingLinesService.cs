using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Prep;

/// <summary>
/// Trainingslinien gegen einen Gegner (Wunsch 2026-10-07): EIN Dienst hinter den beiden dünnen Endpunkten
/// <c>GET /api/prep/player/{id}/training-lines</c> (Spielervorbereitung) und <c>GET /api/league/player/{fide}/training-lines</c>
/// (LeagueHub, nur angemeldet). Er lädt das Repertoire des Nutzers (nur eigene mit <c>UseForExtension</c> — in der Oberfläche
/// „Für Extension und Vorbereitung verwenden"), bestimmt die Farbe je Kapitel wie der Trainer, baut den Stellungsgraphen
/// (<see cref="RepertoireReach.Build"/>) und reiht die Linien mit <see cref="OpponentTrainingLines.Rank"/> gegen die Partien,
/// die der Aufrufer liefert. Die Liste seiner Repertoires geht mit, damit die Karte mit EINEM Aufruf auskommt.
/// </summary>
public sealed class TrainingLinesService(AppDbContext db, RepertoireService repertoires, IConfiguration config,
    ITrainingExplorer? explorer = null, IMemoryCache? cache = null, ILogger<TrainingLinesService>? logger = null,
    TrainingLinesContinuation? continuation = null, ChessableLineHistory? chessableHistory = null)
{
    /// <summary>Chessable-Stand der Linien (Mitschnitte der Extension) — ohne DI eigener über dieselbe Datenbank.</summary>
    private ChessableLineHistory Chessable => chessableHistory ?? new ChessableLineHistory(db);

    /// <summary>Schranke für den Aufbau der Stellungsgraphen — Tests setzen eine eigene.</summary>
    internal RepertoireGraphGate GraphGate { get; init; } = RepertoireGraphGate.Shared;

    /// <summary>So lange bleibt eine fertige Reihung (samt Schätzung) im Speicher — je Nutzer, Gegner und Auswahl; ein geändertes
    /// Repertoire (<c>UpdatedAt</c>) rechnet sofort neu (Tempo, 2026-10-08: gemessen 21–22 s je Abfrage auf Prod).</summary>
    public static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(15);

    /// <summary>Speicher-Bereich einer Abfrage: wer der Gegner ist (<c>prep:42:all:twin</c>, <c>league:1606921</c>) und mit welchem Filter.</summary>
    public static string Scope(string opponent, LeagueProfileStore.TreeFilter f) =>
        $"{opponent}|{f.Source}|{string.Join(',', f.Speeds)}|{f.Years}|{(f.OnlySure ? "sure" : "all")}";

    /// <summary>Ab so vielen weitergespielten Partien in einer Stellung zählen SEINE Züge; darunter schätzt der Lichess-Explorer.
    /// Vorgabe 1 — seine Züge haben Vorrang (Wunsch 2026-10-07: „mach seine züge immer oberste priorität - geschätzt nur wenn seine
    /// nicht reichen"). Einstellbar über <see cref="MinOwnKey"/>.</summary>
    public const int DefaultMinOwn = 1;
    public const string MinOwnKey = "Prep:TrainingMinOwnGames";
    private int MinOwn => int.TryParse(config[MinOwnKey], out var n) ? Math.Clamp(n, 1, 1000) : DefaultMinOwn;

    /// <summary>Harte Frist je Anfrage für die ganze Rechnung (Hotfix 2026-10-08: auf Prod 500 nach 60 s, weil nginx kappte);
    /// höchstens <see cref="MaxDeadlineSeconds"/>. Einstellbar über <see cref="DeadlineKey"/>.</summary>
    public const int DefaultDeadlineSeconds = 20;
    public const int MaxDeadlineSeconds = 30;
    public const string DeadlineKey = "Prep:TrainingDeadlineSeconds";
    /// <summary>Davon höchstens so lange für den Explorer (<see cref="ExplorerBudgetKey"/>).</summary>
    public const int DefaultExplorerSeconds = 12;
    public const string ExplorerBudgetKey = "Prep:TrainingExplorerSeconds";
    /// <summary>Höchstens so viele NOCH NICHT gespeicherte Explorer-Stellungen je Anfrage neu anfragen, die wichtigsten zuerst
    /// (gespeicherte zählen nicht dagegen, 0.725.2); der Rest bleibt offen (<see cref="MaxPositionsKey"/>).</summary>
    public const int DefaultMaxPositions = 1500;
    public const string MaxPositionsKey = "Prep:TrainingExplorerMaxPositions";

    private TimeSpan Deadline => TimeSpan.FromSeconds(
        int.TryParse(config[DeadlineKey], out var n) ? Math.Clamp(n, 1, MaxDeadlineSeconds) : DefaultDeadlineSeconds);
    private TimeSpan ExplorerBudget => TimeSpan.FromSeconds(
        int.TryParse(config[ExplorerBudgetKey], out var n) ? Math.Clamp(n, 0, MaxDeadlineSeconds) : DefaultExplorerSeconds);
    private int MaxPositions => int.TryParse(config[MaxPositionsKey], out var n) ? Math.Clamp(n, 0, 100_000) : DefaultMaxPositions;
    /// <summary>So viel Luft bleibt nach dem Explorer für Reihen und Antwort.</summary>
    private static readonly TimeSpan DeadlineReserve = TimeSpan.FromSeconds(2);

    /// <summary>So viele Linien liefert eine Antwort ohne <c>take</c> (der Rest als <c>more</c>); einstellbar über <see cref="TakeKey"/>.</summary>
    public const int DefaultTake = 50;
    public const string TakeKey = "Prep:TrainingLines";
    /// <summary>Mehr gibt es auch mit <c>take</c> nicht — „Alle in dieser Reihenfolge trainieren" fragt so viele.</summary>
    public const int MaxTake = 5000;

    private int DefaultTakeFromConfig => int.TryParse(config[TakeKey], out var n) ? Math.Clamp(n, 1, MaxTake) : DefaultTake;

    public sealed record RepertoireRef(int Id, string Name);

    /// <summary>Die Repertoires des Nutzers, die die Vorbereitung nutzt: EIGENE (keine geteilten) mit <c>UseForExtension</c>
    /// („Für Extension und Vorbereitung verwenden"), nach Name — das ist auch die Reihenfolge, in der bei gleicher Linie in
    /// mehreren Repertoires das erste gewinnt.</summary>
    public Task<List<RepertoireRef>> RepertoiresAsync(int userId, CancellationToken ct) =>
        db.Repertoires.AsNoTracking().Where(r => r.UserId == userId && r.UseForExtension)
            .OrderBy(r => r.Name).ThenBy(r => r.Id).Select(r => new RepertoireRef(r.Id, r.Name)).ToListAsync(ct);

    /// <summary>Eigene Farb-Festlegungen je Kapitel: <see cref="Flat"/> = <c>{ "Kapitel": "w" }</c> (gilt für ein EINZELN gewähltes
    /// Repertoire — so schickt sie der Trainer), <see cref="PerRepertoire"/> = <c>{ "7": { "Kapitel": "b" } }</c> (je Repertoire —
    /// so schickt sie die Karte für alle markierten).</summary>
    public sealed record ChapterOverrides(IReadOnlyDictionary<string, char> Flat, IReadOnlyDictionary<int, IReadOnlyDictionary<string, char>> PerRepertoire)
    {
        public static readonly ChapterOverrides None = new(new Dictionary<string, char>(), new Dictionary<int, IReadOnlyDictionary<string, char>>());

        public IReadOnlyDictionary<string, char> For(int repertoireId, bool single) =>
            PerRepertoire.TryGetValue(repertoireId, out var m) ? m : single ? Flat : None.Flat;
    }

    /// <summary>Was eine Anfrage gewählt hat: Repertoire (<c>null</c> = alle markierten), Farbe, eigene Kapitelfarben, Grenze.</summary>
    public sealed record Query(int? Repertoire, string? Color, ChapterOverrides ChapterColors, int? Take);

    /// <summary>Rumpf von <c>POST …/training-repertoire</c> — dieselbe Auswahl wie die Abfrage (Filter wie Profil/Baum; <c>all</c>/<c>twin</c>
    /// nur in der Spielervorbereitung). <c>chapterColors</c> in einer der beiden Formen von <see cref="ChapterOverrides"/>.</summary>
    /// <param name="Replace">Ein vorhandenes gleichnamiges eigenes Repertoire ersetzen; ohne → <see cref="RepertoireExistsException"/>
    /// (409 <c>exists</c>), damit die Seite erst nachfragt.</param>
    public sealed record CreateRequest(int? Repertoire, string? Color, JsonObject? ChapterColors, string? Source,
        string? Speeds, int? Years, bool? Unsure, bool? All, bool? Twin, bool? Replace = null, int? Take = null)
    {
        /// <summary><see cref="Take"/> = die auf der Karte gewählte Linienzahl (Wunsch 2026-11-25); ohne die feste Vorgabe.</summary>
        public Query ToQuery() => new(Repertoire, Color, ParseOverrides(ChapterColors?.ToJsonString()), Take);

        /// <summary>Der Gegner, den das angelegte Repertoire behält (<see cref="RookHub.Api.Models.Repertoire.OpponentJson"/>):
        /// <paramref name="key"/> wie <c>?opponent=</c> des Trainers, Anzeigename = Teil vor dem ersten Komma (wie die Karte),
        /// dazu die gewählten Filter. Die Farbe setzt <see cref="CreateRepertoireAsync"/> (erst dort steht sie fest).</summary>
        public RepertoireOpponentDto Opponent(string key, string? name)
        {
            var p = new Dictionary<string, string>();
            if (!string.IsNullOrWhiteSpace(Source)) p["source"] = Source.Trim();
            if (!string.IsNullOrWhiteSpace(Speeds)) p["speeds"] = Speeds.Trim();
            if (Years is { } y) p["years"] = y.ToString(CultureInfo.InvariantCulture);
            if (Unsure == true) p["unsure"] = "true";
            if (All == true) p["all"] = "true";
            if (Twin == true) p["twin"] = "true";
            var who = (name ?? "").Split(',')[0].Trim();
            return new RepertoireOpponentDto { Opponent = key, Name = who.Length == 0 ? null : who[..Math.Min(who.Length, 100)], Params = p };
        }
    }

    /// <summary>Ein Abschnitt eines Repertoires: der unveränderte PGN-Text und was der Parser daraus macht.</summary>
    internal sealed record Section(string Raw, ParsedSection Parsed);

    /// <summary>Ein Abschnitt samt seinem Repertoire — so laufen die Linien aller markierten Repertoires in EINE Reihung.</summary>
    internal sealed record Source(RepertoireRef Rep, Section Section);

    /// <summary>Ein markiertes Repertoire mit den Farben seiner Kapitel (für die Auswahl der Karte).</summary>
    internal sealed record RepertoireInfo(RepertoireRef Rep, List<char> Colors);

    /// <summary>Das Ergebnis der Rechnung samt allem, was Liste und Anlegen brauchen. <see cref="Ranked"/> = <c>null</c>: für die
    /// Farbe gibt es keine Linien (oder gar kein markiertes Repertoire). <see cref="Mine"/> läuft parallel zu den Hauptvarianten.</summary>
    internal sealed record Computed(List<RepertoireInfo> Repertoires, int? Selected, char? Color, List<char> Colors,
        OpponentTrainingLines.Result? Ranked, List<Source> Mine, List<RepertoireRef> Sources, string? Band = null,
        bool ExplorerIncomplete = false, int ExplorerPending = 0, bool ExplorerRunning = false, int SkippedAlternatives = 0,
        OpponentTrainingLines.Analysis? Analysis = null);

    /// <summary>Fester Fingerabdruck der Farbangabe je Kapitel für Cache-Schlüssel (R2-004): SHA-256 statt bis zu 200 000
    /// Zeichen Klartext im Schlüssel.</summary>
    internal static string OverridesKey(string overrides) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(overrides)));

    /// <summary>
    /// Die gemeinsame Rechnung. Quellen: das gewählte Repertoire oder — ohne Wahl — ALLE markierten (Wunsch 2026-10-07: „nicht ein
    /// repertoir auswählen sondern die markierten verwenden"), je nur die Kapitel der Farbe; ihre Linien laufen in EINE Reihung.
    /// Gleiche Linie in mehreren Repertoires: das erste in <see cref="RepertoiresAsync"/>-Reihenfolge (Name) gewinnt.
    /// <paramref name="exclude"/>: Repertoire dieses Namens nicht als Quelle (das Ziel des Anlegens); bleibt dann keine Quelle,
    /// <see cref="SameRepertoireException"/>. <c>null</c> = das verlangte Repertoire gehört dem Nutzer nicht / ist nicht markiert.
    /// </summary>
    /// <param name="scope">Wer der Gegner ist und mit welchem Filter (z. B. <c>prep:42|all|board</c>) — mit ihm wird das Ergebnis
    /// <see cref="CacheFor"/> lang gehalten; <c>null</c> = nicht halten.</param>
    internal async Task<Computed?> ComputeAsync(int userId, Query q, Func<Task<List<OpponentTrainingLines.Game>>> games, CancellationToken ct,
        string? exclude = null, Func<Task<int?>>? elo = null, string? scope = null)
    {
        if (scope is null || cache is null) return await ComputeCoreAsync(userId, q, games, ct, exclude, elo, null);
        // Schlüssel mit Stand (UpdatedAt, dazu die Farbe: sie ändert UpdatedAt nicht) jedes markierten Repertoires: ändert sich eines oder die Markierung, rechnet es neu
        var stamps = await db.Repertoires.AsNoTracking().Where(r => r.UserId == userId && (r.UseForExtension || r.Id == q.Repertoire))
            .OrderBy(r => r.Id).Select(r => new { r.Id, r.UpdatedAt, r.Color }).ToListAsync(ct);
        var overrides = JsonSerializer.Serialize(new
        {
            flat = q.ChapterColors.Flat.OrderBy(x => x.Key, StringComparer.Ordinal).Select(x => x.Key + "=" + x.Value),
            per = q.ChapterColors.PerRepertoire.OrderBy(x => x.Key).Select(x => x.Key + ":" + string.Join(",",
                x.Value.OrderBy(y => y.Key, StringComparer.Ordinal).Select(y => y.Key + "=" + y.Value))),
        });
        var key = $"training-lines:{userId}:{scope}:{q.Repertoire}:{q.Color}:{exclude}:{OverridesKey(overrides)}:"
                  + string.Join(",", stamps.Select(x => $"{x.Id}@{x.UpdatedAt.Ticks}{x.Color}"));
        if (cache.TryGetValue(key, out Computed? hit) && hit is not null) return hit;
        var computed = await ComputeCoreAsync(userId, q, games, ct, exclude, elo, key);
        // Unvollständig NICHT halten: die nächste Anfrage kommt mit den inzwischen gespeicherten Stellungen weiter.
        if (computed is not null && !computed.ExplorerIncomplete) cache.Set(key, computed, CacheFor);
        return computed;
    }

    /// <summary>Die Quellen einer Rechnung (Trainingslinien wie Abweichungen): alle markierten Repertoires mit ihren Farben, die Wahl der
    /// Farbe und die Abschnitte dieser Farbe (ohne ungelernte Chessable-Alternativen) samt Stellungsgraph. <c>null</c> = das verlangte
    /// Repertoire gehört dem Nutzer nicht / ist nicht markiert; <see cref="Loaded.Color"/> <c>null</c> = keine Abschnitte.</summary>
    internal sealed record Loaded(List<RepertoireInfo> Infos, List<char> Available, List<RepertoireRef> Refs, char? Color, List<Source> Mine,
        RepertoireReach.Graph? Graph, int SkippedAlternatives, int RepertoireCount, int SectionCount);

    internal async Task<Loaded?> LoadSourcesAsync(int userId, Query q, string? exclude, CancellationToken ct)
    {
        // Lesen und Nachspielen: je Konto nur wenige zugleich, gemeinsam mit dem Lochfinder
        using var slot = await GraphGate.EnterAsync(userId, ct);
        var list = await RepertoiresAsync(userId, ct);
        if (q.Repertoire is { } want && list.All(r => r.Id != want))
        {
            // Ausdrücklich verlangtes EIGENES Repertoire auch ohne Markierung (Hotfix 0.894.5): der Trainer eines „Prep: …"-Repertoires
            // fragt die Reihenfolge mit repertoire=<seine Id> ab — Prep-Repertoires sind bewusst NICHT markiert (sonst liefen sie selbst
            // in die Trainingslinien), also kam 404 und „Die Reihenfolge des Gegners konnte nicht geladen werden".
            var own = await db.Repertoires.AsNoTracking().Where(r => r.Id == want && r.UserId == userId)
                .Select(r => new RepertoireRef(r.Id, r.Name)).FirstOrDefaultAsync(ct);
            if (own is null) return null;
            list = [.. list, own];
        }

        // Alle markierten laden — die Karte braucht die Farben jedes Repertoires für die Auswahl.
        var ids = list.Select(r => r.Id).ToList();
        var fixedColors = await RepertoireChapterColors.FixedAsync(db.Repertoires.Where(r => ids.Contains(r.Id)), ct);
        var byRep = new List<(RepertoireRef Rep, List<(Section Section, char Color)> Sections)>();
        foreach (var rep in list)
        {
            var sections = RawSections(await repertoires.GetCombinedPgnAsync(rep.Id, userId))
                // Abschnitte, die RepertoireReach.Build überspränge (kaputte [FEN]), gar nicht erst — sonst liefen Hauptvarianten,
                // Kapitel und PGN-Text auseinander.
                // Referenz-/Musterpartien (Chessable-Kapitel „Reference Games", „Model Games" …) sind keine Linien, die man gegen einen
                // Gegner trainiert — weder in Trainingslinien/„Prep: …" noch in den Abweichungen (Wunsch 2026-11-07)
                .Where(x => x.Parsed.Moves.Count > 0 && Loadable(x.Parsed) && !IsGamesOrExercisesChapter(Chapter(x.Parsed))).ToList();
            var colors = RepertoireChapterColors.Of(sections.Select(x => x.Parsed), q.ChapterColors.For(rep.Id, q.Repertoire == rep.Id),
                fixedColors.TryGetValue(rep.Id, out var all) ? all : null);
            byRep.Add((rep, sections.Select(x => (x, colors.GetValueOrDefault(Chapter(x.Parsed), 'w'))).ToList()));
        }
        var infos = byRep.Select(x => new RepertoireInfo(x.Rep,
            new[] { 'w', 'b' }.Where(c => x.Sections.Any(s => s.Color == c)).ToList())).ToList();

        var sources = byRep.Where(x => q.Repertoire is null || x.Rep.Id == q.Repertoire).ToList();
        if (exclude is not null && sources.Any(x => x.Rep.Name == exclude))
        {
            sources = sources.Where(x => x.Rep.Name != exclude).ToList();
            if (sources.Count == 0) throw new SameRepertoireException(exclude);
        }
        var counts = new[] { 'w', 'b' }.ToDictionary(c => c, c => sources.Sum(x => x.Sections.Count(s => s.Color == c)));
        var available = counts.Where(kv => kv.Value > 0).Select(kv => kv.Key).ToList();
        char? pick = q.Color is "w" or "b" && counts[q.Color[0]] > 0 ? q.Color[0]
            : available.Count == 0 ? null : available.OrderByDescending(c => counts[c]).ThenBy(c => c == 'w' ? 0 : 1).First();
        var refs = sources.Select(x => x.Rep).ToList();
        var sectionCount = byRep.Sum(x => x.Sections.Count);
        if (pick is not { } color) return new Loaded(infos, available, refs, null, [], null, 0, list.Count, sectionCount);

        var mine = sources.SelectMany(x => x.Sections.Where(s => s.Color == color).Select(s => new Source(x.Rep, s.Section))).ToList();
        // Ungelernte Chessable-Alternativen gar nicht erst (Wunsch 2026-11-07); sie zählen auch nicht gegen die 50
        var (kept, skippedAlternatives) = await WithoutUnlearnedAlternativesAsync(userId, mine, color, ct);
        var graph = RepertoireReach.Build(kept.Select(x => x.Section.Parsed), color, new ReplayBudget(ct: ct));
        return new Loaded(infos, available, refs, color, kept, graph, skippedAlternatives, list.Count, sectionCount);
    }

    private async Task<Computed?> ComputeCoreAsync(int userId, Query q, Func<Task<List<OpponentTrainingLines.Game>>> games, CancellationToken ct,
        string? exclude, Func<Task<int?>>? elo, string? cacheKey)
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        if (await LoadSourcesAsync(userId, q, exclude, ct) is not { } loaded) return null;
        var parseMs = clock.ElapsedMilliseconds;
        var (infos, available, refs, mine, skippedAlternatives) = (loaded.Infos, loaded.Available, loaded.Refs, loaded.Mine, loaded.SkippedAlternatives);
        if (loaded.Color is not { } color || loaded.Graph is not { } graph) return new Computed(infos, q.Repertoire, null, available, null, [], refs);
        var chapters = mine.Select(x => Chapter(x.Section.Parsed)).ToList();
        var t0 = clock.ElapsedMilliseconds;
        var gameList = await games();
        var gamesMs = clock.ElapsedMilliseconds - t0;
        t0 = clock.ElapsedMilliseconds;
        var analysis = OpponentTrainingLines.Analyze(graph, gameList);
        var countMs = clock.ElapsedMilliseconds - t0;
        if (explorer is null) return new Computed(infos, q.Repertoire, color, available, OpponentTrainingLines.Rank(graph, chapters, analysis, null), mine, refs,
            SkippedAlternatives: skippedAlternatives, Analysis: analysis);

        // Lücken schätzen: nur die Gegner-Stellungen, für die seine Partien nicht reichen, je einmal (Wunsch 2026-10-07).
        // Ohne lokalen Explorer keine Schätzung: seine Züge zählen weiter, Lücken bleiben ohne Quelle (Auffüllregel), nichts offen.
        var need = explorer.Available ? OpponentTrainingLines.NeedsExplorer(graph, analysis, MinOwn) : [];
        var opponentElo = (elo is null || !explorer.Available ? null : await elo()) ?? TrainingExplorer.DefaultElo;
        // Die wichtigsten Stellungen zuerst; gespeicherte immer mit, NEU angefragt höchstens MaxPositions (Hotfix 0.725.2)
        var ordered = Prioritize(graph, chapters, analysis, need, MinOwn);
        // Frist: was von der Gesamtfrist übrig ist (mit Reserve fürs Reihen), höchstens das Explorer-Budget
        var budget = Deadline - clock.Elapsed - DeadlineReserve;
        if (budget > ExplorerBudget) budget = ExplorerBudget;
        if (budget < TimeSpan.Zero) budget = TimeSpan.Zero;   // dann nur, was schon im Speicher liegt
        // Läuft für diese Rechnung schon die Fortsetzung im Hintergrund, nichts doppelt anfragen — nur den Speicher lesen.
        var background = cacheKey is not null && continuation?.IsRunning(cacheKey) == true;
        t0 = clock.ElapsedMilliseconds;
        TrainingExplorerResult? found = ordered.Count == 0 ? null
            : await explorer.StatsAsync(userId, ordered, opponentElo, background ? TimeSpan.Zero : budget, background ? 0 : MaxPositions, ct);
        var explorerMs = clock.ElapsedMilliseconds - t0;
        var pending = new HashSet<string>(found?.Pending ?? new HashSet<string>(), StringComparer.Ordinal);
        var estimate = new OpponentTrainingLines.Estimate(n => found?.Stats.GetValueOrDefault(n.Key), MinOwn, pending);
        t0 = clock.ElapsedMilliseconds;
        var ranked = OpponentTrainingLines.Rank(graph, chapters, analysis, estimate);
        var rankMs = clock.ElapsedMilliseconds - t0;
        // Messen statt raten (2026-10-08): wo geht die Zeit hin?
        logger?.LogInformation(
            "Trainingslinien: {Total} ms gesamt — Repertoires laden+parsen {Parse} ms ({Repertoires} Rep., {Sections} Abschnitte), "
            + "Partien laden {Games} ms ({GameCount}), Zählen {Count} ms, Explorer {Explorer} ms ({Positions} Stellungen, {Hits} Treffer, "
            + "aus Speicher {FromMemory}, aus DB {FromDb}, neu angefragt {Asked}, {Pending} offen, davon {Capped} über dem Deckel, Budget {Budget} ms "
            + "erreicht: {BudgetHit}), Reihen {Rank} ms, {Lines} Linien, Anfrage abgebrochen: {Aborted}",
            clock.ElapsedMilliseconds, parseMs, loaded.RepertoireCount, loaded.SectionCount, gamesMs, gameList.Count, countMs,
            explorerMs, need.Count, found?.Stats.Count ?? 0, found?.FromMemory ?? 0, found?.FromDb ?? 0, found?.Asked ?? 0, pending.Count, found?.Capped ?? 0,
            (long)budget.TotalMilliseconds, pending.Count > (found?.Capped ?? 0), rankMs, ranked.Lines.Count, ct.IsCancellationRequested);
        // Offen geblieben: im Hintergrund fertig rechnen lassen (höchstens einmal je Nutzer gleichzeitig)
        var running = background;
        if (pending.Count > 0 && cacheKey is not null && continuation is not null && !background)
            running = StartContinuation(userId, cacheKey, ordered, opponentElo, graph, chapters, analysis, infos, q.Repertoire, color, available,
                mine, refs, skippedAlternatives);
        return new Computed(infos, q.Repertoire, color, available, ranked, mine, refs,
            explorer.Available ? TrainingExplorer.Band(opponentElo) : null, pending.Count > 0, pending.Count, running, skippedAlternatives, analysis);
    }

    /// <summary>Startet die Fortsetzung: die restlichen Stellungen in Priorisierungs-Reihenfolge (<see cref="TrainingLinesContinuation.Parallelism"/>
    /// gleichzeitig, Vorgabe 16, eigenes Zeitlimit),
    /// danach die Reihung aus dem Speicher — vollständig, dann in den 15-min-Speicher unter <paramref name="cacheKey"/>.</summary>
    private bool StartContinuation(int userId, string cacheKey, List<RepertoireReach.Node> ordered, int elo, RepertoireReach.Graph graph,
        List<string> chapters, OpponentTrainingLines.Analysis analysis, List<RepertoireInfo> infos, int? selected, char color,
        List<char> available, List<Source> mine, List<RepertoireRef> refs, int skippedAlternatives)
    {
        var minOwn = MinOwn;
        var band = TrainingExplorer.Band(elo);
        return continuation!.TryStart(userId, cacheKey, async (sp, limit, token) =>
        {
            var ex = sp.GetRequiredService<ITrainingExplorer>();
            await ex.StatsAsync(userId, ordered, elo, limit, int.MaxValue, token, continuation.Parallelism);
            // jetzt alles aus dem Speicher: Reihung wie im Vordergrund
            var final = await ex.StatsAsync(userId, ordered, elo, TimeSpan.Zero, 0, CancellationToken.None);
            var estimate = new OpponentTrainingLines.Estimate(n => final.Stats.GetValueOrDefault(n.Key), minOwn, final.Pending);
            var ranked = OpponentTrainingLines.Rank(graph, chapters, analysis, estimate);
            var computed = new Computed(infos, selected, color, available, ranked, mine, refs, band, final.Pending.Count > 0, final.Pending.Count,
                SkippedAlternatives: skippedAlternatives, Analysis: analysis);
            if (!computed.ExplorerIncomplete) sp.GetService<IMemoryCache>()?.Set(cacheKey, computed, CacheFor);
            logger?.LogInformation("Trainingslinien: Fortsetzung {Key} — {Hits} Treffer, {Pending} offen", cacheKey, final.Stats.Count,
                final.Pending.Count);
        });
    }

    /// <summary>
    /// Lässt Chessable-ALTERNATIVEN weg, die der Nutzer dort nie gelernt hat (Wunsch 2026-11-07: „alternativen als lines aus
    /// chessable nur ziehen wenn ich sie dort trainiert habe"): Alternative = eigene Alternative in der Trainingsfarbe laut Namen
    /// (<see cref="ChessableLineHistory.IsAlternative(string?, string?, char)"/>, alle <paramref name="mine"/> haben <paramref name="color"/>); gelernt = mindestens ein Durchlauf ohne <c>alternativeSkipped</c>
    /// (<see cref="ChessableLineHistory.TrainedAsync"/>, eine Abfrage). Hauptlinien bleiben immer, auch ungelernte.
    /// </summary>
    private async Task<(List<Source> Kept, int Skipped)> WithoutUnlearnedAlternativesAsync(int userId, List<Source> mine, char color,
        CancellationToken ct)
    {
        var alternatives = mine.Where(x => ChessableLineHistory.IsAlternative(x.Section.Parsed.White, x.Section.Parsed.Black, color)).ToList();
        if (alternatives.Count == 0) return (mine, 0);
        var oids = alternatives.Select(x => ChessableLineHistory.OidOf(x.Section.Raw)).OfType<string>().ToList();
        var trained = oids.Count == 0 ? new HashSet<string>() : await Chessable.TrainedAsync(userId, oids, ct);
        var drop = alternatives.Where(x => ChessableLineHistory.OidOf(x.Section.Raw) is not { } oid || !trained.Contains(oid)).ToHashSet();
        return drop.Count == 0 ? (mine, 0) : (mine.Where(x => !drop.Contains(x)).ToList(), drop.Count);
    }

    /// <summary>Chessable-Stand der gegebenen Linien (Index in <see cref="Computed.Mine"/>) in EINER Abfrage je Tabelle.</summary>
    private async Task<Dictionary<int, (string? Oid, ChessableLineHistory.Status? Status)>> ChessableStatusAsync(int userId, Computed c,
        IEnumerable<int> indexes, CancellationToken ct)
    {
        var color = c.Color ?? 'w';
        var refs = indexes.Distinct().Select(i => (Index: i, Oid: ChessableLineHistory.OidOf(c.Mine[i].Section.Raw),
            Black: !FenFields.WhiteToMove(c.Mine[i].Section.Parsed.StartFen ?? ""))).ToList();
        var lines = refs.Where(r => r.Oid is not null).Select(r => new ChessableLineHistory.LineRef(r.Oid!, color, r.Black)).ToList();
        var status = lines.Count == 0 ? new Dictionary<string, ChessableLineHistory.Status>() : await Chessable.LoadAsync(userId, lines, ct);
        return refs.ToDictionary(r => r.Index, r => (r.Oid, r.Oid is null ? null : status.GetValueOrDefault(r.Oid)));
    }

    /// <summary>Eine über Zugumstellung erreichte Linie als eigener Abschnitt (2026-11-26): die Kopfzeilen der Quelle (ohne
    /// <c>FEN</c>/<c>SetUp</c>/<c>ChessableOid</c> — es ist nicht mehr die Chessable-Linie), dazu die gemeinsame Stellung als
    /// <c>[FEN]</c> und die Züge ab dort; Kommentare der Quelle fallen weg. Auch <c>PlyCount</c> und <c>Result</c> der Quelle
    /// fallen weg (2026-12-01): eine Musterpartie trägt seit piratechess 377c590 <c>[Result "0-1"]</c> und ihre Halbzugzahl, der
    /// Abschnitt ist aber kürzer und endet mit „*" — er bekommt <c>[Result "*"]</c> passend zum Zugtext.</summary>
    internal static string TransposedSection(Section section, OpponentTrainingLines.Line line)
    {
        var sb = new System.Text.StringBuilder();
        foreach (var raw in section.Raw.Split('\n'))
        {
            var row = raw.Trim();
            if (row.Length == 0) { if (sb.Length > 0) break; continue; }
            if (!row.StartsWith('[')) break;                                   // Kopf zu Ende, ab hier Zugtext
            var name = row[1..].Split(' ', 2)[0];
            if (name is "Result") { sb.Append(PgnWriter.Tag("Result", "*")); continue; }    // an seinem Platz, passend zum „*" unten
            if (name is not ("FEN" or "SetUp" or "ChessableOid" or "PlyCount")) sb.Append(row).Append('\n');   // Werte schon maskiert: wie sie sind
        }
        if (line.StartFen is { } fen) sb.Append(PgnWriter.Tag("SetUp", "1")).Append(PgnWriter.Tag("FEN", fen));
        return sb.Append('\n').Append(PgnWriter.MoveText(line.Sans, line.StartFen)).ToString();
    }

    /// <summary>Zugnummer, mit der der Abschnitt beginnt (FEN-Feld 6, sonst 1).</summary>
    private static int StartMoveNumber(string? fen)
    {
        var parts = (fen ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length >= 6 && int.TryParse(parts[5], NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) && n > 0 ? n : 1;
    }

    /// <summary>
    /// Fürs nächtliche Vorrechnen (<see cref="TrainingPrewarm"/>): alle Stellungen, die eine Schätzung gegen IRGENDEINEN Gegner
    /// brauchen kann — dieselbe Ermittlung wie für einen Gegner ohne eigene Partien (<see cref="OpponentTrainingLines.NeedsExplorer"/>
    /// mit leerer Analyse = alle Gegnerzug-Knoten der Hauptvarianten ab der Grundstellung), je Farbe über ALLE markierten Repertoires,
    /// Kapitelfarben wie der Trainer (eigene Festlegungen der Karte kennt der Server nicht). Eigene Partien eines Gegners verkleinern
    /// die Menge nur. Ohne Doppel, Weiß zuerst.
    /// </summary>
    internal async Task<List<RepertoireReach.Node>> PrewarmPositionsAsync(int userId, CancellationToken ct)
    {
        var byColor = new Dictionary<char, List<ParsedSection>> { ['w'] = [], ['b'] = [] };
        var fixedColors = await RepertoireChapterColors.FixedAsync(db.Repertoires.Where(r => r.UserId == userId), ct);
        foreach (var rep in await RepertoiresAsync(userId, ct))
        {
            var sections = RawSections(await repertoires.GetCombinedPgnAsync(rep.Id, userId))
                .Where(x => x.Parsed.Moves.Count > 0 && Loadable(x.Parsed) && !IsGamesOrExercisesChapter(Chapter(x.Parsed))).Select(x => x.Parsed).ToList();
            var colors = RepertoireChapterColors.Of(sections, ChapterOverrides.None.Flat, fixedColors.TryGetValue(rep.Id, out var all) ? all : null);
            foreach (var section in sections) byColor[colors.GetValueOrDefault(Chapter(section), 'w')].Add(section);
        }
        var result = new Dictionary<string, RepertoireReach.Node>(StringComparer.Ordinal);
        foreach (var (color, sections) in byColor)
        {
            if (sections.Count == 0) continue;
            var graph = RepertoireReach.Build(sections, color, new ReplayBudget(ct: ct));
            foreach (var node in OpponentTrainingLines.NeedsExplorer(graph, OpponentTrainingLines.Analyze(graph, []), MinOwn))
                result.TryAdd(node.Key, node);
        }
        return result.Values.ToList();
    }

    /// <summary>
    /// Die Explorer-Stellungen in der Reihenfolge, in der ihre Linien VORLÄUFIG stehen (Reihung nur aus seinen Partien: zuerst
    /// Linien mit Quelle, dann nach Präfix aus seinen Daten, dann die abweichenden) — je Linie ihre Lücken von vorn nach hinten.
    /// So kommen bei knapper Frist die Linien zuerst dran, die oben stehen werden. Nutzt nur <see cref="OpponentTrainingLines.Rank(RepertoireReach.Graph, IReadOnlyList{string}, OpponentTrainingLines.Analysis, OpponentTrainingLines.Estimate?)"/>.
    /// </summary>
    internal static List<RepertoireReach.Node> Prioritize(RepertoireReach.Graph graph, IReadOnlyList<string> chapters,
        OpponentTrainingLines.Analysis analysis, IReadOnlyList<RepertoireReach.Node> need, int minOwn)
    {
        if (need.Count == 0) return [];
        var wanted = need.ToDictionary(n => n.Key, StringComparer.Ordinal);
        var preliminary = OpponentTrainingLines.Rank(graph, chapters, analysis,
            new OpponentTrainingLines.Estimate(_ => null, minOwn, new HashSet<string>()));
        var order = new List<RepertoireReach.Node>(need.Count);
        foreach (var line in preliminary.Lines)
            foreach (var node in analysis.Nodes(graph, line.Index))
                if (wanted.Remove(node.Key, out var hit)) order.Add(hit);
        order.AddRange(wanted.Values);                 // (Stellungen, die keine gezeigte Linie hat — der Vollständigkeit halber)
        return order;
    }

    /// <summary>
    /// Die Antwort <c>{ repertoires[{ id, name, colors }], repertoire, color, colors, games, total, lines[…], more }</c>; <c>null</c> = das
    /// verlangte Repertoire gehört dem Nutzer nicht oder ist nicht markiert (→ 404). <c>repertoire</c> = <c>null</c>: alle markierten.
    /// Ohne Farbe die mit den meisten Linien. Je Linie dazu <c>repertoireId</c>/<c>repertoireName</c>.
    /// <paramref name="games"/> wird nur gerufen, wenn es überhaupt Linien gibt.
    /// </summary>
    /// <param name="elo">Elo des Gegners für das Wertungsband der Schätzung (ohne: <see cref="TrainingExplorer.DefaultElo"/>).</param>
    /// <param name="positions">Zusätzlich <c>positions</c>: die Partien des Gegners je Stellung des Repertoires (Schlüssel wie
    /// <see cref="RepertoireReach.Key"/>; <c>n</c> erreicht, <c>y</c> jüngstes Jahr, <c>m</c> SAN → Partien seiner Züge) — für die Anzeige
    /// „in seinen Partien n× erreicht / ab hier keine Partien mehr" im Trainer (Wunsch 2026-11-07), einmal je Sitzung.</param>
    public async Task<JsonObject?> LinesAsync(int userId, Query q, Func<Task<List<OpponentTrainingLines.Game>>> games, CancellationToken ct,
        Func<Task<int?>>? elo = null, string? scope = null, bool positions = false)
    {
        if (await ComputeAsync(userId, q, games, ct, elo: elo, scope: scope) is not { } c) return null;
        var o = new JsonObject
        {
            ["repertoires"] = new JsonArray(c.Repertoires.Select(r => (JsonNode)new JsonObject
            {
                ["id"] = r.Rep.Id, ["name"] = r.Rep.Name,
                ["colors"] = new JsonArray(r.Colors.Select(x => (JsonNode)x.ToString()).ToArray()),
            }).ToArray()),
            ["repertoire"] = c.Selected,
            ["color"] = c.Color?.ToString(),
            ["colors"] = new JsonArray(c.Colors.Select(x => (JsonNode)x.ToString()).ToArray()),
        };
        var lines = c.Ranked?.Lines ?? [];
        var n = Math.Clamp(q.Take ?? DefaultTakeFromConfig, 1, MaxTake);
        o["games"] = c.Ranked?.Games ?? 0;
        o["ownGames"] = c.Ranked?.Games ?? 0;
        o["lichessBand"] = c.Band;
        o["explorerIncomplete"] = c.ExplorerIncomplete;
        o["explorerPending"] = c.ExplorerPending;
        o["explorerRunning"] = c.ExplorerRunning;
        o["total"] = lines.Count;
        o["skippedAlternatives"] = c.SkippedAlternatives;
        o["excludedFirstMove"] = c.Ranked?.ExcludedFirstMove ?? 0;     // widersprechen seinem ersten Zug — nicht in der Liste (2026-11-26)
        var shown = lines.Take(n).ToList();
        var chessable = await ChessableStatusAsync(userId, c, shown.Select(l => l.Index), ct);
        o["lines"] = new JsonArray(shown.Select(l => (JsonNode)new JsonObject
        {
            ["key"] = l.Key,
            ["end"] = l.End,
            ["start"] = l.StartFen,
            ["chapter"] = l.Chapter,
            ["repertoireId"] = c.Mine[l.Index].Rep.Id,
            ["repertoireName"] = c.Mine[l.Index].Rep.Name,
            ["moves"] = new JsonArray(l.Sans.Select(s => (JsonNode)s).ToArray()),
            ["probability"] = Math.Round(l.Probability, 6),
            ["reached"] = l.Reached,
            ["lastYear"] = l.LastYear,
            ["neverReached"] = l.NeverReached,
            ["matched"] = l.Matched,
            ["missing"] = l.Missing,
            ["prefixProbability"] = Math.Round(l.PrefixProbability, 6),
            ["prefixReached"] = l.PrefixReached,
            ["source"] = l.Source,
            ["ownMoves"] = l.OwnMoves,
            ["lichessMoves"] = l.LichessMoves,
            ["lichessFrom"] = l.LichessFrom,
            ["pending"] = l.Pending,
            ["deviationPly"] = l.DeviationPly,
            ["deviationSan"] = l.DeviationSan,
            ["deviationGames"] = l.DeviationGames,
            ["transposedFrom"] = l.TransposedFrom,
            ["bridgeMoves"] = l.BridgeMoves,
            ["chessableLastTrained"] = chessable[l.Index].Status?.LastTrained?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["chessableLevel"] = chessable[l.Index].Status?.Level,
            ["chessableUrl"] = chessable[l.Index].Oid is { } oid ? ChessableLineHistory.VariationUrl(oid) : null,
        }).ToArray());
        o["more"] = Math.Max(0, lines.Count - n);
        if (positions) o["positions"] = PositionsJson(c.Analysis);
        return o;
    }

    /// <summary>Partien des Gegners je Repertoire-Stellung als kompaktes JSON (nur erreichte Stellungen; die Seite am Zug steht im Schlüssel,
    /// <c>m</c> trägt seine Züge nur, wo er am Zug war — die Züge seiner Gegner braucht die Anzeige nicht).</summary>
    internal static JsonObject PositionsJson(OpponentTrainingLines.Analysis? analysis)
    {
        var o = new JsonObject();
        if (analysis is null) return o;
        foreach (var (key, st) in analysis.Stats.OrderBy(x => x.Key, StringComparer.Ordinal))
        {
            if (st.Reached <= 0) continue;
            var moves = new JsonObject();
            foreach (var (next, count) in st.Next.OrderByDescending(x => x.Value).ThenBy(x => x.Key, StringComparer.Ordinal))
                if (st.NextSan.TryGetValue(next, out var san)) moves[san] = count;
            o[key] = new JsonObject { ["n"] = st.Reached, ["y"] = st.LastYear, ["m"] = moves };
        }
        return o;
    }

    // ── Abweichungen (Wunsch 2026-11-07: „trainiere abweichungen") ───────────────────────────────

    /// <summary>
    /// Abweichungen des Gegners vom eigenen Repertoire (<see cref="OpponentDeviations"/>) — dieselben Quellen, Farbwahl und Partien wie
    /// <see cref="LinesAsync"/>, ohne Lichess-Schätzung (eine Abweichung stammt immer aus seinen Partien). Je Abweichung Pfad, Zug,
    /// Partien, erreicht, jüngstes Jahr und die Repertoire-Züge an der Stellung; dazu <c>positions</c> (Pfade + Fortsetzungsbaum, Form wie
    /// bei den Trainingslinien, <c>m</c> nur seine Züge) und <c>elo</c> (für die Maia-Stufe: jüngste Elo bzw. Meldeliste, sonst
    /// <see cref="TrainingExplorer.DefaultElo"/>). <see cref="CacheFor"/> lang gehalten wie die Trainingslinien. <c>null</c> = fremdes Repertoire.
    /// </summary>
    public async Task<JsonObject?> DeviationsAsync(int userId, Query q, Func<Task<List<OpponentTrainingLines.Game>>> games, CancellationToken ct,
        Func<Task<int?>>? elo = null, string? scope = null)
    {
        string? key = null;
        if (scope is not null && cache is not null)
        {
            var stamps = await db.Repertoires.AsNoTracking().Where(r => r.UserId == userId && (r.UseForExtension || r.Id == q.Repertoire))
                .OrderBy(r => r.Id).Select(r => new { r.Id, r.UpdatedAt, r.Color }).ToListAsync(ct);
            var overrides = string.Join(";", q.ChapterColors.Flat.OrderBy(x => x.Key, StringComparer.Ordinal).Select(x => x.Key + "=" + x.Value))
                + "|" + string.Join(";", q.ChapterColors.PerRepertoire.OrderBy(x => x.Key).Select(x => x.Key + ":" + string.Join(",",
                    x.Value.OrderBy(y => y.Key, StringComparer.Ordinal).Select(y => y.Key + "=" + y.Value))));
            // Take wie beim Rechnen geklemmt, die Farbangabe als fester Fingerabdruck (R2-004): sonst ergab jede Zahl und jede bis
            // 200 000 Zeichen lange Angabe einen eigenen, beliebig langen Schlüssel.
            var take = Math.Clamp(q.Take ?? OpponentDeviations.MaxDeviations, 1, OpponentDeviations.MaxDeviations);
            key = $"deviations:{userId}:{scope}:{q.Repertoire}:{q.Color}:{take}:{OverridesKey(overrides)}:"
                  + string.Join(",", stamps.Select(x => $"{x.Id}@{x.UpdatedAt.Ticks}{x.Color}"));
            if (cache.TryGetValue(key, out JsonObject? hit) && hit is not null) return (JsonObject)hit.DeepClone();
        }
        if (await LoadSourcesAsync(userId, q, null, ct) is not { } loaded) return null;
        var o = new JsonObject
        {
            ["repertoires"] = new JsonArray(loaded.Infos.Select(r => (JsonNode)new JsonObject
            {
                ["id"] = r.Rep.Id, ["name"] = r.Rep.Name,
                ["colors"] = new JsonArray(r.Colors.Select(x => (JsonNode)x.ToString()).ToArray()),
            }).ToArray()),
            ["repertoire"] = q.Repertoire,
            ["color"] = loaded.Color?.ToString(),
            ["colors"] = new JsonArray(loaded.Available.Select(x => (JsonNode)x.ToString()).ToArray()),
        };
        var result = loaded.Graph is { } graph ? OpponentDeviations.Find(graph, await games(), Math.Clamp(q.Take ?? OpponentDeviations.MaxDeviations, 1,
            OpponentDeviations.MaxDeviations)) : null;
        o["games"] = result?.Games ?? 0;
        o["elo"] = (elo is null ? null : await elo()) ?? TrainingExplorer.DefaultElo;
        o["total"] = result?.Total ?? 0;
        o["deviations"] = new JsonArray((result?.Deviations ?? []).Select(d => (JsonNode)new JsonObject
        {
            ["path"] = new JsonArray(d.Path.Select(x => (JsonNode)x).ToArray()),
            ["fen"] = d.Fen,
            ["san"] = d.San,
            ["games"] = d.Games,
            ["reached"] = d.Reached,
            ["lastYear"] = d.LastYear,
            ["repertoire"] = new JsonArray(d.Repertoire.Select(x => (JsonNode)x).ToArray()),
        }).ToArray());
        o["more"] = Math.Max(0, (result?.Total ?? 0) - (result?.Deviations.Count ?? 0));
        var pos = new JsonObject();
        foreach (var (k, st) in (result?.Positions ?? new()).OrderBy(x => x.Key, StringComparer.Ordinal))
        {
            var moves = new JsonObject();
            foreach (var (san, count) in st.Moves.OrderByDescending(x => x.Value).ThenBy(x => x.Key, StringComparer.Ordinal)) moves[san] = count;
            pos[k] = new JsonObject { ["n"] = st.Reached, ["y"] = st.LastYear, ["m"] = moves };
        }
        o["positions"] = pos;
        if (key is not null) cache!.Set(key, (JsonObject)o.DeepClone(), CacheFor);
        return o;
    }

    // ── Trainings-Repertoire anlegen ─────────────────────────────────────────────────────────────

    /// <summary>So viele Linien kommen in ein Trainings-Repertoire, wenn die Anfrage kein <c>take</c> nennt. Nennt sie eins (die auf
    /// der Karte gewählte Linienzahl, Wunsch 2026-11-25), gilt dieses — geklemmt auf 1…<see cref="MaxTake"/> wie die Liste.</summary>
    public const int MaxRepertoireLines = 50;

    /// <summary>Linienzahl des Trainings-Repertoires: <paramref name="take"/> (1…<see cref="MaxTake"/>), sonst die Vorgabe.</summary>
    internal int RepertoireTake(int? take) =>
        take is { } t ? Math.Clamp(t, 1, MaxTake) : Math.Min(DefaultTakeFromConfig, MaxRepertoireLines);

    public sealed record Created(int Id, string Name, int Lines, bool Replaced);

    /// <summary>Das Quell-Repertoire heißt selbst wie das Ziel („Prep: … Jahr") und ist die EINZIGE Quelle — Ersetzen würde es
    /// überschreiben → 400 <c>{ reason: "sameRepertoire" }</c>. (Unter mehreren Quellen wird es nur ausgenommen.)</summary>
    public sealed class SameRepertoireException(string name)
        : DomainValidationException($"Das gewählte Repertoire heißt selbst „{name}“ — es würde sich selbst überschreiben. Bitte ein anderes wählen oder es umbenennen.");

    /// <summary>Es gibt schon ein eigenes Repertoire mit dem Zielnamen und es wurde nicht <c>replace</c> verlangt → 409
    /// <c>{ reason: "exists", id, name }</c>; nichts ist geschrieben (Wunsch 2026-10-08: Rückfrage nur, wenn wirklich eins da ist).</summary>
    public sealed class RepertoireExistsException(int id, string name) : ConflictException($"Es gibt schon ein Repertoire „{name}“.")
    {
        public int Id { get; } = id;
        public string Name { get; } = name;
    }

    /// <summary>Damit beginnt der Name jedes Trainings-Repertoires — daran erkennt <see cref="PrepHistoryService"/> auch die
    /// älteren ohne <c>OpponentJson</c>.</summary>
    public const string RepertoirePrefix = "Prep: ";

    /// <summary>Name des Trainings-Repertoires: „Prep: Huber, Franz 2026".</summary>
    public static string RepertoireName(string opponent, int year)
    {
        var name = $"{RepertoirePrefix}{(string.IsNullOrWhiteSpace(opponent) ? "?" : opponent.Trim())} {year.ToString(CultureInfo.InvariantCulture)}";
        return name.Length <= 200 ? name : name[..200];
    }

    private static readonly Regex TrailingYear = new(@"\s+\d{4}$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    /// <summary>Umkehrung von <see cref="RepertoireName"/>: „Prep: Huber, Franz 2026" → „Huber, Franz" (Präfix und das angehängte
    /// Jahr weg). <c>null</c>, wenn der Name nicht so beginnt oder kein Gegner drinsteht („Prep: ? 2026").</summary>
    public static string? OpponentOfRepertoireName(string? name)
    {
        if (name is null || !name.StartsWith(RepertoirePrefix, StringComparison.Ordinal)) return null;
        var rest = TrailingYear.Replace(name[RepertoirePrefix.Length..].Trim(), "").Trim();
        return rest.Length == 0 || rest == "?" ? null : rest;
    }

    /// <summary>Beschreibung des angelegten „Prep: …" (Wunsch 2026-10-10): aus Sicht des Gegners UND eigener Farbe ausgeschrieben —
    /// „(Weiß)" hinter dem Gegnernamen war mehrdeutig (gemeint war die eigene Farbe). <paramref name="myColor"/> = die eigene Farbe
    /// ('w'/'b'), <paramref name="sources"/> = nur die Repertoires, aus denen Linien stammen.
    /// <paramref name="excludedFirstMove"/> = Linien, die seinem ersten Zug widersprechen und deshalb fehlen (2026-11-26).</summary>
    internal static string Description(string opponent, char myColor, IReadOnlyList<string> sources, DateTime when, int games, int picked, int total,
        int skippedAlternatives = 0, int excludedFirstMove = 0)
    {
        var mine = myColor == 'b' ? "Schwarz" : "Weiß";
        var his = myColor == 'b' ? "Weiß" : "Schwarz";
        var who = string.IsNullOrWhiteSpace(opponent) ? "?" : opponent.Trim();
        var description = $"Trainingslinien gegen {who} — er hat {his}, ich spiele {mine} — aus "
                          + string.Join(", ", sources.Select(n => $"„{n}“")) + ", "
                          + $"{when.ToString("dd.MM.yyyy", CultureInfo.InvariantCulture)}, {games} Partien gezählt, "
                          + $"{picked} von {total} Linien übernommen."
                          + (excludedFirstMove > 0
                              ? $" {excludedFirstMove} {(excludedFirstMove == 1 ? "Linie" : "Linien")} ausgelassen, weil er dort in seinen Partien nie so spielt."
                              : "")
                          + (skippedAlternatives > 0 ? $" {skippedAlternatives} ungelernte Alternativen ausgelassen." : "");
        return description.Length > 1000 ? description[..997] + "…" : description;
    }

    /// <summary>
    /// „Show me lines to train" (Wunsch 2026-10-07): legt dem Nutzer ein Repertoire „Prep: &lt;Gegner&gt; &lt;Jahr&gt;" an — die
    /// gereihten Linien aller markierten Repertoires der Farbe (bzw. des gewählten), höchstens <c>q.Take</c> (ohne:
    /// <see cref="MaxRepertoireLines"/>) quer über alle, in dieser Reihenfolge, je Linie der UNVERÄNDERTE PGN-Abschnitt aus ihrem Repertoire. Ein markiertes
    /// Repertoire mit dem Zielnamen (ein früher erzeugtes „Prep: …", angehakt) wird als Quelle ausgenommen; ist es die einzige,
    /// <see cref="SameRepertoireException"/>. Gibt es schon ein eigenes mit dem Namen, wird dessen Inhalt ersetzt (Id, Häkchen und
    /// Trainingsstand je Linien-Schlüssel bleiben). Angelegt und befüllt über <see cref="RepertoireService"/>.
    /// <c>null</c> = Repertoire fremd/nicht markiert; <see cref="DomainValidationException"/>, wenn es keine Linien gibt.
    /// </summary>
    /// <param name="replace">Ein gleichnamiges eigenes Repertoire ersetzen; sonst <see cref="RepertoireExistsException"/>.</param>
    /// <param name="trainer">Gegner, den das Repertoire dauerhaft behält (<see cref="CreateRequest.Opponent"/>; Farbe = die
    /// ermittelte eigene) — auch beim Ersetzen neu gesetzt. <c>null</c> = keiner.</param>
    public async Task<Created?> CreateRepertoireAsync(int userId, string opponent, Query q,
        Func<Task<List<OpponentTrainingLines.Game>>> games, CancellationToken ct, Func<Task<int?>>? elo = null, bool replace = false,
        string? scope = null, RepertoireOpponentDto? trainer = null)
    {
        var now = DateTime.UtcNow;
        var name = RepertoireName(opponent, now.Year);
        if (await ComputeAsync(userId, q, games, ct, exclude: name, elo: elo, scope: scope) is not { } c) return null;
        if (c.Sources.Count == 0) throw new DomainValidationException("Kein Repertoire ist für die Vorbereitung freigegeben.");
        if (c.Ranked is { Lines.Count: 0, ExcludedFirstMove: > 0 })
            throw new DomainValidationException("Keine Linie der markierten Repertoires passt zu seinen Partien — er eröffnet dort immer anders.");
        if (c.Ranked is not { Lines.Count: > 0 } ranked) throw new DomainValidationException("Die markierten Repertoires haben für diese Farbe keine Linien.");

        var n = RepertoireTake(q.Take);
        var picked = ranked.Lines.Take(n).ToList();
        // je Linie der Chessable-Stand (zuletzt trainiert, Stufe, Fehler je Zug, Link) — Züge und Schlüssel bleiben unverändert
        var chessable = await ChessableStatusAsync(userId, c, picked.Select(l => l.Index), ct);
        var pgn = string.Join("\n\n", picked.Select(l =>
        {
            var section = c.Mine[l.Index].Section;
            if (l.TransposedFrom is not null) return TransposedSection(section, l);   // Zugumstellung: ab der gemeinsamen Stellung
            var (oid, status) = chessable[l.Index];
            if (oid is null) return section.Raw.Trim();     // keine Chessable-Linie: unverändert
            return ChessableLineHistory.Annotate(section.Raw.Trim(), status, oid, !FenFields.WhiteToMove(section.Parsed.StartFen ?? ""),
                StartMoveNumber(section.Parsed.StartFen));
        })) + "\n";

        // nur die Repertoires, die wirklich Linien beigesteuert haben — in der Reihenfolge der Quellen
        var contributed = c.Sources.Where(r => picked.Any(l => c.Mine[l.Index].Rep.Id == r.Id)).Select(r => r.Name).ToList();
        var description = Description(opponent, c.Color ?? 'w', contributed, now, ranked.Games, picked.Count, ranked.Lines.Count,
            c.SkippedAlternatives, ranked.ExcludedFirstMove);
        var sourceIds = c.Sources.Select(r => r.Id).ToList();
        var kinds = await db.Repertoires.AsNoTracking().Where(r => sourceIds.Contains(r.Id)).Select(r => r.Kind).Distinct().ToListAsync(ct);
        var kind = kinds.Count == 1 ? kinds[0] : RookHub.Api.Models.RepertoireKind.None;

        var existing = await db.Repertoires.AsNoTracking().Where(r => r.UserId == userId && r.Name == name)
            .OrderBy(r => r.Id).Select(r => (int?)r.Id).FirstOrDefaultAsync(ct);
        if (existing is { } there && !replace) throw new RepertoireExistsException(there, name);
        // Die Farbe steht fest: am Repertoire selbst, sonst riete die Erkennung an der Auswahl der Linien.
        var color = c.Color?.ToString();
        int id;
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        if (existing is { } old)
        {
            id = old;
            // Erst die neue Datei, dann die alten weg: scheitert das Speichern, bleibt das bisherige Repertoire ganz.
            var replaced = await db.RepertoireFiles.AsNoTracking().Where(f => f.RepertoireId == id && !f.IsOwnLines).Select(f => f.Id).ToListAsync(ct);
            await repertoires.UploadFileAsync(id, userId, "prep-training.pgn", stream, replacedFileIds: replaced);
            foreach (var fileId in replaced) await repertoires.DeleteFileAsync(id, fileId, userId);
            await ReleaseChapterColorsAsync(userId, id, ct);
            await repertoires.UpdateAsync(id, userId, new UpdateRepertoireDto { Description = description, Kind = kind, Color = color });
        }
        else
        {
            id = (await repertoires.CreateAsync(userId, new CreateRepertoireDto
            {
                Name = name, Description = description, Kind = kind, UseForExtension = false, Color = color,
            })).Id;
            try { await repertoires.UploadFileAsync(id, userId, "prep-training.pgn", stream); }
            catch
            {
                await repertoires.DiscardNewAsync(id, userId);
                throw;
            }
        }
        // Gegner merken (Wunsch 2026-11-07): der Trainer zeigt Gegner-Zeile + Reihenfolge auch ohne ?opponent= in der Adresse
        if (await db.Repertoires.FirstOrDefaultAsync(r => r.Id == id, ct) is { } entity)
        {
            if (trainer is not null) trainer.Color = color;
            entity.OpponentJson = trainer?.ToJson();
            await db.SaveChangesAsync(ct);
        }
        return new Created(id, name, picked.Count, existing is not null);
    }

    /// <summary>Beim Ersetzen: eigene Kapitelfarben zurück auf „Automatisch“ — sie gingen der Farbe des Repertoires sonst vor. Auch die
    /// gleichfarbigen: frühere Fassungen schrieben sie über `?trainColor=` für jedes Kapitel fest, ohne dass der Nutzer gewählt hat.</summary>
    private async Task ReleaseChapterColorsAsync(int userId, int repertoireId, CancellationToken ct)
    {
        var pref = await db.RepertoireTrainingPrefs.FirstOrDefaultAsync(p => p.UserId == userId && p.RepertoireId == repertoireId, ct);
        var own = RepertoireTrainingService.ReadChapterColors(pref?.ChapterColorsJson, withAuto: true);
        if (pref is null || own is null || own.Values.All(v => v == RepertoireTrainingService.AutoChapterColor)) return;
        pref.ChapterColorsJson = JsonSerializer.Serialize(own.Keys.ToDictionary(k => k,
            _ => RepertoireTrainingService.AutoChapterColor, StringComparer.Ordinal));
        pref.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    // ── Elo des Gegners (Wertungsband der Schätzung) ─────────────────────────────────────────────

    /// <summary>Spieler des Bestands: die jüngste Elo aus seinen Partien, sonst seine höchste.</summary>
    public async Task<int?> PrepEloAsync(int playerId, short? maxElo, CancellationToken ct) =>
        await PrepAccountSearch.LatestEloAsync(db, playerId, ct) ?? maxElo;

    /// <summary>Ligaspieler: die Elo aus der jüngsten Meldeliste (international, sonst national).</summary>
    public async Task<int?> LeagueEloAsync(string fide, CancellationToken ct) =>
        await db.LeaguePlayers.AsNoTracking().Where(p => p.FideId == fide && (p.EloI != null || p.EloN != null))
            .OrderByDescending(p => p.Tnr).Select(p => p.EloI ?? p.EloN).FirstOrDefaultAsync(ct);

    // ── Partien von LeagueHub ────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Die Partien eines Ligaspielers wie seine Karte: alle Brettpartien (fremde + Vereinspartien, ohne eigene Startstellung) und —
    /// nur für Spieler von LeagueHub, wie Baum und Profil — die Online-Partien nach <paramref name="filter"/>. Liest nur über
    /// <see cref="LeagueProfileStore"/>; dort ändert sich nichts.
    /// </summary>
    public async Task<(string Name, List<OpponentTrainingLines.Game> Games)> LeagueGamesAsync(string fide, LeagueProfileStore.TreeFilter filter,
        CancellationToken ct)
    {
        var cutoff = filter.Years is { } y ? DateTime.UtcNow.AddYears(-y) : (DateTime?)null;
        var result = new List<OpponentTrainingLines.Game>();
        // der Name auch ohne Brettpartien (Online-Filter) — für den Namen des Trainings-Repertoires
        var (name, board) = await new LeagueProfileStore(db).GamesAsync(fide, ct);
        if (filter.Board)
        {
            foreach (var g in board)
            {
                var c = LeagueProfileBuilder.ColorOf(g, fide, name);
                if (c is null) continue;
                if (g.Headers.TryGetValue("FEN", out var fen) && !string.IsNullOrWhiteSpace(fen)) continue;
                int? year = g.Headers.TryGetValue("Date", out var d) && d.Length >= 4 && d[..4].All(char.IsDigit)
                    ? int.Parse(d[..4], CultureInfo.InvariantCulture) : null;
                if (cutoff is { } cut && (year is null || year < cut.Year)) continue;
                var moveText = PgnParser.SplitGames(g.Raw).Select(x => x.MoveText).FirstOrDefault() ?? "";
                result.Add(new(PgnParser.ExtractMainlineSans(moveText), c == "w", year));
            }
        }
        if (filter.Online && (await db.LeaguePlayerProfiles.AnyAsync(p => p.FideId == fide, ct)
                              || await LeagueOnlineAccountService.LeagueKnowsAsync(db, fide, ct)))
        {
            foreach (var g in await LeagueProfileStore.OnlineGames(db, fide, filter, cutoff)
                         .Select(g => new { g.Line, g.White, g.PlayedAt }).ToListAsync(ct))
                result.Add(new(g.Line.Split(' ', StringSplitOptions.RemoveEmptyEntries), g.White, g.PlayedAt.Year));
        }
        return (name, result);
    }

    // ── Repertoire: Abschnitte und Farben wie im Trainer ─────────────────────────────────────────

    private static readonly Regex EventSplit = new(@"(?=\[Event\s)", RegexOptions.Compiled);

    /// <summary>Die Abschnitte des Repertoires OHNE Info-Linien (Erklärungen) — der Trainer fragt sie nicht ab
    /// (<c>isInfoLineGame</c> in <c>repertoire-info-line.util.ts</c>, dieselben zwei Merkmale).</summary>
    internal static List<ParsedSection> Sections(string pgn) => RawSections(pgn).Select(x => x.Parsed).ToList();

    /// <summary>Wie <see cref="Sections"/>, je Abschnitt mit seinem unveränderten PGN-Text.</summary>
    internal static List<Section> RawSections(string pgn) =>
        EventSplit.Split(pgn ?? "")
            .Where(s => !string.IsNullOrWhiteSpace(s) && !RepertoireChapterColors.IsInfo(s))
            .SelectMany(raw => PgnMoveTree.ParseSections(raw).Select(p => new Section(raw, p)))
            .ToList();

    /// <summary>Nimmt <see cref="RepertoireReach.Build"/> diesen Abschnitt? (Eine unbrauchbare <c>[FEN]</c> lässt es ihn auslassen.)</summary>
    private static bool Loadable(ParsedSection s)
    {
        if (s.StartFen is null) return true;
        try { Chess.ChessBoard.LoadFromFen(s.StartFen); return true; }
        catch { return false; }
    }

    private static string Chapter(ParsedSection s) => RepertoireChapterColors.Chapter(s);

    private static readonly Regex GamesOrExercises = new(
        // Partiesammlungen
        @"\b(reference|model|illustrative|sample|annotated|instructive|additional|student|inspirational|example)\s+(master\s+)?games?\b"
        + @"|\bgames?\s+examples?\b|\bgames?\s+for\s+self-study\b|\w['’]s\s+games\b"
        + @"|\b(referenz|muster|beispiel|modell)partien?\b|\bpartidas?\s+(modelo|de\s+referencia)\b|^game\s+\d+$"
        // Übungen / Tests
        + @"|\bexercises?\b|\bpuzzles?\b|\bquiz(zes)?\b|\bdrills?\b|\bmemory\s+markers?\b|\bself-study\b|\bejercicios?\b"
        + @"|übungen\b|aufgaben\b|\b(final|basic)\s+test\b|^tests?$|\btest\s+positions?\b|\btraining\s+positions?\b"
        + @"|\b(abschluss|eingangs)tests?\b"
        // Taktik-Sammlungen
        + @"|\btactics\b|\btactical\s+(ideas?|motifs?|patterns?|themes?)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

    /// <summary>Kapitel, die kein Repertoire sind, sondern Partien oder Aufgaben — sie fallen aus Trainingslinien, „Prep: …" und
    /// Abweichungen heraus (Kapitel = <c>[Black]</c>, Groß/klein egal):
    /// <list type="bullet">
    /// <item>Partiesammlungen: „Reference Games", „IV.D4) Other Sicilians: Model Games", „Illustrative Master Games", „Instructive
    /// Games", „VIII) Additional Games For Self-Study", „Other Game Examples", „Kamil's Games", „Musterpartien", „Partidas Modelo",
    /// „Partidas de referencia", „Game 3" (0.894.1, erweitert 0.994.1);</item>
    /// <item>Übungen/Tests (0.994.1, Prod Repertoire 308: Taktikaufgabe „Howell vs. Wahls" aus „VII) Tactical Exercises" — mit allen
    /// Partiezügen ab der Grundstellung, 3.d4 statt des eigenen 3.Sc3): „… Exercises", „Puzzles", „Tactics Quiz", „… drills",
    /// „Memory markers", „Final Test", „Tests", „Test Positions", „Training Positions", „Abschlusstest", „Übungen", „Ejercicios";</item>
    /// <item>Taktik-Sammlungen: das Wort „Tactics" („Thematic Tactics", „2b) Jobava London Sub-Sidelines: Tactics") und „Tactical
    /// Ideas/Motifs/Patterns/Themes".</item>
    /// </list>
    /// Es bleiben u. a. „Center Game", „Scotch Game 4...Qh4", „Italian Game: …", „Learning the Game", „Middlegame Play Examples",
    /// „Lesson 4: Sveshnikov - The Tactical 9.Bxf6", „Practical Endgames", „Practice Your Move Orders", „Testing Quickstarter".</summary>
    internal static bool IsGamesOrExercisesChapter(string? chapter) =>
        !string.IsNullOrWhiteSpace(chapter) && GamesOrExercises.IsMatch(chapter.Trim());

    /// <summary>Eigene Festlegungen aus der Adresse bzw. dem Rumpf — flach (<c>{ "Kapitel": "w" }</c>) oder je Repertoire
    /// (<c>{ "7": { "Kapitel": "b" } }</c>), auch gemischt; Unlesbares zählt als „keine".</summary>
    internal static ChapterOverrides ParseOverrides(string? json)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > 200_000) return ChapterOverrides.None;
        JsonObject? root;
        try { root = JsonNode.Parse(json) as JsonObject; }
        catch (JsonException) { return ChapterOverrides.None; }
        if (root is null) return ChapterOverrides.None;
        var flat = new Dictionary<string, char>(StringComparer.Ordinal);
        var per = new Dictionary<int, IReadOnlyDictionary<string, char>>();
        foreach (var (k, v) in root)
        {
            if (v is JsonObject inner && int.TryParse(k, NumberStyles.None, CultureInfo.InvariantCulture, out var id))
            {
                var m = new Dictionary<string, char>(StringComparer.Ordinal);
                foreach (var (ck, cv) in inner) Put(m, ck, cv);
                per[id] = m;
            }
            else Put(flat, k, v);
        }
        return new ChapterOverrides(flat, per);

        static void Put(Dictionary<string, char> into, string chapter, JsonNode? value)
        {
            if (into.Count >= 2000 || value is not JsonValue jv || !jv.TryGetValue<string>(out var c) || c is not ("w" or "b")) return;
            into[chapter.Trim()] = c[0];
        }
    }
}
