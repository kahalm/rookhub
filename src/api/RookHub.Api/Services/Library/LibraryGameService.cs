using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.DTOs.Library;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Der Rohbestand als NACHSCHLAGEWERK: durchsuchen und einzelne Partien zum Rechnen anfordern.
///
/// <para>Bis hierher war <see cref="LibraryGame"/> ein Arbeitsvorrat, in den nur das
/// Wartungswerkzeug sah. Damit war die Auswahl eine Aufgabe fuer genau eine Person mit
/// Datenbankzugang — bei 130 000 Partien ist das der Flaschenhals. Wer die Partie sucht, die er
/// spielen will, findet sie hier selbst und stellt sie in die Warteschlange.</para>
///
/// <para><b>Gesucht wird am SERVER.</b> Der kuratierte Bestand wird ganz ausgeliefert und im
/// Browser gefiltert (ein paar Dutzend Zeilen); hier sind es 130 000 mit 338 MB Partietext. Die
/// Suche laeuft deshalb in SQL und gibt Seiten zurueck — und das PGN bleibt ganz draussen.</para>
/// </summary>
public class LibraryGameService
{
    private readonly AppDbContext _db;
    private readonly GameAnalysisService _analyses;

    /// <param name="comments">Fuer „Anschauen". Pflicht (N11-008): der fruehere Selbstbau-Rueckfall baute an DI vorbei
    /// einen eigenen Dienst; Tests nehmen <c>TestServices.LibraryGames</c>.</param>
    public LibraryGameService(AppDbContext db, GameAnalysisService analyses, CommentSetService comments)
    {
        _db = db;
        _analyses = analyses;
        _comments = comments;
    }

    private readonly CommentSetService _comments;

    /// <summary>
    /// „Anschauen" einer Meisterpartie (0.567.0, gewuenscht 2026-09-27: die ähnlichen Meisterpartien nicht nur
    /// nachspielen, sondern auch so ansehen) — ohne Rechnen, ohne Warten. Geliefert wird ein PGN aus der HAUPTVARIANTE
    /// und den Kommentaren in der gewuenschten Sprache: dieselben Saetze wie beim Nachspielen (Figurenzeichen aufgeloest,
    /// Nebenvarianten als Varianten, bei einer Übersetzung im Kommentar ihres Zugs: <see cref="MasterVariations"/>), fehlende Stellen aus der Quelle. Nicht das rohe Quell-PGN: das traegt
    /// beide Sprachen hintereinander und die ChessBase-Figurenschrift, die ohne die Schrift unsichtbar ist.
    /// <c>null</c> = unbekannt, aussortiert oder nicht nachspielbar.
    /// </summary>
    public async Task<LibraryGameViewDto?> ViewAsync(int libraryGameId, string? language, CancellationToken ct = default)
    {
        var game = await _db.LibraryGames.AsNoTracking()
            .Where(g => g.Id == libraryGameId && g.Status != LibraryGameStatus.Rejected)
            .Select(g => new
            {
                g.Id, g.White, g.Black, g.WhiteElo, g.BlackElo, g.Result, g.Event, g.Site, g.Round, g.PlayedOn,
                g.Eco, g.Annotator, g.Pgn, g.Languages,
            })
            .FirstOrDefaultAsync(ct);
        if (game is null) return null;
        var parsed = GamePlies.Parse(game.Pgn, GameAnalysisDefaults.MaxPlies);
        if (parsed is null) return null;
        var (header, plies) = parsed.Value;

        var comments = await _comments.ForLibraryAsync(libraryGameId, language, ct);
        // Nur bis zum letzten gelesenen Zug: MoveText fragt je Halbzug, spätere Schlüssel bleiben ungenutzt.
        var (texts, variations) = MasterVariations.Unfold(PgnParser.SplitGames(game.Pgn).First().MoveText, comments.ByPly, comments.Language,
            CommentSetService.SourceLanguages(game.Languages, game.Pgn));

        var result = (string.IsNullOrWhiteSpace(game.Result) ? header.Result : game.Result)?.Trim() is { Length: > 0 } r ? r : "*";
        var sb = new StringBuilder();
        sb.Append(PgnWriter.Tag("Event", game.Event ?? "?"));
        sb.Append(PgnWriter.Tag("Site", game.Site ?? "?"));
        sb.Append(PgnWriter.Tag("Date", game.PlayedOn?.ToString("yyyy.MM.dd", CultureInfo.InvariantCulture) ?? "????.??.??"));
        sb.Append(PgnWriter.Tag("Round", game.Round ?? "?"));
        sb.Append(PgnWriter.Tag("White", game.White ?? "?"));
        sb.Append(PgnWriter.Tag("Black", game.Black ?? "?"));
        sb.Append(PgnWriter.Tag("Result", result));
        if (game.WhiteElo is int we) sb.Append(PgnWriter.Tag("WhiteElo", we.ToString(CultureInfo.InvariantCulture)));
        if (game.BlackElo is int be) sb.Append(PgnWriter.Tag("BlackElo", be.ToString(CultureInfo.InvariantCulture)));
        if (!string.IsNullOrWhiteSpace(game.Eco)) sb.Append(PgnWriter.Tag("ECO", game.Eco));
        if (!string.IsNullOrWhiteSpace(game.Annotator)) sb.Append(PgnWriter.Tag("Annotator", game.Annotator));
        if (header.StartFen != GamePlies.StartFen())
        {
            sb.Append(PgnWriter.Tag("SetUp", "1"));
            sb.Append(PgnWriter.Tag("FEN", header.StartFen));
        }
        sb.Append('\n');
        sb.Append(PgnWriter.MoveText(plies.Select(p => p.San).ToList(), header.StartFen, texts, result, after: variations));
        sb.Append('\n');

        return new LibraryGameViewDto
        {
            Id = game.Id,
            Pgn = sb.ToString(),
            Language = comments.Language,
            Languages = comments.Languages.ToList(),
        };
    }

    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 100;

    /// <summary>
    /// Suche im Rohbestand.
    ///
    /// <para>Sortiert wird nach der EIGNUNGSNOTE, nicht nach Datum: bei 130 000 Partien ist die
    /// erste Seite die einzige, die die meisten je ansehen, und dort sollen die durchgaengig
    /// erklaerten Meisterpartien stehen — nicht die zufaellig juengsten.</para>
    ///
    /// <para>Dubletten fallen heraus (dieselbe Partie von zwei Leuten kommentiert steht einmal in
    /// der Liste, mit der besser kommentierten Fassung).</para>
    /// </summary>
    /// <param name="query">Freitext ueber Spieler, Turnier und Kommentator.</param>
    /// <param name="language">ISO-Kuerzel; trifft auch die gemischten Angaben („en,de").</param>
    /// <param name="minCommentedPlies">Mindestzahl kommentierter Halbzuege.</param>
    /// <param name="line">Eroeffnungszeile als Filter („e4 e5 Nf3"); leer = alles. Der
    /// Stellungsfilter der Punktepartie-Seite reicht sie durch — eine Praefix-Suche auf dem
    /// Index von <see cref="LibraryGame.OpeningLine"/>.</param>
    /// <param name="fen">Stellung statt Zugfolge (nur mit <paramref name="byPosition"/>, 1.136.0): Partien, die in
    /// ihren ersten 30 Halbzuegen durch die Stellung gehen (<see cref="GuessPositionSearch"/>).</param>
    /// <param name="byPosition">Die Anfrage kommt aus dem STELLUNGSFILTER. Dann zaehlen nur Partien
    /// mit Eroeffnungszeile mit: eine Partie mit eigener Ausgangsstellung erreicht keine Stellung des
    /// Baums und darf in seiner Liste nicht auftauchen. Die Namenssuche setzt den Schalter nicht und
    /// findet sie weiter.
    /// <para>Bewusst ein eigener Schalter und nicht die Frage, ob <paramref name="line"/> null ist:
    /// die Modellbindung von ASP.NET macht aus einem leeren <c>?line=</c> ein <c>null</c>, und die
    /// Grundstellung ist genau dieser Fall — am 2026-09-12 auf Prod nachgemessen, dort blieben die
    /// beiden Zahlen an der Wurzel deshalb verschieden (130 028 gegen 130 544), waehrend sie eine
    /// Ebene tiefer uebereinstimmten.</para></param>
    public async Task<LibraryGamePageDto> SearchAsync(int userId, string? query, string? language,
        int? minCommentedPlies, int page, int pageSize, CancellationToken ct = default,
        string? line = null, bool byPosition = false, string? fen = null)
    {
        (page, pageSize) = Paging.Normalize(page, pageSize <= 0 ? DefaultPageSize : pageSize, MaxPageSize);

        var (words, ignored) = SearchWords(query);
        // Nur Stoppwörter („was“, „the“): die stehen nicht im Index, es gibt also nichts zu suchen. Leere Seite mit den Wörtern in
        // `Ignored` statt des ganzen Bestands, der wie ein Treffer aussähe.
        if (words.Count == 0 && ignored.Any(FulltextQuery.Stopwords.Contains))
            return new LibraryGamePageDto { Total = 0, Page = page, PageSize = pageSize, Ignored = ignored, OnlyCommonWords = true };

        var rows = _db.LibraryGames.AsNoTracking().Listed();

        // Der Stellungsfilter sagt es AUSDRUECKLICH (`byPosition`), weil ein leeres `?line=` in der
        // Modellbindung zu null wird und die Grundstellung damit nicht von der Namenssuche zu
        // unterscheiden waere. Wer ueber eine Stellung sucht, zaehlt nur Partien mit
        // Eroeffnungszeile: eine mit eigener Ausgangsstellung erreicht keine Stellung des Baums.
        if (byPosition)
        {
            rows = rows.Where(g => g.OpeningLine != null);
            var prefix = GuessOpeningTree.Normalize(line);
            // Eine STELLUNG (1.136.0) statt einer Zugfolge: über den Stellungsindex, Zugumstellungen eingeschlossen.
            if (!string.IsNullOrWhiteSpace(fen))
                rows = new GuessPositionSearch(_db).RestrictToPosition(rows, fen);
            else if (prefix.Length > 0)
            {
                // Wie im Baum: die Partie, die GENAU hier endet, erreicht die Stellung auch.
                var mitTrenner = OpeningLines.ContinuationPattern(prefix);
                rows = rows.Where(g => g.OpeningLine == prefix
                                    || EF.Functions.Like(g.OpeningLine!, mitTrenner, OpeningLines.LikeEscape));
            }
        }

        if (words.Count > 0)
        {
            var term = BooleanTerm(words);
            // Ein einziges Feld fuer alle vier Spalten: wer „Capablanca" tippt, meint den Spieler,
            // wer „Aagaard" tippt, meint den Kommentator — und wer es weiss, tippt beides.
            //
            // VOLLTEXT statt Teilzeichenkette. Am echten Bestand gemessen (130 572 Zeilen): ein
            // LIKE ueber eine der vier Spalten 4,5 s, ueber eine schmale indizierte Spalte mit
            // Sortierung nach der Note 50 s, mit dem Volltext-Index 13 ms. Der Preis ist, dass
            // WORTANFAENGE gesucht werden: „Capa" findet „Capablanca", „blanca" nicht — fuer Namen
            // ist das die Suche, die Leute ohnehin tippen.
            //
            // Die InMemory-Datenbank der Tests kennt kein MATCH. Dort wird auf die einfache Suche
            // zurueckgefallen; das ist ausdruecklich eine Test-Kruecke, die echte Abfrage wird gegen
            // MariaDB geprueft (siehe CLAUDE.md zur InMemory-Luecke).
            if (_db.Database.IsRelational())
                // Match liefert die RELEVANZ, nicht ein Ja/Nein — im Boolean-Modus ist alles ueber
                // null ein Treffer.
                rows = rows.Where(g => EF.Functions.Match(g.SearchText!, term, MySqlMatchSearchMode.Boolean) > 0);
            else
                foreach (var w in words) rows = rows.Where(g => g.SearchText != null && g.SearchText.ToLower().Contains(w));
        }

        var lang = language?.Trim();
        if (!string.IsNullOrEmpty(lang))
            rows = rows.Where(g => g.Languages != null && g.Languages.Contains(lang));

        if (minCommentedPlies is int min && min > 0)
            rows = rows.Where(g => g.CommentedPlies >= min);

        var total = await rows.CountAsync(ct);
        // Sortiert wird NUR nach Note und Id — beides steht so im Index (InnoDB haengt den
        // Primaerschluessel an jeden Sekundaerindex), ein Rueckwaertslauf liefert die Reihenfolge
        // also fertig. Nimmt man die Kommentardichte als zweites Merkmal dazu, steht sie nicht im
        // Index, und MariaDB sortiert 130 000 Zeilen von Hand: gemessen 13,6 s gegen 3 ms. Die
        // Dichte steckt ohnehin in der Note.
        var items = await rows
            .OrderByDescending(g => g.Score)
            .ThenByDescending(g => g.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(g => new LibraryGameDto
            {
                Id = g.Id, White = g.White, Black = g.Black, WhiteElo = g.WhiteElo, BlackElo = g.BlackElo,
                Result = g.Result, Event = g.Event, PlayedOn = g.PlayedOn, Eco = g.Eco,
                PlyCount = g.PlyCount, Annotator = g.Annotator, CommentedPlies = g.CommentedPlies,
                CommentChars = g.CommentChars, Languages = g.Languages, Score = g.Score,
                SourceTitle = g.SourceTitle,
            })
            .ToListAsync(ct);

        await MarkKnownAsync(userId, items, ct);
        return new LibraryGamePageDto { Items = items, Total = total, Page = page, PageSize = pageSize, Ignored = ignored };
    }

    /// <summary>
    /// Traegt je Zeile nach, ob sie schon spielbar ist — im kuratierten Bestand oder als eigene
    /// Anforderung. In EINER Abfrage fuer die ganze Seite: je Zeile eine waere bei fuenfundzwanzig
    /// Treffern fuenfundzwanzig Umlaeufe.
    /// </summary>
    /// <remarks>Anonym wird <c>0</c> uebergeben: eine UserId 0 gibt es nicht, also bleibt
    /// <c>Requested</c> ueberall falsch und nur <c>InPool</c> traegt — genau richtig fuer einen
    /// Besucher ohne Konto.</remarks>
    internal async Task MarkKnownAsync(int userId, List<LibraryGameDto> items, CancellationToken ct)
    {
        if (items.Count == 0) return;

        var ids = items.Select(i => i.Id).ToList();
        var known = await _db.GameAnalyses.AsNoTracking()
            .Where(a => a.LibraryGameId != null && ids.Contains(a.LibraryGameId.Value)
                        && (a.IsPublic || a.UserId == userId || a.Origin == GameAnalysisOrigin.Library))
            // Eine vom Stapel analysierte Meisterpartie zaehlt wie eine aus dem Bestand: jeder darf sie oeffnen.
            .Select(a => new { LibraryGameId = a.LibraryGameId!.Value, a.Id,
                IsPublic = a.IsPublic || a.Origin == GameAnalysisOrigin.Library, a.UserId,
                Batch = a.Origin == GameAnalysisOrigin.Library })
            .ToListAsync(ct);

        foreach (var item in items)
        {
            // Die Stapel-Analyse gehoert dem Haus-Engine-Besitzer, ist aber keine Anforderung von IHM.
            var mine = known.FirstOrDefault(k => k.LibraryGameId == item.Id && k.UserId == userId && !k.Batch);
            var pool = known.FirstOrDefault(k => k.LibraryGameId == item.Id && k.IsPublic);
            item.Requested = mine is not null;
            item.InPool = pool is not null;
            // Die eigene gewinnt: wer selbst angefordert hat, soll auf SEINE Partie geschickt werden.
            item.GameAnalysisId = mine?.Id ?? pool?.Id;
        }
    }

    /// <summary>
    /// Eine Partie des Bestands zum Rechnen anfordern.
    ///
    /// <para>Derselbe Weg wie ein eingeworfenes PGN — dieselbe feste Tiefe, dieselbe Engine-Wahl,
    /// derselbe Deckel. Der Unterschied ist nur, woher das PGN kommt.</para>
    ///
    /// <para><b>Nichts wird doppelt gerechnet</b>, was schon spielbar ist: liegt die Partie im
    /// kuratierten Bestand oder hat der Aufrufer sie selbst schon angefordert, kommt die vorhandene
    /// Analyse zurueck (<c>AlreadyPlayable</c>). Eine halbe Stunde Engine-Zeit fuer etwas, das
    /// daneben schon fertig liegt, waere die teuerste Art, nichts zu gewinnen.</para>
    /// </summary>
    public async Task<LibraryRequestResult> RequestAsync(int userId, int libraryGameId,
        CancellationToken ct = default)
    {
        var game = await _db.LibraryGames.AsNoTracking()
            .FirstOrDefaultAsync(g => g.Id == libraryGameId, ct);
        if (game is null)
            return new LibraryRequestResult(null, LibraryRequestReason.NotFound, false);

        var existing = await _db.GameAnalyses.AsNoTracking()
            // Schon analysiert — vom Nutzer selbst, im Bestand oder vom Meisterpartien-Stapel: nicht noch einmal rechnen.
            .Where(a => a.LibraryGameId == libraryGameId
                && (a.IsPublic || a.UserId == userId || a.Origin == GameAnalysisOrigin.Library))
            .OrderByDescending(a => a.UserId == userId)
            .Select(a => a.Id)
            .FirstOrDefaultAsync(ct);
        if (existing != 0)
        {
            var known = await _analyses.GetPlayableHeadAsync(userId, existing, ct);
            return new LibraryRequestResult(known, null, true);
        }

        // Die Herkunft wird beim ANLEGEN gesetzt, nicht hinterher: ein zweiter Schreibvorgang
        // koennte zwischen den beiden scheitern, und dann staende eine Analyse da, die niemand mehr
        // ihrer Bibliothekszeile zuordnen kann (der Abgleich „schon angefordert" liefe ins Leere).
        var result = await _analyses.CreateForGuessAsync(userId, new CreateGuessGameRequest
        {
            Pgn = game.Pgn,
            Title = TitleOf(game),
        }, ct, libraryGameId);

        return result.Analysis is null
            ? new LibraryRequestResult(null, result.Reason, false)
            : new LibraryRequestResult(result.Analysis, null, false);
    }

    /// <summary>Höchstens so viele Wörter filtern; weitere stehen in <c>Ignored</c>.</summary>
    private const int MaxWords = 6;

    /// <summary>Die Eingabe in Wörter, die filtern, und solche, die es nicht können (zu kurz, Stoppwort, zu viele) — siehe
    /// <see cref="FulltextQuery"/>.</summary>
    private static (List<string> Words, List<string> Ignored) SearchWords(string? query)
    {
        var words = new List<string>();
        var ignored = new List<string>();
        foreach (var w in FulltextQuery.Words(query))
            (FulltextQuery.IsIndexed(w) && words.Count < MaxWords ? words : ignored).Add(w);
        return (words, ignored);
    }

    /// <summary>
    /// Die Eingabe als Volltext-Ausdruck: jedes Wort ein Pflicht-Treffer, das letzte mit Stern (wer tippt, ist mitten im Wort).
    /// Stoppwörter und zu kurze Wörter werden nie zur Bedingung. <c>null</c>, wenn nichts Suchbares übrigbleibt.
    /// </summary>
    internal static string? BooleanTerm(string? query)
    {
        var words = SearchWords(query).Words;
        return words.Count == 0 ? null : BooleanTerm(words);
    }

    private static string BooleanTerm(List<string> words) => string.Join(' ', words.Select(w => "+" + w)) + "*";

    /// <summary>„Aljechin – Bogoljubow, Hastings 1922" — der Titel, unter dem die Partie danach in
    /// der Punktepartie-Liste steht. Ohne Namen bleibt das Turnier, ohne beides der Kommentator.</summary>
    public static string TitleOf(LibraryGame game)
    {
        var names = string.Join(" – ", new[] { game.White, game.Black }
            .Where(n => !string.IsNullOrWhiteSpace(n)));
        var where = string.Join(" ", new[] { game.Event, game.PlayedOn?.Year.ToString() }
            .Where(n => !string.IsNullOrWhiteSpace(n)));

        var title = names.Length > 0 && where.Length > 0 ? $"{names}, {where}"
            : names.Length > 0 ? names
            : where.Length > 0 ? where
            : game.Annotator ?? "Partie";
        return title.Length > 200 ? title[..200] : title;
    }
}
