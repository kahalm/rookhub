using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Library;

/// <summary>
/// Uebersetzen. Der API-Aufruf ist ausgetauscht — geprueft wird, was um ihn herum passiert, und das
/// ist das Heikle: die QUELLE darf nie ueberschrieben werden, eine Uebersetzung muss sich als
/// solche zu erkennen geben, und ein halber Durchgang darf keinen halben Satz hinterlassen.
/// </summary>
public class CommentTranslationServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly FakeClaude _claude = new();
    private readonly CommentTranslationService _svc;

    public CommentTranslationServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _svc = new CommentTranslationService(_db, _claude, NullLogger<CommentTranslationService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Ein Claude, der die Vorlage durchreicht und jede Zeile markiert — so laesst sich
    /// pruefen, WAS er bekommen hat und wohin das Ergebnis wandert.</summary>
    private sealed class FakeClaude : IClaudeJsonClient
    {
        public bool IsConfigured { get; set; } = true;
        public string TranslationModel => "test-modell";
        public string? Answer { get; set; }
        public List<string> Prompts { get; } = [];
        public string? LastSystem { get; private set; }

        public Task<string?> GenerateHintsJsonAsync(string system, string prompt, CancellationToken ct = default)
            => Task.FromResult<string?>(null);

        public Task<string?> TranslateCommentsJsonAsync(string system, string prompt, CancellationToken ct = default)
        {
            Prompts.Add(prompt);
            LastSystem = system;
            if (Answer is not null) return Task.FromResult<string?>(Answer);

            using var doc = JsonDocument.Parse(prompt);
            var items = doc.RootElement.GetProperty("items").EnumerateArray()
                .Select(i => new { ply = i.GetProperty("ply").GetInt32(), text = "DE:" + i.GetProperty("text").GetString() });
            return Task.FromResult<string?>(JsonSerializer.Serialize(new { items }));
        }
    }

    private async Task<int> GameAsync(params string[] comments)
    {
        var analysis = new GameAnalysis { UserId = 1, Pgn = "x", StartFen = "s", TargetDepth = 20, MultiPv = 5 };
        _db.GameAnalyses.Add(analysis);
        await _db.SaveChangesAsync();

        var set = new CommentSet { GameAnalysisId = analysis.Id, Language = "en", Origin = CommentOrigin.Source };
        for (var i = 0; i < comments.Length; i++)
            set.Texts.Add(new CommentText { Ply = i, Text = comments[i] });
        _db.CommentSets.Add(set);
        await _db.SaveChangesAsync();
        return analysis.Id;
    }

    [Fact]
    public async Task Translate_legtEinenEigenenSatzAn()
    {
        var id = await GameAsync("The rook belongs here.", "A quiet move.");

        var written = await _svc.TranslateAsync(id, "de");

        Assert.Equal(2, written);
        var set = await _db.CommentSets.Include(s => s.Texts).SingleAsync(s => s.Language == "de");
        Assert.Equal(CommentOrigin.Machine, set.Origin);
        Assert.Equal("en", set.TranslatedFrom);
        Assert.Equal("test-modell", set.Model);   // was WIRKLICH gelaufen ist, nicht eine Konstante
        Assert.Equal("DE:The rook belongs here.", set.Texts.Single(t => t.Ply == 0).Text);

        // Die Quelle steht unveraendert daneben.
        var source = await _db.CommentSets.Include(s => s.Texts).SingleAsync(s => s.Language == "en");
        Assert.Equal("The rook belongs here.", source.Texts.Single(t => t.Ply == 0).Text);
    }

    /// <summary>Die Figurenbuchstaben sind sprachabhaengig — steht das nicht im Auftrag, werden aus
    /// den Zuegen Buchstabensalat.</summary>
    [Fact]
    public async Task Translate_nenntDieFigurenbuchstabenDerZielsprache()
    {
        var id = await GameAsync("Anything.");

        await _svc.TranslateAsync(id, "de");

        Assert.Contains("K D T L S", _claude.LastSystem);
    }

    /// <summary>Zweimal uebersetzen legt nicht zwei Saetze an — und ueberschreibt auch nichts,
    /// solange niemand ausdruecklich darum bittet.</summary>
    [Fact]
    public async Task Translate_vorhandeneSprache_bleibtStehen()
    {
        var id = await GameAsync("The rook belongs here.");
        await _svc.TranslateAsync(id, "de");

        Assert.Equal(0, await _svc.TranslateAsync(id, "de"));
        Assert.Single(await _db.CommentSets.Where(s => s.Language == "de").ToListAsync());
    }

    [Fact]
    public async Task Translate_mitForce_ersetztDieMaschinenfassung()
    {
        var id = await GameAsync("The rook belongs here.");
        await _svc.TranslateAsync(id, "de");
        // Lang genug, um an der Laengenpruefung vorbeizukommen — eine Uebersetzung, die auf ein
        // Wort zusammenschrumpft, ist genau der Fall, den sie abfaengt.
        _claude.Answer = """{"items":[{"ply":0,"text":"Der Turm gehoert hierher, und zwar sofort."}]}""";

        var written = await _svc.TranslateAsync(id, "de", force: true);

        Assert.Equal(1, written);
        var set = await _db.CommentSets.Include(s => s.Texts).SingleAsync(s => s.Language == "de");
        Assert.Equal("Der Turm gehoert hierher, und zwar sofort.", set.Texts.Single().Text);
    }

    /// <summary>Eine QUELLE wird auch mit force nicht ersetzt: sie liesse sich nicht
    /// wiederherstellen.</summary>
    [Fact]
    public async Task Translate_ersetztNiemalsDieQuelle()
    {
        var id = await GameAsync("The rook belongs here.");

        Assert.Equal(0, await _svc.TranslateAsync(id, "en", force: true));
        var set = await _db.CommentSets.Include(s => s.Texts).SingleAsync(s => s.Language == "en");
        Assert.Equal(CommentOrigin.Source, set.Origin);
        Assert.Equal("The rook belongs here.", set.Texts.Single().Text);
    }

    /// <summary>Bricht eine Fuhre ab, entsteht GAR kein Satz — ein halb uebersetzter waere der
    /// schlechtere Zustand: er sieht vollstaendig aus.</summary>
    [Fact]
    public async Task Translate_beiFehlschlag_schreibtNichts()
    {
        var id = await GameAsync("The rook belongs here.");
        _claude.Answer = "kein JSON";

        Assert.Equal(0, await _svc.TranslateAsync(id, "de"));
        Assert.Empty(await _db.CommentSets.Where(s => s.Language == "de").ToListAsync());
    }

    /// <summary>
    /// Der teuerste Fehlschlag ist der stille: am 2026-09-11 lieferte ein sparsameres Modell 18
    /// bis 53 Prozent der Quelllaenge — Saetze mitten im Absatz abgeschnitten. Struktur und Zuege
    /// stimmten dabei, es fehlte nur Prosa, und genau die ist die Lehre der Partie.
    /// </summary>
    [Fact]
    public async Task Translate_zuKurzeAntwort_wirdVerworfen()
    {
        var lang = string.Join(" ", Enumerable.Repeat("Der Turm gehoert auf die offene Linie.", 20));
        var id = await GameAsync(lang);
        _claude.Answer = """{"items":[{"ply":0,"text":"Der Turm gehoert dorthin."}]}""";

        Assert.Equal(0, await _svc.TranslateAsync(id, "de"));
        Assert.Empty(await _db.CommentSets.Where(s => s.Language == "de").ToListAsync());
    }

    /// <summary>Die Laenge stimmt, die Sprache nicht: bei einer mehrsprachigen Quelle laesst ein
    /// Modell gern ganze Absaetze stehen. Ein Satz, der sich als Franzoesisch liest, ist als deutsche
    /// Fassung wertlos — und weil er vollstaendig aussieht, faellt es spaeter niemandem auf.</summary>
    [Fact]
    public async Task Translate_antwortInDerFalschenSprache_wirdVerworfen()
    {
        var id = await GameAsync("The rook belongs here.");
        _claude.Answer = """{"items":[{"ply":0,"text":"Les blancs ont une position solide, mais les noirs peuvent jouer ce coup dans cette position."}]}""";

        Assert.Equal(0, await _svc.TranslateAsync(id, "de"));
        Assert.Empty(await _db.CommentSets.Where(s => s.Language == "de").ToListAsync());
    }

    /// <summary>Und die Gegenprobe: erkennbares Deutsch geht durch.</summary>
    [Fact]
    public async Task Translate_antwortInDerZielsprache_wirdGeschrieben()
    {
        var id = await GameAsync("The rook belongs here.");
        _claude.Answer = """{"items":[{"ply":0,"text":"Der Turm gehoert auf die offene Linie, und die Stellung ist nicht schlecht, aber Weiss muss noch mit dem Springer spielen."}]}""";

        Assert.Equal(1, await _svc.TranslateAsync(id, "de"));
        Assert.Single(await _db.CommentSets.Where(s => s.Language == "de").ToListAsync());
    }

    [Fact]
    public async Task Translate_ohneSchluessel_tutNichts()
    {
        var id = await GameAsync("The rook belongs here.");
        _claude.IsConfigured = false;

        Assert.Equal(0, await _svc.TranslateAsync(id, "de"));
        Assert.Empty(_claude.Prompts);
    }

    /// <summary>Eine lange Partie wird in Fuhren geteilt — aber so wenige wie moeglich, weil die
    /// Einheitlichkeit der Begriffe an der gemeinsamen Fuhre haengt.</summary>
    [Fact]
    public async Task Translate_teiltLangePartienAuf()
    {
        var long1 = new string('a', CommentTranslationService.ChunkChars - 10);
        var id = await GameAsync(long1, long1, "kurz");

        await _svc.TranslateAsync(id, "de");

        Assert.Equal(2, _claude.Prompts.Count);
    }

    /// <summary>Der Tage-Lauf ueber den Rohbestand: die besten Partien zuerst, und was die Zielsprache
    /// schon hat oder aussortiert ist, faellt heraus — Quell-Saetze braucht eine Partie dafuer NICHT.</summary>
    [Fact]
    public async Task LibraryCandidates_besteZuerst_ohneZielspracheUndOhneAussortierte()
    {
        LibraryGame Game(int score, int plies, int chars = 100,
            LibraryGameStatus status = LibraryGameStatus.New)
            => new() { Pgn = "x", Score = score, CommentedPlies = plies, CommentChars = chars, Status = status };

        var best = Game(90, 10);
        var morePlies = Game(80, 30);
        var fewerPlies = Game(80, 5, chars: 9000);
        var translated = Game(95, 40);
        var imported = Game(70, 3, status: LibraryGameStatus.Imported);
        var rejected = Game(99, 50, status: LibraryGameStatus.Rejected);
        var duplicate = Game(99, 50, status: LibraryGameStatus.Duplicate);
        var onDemand = Game(99, 50, status: LibraryGameStatus.OnDemand);
        var silent = Game(99, 0);
        var sourceIsGerman = Game(98, 20);
        _db.LibraryGames.AddRange(best, morePlies, fewerPlies, translated, imported, rejected, duplicate, silent,
            sourceIsGerman, onDemand);
        await _db.SaveChangesAsync();
        _db.CommentSets.AddRange(
            new CommentSet { LibraryGameId = translated.Id, Language = "de", Origin = CommentOrigin.Machine },
            new CommentSet { LibraryGameId = translated.Id, Language = "en", Origin = CommentOrigin.Source },
            new CommentSet { LibraryGameId = sourceIsGerman.Id, Language = "de", Origin = CommentOrigin.Source },
            new CommentSet { LibraryGameId = morePlies.Id, Language = "en", Origin = CommentOrigin.Source });
        await _db.SaveChangesAsync();

        var ids = await CommentTranslationService.LibraryCandidatesAsync(_db, " DE ", 10);

        Assert.Equal(new[] { best.Id, morePlies.Id, fewerPlies.Id, imported.Id }, ids);
        Assert.Equal(new[] { best.Id, morePlies.Id }, await CommentTranslationService.LibraryCandidatesAsync(_db, "de", 2));
    }

    /// <summary>Partien, deren Quellsprache nicht bestimmbar war, sind fast immer Zeitangaben oder Markup —
    /// sie kosten je einen Modellaufruf und bringen keinen Satz Prosa. Ohne Sprachangabe bleibt eine Partie
    /// dabei, sonst faellt ein ganzer Bestand lautlos heraus, der nur noch nicht untersucht wurde.</summary>
    [Fact]
    public async Task LibraryCandidates_unbestimmteQuellsprache_nurAufWunsch()
    {
        LibraryGame Game(string? languages, int score)
            => new() { Pgn = "x", Score = score, CommentedPlies = 10, CommentChars = 100, Languages = languages };

        var englisch = Game("en", 80);
        var unbestimmt = Game("und", 90);
        var ohneAngabe = Game(null, 70);
        _db.LibraryGames.AddRange(englisch, unbestimmt, ohneAngabe);
        await _db.SaveChangesAsync();

        Assert.Equal(new[] { englisch.Id, ohneAngabe.Id },
            await CommentTranslationService.LibraryCandidatesAsync(_db, "de", 10));
        Assert.Equal(new[] { unbestimmt.Id, englisch.Id, ohneAngabe.Id },
            await CommentTranslationService.LibraryCandidatesAsync(_db, "de", 10, includeUndetermined: true));
    }
}
