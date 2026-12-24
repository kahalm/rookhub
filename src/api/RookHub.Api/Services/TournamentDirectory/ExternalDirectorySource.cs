using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>Was ein Durchgang einer externen Quelle getan hat.</summary>
public record ExternalSweepResult(int Read, int Added, int Updated, int Matched, int Retired);

/// <summary>
/// Das Gemeinsame aller ZUSAETZLICHEN Turnierquellen — Verbandskalender neben chess-results.
///
/// <para><b>Warum das herausgezogen ist.</b> Jede dieser Quellen stellt dieselben vier Fragen,
/// und jede falsche Antwort beschaedigt den Bestand auf dieselbe Weise:</para>
///
/// <list type="number">
/// <item><b>Kenne ich das Turnier schon?</b> Ueber Termin und Namen, nicht ueber eine Nummer —
/// die fremde Kennung sagt nichts ueber die chess-results-Nummer. Verlangt werden ZWEI
/// unterscheidende Woerter: eines allein trifft auch das andere Turnier derselben Woche am
/// selben Ort, und aus zwei Turnieren eines zu machen ist schlimmer als ein Duplikat.</item>
/// <item><b>Habe ich es selbst schon angelegt?</b> Ueber die eigene Kennung
/// (<c>&lt;praefix&gt;&lt;fremde-id&gt;</c>). Ohne stabile fremde Kennung wird gar nichts
/// angelegt — sonst liesse sich „neues Turnier" nicht von „umbenanntes Turnier" unterscheiden und
/// der Bestand bekaeme jede Nacht ein Duplikat mehr.</item>
/// <item><b>Hat die Turniersuche mein Turnier eingeholt?</b> Dann steht dieselbe Veranstaltung
/// unter zwei Kennungen, und die eigene wird zurueckgezogen. Dieser Fall tritt bei JEDEM Turnier
/// ein, das lange genug vorher angekuendigt wurde.</item>
/// <item><b>Woher kommt die Angabe?</b> Herkunftsvermerk mit der fremden Kennung, damit bei
/// einem Widerspruch nachvollziehbar bleibt, welche Seite was sagt.</item>
/// </list>
///
/// <para>Was NICHT hier steht, weil es je Quelle verschieden ist: welche Felder sie liefert und
/// wie gut. Das entscheidet der jeweilige Dienst.</para>
/// </summary>
public static class ExternalDirectorySource
{
    /// <summary>
    /// Ist <paramref name="ex"/> ein Ausfall der Quelle (Detailseite nicht lesbar) und KEIN Abbruch des Laufs? Ein
    /// Zeitlimit des HttpClient kommt ebenfalls als <see cref="OperationCanceledException"/> — solange
    /// <paramref name="ct"/> nicht abgebrochen ist, kostet es nur diese eine Detailseite, nicht den ganzen Lauf
    /// (A5-008). Fuer die Detail-Faenge aller Verbandsquellen: <c>catch (Exception ex) when (IsSourceFailure(ex, ct))</c>.
    /// </summary>
    public static bool IsSourceFailure(Exception ex, CancellationToken ct) =>
        ex is not OperationCanceledException || !ct.IsCancellationRequested;

    /// <summary>
    /// Wie weit die Startdaten auseinanderliegen duerfen, um noch dasselbe Turnier zu sein.
    /// Dieselbe Toleranz wie beim FIDE-Abgleich: Verbandskalender und chess-results nennen bei
    /// mehrtaegigen Turnieren gelegentlich den Anreise- statt den ersten Spieltag.
    /// </summary>
    public const int MatchDayTolerance = 1;

    /// <summary>
    /// Denselben Eintrag im Verzeichnis finden — ueber Termin und Namen.
    ///
    /// <para>Gesucht wird nur unter Eintraegen MIT chess-results-Nummer: die eigenen Eintraege
    /// anderer Zusatzquellen zu treffen waere kein Zugewinn, sondern eine zweite Baustelle.</para>
    /// </summary>
    /// <summary>
    /// Was die Quelle ueber DIESE Zeile weiss, soweit es fuer den Abgleich zaehlt: ihre eigene
    /// Kennung und der Ort. Beides sind Schranken gegen Fehlgriffe, siehe
    /// <see cref="FindMatchAsync"/>.
    /// </summary>
    public readonly record struct MatchHint(
        DirectorySourceKind Kind, string? ExternalId, string? Place);

    public static async Task<TournamentDirectoryEntry?> FindMatchAsync(
        AppDbContext db, string? federation, DateOnly start, string name, MatchHint hint,
        CancellationToken ct)
    {
        var from = start.AddDays(-MatchDayTolerance);
        var to = start.AddDays(MatchDayTolerance);

        var candidates = await db.TournamentDirectoryEntries
            .Include(e => e.Sources)
            .Where(e => e.ChessResultsId != null
                        && e.RemovedAt == null
                        && (federation == null || e.Federation == federation)
                        && e.StartDate != null && e.StartDate >= from && e.StartDate <= to)
            .ToListAsync(ct);
        if (candidates.Count == 0) return null;

        var filler = await CorpusFillerAsync(db, federation, ct);
        var words = FideDirectorySweepService.DistinctiveWords(name, filler);
        if (words.Count == 0) return null;

        var place = GeoTextNormalizer.Normalize(hint.Place);
        foreach (var candidate in candidates)
        {
            if (words.Intersect(FideDirectorySweepService.DistinctiveWords(candidate.Name, filler))
                    .Count() < 2)
                continue;
            if (!PlacesAgree(place, candidate.LocationText)) continue;
            if (!SpeedsAgree(name, candidate.Name)) continue;
            if (HasOtherNoteOfSameKind(candidate, hint)) continue;
            return candidate;
        }
        return null;
    }

    /// <summary>
    /// Wie viele Zeichen ein Ortswort mindestens haben muss, um als Ortsbeleg zu zaehlen. Kuerzeres
    /// ist Beiwerk („via", „nr", „b") und trifft zu leicht.
    /// </summary>
    private const int PlaceTokenLength = 4;

    /// <summary>
    /// Widersprechen sich die Ortsangaben? Nur DAS ist die Frage — nennt eine Seite keinen Ort,
    /// wird nicht widersprochen, dann entscheidet allein der Namensvergleich.
    ///
    /// <para><b>Der Fall, der das erzwungen hat.</b> Am 2026-09-09 standen drei echte italienische
    /// Turniere (Cormòns, Frascati, Bellante, alle am 20.09.) auf Dev NICHT mehr im Verzeichnis:
    /// alle drei waren dem „Torneo Sociale Arci Scacchi Bolzano B" vom 21.09. zugeschlagen und ihre
    /// eigenen Eintraege als „geht darin auf" zurueckgezogen worden. Zwei gemeinsame Woerter
    /// genuegten — „torneo" und „scacchi" — und ein Vereinsturnier, das ueber fuenf Wochen laeuft,
    /// liegt im Termin-Fenster von jedem Wochenendturnier des Landes. Ein Ortsvergleich haette
    /// jeden der drei Griffe sofort verhindert.</para>
    /// </summary>
    internal static bool PlacesAgree(string normalizedPlace, string? candidateLocation)
    {
        if (normalizedPlace.Length == 0) return true;
        var other = GeoTextNormalizer.Normalize(candidateLocation);
        if (other.Length == 0) return true;

        var tokens = normalizedPlace.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(w => w.Length >= PlaceTokenLength).ToList();
        var otherTokens = other.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(w => w.Length >= PlaceTokenLength).ToHashSet(StringComparer.Ordinal);
        // Ohne verwertbares Ortswort auf einer Seite gibt es nichts zu widersprechen.
        if (tokens.Count == 0 || otherTokens.Count == 0) return true;

        return tokens.Any(otherTokens.Contains);
    }

    /// <summary>
    /// Widersprechen sich die BEDENKZEIT-Klassen in den beiden Namen? Nur dann ist es kein
    /// Treffer — nennt eine Seite keine, entscheidet weiter der Wortvergleich.
    ///
    /// <para><b>Der Fall, der das erzwungen hat.</b> In der Nacht zum 2026-09-10 liefen alle DREI
    /// tschechischen Zeilen des „UCT Chess Festival 09/2026" auf denselben Eintrag — den
    /// Rapid-Teil — obwohl es Blitz, Rapid und Standard je als eigenen, lebenden
    /// chess-results-Eintrag gibt (1474369, 1474368, 1474370), am selben Termin und mit
    /// identischem Namen bis auf das Bedenkzeit-Wort. Der Grund: „blitz", „rapid" und „standard"
    /// stehen in <c>FideDirectorySweepService.NameFiller</c>, sind also weggefiltert — und damit
    /// hatte der Abgleich dort ueberhaupt keinen Unterscheider mehr. Der Schaden war mild (ein
    /// Herkunftsvermerk am falschen Eintrag, kein Turnier verloren), aber bei einem Festival mit
    /// Open/A/B statt Blitz/Rapid waere es teurer.</para>
    ///
    /// <para>Verglichen werden die NAMEN, nicht das Feld <c>Speed</c> des Eintrags: der Vergleich
    /// bleibt damit symmetrisch (die Quellzeile hat kein solches Feld) und haengt nicht daran, ob
    /// die Bedenkzeit schon ausgewertet wurde. Ein Wort wie „Blitzturnier" zaehlt mit, deshalb
    /// wird der Wortanfang geprueft und nicht Gleichheit.</para>
    /// </summary>
    internal static bool SpeedsAgree(string? nameA, string? nameB)
    {
        var a = SpeedWordOf(nameA);
        var b = SpeedWordOf(nameB);
        return a is null || b is null || a == b;
    }

    /// <summary>
    /// Die Bedenkzeit-Klasse, die im NAMEN steht — <c>null</c>, wenn keine drinsteht.
    ///
    /// <para>Die Reihenfolge der Liste entscheidet: „semilampo" (italienisch fuer Schnellschach)
    /// endet auf „lampo" (Blitz) und muss deshalb VORHER stehen. Dasselbe bei „bleskovy".</para>
    /// </summary>
    internal static TournamentSpeed? SpeedWordOf(string? name)
    {
        var words = GeoTextNormalizer.Normalize(name)
            .Split(' ', StringSplitOptions.RemoveEmptyEntries);

        foreach (var word in words)
            foreach (var (prefix, speed) in SpeedWords)
                if (word.StartsWith(prefix, StringComparison.Ordinal))
                    return speed;
        return null;
    }

    /// <summary>
    /// Bedenkzeit-Woerter in den Sprachen der angebundenen Quellen. Laengere und
    /// spezifischere zuerst.
    /// </summary>
    private static readonly (string Prefix, TournamentSpeed Speed)[] SpeedWords =
    [
        // Schnellschach — vor den Blitz-Woertern, weil „semilampo" auf „lampo" endet.
        ("semilampo", TournamentSpeed.Rapid),
        ("schnellschach", TournamentSpeed.Rapid),
        ("schnellturnier", TournamentSpeed.Rapid),
        ("rapid", TournamentSpeed.Rapid),
        ("szybk", TournamentSpeed.Rapid),
        // Blitz
        ("blitz", TournamentSpeed.Blitz),
        ("bleskov", TournamentSpeed.Blitz),
        ("blyskaw", TournamentSpeed.Blitz),
        ("villam", TournamentSpeed.Blitz),
        ("lampo", TournamentSpeed.Blitz),
        // Standard
        ("standard", TournamentSpeed.Standard),
        ("klassisch", TournamentSpeed.Standard),
        ("classical", TournamentSpeed.Standard),
    ];

    /// <summary>
    /// Traegt der Kandidat schon einen Vermerk DERSELBEN Quelle mit einer ANDEREN Kennung? Dann
    /// gehoert diese Zeile nicht dorthin: eine Quelle fuehrt dasselbe Turnier nicht zweimal.
    ///
    /// <para>Rein strukturelle Schranke, ohne Kenntnis der Namen — sie haette den Bolzano-Fall bei
    /// der zweiten und dritten Zeile ebenfalls gestoppt und begrenzt jeden kuenftigen Fehlgriff
    /// derselben Art auf EINEN Eintrag statt auf einen Haufen.</para>
    /// </summary>
    internal static bool HasOtherNoteOfSameKind(TournamentDirectoryEntry candidate, MatchHint hint)
    {
        if (hint.Kind == DirectorySourceKind.Unknown) return false;
        return candidate.Sources.Any(
            s => s.Kind == hint.Kind && !string.Equals(s.ExternalId, hint.ExternalId, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Ab welchem Anteil der Namen ein Wort als Fuellwort gilt (Prozent).</summary>
    private const int FillerSharePercent = 8;

    /// <summary>Unter so wenigen Namen wird die Haeufigkeit nicht ausgewertet.</summary>
    private const int FillerMinCorpus = 40;

    private static readonly TimeSpan FillerLifetime = TimeSpan.FromMinutes(30);

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<
        string, (DateTime Built, HashSet<string> Words)> FillerCache = new();

    /// <summary>
    /// Die Fuellwoerter EINER Foederation, aus der Haeufigkeit ihrer eigenen Turniernamen.
    ///
    /// <para><b>Warum nicht wieder eine Liste.</b> Die feste Liste in
    /// <c>FideDirectorySweepService.NameFiller</c> ist englisch und deutsch — sie filtert „chess",
    /// „open", „turnier", „schach". In den 15 Verbandskalendern stehen die Namen aber italienisch,
    /// polnisch, franzoesisch, tschechisch, ungarisch. Gemessen auf Dev: 105 von 345 italienischen
    /// Namen enthalten „torneo", 53 „scacchi"; polnisch tragen 315 von 626 Namen „turniej" und 325
    /// „szach". Solche Woerter unterscheiden nichts, und zwei davon reichten fuer einen Treffer.
    /// Eine Wortliste je Sprache waere eine Dauerbaustelle; die Haeufigkeit im eigenen Bestand
    /// stellt sich selbst ein — auch fuer die naechste Quelle in der naechsten Sprache.</para>
    /// </summary>
    public static async Task<HashSet<string>> CorpusFillerAsync(
        AppDbContext db, string? federation, CancellationToken ct)
    {
        var key = federation ?? "*";
        if (FillerCache.TryGetValue(key, out var cached)
            && DateTime.UtcNow - cached.Built < FillerLifetime)
            return cached.Words;

        var names = await db.TournamentDirectoryEntries.AsNoTracking()
            .Where(e => federation == null || e.Federation == federation)
            .Select(e => e.Name)
            .ToListAsync(ct);

        var words = BuildFiller(names);
        FillerCache[key] = (DateTime.UtcNow, words);
        return words;
    }

    /// <summary>Fuellwoerter aus einer Namensliste. Ein Wort zaehlt je Name einmal.</summary>
    internal static HashSet<string> BuildFiller(IReadOnlyCollection<string> names)
    {
        if (names.Count < FillerMinCorpus) return [];

        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var name in names)
            foreach (var word in FideDirectorySweepService.DistinctiveWords(name, null))
                counts[word] = counts.GetValueOrDefault(word) + 1;

        var limit = Math.Max(2, names.Count * FillerSharePercent / 100);
        return counts.Where(kv => kv.Value >= limit)
            .Select(kv => kv.Key)
            .ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Nur fuer Tests: die Haeufigkeitsauswertung neu erheben lassen.</summary>
    internal static void ResetFillerCache() => FillerCache.Clear();

    /// <summary>
    /// Denselben Eintrag ueber die chess-results-NUMMER finden — der exakte Weg, wenn die Quelle
    /// sie selbst nennt.
    ///
    /// <para>Er schlaegt <see cref="FindMatchAsync"/> in jeder Hinsicht: kein Termin-Fenster, kein
    /// Wortvergleich, keine Verwechslung zweier Turniere derselben Woche am selben Ort. Nur
    /// chess.sk liefert sie heute mit (27 von 79 Eintraegen, Feld „Swiss manager URL"); wo sie
    /// fehlt, bleibt der Namensvergleich.</para>
    ///
    /// <para><b>Auch ZURUECKGEZOGENE Eintraege.</b> Auf <c>ChessResultsId</c> liegt ein eindeutiger
    /// Index, es gibt also hoechstens einen. Filterte die Suche Zurueckgezogene aus, legte der
    /// Aufrufer einen ZWEITEN Eintrag mit derselben Nummer an, und SaveChanges riss den ganzen
    /// Lauf mit: ab 2026-11-09 brach der chess.cz-Kalender jede Nacht an „FIDE OPEN NA SMETANCE"
    /// (1501638) ab, das die Turniersuche zurueckgezogen hatte, chess.cz aber weiter fuehrt.
    /// Der Aufrufer belebt den Treffer mit <see cref="Revive"/> wieder.</para>
    /// </summary>
    public static Task<TournamentDirectoryEntry?> FindByChessResultsIdAsync(
        AppDbContext db, string? chessResultsId, CancellationToken ct) =>
        chessResultsId is { Length: > 0 }
            ? db.TournamentDirectoryEntries
                .Include(e => e.Sources)
                .FirstOrDefaultAsync(e => e.ChessResultsId == chessResultsId, ct)
            : Task.FromResult<TournamentDirectoryEntry?>(null);

    /// <summary>
    /// Einen zurueckgezogenen Eintrag wiederbeleben, den eine Quelle in diesem Lauf wieder liefert —
    /// wie <c>DirectorySweepMerge.ApplyRowsAsync</c> es fuer die Turniersuche tut: nicht mehr
    /// zurueckgezogen, Fehlschlagzaehler und -zeitpunkt zurueck, zuletzt gesehen jetzt. Ein aktiver
    /// Eintrag bleibt unberuehrt (sein Zaehler gehoert der Quelle, die ihn fuehrt). Gibt zurueck,
    /// ob etwas wiederbelebt wurde.
    /// </summary>
    public static bool Revive(TournamentDirectoryEntry? entry, DateTime now)
    {
        if (entry?.RemovedAt is null) return false;

        entry.RemovedAt = null;
        entry.MissedSweeps = 0;
        entry.LastMissAt = null;
        entry.LastSeenAt = now;
        entry.UpdatedAt = now;
        return true;
    }

    /// <summary>
    /// Den eigenen, frueher angelegten Eintrag holen (<c>null</c>, wenn es keinen gibt).
    ///
    /// <para><b>Das <c>Include</c> ist keine Bequemlichkeit, es haelt den Bestand ganz.</b> Alle
    /// drei Suchwege hier geben ihren Fund an <see cref="NoteSource"/> weiter, und der entscheidet
    /// anhand von <c>entry.Sources</c>, ob er einen Vermerk AUFFRISCHT oder einen neuen ANLEGT.
    /// Ohne geladene Sammlung ist sie in einem frischen Scope leer — also in jeder Nacht ausser
    /// der ersten, in der ein Eintrag entsteht. Die Folge waere eine zweite Zeile mit derselben
    /// <c>(Kind, ExternalId)</c>, und darauf liegt ein EINDEUTIGER Index: der Durchgang bricht
    /// beim Speichern ab, und zwar der ganze, nicht nur die eine Zeile.</para>
    ///
    /// <para>Dieselbe leere Sammlung laesst ausserdem jedes „habe ich das schon geholt?" mit Nein
    /// antworten — <c>ChessArbiterDirectorySweepService.HasDetail</c> und die gleichnamigen
    /// Pruefungen der uebrigen Quellen lesen genau dieses Feld. Polen haette damit seine 150
    /// Detailseiten JEDE Nacht neu geholt.</para>
    ///
    /// <para>Aufgefallen beim Bau der franzoesischen Quelle, bevor eine der neun betroffenen
    /// Quellen ihre zweite Nacht erlebt hat (auf Dev standen zu dem Zeitpunkt nur Vermerke der
    /// Arten 1 und 2). Lazy Loading ist bewusst nicht eingeschaltet — es waere hier die
    /// bequemere, aber die schlechtere Loesung: eine Abfrage je Eintrag statt einer je
    /// Durchgang.</para>
    /// </summary>
    public static Task<TournamentDirectoryEntry?> FindOwnAsync(
        AppDbContext db, string publicId, CancellationToken ct) =>
        db.TournamentDirectoryEntries
            .Include(e => e.Sources)
            .FirstOrDefaultAsync(e => e.PublicId == publicId, ct);

    /// <summary>
    /// Zieht den eigenen Eintrag zurueck, wenn die Turniersuche dieselbe Veranstaltung inzwischen
    /// unter ihrer Nummer fuehrt. Gibt zurueck, ob etwas zurueckgezogen wurde.
    /// </summary>
    public static bool RetireIfSuperseded(
        TournamentDirectoryEntry? own, TournamentDirectoryEntry match, DateTime now)
    {
        if (own is null || own.Id == match.Id || own.RemovedAt is not null) return false;

        own.RemovedAt = now;
        return true;
    }

    /// <summary>Wie oft eine Quelle einen Eintrag nicht mehr liefern muss, bis er als
    /// zurueckgezogen gilt. Wie bei der Turniersuche zwei — ein einzelner Ausfall der Quelle
    /// (halb geladene Seite, Netzfehler) darf kein Turnier absagen.</summary>
    public const int MissesUntilRetired = 2;

    /// <summary>
    /// Zieht Eintraege zurueck, die eine ZUSATZQUELLE nicht mehr liefert.
    ///
    /// <para>Die Turniersuche macht das seit langem (<c>MissedSweeps</c> in
    /// <see cref="TournamentDirectoryService"/>), die 15 Verbandskalender bisher NICHT: ein Turnier,
    /// das aus dem polnischen oder italienischen Kalender verschwand, blieb bei uns fuer immer
    /// stehen. Ihr Zaehler „zurueckgezogen" bedeutet etwas anderes, naemlich
    /// <see cref="RetireIfSuperseded"/>.</para>
    ///
    /// <para><b>Vier Schranken, und jede hat einen Grund:</b></para>
    /// <list type="number">
    /// <item><b>Nur KUENFTIGE Eintraege.</b> Was vorbei ist, sagt niemand mehr ab, und die Quellen
    /// lassen Vergangenes irgendwann fallen — das ist kein Verschwinden.</item>
    /// <item><b>Nur Eintraege OHNE chess-results-Nummer.</b> Fuehrt die Turniersuche dasselbe
    /// Turnier, entscheidet SIE ueber sein Verschwinden; sie sieht mehr als ein Verbandskalender.</item>
    /// <item><b>Nur Eintraege, deren EINZIGER Herkunftsvermerk diese Quelle ist.</b> Steht ein
    /// Turnier auf zwei Kalendern, ist sein Fehlen auf einem keine Absage.</item>
    /// <item><b>Bremse gegen halbe Laeufe.</b> Bringt ein Lauf nicht mindestens
    /// <see cref="MinSeenPercent"/> Prozent der eigenen Kandidaten wieder, zieht er nichts zurueck; ab
    /// <see cref="MinSeenPercentSlow"/> Prozent zaehlt er aber mit (<see cref="MissesUntilRetiredSlow"/>). Genau dafuer gibt es bei der Turniersuche die MaxRows-Bremse: eine systematische
    /// Luecke (eine von 25 Regionen faellt aus, eine von 12 Monatsseiten) faengt die Karenz von
    /// zwei Laeufen NICHT ab, sie wiederholt sich jede Nacht.</item>
    /// <item><b>Nur bis zum HORIZONT des Laufs.</b> Weiter als der spaeteste wiedergesehene Termin
    /// wird nichts zurueckgezogen — sonst raeumte eine Quelle mit kurzem Vorschau-Fenster alles
    /// dahinter ab.</item>
    /// <item><b>Ein Fehlschlag je Karenzfenster</b> (<see cref="MissCooldown"/>), nicht je Lauf.
    /// Zwei Durchgaenge im Abstand von Minuten sind eine Nacht, nicht zwei.</item>
    /// </list>
    /// </summary>
    /// <param name="deliveredExternalIds">Die Kennungen, die DIESER Lauf geliefert hat.</param>
    /// <returns>Wie viele Eintraege zurueckgezogen wurden.</returns>
    /// <summary>
    /// Welcher Anteil der eigenen Kandidaten wiedergesehen werden muss, damit ein Lauf als
    /// VOLLSTAENDIG gilt (Prozent).
    ///
    /// <para><b>Warum so hoch.</b> Die erste Fassung liess einen Lauf gelten, solange er mehr als
    /// die HAELFTE lieferte — und verglich dabei die Zahl der gelieferten Zeilen mit der Zahl der
    /// eigenen Kandidaten, also zwei verschiedene Mengen. Gemessen auf Dev: Polen hat 620
    /// Kandidaten und verliert an einem gewoehnlichen Tag fuenf, das sind 0,8 Prozent. Bis eine
    /// Halbe-Menge-Bremse anspricht, duerfen 310 Turniere faelschlich verschwinden. Echte Absagen
    /// sind ein Rinnsal; ein Lauf, der mehr als jeden zehnten Eintrag nicht wiederbringt, ist
    /// kaputt und kein Beleg.</para>
    /// </summary>
    public const int MinSeenPercent = 90;

    /// <summary>
    /// Wie lange nach einem gezaehlten Fehlschlag kein weiterer gezaehlt wird.
    ///
    /// <para>Damit zaehlt <see cref="TournamentDirectoryEntry.MissedSweeps"/> endlich NAECHTE und
    /// nicht Laeufe. Siehe <see cref="TournamentDirectoryEntry.LastMissAt"/>.</para>
    /// </summary>
    public static readonly TimeSpan MissCooldown = TimeSpan.FromHours(20);

    /// <summary>
    /// Bringt ein Lauf nur <see cref="MinSeenPercentSlow"/> bis <see cref="MinSeenPercent"/> Prozent wieder,
    /// wird GEZAEHLT, aber erst nach so vielen Naechten in Folge zurueckgezogen.
    ///
    /// <para>Die Bremse allein war eine Falle: verliert eine kleine Quelle auf einmal mehr als jeden zehnten
    /// Eintrag (23 von 30 wiedergesehen, 76 %), bleiben die sieben Verschwundenen im Nenner, der Anteil
    /// erholt sich nie, und die Quelle zieht nie wieder etwas zurueck. Eine Region, die zwei Wochen lang
    /// jede Nacht fehlt, ist dagegen kein Aussetzer mehr — und kommt sie wieder, leben die Eintraege auf.</para>
    /// </summary>
    public const int MissesUntilRetiredSlow = 14;

    /// <summary>Unter diesem Anteil sagt ein Lauf gar nichts, auch nicht auf Dauer (Prozent).</summary>
    public const int MinSeenPercentSlow = 50;

    /// <summary>
    /// Bricht einen Lauf ab, der KEINE einzige Zeile brachte, obwohl die Quelle bei uns kuenftige Turniere fuehrt.
    /// Zurueckgezogen wurde bei einem leeren Lauf nie etwas — aber er galt als gelungen: der niederlaendische
    /// Kalender zog im Dezember 2026 um, die alte Adresse antwortete weiter mit einer leeren Liste, und
    /// niemand merkte es. Eine Quelle ohne kuenftige Eintraege darf leer sein.
    /// </summary>
    /// <exception cref="CrawlerRequestException">Die Quelle ist verdaechtig leer.</exception>
    public static async Task EnsureNotSilentlyEmptyAsync(AppDbContext db, DirectorySourceKind kind, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var known = await db.TournamentDirectoryEntries.CountAsync(
            e => e.RemovedAt == null && e.StartDate > today && e.Sources.Any(s => s.Kind == kind), ct);
        if (known > 0)
            throw new CrawlerRequestException(HttpStatusCode.BadGateway,
                $"Quelle {kind} lieferte keine einzige Zeile, fuehrt hier aber {known} kuenftige Turniere — "
                + "umgezogen, umgebaut oder gesperrt? Es wurde nichts zurueckgezogen.");
    }

    /// <param name="log">
    /// Fuer den Fall, dass die Bremse anspricht. Ohne diesen Eintrag ist eine Quelle, die
    /// dauerhaft halb liefert, NICHT von einer Quelle zu unterscheiden, bei der nichts verschwindet:
    /// beide ziehen nie etwas zurueck, und beide sagen nichts.
    /// </param>
    public static async Task<int> RetireVanishedAsync(AppDbContext db, DirectorySourceKind kind,
        IReadOnlyCollection<string> deliveredExternalIds, DateTime now,
        ILogger? log = null, CancellationToken ct = default)
    {
        // Ein Vergleich der KENNUNGEN, und die Spalte vergleicht MySQL ohne Ruecksicht auf
        // Gross- und Kleinschreibung. Ein Ordinal-Vergleich hier machte aus einer wiedergesehenen
        // Zeile eine verschwundene, sobald eine Quelle die Schreibweise aendert.
        var delivered = deliveredExternalIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (delivered.Count == 0) return 0;

        var today = DateOnly.FromDateTime(now);
        var candidates = await db.TournamentDirectoryEntries
            .Include(e => e.Sources)
            .Where(e => e.RemovedAt == null
                        && e.ChessResultsId == null
                        && (e.EndDate ?? e.StartDate) >= today
                        && e.Sources.Count == 1
                        && e.Sources.Any(s => s.Kind == kind))
            .ToListAsync(ct);
        if (candidates.Count == 0) return 0;

        var seen = candidates.Where(c => delivered.Contains(KeyOf(c, kind))).ToList();
        if (seen.Count == 0)
        {
            log?.LogWarning(
                "Verschwunden-Erkennung {Kind} uebersprungen: der Lauf lieferte {Delivered} Kennungen, "
                + "aber KEINE der {Candidates} eigenen Eintraege — das ist ein kaputter Lauf oder ein "
                + "Schluesselwechsel der Quelle, keine Massenabsage",
                kind, delivered.Count, candidates.Count);
            return 0;
        }

        // Der HORIZONT: bis zu welchem Termin dieser Lauf ueberhaupt etwas geliefert hat. Eine
        // Quelle, die nur die naechsten zwei Monate zeigt, sagt ueber den Herbst nichts — ihre
        // eigenen Eintraege dahinter waeren sonst jede Nacht „verschwunden". Der Horizont stellt
        // sich selbst ein und braucht keine Angabe je Quelle.
        var horizon = seen.Max(c => c.EndDate ?? c.StartDate);
        var relevant = candidates.Where(c => (c.EndDate ?? c.StartDate) <= horizon).ToList();

        // Die Bremse gegen halbe Laeufe — jetzt am Anteil der wiedergesehenen KANDIDATEN gemessen.
        var incomplete = seen.Count * 100 < relevant.Count * MinSeenPercent;
        if (seen.Count * 100 < relevant.Count * MinSeenPercentSlow)
        {
            log?.LogWarning(
                "Verschwunden-Erkennung {Kind} uebersprungen: nur {Seen} von {Relevant} eigenen "
                + "Eintraegen wiedergesehen ({Percent} %, verlangt sind {Required} %) — der Lauf ist "
                + "unvollstaendig. Bleibt das so, zieht diese Quelle NIE etwas zurueck",
                kind, seen.Count, relevant.Count, seen.Count * 100 / Math.Max(1, relevant.Count),
                MinSeenPercent);
            return 0;
        }
        var missesNeeded = incomplete ? MissesUntilRetiredSlow : MissesUntilRetired;

        var retired = 0;
        foreach (var entry in relevant)
        {
            if (delivered.Contains(KeyOf(entry, kind)))
            {
                if (entry.MissedSweeps != 0 || entry.LastMissAt is not null)
                {
                    entry.MissedSweeps = 0;
                    entry.LastMissAt = null;
                    entry.UpdatedAt = now;
                }
                continue;
            }

            // Hoechstens ein Fehlschlag je Karenzfenster. Ohne das zaehlten zwei Durchgaenge
            // desselben Abends als zwei Naechte.
            if (entry.LastMissAt is { } last && now - last < MissCooldown) continue;

            entry.MissedSweeps++;
            entry.LastMissAt = now;
            entry.UpdatedAt = now;
            if (entry.MissedSweeps < missesNeeded) continue;
            entry.RemovedAt = now;
            retired++;
        }

        if (incomplete)
            log?.LogWarning(
                "Verschwunden-Erkennung {Kind}: nur {Seen} von {Relevant} eigenen Eintraegen wiedergesehen "
                + "({Percent} %, verlangt sind {Required} %). Zurueckgezogen wird erst nach {Nights} Naechten in "
                + "Folge; am laengsten fehlt ein Eintrag seit {Longest}, heute zurueckgezogen: {Retired}",
                kind, seen.Count, relevant.Count, seen.Count * 100 / relevant.Count, MinSeenPercent,
                MissesUntilRetiredSlow, relevant.Max(e => e.MissedSweeps), retired);

        if (db.ChangeTracker.HasChanges()) await db.SaveChangesAsync(ct);
        return retired;
    }

    /// <summary>Die Kennung, unter der DIESE Quelle den Eintrag fuehrt.</summary>
    private static string KeyOf(TournamentDirectoryEntry entry, DirectorySourceKind kind) =>
        entry.Sources.First(s => s.Kind == kind).ExternalId;

    /// <summary>Laenge der Spalte <see cref="TournamentDirectorySource.ExternalId"/>.</summary>
    public const int MaxExternalIdLength = 60;

    /// <summary>
    /// Herkunftsvermerk setzen oder auffrischen. Ohne fremde Kennung wird NICHTS vermerkt: ein
    /// Vermerk ohne Kennung liesse sich beim naechsten Durchgang nicht wiedererkennen und legte
    /// jede Nacht eine neue Zeile an.
    /// </summary>
    /// <exception cref="ArgumentException">Die Kennung ist laenger als die Spalte.</exception>
    public static async Task NoteSourceAsync(AppDbContext db, TournamentDirectoryEntry entry,
        DirectorySourceKind kind, string? externalId, string? url, DateTime now,
        CancellationToken ct = default)
    {
        if (externalId is not { Length: > 0 }) return;

        // ABBRUCH mit Klartext statt Abschneiden. Die Kennung ist ein SCHLUESSEL: gekuerzt koennten
        // zwei verschiedene Turniere denselben bekommen und in Liste und Kalender zu einem
        // verschmelzen — der teuerste Fehler dieser Klasse (siehe TournamentNameGrouping).
        // Gehasht waere es noch schlimmer: die Suchen der Quellen vergleichen die ROHE Kennung
        // (`s.ExternalId == slug`), fanden ihren Vermerk also nie wieder und liefen bei jedem
        // Durchgang in den eindeutigen Index.
        //
        // Am 2026-09-09 auf Dev gefunden: Wales und Deutschland fuehren keine Turniernummer, ihre
        // Kennung entsteht aus Termin und Anschrift und ist damit laenger als 60 Zeichen. Beide
        // Quellen scheiterten jede Nacht mit „Data too long for column 'ExternalId'" — bei
        // Deutschland erst nach 283 s hoeflichen Crawlens, das den ganzen Durchgang wegwarf. Die
        // Meldung stand nur als innere Ausnahme eines DbUpdateException im Log.
        if (externalId.Length > MaxExternalIdLength)
            throw new ArgumentException(
                $"Quelle {kind} liefert eine {externalId.Length} Zeichen lange Kennung, die Spalte "
                + $"haelt {MaxExternalIdLength}. Einen KURZSCHLUESSEL vermerken (Hash der Quellen-"
                + "Kennung, wie WcuDirectorySweepService.PublicIdOf) — nicht abschneiden.",
                nameof(externalId));

        var existing = entry.Sources.FirstOrDefault(
            s => s.Kind == kind && s.ExternalId == externalId);
        if (existing is not null)
        {
            existing.LastSeenAt = now;
            RefreshUrl(existing, url);
            return;
        }

        // UMHAENGEN, wenn die Kennung schon an einem ANDEREN Eintrag haengt. Der eindeutige Index
        // liegt auf (Kind, ExternalId) und gilt damit ueber den ganzen Bestand — die Suche oben
        // sieht aber nur die Vermerke DIESES Eintrags. Aendert sich die Zuordnung einer Quelle
        // (ihr Turnier wird jetzt einem chess-results-Eintrag zugeordnet statt dem eigenen), legte
        // der Lauf einen zweiten Vermerk an und starb an „Duplicate entry".
        //
        // Am 2026-09-09 auf Dev an DREI Quellen gleichzeitig aufgetreten (Ungarn, Tschechien,
        // Ankuendigungskalender), ausgeloest von ueber 400 neuen Eintraegen aus den am selben Tag
        // reparierten Quellen: die Namens-/Terminvergleiche landeten seither auf anderen Eintraegen.
        //
        // Umhaengen statt Verwerfen, weil der Vermerk sagt „diese Quelle kennt das Turnier unter
        // X" — gehoert das Turnier jetzt zu einem anderen Eintrag, gehoert der Vermerk mit dorthin.
        // Ueber die NAVIGATION, nicht ueber den Fremdschluessel: bei einem neu angelegten Eintrag
        // ist die Id noch 0, EF setzt sie beim Speichern selbst.
        var elsewhere = await db.TournamentDirectorySources
            .FirstOrDefaultAsync(s => s.Kind == kind && s.ExternalId == externalId, ct);
        if (elsewhere is not null)
        {
            elsewhere.LastSeenAt = now;
            RefreshUrl(elsewhere, url);
            entry.Sources.Add(elsewhere);
            return;
        }

        entry.Sources.Add(new TournamentDirectorySource
        {
            Kind = kind,
            ExternalId = externalId,
            Url = Truncate(url, 500),
            FirstSeenAt = now,
            LastSeenAt = now,
        });
    }

    /// <summary>
    /// Die Adresse nachtragen, wenn keine da ist — und die toten Seiten des umgezogenen niederlaendischen
    /// Kalenders ersetzen (schaakbond.nl/event/… antwortet seit Dezember 2026 mit 404). Sonst bleibt die
    /// vorhandene: Quellen legen dort eigene Detailadressen ab.
    /// </summary>
    private static void RefreshUrl(TournamentDirectorySource note, string? url)
    {
        if (url is not { Length: > 0 }) return;
        if (note.Url is null || note.Url.StartsWith("https://schaakbond.nl/event/", StringComparison.OrdinalIgnoreCase))
            note.Url = Truncate(url, 500);
    }

    /// <summary>
    /// Uebertraegt einen Wert NUR, wenn beim Eintrag noch keiner steht.
    ///
    /// <para>Die Regel fuer alle Zusatzquellen: chess-results ist der gepflegte Bestand, eine
    /// Zusatzquelle fuellt Luecken. Sie darf einen vorhandenen Wert nicht ersetzen — sonst
    /// entscheidet die Reihenfolge der naechtlichen Durchgaenge darueber, welche Angabe gilt.</para>
    /// </summary>
    public static bool FillIfEmpty(string? incoming, ref string? target, int max)
    {
        if (incoming is not { Length: > 0 } || target is { Length: > 0 }) return false;
        target = Truncate(incoming, max);
        return true;
    }

    /// <summary>Dasselbe fuer Zahlen: 0 und <c>null</c> gelten als „noch nichts".</summary>
    public static bool FillIfEmpty(int? incoming, ref int? target)
    {
        if (incoming is not > 0 || target is > 0) return false;
        target = incoming;
        return true;
    }

    /// <summary>
    /// Publikum und Format aus dem Namen ableiten — dieselbe Ableitung wie im chess-results-Sweep.
    /// Die Turnierart (<see cref="TournamentKind"/>) bleibt bewusst unberuehrt: keine der
    /// Zusatzquellen sagt etwas darueber, und Raten waere schlechter als Schweigen.
    ///
    /// <para>Setzt auch Basisname und Gruppenschluessel neu
    /// (<see cref="DirectoryKeys.ApplyGrouping"/>), deshalb erst NACH Name, Termin und
    /// Ort aufrufen. Vorher pflegten nur chess-results und FIDE den Schluessel: ein Verbandseintrag
    /// (ebenso ein eigener Eintrag aus dem Ankuendigungskalender, <see cref="TournamentCalendarSweepService"/>)
    /// stand bis zum naechsten API-Neustart ungruppiert und danach mit einem Schluessel aus dem
    /// damaligen Termin/Ort, den spaetere Laeufe nicht mehr nachzogen
    /// (<see cref="TournamentGroupingBackfillService"/> fuellte damals nur leere; seit 2026-10-11
    /// gleicht er jeden Schluessel ab, auch weil dieser seitdem den VERORTETEN Ort liest — und die
    /// Verortung laeuft bei den Quellen erst NACH diesem Aufruf).</para>
    /// </summary>
    public static void ApplyClassification(TournamentDirectoryEntry entry)
    {
        entry.AgeGroups = TournamentClassifier.AgeGroupsOf(entry.Name);
        entry.Gender = TournamentClassifier.GenderOf(entry.Name);
        entry.IsLeague = TournamentClassifier.LooksLikeLeague(
            entry.Name, entry.Kind, entry.StartDate, entry.EndDate);
        DirectoryKeys.ApplyGrouping(entry);
    }

    /// <summary>Dieselbe Kuerzung wie <see cref="DirectoryText.Truncate"/> — hier fuer die
    /// vielen Aufrufer der Zusatzquellen erhalten.</summary>
    [return: System.Diagnostics.CodeAnalysis.NotNullIfNotNull(nameof(value))]
    public static string? Truncate(string? value, int max) => DirectoryText.Truncate(value, max);
}
