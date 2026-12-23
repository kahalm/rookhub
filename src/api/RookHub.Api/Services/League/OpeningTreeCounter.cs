using Chess;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Services.League;

/// <summary>
/// Zählung des Eröffnungsbaums der Spielerkarte (LeagueHub und Spielervorbereitung) je STELLUNG, nicht je Zugfolge
/// (1.050.0, Meldung 29.11.: „nach 1.d4 d5 2.c4 e6 3.Nf3 Nf6 4.g3 drei Partien, über 1.d4 d5 2.Nf3 Nf6 3.c4 e6 4.g3 eine
/// andere"). Die Zugfolge der Anfrage legt nur die Zielstellung fest (<see cref="RepertoireReach.Key"/>: Brett, Zugrecht,
/// Rochade); gezählt wird jede Partie, die diese Stellung innerhalb ihrer ersten <c>maxPlies</c> Halbzüge erreicht — über
/// welche Zugfolge auch immer, je Partie einmal (beim ersten Erreichen). Fortsetzungen werden nach ihrer Zielstellung
/// zusammengefasst (<c>Bb4+</c> und <c>Bb4</c>, <c>Nbd2</c> und <c>Nd2</c> sind ein Zug), angezeigt mit der zuerst gesehenen Schreibweise.
///
/// <para><b>Aufwand.</b> Die Partien laufen als Präfixbaum durch EIN Brett (wie <c>OpponentTrainingLines.Count</c>);
/// ein Ast wird abgeschnitten, sobald die Zielstellung von dort nicht mehr erreichbar ist: weniger Steine oder Bauern
/// als im Ziel, ein Rochaderecht verloren, das das Ziel noch hat, bei gleicher Bauernzahl einer Farbe weiter vorgerückte
/// Bauern (die Summe der Bauern-Reihen wächst mit jedem Bauernzug, Bauern ziehen nicht zurück), bei gleich vielen Steinen
/// (es wird nichts mehr geschlagen) ein Bauer auf einer anderen Linie oder schon vor seinem Gegenstück im Ziel, sonst eine
/// Bauernverteilung auf die Linien, die die restlichen Schlagzüge nicht mehr herstellen können. Ohne diesen Schnitt
/// spielte jede Anfrage jede Partie bis Halbzug 30 nach (gemessen an 3 000 Partien: statt 64 763 Knoten 19–15 840
/// Brettzüge, Zahlen in <c>docs/api/spielervorbereitung.md</c>).</para>
///
/// <para>Lässt sich die Zugfolge der Anfrage nicht auf dem Brett nachspielen (Altbestand mit unlesbarer Notation), zählt
/// der Baum wie früher über den Textpräfix — sonst wäre der Ast leer.</para>
/// </summary>
public static class OpeningTreeCounter
{
    /// <summary>Eine Partie: Hauptvariante ab der Grundstellung (englische SAN), Punkte aus SEINER Sicht (<c>null</c> =
    /// ohne Ergebnis), Jahr (leer = unbekannt), <paramref name="Online"/> = aus einem Online-Konto.</summary>
    public sealed record Game(IReadOnlyList<string> Sans, double? Points, string Year, bool Online);

    /// <summary><see cref="Wins"/>/<see cref="Draws"/> aus SEINER Sicht; Niederlagen sind der Rest von <see cref="Scored"/>.</summary>
    public sealed record MoveStat(string San, int N, double Pts, int Scored, string Last)
    {
        public int Wins { get; init; }
        public int Draws { get; init; }
        public int Losses => Scored - Wins - Draws;
    }

    /// <summary><see cref="Board"/>/<see cref="OnlineGames"/> = so viele Partien erreichen die Stellung; <see cref="Ended"/> =
    /// davon ohne Fortsetzung (Partie endet dort oder die Tiefe ist erreicht).</summary>
    public sealed record Result(int Total, int Ended, int Board, int OnlineGames, IReadOnlyList<MoveStat> Moves, bool ByPosition)
    {
        /// <summary>So viele Züge spielte der Durchlauf auf dem Brett (Aufwand, für Messungen).</summary>
        public int BoardMoves { get; init; }
    }

    /// <param name="line">Zugfolge zur Stellung (höchstens <paramref name="maxPlies"/> Halbzüge zählen).</param>
    public static Result Count(IReadOnlyList<string> line, IEnumerable<Game> games, int maxPlies)
    {
        var prefix = line.Take(maxPlies).ToList();
        var target = TargetKey(prefix);
        return target is null ? CountByPrefix(prefix, games, maxPlies) : CountByPosition(target, games, maxPlies);
    }

    /// <summary>Stellungsschlüssel nach <paramref name="line"/>, <c>null</c> = ein Zug geht nicht.</summary>
    internal static string? TargetKey(IReadOnlyList<string> line)
    {
        var board = new ChessBoard();
        foreach (var san in line)
        {
            bool ok;
            try { ok = board.Move(san); }
            catch { ok = false; }
            if (!ok) return null;
        }
        return RepertoireReach.Key(board.ToFen());
    }

    private sealed class Node
    {
        public Dictionary<string, Node>? Children;
        public int Count, Online, Scored, Wins, Draws;
        public double Pts;
        public string Last = "";

        public void Touch(Game g)
        {
            Count++;
            if (g.Online) Online++;
            if (g.Points is { } p)
            {
                Pts += p;
                Scored++;
                if (p == 1) Wins++;
                else if (p == 0.5) Draws++;
            }
            if (string.CompareOrdinal(g.Year, Last) > 0) Last = g.Year;
        }
    }

    private static Result CountByPosition(string target, IEnumerable<Game> games, int maxPlies)
    {
        var root = new Node();
        foreach (var g in games)
        {
            var t = root;
            t.Touch(g);
            foreach (var san in g.Sans.Take(maxPlies))
            {
                t.Children ??= new(StringComparer.Ordinal);
                if (!t.Children.TryGetValue(san, out var c)) t.Children[san] = c = new Node();
                t = c;
                t.Touch(g);
            }
        }

        var goal = Shape.Of(target);
        var next = new Dictionary<string, MoveStat>(StringComparer.Ordinal);
        var order = new List<string>();
        int total = 0, ended = 0, online = 0, played = 0;
        if (root.Count == 0) return new(0, 0, 0, 0, [], true);

        var board = new ChessBoard();
        Walk(root, RepertoireReach.Key(board.ToFen()));
        var moves = order.Select(k => next[k]).Select((m, i) => (m, i)).OrderByDescending(x => x.m.N).ThenBy(x => x.i)
            .Select(x => x.m).ToList();
        return new(total, ended, total - online, online, moves, true) { BoardMoves = played };

        void Walk(Node node, string key)
        {
            if (key == target)
            {
                // die Partien durch diesen Knoten erreichen die Stellung hier zum ersten Mal — tiefer nicht weiter suchen
                total += node.Count;
                online += node.Online;
                var continued = 0;
                if (node.Children is { } kids)
                    foreach (var (san, child) in kids)
                    {
                        bool ok;
                        played++;
                        try { ok = board.Move(san); }
                        catch { ok = false; }
                        if (!ok) continue;                 // unlesbarer Zug: die Partie endet hier
                        var to = RepertoireReach.Key(board.ToFen());
                        board.Cancel();
                        continued += child.Count;
                        if (!next.TryGetValue(to, out var st)) { order.Add(to); st = new(san, 0, 0, 0, ""); }
                        next[to] = new(st.San, st.N + child.Count, st.Pts + child.Pts, st.Scored + child.Scored,
                            string.CompareOrdinal(child.Last, st.Last) > 0 ? child.Last : st.Last)
                            { Wins = st.Wins + child.Wins, Draws = st.Draws + child.Draws };
                    }
                ended += node.Count - continued;
                return;
            }
            if (node.Children is not { } children || !goal.Reachable(Shape.Of(key))) return;
            foreach (var (san, child) in children)
            {
                bool ok;
                played++;
                try { ok = board.Move(san); }
                catch { ok = false; }
                if (!ok) continue;
                Walk(child, RepertoireReach.Key(board.ToFen()));
                board.Cancel();
            }
        }
    }

    /// <summary>Was an einer Stellung nur abnimmt (Steine, Bauern, Rochaderechte) bzw. nur zunimmt (Bauern-Reihen) — zum
    /// Abschneiden von Ästen, die die Zielstellung nicht mehr erreichen können.</summary>
    private sealed class Shape
    {
        private int _pieces, _wp, _bp, _wa, _ba;
        private string _castling = "-";
        /// <summary>Je Linie (a…h) die Reihen der weißen bzw. schwarzen Bauern, aufsteigend.</summary>
        private readonly List<int>[] _wFiles = new List<int>[8], _bFiles = new List<int>[8];

        public static Shape Of(string key)
        {
            var s = new Shape();
            for (var f = 0; f < 8; f++) { s._wFiles[f] = new(2); s._bFiles[f] = new(2); }
            int rank = 8, file = 0;
            var sp = key.IndexOf(' ');
            var boardPart = sp < 0 ? key : key[..sp];
            foreach (var ch in boardPart)
            {
                if (ch == '/') { rank--; file = 0; continue; }
                if (char.IsDigit(ch)) { file += ch - '0'; continue; }
                s._pieces++;
                if (ch == 'P') { s._wp++; s._wa += rank; if (file < 8) s._wFiles[file].Add(rank); }
                else if (ch == 'p') { s._bp++; s._ba += 9 - rank; if (file < 8) s._bFiles[file].Add(rank); }
                file++;
            }
            for (var f = 0; f < 8; f++) { s._wFiles[f].Sort(); s._bFiles[f].Sort(); }
            var parts = key.Split(' ');
            s._castling = parts.Length >= 3 ? parts[2] : "-";
            return s;
        }

        /// <summary>Kann <paramref name="from"/> diese Stellung (das Ziel) noch erreichen? Nur sichere Ausschlüsse.</summary>
        public bool Reachable(Shape from)
        {
            if (from._pieces < _pieces || from._wp < _wp || from._bp < _bp) return false;
            if (_castling != "-" && _castling.Any(c => !from._castling.Contains(c))) return false;
            if (from._wp == _wp && from._wa > _wa) return false;
            if (from._bp == _bp && from._ba > _ba) return false;
            if (from._pieces != _pieces)
            {
                // jedes Schlagen verschiebt höchstens einen Bauern um eine Linie und nimmt höchstens einen vom Brett: je
                // Schlagen ändert sich die Verteilung der Bauern auf die Linien um höchstens 3
                var diff = 0;
                for (var f = 0; f < 8; f++)
                    diff += Math.Abs(from._wFiles[f].Count - _wFiles[f].Count) + Math.Abs(from._bFiles[f].Count - _bFiles[f].Count);
                return diff <= 3 * (from._pieces - _pieces);
            }
            // gleich viele Steine: es wird nichts mehr geschlagen, Bauern ziehen nur noch geradeaus vor — je Linie dieselbe
            // Zahl, und keiner steht schon weiter vorn als sein Gegenstück im Ziel
            for (var f = 0; f < 8; f++)
            {
                List<int> wf = from._wFiles[f], wt = _wFiles[f], bf = from._bFiles[f], bt = _bFiles[f];
                if (wf.Count != wt.Count || bf.Count != bt.Count) return false;
                for (var i = 0; i < wf.Count; i++) if (wf[i] > wt[i]) return false;
                for (var i = 0; i < bf.Count; i++) if (bf[i] < bt[i]) return false;
            }
            return true;
        }
    }

    /// <summary>Der frühere Textvergleich — nur noch, wenn die Zugfolge der Anfrage kein Brett ergibt.</summary>
    private static Result CountByPrefix(List<string> prefix, IEnumerable<Game> games, int maxPlies)
    {
        var stats = new Dictionary<string, Node>(StringComparer.Ordinal);
        var order = new List<string>();
        int total = 0, ended = 0, online = 0;
        foreach (var g in games)
        {
            var sans = g.Sans;
            if (sans.Count < prefix.Count) continue;
            var match = true;
            for (var k = 0; k < prefix.Count && match; k++) match = sans[k] == prefix[k];
            if (!match) continue;
            total++;
            if (g.Online) online++;
            if (sans.Count == prefix.Count || prefix.Count >= maxPlies) { ended++; continue; }
            var m = sans[prefix.Count];
            if (!stats.TryGetValue(m, out var st)) { order.Add(m); stats[m] = st = new Node(); }
            st.Touch(g);
        }
        var moves = order.Select((m, i) => (m, i)).OrderByDescending(x => stats[x.m].Count).ThenBy(x => x.i)
            .Select(x => (x.m, s: stats[x.m]))
            .Select(x => new MoveStat(x.m, x.s.Count, x.s.Pts, x.s.Scored, x.s.Last) { Wins = x.s.Wins, Draws = x.s.Draws }).ToList();
        return new(total, ended, total - online, online, moves, false);
    }
}
