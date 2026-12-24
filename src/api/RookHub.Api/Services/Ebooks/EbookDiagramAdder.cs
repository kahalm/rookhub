using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Einzelne Diagramme anlegen, die die Erkennung übersehen hat und die außerhalb gelesen wurden (<c>ebooks.manage</c>).
/// „Ergänzen“ (<see cref="Ebook.DiagramSupplement"/>) reicht dafür nicht: es lässt nur dieselbe Erkennung noch einmal laufen und
/// nimmt keine Stellungen von außen an; der externe Diagramm-Worker darf „hand“/„opus“ nicht liefern.
/// <para>Gespeichert wird aber über denselben Weg (<see cref="EbookDiagramResults"/> im Ergänzen-Modus): vorhandene Diagramme
/// bleiben, Zählung, Stockfish-Prüfung der neuen, Kurs-Verweise und Fließtext-EPUB laufen wie dort. Alles oder nichts.</para>
/// </summary>
public class EbookDiagramAdder
{
    /// <summary><see cref="EbookDiagram.FontFamily"/> der angelegten Diagramme.</summary>
    public const string Family = "hand";

    private readonly AppDbContext _db;
    private readonly EbookStorage _storage;
    private readonly IServiceProvider _services;
    private readonly ILogger<EbookDiagramAdder> _logger;

    public EbookDiagramAdder(AppDbContext db, EbookStorage storage, IServiceProvider services, ILogger<EbookDiagramAdder> logger)
    {
        _db = db;
        _storage = storage;
        _services = services;
        _logger = logger;
    }

    public async Task<EbookAddDiagramsResultDto> AddAsync(int userId, int ebookId, EbookAddDiagramsDto dto, CancellationToken ct = default)
    {
        var items = dto.Items ?? new();
        if (items.Count > EbookAddDiagramsDto.MaxItems)
            throw new DomainValidationException($"At most {EbookAddDiagramsDto.MaxItems} items per call.");
        if (dto.EbookId is int stated && stated != ebookId)
            throw new DomainValidationException($"The list is for e-book {stated}, not {ebookId}.");
        var ebook = await _db.Ebooks.Include(b => b.Files).FirstOrDefaultAsync(b => b.Id == ebookId, ct)
            ?? throw new NotFoundException("E-book not found.");
        if (!ebook.Files.Any(f => f.Format == "pdf")) throw new DomainValidationException("The book has no PDF, a page and box mean nothing there.");
        // Ein wartender Lauf würde die neuen Diagramme ersetzen bzw. gleichzeitig ergänzen.
        if (ebook.DiagramState == EbookDiagramState.Pending) throw new ConflictException("The diagram recognition of this book is still pending.");

        HashSet<(string, int)>? images = null;
        string? epubError = null;
        if (items.Any(i => i.ImageRef != null)) (images, epubError) = await EbookEpubImages.ReadAsync(_storage, ebook, ct);
        var games = items.Any(i => i.GameKey != null || i.GamePly != null)
            ? new GameLookup(await _db.EbookGames.AsNoTracking().Where(g => g.EbookId == ebookId).OrderBy(g => g.Id).ToListAsync(ct), dto.Games)
            : null;
        var existing = await _db.EbookDiagrams.AsNoTracking().Where(d => d.EbookId == ebookId).ToListAsync(ct);

        var result = new EbookAddDiagramsResultDto { EbookId = ebookId, DryRun = dto.DryRun, DiagramCount = existing.Count(EbookDiagramVisibility.IsReadable) };
        var added = new List<(EbookDiagram Diagram, EbookAddDiagramItemResultDto Result)>();
        foreach (var item in items)
        {
            var r = new EbookAddDiagramItemResultDto { Nr = item.Nr, Page = item.Page };
            result.Items.Add(r);
            var d = Build(ebook, item, images, epubError, games, out var error);
            r.Fen = d.Fen;
            if (error != null) { r.Status = "invalid"; r.Error = error; continue; }
            if (Occupied(existing, d) is { } there)
            {
                r.DiagramId = there.Id;
                if (EbookDiagramVisibility.IsReadable(there) && Position(there.Fen) == Position(d.Fen))
                {
                    r.Status = "unchanged";
                    r.Differs = Differences(there, d, item);
                    continue;
                }
                r.Status = "conflict";
                r.Error = !EbookDiagramVisibility.IsReadable(there) ? "An unread diagram is already there — correct its position instead."
                    : d.ImageRef != null && d.ImageRef == there.ImageRef ? "The image already belongs to another diagram."
                    : "A diagram with a different position is already there.";
                continue;
            }
            if (Occupied(added.Select(a => a.Diagram), d) != null) { r.Status = "invalid"; r.Error = "Another entry of this call is at the same place."; continue; }
            r.Status = "ok";
            r.GameId = d.GameId;
            r.SolutionSan = d.SolutionSan;
            added.Add((d, r));
        }
        result.Ok = result.Items.Count(r => r.Status == "ok");
        result.Unchanged = result.Items.Count(r => r.Status == "unchanged");
        result.Conflict = result.Items.Count(r => r.Status == "conflict");
        result.Invalid = result.Items.Count(r => r.Status == "invalid");
        if (dto.DryRun || added.Count == 0 || result.Conflict + result.Invalid > 0) return result;

        // Von außen nachgetragen → kuratiert, sonst nähme die nächste Neuerkennung sie wieder weg.
        ebook.DiagramsCurated = true;
        ebook.DiagramSupplement = true;
        ebook.UpdatedAt = DateTime.UtcNow;
        var ordered = added.Select(a => a.Diagram).OrderBy(d => d.Page).ThenBy(d => d.Y).ThenBy(d => d.X).ToList();
        // Ab hier nicht mehr abbrechen: nach dem Speichern folgen noch Kurs-Verweise und Fließtext-EPUB.
        await new EbookDiagramResults(_services, _logger).SucceededAsync(ebook, new EbookDiagramExtractor.Result(ordered, FontFound: true, Pages: 0), CancellationToken.None);
        foreach (var (d, r) in added.Where(a => a.Diagram.Id != 0)) { r.DiagramId = d.Id; result.Added++; }
        result.DiagramCount = ebook.DiagramCount;
        _logger.LogInformation("E-Book {EbookId}: {Count} Diagramme von Nutzer {UserId} angelegt: {DiagramIds}", ebookId, result.Added, userId,
            string.Join(",", added.Select(a => a.Diagram.Id)));
        return result;
    }

    /// <summary>Gleiche Regel wie <see cref="EbookDiagramMerge.Merge"/>: überlappende Box auf der Seite oder dasselbe EPUB-Bild.</summary>
    private static EbookDiagram? Occupied(IEnumerable<EbookDiagram> diagrams, EbookDiagram d)
    {
        var hits = diagrams.Where(e => (e.Page == d.Page && e.W > 0 && e.H > 0 && EbookDiagramMerge.SamePlace(e, d))
            || (d.ImageRef != null && e.ImageRef == d.ImageRef)).ToList();
        // Alles, was nicht genau dieses Diagramm ist, zuerst — sonst bliebe ein Widerspruch unbemerkt.
        return hits.FirstOrDefault(e => Position(e.Fen) != Position(d.Fen) || !EbookDiagramVisibility.IsReadable(e)) ?? hits.FirstOrDefault();
    }

    /// <summary>Mitgeschickte Angaben, die beim vorhandenen Diagramm anders sind — sie werden NICHT übernommen, also muss die Antwort sie
    /// nennen. Weggelassene Angaben zählen nicht; <c>sideKnown</c> hat immer einen Wert und wird immer verglichen.</summary>
    private static List<string>? Differences(EbookDiagram there, EbookDiagram d, EbookAddDiagramItemDto item)
    {
        var differs = new List<string>();
        if (item.Solution != null && d.SolutionUci != there.SolutionUci) differs.Add("solution");
        if (item.GameKey != null && (d.GameId, d.GamePly) != (there.GameId, there.GamePly)) differs.Add("game");
        if (d.Label != null && d.Label != there.Label) differs.Add("label");
        if (d.SideKnown != there.SideKnown) differs.Add("sideKnown");
        return differs.Count == 0 ? null : differs;
    }

    private static EbookDiagram Build(Ebook ebook, EbookAddDiagramItemDto item, HashSet<(string, int)>? images, string? epubError, GameLookup? games, out string? error)
    {
        var d = new EbookDiagram
        {
            EbookId = ebook.Id, Page = item.Page, X = item.X, Y = item.Y, W = item.W, H = item.H, SideKnown = item.SideKnown, FontFamily = Family,
            Label = Blank(item.Label), Caption = Blank(item.Caption), ImageRef = item.ImageRef, EpubChapter = item.ImageRef == null ? null : item.EpubChapter,
        };
        try { d.Fen = EbookPositionCorrector.NormalizeCorrectedFen(item.Fen); }
        catch (DomainValidationException e) { error = e.Message; return d; }
        error = item.Page < 1 || item.Page > (ebook.PageCount ?? int.MaxValue) ? $"The book has no page {item.Page}."
            : !(item.X >= 0 && item.Y >= 0 && item.W > 0 && item.H > 0 && item.X + item.W <= 1.0001 && item.Y + item.H <= 1.0001) ? "The box must lie within the page (fractions 0–1)."
            : d.Label?.Length > 40 ? "The label is too long."
            : d.Caption?.Length > 200 ? "The caption is too long."
            : d.ImageRef == null ? null : images == null ? epubError : EbookEpubImages.Check(images, d.ImageRef, d.EpubChapter);
        if (error == null && games != null && (item.GameKey != null || item.GamePly != null)) error = games.Link(d, item);
        if (error == null && item.Solution is { } s)
        {
            var text = Blank(s.Text);
            error = EbookSolutionImport.Validate(d, new() { Uci = s.Uci, Page = s.Page }, text, out var uci, out var san);
            if (error == null) EbookSolutionImport.SetBookLine(d, uci, san, text, s.Page);
        }
        return d;
    }

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>Aufstellung + Zugrecht.</summary>
    private static string Position(string fen) => string.Join(' ', fen.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2));

    /// <summary>
    /// Findet die GESPEICHERTE Partie zu einem Eintrag. Die Schlüssel des Imports stehen nicht in der DB: mit mitgeschickter
    /// Partieliste zählen die Züge, ohne sie die Stellung nach dem Halbzug — dann muss genau eine Partie passen
    /// (Eröffnungsstellungen stehen oft in mehreren).
    /// </summary>
    private sealed class GameLookup
    {
        private readonly List<EbookGame> _games;
        private readonly Dictionary<string, EbookGameImportItem>? _byKey;
        private readonly Dictionary<int, List<string>> _positions = new();

        public GameLookup(List<EbookGame> games, List<EbookGameImportItem>? keys)
        {
            _games = games;
            _byKey = keys?.GroupBy(k => k.Key).ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        }

        public string? Link(EbookDiagram d, EbookAddDiagramItemDto item)
        {
            if (item.GameKey == null || item.GamePly is not >= 0) return "gameKey and gamePly belong together.";
            var ply = item.GamePly.Value;
            var candidates = _games;
            if (_byKey != null)
            {
                if (!_byKey.TryGetValue(item.GameKey, out var key)) return $"Game {item.GameKey} is not in the list of games.";
                var line = Line(key.Moves, key.StartFen);
                candidates = _games.Where(g => Line(g.Moves, g.StartFen) == line).Take(1).ToList();   // doppelt gespeichert: die ältere
                if (candidates.Count == 0) return $"Game {item.GameKey} is not stored for this book.";
            }
            var matching = candidates.Where(g => After(g, ply) == Position(d.Fen)).ToList();
            if (matching.Count == 0) return $"No game of this book shows the position after ply {ply}.";
            if (matching.Count > 1) return $"{matching.Count} games of this book show the position after ply {ply} — send the games of the import along.";
            d.GameId = matching[0].Id;
            d.GamePly = ply;
            return null;
        }

        private static (string, string) Line(string moves, string? startFen) =>
            (string.Join(' ', moves.Split(' ', StringSplitOptions.RemoveEmptyEntries)), startFen?.Trim() ?? string.Empty);

        private string? After(EbookGame game, int ply)
        {
            if (!_positions.TryGetValue(game.Id, out var positions)) _positions[game.Id] = positions = Replay(game);
            return ply < positions.Count ? positions[ply] : null;
        }

        private static List<string> Replay(EbookGame game)
        {
            var positions = new List<string>();
            try
            {
                var board = string.IsNullOrWhiteSpace(game.StartFen) ? new ChessBoard() : ChessBoard.LoadFromFen(game.StartFen);
                positions.Add(Position(board.ToFen()));
                foreach (var san in game.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries))
                {
                    if (!board.Move(san)) break;
                    positions.Add(Position(board.ToFen()));
                }
            }
            catch (ChessException) { /* bis hierher spielbar */ }
            return positions;
        }
    }
}
