using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.League;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using static RookHub.Api.Services.League.ClubPgnText;
using static RookHub.Api.Services.League.ClubSideResolver;

namespace RookHub.Api.Services.League;

/// <summary>
/// Die Schreibwege der Vereins-Datenbank (aus <see cref="LeagueClubService"/> gezogen, Zerlegung Z14): Brettpaarung
/// zuordnen und bestätigen, speichern samt Spielerkarten, ältere Fassungen archivieren, Namen/Ergebnis und Züge
/// korrigieren, nach dem Anmelden zuordnen, löschen (einzeln und je Teilen-Link). Die Einlesewege
/// (<see cref="ClubPgnReader"/>) speichern über <see cref="SaveAsync"/>, <see cref="ApplyPairingsAsync"/> und
/// <see cref="RebalanceAsync"/>.
/// </summary>
internal sealed class ClubGameWriter
{
    private readonly AppDbContext _db;
    private readonly ILogger _log;
    private readonly Func<DateTime> _now;
    private readonly GameAnalysisService? _analyses;
    private readonly LeaguePairingFinder _pairings;
    private readonly ClubGameReader _reader;
    /// <summary>Zusammenfassung automatisch anfordern — nach dem Anlegen (<see cref="SaveAsync"/>) und nach dem nachträglichen
    /// Zuordnen einer Ligapaarung; die Regeln stehen dort.</summary>
    private readonly ClubGameAutoSummary _autoSummary;

    public ClubGameWriter(AppDbContext db, ILogger log, Func<DateTime> now, GameAnalysisService? analyses,
        LeaguePairingFinder pairings, ClubGameReader reader, Microsoft.Extensions.Configuration.IConfiguration? config = null)
    {
        _db = db; _log = log; _now = now; _analyses = analyses; _pairings = pairings; _reader = reader;
        _autoSummary = new ClubGameAutoSummary(db, log, now, config);
    }

    private IQueryable<LeagueClubGame> Games(LeagueClub club) => ClubGameReader.GamesOf(_db, club);

    /// <summary>Nach dem Speichern: die vorläufigen Zuordnungen (0.832.0) der Begegnungen dieser Partien gemeinsam neu verteilen —
    /// mit jeder weiteren Partie derselben Begegnung wird die Brettfolge genauer.</summary>
    internal Task<int> RebalanceAsync(LeagueClub club, IEnumerable<LeagueClubGame> games, CancellationToken ct) =>
        new LeagueProvisionalPairing(_db).RebalanceAsync(club, games, DateOnly.FromDateTime(_now()), ct, _log);

    /// <summary>
    /// Eine schon gespeicherte Vereinspartie OHNE Zuordnung nachträglich zuordnen (0.832.0) — wie beim Hinzufügen: der eindeutige
    /// genaue Treffer, sonst die vorläufige Zuordnung zur laufenden Runde. Für den manual-scan-Weg des Watchers mit
    /// <c>clubGameId</c> und den Nachtrag von Partien, die vor 0.832.0 eingelesen wurden. → ob es die Partie gibt, und die gesetzte Paarung.
    /// </summary>
    /// <param name="clubId">Nur eine Partie dieses Vereins (sonst <c>Found = false</c>).</param>
    /// <param name="userId">Wer zuordnet — Anforderer einer dadurch automatisch angeforderten Zusammenfassung.</param>
    public async Task<(bool Found, int? Id)> AssignPairingIfUnlinkedAsync(int clubGameId, CancellationToken ct = default, int? clubId = null,
        int? userId = null)
    {
        var g = await _db.LeagueClubGames.FirstOrDefaultAsync(x => x.Id == clubGameId && (clubId == null || x.ClubId == clubId), ct);
        if (g is null) return (false, null);
        if (g.LeagueGameId != null || LeagueGameLinks.KeyOf(g) != null) return (true, null);
        var club = await _db.LeagueClubs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == g.ClubId, ct);
        if (club is null) return (true, null);
        var date = FullDateOf(PgnParser.SplitGames(g.Pgn).FirstOrDefault().Headers?.GetValueOrDefault("Date"));
        await ApplyPairingsAsync(club, new[] { (g, (int?)null, date, SansOf(g.Pgn)) }, ct);
        if (g.LeagueGameId is null) return (true, null);
        await _db.SaveChangesAsync(ct);
        await RebalanceAsync(club, new[] { g }, ct);
        _log.LogInformation("Vereins-Datenbank: Partie {Id} nachträglich zugeordnet — Brettpaarung {Pairing}{Provisional}", g.Id,
            g.LeagueGameId, g.LeaguePairingProvisional ? " (vorläufig)" : "");
        await _autoSummary.RequestAsync(new[] { g }, userId, ct);
        return (true, g.LeagueGameId);
    }

    /// <summary>„Bestätigen" von Hand (0.832.0): die vorläufige Zuordnung gilt als fest. Nur wer die Partie bearbeiten darf.
    /// → <c>null</c> = unbekannt/anderer Verein, sonst ob sie vorher vorläufig war; <c>Reason</c> <c>forbidden</c>/<c>notLinked</c>.</summary>
    public async Task<(bool? Changed, string? Reason)> ConfirmPairingAsync(LeagueClub club, int userId, bool canManage, int id, CancellationToken ct = default)
    {
        var g = await Games(club).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (g is null) return (null, "notFound");
        if (!CanDelete(g, userId, canManage)) return (null, "forbidden");
        if (g.LeagueGameId is null && LeagueGameLinks.KeyOf(g) is null) return (null, "notLinked");
        if (!g.LeaguePairingProvisional) return (false, null);
        g.LeaguePairingProvisional = false;
        await _db.SaveChangesAsync(ct);
        _log.LogInformation("Vereins-Datenbank: vorläufige Ligapaarung der Partie {Id} von Hand bestätigt", g.Id);
        return (true, null);
    }

    /// <summary>Die Wahl der Paarung an die Partie: gewählt (<c>&gt; 0</c>), ausdrücklich keine (<c>0</c>) oder — fehlt die
    /// Angabe — die eindeutig erkannte. Ändert sich dabei das Jahr, wird das PGN neu geschrieben.</summary>
    internal async Task ApplyPairingsAsync(LeagueClub club,
        IReadOnlyList<(LeagueClubGame Game, int? Choice, DateOnly? Date, IReadOnlyList<string> Sans)> items, CancellationToken ct)
    {
        var auto = items.Where(x => x.Choice is null).ToList();
        var picks = auto.Count == 0 ? new List<List<LeaguePairingFinder.Option>>()
            : await _pairings.ForManyAsync(auto.Select(x => LeaguePairingFinder.QueryOf(x.Game, x.Date)).ToList(), ct, club);
        var autoIds = auto.Select((x, i) => (x.Game, LeaguePairingFinder.AutoPick(picks[i]))).ToDictionary(t => t.Game, t => t.Item2);
        foreach (var (game, choice, _, sans) in items)
        {
            var id = choice ?? autoIds.GetValueOrDefault(game);
            if (id is null) continue;
            var year = game.Year;
            await _pairings.ApplyAsync(game, id.Value, ct);
            if (game.Year != year) game.Pgn = PgnOf(game, sans);
        }
    }

    /// <summary>Der Vermerk eines Teilen-Links an seinen Partien: SHA-256 (hex) des Tokens — der Link selbst (144 Bit
    /// Zufall) lässt sich daraus nicht zurückgewinnen, der Verwalter mit dem Link findet seine Partien aber wieder.</summary>
    public static string ShareHashOf(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token.Trim()))).ToLowerInvariant();

    /// <summary>Gemerkte Zuordnungen speichern — NUR mit Konto (ein Teilen-Link soll nicht festlegen, wer ein Name für
    /// alle ist). Ein Fehler dabei (zwei gleichzeitige Uploads legen denselben Namen an) lässt den Import nicht scheitern.</summary>
    internal async Task<int> RememberAsync(List<(string Raw, LeagueNameAliases.Entry Target)> items, CancellationToken ct)
    {
        if (items.Count == 0) return 0;
        try { return await new LeagueNameAliases(_db).SaveAsync(items, _now(), ct); }
        catch (DbUpdateException ex)
        {
            _log.LogWarning(ex, "Vereins-Datenbank: gemerkte Zuordnungen nicht gespeichert");
            _db.ChangeTracker.Clear();
            return 0;
        }
    }

    /// <summary>Herkunft: der Teilen-Link (als Hash) IMMER, auch bei „Schwaz" — sonst entfernte der Rückbau
    /// (<see cref="DeleteByShareAsync"/>) genau diese Partien nicht. Zeitpunkt und Hochladender NUR bei Partien ohne
    /// „Schwaz" (siehe Klassenkommentar), der Hochladende nur mit Konto — ein Teilen-Link speichert nie, wer es war.</summary>
    internal static void Stamp(LeagueClubGame g, int? userId, DateTime now, string? shareHash, string? claimHash = null)
    {
        g.UploadShareHash = shareHash;
        if (userId is null) g.ClaimKeyHash = claimHash;   // auch bei „Schwaz": zugeordnet wird nur nach Zustimmung
        if (g.Anonymized) return;
        g.UploadedByUserId = userId;
        g.CreatedAt = now;
    }

    /// <param name="uploaderUserId">Mit Konto hochgeladen: dieses Konto bekommt die Glocke, sobald die Analyse der Partie
    /// tief durch ist (0.904.0, <see cref="GameAnalysisWatchers"/>) — auch bei „Schwaz"-Partien, die den Hochladenden
    /// sonst nicht speichern (die Zeile ist intern und geht mit der Glocke).</param>
    /// <param name="club">Der Verein der Partien (fehlt = nachgeschlagen) — für die Elo aus der Meldeliste (1.053.0).</param>
    /// <param name="dateOf">Der volle Partietag aus dem Upload (die Zeile trägt nur das Jahr) — für die Altersgrenze der
    /// automatischen Zusammenfassung (<see cref="ClubGameAutoSummary"/>).</param>
    internal async Task SaveAsync(List<LeagueClubGame> games, CancellationToken ct, int? uploaderUserId = null,
        Func<LeagueClubGame, DateOnly?>? dateOf = null, LeagueClub? club = null)
    {
        if (games.Count == 0) return;
        await FillRosterEloAsync(games, dateOf, club, ct);
        _db.LeagueClubGames.AddRange(games);
        await _db.SaveChangesAsync(ct);
        if (uploaderUserId is int uid) await WatchAsync(uid, games.Select(g => g.Id), ct);
        await RefreshCardsAsync(games.SelectMany(g => new[] { g.WhiteFide, g.BlackFide }), ct);
        // Neue Ligapartie der laufenden Saison: Zusammenfassung gleich anfordern (die Paarung steht seit ApplyPairingsAsync).
        await _autoSummary.RequestAsync(games, uploaderUserId, ct, dateOf);
    }

    /// <summary>Fehlende Elo neuer Partien aus den Meldelisten (1.053.0, <see cref="ClubGameRosterElo"/>) — vor dem Speichern, nach der
    /// Ligapaarung (deren Saison zählt zuerst).</summary>
    private async Task FillRosterEloAsync(List<LeagueClubGame> games, Func<LeagueClubGame, DateOnly?>? dateOf, LeagueClub? known,
        CancellationToken ct)
    {
        foreach (var group in games.Where(g => g.WhiteElo is null || g.BlackElo is null).GroupBy(g => g.ClubId))
        {
            var club = known?.Id == group.Key ? known : await _db.LeagueClubs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == group.Key, ct);
            if (club is null) continue;
            var roster = await _reader.RosterAsync(club, ct);
            foreach (var g in group)
                if (ClubGameRosterElo.Fill(g, club, roster, g.PlayedOn ?? dateOf?.Invoke(g)) is { Any: true } f)
                    _log.LogInformation("Vereins-Datenbank {Club}: Elo aus der Meldeliste ergänzt ({White} {WhiteElo} – {Black} {BlackElo})",
                        club.Id, g.White, f.White, g.Black, f.Black);
        }
    }

    /// <summary>Ergebnis des Nachtrags <see cref="BackfillRosterEloAsync"/>.</summary>
    internal sealed record RosterEloItem(int ClubGameId, int ClubId, string White, string Black, int? WhiteElo, int? BlackElo);

    /// <inheritdoc cref="BackfillRosterEloAsync"/>
    internal sealed record RosterEloReport(bool DryRun, int Scanned, int Games, int WhiteSides, int BlackSides, List<RosterEloItem> Items);

    /// <summary>
    /// Nachtrag (1.053.0): bestehende, nicht archivierte Vereinspartien ohne Elo auf einer Seite bekommen sie aus den Meldelisten
    /// (<see cref="ClubGameRosterElo"/>; eine vorhandene bleibt). Idempotent — ein zweiter Lauf findet nichts mehr. <paramref name="dryRun"/>
    /// zählt und listet nur. Sonst je Partie: Spalten + PGN, Kopf der Analysen (<see cref="GameAnalysisService.SyncClubGameAsync"/>), am
    /// Ende die Spielerkarten der beteiligten FIDE-IDs. Partietag: <see cref="LeagueClubGame.PlayedOn"/>, sonst der volle Tag im PGN.
    /// </summary>
    internal async Task<RosterEloReport> BackfillRosterEloAsync(bool dryRun, int? onlyId, CancellationToken ct)
    {
        var items = new List<RosterEloItem>();
        var scanned = 0;
        var cards = new List<string?>();
        foreach (var club in await _db.LeagueClubs.AsNoTracking().OrderBy(c => c.Id).ToListAsync(ct))
        {
            var q = ClubGameReader.GamesOf(_db, club).Where(g => g.ArchivedAt == null && (g.WhiteElo == null || g.BlackElo == null));
            if (onlyId is { } only) q = q.Where(g => g.Id == only);
            var games = await q.OrderBy(g => g.Id).ToListAsync(ct);
            if (games.Count == 0) continue;
            var roster = await _reader.RosterAsync(club, ct);
            foreach (var g in games)
            {
                scanned++;
                var date = g.PlayedOn ?? FullDateOf(PgnParser.SplitGames(g.Pgn).FirstOrDefault().Headers?.GetValueOrDefault("Date"));
                var f = dryRun ? ClubGameRosterElo.Lookup(g, club, roster, date) : ClubGameRosterElo.Fill(g, club, roster, date);
                if (!f.Any) continue;
                items.Add(new RosterEloItem(g.Id, g.ClubId, g.White, g.Black, f.White, f.Black));
                if (dryRun) continue;
                await _db.SaveChangesAsync(ct);
                if (_analyses != null) await _analyses.SyncClubGameAsync(g, ct);
                cards.Add(g.WhiteFide);
                cards.Add(g.BlackFide);
            }
        }
        if (!dryRun) await RefreshCardsAsync(cards, ct);
        var report = new RosterEloReport(dryRun, scanned, items.Count, items.Count(i => i.WhiteElo != null), items.Count(i => i.BlackElo != null), items);
        _log.LogInformation("Vereins-Datenbank: Elo aus der Meldeliste {Mode} — {Games} von {Scanned} Partien ohne Elo ({White} Weiß, {Black} Schwarz)",
            dryRun ? "(Probelauf)" : "nachgetragen", report.Games, scanned, report.WhiteSides, report.BlackSides);
        return report;
    }

    /// <summary>Übertragene Partien der eigenen Mannschaft (1.017.0): je Partie genau eine Zusammenfassung —
    /// <see cref="ClubGameAutoSummary.RequestBroadcastAsync"/>.</summary>
    internal Task<int> RequestBroadcastSummariesAsync(IReadOnlyCollection<LeagueClubGame> games, DateOnly since, CancellationToken ct) =>
        _autoSummary.RequestBroadcastAsync(games, since, ct);

    /// <summary>Glocke „Analyse fertig" vormerken — Beiwerk: ein Fehler dabei lässt den Upload nicht scheitern.</summary>
    private async Task WatchAsync(int userId, IEnumerable<int> clubGameIds, CancellationToken ct)
    {
        var watchers = new GameAnalysisWatchers(_db);
        try { await watchers.WatchClubGamesAsync(userId, clubGameIds, ct); }
        catch (DbUpdateException ex)
        {
            _log.LogWarning(ex, "Vereins-Datenbank: Glocke „Analyse fertig“ nicht vorgemerkt");
            watchers.Forget();
        }
    }

    /// <summary>Spielerkarten der betroffenen Ligaspieler neu rechnen und die Partienzahl in den Ansichten nachziehen.</summary>
    private async Task RefreshCardsAsync(IEnumerable<string?> fides, CancellationToken ct)
    {
        var ids = fides.Where(f => !string.IsNullOrEmpty(f)).Select(f => f!).Distinct(StringComparer.Ordinal).ToList();
        if (ids.Count == 0) return;
        var store = new LeagueProfileStore(_db);
        var now = _now();
        using (await store.LockCardsAsync(ct))
        {
            foreach (var f in ids) await store.RebuildAsync(f, ct, now: now);
            await _db.SaveChangesAsync(ct);
        }
        await store.PatchViewCountsAsync(ids, ct);
    }

    /// <summary>
    /// Ältere Fassungen DIESER Partie archivieren (2026-10-06, Wunsch: „wenn eine 2. Partie über ein Scoresheet hinzugefügt wird,
    /// die schon eingegeben ist, das alte archivieren, damit es nicht mehr aufscheint" — Anlass: Gruber–Schöler zweimal
    /// eingelesen, Partien 153 und 164). Dieselbe Partie heißt: dieselbe feste Ligapaarung, oder dasselbe Jahr, dieselben
    /// Spieler (FIDE-ID, auch die interne hinter „Schwaz", sonst der Name) und dieselben ersten
    /// <see cref="ClubSideResolver.SameGamePrefixPlies"/> Halbzüge; dazu dieselben Züge bis auf das Ende (<see cref="ClubGameDuplicates"/>,
    /// z. B. mit „Schwaz“ auf der einen und echtem Namen auf der anderen Seite). Die Analyse der alten Fassung geht (die neue wird
    /// gerechnet).
    /// <para>Was davon von selbst ins Archiv geht, entscheidet <paramref name="mayReplace"/>; der Rest bleibt als mögliche Dublette
    /// stehen (<see cref="ClubGameReader.ListAsync"/> zeigt sie dem Verwalter, er bestätigt mit <see cref="ArchiveOlderAsync"/>).</para>
    /// </summary>
    /// <param name="mayReplace">Darf die neue Partie DIESE ältere Fassung (samt ihrer Zugfolge) ersetzen? <c>null</c> = jede.</param>
    /// <returns>Wie viele archiviert wurden und wie viele als mögliche Dublette stehen bleiben.</returns>
    internal async Task<(int Archived, int Open)> ArchiveOlderVersionsAsync(LeagueClubGame game, IReadOnlyList<string> sans, DateTime now,
        CancellationToken ct, Func<LeagueClubGame, IReadOnlyList<string>, bool>? mayReplace = null)
    {
        var loose = ClubGameDuplicates.LoosePlies(game.Plies).ToList();   // „bis auf das Ende gleich“ braucht gleiches Jahr und ±1 Halbzug
        // Gleiche Paarung = gleiche Id ODER gleicher Schlüssel (Tnr, Runde, Begegnung, Brett) — eine ältere Fassung kann noch eine
        // Id von vor dem letzten Aktualisieren tragen (0.716.1).
        var (kt, kr, km, kb) = (game.LeagueTnr, game.LeagueRound, game.LeagueMatchNo, game.LeagueBoard);
        var cands = await _db.LeagueClubGames
            .Where(c => c.ClubId == game.ClubId)   // nur im eigenen Verein
            .Where(c => c.Id != game.Id && (c.Year == game.Year && loose.Contains(c.Plies)
                || game.LeagueGameId != null && c.LeagueGameId == game.LeagueGameId
                || kt != null && c.LeagueTnr == kt && c.LeagueRound == kr && c.LeagueMatchNo == km && c.LeagueBoard == kb
                || c.Year == game.Year && (c.White == game.White || game.WhiteFide != null && c.WhiteFide == game.WhiteFide)
                                       && (c.Black == game.Black || game.BlackFide != null && c.BlackFide == game.BlackFide)))
            .ToListAsync(ct);
        // Die Paarung jeder Kandidatin, wie sie HEUTE steht — eine tote Id zählt wie keine Zuordnung (darf nicht als „andere
        // feste Paarung" die Archivierung verhindern).
        // UI-Sweep 2026-10-11 (r2-l-dup-game): auch die eigene Paarung aufgelöst (eine tote Id ist keine feste Paarung) — die
        // Regel steht in SameVersion und gilt gleich für den Hinweis „möglicherweise doppelt" in der Liste.
        var live = await LeagueGameLinks.ResolveAsync(_db, cands.Append(game), ct, _log);
        var mine = live.GetValueOrDefault(game.Id)?.Id;
        var old = new List<LeagueClubGame>();
        var open = 0;
        foreach (var c in cands)
        {
            var cSans = SansOf(c.Pgn);
            if (!ClubGameDuplicates.MayBeSame(c, live.GetValueOrDefault(c.Id)?.Id, cSans, game, mine, sans)) continue;
            if (mayReplace?.Invoke(c, cSans) ?? true) old.Add(c);
            else open++;
        }
        if (open > 0)
            _log.LogInformation("Vereins-Datenbank: Partie {Id} ist möglicherweise doppelt ({Open} vorhandene Fassung(en) bleiben stehen)", game.Id, open);
        if (old.Count == 0) return (0, open);
        foreach (var c in old)
        {
            c.ArchivedAt = now;
            c.ReplacedById = game.Id;
        }
        await _db.SaveChangesAsync(ct);
        if (_analyses != null) foreach (var c in old) await _analyses.DeleteForClubGameAsync(c.Id, ct);
        await RefreshCardsAsync(old.SelectMany(c => new[] { c.WhiteFide, c.BlackFide }), ct);
        _log.LogInformation("Vereins-Datenbank: Partie {Id} ersetzt ältere Fassung(en) {Old} — archiviert", game.Id,
            string.Join(",", old.Select(c => c.Id)));
        return (old.Count, open);
    }

    /// <summary>
    /// Ersetzt eine neue Formular-Partie die ältere Fassung <paramref name="old"/> von selbst? (Entscheidung des Betreibers, 24.12.2026)
    /// <list type="bullet">
    /// <item>Ohne Konto (Teilen-Link): nie.</item>
    /// <item>Wer die alte Partie bearbeiten darf (<see cref="CanDelete"/>): ja.</item>
    /// <item>Ein anderes Konto: nur dieselbe Partie in anderer Lesung — gleiches Jahr, gleiche Spieler, gleicher Zuganfang.</item>
    /// <item>In jedem Fall nicht, wenn die neue Lesung deutlich kürzer ist (<see cref="ClubGameDuplicates.MuchShorter"/>).</item>
    /// </list>
    /// </summary>
    internal static bool MayReplace(LeagueClubGame old, IReadOnlyList<string> oldSans, LeagueClubGame game, IReadOnlyList<string> sans,
        int? userId, bool canManage) =>
        userId is int uid && !ClubGameDuplicates.MuchShorter(old, game)
        && (CanDelete(old, uid, canManage) || SamePlayersAndStart(old, game, oldSans, sans));

    /// <summary>
    /// Fassungen, die von gerade ENTFERNTEN Partien ersetzt worden waren, wieder einblenden (nach <c>SaveChanges</c>, vor dem Neurechnen
    /// der Karten). Hatte die entfernte Partie selbst schon eine Nachfolgerin, die noch steht, bleibt die ältere archiviert und zeigt
    /// auf diese. Die Analyse einer zurückgeholten Partie rechnet der Stapel neu — sie fehlt ihr dann wie einer neu hochgeladenen.
    /// → die wieder sichtbaren Partien.
    /// </summary>
    private async Task<List<LeagueClubGame>> RestoreReplacedAsync(IReadOnlyCollection<LeagueClubGame> removed, CancellationToken ct)
    {
        var next = removed.ToDictionary(g => g.Id, g => g.ReplacedById);
        var ids = next.Keys.ToList();
        var olds = await _db.LeagueClubGames.IgnoreQueryFilters()
            .Where(g => g.ArchivedAt != null && g.ReplacedById != null && ids.Contains(g.ReplacedById.Value)).ToListAsync(ct);
        if (olds.Count == 0) return olds;
        int? Successor(int? id)
        {
            for (var i = 0; i <= next.Count && id is { } cur; i++)
            {
                if (!next.TryGetValue(cur, out var n)) return cur;
                id = n;
            }
            return null;
        }
        var successors = olds.Select(g => Successor(g.ReplacedById)).OfType<int>().Distinct().ToList();
        var standing = (await _db.LeagueClubGames.IgnoreQueryFilters().Where(g => successors.Contains(g.Id)).Select(g => g.Id).ToListAsync(ct)).ToHashSet();
        var back = new List<LeagueClubGame>();
        foreach (var g in olds)
        {
            if (Successor(g.ReplacedById) is { } s && standing.Contains(s)) { g.ReplacedById = s; continue; }
            g.ArchivedAt = null;
            g.ReplacedById = null;
            back.Add(g);
        }
        await _db.SaveChangesAsync(ct);
        if (back.Count > 0)
            _log.LogInformation("Vereins-Datenbank: ersetzte Fassung(en) {Ids} wieder aktiv", string.Join(",", back.Select(g => g.Id)));
        return back;
    }

    /// <summary>UI-Sweep 2026-10-11 (r2-l-dup-game): Verwalter archiviert die anderen Fassungen dieser Partie (die behält er) —
    /// derselbe Weg wie nach einem Formular. <c>null</c> = gibt es (im Verein) nicht; sonst die Zahl der archivierten.</summary>
    public async Task<int?> ArchiveOlderAsync(LeagueClub club, int id, CancellationToken ct = default)
    {
        var g = await Games(club).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (g == null) return null;
        return (await ArchiveOlderVersionsAsync(g, SansOf(g.Pgn), _now(), ct)).Archived;
    }

    // ── Korrigieren ─────────────────────────────────────────────────

    /// <summary>
    /// Namen und Ergebnis einer gespeicherten Partie korrigieren (Wunsch 2026-09-28: „auf /verein die Namen anpassen,
    /// Ergebnis soll auch anpassbar sein"). Wer darf: wie beim Löschen. Eine Seite „Schwaz" bleibt anonym (<c>anonymous</c>).
    /// Eine geänderte Seite wird abgeglichen wie beim Import (Ligaspieler, Megabase, gemerkte Zuordnung); die unveränderte
    /// gilt weiter als bekannt. Es gelten dieselben Regeln wie beim Hochladen (<c>noLeaguePlayer</c>, <c>onlyOwnClub</c>).
    /// War ein Name vorher niemandem zugeordnet (ohne FIDE-ID), wird die Zuordnung gemerkt — die nächste Übersicht erkennt ihn
    /// (nicht beim Vereins-Platzhalter, <see cref="IsPlaceholder"/>).
    /// Ist der neue Spieler einer von Schwaz (oder setzt der Nutzer „ersetzen"), wird die Seite zu „Schwaz" — wie beim
    /// Hochladen, und dann fällt auch der Hochladende weg (gemeldet 2026-09-28: korrigiert auf „Oberschmid, Patrik", der
    /// Name blieb stehen). Eine Korrektur kann nur anonymisieren, nie einen Namen zurückholen.
    /// </summary>
    public async Task<(LeagueClubGame? Game, string? Reason)> UpdateAsync(LeagueClub club, int userId, bool canManage, int id,
        LeagueClubGameUpdateRequest req, CancellationToken ct = default)
    {
        var g = await Games(club).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (g == null) return (null, "notFound");
        if (!CanDelete(g, userId, canManage)) return (null, "forbidden");
        bool Anon(string name, string? fide) => g.Anonymized && club.IsAnon(name, fide);
        if ((req.White != null && Anon(g.White, g.WhiteFide)) || (req.Black != null && Anon(g.Black, g.BlackFide)))
            return (null, "anonymous");
        if (req.Result is { } r0 && !ClubPgnText.Results.Contains(r0)) return (null, "invalidResult");
        var lk = await _reader.LookupsAsync(club, new[] { g.White, g.Black, req.White?.Name, req.Black?.Name },
            new[] { g.WhiteFide, g.BlackFide, req.White?.Fide, req.Black?.Fide }, ct);
        Side Current(string name, string? fide, int? elo) => Anon(name, fide)
            ? new Side(name, LeagueRosterIndex.None, elo, true)   // die Elo der „Schwaz“-Seite bleibt (1.053.0)
            : new Side(name, LeagueRosterIndex.None, elo, false, fide, new LeagueMegaPlayers.Hit(name, fide));   // war schon angenommen
        // Eigener Verein → ersetzt: erzwingt Decided selbst, wie auf den Wegen Import und AddGame (F7-008).
        var w = req.White is { } dw ? Decided(dw, g.White, g.WhiteFide, g.WhiteElo, lk) : Current(g.White, g.WhiteFide, g.WhiteElo);
        var b = req.Black is { } db ? Decided(db, g.Black, g.BlackFide, g.BlackElo, lk) : Current(g.Black, g.BlackFide, g.BlackElo);
        var moveText = PgnParser.SplitGames(g.Pgn).Select(x => x.MoveText).FirstOrDefault() ?? string.Empty;
        var sans = PgnParser.ExtractMainlineSans(moveText);
        var (built, reason) = Build(club, w, b, sans, g.Year, req.Result ?? g.Result, g.Event);
        if (built == null) return (null, reason);
        // Notierte Restzeiten ([%clk], 1.015.0) gehören zu den Zügen, nicht zu den Namen — sie bleiben.
        // Ebenso der Kopf über die Spalten hinaus (Ort, Bedenkzeit, Titel/Mannschaft einer unveränderten Seite, 1.054.0).
        built.Pgn = g.Pgn;
        built.Pgn = PgnOf(built, sans, ClocksOf(g.Pgn));
        var before = new[] { g.WhiteFide, g.BlackFide };
        var head = SavedGameClubHeaders.Head.Of(g);
        var remember = new List<(string Raw, LeagueNameAliases.Entry Target)>();
        if (req.White != null && g.WhiteFide == null && !IsPlaceholder(club, g.White, null) && w.Identity is { } iw) remember.Add((g.White, iw));
        if (req.Black != null && g.BlackFide == null && !IsPlaceholder(club, g.Black, null) && b.Identity is { } ib) remember.Add((g.Black, ib));
        (g.White, g.Black, g.WhiteFide, g.BlackFide, g.WhiteElo, g.BlackElo, g.Result, g.Event, g.Pgn) =
            (built.White, built.Black, built.WhiteFide, built.BlackFide, built.WhiteElo, built.BlackElo, built.Result, built.Event, built.Pgn);
        // Der echte Name hinter „Schwaz": eine geänderte Seite bringt ihn mit; eine unveränderte behält den bisherigen.
        if (req.White != null) (g.WhiteRealName, g.WhiteRealFide) = (built.WhiteRealName, built.WhiteRealFide);
        if (req.Black != null) (g.BlackRealName, g.BlackRealFide) = (built.BlackRealName, built.BlackRealFide);
        // Brettpaarung (0.678.0): fehlt = unverändert
        var linkedBefore = g.LeagueGameId;
        if (req.LeagueGameId is { } pairing)
        {
            var year = g.Year;
            await _pairings.ApplyAsync(g, pairing, ct);
            if (g.Year != year) g.Pgn = PgnOf(g, sans);
        }
        // Fehlt nach der Korrektur eine Elo: aus der Meldeliste (1.053.0) — auch für einen gerade eingetragenen Spieler.
        ClubGameRosterElo.Fill(g, club, lk.Roster, g.PlayedOn ?? FullDateOf(PgnParser.SplitGames(g.Pgn).FirstOrDefault().Headers?.GetValueOrDefault("Date")));
        if (built.Anonymized && !g.Anonymized)
        {
            // Jetzt mit „Schwaz": weder wer hochgeladen hat noch wann (Klassenkommentar).
            g.Anonymized = true;
            g.UploadedByUserId = null;
            g.CreatedAt = null;
        }
        await _db.SaveChangesAsync(ct);
        // Die Analyse der Partie trägt deren Namen — ein „Schwaz" muss auch dort ankommen.
        if (_analyses != null) await _analyses.SyncClubGameAsync(g, ct);
        // Die Kopien in „Meine Partien" ziehen mit, wie bei der Zugkorrektur — nur mit öffentlichen Namen (1.002.1).
        var copies = await SavedGameClubHeaders.ApplyAsync(_db, head, g, club.AnonName, ct);
        if (copies > 0) _log.LogInformation("Vereins-Datenbank: Korrektur von Partie {Id} in {Copies} Kopien übernommen", g.Id, copies);
        await RefreshCardsAsync(before.Concat(new[] { g.WhiteFide, g.BlackFide }), ct);
        await RememberAsync(remember, ct);
        // Nachträglich einer Ligapaarung zugeordnet (oder umgehängt): wie eine neue Ligapartie.
        if (g.LeagueGameId is { } linkedNow && linkedNow != linkedBefore) await _autoSummary.RequestAsync(new[] { g }, userId, ct);
        _log.LogInformation("Vereins-Datenbank: Partie {Id} korrigiert", g.Id);
        return (g, null);
    }

    /// <summary>
    /// Die ZÜGE einer Vereinspartie korrigieren (0.660.0, Wunsch 2026-10-05: „einen Korrigieren-Knopf, der wie beim
    /// initialen Beheben von Unsicherheiten das Interface öffnet"). Gleiche Rechte wie <see cref="UpdateAsync"/>. Neu
    /// geschrieben werden PGN, Halbzüge und der Dubletten-Schlüssel; die Analyse wird auf die neue Zugfolge umgebaut
    /// (gleiche Stellungen bleiben gerechnet, die Pumpe rechnet nur die geänderten — samt Taktik-Ernte), die Spielerkarten werden neu gebaut. Die verbundenen Kopien
    /// zieht der Aufrufer nach (<c>ClubGameCorrectionService</c>). → (Partie, neue SAN) oder ein Grund: <c>notFound</c>,
    /// <c>forbidden</c>, <c>noMoves</c>, <c>tooLong</c>, <c>illegal</c>.
    /// </summary>
    /// <param name="clocks">Restzeit je Halbzug aus der Formular-Korrektur (1.015.0, Sekunden, <c>null</c> = keine); fehlt die
    /// Liste, bleiben die Uhren der unveränderten Züge von vorn. Ändern sich NUR die Uhren, wird nur das PGN neu geschrieben.</param>
    public async Task<(LeagueClubGame? Game, IReadOnlyList<string>? Sans, string? Reason)> CorrectMovesAsync(LeagueClub club, int userId,
        bool canManage, int id, IReadOnlyList<string> moves, CancellationToken ct = default, IReadOnlyList<int?>? clocks = null)
    {
        var g = await Games(club).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (g == null) return (null, null, "notFound");
        if (!CanDelete(g, userId, canManage)) return (null, null, "forbidden");
        var clean = moves.Where(m => !string.IsNullOrWhiteSpace(m)).Select(m => m.Trim()).ToList();
        if (clean.Count == 0) return (null, null, "noMoves");
        if (clean.Count > MaxPlies) return (null, null, "tooLong");
        List<string> sans;
        try { sans = SavedGameService.LegalSans(clean); }
        catch (ArgumentException) { return (null, null, "illegal"); }
        var old = PgnParser.ExtractMainlineSans(PgnParser.SplitGames(g.Pgn).Select(x => x.MoveText).FirstOrDefault() ?? string.Empty);
        if (old.SequenceEqual(sans))
        {
            if (clocks != null && !Padded(ClocksOf(g.Pgn), sans.Count).SequenceEqual(Padded(clocks, sans.Count)))
            {
                g.Pgn = PgnOf(g, sans, clocks);
                await _db.SaveChangesAsync(ct);
                _log.LogInformation("Vereins-Datenbank: Uhren von Partie {Id} korrigiert", g.Id);
            }
            // Gleiche Züge noch einmal gespeichert: die fremde Fassung auf den Karten trotzdem nachziehen (1.051.0) — so holt
            // ein erneutes Speichern eine Korrektur von vor 1.051.0 nach (Prod: Vereinspartie 292).
            if (await ApplyToCardsAsync(g, old, sans, ct) > 0) await RefreshCardsAsync(CardFides(g), ct);
            return (g, sans, null);
        }
        g.Pgn = PgnOf(g, sans, clocks);
        g.Plies = sans.Count;
        g.MovesHash = HashOf(sans);
        await ClubGameSummaries.MovesChangedAsync(_db, g.Id, ct);
        await _db.SaveChangesAsync(ct);
        // Die Analyse rechnete eine andere Zugfolge: auf die neuen Züge umbauen — gleiche Stellungen behalten ihr Ergebnis,
        // nur die geänderten rechnet die Pumpe neu (0.694.1; vorher wurde alles gelöscht und ganz neu gerechnet).
        if (_analyses != null) await _analyses.RebaseClubGameAsync(g, ct);
        // Dieselbe Partie aus fremder Quelle (Lichess-Übertragung, Lumbra, chess-results) auf den Karten beider Spieler bekommt
        // die neuen Züge (1.051.0) — sonst stünde sie dort mit den alten und, weil die Züge nun abweichen, zweimal.
        await ApplyToCardsAsync(g, old, sans, ct);
        await RefreshCardsAsync(CardFides(g), ct);
        _log.LogInformation("Vereins-Datenbank: Züge von Partie {Id} korrigiert ({Old} → {New} Halbzüge)", g.Id, old.Count, sans.Count);
        return (g, sans, null);
    }

    /// <summary>Die Karten, auf denen die Partie stehen kann: beide Seiten, auch die echte FIDE-ID hinter „Schwaz“.</summary>
    private static IEnumerable<string?> CardFides(LeagueClubGame g) => new[] { g.WhiteFide, g.BlackFide, g.WhiteRealFide, g.BlackRealFide };

    /// <summary>Zugkorrektur in die fremde Fassung derselben Partie auf jeder betroffenen Karte
    /// (<see cref="LeagueProfileStore.ApplyClubCorrectionAsync"/>). Speichert selbst. → so viele fremde Partien umgeschrieben.</summary>
    private async Task<int> ApplyToCardsAsync(LeagueClubGame g, IReadOnlyList<string> oldSans, IReadOnlyList<string> newSans, CancellationToken ct)
    {
        var store = new LeagueProfileStore(_db);
        var n = 0;
        using var _ = await store.LockCardsAsync(ct);
        foreach (var f in CardFides(g).Where(f => !string.IsNullOrEmpty(f)).Select(f => f!).Distinct(StringComparer.Ordinal))
            n += await store.ApplyClubCorrectionAsync(f, g, oldSans, newSans, ct);
        if (n > 0) await _db.SaveChangesAsync(ct);
        if (n > 0) _log.LogInformation("Vereins-Datenbank: Zugkorrektur von Partie {Id} in {Count} fremde Kartenpartien übernommen", g.Id, n);
        return n;
    }

    private static List<int?> Padded(IReadOnlyList<int?> list, int n) =>
        Enumerable.Range(0, n).Select(i => i < list.Count ? list[i] : null).ToList();

    /// <summary>Eigene Partien darf man bearbeiten und löschen — seit 0.656.0 auch eine „Schwaz"-Partie, wenn sie einem selbst
    /// gehört: einen Hochladenden trägt eine solche nur nach der Zuordnung mit Zustimmung (<see cref="ClaimAsync"/>).</summary>
    internal static bool CanDelete(LeagueClubGame g, int userId, bool canManage) =>
        canManage || g.UploadedByUserId == userId;

    // ── Zuordnen nach dem Anmelden (0.656.0, Wunsch 2026-10-04: „wenn ein Spieler über den anonymen Link hochlädt, merk dir
    //    das im Browser, damit du ihm — wenn er sich irgendwann einloggt — zum Bearbeiten zuordnen kannst") ──

    public const int MaxClaimKeys = 200;

    /// <summary>Ein neuer Zuordnungs-Schlüssel (128 Bit, 32 Hex) — nur der Browser kennt ihn, gespeichert wird sein Hash.</summary>
    public static string NewClaimKey() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    public static string ClaimHashOf(string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key.Trim().ToLowerInvariant()))).ToLowerInvariant();

    private IQueryable<LeagueClubGame> Claimable(IEnumerable<string>? keys)
    {
        var hashes = (keys ?? Array.Empty<string>()).Where(k => !string.IsNullOrWhiteSpace(k) && k.Trim().Length == 32)
            .Take(MaxClaimKeys).Select(ClaimHashOf).Distinct().ToList();
        return _db.LeagueClubGames.IgnoreQueryFilters().Where(g => g.ClaimKeyHash != null && hashes.Contains(g.ClaimKeyHash) && g.UploadedByUserId == null);
    }

    /// <summary>Was mit diesen Schlüsseln zuzuordnen wäre → (Partien, davon „Schwaz") — für die Rückfrage.</summary>
    public async Task<(int Games, int Anonymized)> ClaimPreviewAsync(IEnumerable<string>? keys, CancellationToken ct = default)
    {
        var rows = await Claimable(keys).AsNoTracking().Select(g => g.Anonymized).ToListAsync(ct);
        return (rows.Count, rows.Count(a => a));
    }

    /// <summary>Nach dem JA: die Partien dieser Schlüssel gehören ab jetzt <paramref name="userId"/>; die Schlüssel verfallen.
    /// → Zahl der zugeordneten.</summary>
    public async Task<int> ClaimAsync(int userId, IEnumerable<string>? keys, CancellationToken ct = default)
    {
        var games = await Claimable(keys).ToListAsync(ct);
        foreach (var g in games)
        {
            g.UploadedByUserId = userId;
            g.ClaimKeyHash = null;
        }
        await _db.SaveChangesAsync(ct);
        if (games.Count > 0) _log.LogInformation("Vereins-Datenbank: {Count} anonym hochgeladene Partien einem Konto zugeordnet", games.Count);
        await WatchAsync(userId, games.Select(g => g.Id), ct);
        return games.Count;
    }

    /// <summary>Nach dem NEIN: die Schlüssel verfallen, die Partien bleiben ohne Hochladenden.</summary>
    public async Task<int> ForgetClaimsAsync(IEnumerable<string>? keys, CancellationToken ct = default)
    {
        var games = await Claimable(keys).ToListAsync(ct);
        foreach (var g in games) g.ClaimKeyHash = null;
        await _db.SaveChangesAsync(ct);
        return games.Count;
    }

    // ── Löschen ─────────────────────────────────────────────────────

    public async Task<LeagueClubService.DeleteResult> DeleteAsync(LeagueClub club, int userId, bool canManage, int id, CancellationToken ct = default)
    {
        var g = await Games(club).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (g == null) return LeagueClubService.DeleteResult.NotFound;
        if (!CanDelete(g, userId, canManage)) return LeagueClubService.DeleteResult.Forbidden;
        // Erst die Analyse (sie trägt die Namen der Partie und hat vielleicht noch Aufträge offen), dann die Partie.
        if (_analyses != null) await _analyses.DeleteForClubGameAsync(g.Id, ct);
        _db.LeagueClubGames.Remove(g);
        await _db.SaveChangesAsync(ct);
        var back = await RestoreReplacedAsync(new[] { g }, ct);
        await RefreshCardsAsync(back.Append(g).SelectMany(x => new[] { x.WhiteFide, x.BlackFide }), ct);
        return LeagueClubService.DeleteResult.Deleted;
    }

    /// <summary>
    /// „Alle Partien dieses Links entfernen" (Verwalter, Codereview 2026-09-29, A2-009): jede Partie, die über den
    /// Teilen-Link <paramref name="shareToken"/> hochgeladen wurde — auch anonymisierte und auch nach Ablauf des Links —,
    /// samt Analyse; Fassungen, die sie ersetzt hatten, sind danach wieder sichtbar (<see cref="RestoreReplacedAsync"/>); die
    /// Spielerkarten werden neu gerechnet. <paramref name="dryRun"/> zählt nur. → Anzahl.
    /// <para>Der Hash kommt aus dem Token der Link-ZEILE, so wie beim Hochladen (<see cref="ClubPgnReader.ImportViaShareAsync"/>): die
    /// Spalte vergleicht groß/klein- und akzent-blind, jede Schreibweise des Links trifft also dieselben Partien. Ohne
    /// Ablauf-Filter; ist die Zeile schon aufgeräumt, zählt der Wert, wie er kommt.</para>
    /// </summary>
    public async Task<int> DeleteByShareAsync(LeagueClub club, string shareToken, bool dryRun, CancellationToken ct = default)
    {
        var given = shareToken.Trim();
        var link = await _db.LeagueShares.AsNoTracking().Where(s => s.Token == given).Select(s => s.Token)
            .FirstOrDefaultAsync(ct) ?? given;
        var hash = ShareHashOf(link);
        // IgnoreQueryFilters nimmt nur den Archiv-Filter weg — der Verein bleibt ausdrücklich in der Bedingung.
        if (dryRun) return await _db.LeagueClubGames.IgnoreQueryFilters().CountAsync(g => g.ClubId == club.Id && g.UploadShareHash == hash, ct);
        var games = await _db.LeagueClubGames.IgnoreQueryFilters().Where(g => g.ClubId == club.Id && g.UploadShareHash == hash).ToListAsync(ct);
        if (games.Count == 0) return 0;
        if (_analyses != null)
            foreach (var g in games) await _analyses.DeleteForClubGameAsync(g.Id, ct);
        _db.LeagueClubGames.RemoveRange(games);
        await _db.SaveChangesAsync(ct);
        var back = await RestoreReplacedAsync(games, ct);
        await RefreshCardsAsync(games.Concat(back).SelectMany(g => new[] { g.WhiteFide, g.BlackFide }), ct);
        _log.LogInformation("Vereins-Datenbank: {Count} Partien des Teilen-Links {Link} entfernt", games.Count, hash[..8]);
        return games.Count;
    }
}
