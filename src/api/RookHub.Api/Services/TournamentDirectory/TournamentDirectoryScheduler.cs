using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>
/// Naechtlicher Verzeichnis-Sweep um 03:00 UTC, gestaffelt:
///   Stufe 1 - die Nachbarlaender jede Nacht (dort spielt der Nutzer wirklich),
///   Stufe 2 - alle uebrigen Foederationen rotierend, die am laengsten nicht besuchten zuerst.
///
/// 03:00 UTC ist bewusst gewaehlt: Rundenmonitore laufen nur eine Stunde nach manueller Aktivierung,
/// nachts steht der prozessweite Rate-Limiter des Crawlers also frei. Kein Lauf beim Start - ein
/// Deploy soll keinen Sweep-Sturm ausloesen.
/// </summary>
public class TournamentDirectoryScheduler : BackgroundService, IBackgroundJobInfo
{
    // ── Admin-Schalter „Hintergrundjobs pausieren" (BackgroundPause): der Nachtlauf wartet, bis fortgesetzt wird, und
    // laeuft dann nach (statt einen Tag auszufallen).
    private PauseGate? _pauseGate;
    private PauseGate Pause => _pauseGate ??= new PauseGate(nameof(TournamentDirectoryScheduler), _logger);
    /// <inheritdoc/>
    public bool PausableByAdmin => true;
    /// <inheritdoc/>
    public DateTime? LastTickUtc => _pauseGate?.LastTickUtc;

    public static readonly TimeSpan RunAtUtc = TimeSpan.FromHours(3);

    /// <summary>
    /// Nachbarlaender: von Oesterreich aus deckt das jeden realistischen Umkreis ab, auch einen
    /// ueber die Grenze. Ueber <c>TournamentDirectory:DailyFederations</c> aenderbar.
    /// </summary>
    private static readonly string[] DefaultDailyFederations =
        ["AUT", "GER", "SUI", "ITA", "CZE", "SVK", "HUN", "SLO", "LIE"];

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<TournamentDirectoryScheduler> _logger;
    private readonly string[] _dailyFederations;
    private readonly int _weeklyBatchSize;
    private readonly int _disambiguationBatchSize;
    private readonly int _roundPlanBatchSize;
    private readonly int _fideDetailBatchSize;
    private readonly int _catchUpAfterHours;
    private readonly int _fideYears;
    private readonly bool _enabled;

    public TournamentDirectoryScheduler(
        IServiceScopeFactory scopeFactory,
        ILogger<TournamentDirectoryScheduler> logger,
        IConfiguration configuration)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;

        var configured = configuration["TournamentDirectory:DailyFederations"];
        _dailyFederations = string.IsNullOrWhiteSpace(configured)
            ? DefaultDailyFederations
            : configured.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(f => f.ToUpperInvariant()).Distinct().ToArray();

        // 0 = nur die taegliche Stufe, keine Weltrotation.
        _weeklyBatchSize = Math.Clamp(configuration.GetValue("TournamentDirectory:WeeklyBatchSize", 40), 0, 261);
        _enabled = configuration.GetValue("TournamentDirectory:Enabled", true);

        // Wie viele Turniere je Nacht ueber die Vereinsnamen aufgeloest werden. Jedes kostet einen
        // Seitenabruf bei chess-results; 0 schaltet den Schritt ab.
        _disambiguationBatchSize = Math.Clamp(
            configuration.GetValue("TournamentDirectory:DisambiguationBatchSize", 50), 0, 500);

        // Der Rundenplan-Durchgang darf grosszuegiger sein als die Spielort-Aufloesung: ein
        // Abruf je Turnier auf einer 17-kB-Seite, und der Nutzen ist unmittelbar sichtbar (eine
        // Liga stand an rund 200 Kalendertagen statt an ihren elf Spieltagen). Am Dev-Stand
        // waren 610 Eintraege nachzutragen — mit 200 je Nacht ist der Bestand in drei Naechten
        // durch, danach kommen nur die neuen dazu.
        _roundPlanBatchSize = Math.Clamp(
            configuration.GetValue("TournamentDirectory:RoundPlanBatchSize", 200), 0, 1000);

        // Wie viele Jahre des FIDE-Kalenders je Nacht: das laufende plus die naechsten. Drei
        // Abrufe, denn weiter voraus fuehrt FIDE praktisch nichts (2028 war leer). 0 = aus.
        _fideYears = Math.Clamp(configuration.GetValue("TournamentDirectory:FideYears", 3), 0, 5);

        // Kleiner als die Rundenplan-Portion, weil es viel weniger zu tun gibt: der
        // FIDE-Jahreskalender bringt je Nacht eine Handvoll neuer Ereignisse, und nur die haben
        // noch keine Detailangaben. 50 holt einen Rueckstand in wenigen Naechten auf und kostet
        // im eingeschwungenen Zustand fast nichts.
        _fideDetailBatchSize = Math.Clamp(
            configuration.GetValue("TournamentDirectory:FideDetailBatchSize", 50), 0, 500);

        // Ab welchem Alter des letzten erfolgreichen Sweeps beim START nachgeholt wird. 20 h
        // statt 24, damit ein Neustand kurz VOR der ueblichen Uhrzeit nicht bis zum Folgetag
        // wartet — und deutlich mehr als ein Arbeitstag voller Deploys, damit nicht jedes
        // Deploy einen Lauf ausloest (siehe CatchUpAge).
        _catchUpAfterHours = Math.Clamp(
            configuration.GetValue("TournamentDirectory:CatchUpAfterHours", 20), 0, 168);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_enabled)
        {
            _logger.LogInformation("Turnierverzeichnis: Sweep per Konfiguration abgeschaltet");
            return;
        }

        // AUFHOLEN nach einem Neustart, bevor die Warteschleife beginnt.
        //
        // Warum das noetig ist: die Warteschleife unten ist EIN `Task.Delay` bis 03:00 UTC, und
        // jeder Neustart setzt sie neu an. Wird tagsueber mehrfach deployt, laeuft der Container
        // nie durchgehend von einem Deploy bis zur Uhrzeit — der Sweep kommt dann NIE dran. Am
        // Dev-Stand nachgemessen: er lief genau EINMAL (2026-09-07, 03:00:29 bis 03:11:58), und
        // danach nie wieder; 44 von 257 Foederationen waren je erfolgreich gesweept, die uebrigen
        // 213 holte niemand nach. Spanien stand deshalb bei einem einzigen Eintrag.
        try
        {
            while (await Pause.SkipAndWaitAsync(_scopeFactory, PauseGate.Recheck, stoppingToken)) { }
            if (await ShouldCatchUpAsync(stoppingToken))
            {
                _logger.LogInformation(
                    "Turnierverzeichnis: Aufhol-Lauf nach Neustart (letzter Sweep aelter als {Hours} h)",
                    _catchUpAfterHours);
                await RunOnceAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            return;
        }
        catch (Exception ex)
        {
            // Wie RunOnceAsync: BackgroundServiceExceptionBehavior ist StopHost — ein DB-Fehler bei der Aufhol-Pruefung
            // kurz nach dem Start nahm sonst die ganze API mit (A8-005). Ohne Aufholen weiter; der Nachtlauf kommt.
            _logger.LogWarning(ex, "Turnierverzeichnis: Aufhol-Pruefung nach dem Start fehlgeschlagen — kein Aufhol-Lauf");
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(TimeUntilNextRun(DateTime.UtcNow), stoppingToken);
            }
            catch (TaskCanceledException)
            {
                return;
            }
            try { while (await Pause.SkipAndWaitAsync(_scopeFactory, PauseGate.Recheck, stoppingToken)) { } }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            if (stoppingToken.IsCancellationRequested) return;
            await RunOnceAsync(stoppingToken);
            Pause.MarkTick();
        }
    }

    /// <summary>
    /// Ist der letzte ERFOLGREICHE Sweep laenger her als die Karenz?
    ///
    /// <para><b>Warum am Marker und nicht an der Startzeit.</b> „Zehn Minuten nach jedem Start"
    /// waere die naheliegende Bauform (der Turnierverlauf-Nachlauf macht es so), hier aber
    /// gefaehrlich: die Zusatzquellen zaehlen ihre Verschwunden-Karenz in LAEUFEN, nicht in Tagen
    /// (<c>ExternalDirectorySource.MissesUntilRetired</c>). Jedes Deploy waere ein Lauf — bei drei
    /// Deploys an einem Nachmittag gaelte ein Turnier, dessen Quelle einmal kurz nichts
    /// ausliefert, binnen einer Stunde als abgesagt, samt Benachrichtigung an die Abonnenten.
    /// Der Marker verhindert das von selbst: nach dem ersten Aufhol-Lauf steht er neu, das zweite
    /// und dritte Deploy loesen keinen weiteren aus.</para>
    ///
    /// <para>Ohne jeden erfolgreichen Sweep (frische Datenbank) wird nachgeholt — dort ist
    /// „nie gelaufen" das staerkste Argument dafuer.</para>
    /// </summary>
    private async Task<bool> ShouldCatchUpAsync(CancellationToken ct)
    {
        if (_catchUpAfterHours <= 0) return false;

        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var last = await db.TournamentDirectorySweeps.AsNoTracking()
            .Where(s => s.LastSweptAt != null)
            .MaxAsync(s => s.LastSweptAt, ct);

        return IsStale(last, DateTime.UtcNow, _catchUpAfterHours);
    }

    /// <summary>
    /// Die Entscheidung allein, damit sie ohne Datenbank pruefbar ist. <c>null</c> heisst „noch
    /// nie erfolgreich gesweept" und ist immer ueberfaellig.
    /// </summary>
    internal static bool IsStale(DateTime? lastSweptUtc, DateTime nowUtc, int catchUpAfterHours) =>
        lastSweptUtc is not { } last || nowUtc - last >= TimeSpan.FromHours(catchUpAfterHours);

    public static TimeSpan TimeUntilNextRun(DateTime nowUtc) => DailySchedule.TimeUntilNextRun(nowUtc, RunAtUtc);

    private async Task RunOnceAsync(CancellationToken ct)
    {
        try
        {
            await RunStepsAsync(Steps(), ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Herunterfahren - kein Fehler.
        }
        catch (Exception ex)
        {
            // Alles fangen: BackgroundServiceExceptionBehavior ist StopHost, und ein
            // HttpClient-Timeout wuerde sonst die ganze API mitnehmen.
            _logger.LogError(ex, "Turnierverzeichnis: naechtlicher Sweep fehlgeschlagen");
        }
    }

    /// <summary>
    /// Der chess-results-Sweep ueber die taeglichen Foederationen plus die naechste Charge der
    /// Rotation. Einzelne Foederationen scheitern darin fuer sich (RunSweepAsync faengt je
    /// Foederation); was hier noch durchschlaegt, faengt RunStepsAsync wie bei jedem Schritt.
    /// </summary>
    private async Task RunChessResultsSweepAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var directory = services.GetRequiredService<TournamentDirectoryService>();

        var federations = await BuildRunListAsync(db, _dailyFederations, _weeklyBatchSize, ct);
        _logger.LogInformation("Turnierverzeichnis: Sweep ueber {Count} Foederationen", federations.Count);

        var results = await directory.RunSweepAsync(federations, ct);

        var failed = results.Where(r => !r.Succeeded).Select(r => r.Federation).ToList();
        if (failed.Count > 0)
            _logger.LogWarning("Turnierverzeichnis: {Count} Foederationen fehlgeschlagen ({List})",
                failed.Count, string.Join(", ", failed));
    }

    /// <summary>
    /// Die taeglichen Foederationen plus die naechste Charge der Rotation. Grundmenge ist
    /// <see cref="FederationCatalog.All"/> und nicht die Sweep-Tabelle: die ist anfangs leer, eine
    /// Rotation ueber sie wuerde nie anlaufen. Ausgewaehlt werden die am laengsten nicht
    /// ERFOLGREICH gesweepten (nie besuchte zuerst) - damit holt sich ein gescheiterter Lauf
    /// seinen Platz von selbst zurueck, denn ein Fehlschlag laesst LastSweptAt alt.
    /// </summary>
    internal static async Task<List<string>> BuildRunListAsync(
        AppDbContext db, IReadOnlyList<string> daily, int weeklyBatchSize, CancellationToken ct)
    {
        var run = new List<string>(daily);
        if (weeklyBatchSize <= 0) return run;

        var dailySet = daily.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var lastSwept = await db.TournamentDirectorySweeps.AsNoTracking()
            .Select(s => new { s.Federation, s.LastSweptAt })
            .ToDictionaryAsync(s => s.Federation, s => s.LastSweptAt, StringComparer.OrdinalIgnoreCase, ct);

        var rotating = FederationCatalog.All
            .Where(f => !dailySet.Contains(f))
            .OrderBy(f => lastSwept.GetValueOrDefault(f) ?? DateTime.MinValue)
            .Take(weeklyBatchSize);

        run.AddRange(rotating);
        return run;
    }

    /// <summary>Ein Schritt des Nachtlaufs: Name fuers Log, Abschalter, und was er tut.</summary>
    internal sealed record SweepStep(string Name, bool Enabled, Func<IServiceProvider, CancellationToken, Task> Run);

    /// <summary>
    /// Die Schritte des Nachtlaufs, als Daten und in der Reihenfolge, in der sie laufen. Die
    /// Reihenfolge traegt Bedeutung:
    ///
    /// <list type="bullet">
    /// <item>Der chess-results-Sweep zuerst: die Hauptquelle, deren Eintraege die uebrigen zuordnen.</item>
    /// <item>Der Ankuendigungskalender laeuft nach dem Sweep (er ordnet nur zu, was der angelegt hat).</item>
    /// <item>Die FIDE-Details laufen nach dem FIDE-Jahreskalender (der legt die neuen Ereignisse erst an).</item>
    /// <item>Die Zusatzquellen nach KOSTEN, billig zuerst: faellt etwas grundsaetzlich aus (Netz,
    /// Crawler tot), sieht man es nach Sekunden statt nach einer Viertelstunde.</item>
    /// </list>
    ///
    /// Die Deckel (<c>*BatchSize</c>, <c>FideYears</c>) sind zugleich die Abschalter: 0 = Schritt aus.
    /// </summary>
    internal IReadOnlyList<SweepStep> Steps() =>
    [
        new("chess-results-Sweep", true, RunChessResultsSweepAsync),

        // Eine GEDECKELTE Runde Spielort-Aufloesung ueber die Vereinsnamen: sie kostet einen
        // Seitenabruf je Turnier, arbeitet sich also Nacht fuer Nacht durch den Rueckstand statt
        // ihn in einem Lauf abzuarbeiten.
        new("Spielort-Aufloesung", _disambiguationBatchSize > 0,
            (s, ct) => s.GetRequiredService<VenueDisambiguationService>().RunAsync(_disambiguationBatchSize, ct)),

        // Die Spieltermine der langlaufenden Turniere.
        new("Rundenplan-Durchgang", _roundPlanBatchSize > 0,
            (s, ct) => s.GetRequiredService<TournamentRoundPlanService>()
                .RunAsync(_roundPlanBatchSize, retryEmpty: false, ct)),

        // Der FIDE-Kalender als zweite Quelle. Die Jahre AUFSTEIGEND — die Jahres-Zuordnung eines
        // Ereignisses ueber den Jahreswechsel haengt daran (siehe FideDirectorySweepService).
        new("FIDE-Durchgang", _fideYears > 0,
            (s, ct) => s.GetRequiredService<FideDirectorySweepService>()
                .RunAsync([.. Enumerable.Range(DateTime.UtcNow.Year, _fideYears)], ct)),

        // Der ANKUENDIGUNGS-Kalender von chess-results. Laeuft NACH dem Sweep: der legt die
        // Eintraege an, die der Kalender dann nur noch zuordnen muss, statt sie ein zweites Mal
        // anzulegen. Ein Abruf fuer alle 16 Foederationen, die ihn benutzen — kein eigener Deckel.
        new("Ankuendigungskalender", true,
            (s, ct) => s.GetRequiredService<TournamentCalendarSweepService>().RunAsync("-", ct)),

        // Der italienische Verbandskalender. Ein Abruf, unabhaengig von der Bestandsgroesse.
        new("FSI-Kalender", true,
            (s, ct) => s.GetRequiredService<FsiDirectorySweepService>().RunAsync(18, ct)),

        // Der slowenische Verbandskalender.
        new("SZS-Kalender", true,
            (s, ct) => s.GetRequiredService<SzsDirectorySweepService>().RunAsync(ct)),

        // Der slowakische Verbandskalender. Er kostet mehr als die uebrigen — ein Abruf der
        // Schnittstelle plus einer je Turnier fuer die Detailseite (mit Pause, rund eine Minute
        // fuer 79 Turniere) — und liefert dafuer als einzige Quelle Anschrift, Bedenkzeit,
        // Rundenzahl und System auf einmal.
        new("chess.sk-Kalender", true,
            (s, ct) => s.GetRequiredService<ChessSkDirectorySweepService>().RunAsync(details: true, ct)),

        // Der ungarische Verbandskalender. Ein Abruf — aber ein langsamer (rund 75 Sekunden fuer
        // 31 kB), deshalb steht er hinter den uebrigen.
        new("chess.hu-Kalender", true,
            (s, ct) => s.GetRequiredService<ChessHuDirectorySweepService>().RunAsync(ct)),

        // Der tschechische Verbandskalender. Er bringt SPIELTERMINE mit (die Ligarunden), und er
        // laeuft NACH dem Rundenplan-Nachtrag — das kostet nichts: dessen Auswahl haengt an
        // `RoundPlanCheckedAt`, nicht daran, ob schon Termine dastehen. Ein heute Nacht angelegter
        // Liga-Eintrag kommt also morgen dort an die Reihe, und findet chess-results keinen Plan
        // (leere Antwort), bleiben die hier eingetragenen stehen.
        new("chess.cz-Kalender", true,
            (s, ct) => s.GetRequiredService<ChessCzDirectorySweepService>().RunAsync(ct)),

        // Der polnische Verbandskalender — die ergiebigste Einzelquelle (611 kuenftige Turniere
        // in einem Abruf). Die Detailseiten holt er nur fuer noch unbekannte Turniere und
        // gedeckelt; der Bestand ist damit nach wenigen Naechten vollstaendig.
        new("chessarbiter-Kalender", true,
            (s, ct) => s.GetRequiredService<ChessArbiterDirectorySweepService>().RunAsync(null, ct)),

        // Die Turnierdatenbank des Deutschen Schachbunds (zwei Abrufe je Region mit der
        // Wartezeit aus ihrer robots.txt).
        new("schachbund-Turnierdatenbank", true,
            (s, ct) => s.GetRequiredService<SchachbundDirectorySweepService>().RunAsync(ct)),

        // Der englische Verbandskalender. Zwei geblaetterte Endpunkte mit der Wartezeit aus der
        // robots.txt der Quelle — rund drei Minuten, und die einzige Quelle, die die Koordinaten
        // gleich mitbringt.
        new("ECF-Kalender", true,
            (s, ct) => s.GetRequiredService<EcfDirectorySweepService>().RunAsync(ct)),

        // Die Quellen der dritten Runde (Europa ausserhalb der Nachbarschaft), nach Kosten.
        new("Rumaenien (FRSah)", true,
            (s, ct) => s.GetRequiredService<FrsahDirectorySweepService>().RunAsync(ct)),
        new("Wales (WCU)", true,
            (s, ct) => s.GetRequiredService<WcuDirectorySweepService>().RunAsync(ct)),
        new("Kanada (CFC)", true,
            (s, ct) => s.GetRequiredService<CfcDirectorySweepService>().RunAsync(ct)),
        new("Niederlande (KNSB)", true,
            (s, ct) => s.GetRequiredService<KnsbDirectorySweepService>().RunAsync(ct)),
        new("Schottland (Chess Scotland)", true,
            (s, ct) => s.GetRequiredService<ChessScotlandDirectorySweepService>().RunAsync(null, ct)),
        new("Irland (ICU)", true,
            (s, ct) => s.GetRequiredService<IcuDirectorySweepService>().RunAsync(null, ct)),
        new("Norwegen (sjakk.no)", true,
            (s, ct) => s.GetRequiredService<SjakkDirectorySweepService>().RunAsync(null, ct)),
        // Frankreich zuletzt: zwoelf Monatsseiten plus bis zu 150 Turnierseiten sind der
        // laengste Durchgang der Reihe.
        new("Frankreich (FFE)", true,
            (s, ct) => s.GetRequiredService<FfeDirectorySweepService>().RunAsync(12, null, ct)),

        // Und die DETAILangaben der FIDE-Eintraege. Muss NACH dem Jahreskalender laufen: der legt
        // die neuen Ereignisse ueberhaupt erst an, und genau die haben noch keine Bedenkzeit, kein
        // System und keine Anschrift. Ohne diesen Schritt bliebe der Nachtrag eine Handarbeit.
        // `retryEmpty` steht bewusst auf false: ein Ereignis ohne gepflegte Angaben ist der
        // haeufige Fall und darf nicht jede Nacht erneut abgefragt werden.
        new("FIDE-Detail-Durchgang", _fideDetailBatchSize > 0,
            (s, ct) => s.GetRequiredService<FideEventDetailService>()
                .RunAsync(_fideDetailBatchSize, retryEmpty: false, ct)),

        // UI-Sweep 2026-10-11 (r2-t-dup-cards): zuletzt die Gruppenschluessel abgleichen. Sie
        // lesen den VERORTETEN Ort, und die Zusatzquellen verorten erst NACH der Klassifizierung —
        // ohne diesen Schritt stuende ein heute angelegter Eintrag bis zum naechsten Lauf seiner
        // Quelle mit einem Schluessel aus dem Ortstext da (eine Karte zu viel). Rein lokal, kein Netz.
        new("Gruppenschluessel-Abgleich", true,
            (s, ct) => TournamentGroupingBackfillService.RegroupAsync(s.GetRequiredService<AppDbContext>(), ct)),

        // Ganz zuletzt, wenn jede Quelle ihre Gelegenheit hatte: wer schweigt seit Tagen? Rein lokal.
        new("Quellen-Aktualitaet", true,
            (s, ct) => DirectorySourceFreshness.WarnStaleAsync(
                s.GetRequiredService<AppDbContext>(), DateTime.UtcNow, _logger, ct)),
    ];

    /// <summary>
    /// Die Schritte nacheinander laufen lassen, jeden in seinem eigenen Fang und mit EIGENEM Scope.
    ///
    /// <para>Der Fang stand frueher dreizehnmal ausgeschrieben neben einem Helfer fuer die
    /// uebrigen acht. Die Regel dahinter ist bei allen dieselbe und wichtiger als die
    /// Wiederholung: die Quellen sind voneinander unabhaengig, und ein Netzausfall bei einer darf
    /// weder die uebrigen noch den erledigten chess-results-Sweep als gescheitert erscheinen
    /// lassen. Ein ABBRUCH des Dienstes ist dagegen kein Quellenfehler und wird durchgereicht.</para>
    ///
    /// <para><b>Warum ein Scope je Schritt.</b> Alle Dienste sind scoped und teilten sich frueher
    /// EINEN AppDbContext fuer die ganze Nacht. Scheiterte ein SaveChanges (Unique-Index,
    /// „Data too long" — am 2026-09-09 auf Dev an drei Quellen gleichzeitig), blieben die
    /// Added/Modified-Eintraege im Change-Tracker; die finally-Bloecke der Zusatzquellen loggen
    /// den Fehler nur, und jede folgende Quelle schickte die vergifteten Eintraege mit ihrem
    /// eigenen SaveChanges erneut ab und scheiterte an derselben Ausnahme — der Rest der Nacht
    /// fiel aus. Mit eigenem Scope verwirft ein gescheiterter Schritt nur seinen eigenen
    /// ungespeicherten Stand.</para>
    /// </summary>
    internal async Task RunStepsAsync(IEnumerable<SweepStep> steps, CancellationToken ct)
    {
        foreach (var step in steps)
        {
            if (!step.Enabled) continue;
            try
            {
                using var scope = _scopeFactory.CreateScope();
                await step.Run(scope.ServiceProvider, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                _logger.LogWarning(ex, "Turnierverzeichnis: {Source} fehlgeschlagen", step.Name);
            }
        }
    }

}
