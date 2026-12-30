using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Rechenkern der Seite „Pläne“ (Issue #72): Züge je Figur, Merkmale, vier Regelarten.</summary>
public class RepertoirePlanAnalysisTests
{
    private static PlanChapterDto Analyze(char color, params (string Name, string Moves)[] lines) =>
        RepertoirePlanAnalysis.Build(PlanTestLines.Source(lines), color).ToDto(PlanTestLines.Chapter);

    private static PlanRuleDto Rule(PlanChapterDto dto, string key) => Assert.Single(dto.Rules, r => r.Key == key);

    [Fact]
    public void Build_CommonStart_IsCountedOnceAndLeftOutOfRules()
    {
        var dto = Analyze('b', PlanTestLines.Bishop);

        Assert.Equal("b", dto.Color);
        Assert.Equal(8, dto.CommonPlies);
        Assert.Equal(6, dto.Lines.Count);
        // …Sf6 steht in allen sechs Linien in derselben Stellung: ein Ereignis mit sechs Linien.
        var nf6 = Assert.Single(dto.Events, e => e.San == "Nf6");
        Assert.Equal(("g8", "N", 1, true), (nf6.Origin, nf6.Piece, nf6.Ply, nf6.First));
        Assert.Equal([0, 1, 2, 3, 4, 5], nf6.Lines);
        Assert.DoesNotContain(dto.Rules, r => r.San == "Nf6" || r.Other == "Nf6");
    }

    [Fact]
    public void Build_Move_CarriesSquaresAndPositionAfter()
    {
        var first = Analyze('b', PlanTestLines.Bishop).Lines[0];

        Assert.Equal("Lf4 mit e3", first.Name);
        Assert.Equal(new PlanMoveDto("d4", "d2", "d4", "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR"), first.Moves[0]);
        Assert.Equal(("O-O", "e8", "g8"), (first.Moves[9].San, first.Moves[9].From, first.Moves[9].To));
    }

    [Fact]
    public void Build_PieceKeepsItsOriginSquare_ThroughCastlingAndRepetition()
    {
        var dto = Analyze('w', ("Turm", "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. Re1 d6"),
            ("Hin und her", "1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6"));

        // Der Turm von h1 steht nach der Rochade auf f1 und zieht von dort.
        var rook = Assert.Single(dto.Events, e => e.San == "Re1");
        Assert.Equal(("h1", "R", true), (rook.Origin, rook.Piece, rook.First));
        // Zugwiederholung: dieselbe Stellung, derselbe Zug = ein Ereignis, die Linie zählt einmal.
        var knight = Assert.Single(dto.Events, e => e.San == "Nf3" && e.Lines.Contains(1));
        Assert.Equal([1], knight.Lines);
        Assert.False(Assert.Single(dto.Events, e => e.San == "Ng1").First);
    }

    /// <summary>Turm von a1 nach c1: einmal steht der andere noch auf h1 (Rc1), zweimal auf f1 mit freier Reihe (Rac1).</summary>
    private static readonly (string Name, string Moves)[] RookToC1 =
    [
        ("frueh", "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. Rc1 O-O"),
        ("spaet", "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Qc2 a6 8. Bd3 c6 9. O-O Re8 10. Rac1 h6"),
        ("spaet2", "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Qc2 a6 8. Bd3 c6 9. O-O b6 10. Rac1 h6"),
    ];

    [Fact]
    public void Build_SamePieceSameSquare_IsOneMoveHoweverItIsWritten()
    {
        var dto = Analyze('w', RookToC1);

        Assert.All(dto.Events.Where(e => e.Origin == "a1"), e => Assert.Equal("Rc1", e.San));
        Assert.Equal(3, dto.Events.Count(e => e.Origin == "a1"));
        Assert.Contains(dto.Lines[1].Moves, m => m.San == "Rac1");   // die Linie bleibt wie geschrieben
        Assert.DoesNotContain(dto.Rules, r => r.San == "Rac1" || r.Other == "Rac1");
    }

    [Fact]
    public void Build_TwoRooksToTheSameSquare_StayTwoMoves()
    {
        var other = ("anderer Turm", "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Qc2 a6 8. Bd3 c6 9. O-O Re8 10. Rfc1 h6");
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source([.. RookToC1, other]), 'w');
        var dto = analysis.ToDto(PlanTestLines.Chapter);

        Assert.All(dto.Events.Where(e => e.Origin == "a1"), e => Assert.Equal("Rac1", e.San));
        Assert.Equal("Rfc1", Assert.Single(dto.Events, e => e.Origin == "h1" && e.First).San);
        // Kennung und Vergleich finden den Zug auch in der alten Schreibweise.
        Assert.Equal("w|a1|Rac1|m:O-O|+", analysis.CurrentKey("w|a1|Rc1|m:O-O|+"));
        Assert.Equal(2, analysis.Evaluate("w|a1|Rc1|m:O-O|+")!.Hits);
        Assert.Equal(["Rac1", "Rfc1"], analysis.Compare(["Rc1", "Rfc1"]).Columns.Select(c => c.San));
    }

    [Fact]
    public void Build_EnPassant_RemovesTheCapturedPawn()
    {
        var dto = Analyze('w', ("Im Vorbeigehen", "1. e4 a6 2. e5 d5 3. exd6 exd6 4. d4 d5"));

        // Der schwarze d-Bauer ist vom Brett, obwohl das Zielfeld leer war.
        Assert.Equal("rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR", dto.Lines[0].Moves[4].Fen);
        Assert.Equal(4, dto.Events.Count);
    }

    [Fact]
    public void FeaturesOf_NamesWhatLeftItsStartSquare()
    {
        var f = RepertoirePlanAnalysis.FeaturesOf("rnbq1rk1/ppp1bppp/4pn2/3p4/2PP1B2/2N2N2/PP2PPPP/R2QKB1R", ["Bf4"], RepertoirePlanAnalysis.Castling.BlackShort, 'b');

        Assert.Subset(f, new HashSet<string> { "m:O-O", "m:Pe6", "m:Nf6", "m:Pd5", "m:Be7", "o:K", "o:Bf4", "o:Pc4", "o:Pd4", "o:Nc3", "o:Nf3", "z:Bf4" });
        Assert.Equal(12, f.Count);   // der Turm auf f8 ist Folge der Rochade und kein eigenes Merkmal
        // Dieselbe Stellung aus Sicht von Weiß: die Seiten tauschen.
        Assert.Contains("o:O-O", RepertoirePlanAnalysis.FeaturesOf("rnbq1rk1/ppp1bppp/4pn2/3p4/2PP1B2/2N2N2/PP2PPPP/R2QKB1R", [], RepertoirePlanAnalysis.Castling.BlackShort, 'w'));
        // Der König auf g8 allein ist keine Rochade.
        Assert.DoesNotContain("m:O-O", RepertoirePlanAnalysis.FeaturesOf("rnbq1rk1/ppp1bppp/4pn2/3p4/2PP1B2/2N2N2/PP2PPPP/R2QKB1R", [], default, 'b'));
    }

    [Fact]
    public void Castling_ComesFromTheMoves_NotFromTheKingsSquare()
    {
        // „…a6“ einmal nach 0-0-0 und Kb1, einmal gegen einen von Hand nach g1 gelaufenen König.
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source(
            ("lang, dann Kb1", "1. d4 d5 2. Nc3 Nf6 3. Bf4 e6 4. Qd2 Be7 5. O-O-O O-O 6. Kb1 a6"),
            ("von Hand", "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Kf1 d6 5. g3 Nf6 6. Kg2 O-O 7. Re1 Re8 8. Kg1 a6")), 'b');

        Assert.Equal((1, 1), (analysis.Evaluate("w|a7|a6|o:O-O-O|+")!.Hits, analysis.Evaluate("w|a7|a6|o:O-O-O|+")!.Total));
        Assert.Equal(0, analysis.Evaluate("w|a7|a6|o:O-O|+")!.Hits);
        Assert.Equal(0, analysis.Evaluate("w|a7|a6|o:K|+")!.Hits);
        Assert.Equal(2, analysis.Evaluate("w|a7|a6|m:O-O|+")!.Hits);
    }

    [Fact]
    public void Castling_SamePositionByTwoWays_CountsAsSoonAsOneLineCastled()
    {
        // Dieselbe Stellung vor 10…h6: einmal mit Rochade, einmal läuft der König über f1, g1 und h2 nach h1.
        const string start = "1. e4 e5 2. Nf3 Nc6 3. Be2 Nf6 4. d3 Be7 ";
        const string walked = start + "5. Kf1 O-O 6. Kg1 d6 7. h3 Re8 8. Kh2 a6 9. Rg1 b6 10. Kh1 h6";
        const string castled = start + "5. O-O O-O 6. Kh1 d6 7. h3 Re8 8. Rg1 a6 9. Kh2 b6 10. Kh1 h6";
        foreach (var lines in new[] { new[] { castled, walked }, [walked, castled] })
        {
            var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source([.. lines.Select((l, i) => ($"L{i}", l))]), 'b');
            var h6 = analysis.ToDto("x").Events.Single(e => e.San == "h6");
            Assert.Equal([0, 1], h6.Lines);
            var rule = analysis.Evaluate("w|h7|h6|o:O-O|+")!;
            Assert.Equal((1, 1, 0), (rule.Hits, rule.Total, rule.Missed));
        }
    }

    [Fact]
    public void WhereRule_SeparatesTheSquaresOfOnePiece()
    {
        var dto = Analyze('b', PlanTestLines.Bishop);

        var c5 = Rule(dto, "w|c7|c5|o:Bf4|+");
        Assert.Equal(("where", "c7", "P", "c5", "o:Bf4", false), (c5.Kind, c5.Origin, c5.Piece, c5.San, c5.Feature, c5.Negated));
        Assert.Equal((3, 3, 0), (c5.Hits, c5.Total, c5.Missed));
        Assert.Equal(-1, c5.Level);   // drei Belege ohne Ausnahme: hält auch eine Stufe strenger
        Assert.False(c5.Weak);
        Assert.Equal(3, c5.Evidence.Count);
        Assert.Empty(c5.Exceptions);
        Assert.Equal(3, c5.Counter.Count);
        Assert.Equal(["c6"], c5.Otherwise);
        // Der Beleg zeigt auf den Zug selbst.
        var spot = c5.Evidence[0];
        Assert.Equal("c5", dto.Lines[spot.Line].Moves[spot.Ply].San);
        // „Lg5 steht nicht“ teilt die Stellungen genauso auf: dieselbe Aussage, nur eine bleibt.
        Assert.DoesNotContain(dto.Rules, r => r.Feature == "o:Bg5" && r.Negated);
        Assert.Single(dto.Rules, r => r.Group == "w|c7|c5" && r.Level <= 0);
        // Eine schwächere Lesart (3 von 5 Stellungen ohne Dame auf c2) erscheint erst mit „mehr Vorschläge“.
        var weaker = Rule(dto, "w|c7|c5|o:Qc2|-");
        Assert.Equal((3, 5, 1, true), (weaker.Hits, weaker.Total, weaker.Level, weaker.Weak));
        Rule(dto, "w|c7|c6|o:Bg5|+");
    }

    [Fact]
    public void WhereRule_NeverUsesWhatTheMoveItselfCreates()
    {
        // Der Springer von b8 geht nach c6, wenn d7 schon vom anderen Springer besetzt ist. „…Sc6, wenn dein Springer auf d7
        // steht“ wäre die beste Trennung, nennt aber nur das Zielfeld derselben Figurenart.
        var dto = Analyze('b',
            ("a", "1. d4 Nf6 2. c4 e6 3. Nc3 d6 4. e4 Nfd7 5. Nf3 Nc6"),
            ("b", "1. d4 Nf6 2. c4 e6 3. Nf3 d6 4. g3 Nfd7 5. Bg2 Nc6"),
            ("c", "1. d4 Nf6 2. c4 e6 3. Nc3 d6 4. Bg5 Nbd7"),
            ("d", "1. d4 Nf6 2. c4 e6 3. Nf3 d6 4. Nc3 Nbd7"),
            ("e", "1. d4 Nf6 2. c4 e6 3. g3 d6 4. Bg2 Nbd7"));

        Assert.DoesNotContain(dto.Rules, r => r.Feature == "m:Nd7");
        var rule = Rule(dto, "w|b8|Nc6|m:Nf6|-");
        Assert.Equal((2, 2, 0), (rule.Hits, rule.Total, rule.Missed));
    }

    [Fact]
    public void OrderRule_NamesTheLatestMoveThatAlwaysComesFirst()
    {
        var dto = Analyze('b', PlanTestLines.Bishop);

        // …b5 kommt nach …c5 UND nach …a6; genannt wird die spätere Voraussetzung.
        var b5 = Assert.Single(dto.Rules, r => r.Kind == "order" && r.San == "b5");
        Assert.Equal("o|a6|b5", b5.Key);
        Assert.Equal((3, 3, 3, 0), (b5.Hits, b5.Total, b5.Base, b5.Level));
        Assert.Equal(3, b5.Evidence.Count);
        // Die Rochade steht in jeder Linie: Aufbau, keine Voraussetzung.
        Assert.DoesNotContain(dto.Rules, r => r.Kind == "order" && r.Other == "O-O");
    }

    [Fact]
    public void ReplyRule_CountsDifferentPositions()
    {
        var dto = Analyze('b', PlanTestLines.Bishop);

        var h6 = Rule(dto, "r|h3|h6");
        Assert.Equal((3, 3, 0), (h6.Hits, h6.Total, h6.Level));
        // Auf Lf4 folgt in drei Linien die Rochade, aber in EINER Stellung: zu wenig für eine Regel.
        Assert.DoesNotContain(dto.Rules, r => r.Kind == "reply" && r.Other == "Bf4");
    }

    /// <summary>Vor …Le7 steht in beiden Linien dieselbe Stellung, der letzte Zug des Gegners ist ein anderer.</summary>
    private static readonly (string Name, string Moves)[] Transposed =
    [
        ("erst Sc3", "1. d4 Nf6 2. c4 e6 3. Nc3 d5 4. Nf3 Be7"),
        ("erst Sf3", "1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 Be7"),
        ("auch erst Sf3", "1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 Be7 5. Bg5 O-O"),
    ];

    [Fact]
    public void Transposition_EveryLastOpponentMoveCounts_ThePositionOnlyOncePerMove()
    {
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source(Transposed), 'b');

        Assert.Equal([0, 1, 2], Assert.Single(analysis.ToDto("x").Events, e => e.San == "Be7").Lines);
        // Nc3 führt zu …d5 (Linie 1) und zu …Le7 (Linien 2 und 3): zwei Stellungen, nicht drei.
        var nc3 = analysis.Evaluate("r|Nc3|Be7")!;
        Assert.Equal((1, 2), (nc3.Hits, nc3.Total));
        // Der Beleg zeigt eine Linie, in der Sc3 wirklich der letzte Zug war, und zählt nur diese.
        Assert.Equal([new PlanSpotDto(1, 7, 2)], nc3.Evidence);
        Assert.Equal([new PlanSpotDto(0, 7, 1)], analysis.Evaluate("r|Nf3|Be7")!.Evidence);
        // Ebenso als Merkmal.
        var after = analysis.Evaluate("w|f8|Be7|z:Nc3|+")!;
        Assert.Equal((1, 1), (after.Hits, after.Total));
        Assert.Equal([new PlanSpotDto(1, 7, 2)], after.Evidence);
        Assert.Equal(1, analysis.Evaluate("w|f8|Be7|z:Nf3|+")!.Hits);
    }

    [Fact]
    public void Spots_AreCapped_TheCountIsNot()
    {
        // 30 verschiedene Stellungen, in denen auf h3 …h6 folgt: verschieden weit vorgerückte weiße Randbauern und Springerzüge.
        string[] first = ["a3", "a4", "b3", "b4", "c3", "c4"], second = ["Nf3", "d3", "e3", "f3", "g3"];
        var lines = first.SelectMany(a => second.Select(b => ($"{a} {b}", $"1. {a} e6 2. {b} d6 3. h3 h6"))).ToArray();
        var rule = RepertoirePlanAnalysis.Build(PlanTestLines.Source(lines), 'b').Evaluate("r|h3|h6")!;

        Assert.Equal((30, 30, RepertoirePlanAnalysis.MaxSpots), (rule.Hits, rule.EvidenceCount, rule.Evidence.Count));
        Assert.Equal((0, 0), (rule.ExceptionsCount, rule.CounterCount));
    }

    [Fact]
    public void PairRule_CountsLinesAndAllowsOneMoveInBetween()
    {
        var dto = Analyze('b', PlanTestLines.Pair);

        var pair = Rule(dto, "p|a4|a5");
        Assert.Equal((5, 6, 5, 0), (pair.Hits, pair.Total, pair.Base, pair.Level));
        Assert.True(pair.Weak);   // …a5 steht in fünf von sechs Linien: das Paar sagt nur, wann
        Assert.Equal(5, pair.Evidence.Count);
        Assert.Single(pair.Exceptions);
        // Als direkte Antwort gezählt bleibt davon nichts: dreimal …a5, dreimal …d6.
        Assert.DoesNotContain(dto.Rules, r => r.Kind == "reply" && r.Other == "a4");
    }

    [Fact]
    public void Evaluate_GivesTodaysNumbersForAStoredKey()
    {
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source(PlanTestLines.Bishop), 'b');

        var where = analysis.Evaluate("w|c7|c5|o:Bf4|+")!;
        Assert.Equal((3, 3, -1), (where.Hits, where.Total, where.Level));
        // Trifft nicht mehr zu: bleibt lesbar, mit Ausnahmen und ohne Stufe.
        var wrong = analysis.Evaluate("w|c7|c5|o:Bg5|+")!;
        Assert.Equal((0, 3, 3, RepertoirePlanAnalysis.NoLevel), (wrong.Hits, wrong.Total, wrong.Missed, wrong.Level));
        Assert.Equal(6, wrong.Exceptions.Count);
        // Kommt im Kapitel nicht mehr vor.
        var gone = analysis.Evaluate("o|g5|f5")!;
        Assert.Equal((0, 0, RepertoirePlanAnalysis.NoLevel), (gone.Hits, gone.Total, gone.Level));
        Assert.Equal((3, 3), (analysis.Evaluate("o|a6|b5")!.Hits, analysis.Evaluate("r|h3|h6")!.Hits));
        Assert.Null(analysis.Evaluate("x|y"));
        Assert.Null(analysis.Evaluate(""));
    }

    [Fact]
    public void Build_SameLines_GiveTheSameRulesInTheSameOrder()
    {
        var a = Analyze('b', PlanTestLines.Bishop).Rules.Select(r => r.Key).ToList();
        var b = Analyze('b', PlanTestLines.Bishop).Rules.Select(r => r.Key).ToList();

        Assert.NotEmpty(a);
        Assert.Equal(a, b);
    }

    [Fact]
    public void Build_UnreadableLine_IsSkipped_LongLineIsCut()
    {
        var longLine = "1. Nf3 Nf6 2. Ng1 Ng8 " + string.Concat(Enumerable.Range(3, 40).Select(i => $"{i}. Nf3 Nf6 {i}. Ng1 Ng8 "));
        var analysis = RepertoirePlanAnalysis.Build(PlanTestLines.Source(("kaputt", "1. Ke2 e5"), ("lang", longLine)), 'w');
        var dto = analysis.ToDto("x");

        Assert.Equal(1, dto.SkippedLines);
        Assert.Equal(RepertoirePlanAnalysis.MaxPlies, Assert.Single(dto.Lines).Moves.Count);
    }
}
