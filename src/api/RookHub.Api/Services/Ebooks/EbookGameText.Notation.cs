using System.Text.RegularExpressions;
using Chess;

namespace RookHub.Api.Services.Ebooks;

// Figurenzeichen eines Buchs (1.111.0) — Teil von EbookGameText, eigene Datei, weil EbookGameText.cs über 1 000 Zeilen hatte.
public static partial class EbookGameText
{
    private static readonly Regex MoveBody = new(@"^(?<ff>[a-h])?(?<fr>[1-8])?[x:×]?(?<to>[a-h][1-8])(?:=?(?<pr>.))?$", RegexOptions.Compiled);

    /// <summary>Figurenzeichen → K Q R B N. Vorbelegt mit Englisch, Deutsch (S L T D) und Russisch (Кр Ф Л С К); was ein Buch sonst
    /// benutzt (Französisch R/D/T/F/C, Spanisch/Italienisch R/D/T/A/C, Niederländisch K/D/T/L/P, Figurinen-Schriften mit
    /// Buchstaben wie W/J/A, Figurinen als Bild), entscheidet eine Abstimmung über die Zugregeln (<see cref="Decide"/>).</summary>
    private sealed class Notation
    {
        private static readonly Dictionary<string, char> Defaults = new()
        {
            ["K"] = 'K', ["Q"] = 'Q', ["R"] = 'R', ["B"] = 'B', ["N"] = 'N', ["S"] = 'N', ["L"] = 'B', ["T"] = 'R', ["D"] = 'Q',
            ["Кр"] = 'K', ["Kp"] = 'K', ["Ф"] = 'Q', ["Л"] = 'R', ["С"] = 'B', ["К"] = 'N',
        };

        /// <summary>Mindestens so viele eindeutige Stimmen, und dieser Anteil, damit ein Zeichen eine Figur bekommt.</summary>
        private const int MinVotes = 3;
        private const double MinShare = 0.8;

        private readonly Dictionary<string, char> _pieces;
        private readonly Dictionary<string, Dictionary<char, int>>? _votes;
        private readonly HashSet<string> _present;

        private Notation(Dictionary<string, char> pieces, bool vote, HashSet<string>? present = null)
        {
            _pieces = pieces;
            _votes = vote ? new() : null;
            _present = present ?? [];
        }

        /// <summary>Abstimmung mit dieser Vorbelegung (<c>null</c> = Englisch + Deutsch + Russisch): jede Figur probeweise.
        /// <paramref name="present"/>: die im Buch oft benutzten Figurenzeichen.</summary>
        public static Notation Vote(Notation? start, HashSet<string> present) =>
            new(new Dictionary<string, char>(start?._pieces ?? Defaults), vote: true, present);

        /// <summary>Figurenzeichen am Anfang eines Zugs („Кр“, „N“, Platzhalter) oder „“ (Bauer, Rochade).</summary>
        public static string Symbol(string raw) =>
            Regex.IsMatch(raw, "^[O0][-–]") ? "" : raw.StartsWith("Кр") || raw.StartsWith("Kp") ? raw[..2] : raw.Length > 0 && !char.IsLower(raw[0]) ? raw[..1] : "";

        /// <summary>Ergebnis der Abstimmung: Zeichen mit klarer Mehrheit bekommen ihre Figur, sonst gilt die Vorbelegung.</summary>
        /// <summary>Figur dieses Zeichens: Vorbelegung bzw. bisher führende Stimme.</summary>
        private char? Leader(string sym) =>
            _pieces.TryGetValue(sym, out var known) ? known
            : _votes != null && _votes.TryGetValue(sym, out var v) && v.Count > 0 ? v.MaxBy(x => x.Value).Key : null;

        /// <summary>Hat die Abstimmung gegenüber der Vorbelegung etwas geändert?</summary>
        public bool Same(Notation other) => _pieces.Count == other._pieces.Count && _pieces.All(kv => other._pieces.TryGetValue(kv.Key, out var v) && v == kv.Value);

        public Notation Decide()
        {
            var map = new Dictionary<string, char>(_pieces);
            foreach (var (sym, v) in _votes ?? [])
            {
                var total = v.Values.Sum();
                var (piece, count) = v.MaxBy(x => x.Value);
                if (count >= MinVotes && count >= MinShare * total) map[sym] = piece;
            }
            return new Notation(map, vote: false);
        }

        /// <summary>Zug spielen; zurück kommt die SAN (wie gespeichert) oder <c>null</c>. <paramref name="vote"/>: in der Abstimmung
        /// darf das Figurenzeichen jede Figur sein.</summary>
        public string? Play(ChessBoard board, string raw, bool vote)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            var s = raw.Replace('–', '-').Replace(':', 'x').Replace('×', 'x');
            if (Regex.IsMatch(s, "^[O0]-[O0](-[O0])?$")) return Exec(board, s.Replace('0', 'O'));
            var sym = Symbol(s);
            var body = s[sym.Length..];
            if (Regex.IsMatch(body, "^[a-h]x?[a-h]$")) return sym.Length == 0 ? ShortCapture(board, body) : null;
            if (sym.Length == 0) return Exec(board, Promotion(body)) ?? (Disambiguated(body) ? Unique(board, 'P', body) : null);
            // Schneller Weg: das Zeichen ist bekannt und der Zug geht so — auch in der Abstimmung keine Stimme nötig (ein
            // französisches „R“ = König fällt dort auf, wo „R“ als Turm NICHT geht).
            // Er zählt in der Abstimmung als Stimme für die bisherige Figur: sonst kippten Folgefehler einer Zeile (falsch
            // geratene Figur, Textsprung) ein bekanntes Zeichen („N“ → Dame in einem englischen Buch).
            if (_pieces.TryGetValue(sym, out var known0) && Exec(board, known0 + Promotion(body)) is { } fast)
            {
                if (_votes != null && vote)
                {
                    if (!_votes.TryGetValue(sym, out var kv)) _votes[sym] = kv = new();
                    kv[known0] = kv.GetValueOrDefault(known0) + 1;
                }
                return fast;
            }
            if (_votes != null && vote)
            {
                // Abstimmung: welche Figur kann das sein? Eindeutig → Stimme; sonst die Vorbelegung, wenn sie geht.
                var legal = Legal(board);
                var fits = "KQRBN".Select(p => (p, m: Find(legal, p, body))).Where(x => x.m != null).ToList();
                if (fits.Count == 1)
                {
                    if (!_votes.TryGetValue(sym, out var v)) _votes[sym] = v = new();
                    v[fits[0].p] = v.GetValueOrDefault(fits[0].p) + 1;
                    return Exec(board, fits[0].m!.San!);
                }
                // Mehrdeutig („Nf3“ oder „Qf3“ nach 1.e4 c5): die Vorbelegung bzw. die bisher führende Stimme dieses Zeichens.
                // Sonst die einzige Figur, die kein anderes oft benutztes Zeichen schon trägt (Französisch „Cf3“: D = Dame → Springer).
                // Zählt als Stimme — sonst bekäme ein Zeichen, dessen Züge nie eindeutig sind, nie eine Figur.
                var claimed = _present.Where(p => p != sym).Select(Leader).OfType<char>().ToHashSet();
                var free = fits.Where(x => !claimed.Contains(x.p)).ToList();
                if (!_pieces.ContainsKey(sym) && free.Count == 1)
                {
                    if (!_votes.TryGetValue(sym, out var fv)) _votes[sym] = fv = new();
                    fv[free[0].p] = fv.GetValueOrDefault(free[0].p) + 1;
                    return Exec(board, free[0].m!.San!);
                }
                // Noch gar nichts bekannt (Spanisch „Cf3“ gleich im 2. Zug): vorläufig die häufigste Figur, OHNE Stimme — die
                // eindeutigen Züge danach entscheiden; der letzte Durchgang läuft ohnehin mit der festen Zuordnung.
                var guess = Leader(sym) ?? (_pieces.ContainsKey(sym) ? null : "NBRQK".Select(p => (char?)p).FirstOrDefault(p => fits.Any(x => x.p == p)));
                return guess != null && fits.FirstOrDefault(x => x.p == guess).m is { } g ? Exec(board, g.San!) : null;
            }
            if (!_pieces.TryGetValue(sym, out var piece)) return null;
            // Repariert fehlendes „x“ und überzählige Startfeld-Angaben; kostet nur bei einem Fehlschlag (= Zeilenende).
            return Unique(board, piece, body);
        }

        /// <summary>Angabe zum Startfeld („bd2“, „1e2“) — dann lohnt die Suche nach dem einen passenden Zug.</summary>
        private static bool Disambiguated(string body) => Regex.IsMatch(body, "^[a-h1-8][x:×]?[a-h][1-8]|^[a-h][1-8][x:×]?[a-h][1-8]");

        /// <summary>Umwandlung in englische Figur („e8D“, „e8=S“ → „e8=Q“/„e8=N“).</summary>
        private string Promotion(string body)
        {
            var m = Regex.Match(body, @"^(.*[a-h][18])=?(.)$");
            if (!m.Success || char.IsDigit(m.Groups[2].Value[0]) || m.Groups[2].Value[0] is '+' or '#') return body;
            return _pieces.TryGetValue(m.Groups[2].Value, out var p) && p != 'K' ? $"{m.Groups[1].Value}={p}" : body;
        }

        private static string? Exec(ChessBoard board, string san)
        {
            try { return board.Move(san) ? board.ExecutedMoves.LastOrDefault()?.San ?? san : null; } catch { return null; }
        }

        /// <summary>Der eine legale Zug dieser Figur (P = Bauer) auf das Zielfeld, passend zu den Angaben zum Startfeld —
        /// verzeiht überflüssige Angaben („Nbd2“ bei nur einem Springer) und fehlendes „x“.</summary>
        private string? Unique(ChessBoard board, char piece, string body) =>
            Find(Legal(board), piece, body) is { } mv ? Exec(board, mv.San!) : null;

        private static Move[] Legal(ChessBoard board)
        {
            try { return board.Moves(generateSan: true); } catch { return []; }
        }

        private Move? Find(Move[] legal, char piece, string body)
        {
            var m = MoveBody.Match(body);
            if (!m.Success) return null;
            var to = m.Groups["to"].Value;
            var ff = m.Groups["ff"].Success ? m.Groups["ff"].Value[0] : '\0';
            var fr = m.Groups["fr"].Success ? m.Groups["fr"].Value[0] : '\0';
            char? promo = m.Groups["pr"].Success && _pieces.TryGetValue(m.Groups["pr"].Value, out var pp) ? pp : null;
            Move? hit = null;
            foreach (var mv in legal)
            {
                if (char.ToUpperInvariant(mv.Piece.ToFenChar()) != piece || mv.NewPosition.ToString() != to) continue;
                var from = mv.OriginalPosition.ToString();
                if (ff != '\0' && from[0] != ff || fr != '\0' && from[1] != fr) continue;
                if (mv.IsPromotion && (promo ?? 'Q') != char.ToUpperInvariant(mv.Promotion?.ToFenChar() ?? 'Q')) continue;
                if (hit != null) return null;   // mehrdeutig
                hit = mv;
            }
            return hit;
        }

        /// <summary>„cd“: der eine Bauer der c-Linie, der auf der d-Linie schlägt.</summary>
        private static string? ShortCapture(ChessBoard board, string body)
        {
            var (a, b) = (body[0], body[^1]);
            if (Math.Abs(a - b) != 1) return null;
            Move? hit = null;
            foreach (var mv in Legal(board))
            {
                if (char.ToUpperInvariant(mv.Piece.ToFenChar()) != 'P' || mv.CapturedPiece == null && !mv.IsEnPassant) continue;
                if (mv.OriginalPosition.ToString()[0] != a || mv.NewPosition.ToString()[0] != b) continue;
                if (hit != null) return null;
                hit = mv;
            }
            return hit == null ? null : Exec(board, hit.San!);
        }
    }
}
