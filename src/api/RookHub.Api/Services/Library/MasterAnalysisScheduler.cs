using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Analysiert den Bibliotheksbestand — die Meisterpartien — im Hintergrund. Wunsch 2026-09-28: „zu den gleichen Zeiten
/// wie die Übersetzung auch Analyse der Meisterpartien, auf allen 16 Direktengines, aber wenn ein anderer Auftrag
/// reinkommt, hat der Vorrang".
///
/// <para><b>Wann</b>: außerhalb der Sperrzeiten der Spark (<see cref="QuietHours"/>, dieselbe Angabe wie die
/// Übersetzung — Mo–Do 08–17 und Fr 08–14 gesperrt). In der Sperrzeit legt der Takt keine Partie an, und die gerade
/// laufende reiht keine Stellungen mehr ein (<c>GameAnalysisPump.EnqueueNextAsync</c>); was schon eingereiht ist,
/// rechnet noch zu Ende — höchstens ein Block.</para>
///
/// <para><b>Wo</b>: auf den Hintergrund-Engines des Besitzers. Vorgabe ist der Haus-Engine-Besitzer (Admin mit „als
/// Haus-Engine teilen"), abweichend <c>MasterAnalysis:OwnerUserId</c>. Die Analysen gehören ihm, erscheinen aber in
/// keiner seiner Listen und nicht in der Reihenfolge seiner eigenen Partien (<see cref="GameAnalysisOrigin.Library"/>).</para>
///
/// <para><b>Vorrang</b>: jeder Auftrag der Meisterpartien ist Hintergrundarbeit. Der Worker nimmt ihn nur, wenn für die
/// Engine nichts anderes wartet, und ein neu eingereihter normaler Auftrag verdrängt ihn sogar, wenn er schon rechnet
/// (<see cref="IAnalysisJobControl.PreemptBackground"/>) — er geht auf Paused und rechnet danach weiter.</para>
///
/// <para><b>Menge</b>: so viel, dass alle Engines Arbeit haben — eine neue Partie erst, wenn die laufenden zusammen
/// weniger offene Stellungen haben, als Engines da sind (derselbe „Schwanz" wie in 0.543.0: sonst stünden am Ende jeder
/// Partie fast alle Engines still). Reihenfolge: zuerst die kommentierten Partien — an ihnen hängen die Erklärungen und
/// „Frag die Kommentare" —, danach die übrigen, jeweils nach Id.</para>
///
/// <para><b>Vereinspartien zuerst</b> (Wunsch 2026-09-28: „wirf die Partien aus dem Vereinsverzeichnis auch immer in die
/// Analyse"): jede Partie der LeagueHub-Vereins-Datenbank (<see cref="LeagueClubGame"/>) ohne Analyse kommt VOR der
/// nächsten Meisterpartie dran (<see cref="GameAnalysisOrigin.Club"/>) — derselbe Weg, dieselben Zeiten, derselbe Vorrang
/// jedes anderen Auftrags. Es sind wenige, und eine neu hochgeladene ist so beim nächsten Takt im Fenster eingereiht.</para>
///
/// <para>Abschalten: <c>MasterAnalysis:Enabled=false</c>. Takt <c>MasterAnalysis:TickSeconds</c> (Vorgabe 30).</para>
/// </summary>
public class MasterAnalysisScheduler : BackgroundService, IBackgroundJobInfo
{
    // ── Admin-Schalter „Hintergrundjobs pausieren" (BackgroundPause): Takt fällt bei Pause aus.
    private PauseGate? _pauseGate;
    private PauseGate Pause => _pauseGate ??= new PauseGate(nameof(MasterAnalysisScheduler), _logger);
    /// <inheritdoc/>
    public bool PausableByAdmin => true;
    /// <inheritdoc/>
    public DateTime? LastTickUtc => _pauseGate?.LastTickUtc;

    private readonly IServiceScopeFactory _scopes;
    private readonly QuietHours _quiet;
    private readonly ILogger<MasterAnalysisScheduler> _logger;
    private readonly bool _enabled;
    private readonly int? _configuredOwner;
    private readonly TimeSpan _tick;
    private readonly TimeSpan _initialDelay;

    // Stand des Durchgangs, nur im Speicher: erst die kommentierten Partien aufsteigend nach Id, dann die übrigen. Nach
    // einem Neustart beginnt er vorn — was schon eine Analyse hat, fällt über NOT EXISTS heraus, das kostet einmal einen
    // Lauf über die Primärschlüssel.
    private bool _uncommentedPhase;
    private int _cursor;
    private readonly HashSet<int> _unplayable = [];
    private readonly HashSet<int> _unplayableClub = [];

    private readonly League.LeagueAnalysisQueue _league;
    private readonly IReadOnlySet<string> _explicitOnly;

    public MasterAnalysisScheduler(IServiceScopeFactory scopes, QuietHours quiet, IConfiguration config,
        ILogger<MasterAnalysisScheduler> logger, League.LeagueAnalysisQueue league)
    {
        _league = league;
        _scopes = scopes;
        _quiet = quiet;
        _logger = logger;
        _enabled = config.GetValue<bool?>("MasterAnalysis:Enabled") ?? true;
        _configuredOwner = config.GetValue<int?>("MasterAnalysis:OwnerUserId");
        _explicitOnly = ExplicitOnlyEngines.From(config);
        _tick = TimeSpan.FromSeconds(Math.Clamp(config.GetValue<int?>("MasterAnalysis:TickSeconds") ?? 30, 5, 600));
        _initialDelay = TimeSpan.FromSeconds(Math.Clamp(config.GetValue<int?>("MasterAnalysis:InitialDelaySeconds") ?? 180, 0, 3600));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_enabled)
        {
            _logger.LogInformation("Meisterpartien-Analyse abgeschaltet (MasterAnalysis:Enabled=false)");
            return;
        }
        // Nach einem Deploy erst die Engines anmelden lassen, bevor die erste Partie sie anspricht.
        try { await Task.Delay(_initialDelay, stoppingToken); }
        catch (OperationCanceledException) { return; }

        while (!stoppingToken.IsCancellationRequested)
        {
            if (await Pause.SkipAndWaitAsync(_scopes, _tick, stoppingToken)) continue;
            try
            {
                using var scope = _scopes.CreateScope();
                await TickOnceAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(),
                    scope.ServiceProvider.GetRequiredService<GameAnalysisService>(), stoppingToken);
                Pause.MarkTick();
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { _logger.LogError(ex, "Meisterpartien-Analyse: Takt fehlgeschlagen"); }

            try { await Task.Delay(_tick, stoppingToken); }
            catch (OperationCanceledException) { break; }
        }
        await _league.Building;   // ein laufender Aufbau bricht mit stoppingToken ab; er soll nicht nach dem Container-Ende weiterlesen
    }

    /// <summary>Ein Takt: legt höchstens EINE Partie an — eine Vereinspartie, sonst eine Meisterpartie — und liefert ihre
    /// Analyse-Id (sonst <c>null</c>).</summary>
    internal async Task<int?> TickOnceAsync(AppDbContext db, GameAnalysisService analyses, CancellationToken ct)
    {
        var owner = await OwnerAsync(db, ct);
        if (owner is null) return null;
        if (await ExpediteWantedAsync(db, analyses, owner.UserId, ct) is { } expedited) return expedited;
        // Nicht mehr pauschal „Sperrzeit = Stillstand" (0.679.0): eine Engine, deren Client einen Zeitplan meldet,
        // rechnet nach DIESEM; nur Engines ohne Meldung halten sich an die Sperrzeiten von RookHub. Steht gerade
        // keine einzige zur Verfuegung, legt der Takt nichts an — genau das alte Verhalten in der Sperrzeit.
        var usable = await EngineAvailability.UsableAsync(db, owner.UserId,
            ExplicitOnlyEngines.Automatic(owner.BackgroundEngines, _explicitOnly), batch: true, _quiet, _quiet.Now, ct);
        if (usable.Count == 0) return null;
        // Vereinspartien warten nicht auf den Bestand (Wunsch 2026-11-09): sie stünden sonst hinter einer laufenden Liga- oder
        // Meisterpartie, obwohl ihre Aufträge in der Rangfolge davor kommen (JobPriority).
        var club = await NextClubGameAsync(db, ct);
        if (club is not null)
        {
            try
            {
                var dto = await analyses.CreateClubBatchAsync(owner.UserId, club.Id, club.Pgn, ct);
                _logger.LogInformation("Vereinspartie {LeagueClubGameId} eingereiht (Analyse {AnalysisId}, {Plies} Halbzüge)",
                    club.Id, dto.Id, dto.PlyCount);
                return dto.Id;
            }
            catch (ArgumentException ex)
            {
                _unplayableClub.Add(club.Id);
                _logger.LogWarning("Vereinspartie {LeagueClubGameId} übersprungen: {Reason}", club.Id, ex.Message);
                return null;
            }
        }

        var slots = usable.Count;

        var open = await db.GameAnalyses
            // Die zweite Engine der Vereinspartien (EngineId gesetzt, 0.684.0) rechnet auf eigener Hardware — zählt hier nicht.
            .Where(g => (g.Origin == GameAnalysisOrigin.Library || g.Origin == GameAnalysisOrigin.Club || g.Origin == GameAnalysisOrigin.League)
                && g.EngineId == null
                && (g.Status == GameAnalysisStatus.Pending || g.Status == GameAnalysisStatus.Running))
            .SumAsync(g => g.Positions.Count(p => p.CandidatesJson == null), ct);
        if (open >= slots) return null;

        // Liga-Partien aktueller Ligaspieler (0.665.0): nach den Vereinspartien, vor den Meisterpartien
        // Die Liste entsteht im Hintergrund; bis zur ersten nach einem Neustart wartet der Takt, statt Meisterpartien vorzuziehen
        // (Vereinspartien oben warten nicht mit).
        if (!_league.RefreshIfDue(DateTime.UtcNow, ct)) return null;
        if (await _league.NextAsync(db, ct) is { } next)
        {
            try
            {
                var dto = await analyses.CreateLeagueBatchAsync(owner.UserId, next.Item.Pgn, next.MovesHash, ct);
                _logger.LogInformation("Liga-Partie eingereiht (Analyse {AnalysisId}, {Plies} Halbzüge, Gegner nächste Runde: {Opponent})",
                    dto.Id, dto.PlyCount, next.Item.Opponent);
                return dto.Id;
            }
            catch (ArgumentException ex)
            {
                _league.Skip(next.Item.Key);
                _logger.LogWarning("Liga-Partie übersprungen: {Reason}", ex.Message);
                return null;
            }
            catch
            {
                _league.Retry(next.Item.Key);
                throw;
            }
        }

        var game = await NextGameAsync(db, ct);
        if (game is null) return null;
        _cursor = game.Id;
        try
        {
            var dto = await analyses.CreateLibraryBatchAsync(owner.UserId, game.Id, game.Pgn,
                LibraryGameService.TitleOf(game), ct);
            _logger.LogInformation("Meisterpartie {LibraryGameId} eingereiht (Analyse {AnalysisId}, {Plies} Halbzüge)",
                game.Id, dto.Id, dto.PlyCount);
            return dto.Id;
        }
        catch (ArgumentException ex)
        {
            // Unspielbares PGN: merken und weiter — sonst stünde der Stapel an dieser einen Partie.
            _unplayable.Add(game.Id);
            _logger.LogWarning("Meisterpartie {LibraryGameId} übersprungen: {Reason}", game.Id, ex.Message);
            return null;
        }
    }

    /// <summary>Der Besitzer, auf dessen Hintergrund-Engines gerechnet wird — mit mindestens einer Engine. Fest
    /// eingestellt (<c>MasterAnalysis:OwnerUserId</c>) oder die Haus-Engine nach derselben Regel wie Punktepartie und
    /// Zugvergleich (<see cref="EngineOwnerResolver.HouseOwnerAsync"/>, A4-011).</summary>
    private Task<LichessEngineCredential?> OwnerAsync(AppDbContext db, CancellationToken ct) => OwnerAsync(db, _configuredOwner, ct);

    /// <inheritdoc cref="OwnerAsync(AppDbContext, CancellationToken)"/>
    /// <remarks>Auch für die Vorausanalyse laufender Ligapartien (<see cref="League.ClubBroadcastPreAnalysis"/>, 1.034.0): sie
    /// rechnet auf demselben Konto wie die spätere Analyse — nur dann übernimmt diese die Aufträge.</remarks>
    internal static async Task<LichessEngineCredential?> OwnerAsync(AppDbContext db, int? configuredOwner, CancellationToken ct)
    {
        if (configuredOwner is not int id) return await EngineOwnerResolver.HouseOwnerAsync(db, ct);
        var cred = await db.LichessEngineCredentials.AsNoTracking()
            .FirstOrDefaultAsync(c => c.UserId == id && c.BackgroundEngineIds != null, ct);
        return cred is not null && cred.BackgroundEngines.Count > 0 ? cred : null;
    }

    /// <summary>
    /// Vereinspartien, auf die jemand wartet (0.922.0) — unabhängig von Sperrzeit und freien Plätzen: eine angeforderte
    /// Zusammenfassung (Verein oder eigene an einem Verweis). Seit 1.051.5 NICHT mehr ein bloßer Eintrag in „Meine
    /// Partien" (Massen-Upload 29.11.2026), und die Aufträge laufen auf Stufe „Waiting“, nie „Interactive“. Fehlt die Analyse, wird sie als
    /// <see cref="GameAnalysis.Expedited"/> angelegt; steht eine noch offene im Stapel und ist eine Zusammenfassung angefordert,
    /// wird sie umgestellt (samt schon eingereihter Aufträge). → Id einer neu angelegten Analyse, sonst <c>null</c>.
    /// </summary>
    internal async Task<int?> ExpediteWantedAsync(AppDbContext db, GameAnalysisService analyses, int ownerUserId, CancellationToken ct)
    {
        var summaries = db.ClubGameSummaries.Where(s => s.Status == ClubGameSummaryStatus.Requested || s.Status == ClubGameSummaryStatus.Running)
            .Select(s => s.ClubGameId);
        // Eigene Zusammenfassung an einem Eintrag, der auf die Vereinspartie zeigt (0.923.0): dieselbe Analyse, also auch sie
        var ownWanted = from s in db.OwnGameSummaries
                        where s.Status == ClubGameSummaryStatus.Requested || s.Status == ClubGameSummaryStatus.Running
                        join g in db.SavedGames on s.SavedGameId equals g.Id
                        where g.LeagueClubGameId != null
                        select g.LeagueClubGameId!.Value;
        var waiting = db.GameAnalyses.Where(a => a.Origin == GameAnalysisOrigin.Club && a.EngineId == null && !a.Expedited
            && a.LeagueClubGameId != null && (summaries.Contains(a.LeagueClubGameId.Value) || ownWanted.Contains(a.LeagueClubGameId.Value))
            && (a.Status == GameAnalysisStatus.Pending || a.Status == GameAnalysisStatus.Running
                || (a.Status == GameAnalysisStatus.Done && a.RefineDepth != null && a.RefinedAt == null)));
        foreach (var a in await waiting.ToListAsync(ct))
        {
            a.Expedited = true;
            var jobIds = db.GameAnalysisPositions.Where(p => p.GameAnalysisId == a.Id && p.AnalysisJobId != null).Select(p => p.AnalysisJobId!.Value);
            // Umstellen heißt: ohne Sperrzeiten (Batch aus), aber Hintergrund auf Stufe „Waiting“ — nie „Interactive“
            // (29.11.2026; vorher ergab JobPriorities.Default(…, batch: false) für Vordergrund-Aufträge Stufe 0).
            foreach (var job in await db.AnalysisJobs.Where(j => jobIds.Contains(j.Id) && j.Batch).ToListAsync(ct))
            {
                job.Batch = false;
                job.Background = true;
                job.Priority = JobPriority.Waiting;
            }
            _logger.LogInformation("Analyse {AnalysisId} der Vereinspartie {LeagueClubGameId}: Zusammenfassung wartet — rechnet ab jetzt sofort",
                a.Id, a.LeagueClubGameId);
        }
        await db.SaveChangesAsync(ct);

        // Nur, wenn eine Zusammenfassung wartet (29.11.2026). Ein bloßer Eintrag in „Meine Partien" zieht nicht mehr vor:
        // ein Massen-Upload verknüpfte 166 Kopien und schob ~100 Analysen vor alles andere. Solche Partien legt der
        // normale Stapel an (Vereinspartien zuerst, Stufe ClubNew, mit Sperrzeiten und freien Plätzen); wer wirklich
        // wartet, klickt „Partie analysieren" (SavedGameAnalysisLink) oder fordert eine Zusammenfassung an.
        var q = db.LeagueClubGames.AsNoTracking()
            .Where(c => !db.GameAnalyses.Any(a => a.LeagueClubGameId == c.Id && a.EngineId == null)
                && (summaries.Contains(c.Id) || ownWanted.Contains(c.Id)));
        if (_unplayableClub.Count > 0) q = q.Where(c => !_unplayableClub.Contains(c.Id));
        var club = await q.OrderBy(c => c.Id).FirstOrDefaultAsync(ct);
        if (club is null) return null;
        try
        {
            var dto = await analyses.CreateClubBatchAsync(ownerUserId, club.Id, club.Pgn, ct, expedited: true);
            _logger.LogInformation("Vereinspartie {LeagueClubGameId} sofort eingereiht (Analyse {AnalysisId}, {Plies} Halbzüge) — jemand wartet darauf",
                club.Id, dto.Id, dto.PlyCount);
            return dto.Id;
        }
        catch (ArgumentException ex)
        {
            _unplayableClub.Add(club.Id);
            _logger.LogWarning("Vereinspartie {LeagueClubGameId} übersprungen: {Reason}", club.Id, ex.Message);
            return null;
        }
    }

    /// <summary>Die nächste Vereinspartie ohne Analyse, nach Id. Ohne Zeiger: es sind wenige, und eine gelöschte oder neu
    /// hochgeladene ändert den Bestand jederzeit — der Index auf <see cref="GameAnalysis.LeagueClubGameId"/> trägt das.</summary>
    private Task<LeagueClubGame?> NextClubGameAsync(AppDbContext db, CancellationToken ct)
    {
        var q = db.LeagueClubGames.AsNoTracking().Where(c => !db.GameAnalyses.Any(a => a.LeagueClubGameId == c.Id && a.EngineId == null));
        if (_unplayableClub.Count > 0) q = q.Where(c => !_unplayableClub.Contains(c.Id));
        return q.OrderBy(c => c.Id).FirstOrDefaultAsync(ct);
    }

    /// <summary>Die nächste Meisterpartie ohne Analyse: erst die kommentierten, dann die übrigen, jeweils nach Id.</summary>
    private async Task<LibraryGame?> NextGameAsync(AppDbContext db, CancellationToken ct)
    {
        while (true)
        {
            var commented = !_uncommentedPhase;
            var q = db.LibraryGames.AsNoTracking()
                .Where(g => g.Status != LibraryGameStatus.Rejected && g.Status != LibraryGameStatus.Duplicate
                    && g.Id > _cursor
                    && !db.GameAnalyses.Any(a => a.LibraryGameId == g.Id));
            q = commented
                ? q.Where(g => g.CommentedPlies > 0)
                : q.Where(g => g.CommentedPlies == null || g.CommentedPlies == 0);
            if (_unplayable.Count > 0) q = q.Where(g => !_unplayable.Contains(g.Id));

            var game = await q.OrderBy(g => g.Id).FirstOrDefaultAsync(ct);
            if (game is not null || _uncommentedPhase) return game;
            _uncommentedPhase = true;   // alle kommentierten durch — jetzt der Rest, wieder von vorn
            _cursor = 0;
        }
    }
}
