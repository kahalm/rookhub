using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using static RookHub.Api.Services.Games.SavedGamePgn;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Die Listen der gespeicherten Partien (zweite Zerlegungsrunde W7b aus <see cref="SavedGameService"/>): „Meine Partien"
/// samt Nachtraegen (Zugzahl, Wertungen aus dem PGN, Genauigkeit) und die Uebersichts-Abfrage der Erweiterung
/// („liegt schon bei RookHub?"). Die Deckel stehen als Konstanten an <see cref="SavedGameService"/>.
/// </summary>
internal sealed class SavedGameListing
{
    private readonly AppDbContext _db;
    private readonly PlayerTitles _titles;
    private readonly SavedGameAnalysisMarks? _marks;

    internal SavedGameListing(AppDbContext db, PlayerTitles? titles = null, SavedGameAnalysisMarks? marks = null)
    {
        _db = db;
        _titles = titles ?? new PlayerTitles(db);
        _marks = marks;
    }

    /// <summary>
    /// Welche dieser Plattform-Partien liegen schon bei RookHub? Fuer die Uebersicht auf chess.com/lichess:
    /// bekannte Partien tragen dort ein Haekchen statt des Sende-Knopfs. Nur Existenz und Analyse-Stand —
    /// keine Zuege, keine PGN.
    /// </summary>
    public async Task<List<KnownGameDto>> KnownAsync(int userId, string? source,
        IReadOnlyCollection<string>? externalIds, CancellationToken ct = default)
    {
        var src = SavedGameService.NormalizeSource(source);
        var ids = (externalIds ?? Array.Empty<string>())
            .Where(x => !string.IsNullOrWhiteSpace(x))
            .Select(x => x.Trim())
            .Distinct()
            .Take(SavedGameService.MaxKnownLookup)
            .ToList();
        if (src == null || ids.Count == 0) return new();

        var games = await _db.SavedGames.AsNoTracking()
            .Where(g => g.UserId == userId && g.Source == src && g.ExternalId != null && ids.Contains(g.ExternalId))
            .Select(g => new { g.Id, g.ExternalId, g.GameAnalysisId })
            .ToListAsync(ct);
        // AnalysisStatesAsync schluesselt nach GameAnalysis.Id — NICHT nach SavedGame.Id (wie ListAsync).
        var states = await AnalysisStatesAsync(
            games.Where(g => g.GameAnalysisId != null).Select(g => g.GameAnalysisId!.Value).Distinct().ToList());
        return games
            .Select(g => new KnownGameDto
            {
                ExternalId = g.ExternalId!,
                Id = g.Id,
                Analysis = g.GameAnalysisId != null && states.TryGetValue(g.GameAnalysisId.Value, out var a) ? a : null,
            })
            .ToList();
    }

    /// <summary>Zahl der Partien je Lasche über ALLE Partien des Users (ohne Suche) — für die Beschriftung der Laschen;
    /// <paramref name="mine"/> = nur eigene Partien (<see cref="SavedGameOwnership"/>), dieselbe Menge wie die Liste mit <c>mine</c>.</summary>
    public async Task<SavedGameKindCountsDto> KindCountsAsync(int userId, CancellationToken ct = default, bool mine = false)
    {
        var games = _db.SavedGames.AsNoTracking().Where(g => g.UserId == userId);
        if (mine) games = await SavedGameOwnership.ApplyAsync(_db, games, userId, ct);
        var (all, online, otb) = await SavedGameKinds.CountAsync(games, ct);
        return new SavedGameKindCountsDto { All = all, Online = online, Otb = otb };
    }

    /// <summary>Gespeicherte Partien des Users, neueste zuerst nach Spieldatum (<c>PlayedAt</c>, sonst <c>CreatedAt</c>;
    /// gleiches Datum → höhere Id zuerst) und ohne PGN; mit <paramref name="search"/> nur die Treffer
    /// der Freitextsuche (<see cref="SavedGameSearch"/>) aus ALLEN Partien des Users; <paramref name="kind"/> = Lasche
    /// (<see cref="SavedGameKinds"/>: <c>all</c>/<c>online</c>/<c>otb</c>), UND-verknüpft mit der Suche; <paramref name="mine"/> =
    /// nur Partien, in denen der Kontoinhaber selbst spielt (<see cref="SavedGameOwnership"/>), ebenfalls UND-verknüpft.</summary>
    public async Task<List<SavedGameDto>> ListAsync(int userId, int take = 200, string? search = null, string? kind = null, bool mine = false)
    {
        take = Math.Clamp(take, 1, 500);
        var own = await SavedGameKinds.ApplyAsync(_db.SavedGames.AsNoTracking().Where(g => g.UserId == userId), kind);
        if (mine) own = await SavedGameOwnership.ApplyAsync(_db, own, userId);
        // Das PGN (LONGTEXT) wird NUR fuer Zeilen mitgeholt, deren Zaehler noch fehlt. Frueher
        // stand hier CountPlies(g.Pgn) in der Projektion - eine C#-Methode, die EF nicht
        // uebersetzen kann: die Spalte wanderte damit fuer JEDE der bis zu 500 Partien ueber die
        // Leitung, obwohl das Listen-DTO das PGN gar nicht traegt.
        // Reihenfolge = Datumsspalte der Liste: gespielt (PlayedAt), sonst eingelesen (CreatedAt) — neueste zuerst, bei
        // gleichem Datum die zuletzt gespeicherte vorn (Id, damit der Deckel `take` stabil schneidet). Früher stand hier
        // nur CreatedAt: eine heute importierte Partie von 2019 stand dann ganz oben.
        var rows = await SavedGameSearch.Apply(own, search)
            .OrderByDescending(g => g.PlayedAt ?? g.CreatedAt)
            .ThenByDescending(g => g.Id)
            .Take(take)
            .Select(g => new
            {
                g.Id, g.Source, g.White, g.Black, g.Result, g.PlayedAt,
                g.SourceUrl, g.ShareToken, g.MoveCount, g.CreatedAt, g.GameAnalysisId,
                g.WhiteElo, g.BlackElo, g.TimeControl, g.HeadersScanned, g.Classifier1, g.Classifier2, g.Tags,
                PgnIfUncounted = g.MoveCount == null ? g.Pgn : null,
                g.LeagueClubGameId,
                // Nur der Kopf, und nur wo ein Turnier stehen kann (SavedGameEventLabel) — nicht das ganze LONGTEXT.
                PgnHead = SavedGameKinds.OnlineSources.Contains(g.Source) ? null
                    : g.Pgn.Length > SavedGameEventLabel.HeadChars ? g.Pgn.Substring(0, SavedGameEventLabel.HeadChars) : g.Pgn,
                ScanId = _db.ScoresheetScans.Where(sc => sc.SavedGameId == g.Id).Select(sc => (int?)sc.Id).FirstOrDefault(),
            })
            .ToListAsync();

        // Wertungen des Altbestands aus dem PGN in die Spalten heben — portionsweise, weil dafuer das
        // LONGTEXT geladen werden muss. Eine EIGENE Abfrage statt eines zweiten Feldes in der Projektion
        // oben: dort gaebe es keinen Deckel, und die erste Liste eines Vielspielers zoege alle PGNs.
        var elos = await BackfillElosAsync(rows.Where(r => !r.HeadersScanned).Select(r => r.Id).ToList());

        var analyses = await AnalysisStatesAsync(
            rows.Where(r => r.GameAnalysisId != null).Select(r => r.GameAnalysisId!.Value).Distinct().ToList());

        var events = await EventsAsync(rows.Where(r => r.PgnHead != null)
            .Select(r => (r.Id, r.LeagueClubGameId, r.PgnHead)).ToList());

        var titles = await TitlesAsync(rows.Where(r => r.PgnHead != null)
            .Select(r => (r.Id, r.White, r.Black,
                r.WhiteElo ?? (elos.TryGetValue(r.Id, out var we) ? we.White : null),
                r.BlackElo ?? (elos.TryGetValue(r.Id, out var be) ? be.Black : null),
                r.LeagueClubGameId, r.PgnHead)).ToList());

        var me = await SavedGameOwnership.MeAsync(_db, userId);
        var shown = rows.Select(r => r.Id).ToList();
        var sides = (await SavedGameOwnership.RowsQuery(_db, _db.SavedGames.AsNoTracking().Where(g => shown.Contains(g.Id))).ToListAsync())
            .ToDictionary(r => r.Id, r => SavedGameOwnership.SideOf(r.Row, me));

        var healed = new Dictionary<int, int>();
        foreach (var r in rows)
            if (r.MoveCount == null && r.PgnIfUncounted != null)
                healed[r.Id] = CountPlies(r.PgnIfUncounted);

        // Einmalig nachtragen, damit dieselbe Zeile ihr PGN nie wieder fuer den Zaehler hergibt.
        // Bewusst best-effort: schlaegt das Schreiben fehl, stimmt die Anzeige trotzdem.
        if (healed.Count > 0)
        {
            try
            {
                var ids = healed.Keys.ToList();
                var tracked = await _db.SavedGames.Where(g => ids.Contains(g.Id)).ToListAsync();
                foreach (var g in tracked) g.MoveCount = healed[g.Id];
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException) { /* Anzeige stimmt auch ohne den Nachtrag */ }
        }

        var annotated = _marks is null ? [] : await _marks.OwnAsync(userId, rows.Select(r => (r.Id, r.MoveCount ?? healed.GetValueOrDefault(r.Id))).ToList());

        return rows.Select(r => new SavedGameDto
        {
            Id = r.Id,
            Source = r.Source,
            White = r.White,
            Black = r.Black,
            Result = r.Result,
            PlayedAt = r.PlayedAt,
            SourceUrl = SafeSourceUrl(r.SourceUrl),
            ShareToken = r.ShareToken,
            MySide = sides.GetValueOrDefault(r.Id),
            MoveCount = r.MoveCount ?? (healed.TryGetValue(r.Id, out var c) ? c : 0),
            CreatedAt = r.CreatedAt,
            WhiteElo = r.WhiteElo ?? (elos.TryGetValue(r.Id, out var e) ? e.White : null),
            BlackElo = r.BlackElo ?? (elos.TryGetValue(r.Id, out var e2) ? e2.Black : null),
            TimeControl = r.TimeControl,
            WhiteTitle = titles.TryGetValue(r.Id, out var t) ? t.White : null,
            BlackTitle = titles.TryGetValue(r.Id, out var t2) ? t2.Black : null,
            Analysis = r.GameAnalysisId is int aid && analyses.TryGetValue(aid, out var state) ? state : null,
            ScanId = r.ScanId,
            HasAnalysisTree = annotated.Contains(r.Id),
            ClubGameId = r.LeagueClubGameId,
            Event = events.GetValueOrDefault(r.Id),
            Classifier1 = GameClassifier.Effective(r.Source, r.TimeControl, r.Classifier1, r.Classifier2).First,
            Classifier2 = GameClassifier.Effective(r.Source, r.TimeControl, r.Classifier1, r.Classifier2).Second,
            Classifier1Set = GameClassifier.Clean(r.Classifier1),
            Classifier2Set = GameClassifier.Clean(r.Classifier2),
            Tags = GameTags.Parse(r.Tags),
        }).ToList();
    }

    /// <summary>FIDE-Titel je Partie (<see cref="PlayerTitles"/>, 1.009.0) aus dem schon geladenen PGN-Kopf; eine Abfrage für
    /// die FIDE-IDs der Vereinspartien, eine für die Gegenprobe im Megabase-Verzeichnis. Online-Partien tragen keinen Kopf hier.</summary>
    private async Task<Dictionary<int, (string? White, string? Black)>> TitlesAsync(
        List<(int Id, string? White, string? Black, int? WhiteElo, int? BlackElo, int? ClubGameId, string? PgnHead)> rows)
    {
        var result = new Dictionary<int, (string? White, string? Black)>();
        if (rows.Count == 0) return result;
        var clubIds = rows.Where(r => r.ClubGameId != null).Select(r => r.ClubGameId!.Value).Distinct().ToList();
        var clubs = clubIds.Count == 0 ? new()
            : await _db.LeagueClubGames.AsNoTracking().Where(c => clubIds.Contains(c.Id))
                .Select(c => new { c.Id, W = c.WhiteFide ?? c.WhiteRealFide, B = c.BlackFide ?? c.BlackRealFide })
                .ToDictionaryAsync(c => c.Id, c => (c.W, c.B));
        var sides = new List<PlayerTitles.Side>(rows.Count * 2);
        foreach (var r in rows)
        {
            var club = r.ClubGameId is int cid && clubs.TryGetValue(cid, out var c) ? c : (null, null);
            var (w, b) = PlayerTitles.SidesOf(r.White, r.Black, r.WhiteElo, r.BlackElo, r.PgnHead, club);
            sides.Add(w);
            sides.Add(b);
        }
        var titles = await _titles.ResolveAsync(sides);
        for (var i = 0; i < rows.Count; i++)
            if (titles[2 * i] != null || titles[2 * i + 1] != null) result[rows[i].Id] = (titles[2 * i], titles[2 * i + 1]);
        return result;
    }

    /// <summary>Turnier je Partie (<see cref="SavedGameEventLabel"/>): zwei Abfragen für die ganze Seite (Vereinspartien, Ligen).</summary>
    private async Task<Dictionary<int, string>> EventsAsync(List<(int Id, int? ClubGameId, string? PgnHead)> rows)
    {
        var clubIds = rows.Where(r => r.ClubGameId != null).Select(r => r.ClubGameId!.Value).Distinct().ToList();
        var clubs = clubIds.Count == 0 ? new()
            : await _db.LeagueClubGames.AsNoTracking().Where(c => clubIds.Contains(c.Id))
                .Select(c => new { c.Id, c.Event, c.LeagueTnr, c.LeagueRound }).ToDictionaryAsync(c => c.Id);
        var tnrs = clubs.Values.Where(c => c.LeagueTnr != null).Select(c => c.LeagueTnr!.Value).Distinct().ToList();
        var leagues = tnrs.Count == 0 ? new()
            : await _db.LeagueTournaments.AsNoTracking().Where(t => tnrs.Contains(t.Tnr)).ToDictionaryAsync(t => t.Tnr, t => t.Name);
        var result = new Dictionary<int, string>();
        foreach (var r in rows)
        {
            var c = r.ClubGameId is int cid ? clubs.GetValueOrDefault(cid) : null;
            var league = c?.LeagueTnr is int tnr ? leagues.GetValueOrDefault(tnr) : null;
            if (SavedGameEventLabel.Of(league, league is null ? null : c!.LeagueRound, c?.Event, r.PgnHead) is { } label)
                result[r.Id] = label;
        }
        return result;
    }

    /// <summary>
    /// Traegt die Wertungen aus dem PGN-Header in die Spalten nach und setzt
    /// <see cref="SavedGame.HeadersScanned"/> — auch bei einer Partie OHNE Elo-Header, sonst sieht
    /// dieselbe Zeile bei jedem Aufruf wieder „noch nicht nachgesehen" aus. Best-effort: schlaegt das
    /// Schreiben fehl, stimmt die Anzeige trotzdem (und der naechste Aufruf versucht es erneut).
    /// </summary>
    private async Task<Dictionary<int, (int? White, int? Black)>> BackfillElosAsync(List<int> ids)
    {
        var found = new Dictionary<int, (int? White, int? Black)>();
        if (ids.Count == 0) return found;
        try
        {
            var tracked = await _db.SavedGames.Where(g => ids.Contains(g.Id))
                .OrderByDescending(g => g.CreatedAt).Take(SavedGameService.HeaderBackfillPerCall).ToListAsync();
            foreach (var g in tracked)
            {
                g.WhiteElo = ParseEloHeader(g.Pgn, "WhiteElo");
                g.BlackElo = ParseEloHeader(g.Pgn, "BlackElo");
                g.HeadersScanned = true;
                found[g.Id] = (g.WhiteElo, g.BlackElo);
            }
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException) { /* Anzeige stimmt auch ohne den Nachtrag */ }
        return found;
    }

    /// <summary>
    /// Stand der verknuepften Analysen fuer die Liste: Status, Fortschritt (EINE gruppierte Zaehlung ueber alle
    /// Ids statt einer Abfrage je Partie) und die abgelegte Genauigkeit. Eine FERTIGE Analyse ohne Genauigkeit
    /// (von vor 0.515.0) wird hier einmal nachgerechnet und geschrieben — best-effort, die Anzeige stimmt auch
    /// ohne den Nachtrag. Verweise ins Leere (Analyse geloescht) fehlen im Ergebnis, die Partie zeigt dann
    /// wieder den Knopf.
    /// </summary>
    private Task<Dictionary<int, SavedGameAnalysisDto>> AnalysisStatesAsync(List<int> ids) =>
        GameEvalsStore.StatesAsync(_db, ids, SavedGameService.AccuracyBackfillPerCall);
}
