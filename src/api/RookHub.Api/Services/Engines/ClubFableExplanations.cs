using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Begründungen der automatischen Fehler-Vergleiche der Vereinspartien über Claude Fable (0.911.0, Wunsch 2026-11-08:
/// „mache dann (nur für Ligapartien ab dem 6.11.) auch die Analyse mit Fable über Token").
///
/// <list type="bullet">
/// <item><b>Für welche</b>: Zugvergleiche mit <see cref="MoveComparison.GameAnalysisId"/> (also die von
/// <see cref="ClubMistakeComparisons"/>), deren Vereinspartie AM ODER NACH <c>ClubMistakeComparisons:FableFrom</c>
/// (Vorgabe 2026-11-06) gespielt wurde — <see cref="GameDateAsync"/>: das Datum der zugeordneten Ligarunde
/// (<see cref="LeagueClubGame.LeagueTnr"/>/<see cref="LeagueClubGame.LeagueRound"/> → <see cref="LeagueRound.Date"/>), sonst das
/// Hochlade-Datum (<see cref="LeagueClubGame.CreatedAt"/>), sonst das Anlegen der Analyse. Die Partie selbst trägt nur das
/// Jahr. Ältere bleiben beim lokalen Modell.</item>
/// <item><b>Womit</b>: <see cref="AnthropicJsonClient"/> mit <c>:AnthropicModel</c> (claude-fable-5-1), Schlüssel
/// <c>:AnthropicApiKey</c>, sonst — ausdrücklich erlaubt — der Konto-Schlüssel <c>Anthropic:ApiKey</c>. Schalter
/// <c>:ExplainWithAnthropic</c> (Vorgabe AUS — die Dev-Stacks tragen denselben Konto-Schlüssel; <c>compose.vpn.yml</c> schaltet
/// es für Prod an); Schlüssel leer/Platzhalter = aus.</item>
/// <item><b>Kostenbremse</b>: höchstens <c>:AnthropicDailyCap</c> (200) Aufrufe je UTC-Tag (<see cref="TryTakeBudget"/>, auch
/// fehlgeschlagene und Wiederholungen; nach einem Neustart zählen die heute schon mit Fable fertig gewordenen Vergleiche),
/// <c>:AnthropicMaxTokens</c> (6000, Denken inklusive), <c>:AnthropicEffort</c> (low). Deckel, Fehler, Ablehnung oder ein Text
/// mit einem Zug, der in keiner Linie steht → das lokale Modell schreibt (nie ohne Begründung hängen bleiben).</item>
/// <item><b>Taktischer Grund statt Nacherzählung</b> (0.971.0, Befund an Vereinspartie 245): für die Vergleiche, die Fable
/// begründet, rechnet die Engine zusätzlich die anderen Verteidigungen in der Widerlegung
/// (<see cref="MoveComparisonDefences"/>, höchstens <c>:DefenceLines</c> = <see cref="DefenceLines"/> je Vergleich, 0 = aus);
/// der Nutzer-Prompt trägt sie samt Figurenliste und Gabel-Fakten (<see cref="MoveComparisonPrompts.UserPrompt"/> mit
/// <c>detailed</c>), und der Auftrag verlangt Motiv, Grund und je Verteidigung einen Halbsatz.</item>
/// <item><b>Warum die naheliegende Antwort auf den besten Zug nicht geht</b> (0.974.0, Befund an Vereinspartie 251, 20...e4:
/// „die eigentliche Begründung, warum e4 geht, ist, dass Txe4 nicht geht“): im selben Schritt sieht die Engine die Stellung
/// nach dem besten Zug flach an (Tiefe 1, leerer Hash) und rechnet die Antworten des Gegners, die dort gut aussehen, tief
/// nach (<see cref="MoveComparisonBestMoveTries"/>, Schwellen <see cref="Tries"/>: höchstens <c>:BestMoveTries</c> = 2 je
/// Vergleich, 0 = aus); nur die tief klar widerlegten stehen im Nutzer-Prompt als Block „Obvious replies to the better
/// move“, und Absatz 2 des Auftrags beantwortet sie zuerst.</item>
/// <item><b>Drohung des besten Zuges in einem Satz</b> (0.999.6, Befund an Vereinspartie 260, Nagy – Schwaz, Fehler 1
/// 15...Sb4 statt 15...Td8, 22.11.2026: „Auf 16.Tc1 oder 16.a3 geht einfach 16...Txd1 17.Tfxd1 mit Damengewinn“ — kein
/// Mensch lässt die Dame hängen; der Nutzer: „es reicht zu sagen, Weiß muss die Dame wegziehen“): greift der beste Zug
/// eine Figur an, steht das als Faktum im Nutzer-Prompt, Antworten, die das übergehen und die Figur einstellen, nur noch
/// als „not a real option“ ohne Linie (<see cref="MoveComparisonPrompts.ThreatsOf"/>,
/// <see cref="MoveComparisonPrompts.IgnoresThreat"/>), und der Auftrag verlangt dafür EINEN kurzen Satz. Dazu kürzer
/// (höchstens 150 Wörter) und die Bewertung ausdrücklich aus Sicht von Weiß (der Text schrieb „+7,01 aus seiner Sicht“).</item>
/// <item><b>Linie bis zum Materialgewinn</b> (0.999.7, Befund an Vereinspartie 260, Fehler 4 20...Td8 statt 20...b6,
/// 22.11.2026: „21...Sxb4 scheitert an 22.axb4 … Weiß bleibt nach 22...Txd1 23.Tfxd1 materiell vorn“ — der Nutzer: „da
/// hörst du zu früh auf“, erst 25.Td8+ gewinnt die Dame für den Turm): die Materialbilanz nennt den Zug, ab dem der
/// Vorsprung feststeht (<see cref="ExplanationFacts.LineEvents"/>, „material is decided only at …“), und der Auftrag
/// verbietet, die Linie davor abzubrechen.</item>
/// <item><b>Deckung geprüft, Material in Figuren</b> (1.000.1, Befund an Vereinspartie 260, Fehler 5 21...Tb8 statt 21...b6:
/// „Angriff auf das ungedeckte Pferd auf d5“ — d5 war durch e6 und Td8 gedeckt — und „Schwarz netto einen Bauern vorn
/// (−6,43)“ — Schwarz war eine Figur vorn): Deckungs-Fakten zu den angegriffenen Figuren
/// (<see cref="ExplanationFacts.Coverage"/>), Materialbilanz in Figuren („in pieces: Black is a knight up for a pawn“,
/// <see cref="ExplanationFacts.InPieces"/>), Nachprüfung „ungedeckt/hängt“ am Brett mit neuer Anfrage
/// (<see cref="MoveComparisonClaims"/>), und das Motiv aus Sicht der Seite, die den Fehler spielte.</item>
/// <item><b>Nicht offensichtliche Verteidigungen statt Einsteller</b> (1.001.1, Befund an Vereinspartie 261, 19...Le5 statt
/// 19...f4: der Text erklärte lang 20...Lxf4 21.Lxf4 — „nutzlos, absolut offensichtlich“ — und nichts zu 20...exf3 e.p.):
/// En passant zählt als Schlagen der gezogenen Figur, offensichtliche Einsteller rücken in der Auswahl nach hinten und stehen
/// im Faktenblock nur als „obviously loses material … — do not discuss“ (<see cref="MoveComparisonDefences"/>), und
/// „nur von X gedeckt“ wird wie „ungedeckt“ am Brett nachgeprüft (<see cref="MoveComparisonClaims.FalseSoleDefender"/>).</item>
/// <item><b>Bauernstruktur</b> (1.001.1, Befund an Vereinspartie 261, 21...exf3 statt 21...h5: „warum ist das kein Problem für
/// Schwarz? Der Isolani schaut doch sehr schwach aus“ — e4 ist ein Freibauer, Weiß hat die Mehrheit am Damenflügel):
/// geprüfte Strukturfakten am Ende der Hauptlinien beider Kandidaten (<see cref="PawnStructure"/>), ein Satz dazu, wenn die
/// Bewertung trotz Schwäche gleich bleibt, und „isoliert/Freibauer/Doppelbauer/rückständig“ wird am Brett nachgeprüft
/// (<see cref="MoveComparisonClaims.FalsePawnClaims"/>).</item>
/// <item><b>Übers Abo statt über den Schlüssel</b> (1.052.0, Wunsch 2026-11-29: „Mach die Fehler-Erklärungen der Vereinspartien
/// über das Abo“ — das Guthaben des Konto-Schlüssels war leer, jede Begründung fiel aufs lokale Modell): mit
/// <c>:FableVia</c> = <c>external</c> (Code-Vorgabe; <c>api</c> = der alte Weg über <see cref="AnthropicJsonClient"/>) ruft die
/// API Anthropic NICHT auf, sondern legt je Begründung einen Auftrag an (<see cref="ClubFableRequest"/>,
/// <see cref="ExternalAsync"/>), den der Formular-Watcher (<c>~/claude/formulare-bot/watch.sh</c>, Schiene <c>explain</c>) über
/// <see cref="ClubFableQueue"/> abholt, mit Claude headless übers Abo beantwortet und zurückliefert. Der Vergleich wartet
/// solange in „wird erklärt“, das lokale Modell schreibt dann nicht. Die gelieferte Antwort prüft die API wie die eigene
/// (<see cref="Review"/>; fremder Zug, Deckung, Bauernstruktur → ein zweiter Auftrag mit Hinweis), Deckel und Stichtag gelten
/// genauso. Nach <c>:ExternalTimeoutMinutes</c> (120) ohne Antwort, nach einem gemeldeten Fehlschlag oder zwei verworfenen
/// Antworten schreibt das lokale Modell — nichts bleibt hängen. Ein Schlüssel ist in diesem Modus nicht nötig.</item>
/// </list>
/// Singleton: hält Client und Tageszähler, die Datenbank kommt vom Aufrufer.
/// </summary>
public sealed class ClubFableExplanations
{
    public const string DefaultModel = "claude-fable-5-1";
    public static readonly DateOnly DefaultFrom = new(2026, 11, 6);
    public const int DefaultDailyCap = 200;
    public const int DefaultMaxTokens = 6000;
    public const int MaxTextLength = 3000;
    /// <summary>Höchstens so viele Anfragen je Begründung (erste + eine mit Hinweis) — auf beiden Wegen.</summary>
    public const int MaxAttempts = 2;
    public const int DefaultExternalTimeoutMinutes = 120;
    public const int DefaultExternalLeaseMinutes = 10;
    internal const string ForeignMoveHint =
        "WICHTIG: Deine letzte Antwort nannte einen Zug, der in keiner der Linien oben steht. Nenne NUR Züge aus den Linien oben.";

    private readonly IClaudeJsonClient? _client;
    private readonly ILogger _logger;
    private readonly Func<DateTime> _utcNow;
    private readonly object _gate = new();
    private DateOnly _day;
    private int _used;

    public bool Enabled { get; }
    public DateOnly From { get; }
    public int DailyCap { get; }
    public int MaxTokens { get; }
    public string Model { get; }
    /// <summary>Aufwand (<c>:AnthropicEffort</c>, Vorgabe low) — der Watcher übernimmt ihn für den Aufruf übers Abo.</summary>
    public string Effort { get; }
    /// <summary>Begründungen über den Watcher (<c>:FableVia</c> ≠ <c>api</c>, 1.052.0) statt über den Anthropic-Schlüssel.</summary>
    public bool External { get; }
    /// <summary>So lange wartet ein Auftrag von außen auf seine Antwort, danach schreibt das lokale Modell.</summary>
    public TimeSpan ExternalTimeout { get; }
    /// <summary>So lange gehört ein abgeholter Auftrag dem Watcher, danach ist er wieder abholbar (Absturz mittendrin).</summary>
    public TimeSpan ExternalLease { get; }
    internal DateTime UtcNow => _utcNow();
    /// <summary>Höchstzahl der Zusatzlinien „andere Verteidigung“ je Vergleich (<c>ClubMistakeComparisons:DefenceLines</c>,
    /// Vorgabe <see cref="MoveComparisonDefences.DefaultMax"/>, 0 = keine).</summary>
    public int DefenceLines { get; }
    /// <summary>Schwellen der verlockenden Antworten auf den besten Zug (<c>ClubMistakeComparisons:BestMoveTries</c> = Deckel
    /// der tiefen Rechnungen je Vergleich, Vorgabe 2, 0 = aus; <c>:BestMoveTryShallowDepth</c> 1, <c>:BestMoveTryTop</c> 3,
    /// <c>:BestMoveTryWithinPawns</c> 0,5, <c>:BestMoveTryLossPawns</c> 1,0).</summary>
    internal MoveComparisonBestMoveTries.Settings Tries { get; }
    /// <summary>Ab dieser Wahrscheinlichkeit laut Maia gilt ein Zug als natürlich (<c>ClubMistakeComparisons:MaiaMinProbability</c>,
    /// Vorgabe <see cref="MaiaNaturalMoves.DefaultMinProbability"/>, 1.003.0).</summary>
    public double MaiaMinProbability { get; }

    public ClubFableExplanations(IClaudeJsonClient? client, IConfiguration? config, ILogger<ClubFableExplanations> logger,
        Func<DateTime>? utcNow = null)
    {
        _client = client;
        _logger = logger;
        _utcNow = utcNow ?? (() => DateTime.UtcNow);
        Enabled = config?.GetValue<bool?>("ClubMistakeComparisons:ExplainWithAnthropic") ?? false;
        From = DateOnly.TryParse(config?["ClubMistakeComparisons:FableFrom"], CultureInfo.InvariantCulture, out var d) ? d : DefaultFrom;
        DailyCap = Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:AnthropicDailyCap") ?? DefaultDailyCap, 0, 10_000);
        MaxTokens = Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:AnthropicMaxTokens") ?? DefaultMaxTokens, 500, 32_000);
        Model = ModelOf(config);
        Effort = config?["ClubMistakeComparisons:AnthropicEffort"] is { Length: > 0 } eff ? eff.Trim().ToLowerInvariant() : "low";
        External = !string.Equals(config?["ClubMistakeComparisons:FableVia"]?.Trim(), "api", StringComparison.OrdinalIgnoreCase);
        ExternalTimeout = TimeSpan.FromMinutes(Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:ExternalTimeoutMinutes")
            ?? DefaultExternalTimeoutMinutes, 5, 24 * 60));
        ExternalLease = TimeSpan.FromMinutes(Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:ExternalLeaseMinutes")
            ?? DefaultExternalLeaseMinutes, 1, 180));
        DefenceLines = Math.Clamp(config?.GetValue<int?>("ClubMistakeComparisons:DefenceLines") ?? MoveComparisonDefences.DefaultMax, 0, 8);
        Tries = MoveComparisonBestMoveTries.Settings.From(config);
        MaiaMinProbability = Math.Clamp(config?.GetValue<double?>("ClubMistakeComparisons:MaiaMinProbability") ?? MaiaNaturalMoves.DefaultMinProbability, 0.01, 1.0);
    }

    /// <summary>Der Anthropic-Client nach Konfiguration (Schlüssel <c>:AnthropicApiKey</c>, sonst <c>Anthropic:ApiKey</c>; Ausweich bei
    /// leerem Guthaben <c>Anthropic:ApiKey2</c>, 1.067.0).</summary>
    public static AnthropicJsonClient CreateClient(IConfiguration config, ILogger logger) =>
        new(SecretConfigCheck.Usable(config["ClubMistakeComparisons:AnthropicApiKey"]) ?? config["Anthropic:ApiKey"],
            ModelOf(config), logger, config["ClubMistakeComparisons:AnthropicEffort"], config["Anthropic:ApiKey2"]);

    private static string ModelOf(IConfiguration? config) =>
        config?["ClubMistakeComparisons:AnthropicModel"] is { Length: > 0 } m ? m.Trim() : DefaultModel;

    /// <summary>An, und Schlüssel brauchbar — über den Watcher (<see cref="External"/>) braucht es keinen.</summary>
    public bool Available => Enabled && (External || _client is { IsConfigured: true });

    /// <summary>Gilt Fable für diesen Vergleich (Vereinspartie ab dem Stichtag)?</summary>
    public async Task<bool> AppliesAsync(AppDbContext db, MoveComparison c, CancellationToken ct = default)
        => Available && c.GameAnalysisId is int id
            && (await GameDateAsync(db, id, ct) is { } date && date >= From
                // Eigene Partie (0.923.0): nur mit angeforderter Zusammenfassung; der Tagesdeckel gilt genauso.
                || await ClubMistakeComparisons.OwnSummaryAnalyses(db).AnyAsync(a => a == id, ct));

    /// <summary>Spieldatum der Vereinspartie hinter einer Analyse (siehe Klassenkommentar); <c>null</c> = keine Vereinspartie.</summary>
    public static async Task<DateOnly?> GameDateAsync(AppDbContext db, int analysisId, CancellationToken ct = default)
    {
        var a = await db.GameAnalyses.AsNoTracking().Where(x => x.Id == analysisId)
            .Select(x => new { x.Origin, x.LeagueClubGameId, x.CreatedAt }).FirstOrDefaultAsync(ct);
        if (a is null || a.Origin != GameAnalysisOrigin.Club || a.LeagueClubGameId is not int gameId) return null;
        var g = await db.LeagueClubGames.AsNoTracking().Where(x => x.Id == gameId)
            .Select(x => new { x.LeagueTnr, x.LeagueRound, x.CreatedAt }).FirstOrDefaultAsync(ct);
        if (g is null) return null;
        if (g.LeagueTnr is int tnr && g.LeagueRound is int round
            && await db.LeagueRounds.AsNoTracking().Where(r => r.Tnr == tnr && r.Round == round && r.Date != null)
                .Select(r => r.Date).FirstOrDefaultAsync(ct) is { } roundDate)
            return roundDate;
        return DateOnly.FromDateTime(g.CreatedAt ?? a.CreatedAt);
    }

    /// <summary>Einen Aufruf vom Tagesdeckel nehmen. <paramref name="doneToday"/> = heute schon mit Fable fertige Vergleiche
    /// (nach einem Neustart weiß der Zähler sonst nichts davon).</summary>
    internal bool TryTakeBudget(int doneToday)
    {
        var today = DateOnly.FromDateTime(_utcNow());
        lock (_gate)
        {
            if (_day != today) { _day = today; _used = 0; }
            _used = Math.Max(_used, doneToday);
            if (_used >= DailyCap) return false;
            _used++;
            return true;
        }
    }

    /// <summary>Die Begründung von Fable, oder <c>null</c> (aus, Deckel, Fehler, unbrauchbar) — dann schreibt das lokale Modell.</summary>
    internal async Task<string?> ExplainAsync(AppDbContext db, MoveComparisonPrompts.PairFacts facts, CancellationToken ct)
    {
        if (!Available || _client is not { IsConfigured: true }) return null;
        var doneToday = await DoneTodayAsync(db, ct);
        var prompt = UserPrompt(facts);
        // Hinweis für die zweite Anfrage: fremder Zug, oder (1.000.1) eine gedeckte Figur „ungedeckt“ genannt.
        var hint = ForeignMoveHint;
        for (var attempt = 0; attempt < MaxAttempts; attempt++)
        {
            if (!TryTakeBudget(doneToday))
            {
                _logger.LogInformation("Fable-Begründung: Tagesdeckel {Cap} erreicht — lokales Modell", DailyCap);
                return null;
            }
            var json = await _client!.CompleteJsonAsync("club-mistake-fable", SystemPrompt,
                attempt == 0 ? prompt : prompt + "\n\n" + hint,
                Schema, MaxTokens, ct);
            var text = TextOf(json);
            if (text is null) return null;   // Fehler/Ablehnung/Deckel der Tokens: nicht noch einmal bezahlen
            var review = Review(text, facts);
            if (review.Text is { } english) return english;
            if (review.Hint is null) return null;   // zu lang: eine Wiederholung hilft nicht
            hint = review.Hint;
        }
        return null;
    }

    /// <summary>Heute (UTC) schon mit Fable fertig gewordene Vergleiche — nach einem Neustart der Stand des Tagesdeckels.</summary>
    private async Task<int> DoneTodayAsync(AppDbContext db, CancellationToken ct)
    {
        var start = _utcNow().Date;
        return await db.MoveComparisons.AsNoTracking().CountAsync(c => c.Model == Model && c.FinishedAt >= start, ct);
    }

    /// <summary>Ergebnis der Prüfung einer Antwort: <c>Text</c> = übernehmen (englische SAN, Merksatz eingesetzt); sonst
    /// <c>Hint</c> für die zweite Anfrage (<c>null</c> = nicht noch einmal fragen) und der Grund.</summary>
    internal readonly record struct ReviewResult(string? Text, string? Hint, string? Reason);

    /// <summary>Eine Antwort von Fable prüfen — dieselbe Prüfung für den Weg über den Schlüssel und den über den Watcher.</summary>
    internal ReviewResult Review(string text, MoveComparisonPrompts.PairFacts facts)
    {
        // Gespeichert wird wie beim lokalen Modell in englischer SAN — die Anzeige setzt die Figurenbuchstaben der Sprache ein.
        // Merksatz (0.917.0): nur aus der kuratierten Liste, im festen Wortlaut — eine Kennung wird zum Satz, Erfundenes fällt weg.
        var english = ChessMaxims.Canonicalize(EnglishSan(text.Trim()));
        if (english.Length == 0 || english.Length > MaxTextLength)   // mit eingesetztem Merksatz länger als die Spalte
            return new(null, null, "tooLong");
        if (!GameMoveExplanationService.MentionsOnly(english, facts.AllowedMoves()))
        {
            _logger.LogInformation("Fable-Begründung verworfen (nennt einen fremden Zug)");
            return new(null, ForeignMoveHint, "foreignMove");
        }
        // 1.000.1/1.001.1: Deckung („ungedeckt“, „nur von X gedeckt“) und Bauernstruktur am Brett nachgeprüft.
        var (wrong, sole, pawns) = MoveComparisonClaims.Check(english, facts);
        if (wrong.Count > 0 || sole.Count > 0 || pawns.Count > 0)
        {
            _logger.LogInformation("Fable-Begründung verworfen (am Brett falsch: ungedeckt {Squares}, nur einfach gedeckt {Sole}, Bauernstruktur {Pawns})",
                string.Join(", ", wrong), string.Join(", ", sole), string.Join(", ", pawns));
            return new(null, MoveComparisonClaims.Hint(wrong, sole, german: true, pawns), "board");
        }
        return new(english, null, null);
    }

    // ── Über den Watcher (1.052.0) ─────────────────────────────────────────────────────────────────

    /// <summary>
    /// Ein Schritt des Weges über den Watcher für alle Begründungen eines Vergleichs (aufgerufen bei jedem Takt der Pumpe, solange
    /// der Vergleich „wird erklärt“ ist). Je Paar der jüngste Auftrag: keiner → anlegen (vom Tagesdeckel; Deckel → lokal);
    /// offen und jünger als <see cref="ExternalTimeout"/> → warten; älter → <c>Failed</c> (timeout) → lokal; geliefert → prüfen
    /// (<see cref="Review"/>): übernehmen, oder verwerfen und — mit Hinweis, beim ersten Versuch, wenn der Deckel es erlaubt — einen
    /// zweiten Auftrag anlegen, sonst lokal. → <c>Waiting</c> = mindestens ein Auftrag offen (der Vergleich bleibt „wird erklärt“,
    /// niemand schreibt), <c>Texts</c> = je Paar die übernommene Begründung oder <c>null</c> (= das lokale Modell schreibt).
    /// Speichert selbst.
    /// </summary>
    internal async Task<(bool Waiting, string?[] Texts)> ExternalAsync(AppDbContext db, MoveComparison c,
        IReadOnlyList<(MoveComparisonLine Line, MoveComparisonPrompts.PairFacts Facts)> pairs, CancellationToken ct)
    {
        var now = _utcNow();
        var rows = await db.ClubFableRequests.Where(r => r.MoveComparisonId == c.Id).ToListAsync(ct);
        int? doneToday = null;
        async Task<bool> BudgetAsync()
        {
            doneToday ??= await DoneTodayAsync(db, ct);
            if (TryTakeBudget(doneToday.Value)) return true;
            _logger.LogInformation("Fable-Begründung (Watcher): Tagesdeckel {Cap} erreicht — lokales Modell", DailyCap);
            return false;
        }
        ClubFableRequest NewRequest(MoveComparisonLine line, int attempt, string prompt)
        {
            var r = new ClubFableRequest
            {
                MoveComparisonId = c.Id, MoveComparisonLineId = line.Id, Attempt = attempt, UserPrompt = prompt, CreatedAt = now,
            };
            db.ClubFableRequests.Add(r);
            return r;
        }

        var texts = new string?[pairs.Count];
        var waiting = false;
        for (var i = 0; i < pairs.Count; i++)
        {
            var (line, facts) = pairs[i];
            var latest = rows.Where(r => r.MoveComparisonLineId == line.Id).MaxBy(r => r.Attempt);
            if (latest is null)
            {
                if (await BudgetAsync()) { NewRequest(line, 1, UserPrompt(facts)); waiting = true; }
                else NewRequest(line, 1, UserPrompt(facts)).Apply(ClubFableRequestStatus.Failed, "cap");
                continue;
            }
            switch (latest.Status)
            {
                case ClubFableRequestStatus.Pending or ClubFableRequestStatus.Claimed:
                    if (now - latest.CreatedAt < ExternalTimeout) { waiting = true; break; }
                    latest.Apply(ClubFableRequestStatus.Failed, "timeout");
                    _logger.LogInformation("Fable-Begründung (Watcher): Zugvergleich {Id}, Auftrag {Request} nach {Minutes} min ohne Antwort — lokales Modell",
                        c.Id, latest.Id, (int)ExternalTimeout.TotalMinutes);
                    break;
                case ClubFableRequestStatus.Answered:
                    var review = Review(latest.Answer ?? string.Empty, facts);
                    if (review.Text is { } english)
                    {
                        latest.Status = ClubFableRequestStatus.Accepted;
                        latest.Result = english;
                        texts[i] = english;
                        break;
                    }
                    latest.Apply(ClubFableRequestStatus.Rejected, review.Reason);
                    if (review.Hint is { } hint && latest.Attempt < MaxAttempts && await BudgetAsync())
                    {
                        NewRequest(line, latest.Attempt + 1, UserPrompt(facts) + "\n\n" + hint);
                        waiting = true;
                    }
                    break;
                case ClubFableRequestStatus.Accepted:
                    texts[i] = latest.Result;
                    break;
                // Rejected ohne Nachfolger, Failed: das lokale Modell schreibt.
            }
        }
        await db.SaveChangesAsync(ct);
        return (waiting, texts);
    }

    /// <summary>Wartet der Vergleich nur noch auf den Watcher (mindestens ein offener Auftrag in der Frist, keiner geliefert oder
    /// abgelaufen)? Dann braucht der Takt der Pumpe weder Fakten noch Prüfung — billiger Vorabblick.</summary>
    internal async Task<bool> OnlyWaitingAsync(AppDbContext db, int comparisonId, CancellationToken ct)
    {
        var cutoff = _utcNow() - ExternalTimeout;
        var open = await db.ClubFableRequests.AsNoTracking().Where(r => r.MoveComparisonId == comparisonId)
            .Select(r => new { r.Status, r.CreatedAt }).ToListAsync(ct);
        var waiting = open.Any(r => r.Status is ClubFableRequestStatus.Pending or ClubFableRequestStatus.Claimed && r.CreatedAt > cutoff);
        var due = open.Any(r => r.Status == ClubFableRequestStatus.Answered
            || r.Status is ClubFableRequestStatus.Pending or ClubFableRequestStatus.Claimed && r.CreatedAt <= cutoff);
        return waiting && !due;
    }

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
            return string.IsNullOrWhiteSpace(text) || text.Length > MaxTextLength ? null : text;
        }
        catch (JsonException) { return null; }
    }

    private static readonly Regex GermanPiece = new(@"(?<![A-Za-zÄÖÜäöüß0-9])([KDTLS])(?=[a-h]?[1-8]?x?[a-h][1-8])", RegexOptions.Compiled);
    private static readonly Regex GermanPromotion = new(@"=([DTLS])", RegexOptions.Compiled);

    /// <summary>Deutsche Figurenbuchstaben (K D T L S) in englische (K Q R B N) — nur für die Prüfung, ob der Text ausschließlich
    /// Züge aus den Linien nennt, und für die Ablage (englische SAN wie beim lokalen Modell; die Anzeige übersetzt zurück).</summary>
    internal static string EnglishSan(string text)
    {
        static string Map(string p) => p switch { "D" => "Q", "T" => "R", "L" => "B", "S" => "N", _ => p };
        var s = GermanPiece.Replace(text, m => Map(m.Groups[1].Value));
        return GermanPromotion.Replace(s, m => "=" + Map(m.Groups[1].Value));
    }

    /// <summary>Der Auftrag (Muster: die Erklärungen zu Partie 236 vom 08.11.; seit 0.971.0 der taktische Grund zuerst —
    /// Befund an Vereinspartie 245, 25...Lc8: der Text zählte die Engine-Linie herunter, nannte die Gabel auf d7 in den
    /// Nebenwegen nicht und behauptete eine Stellung, die nicht auf dem Brett stand; seit 0.974.0 beantwortet Absatz 2
    /// zuerst, warum die naheliegende Antwort auf den besten Zug nicht geht — Befund an Vereinspartie 251, 20...e4: der Text
    /// erzählte 21.Lf1 nach, die Frage am Brett ist 21.Txe4; seit 0.999.6 genügt für eine Drohung des besten Zuges ein
    /// Satz — Befund an Vereinspartie 260, 15...Td8: der Text rechnete 16.Tc1 und 16.a3 mit Damenverlust vor; seit 1.001.1
    /// der Fokus auf der Frage, die sich ein Klubspieler stellt: nicht offensichtliche Verteidigungen erklären, offensichtliche
    /// Einsteller nicht — Befund an Vereinspartie 261, 19...Le5: der Text erklärte 20...Lxf4 21.Lxf4 statt 20...exf3 e.p.; seit
    /// 1.003.0 die natürlichen Züge laut Maia als Fragen des Lesers und haltende Antworten in einem Halbsatz — Befunde an
    /// Vereinspartie 259, 44...h3, und 260, 23.Sxd7 —, dazu die Bewertung des besten Zuges nur nach der besten Antwort —
    /// 22...Ld7 hieß „ausgeglichen“ wegen 23.Sb3 Db6).</summary>
    internal const string SystemPrompt =
        """
        Du bist ein erfahrener Schachtrainer und erklärst Klubspielern (Elo 1500–2000) einen Fehler aus ihrer eigenen Ligapartie.
        Die Engine hat den gespielten Zug (den schwächeren) mit dem besten Zug verglichen; du bekommst die Stellung (FEN und
        Figurenliste), beide Züge, die Bewertungen, die besten Antworten des Gegners mit Engine-Linien, geprüfte Fakten
        („Concretely“), Tests, wie dieselben Antworten gegen den besten Zug ausgehen, — wo die Widerlegung erzwungen ist —
        die anderen Verteidigungen in der Widerlegung („Other defences in the refutation line“) und — wo es sie gibt — die
        Antworten auf den besten Zug, die auf den ersten Blick gut aussehen und in der Rechnung scheitern („Obvious replies to
        the better move“), jeweils mit Engine-Linie und Fakten.

        Pro Fehler liegt der Fokus auf der Frage, die sich ein Klubspieler am Brett wirklich stellt: Erkläre die nicht
        offensichtlichen Verteidigungen und Antworten (z. B. ein Zwischenschlag, ein Schlag en passant, ein Gegenangriff),
        nicht die offensichtlichen Einsteller, bei denen der Gegner einfach zurückschlägt — das sieht jeder selbst.

        Schreibe auf Deutsch, in zwei kurzen Absätzen und höchstens einem Merksatz, zusammen höchstens 150 Wörter — knapp
        und auf den Punkt, lieber kürzer:
        1. Der taktische Grund, nicht die Nacherzählung der Engine-Linie. Nenne zuerst das Motiv beim Namen (z. B.
           Springergabel, Beseitigung des Verteidigers, Ablenkung, Fesselung, Abzugsschach, Grundreihenmatt) und was der
           gespielte Zug aufgibt oder freigibt — ein Feld, eine Deckung, eine Linie —, soweit die Fakten es belegen. Das
           Motiv benennt den Fehler des gespielten Zugs aus Sicht der Seite, die ihn spielte (was er versäumt, zulässt
           oder aufgibt), und mischt nicht die Pläne beider Seiten — das Motiv des besten Zugs gehört in Absatz 2. Dann der
           Einstieg der Widerlegung mit Zugnummer. Stehen unter „Other defences in the refutation line“ andere
           Verteidigungen, sag zu JEDER in einem Halbsatz, woran sie scheitert: der widerlegende Zug mit Zugnummer und das
           Faktum dazu (z. B. „auf 18...Txd5 folgt 19.Se7+ mit Gabel auf König und Dame“) — ausgenommen die mit dem
           Vermerk „obviously loses material … — do not discuss“: die stellen einfach Material ein, die erwähnst du nicht. Steht dort, dass eine Verteidigung
           etwa so gut ist wie die Hauptlinie, dann sag das, statt ein Scheitern zu behaupten. „Einzige Verteidigung“ oder
           „alle Züge verlieren“ nur, wenn die Fakten die Zahl der legalen Züge nennen („exactly … legal moves“);
           Verteidigungen, die nicht gerechnet sind, erwähnst du nicht. Von der Hauptlinie nur so viel, wie zum Verständnis
           nötig ist (meist zwei bis vier Halbzüge) — nie die ganze Engine-Linie herunterzählen.
           Brich eine Linie nie vor dem Zug ab, der das Material tatsächlich entscheidet: Steht in den Fakten „material is
           decided only at …“, zeig die Linie bis zu diesem Zug und nenne den entscheidenden Schlag mit Zugnummer und was er
           gewinnt (z. B. „… 25.Td8+ Df8 26.Txf8+ – Weiß gewinnt die Dame für den Turm“); die Grenze von zwei bis vier
           Halbzügen gilt dann nicht, die Züge dazwischen darfst du raffen („nach dem Abtausch auf d1 holt sich die Dame den
           Bauern b4, dann …“). Materialgewinn oder „materiell vorn“ behauptest du nur mit dem Zug, der ihn bringt.
        2. Was der beste Zug stattdessen erreicht. Stellt der beste Zug selbst eine Drohung auf (ein Faktum „Concretely,
           … attacks …“ — er greift z. B. die Dame an), genügt dafür EIN kurzer Satz (z. B. „15...Td8 greift die Dame auf
           d1 an, Weiß muss sie wegziehen“); danach geht es mit den echten Antworten des Gegners weiter, vor allem
           seiner besten. Keine Varianten, in denen der Gegner die Drohung übergeht und Material einstellt — Antworten mit
           dem Vermerk „not a real option“ erwähnst du nicht. Beantworte ZUERST die Frage, die der Leser am Brett hat: Steht unter
           „Obvious replies to the better move“ eine Antwort des Gegners — ein Zug, der auf den ersten Blick gut aussieht
           (oft das Schlagen der gerade gezogenen Figur) und erst in der Rechnung scheitert —, sag zu jeder in einem
           Satz, warum sie nicht geht: der widerlegende Zug mit Zugnummer und das Faktum dazu (z. B. „21.Txe4 scheitert
           an 21...dxc3 22.bxc3 Dxa3 mit Figurengewinn“). Steht dort „about as good as the best answer … just a trade“
           bzw. „it holds“, sag das in einem Halbsatz (z. B. „23.Sxd7 Txd7 tauscht nur, Weiß behält etwa +1,2“) statt ein
           Scheitern zu behaupten; bei „weaker … but it does not lose“ in einem Halbsatz, was die Antwort kostet. DANN erst die ruhige Hauptlinie: der Grund (welches Feld,
           welche Figur der beste Zug deckt oder welche Drohung er nimmt, soweit belegt), mit einer kurzen Linie aus den
           Daten, und warum die Widerlegung dort nicht (so) funktioniert.
        3. Passt einer der Merksätze aus der Liste im Auftrag wirklich zu diesem Fehler, eine letzte Zeile
           „Merksatz: <Kennung>“ mit seiner Kennung (z. B. „Merksatz: raum-und-tausch“). Passt keiner genau, lass die Zeile
           weg. Erfinde nie einen eigenen Merksatz und schreibe den Wortlaut nicht selbst — er wird nach der Kennung eingesetzt.

        Natürliche Züge: Ein Zug mit dem Vermerk „a natural move for a ~1600 player (Maia: 38 %)“ ist ein Zug, den ein Mensch
        dieser Stärke laut Maia (einem auf menschliche Partien trainierten Netz) wirklich spielt — er ist die Frage, die der
        Leser hat. Erkläre ihn immer: warum er scheitert, bzw. dass und warum er hält. Die Prozentzahl und den Namen Maia
        nennst du nicht.

        Regeln:
        - Die Bewertung eines Zuges ist die nach der BESTEN Antwort des Gegners („evaluation … afterwards“ bei „Better move“
          und „Weaker move“). Eine Linie mit einer schwächeren Antwort (Vermerk „WEAKER answer“) ändert daran nichts: Steht
          der beste Zug nach der besten Antwort bei −1,25, nennst du ihn nie „ausgeglichen“, nur weil eine Testlinie bei 0 endet.
        - Nur, was die Linien, Fakten und Bewertungen hergeben: keine eigenen Varianten, keine erfundenen Drohungen, Schläge oder
          Materialgewinne. Nenne nur Züge, die in den gegebenen Linien stehen.
        - Über die Stellung nur, was auf dem Brett steht: Jede Aussage darüber, wo eine Figur steht, ob sie gedeckt oder
          ungedeckt ist, was angegriffen oder gefesselt ist und wer eine Linie, Reihe oder Diagonale besetzt, muss aus der
          Figurenliste oder einem „Concretely“-Fakt folgen. Prüfe sie vor dem Schreiben Feld für Feld gegen die Figurenliste
          (nach den Zügen der Linie weitergedacht); was du nicht belegen kannst, lass weg. „Ungedeckt“, „hängt“, „steht vor
          dem König“ oder „in der Linie des Turms“ nie aus dem Gefühl. „Ungedeckt“, „hängt“ oder „ungeschützt“ nur, wenn
          ein Faktum „defended by nothing“ es sagt — sonst zählen die Fakten „attacked by …; defended by …“; der Text wird
          darauf am Brett nachgeprüft.
        - Fesselungen nur aus den Fakten „… is pinned to … by …“, „still pinned“, „the pin … is gone“, „attacks the pinned …“ und
          „answers with an attack on …“. Steht bei einer haltenden Antwort „more than a trade“, reicht „tauscht nur“ nicht: sag in
          einem Satz, dass die Fesselung bleibt, welcher Zug die gefesselte Figur angreift und welche Antwort sie rettet (z. B.
          „23.Sxd7 Txd7 löst die Fesselung nicht; auf 24.e4 rettet 24...Tc7 mit Angriff auf die Dame“).
        - Bauernstruktur: Entsteht in einer Linie eine auffällige Bauernschwäche, die ein Klubspieler sofort sieht (ein Faktum
          „pawn structure at the end of this line“: isolierter, doppelter oder rückständiger Bauer), und die Bewertung bleibt
          trotzdem etwa gleich, dann sag in EINEM Satz aus den Fakten, warum sie nicht zählt (z. B. „der isolierte Bauer e4
          ist ein Freibauer, dafür hat Weiß die Mehrheit am Damenflügel“). „Isoliert“, „Isolani“, „Freibauer“, „Doppelbauer“,
          „rückständig“ und Mehrheiten nur, wenn ein solches Faktum es nennt — der Text wird darauf am Brett nachgeprüft.
        - Materialaussagen (wer wie viel Material mehr hat) nur aus dem Faktum „in pieces: …“ am Ende der Linie (z. B.
          „Black is a knight up for a pawn“ = Schwarz hat eine Figur gegen einen Bauern mehr), nie aus der Bewertung
          ableiten: −6,4 heißt nicht „einen Bauern vorn“.
        - Züge in deutscher Notation mit den Figurenbuchstaben K (König), D (Dame), T (Turm), L (Läufer), S (Springer), z. B.
          Sf3, Lxh7+, 0-0 — Bauernzüge ohne Buchstaben. Zugnummern wie „12.Sd3“ bzw. „12...f5“. Figuren auf ihren Feldern in
          Worten („der Läufer auf c8“, „das Feld d7“), nicht als Kürzel.
        - Bewertungen in Bauerneinheiten IMMER aus Sicht von Weiß mit Komma und Vorzeichen (z. B. +1,4): plus = Weiß steht
          besser, minus = Schwarz steht besser — auch wenn Schwarz am Zug ist (dann das Vorzeichen der Zahlen oben
          umdrehen, siehe Hinweis). Nie „aus seiner Sicht“, „aus Sicht von Schwarz“ o. Ä.; keine Centipawns, keine
          Prozente.
        - Ist der Unterschied klein (unter 0,5), sag das ehrlich und halte dich kurz — dann ist es eine Ungenauigkeit, kein Drama.
        - Sprich den Leser nicht direkt an; schreibe sachlich über Weiß und Schwarz.
        Gib das JSON-Objekt {"explanation": "..."} zurück; Absätze mit Leerzeile trennen.
        """;

    /// <summary>Die Fakten wie beim lokalen Modell (<see cref="MoveComparisonPrompts.UserPrompt"/>, Bewertungen dort aus Sicht der
    /// Seite am Zug) im ausführlichen Zuschnitt (Figurenliste, Gabeln, andere Verteidigungen), dazu die Seite am Zug — der
    /// Text soll aus Sicht von Weiß bewerten.</summary>
    internal static string UserPrompt(MoveComparisonPrompts.PairFacts f) =>
        MoveComparisonPrompts.UserPrompt(f, detailed: true)
        + $"\n\nHinweis: Die Bewertungen oben sind aus Sicht des Spielers am Zug ({(f.MoverWhite ? "Weiß" : "Schwarz")}); "
        + "im Text bitte aus Sicht von Weiß angeben"
        + (f.MoverWhite ? "" : " — Schwarz ist am Zug, also das Vorzeichen umdrehen (oben +2.5 = im Text −2,5; oben −1.2 = im Text +1,2)")
        + ". Die Züge oben stehen in englischer Notation (N=S, B=L, R=T, Q=D)."
        + "\n\nMerksätze (nur diese, höchstens einer, per Kennung):\n" + ChessMaxims.PromptList();
}
