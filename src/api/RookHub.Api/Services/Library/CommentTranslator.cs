using System.Text;
using System.Text.Json;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Services.Library;

/// <summary>Wofuer eine Uebersetzung laeuft — bestimmt Auftrag, Pruefungen und die Log-Meldungen.</summary>
public enum TranslationSubject
{
    /// <summary>Die Anmerkungen einer Partie (<see cref="CommentTranslationService"/>). Verhalten und
    /// Log-Meldungen sind die von vor dem Umbau (Kibana/log-watcher haengen an den Vorlagen) — seit 0.551.1 plus die
    /// Anfuehrungszeichen-Regel im Auftrag und die Pruefung auf ein abgeschnittenes Zitat.</summary>
    Game,
    /// <summary>Die Texte EINER Kurs-Linie (<see cref="CourseTranslationService"/>): Zug-Kommentare,
    /// Einleitung, Titel und ggf. Kapitelname, Schluessel nach <see cref="CourseTextSlots"/>.</summary>
    CourseLine,
    /// <summary>Alle Kapitelnamen EINES Kurses in einer Fuhre — damit dasselbe Kapitel ueberall gleich heisst.</summary>
    CourseChapters,
    /// <summary>Text-Bloecke eines E-BOOKS (0.876.0, <c>EbookTranslationService</c>): Absatz, Ueberschrift, Listenpunkt oder
    /// Tabellenzelle je Eintrag, Formatierung und Schachnotation als Platzhalter <c>&lt;tN&gt;</c>. Jeder Eintrag muss
    /// beantwortet sein; Laenge und Sprache werden geprueft wie bei Kurs-Linien; die Figurenbuchstaben bleiben, wie sie sind
    /// (Notation wird in einem Buch nie uebersetzt).</summary>
    EbookText,
}

/// <summary>
/// Der ankerunabhaengige Kern jeder Kommentar-Uebersetzung: <c>(Schluessel, Text)</c>-Liste plus Quell- und
/// Zielsprache hinein, <c>Schluessel → Uebersetzung</c> heraus — oder <c>null</c> = Fehlschlag, der
/// Aufrufer schreibt NICHTS.
///
/// <para>Herausgeloest aus <see cref="CommentTranslationService"/> (0.547.0), damit Partien und Kurse
/// dieselben Regeln teilen: Fuhren von hoechstens <see cref="ChunkChars"/> Zeichen, der Auftrag mit den
/// Figurenbuchstaben, <see cref="PieceLetters.Convert"/> auf das Ergebnis, die Laengenpruefung
/// (<see cref="MinLengthShare"/>) und die Sprachpruefung (<see cref="CommentLanguage"/>). Er schreibt nichts
/// in die Datenbank und kennt keinen Anker.</para>
///
/// <para><b>Unterschiede je <see cref="TranslationSubject"/>:</b> Bei Partien bleibt alles, wie es war. Bei
/// Kursen (1) zaehlen fuer Laenge und Sprache nur die PROSA-Schluessel (<see cref="CourseTextSlots.IsProse"/>),
/// und die Laenge erst ab <see cref="MinProseCharsForLengthCheck"/> Zeichen — „Stark!" fuer „Excellent!" sind
/// 60 % und trotzdem richtig; (2) muss JEDE Fuhre JEDEN Schluessel beantworten, sonst ist es ein Fehlschlag —
/// ein Kurs wird inkrementell uebersetzt, der naechste Lauf holt die Linie nach; (3) der Auftrag nennt die
/// Regeln fuer Partie-Zitate, Namen und Ueberschriften; (4) ist die Quellsprache unbekannt (<c>und</c>), heisst
/// es „from the language it is written in", und die Figurenbuchstaben bleiben, wie sie sind. KAPITELNAMEN
/// (<see cref="TranslationSubject.CourseChapters"/>) bekommen weder Laengen- noch Sprachpruefung — lauter kurze
/// Ueberschriften voller Namen; „jeder Eintrag beantwortet" gilt auch fuer sie.</para>
/// </summary>
public sealed class CommentTranslator
{
    /// <summary>So viel von der Quelllaenge muss eine Uebersetzung mindestens haben. Deutsch ist
    /// eher laenger als Englisch — liegt das Ergebnis deutlich darunter, fehlt Text.</summary>
    public const double MinLengthShare = 0.7;

    /// <summary>So viele Zeichen gehen hoechstens in EINE Fuhre. Grosszuegig, weil die Einheitlichkeit
    /// der Begriffe an der gemeinsamen Fuhre haengt; die Antwort ist etwa so lang wie die Vorlage.</summary>
    public const int ChunkChars = 8000;

    /// <summary>Kurs-Linien: unter so vielen Zeichen Prosa wird die Laenge nicht geprueft — kurze Saetze
    /// schwanken zwischen den Sprachen zu stark, als dass 70 % etwas aussagten.</summary>
    public const int MinProseCharsForLengthCheck = 150;

    /// <summary>So oft geht dieselbe Fuhre hoechstens ans Modell — der zweite Versuch nur fuer ein abgeschnittenes Zitat
    /// oder fehlende Eintraege (die Spur desselben Fehlers, siehe <see cref="EndsInsideQuote"/>).</summary>
    public const int MaxAttemptsPerChunk = 2;

    private readonly IClaudeJsonClient _llm;
    private readonly ILogger _logger;

    /// <param name="logger">Der Logger des AUFRUFERS — damit die Kategorie bleibt, unter der die
    /// Meldungen bisher standen (<c>CommentTranslationService</c>).</param>
    public CommentTranslator(IClaudeJsonClient llm, ILogger logger)
    {
        _llm = llm;
        _logger = logger;
    }

    /// <summary>Ein Text-Modell ist konfiguriert (eigene Hardware oder <c>Anthropic:TextApiKey</c>).</summary>
    public bool IsAvailable => _llm.IsConfigured;

    /// <summary>Das Modell antwortet gerade nicht (<see cref="IClaudeJsonClient.IsUnreachable"/>).</summary>
    public bool IsUnreachable => _llm.IsUnreachable;

    /// <summary>Womit uebersetzt wird — gehoert an den gespeicherten Satz.</summary>
    public string ModelName => _llm.TranslationModel;

    /// <summary>
    /// Uebersetzt <paramref name="items"/> von <paramref name="from"/> nach <paramref name="to"/>.
    /// </summary>
    /// <param name="subjectId">Wofuer (Partie, Linie, Kurs) — nur fuer die Log-Meldungen.</param>
    /// <returns><c>null</c> = Fehlschlag (abgebrochen, zu kurz, falsche Sprache) — nichts schreiben. Leer =
    /// das Modell hat nichts Brauchbares geliefert (bei Partien wie bisher kein Fehlschlag, sondern „nichts").</returns>
    public async Task<Dictionary<int, string>?> TranslateAsync(IReadOnlyList<(int Key, string Text)> items,
        string? from, string to, TranslationSubject subject, int? subjectId, CancellationToken ct = default)
    {
        var translated = new Dictionary<int, string>();
        if (items.Count == 0) return translated;
        var strict = subject != TranslationSubject.Game;

        foreach (var chunk in Chunks(items))
        {
            var sourceByKey = chunk.ToDictionary(c => c.Key, c => c.Text);
            List<(int Ply, string Text)>? accepted = null;
            // EIN zweiter Versuch, aber nur fuer die beiden Folgen des Anfuehrungszeichen-Fehlers (unten): das Modell
            // streut, derselbe Auftrag geht beim zweiten Mal oft glatt (Linie 54177: einer von zwei Versuchen). Ein
            // abgebrochener Aufruf, zu wenig Text und die falsche Sprache werden NICHT wiederholt.
            for (var attempt = 1; accepted is null; attempt++)
            {
                var last = attempt >= MaxAttemptsPerChunk;
                var json = await _llm.TranslateCommentsJsonAsync(SystemPrompt(from, to, subject), UserPrompt(chunk), ct);
                if (json is null)
                {
                    LogAborted(subject, subjectId, to);
                    return null;   // lieber gar kein Satz als ein halber
                }
                // Was nicht gefragt war, wird nie uebernommen — auch bei Partien (A6-022): ein erfundener Halbzug
                // landete sonst im Satz und zaehlte in die Laengenpruefung.
                var asked = chunk.Select(c => c.Key).ToHashSet();
                var parsed = Parse(json).Where(p => asked.Contains(p.Ply)).ToList();
                if (strict)
                {
                    // Kurse: eine Fuhre, die nicht JEDEN Schluessel beantwortet, ist ein Fehlschlag. Bei Partien
                    // bleiben fehlende erlaubt (die Laengenpruefung faengt den Rest).
                    var answered = parsed.Select(p => p.Ply).ToHashSet();
                    if (!asked.All(answered.Contains))
                    {
                        if (!last) continue;
                        LogIncomplete(subject, subjectId, to, answered.Count, asked.Count);
                        return null;
                    }
                }
                // ABGESCHNITTEN AN EINEM ANFUEHRUNGSZEICHEN? Das Modell oeffnet ein deutsches Zitat richtig mit „,
                // schliesst es aber mit dem geraden " — und das beendet in der JSON-Antwort den STRING. Die Grammatik
                // laesst danach nur noch das Schliessen der Antwort zu: der Text endet mitten im Zitat, und alle
                // Eintraege dahinter fehlen. Am 2026-09-27 auf Prod gemessen: jede fuenfte Kurs-Linie verworfen,
                // 308 von 57 079 Bibliothekstexten mitten im Zitat abgeschnitten gespeichert (Linie 54177 scheiterte
                // dreimal an derselben Stelle). Bei Partien fiel das nur auf, wenn die Laenge litt. Geprueft wird
                // deshalb JEDER Eintrag: offenes Zitat im Ergebnis, das die Vorlage nicht hat = Fehlschlag.
                // Die Gegenprobe an der Vorlage zaehlt AUCH gerade Anfuehrungszeichen (' und ") und ‘…’: beginnt ein Zitat
                // in einem Zugkommentar und endet erst in einem spaeteren, setzt das Modell zu Recht ein offenes » — das
                // hielt die alte Gegenprobe (nur typografische Zeichen) fuer den Abschneide-Fehler (Dez. 2026: 48 Linien).
                var cut = parsed.FindIndex(p => sourceByKey.TryGetValue(p.Ply, out var src)
                                                && EndsInsideQuote(p.Text) && !SourceHasOpenQuote(src));
                if (cut >= 0)
                {
                    if (!last) continue;
                    LogCutAtQuote(subject, subjectId, to, parsed[cut].Ply);
                    return null;
                }
                accepted = parsed;
            }
            foreach (var (ply, text) in accepted)
                // Die Figurenbuchstaben stehen zwar im Auftrag, aber welcher Buchstabe zu welcher
                // Figur gehoert, ist nichts, was ein Modell entscheiden muss — siehe PieceLetters.
                // Unbekannte Quelle („und") → Convert laesst den Text, wie er ist.
                translated[ply] = subject == TranslationSubject.EbookText ? text : PieceLetters.Convert(text, from, to);
        }
        if (translated.Count == 0) return translated;

        // Welche Schluessel fuer Laenge und Sprache zaehlen: bei Partien alle (gefragten), bei Kursen nur die Prosa.
        bool Counts(int key) => subject switch
        {
            TranslationSubject.Game => true,
            TranslationSubject.CourseLine => CourseTextSlots.IsProse(key),
            TranslationSubject.EbookText => true,
            _ => false,   // Kapitelnamen: lauter Ueberschriften
        };

        // DIE LAENGE PRUEFEN, bevor irgendetwas gespeichert wird. Am 2026-09-11 an echten Partien
        // erlebt: ein sparsameres Modell lieferte 18 bis 53 Prozent der Quelllaenge — Saetze mitten
        // im Absatz abgeschnitten, und zwar lautlos. Struktur und Zuege stimmten dabei, es fehlte
        // nur Prosa, und genau die ist die Lehre der Partie.
        //
        // Die Grenze liegt bei 70 Prozent und nicht hoeher, weil manche Quell-Saetze selbst noch
        // zweisprachig sind: dort wirft die Uebersetzung die doppelte Haelfte zu Recht weg
        // (gemessen 53 bis 55 Prozent). Lieber ein paar Faelle von Hand nachsehen als stumme
        // Luecken im Bestand.
        var quellLaenge = items.Where(i => Counts(i.Key)).Sum(i => i.Text.Length);
        var zielLaenge = translated.Where(t => Counts(t.Key)).Sum(t => t.Value.Length);
        var minimum = subject == TranslationSubject.Game ? 1 : MinProseCharsForLengthCheck;
        if (quellLaenge >= minimum && zielLaenge < quellLaenge * MinLengthShare)
        {
            LogTooShort(subject, subjectId, to, zielLaenge * 100 / quellLaenge);
            return null;
        }

        // IST ES UEBERHAUPT DIE ZIELSPRACHE? Ist die Quelle mehrsprachig — und im Rohbestand ist sie
        // das oft: eine franzoesische Anmerkung mit englischen Einschueben —, laesst ein Modell gern
        // ganze Absaetze stehen, wie sie waren. Die Laengenpruefung sieht davon nichts: der Text IST
        // ja da. Gemessen 2026-09-26 an Partie 129683: halb franzoesisch, halb englisch zurueck.
        // Geprueft wird nur, wenn wir die Zielsprache an Funktionswoertern erkennen koennen, und es
        // muss die BESTE Erklaerung fuer den Text sein — sonst reicht ein deutscher Halbsatz in einem
        // franzoesischen Absatz.
        //
        // KAPITELNAMEN pruefen wir NICHT: sie sind kurz und voller Namen, und der Auftrag sagt ausdruecklich,
        // Namen ohne uebliche Form zu behalten. Eine Liste deutscher Ueberschriften mit englischen Eroeffnungsnamen
        // („The Najdorf: the main line") liest sich sonst als englisch — und das Kapitel bliebe fuer immer offen.
        if (subject != TranslationSubject.CourseChapters && CommentLanguage.MarkersOf(to).Length > 0)
        {
            var geprueft = translated.Where(t => Counts(t.Key)).Select(t => t.Value);
            // Ohne Schachnotation und erst ab ein paar echten Woertern: die deutschen Figurenbuchstaben („De2", „Le7")
            // lasen sich sonst als Funktionswoerter anderer Sprachen (CommentLanguage.DetectProse).
            var erkannt = CommentLanguage.DetectProse(string.Join(" ", geprueft));
            if (erkannt is not null && !string.Equals(erkannt.Split(',')[0], to, StringComparison.Ordinal))
            {
                LogWrongLanguage(subject, subjectId, to, erkannt);
                return null;
            }
        }

        return translated;
    }

    // ── Log-Meldungen: je Gegenstand eine FESTE Vorlage (die der Partien woertlich wie vor dem Umbau) ──

    private void LogAborted(TranslationSubject subject, int? id, string to)
    {
        switch (subject)
        {
            case TranslationSubject.Game:
                _logger.LogWarning("Uebersetzung der Partie {Id} nach {Lang} abgebrochen.", id, to);
                break;
            case TranslationSubject.CourseLine:
                _logger.LogWarning("Uebersetzung der Kurs-Linie {Id} nach {Lang} abgebrochen.", id, to);
                break;
            case TranslationSubject.EbookText:
                _logger.LogInformation("Uebersetzung von Text aus E-Book {Id} nach {Lang} abgebrochen.", id, to);
                break;
            default:
                _logger.LogWarning("Uebersetzung der Kapitelnamen von Kurs {Id} nach {Lang} abgebrochen.", id, to);
                break;
        }
    }

    private void LogIncomplete(TranslationSubject subject, int? id, string to, int got, int asked)
    {
        if (subject == TranslationSubject.CourseLine)
            _logger.LogWarning(
                "Uebersetzung der Kurs-Linie {Id} nach {Lang} verworfen: {Got} von {Asked} Texten beantwortet.",
                id, to, got, asked);
        else if (subject == TranslationSubject.EbookText)
            _logger.LogInformation(
                "Uebersetzung von Text aus E-Book {Id} nach {Lang} verworfen: {Got} von {Asked} Texten beantwortet.",
                id, to, got, asked);
        else
            _logger.LogWarning(
                "Uebersetzung der Kapitelnamen von Kurs {Id} nach {Lang} verworfen: {Got} von {Asked} Texten beantwortet.",
                id, to, got, asked);
    }

    private void LogTooShort(TranslationSubject subject, int? id, string to, int share)
    {
        if (subject == TranslationSubject.Game)
            _logger.LogWarning(
                "Uebersetzung der Partie {Id} nach {Lang} verworfen: {Anteil} % der Quelllaenge — es fehlt Text.",
                id, to, share);
        else if (subject == TranslationSubject.EbookText)
            _logger.LogInformation(
                "Uebersetzung von Text aus E-Book {Id} nach {Lang} verworfen: {Anteil} % der Quelllaenge — es fehlt Text.",
                id, to, share);
        else
            _logger.LogWarning(
                "Uebersetzung der Kurs-Linie {Id} nach {Lang} verworfen: {Anteil} % der Quelllaenge — es fehlt Text.",
                id, to, share);
    }

    private void LogCutAtQuote(TranslationSubject subject, int? id, string to, int ply)
    {
        if (subject == TranslationSubject.Game)
            _logger.LogWarning(
                "Uebersetzung der Partie {Id} nach {Lang} verworfen: Text {Ply} endet in einem offenen Zitat.",
                id, to, ply);
        else if (subject == TranslationSubject.EbookText)
            _logger.LogInformation(
                "Uebersetzung von Text aus E-Book {Id} nach {Lang} verworfen: Text {Ply} endet in einem offenen Zitat.",
                id, to, ply);
        else
            _logger.LogWarning(
                "Uebersetzung der Kurs-Linie {Id} nach {Lang} verworfen: Text {Ply} endet in einem offenen Zitat.",
                id, to, ply);
    }

    /// <summary>
    /// Steht der Text am Ende MITTEN in einem typografischen Zitat? Das ist die Spur des Fehlers, bei dem das
    /// Modell ein Zitat mit dem geraden " schliesst und damit den JSON-String beendet (siehe <see cref="TranslateAsync"/>).
    /// Drei Formen, je die der Sprachen, in die wir uebersetzen: deutsch „…“ (auch mit ” oder " geschlossen),
    /// Guillemets «…»/»…« (ungerade Zahl = eines offen) und englisch “…” — letztere nur, wenn kein „ im Text steht,
    /// denn im Deutschen IST “ das schliessende Zeichen.
    /// </summary>
    internal static bool EndsInsideQuote(string text)
    {
        if (string.IsNullOrEmpty(text)) return false;
        var low = text.LastIndexOf('„');
        if (low >= 0 && text.IndexOfAny(['“', '”', '"'], low + 1) < 0) return true;
        if ((text.Count(c => c == '«') + text.Count(c => c == '»')) % 2 == 1) return true;
        if (low < 0)
        {
            var open = text.LastIndexOf('“');
            if (open >= 0 && text.IndexOfAny(['”', '"'], open + 1) < 0) return true;
        }
        return false;
    }

    /// <summary>
    /// Laesst die VORLAGE selbst ein Zitat offen (oder schliesst eines, das vorher begann)? Dann darf es die Uebersetzung
    /// auch — das Zitat laeuft ueber mehrere Zugkommentare. Neben <see cref="EndsInsideQuote"/> zaehlt das gerade
    /// Zeichen " (ungerade Zahl = eines offen), typografische “…” ohne Gegenstueck und einfache ' ‘ ’ — die aber nur als
    /// Anfuehrungszeichen, nicht als Apostroph: zwischen zwei Buchstaben („don't", „Dvoretsky’s") und ein „s'" ohne
    /// offenes Zitat („players'") zaehlen nicht.
    /// </summary>
    internal static bool SourceHasOpenQuote(string text)
    {
        if (string.IsNullOrEmpty(text)) return false;
        if (EndsInsideQuote(text)) return true;
        if (text.Count(c => c == '"') % 2 == 1) return true;
        var hasLow = text.Contains('„');
        // „…“ (deutsch): „ oeffnet, “ oder ” schliesst; sonst “ oeffnet und ” schliesst.
        var opens = hasLow ? text.Count(c => c == '„') : text.Count(c => c == '“');
        var closes = hasLow ? text.Count(c => c is '“' or '”') : text.Count(c => c == '”');
        if (opens != closes) return true;
        return SingleQuotesUnbalanced(text);
    }

    /// <summary>Einfache Anfuehrungszeichen (' ‘ ’) nach ihrer Stellung: vor einem Wort oeffnend, nach einem Wort oder
    /// Satzzeichen schliessend, zwischen zwei Buchstaben ein Apostroph. Unausgeglichen = ein offenes oder ein
    /// schliessendes ohne Gegenstueck.</summary>
    private static bool SingleQuotesUnbalanced(string text)
    {
        var open = 0;
        var strayClose = 0;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c is not ('\'' or '‘' or '’')) continue;
            var before = i > 0 ? text[i - 1] : ' ';
            var after = i + 1 < text.Length ? text[i + 1] : ' ';
            var wordBefore = char.IsLetterOrDigit(before);
            var wordAfter = char.IsLetterOrDigit(after);
            if (wordBefore && wordAfter) continue;                      // don't, Dvoretsky’s, I'll
            var gapBefore = char.IsWhiteSpace(before) || before is '(' or '[' or ':' or '—' or '–' or '"' or '“' or '„' or '«' or '»';
            if (gapBefore)
            {
                if (wordAfter || char.IsPunctuation(after)) open++;    // 'Black plays …
                continue;                                                // allein stehend
            }
            if (open > 0) open--;
            else if (before is not ('s' or 'S')) strayClose++;           // players' = Apostroph
        }
        return open > 0 || strayClose > 0;
    }

    private void LogWrongLanguage(TranslationSubject subject, int? id, string to, string detected)
    {
        if (subject == TranslationSubject.Game)
            _logger.LogWarning("Uebersetzung der Partie {Id} nach {Lang} verworfen: liest sich als {Erkannt}.",
                id, to, detected);
        else if (subject == TranslationSubject.EbookText)
            _logger.LogInformation("Uebersetzung von Text aus E-Book {Id} nach {Lang} verworfen: liest sich als {Erkannt}.",
                id, to, detected);
        else
            _logger.LogWarning("Uebersetzung der Kurs-Linie {Id} nach {Lang} verworfen: liest sich als {Erkannt}.",
                id, to, detected);
    }

    // ── Fuhren, Auftrag, Antwort ────────────────────────────────────────────────────────────────

    private static IEnumerable<List<(int Key, string Text)>> Chunks(IReadOnlyList<(int Key, string Text)> items)
    {
        var current = new List<(int Key, string Text)>();
        var size = 0;
        foreach (var t in items)
        {
            if (current.Count > 0 && size + t.Text.Length > ChunkChars)
            {
                yield return current;
                current = [];
                size = 0;
            }
            current.Add(t);
            size += t.Text.Length;
        }
        if (current.Count > 0) yield return current;
    }

    /// <summary>Der Auftrag. Fuer Partien der bisherige plus (seit 0.551.1) die Regel zu den Anfuehrungszeichen
    /// (die Tests der Partie-Uebersetzung pruefen ihn mit); fuer Kurse kommen die Kurs-Regeln dazu.</summary>
    internal static string SystemPrompt(string? from, string to, TranslationSubject subject)
    {
        if (subject == TranslationSubject.EbookText) return EbookPrompt(from, to);
        // Partien: wie vor dem Umbau (auch bei „und"), dazu die Anfuehrungszeichen-Regel. Kurse: eine unbekannte
        // Quelle wird nicht als Sprachkuerzel behauptet.
        var source = subject == TranslationSubject.Game || IsKnown(from)
            ? $"from {from} "
            : "from the language it is written in ";
        var head = $"""
            You translate chess annotations {source}to {to}.

            Rules:
            - Translate ONLY the prose. Leave every move, evaluation symbol and coordinate exactly as it
              is ({FigurineNote(to)}). Never add, remove or reorder moves.
            - Keep the author's voice: an annotation is a person explaining a game, not a report.
            - Do not explain, summarise or improve. If a sentence is wrong, it stays wrong.
            - Keep one entry per input entry, with the same ply number.
            - Quotation marks: inside a text use ONLY {QuoteNote(to)}. Never write „ or “ or ”,
              and never the straight double quote character.{AddressNote(to)}
            """;
        return subject switch
        {
            TranslationSubject.Game => head,
            TranslationSubject.CourseLine => head + "\n" + CourseRules + $"""

                - The entries belong to ONE line of a chess course. Entry {CourseTextSlots.Title} is the line's title and
                  entry {CourseTextSlots.Chapter} its chapter name: these are headings — translate them as short headings.
                  Entries {CourseTextSlots.Comment} and {CourseTextSlots.Intro} introduce the line; the others comment on the move with that ply number.
                """,
            _ => head + "\n" + CourseRules + """

                - Every entry is the name of one chapter of the same chess course — a heading. Translate each as a
                  short heading and name the same thing the same way in every entry.
                """,
        };
    }

    /// <summary>
    /// Der Auftrag fuer Buchtext (0.876.0). Anders als bei Anmerkungen ist hier fast alles Prosa, und die Notation steckt
    /// schon als Platzhalter weg (<c>EbookTextSegmenter</c>) — die Regel zu Zuegen bleibt trotzdem drin fuer das, was der
    /// Zerleger nicht als Notation erkennt. Figurenbuchstaben werden NIE umgesetzt (Wunsch: Notation bleibt, wie sie im Buch steht).
    /// </summary>
    private static string EbookPrompt(string? from, string to)
    {
        var source = IsKnown(from) ? $"from {LanguageName(from!)} " : "from the language it is written in ";
        var target = LanguageName(to);
        return $"""
            You translate the text of a chess book {source}to {target}. Every entry is one paragraph, heading, list item or
            table cell of the book, in reading order.

            Rules:
            - Translate the prose completely and naturally, the way a published {target} chess book is written. Keep the
              author's voice. Do not explain, summarise, shorten or add anything.
            - Markers like <t1>, </t1> and <t2/> stand for formatting, chess moves, diagrams and symbols. Copy every marker
              exactly once and unchanged into the translation, keep a pair <tN> … </tN> around the words it marks, and never
              invent a marker.
            - Leave every chess move, move number, piece letter or piece symbol, evaluation symbol (± ∓ ⩲ ⩱ = ∞ !? ?! !! ??),
              coordinate, FEN and result exactly as written.
            - Player names stay exactly as written. Book titles, tournaments, places and opening names: use the customary
              {target} form if there is one.
            - Keep one entry per input entry, with the same ply number.
            - Quotation marks: inside a text use ONLY {QuoteNote(to)}. Never write „ or “ or ”,
              and never the straight double quote character.
            """;
    }

    /// <summary>„German“ fuer <c>de</c> — der Name der Sprache, wie ihn das Modell am sichersten versteht.</summary>
    internal static string LanguageName(string code)
    {
        try { return System.Globalization.CultureInfo.GetCultureInfo(code).EnglishName; }
        catch (System.Globalization.CultureNotFoundException) { return code; }
    }

    private const string CourseRules = """
        - Game references ("Carlsen - Anand, Chennai 2013"), player names and opening names: use the form that
          is customary in the target language (keep a name as it is when there is no customary form).
        """;

    /// <summary>Eine Quellsprache, mit der sich etwas anfangen laesst — „und" heisst „nicht bestimmbar".</summary>
    private static bool IsKnown(string? lang) =>
        !string.IsNullOrWhiteSpace(lang) && !string.Equals(lang, "und", StringComparison.OrdinalIgnoreCase);

    /// <summary>Die Figurenbuchstaben sind sprachabhaengig — und das ist der Punkt, an dem eine
    /// woertliche Uebersetzung die Zuege unlesbar machen wuerde.</summary>
    /// <summary>
    /// Welche Anfuehrungszeichen das Modell benutzen soll — bewusst KEINE, die es mit dem geraden " verwechselt.
    /// Mit „…“ im Auftrag schloss Qwen das Zitat trotzdem mit dem geraden Zeichen, und das beendet den JSON-String
    /// (an vier Prod-Linien 0 von 4 Versuchen glatt); mit »…« waren es 8 von 8 (2026-09-27). Deutsch bekommt die
    /// Buch-Form »…«, Englisch einfache Zeichen ‘…’ (ein gerades ' ist fuer JSON harmlos), der Rest «…».
    /// </summary>
    private static string QuoteNote(string to) => to switch
    {
        "de" => "the guillemets » and « (German: »like this«)",
        "en" => "the single quotation marks ‘ and ’ (‘like this’)",
        _ => "the guillemets « and » («like this»)",
    };

    /// <summary>
    /// Wie der Leser angesprochen wird. Deutsch: „du" (Wunsch 2026-09-27). Ohne die Regel siezte Qwen fast immer — an acht
    /// Prod-Kurslinien 22-mal „Sie" gegen einmal „du", mit ihr 0 gegen 18, auch in Aufforderungen („Finde den Weg",
    /// „geh zurück und lies"). Andere Sprachen bekommen (noch) keine Vorgabe; eine neue Zeile hier aendert nur den Auftrag
    /// der jeweiligen Zielsprache.
    /// </summary>
    private static string AddressNote(string to) => to switch
    {
        "de" => "\n- Address the reader informally with du (du, dich, dir, dein, ihr for several readers) — never with the formal Sie, Ihnen, Ihr.",
        _ => "",
    };

    private static string FigurineNote(string to) => to switch
    {
        "de" => "German piece letters: K D T L S",
        "fr" => "French piece letters: R D T F C",
        "es" => "Spanish piece letters: R D T A C",
        "it" => "Italian piece letters: R D T A C",
        "nl" => "Dutch piece letters: K D T L P",
        "hu" => "Hungarian piece letters: K V B F H",
        "hr" => "Croatian piece letters: K D T L S",
        _ => "English piece letters: K Q R B N",
    };

    internal static string UserPrompt(List<(int Key, string Text)> chunk)
    {
        var sb = new StringBuilder();
        sb.AppendLine("{\"items\":[");
        for (var i = 0; i < chunk.Count; i++)
        {
            sb.Append("  {\"ply\":").Append(chunk[i].Key).Append(",\"text\":")
              .Append(JsonSerializer.Serialize(Utf16Text.ReplaceLoneSurrogates(chunk[i].Text))).Append('}');
            sb.AppendLine(i + 1 < chunk.Count ? "," : "");
        }
        sb.AppendLine("]}");
        return sb.ToString();
    }

    internal static List<(int Ply, string Text)> Parse(string json)
    {
        List<(int, string)> result = [];
        try
        {
            // Einzelne Surrogate als Escape (\udc4b ohne obere Hälfte, Buch-Übersetzung 911) erst reparieren: Parse lässt
            // sie durch, GetString wirft dann eine InvalidOperationException — die riss vorher den ganzen Buchlauf mit.
            using var doc = JsonDocument.Parse(Utf16Text.SanitizeJsonEscapes(json));
            if (!doc.RootElement.TryGetProperty("items", out var items)) return result;
            foreach (var item in items.EnumerateArray())
            {
                if (!item.TryGetProperty("ply", out var ply) || !item.TryGetProperty("text", out var text))
                    continue;
                string? value;
                int key;
                try
                {
                    value = text.GetString();
                    key = ply.GetInt32();
                }
                catch (Exception ex) when (ex is InvalidOperationException or FormatException)
                {
                    continue;   // ein unlesbarer Eintrag fehlt — wie ein unbeantworteter
                }
                if (!string.IsNullOrWhiteSpace(value)) result.Add((key, Utf16Text.ReplaceLoneSurrogates(value)));
            }
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            // Ein unlesbares Ergebnis ist dasselbe wie keines — der Aufrufer bricht ab.
        }
        return result;
    }
}
