using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Services.Prep;

/// <summary>
/// Ein Paket PGN in Partien des Bestands zerlegen: nur Kopfdaten und Hauptvariante, Kommentare/Varianten/NAGs fallen weg.
/// Verworfen (mit Grund) werden Partien, die nicht ab der Grundstellung beginnen, Varianten wie Chess960, Partien ohne
/// oder mit unlesbaren Zügen und solche ohne einen einzigen bekannten Spieler.
/// </summary>
public static partial class PrepPgn
{
    /// <summary>Gründe fürs Verwerfen — die Schlüssel in <see cref="PrepImport.DiscardReasons"/>.</summary>
    public const string ReasonFen = "fen", ReasonVariant = "variant", ReasonNoMoves = "noMoves", ReasonBadMoves = "badMoves",
        ReasonTooLong = "tooLong", ReasonNoPlayers = "noPlayers";

    /// <summary>Wie <c>MainlineBoard.MaxPlies</c>: die längste bekannte Turnierpartie hat 538 Halbzüge.</summary>
    public const int MaxPlies = 1000;

    public const int NameMax = 120, EventMax = 200, RoundMax = 12;

    // Ein SAN-Zug nach PgnParser.CleanSan (ohne +#!?, Rochade mit „O", Umwandlung „=Q").
    [GeneratedRegex(@"^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)$")]
    private static partial Regex SanRegex();
    [GeneratedRegex(@"^[A-E][0-9]{2}")]
    private static partial Regex EcoRegex();

    /// <summary>Eine Seite der Partie. <see cref="Surname"/> (klein, ä → ae) vergleicht Spieler über zwei Quellen hinweg,
    /// die den Namen verschieden schreiben („Robidoux, Michel" / „Robidoux Michel").</summary>
    public sealed record Side(string Name, string NameKey, string? FideId, string Surname)
    {
        /// <summary>Identität im Bestand: die FIDE-ID, sonst der Namensschlüssel.</summary>
        public string IdentityKey => FideId is null ? NameKey : "#" + FideId;
        public long KeyHash => Hash(IdentityKey);
    }

    public sealed record Game(Side? White, Side? Black, short? WhiteElo, short? BlackElo, byte Result, int? PlayedOn,
        string? Event, string? Site, string? Round, string? Eco, string Moves, short Plies, long MovesHash)
    {
        public short? Year => PlayedOn is { } d ? (short)(d / 10000) : null;
        public bool HasEvent => Event is not null || Site is not null;
        /// <summary>Dieselbe Partie in einer zweiten Fassung: was hier fehlt, kommt aus ihr — Spieler (<see cref="Better"/>), Elo,
        /// Turnier, Runde, ECO.</summary>
        public Game FilledFrom(Game other) => this with
        {
            White = Better(other.White, White) ? other.White : White, Black = Better(other.Black, Black) ? other.Black : Black,
            WhiteElo = WhiteElo ?? other.WhiteElo, BlackElo = BlackElo ?? other.BlackElo,
            Event = HasEvent ? Event : other.Event, Site = HasEvent ? Site : other.Site, Round = Round ?? other.Round, Eco = Eco ?? other.Eco,
        };
        public long EventHash => Hash((Event ?? "") + "\u001f" + (Site ?? ""));
    }

    public sealed record Result(int Read, List<Game> Games, Dictionary<string, int> Discarded);

    /// <summary>Zerlegt ein Paket. <see cref="Result.Read"/> zählt jede Partie des Pakets, auch verworfene.</summary>
    public static Result Parse(string pgn)
    {
        var games = new List<Game>();
        var discarded = new Dictionary<string, int>(StringComparer.Ordinal);
        var read = 0;
        foreach (var (headers, moveText) in PgnParser.SplitGames(pgn))
        {
            read++;
            var reason = TryRead(headers, moveText, out var g);
            if (reason is null) games.Add(g!);
            else discarded[reason] = discarded.GetValueOrDefault(reason) + 1;
        }
        return new Result(read, games, discarded);
    }

    /// <summary>Eine Partie lesen → <c>null</c> und die Partie, oder der Grund, warum sie verworfen wird.</summary>
    public static string? TryRead(IReadOnlyDictionary<string, string> h, string moveText, out Game? game)
    {
        game = null;
        if (h.TryGetValue("Variant", out var variant) && !string.IsNullOrWhiteSpace(variant)
            && !variant.Trim().Equals("standard", StringComparison.OrdinalIgnoreCase)
            && !variant.Trim().Equals("chess", StringComparison.OrdinalIgnoreCase))
            return ReasonVariant;
        // Eine FEN-Zeile mit der Grundstellung (manche Programme schreiben sie immer) ist eine normale Partie.
        if (h.TryGetValue("FEN", out var fen) && !string.IsNullOrWhiteSpace(fen) && !PgnParser.IsStartPosition(fen.Trim()))
            return ReasonFen;

        var sans = PgnParser.ExtractMainlineSans(moveText);
        if (sans.Count == 0) return ReasonNoMoves;
        if (sans.Count > MaxPlies) return ReasonTooLong;
        foreach (var s in sans)
            if (!SanRegex().IsMatch(s)) return ReasonBadMoves;

        var white = ReadSide(h, "White");
        var black = ReadSide(h, "Black");
        if (white is null && black is null) return ReasonNoPlayers;

        var moves = string.Join(' ', sans);
        game = new Game(white, black, Elo(h, "WhiteElo"), Elo(h, "BlackElo"), PrepResult.Parse(Get(h, "Result")),
            PlayedOn(Get(h, "Date")), Text(Get(h, "Event"), EventMax), Text(Get(h, "Site"), EventMax),
            Text(Get(h, "Round"), RoundMax), Eco(Get(h, "ECO")), moves, (short)sans.Count, Hash(moves));
        return null;
    }

    private static string? Get(IReadOnlyDictionary<string, string> h, string key) => h.TryGetValue(key, out var v) ? v : null;

    private static Side? ReadSide(IReadOnlyDictionary<string, string> h, string color)
    {
        var name = LeagueNames.Clean(Get(h, color));
        if (IsUnknownName(name)) return null;
        if (name.Length > NameMax) name = name[..NameMax];
        var key = NameKey(name);
        if (key.Length == 0) return null;
        return new Side(name, key, FideId(Get(h, color + "FideId")), Surname(name));
    }

    private static readonly HashSet<string> UnknownNames = new(StringComparer.Ordinal)
    {
        "", "?", "??", "-", "--", "nn", "n.n.", "n.n", "n. n.", "n n", "n,n", "n, n", "n.n.,", "unknown", "anonymous", "anonym",
    };

    public static bool IsUnknownName(string? name) => UnknownNames.Contains((name ?? "").Trim().ToLowerInvariant());

    /// <summary>„Grimm, Wolfgang, Dr." → „grimm, wolfgang" — klein, ohne Akzente und Titel (wie das Megabase-Verzeichnis,
    /// das ebenfalls keine Umlaute kennt).</summary>
    public static string NameKey(string? name) => NameKey(name, transliterate: false);

    /// <summary>Wie <see cref="NameKey(string?)"/>, Umlaute aber ausgeschrieben („Höcher, Michael" → „hoecher, michael") — so
    /// schreibt die Megabase den Namen, der Schlüssel eines solchen Spielers ist also dieser. Für den Abgleich eines Namens
    /// aus anderer Quelle (Meldeliste) mit dem Bestand: beide Schlüssel fragen.</summary>
    public static string NameKeyTransliterated(string? name) => NameKey(name, transliterate: true);

    private static string NameKey(string? name, bool transliterate)
    {
        var k = LeagueRosterIndex.Fold(LeagueNames.NameKey(LeagueNames.StripTitles(name)), transliterate).Trim().TrimEnd(',', '.', ' ');
        return k.Length > NameMax ? k[..NameMax] : k;
    }

    /// <summary>Nachname zum Vergleich über Quellen: vor dem Komma, sonst das erste Wort; Umlaute als ae/oe/ue.</summary>
    public static string Surname(string? name) =>
        LeagueProfileBuilder.LastName(LeagueRosterIndex.Fold(LeagueNames.NameKey(LeagueNames.StripTitles(name)), true)).Trim('.', ' ');

    private static string? FideId(string? raw)
    {
        var f = (raw ?? "").Trim();
        if (f.Length is 0 or > 12 || !f.All(char.IsAsciiDigit)) return null;
        f = f.TrimStart('0');
        return f.Length == 0 ? null : f;
    }

    private static short? Elo(IReadOnlyDictionary<string, string> h, string key) =>
        int.TryParse(Get(h, key)?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var e) && e is > 0 and < 4000 ? (short)e : null;

    /// <summary>„1975.??.??" → 19750000, „2024.05.17" → 20240517; ohne Jahr <c>null</c>.</summary>
    public static int? PlayedOn(string? date)
    {
        var d = (date ?? "").Trim();
        if (d.Length < 4 || !int.TryParse(d.AsSpan(0, 4), NumberStyles.None, CultureInfo.InvariantCulture, out var y) || y is < 1000 or > 2999)
            return null;
        var parts = d.Split('.', '-', '/');
        int Part(int i, int max) => parts.Length > i && int.TryParse(parts[i], NumberStyles.None, CultureInfo.InvariantCulture, out var v)
            && v >= 1 && v <= max ? v : 0;
        var m = Part(1, 12);
        var day = m == 0 ? 0 : Part(2, 31);
        return y * 10000 + m * 100 + day;
    }

    private static string? Text(string? raw, int max)
    {
        var t = LeagueNames.Clean(raw);
        if (t is "" or "?" or "-" or "??") return null;
        return t.Length > max ? t[..max] : t;
    }

    private static string? Eco(string? raw)
    {
        var e = (raw ?? "").Trim().ToUpperInvariant();
        return EcoRegex().IsMatch(e) ? e[..3] : null;
    }

    /// <summary>Die ersten 8 Byte von SHA-256 über den Text.</summary>
    public static long Hash(string text) =>
        BinaryPrimitives.ReadInt64LittleEndian(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    /// <summary>Dieselbe Seite? Beide unbekannt = ja; tragen beide eine FIDE-ID, entscheidet sie, sonst der Nachname.</summary>
    public static bool SameSide(Side? a, Side? b)
    {
        if (a is null || b is null) return a is null && b is null;
        if (a.FideId is not null && b.FideId is not null) return a.FideId == b.FideId;
        return a.Surname.Length > 0 && a.Surname == b.Surname;
    }

    /// <summary>Kennt die andere Fassung diese Seite besser? Nur sie nennt den Spieler, oder nur sie seine FIDE-ID.</summary>
    internal static bool Better(Side? other, Side? own) =>
        other is not null && (own is null || (own.FideId is null && other.FideId is not null));

    /// <summary>Dieselbe Partie: gleiche Zugfolge UND dieselben zwei Spieler — kurze Remisen gibt es zwischen vielen Paaren.
    /// Ab <see cref="LongGamePlies"/> Halbzügen siehe <see cref="SameLongGame"/>.</summary>
    public static bool SameGame(Game a, Game b) =>
        a.MovesHash == b.MovesHash && a.Plies == b.Plies
        && ((SameSide(a.White, b.White) && SameSide(a.Black, b.Black))
            || SameLongGame(a.Plies, (a.PlayedOn, a.Result, a.White, a.Black), (b.PlayedOn, b.Result, b.White, b.Black)));

    /// <summary>Ab dieser Länge wiederholt sich eine Partie nicht mehr am selben Tag (kurze Theorie-Remisen schon).</summary>
    public const int LongGamePlies = 40;

    /// <summary>Dieselbe Partie, obwohl EINE Seite anders heißt: Quellen schreiben denselben Spieler verschieden
    /// („Vachier-Lagrave" / „Vachier Lagrave"). Gleiche lange Zugfolge (prüft der Aufrufer), gleicher Tag, gleiches Ergebnis und
    /// die andere Seite gleich genügen — außer die abweichende Seite trägt zwei VERSCHIEDENE FIDE-IDs: dann nennt eine Quelle oft
    /// den falschen Spieler, und dem richtigen fehlte die Partie. Dasselbe gilt für verschiedene Nach- oder Vornamen
    /// (<see cref="SimilarName"/>), auf beiden Seiten, auch wenn nur eine Fassung eine FIDE-ID hat: ältere Spieler tragen oft eine fremde. Zwei
    /// Zeilen sind das kleinere Übel, auch bei einem Namenswechsel.</summary>
    public static bool SameLongGame(short plies, (int? PlayedOn, byte Result, Side? White, Side? Black) a,
        (int? PlayedOn, byte Result, Side? White, Side? Black) b) =>
        plies >= LongGamePlies && a.PlayedOn is { } day && day % 100 != 0 && a.PlayedOn == b.PlayedOn && a.Result == b.Result
        && ((a.White is not null && SameSide(a.White, b.White) && MaybeSameSide(a.White, b.White, day) && MaybeSameSide(a.Black, b.Black, day))
            || (a.Black is not null && SameSide(a.Black, b.Black) && MaybeSameSide(a.Black, b.Black, day) && MaybeSameSide(a.White, b.White, day)));

    /// <summary>Kann die abweichende Seite derselbe Spieler sein? Eine unbekannte schon, zwei verschiedene FIDE-IDs nie, sonst
    /// entscheidet der Name. Vor <see cref="FideIdSince"/> muss er bis auf Schreibzeichen gleich sein, wenn nur eine Fassung eine
    /// FIDE-ID trägt: damals gab es keine, die Quelle hat sie nachträglich vergeben und dabei oft an einen Jüngeren mit ähnlichem Namen
    /// („Petrovs, Vladimirs“, 1935, an „Petrov, Vladimir S.“).</summary>
    private static bool MaybeSameSide(Side? a, Side? b, int playedOn)
    {
        if (a is null || b is null) return true;
        if (a.FideId is not null && b.FideId is not null) return a.FideId == b.FideId;
        return playedOn / 10000 < FideIdSince && (a.FideId is null) != (b.FideId is null)
            ? NameParts(a.Name).All.Order().SequenceEqual(NameParts(b.Name).All.Order())
            : SimilarName(a.Name, b.Name);
    }

    /// <summary>Ab diesem Jahr gilt eine FIDE-ID auch bei leicht abweichendem Namen.</summary>
    private const int FideIdSince = 1970;

    /// <summary>Derselbe Name, nur anders geschrieben? Der Nachname muss ähnlich sein (<see cref="SimilarSurname"/>) UND der Vorname
    /// passen: „Gashimov, Vugar“ ist nicht „Gasimova, Fakhriyya“. Gleiche Umschrift, ein Tippfehler oder eine Kurzform („Alex“ /
    /// „Alexander“) passen; ein einzelner Buchstabe zählt als Initiale des ersten Vornamens. Fehlt einer Fassung der Vorname,
    /// entscheidet der Nachname allein. Vertauschte Namen passen, wenn alle Teile übereinstimmen.</summary>
    public static bool SimilarName(string? a, string? b)
    {
        if (!SimilarSurname(a, b)) return false;
        var (x, y) = (NameParts(a), NameParts(b));
        if (x.All.Order().SequenceEqual(y.All.Order())) return true;
        var (p, q) = (Given(x, y.Last), Given(y, x.Last));
        if (p.Length == 0 || q.Length == 0) return true;
        if ((p[0].Length == 1 || q[0].Length == 1) && Sound(p[0])[0] != Sound(q[0])[0]) return false;
        return (p.Length <= q.Length && AllGivenIn(p, q, y.Last)) || (q.Length <= p.Length && AllGivenIn(q, p, x.Last));
    }

    /// <summary>Jeder Vorname muss in der anderen Fassung vorkommen (dort auch als Teil des Nachnamens): „Juan Ramon“ ist nicht
    /// „Juan Pablo“, und ein gemeinsames „van der“ verbindet niemanden. Eine Initiale zählt nur an
    /// derselben Stelle: „Chehlov, Aleksander“ ist nicht „Chekhov, Valery A“.</summary>
    private static bool AllGivenIn(string[] few, string[] many, string[] manyLast) => few.Select((s, i) =>
        many.Any(t => s.Length > 1 && t.Length > 1 && SameGiven(Sound(s), Sound(t)))
        || (i < many.Length && (s.Length == 1 || many[i].Length == 1) && Sound(s)[0] == Sound(many[i])[0])
        || (s.Length > 1 && manyLast.Any(t => SameGiven(Sound(s), Sound(t))))).All(fits => fits);

    /// <summary>Die Vornamen. Ohne Komma steht nicht fest, welcher Teil der Nachname ist: dann der, den die andere Fassung so nennt,
    /// sonst der erste.</summary>
    private static string[] Given((string[] Last, string[] All, bool Comma) name, string[] otherLast)
    {
        if (name.Comma) return name.All[name.Last.Length..];
        var last = otherLast.Select(Sound).ToHashSet();
        var rest = name.All.Where(t => !last.Contains(Sound(t))).ToArray();
        return rest.Length < name.All.Length ? rest : name.All[name.Last.Length..];
    }

    private static bool SameGiven(string s, string t)
    {
        var length = Math.Min(s.Length, t.Length);
        if (length < 2) return false;
        return s == t || (length >= 3 && (s.StartsWith(t, StringComparison.Ordinal) || t.StartsWith(s, StringComparison.Ordinal)))
            || (length >= 4 && LeagueRosterIndex.Distance(s, t) <= 1);
    }

    [GeneratedRegex(@"[^\p{L}]+")]
    private static partial Regex NotLetters();

    /// <summary>Derselbe Nachname, nur anders geschrieben? Bindestrich und Leerzeichen („Muster-Beispiel“ / „Muster Beispiel“),
    /// Umschrift und Tippfehler („Tschernow“ / „Chernov“), ein gemeinsamer Teil eines Doppelnamens oder Nach- und Vorname
    /// vertauscht. Ein gleicher Vorname allein genügt nicht.</summary>
    public static bool SimilarSurname(string? a, string? b)
    {
        var (x, y) = (NameParts(a), NameParts(b));
        if (x.Last.Length == 0 || y.Last.Length == 0) return false;
        var (p, q) = (Sound(string.Concat(x.Last)), Sound(string.Concat(y.Last)));
        var length = Math.Min(p.Length, q.Length);
        if (p == q || LeagueRosterIndex.Distance(p, q) <= (length >= 8 ? 2 : length >= 4 ? 1 : 0)) return true;
        // Ab vier Buchstaben: „van“, „der“, „dos“ verbinden niemanden.
        if (x.Last.Where(t => t.Length >= 4).Select(Sound).Intersect(y.Last.Where(t => t.Length >= 4).Select(Sound)).Any()) return true;
        // Ohne Komma steht nicht fest, welcher Teil der Nachname ist: dann genügt eine Richtung.
        var (xInY, yInX) = (x.Last.All(y.All.Contains), y.Last.All(x.All.Contains));
        return (xInY && yInX) || (xInY && x.Comma && !y.Comma) || (yInX && y.Comma && !x.Comma);
    }

    private static (string[] Last, string[] All, bool Comma) NameParts(string? name)
    {
        // Der Punkt muss vor NameKey weg: es streicht ein Wort mit Punkt am Ende als Zusatz, auch die Initiale in „Van der Berg, G.“.
        var n = LeagueRosterIndex.Fold(LeagueNames.NameKey(LeagueNames.StripTitles(name).Replace('.', ' ')), true);
        string[] Tokens(string s) => NotLetters().Split(s).Where(t => t.Length > 0).ToArray();
        var comma = n.IndexOf(',');
        return (Tokens(comma >= 0 ? n[..comma] : n.Split(' ')[0]), Tokens(n), comma >= 0);
    }

    /// <summary>Gleicht verbreitete Umschriften an: tsch/tch/ch/cz → c, sch/sh/sz → s, w → v, y/j → i, Doppelbuchstaben → einer.</summary>
    private static string Sound(string s)
    {
        foreach (var (from, to) in Sounds) s = s.Replace(from, to);
        var sb = new StringBuilder(s.Length);
        foreach (var c in s)
            if (sb.Length == 0 || sb[^1] != c) sb.Append(c);
        return sb.ToString();
    }

    private static readonly (string From, string To)[] Sounds =
    [
        ("tsch", "c"), ("tch", "c"), ("sch", "s"), ("ch", "c"), ("cz", "c"), ("sh", "s"), ("sz", "s"), ("zh", "z"), ("kh", "h"),
        ("ph", "f"), ("ks", "x"), ("ck", "k"), ("w", "v"), ("y", "i"), ("j", "i"),
    ];
}
