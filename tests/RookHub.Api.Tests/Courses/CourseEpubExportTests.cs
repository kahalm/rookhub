using System.IO.Compression;
using System.Text;
using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>„Kurs als E-Book (EPUB)“: gültiger EPUB-Aufbau (mimetype zuerst + unkomprimiert, container.xml, OPF, nav,
/// NCX, alle Seiten wohlgeformt) und die Zugriffsregel (nur Besitzer/Admin, Fremde 404/403, Kalkulationsbuch 404).</summary>
public class CourseEpubExportTests : IDisposable
{
    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private readonly AppDbContext _db;
    private readonly CourseEpubExportService _svc;

    public CourseEpubExportTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _svc = new CourseEpubExportService(_db, NullLogger<CourseEpubExportService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    private async Task<Book> SeedAsync(bool exercises, bool isPublic = false, bool calculation = false)
    {
        var book = new Book
        {
            FileName = "kurs-e.pgn", DisplayName = "Mein Kurs: Taktik & mehr", OwnerUserId = 1, IsPublic = isPublic,
            IsCalculation = calculation, Source = new BookSource(), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
        };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        void Line(string round, string? chapter, string fen, string moves, int startPly, bool info = false, string? comments = null) =>
            _db.BookPuzzles.Add(new BookPuzzle
            {
                LineId = $"kurs-e.pgn:{round}", BookId = book.Id, BookFileName = book.FileName, Round = round, Chapter = chapter,
                Title = $"Aufgabe {round}", Fen = fen, Moves = moves, StartPly = startPly, IsInfoOnly = info, MoveComments = comments,
            });
        if (exercises)
        {
            Line("2", "Matt in 1", "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "a1a8", -1, comments: "{\"0\":\"Grundreihe <schwach>\"}");
            Line("1", "Einleitung", StartFen, "", -1, info: true, comments: "{\"-1\":\"Willkommen\"}");
            Line("3", "Matt in 1", "r5k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1", "a8b8 a1a8 b8a8", 0);
            Line("4", "Matt in 1", "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "", -1);
        }
        else
        {
            Line("1", "Spanisch", StartFen, "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6", -1, comments: "{\"4\":\"Die spanische Partie.\"}");
            Line("2", "Spanisch", StartFen, "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6", -1, comments: "{\"4\":\"Die spanische Partie.\"}");
        }
        await _db.SaveChangesAsync();
        return book;
    }

    private static async Task<byte[]> ReadAll(CourseEpubFile f)
    {
        using var ms = new MemoryStream();
        await f.Content.CopyToAsync(ms);
        await f.Content.DisposeAsync();
        return ms.ToArray();
    }

    /// <summary>Prüft den OCF-/Paketaufbau und liefert alle Einträge.</summary>
    private static Dictionary<string, byte[]> AssertValidEpub(byte[] bytes)
    {
        // Lokaler Kopf des ersten Eintrags: Signatur, Methode 0 (stored), Name „mimetype“, kein Extra-Feld, Inhalt direkt danach.
        Assert.Equal(new byte[] { 0x50, 0x4B, 0x03, 0x04 }, bytes[..4]);
        Assert.Equal(0, BitConverter.ToUInt16(bytes, 8));
        var nameLen = BitConverter.ToUInt16(bytes, 26);
        Assert.Equal(0, BitConverter.ToUInt16(bytes, 28));
        Assert.Equal("mimetype", Encoding.ASCII.GetString(bytes, 30, nameLen));
        Assert.Equal("application/epub+zip", Encoding.ASCII.GetString(bytes, 30 + nameLen, 20));

        using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        Assert.Equal("mimetype", zip.Entries[0].FullName);
        var files = zip.Entries.ToDictionary(e => e.FullName, e =>
        {
            using var s = e.Open();
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            return ms.ToArray();
        });
        var container = XDocument.Parse(Encoding.UTF8.GetString(files["META-INF/container.xml"]));
        XNamespace cn = "urn:oasis:names:tc:opendocument:xmlns:container";
        Assert.Equal("OEBPS/content.opf", container.Descendants(cn + "rootfile").Single().Attribute("full-path")!.Value);

        XNamespace opf = "http://www.idpf.org/2007/opf";
        var package = XDocument.Parse(Encoding.UTF8.GetString(files["OEBPS/content.opf"]));
        Assert.Equal("3.0", package.Root!.Attribute("version")!.Value);
        var items = package.Descendants(opf + "item").ToList();
        Assert.Single(items, i => (string?)i.Attribute("properties") == "nav" && (string)i.Attribute("href")! == "nav.xhtml");
        foreach (var item in items) Assert.True(files.ContainsKey("OEBPS/" + item.Attribute("href")!.Value), item.ToString());
        Assert.Equal("ncx", package.Descendants(opf + "spine").Single().Attribute("toc")!.Value);
        var ids = items.Select(i => i.Attribute("id")!.Value).ToHashSet();
        Assert.All(package.Descendants(opf + "itemref"), r => Assert.Contains(r.Attribute("idref")!.Value, ids));
        // Jede Datei im Paket steht im Manifest, alle Seiten sind wohlgeformtes XML.
        var hrefs = items.Select(i => "OEBPS/" + i.Attribute("href")!.Value).ToHashSet();
        foreach (var (name, data) in files)
        {
            if (name is "mimetype" or "META-INF/container.xml" or "OEBPS/content.opf") continue;
            Assert.Contains(name, hrefs);
            if (name.EndsWith(".xhtml") || name.EndsWith(".ncx")) XDocument.Parse(Encoding.UTF8.GetString(data));
            if (name.EndsWith(".png")) Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47 }, data[..4]);
        }
        Assert.Contains("epub:type=\"toc\"", Encoding.UTF8.GetString(files["OEBPS/nav.xhtml"]));
        return files;
    }

    [Fact]
    public async Task Export_ExerciseCourse_Owner_GetsValidEpubInAlternateMode()
    {
        var book = await SeedAsync(exercises: true);

        var file = await _svc.ExportAsync(1, book.Id, isAdmin: false, mode: null, lang: "de");
        var files = AssertValidEpub(await ReadAll(file));

        Assert.Equal("Mein_Kurs_Taktik_mehr.epub", file.FileName);
        Assert.Equal(CourseEpubMode.Alternate, file.Stats.Mode);
        Assert.Equal(3, file.Stats.Exercises);
        // Je Aufgabe eine Brettseite und dahinter eine Lösungsseite, in Lesereihenfolge.
        var spineDocs = files.Keys.Where(k => k.StartsWith("OEBPS/b") || k.StartsWith("OEBPS/l")).Order().ToList();
        Assert.Equal(6, spineDocs.Count);
        var sol1 = Encoding.UTF8.GetString(files["OEBPS/l00001.xhtml"]);
        Assert.Contains("Ra8#", sol1);
        Assert.Contains("Grundreihe &lt;schwach&gt;", sol1);           // maskiert
        var board2 = Encoding.UTF8.GetString(files["OEBPS/b00002.xhtml"]);
        Assert.Contains("Letzter Zug: 1...Rb8", board2);              // vorgespielter Zug (StartPly 0)
        Assert.Contains("keine Lösung vorhanden", Encoding.UTF8.GetString(files["OEBPS/l00003.xhtml"]));
        var opf = Encoding.UTF8.GetString(files["OEBPS/content.opf"]);
        Assert.True(opf.IndexOf("idref=\"x1\"") < opf.IndexOf("idref=\"nav\""));   // Inhaltsverzeichnis hinten
        Assert.Contains("Willkommen", string.Concat(files.Where(f => f.Key.StartsWith("OEBPS/t")).Select(f => Encoding.UTF8.GetString(f.Value))));
    }

    [Fact]
    public async Task Export_OpeningCourse_Auto_UsesLinesMode_WithBoardsAndDedupedComments()
    {
        var book = await SeedAsync(exercises: false);

        var file = await _svc.ExportAsync(1, book.Id, isAdmin: false, mode: "auto", lang: "en");
        var files = AssertValidEpub(await ReadAll(file));

        Assert.Equal(CourseEpubMode.Lines, file.Stats.Mode);
        var chapter = Encoding.UTF8.GetString(files["OEBPS/c001_001.xhtml"]);
        Assert.Contains("<h2>Spanisch</h2>", chapter);
        Assert.Contains("3.Bb5", chapter);
        Assert.Single(System.Text.RegularExpressions.Regex.Matches(chapter, "Die spanische Partie"));
        Assert.True(file.Stats.Boards >= 2);                           // Endbrett je Linie
    }

    [Fact]
    public async Task Export_ForcedMode_IsHonoured()
    {
        var book = await SeedAsync(exercises: true);
        var file = await _svc.ExportAsync(1, book.Id, isAdmin: false, mode: "lines", lang: "en");
        AssertValidEpub(await ReadAll(file));
        Assert.Equal(CourseEpubMode.Lines, file.Stats.Mode);
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.ExportAsync(1, book.Id, false, "popup", "en"));
    }

    [Fact]
    public async Task Export_Admin_MayExportForeignCourse()
    {
        var book = await SeedAsync(exercises: true);
        var file = await _svc.ExportAsync(99, book.Id, isAdmin: true, mode: null, lang: "en");
        AssertValidEpub(await ReadAll(file));
    }

    [Fact]
    public async Task Export_Stranger_PrivateCourse_NotFound()
    {
        var book = await SeedAsync(exercises: true);
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.ExportAsync(2, book.Id, false, null, "de"));
    }

    [Fact]
    public async Task Export_Stranger_PublicCourse_Forbidden()
    {
        var book = await SeedAsync(exercises: true, isPublic: true);
        await Assert.ThrowsAsync<ForbiddenException>(() => _svc.ExportAsync(2, book.Id, false, null, "de"));
    }

    [Fact]
    public async Task Export_CalculationBook_NotFound_EvenForOwner()
    {
        var book = await SeedAsync(exercises: true, calculation: true);
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.ExportAsync(1, book.Id, false, null, "de"));
    }

    [Fact]
    public void DetectMode_StartPositionLines_AreLines_OwnPositions_AreAlternate()
    {
        BookPuzzle P(string fen, bool info = false) => new() { Fen = fen, Moves = "e2e4", IsInfoOnly = info };
        Assert.Equal(CourseEpubMode.Lines, CourseEpubBuilder.DetectMode([P(StartFen), P(StartFen), P("8/8/8/8/8/8/8/K6k w - - 0 1")]));
        Assert.Equal(CourseEpubMode.Alternate, CourseEpubBuilder.DetectMode([P("8/8/8/8/8/8/8/K6k w - - 0 1"), P("8/8/8/8/8/8/8/K5k1 w - - 0 1")]));
        Assert.Equal(CourseEpubMode.Lines, CourseEpubBuilder.DetectMode([P("8/8/8/8/8/8/8/K6k w - - 0 1", info: true)]));
    }

    [Fact]
    public void BoardImage_IsGrayscalePng_WithHeader()
    {
        var png = CourseEpubBoardImage.Render("6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1", "Aufgabe 1", "Schwarz am Zug", flip: true);
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47 }, png[..4]);
        using var bmp = SkiaSharp.SKBitmap.Decode(png);
        Assert.Equal(CourseEpubBoardImage.Width, bmp.Width);
        Assert.True(bmp.Height > bmp.Width);
    }
}
