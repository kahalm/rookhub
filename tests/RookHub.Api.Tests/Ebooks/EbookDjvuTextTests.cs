using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>DjVu-Textebene als Quelle der Partie-Erkennung (1.141.0): S-Ausdruck, Zeilen aus Wortkoordinaten, OCR-Züge.</summary>
public class EbookDjvuTextTests
{
    // Smyslov's 125 Selected Games (#6547), S. 60, gekürzt: djvutxt liest die Notation spaltenweise (erst alle weißen, dann
    // alle schwarzen Züge) und klebt Zugnummern an („ld4“, „3Nc3“, „dXc4“).
    private const string SmyslovPage = """
        (page 0 0 1953 2785
          (line 348 1530 798 1563 (word 348 1532 412 1562 "No.")
            (word 431 1531 467 1563 "18")
            (word 481 1531 641 1563 "Grunfeld")
            (word 656 1530 798 1562 "Defence") )
          (line 445 1409 701 1448 (word 445 1409 701 1448 "Euwe-Smyslov"))
          (line 209 1275 938 1315 (word 209 1275 462 1315 "Championship,")
            (word 476 1282 541 1315 "The")
            (word 558 1275 837 1314 "Hague/Moscow,")
            (word 858 1282 938 1314 "1948") )
          (line 360 1204 431 1234 (word 360 1204 431 1234 "ld4"))
          (line 358 1150 430 1181 (word 358 1150 430 1181 "2c4"))
          (line 358 1097 461 1128 (word 358 1097 461 1128 "3Nc3"))
          (line 357 1043 457 1075 (word 357 1043 457 1075 "4Nf3"))
          (line 359 984 466 1022 (word 359 984 466 1022 "5Qb3"))
          (line 358 930 466 962 (word 358 930 466 962 "6QXc4"))
          (line 688 1203 754 1233 (word 688 1203 754 1233 "Nf6"))
          (line 688 1142 729 1179 (word 688 1142 729 1179 "g6"))
          (line 689 1097 729 1128 (word 689 1097 729 1128 "d5"))
          (line 689 1036 757 1075 (word 689 1036 757 1075 "Bg7"))
          (line 689 989 788 1021 (word 689 989 788 1021 "dXc4"))
          (line 689 930 788 962 (word 689 930 788 962 "0-0"))
          (line 216 886 973 926 (word 216 894 291 926 "This")
            (word 307 887 409 917 "game,") ) )
        """;

    /// <summary>40 Seiten in Stapeln; Stapel mit einer Seite aus <paramref name="broken"/> sind nicht lesbar.</summary>
    private static (int Pages, EbookTextGaps Gaps) ReadWithout(params int[] broken)
    {
        var gaps = new EbookTextGaps();
        var pages = EbookDjvuText.ReadPages(40, (first, last) => broken.Any(b => b >= first && b <= last) ? null
            : Enumerable.Range(first, last - first + 1).Select(n => new DjvuPage(n, 100, 100, [])).ToList(), gaps).ToList();
        Assert.Equal(Enumerable.Range(1, pages.Count), pages.Select(p => p.Number));
        return (pages.Count, gaps);
    }

    [Fact]
    public void ReadPages_OneBadPage_IsNoGap_WholeBatchOrManyPagesAre()
    {
        var one = ReadWithout(25);
        Assert.Equal((40, null), (one.Pages, one.Gaps.Reason));

        var batch = ReadWithout([.. Enumerable.Range(21, 20)]);
        Assert.Equal((40, true), (batch.Pages, batch.Gaps.Passing));
        Assert.Contains("21–40", batch.Gaps.Reason);

        var many = ReadWithout(2, 9, 17, 25, 33);
        Assert.Equal((40, true), (many.Pages, many.Gaps.Passing));
        Assert.Throws<IOException>(() => ReadWithout([.. Enumerable.Range(1, 40)]));
    }

    [Fact]
    public void Parse_PageWordsEmptyPageAndEscapes()
    {
        var pages = EbookDjvuText.Parse("""
            (page 0 0 1000 2000 (line 10 1900 300 1950 (word 10 1900 100 1950 "Gr\303\274nfeld") (word 120 1900 300 1950 "\"x\\y\"")))
            ()
            (page 0 0 800 1000 (line 5 5 200 40 "Nur Zeile"))
            """);
        Assert.Equal(3, pages.Count);
        var p = pages[0]!;
        Assert.Equal(1000, p.Width);
        Assert.Equal(2000, p.Height);
        Assert.Equal(["Grünfeld", "\"x\\y\""], p.Words.Select(w => w.Text));
        // DjVu zählt y von unten: 1900–1950 → 50–100 von oben.
        Assert.Equal(50, p.Words[0].Y0);
        Assert.Equal(100, p.Words[0].Y1);
        Assert.Null(pages[1]);
        Assert.Equal("Nur Zeile", Assert.Single(pages[2]!.Words).Text);
    }

    [Fact]
    public void Parse_TextBoxPage_UsesSizeFromDumpAndDropsControlChars()
    {
        // My One Hundred Best Games (#1584): der Seitenausdruck ist nur das Textrechteck; \037 = unlesbare Figurine.
        var dump = """
              FORM:DJVM [4525997]
                DIRM [2455]       Document directory (bundled, 327 files 297 pages)
                FORM:DJVU [17680] {img001_0001.djvu} [P1]
                  INFO [10]         DjVu 1909x2691, v25, 300 dpi, gamma=2.2
                FORM:DJVU [21660] {img002_0001.djvu} [P2]
                  INFO [10]         DjVu 2080x2678, v25, 300 dpi, gamma=2.2
            """;
        var sizes = EbookDjvuText.ParseDump(dump);
        Assert.Equal((2080d, 2678d), sizes[2]);
        var pages = EbookDjvuText.Parse("""
            ()
            (page 250 210 1829 2619 (column 250 210 1829 2619 (line 262 2474 1021 2515 (word 262 2475 335 2508 "\037a8"))))
            """, first: 1, sizes);
        var p = pages[1]!;
        Assert.Equal(2, p.Number);
        Assert.Equal(2080, p.Width);
        Assert.Equal(2678, p.Height);
        Assert.Equal("a8", p.Words[0].Text);
        Assert.Equal(2678 - 2508, p.Words[0].Y0);
    }

    [Fact]
    public void Lines_TwoColumnScore_ReassembledByHeight()
    {
        var page = EbookDjvuText.Parse(SmyslovPage)[0]! with { Number = 60 };
        var lines = EbookDjvuText.Lines(page, out var split);
        Assert.Equal(double.MaxValue, split);
        var texts = lines.Select(l => l.Text).ToList();
        Assert.Equal(
        [
            "No. 18 Grunfeld Defence", "Euwe-Smyslov", "Championship, The Hague/Moscow, 1948",
            "1. d4 Nf6", "2. c4 g6", "3. Nc3 d5", "4. Nf3 Bg7", "5. Qb3 dxc4", "6. Qxc4 0-0", "This game,",
        ], texts);
        Assert.All(lines, l => Assert.Equal(0, l.Column));
    }

    [Fact]
    public void Games_SmyslovDjvuPage_FindsGameFromReassembledScore()
    {
        var page = EbookDjvuText.Parse(SmyslovPage)[0]! with { Number = 60 };
        var items = new List<GameTextItem>();
        EbookGameStreams.Place(items, 60, EbookDjvuText.Lines(page, out var split), [], page.Width, page.Height, split);
        var g = Assert.Single(EbookGameText.Games(items));
        Assert.Equal("Euwe", g.White);
        Assert.Equal("Smyslov", g.Black);
        Assert.Equal(["d4", "Nf6", "c4", "g6", "Nc3", "d5", "Nf3", "Bg7", "Qb3", "dxc4", "Qxc4", "O-O"], g.Sans);
    }

    [Fact]
    public void Gutter_TwoTextColumns_SplitsAndDiagramsFollowTheirColumn()
    {
        // Zwei Textspalten (je 40 Zeilen) mit Bundsteg bei 50 %.
        var words = new List<DjvuWord>();
        for (var r = 0; r < 40; r++)
        {
            words.Add(new DjvuWord(100, 100 + r * 50, 450, 130 + r * 50, $"links{r}"));
            words.Add(new DjvuWord(500, 100 + r * 50, 940, 130 + r * 50, $"left{r}"));
            words.Add(new DjvuWord(1060, 100 + r * 50, 1500, 130 + r * 50, $"rechts{r}"));
            words.Add(new DjvuWord(1520, 100 + r * 50, 1900, 130 + r * 50, $"right{r}"));
        }
        var lines = EbookDjvuText.Lines(new DjvuPage(3, 2000, 2400, words), out var split);
        Assert.InRange(split, 0.47, 0.53);
        Assert.Equal(80, lines.Count);
        Assert.Equal("links0 left0", lines[0].Text);
        Assert.Equal("rechts0 right0", lines[40].Text);
        Assert.Equal(1, lines[40].Column);
    }

    [Fact]
    public void Gutter_ScoreOnlyPage_StaysOneColumn()
    {
        // Reine Notationsseite: Weiß bei 17–25 %, Schwarz bei 35–42 % — keine zweite Textspalte.
        var words = new List<DjvuWord>();
        for (var r = 0; r < 30; r++)
        {
            words.Add(new DjvuWord(335, 100 + r * 50, 490, 130 + r * 50, $"{r + 1}Kg3"));
            words.Add(new DjvuWord(686, 100 + r * 50, 820, 130 + r * 50, "Re2"));
        }
        Assert.Null(EbookDjvuText.Gutter(words, 1953));
        var lines = EbookDjvuText.Lines(new DjvuPage(1, 1953, 2785, words), out _);
        Assert.Equal(30, lines.Count);
        Assert.Equal("1. Kg3 Re2", lines[0].Text);
    }

    [Theory]
    [InlineData("34Ne4+ Ke6", "34. Ne4+ Ke6")]
    [InlineData("ld4 Nf6", "1. d4 Nf6")]
    [InlineData("lNf3 d5", "1. Nf3 d5")]
    [InlineData("40-0 Bg7", "4. 0-0 Bg7")]
    [InlineData("49RXa2 RXf3+", "49. Rxa2 Rxf3+")]
    [InlineData("cXbS Ral", "cxb5 Ra1")]
    [InlineData("Rfl Rle1", "Rf1 R1e1")]
    [InlineData("l0. Nf3", "10. Nf3")]
    [InlineData("2l...Kg8!", "21... Kg8!")]
    [InlineData("(dXe5)", "(dxe5)")]
    [InlineData("10NM2 0-0", "10. Nbd2 0-0")]
    [InlineData("6. Qxc4 0-4)", "6. Qxc4 0-0)")]
    [InlineData("23 e Xf5 Q Xf5", "23 exf5 Qxf5")]
    [InlineData("8.Bxe5 0-0 -0 9 .Bb2", "8.Bxe5 0-0-0 9.Bb2")]
    [InlineData("(12...0 -0 is also worthy", "(12...0-0 is also worthy")]
    public void NormalizeOcr_RepairsMoves(string raw, string expected) =>
        Assert.Equal(expected, EbookDjvuText.NormalizeOcr(raw));

    [Theory]
    [InlineData("as well as the king")]
    [InlineData("el gambito")]
    [InlineData("No. 18 Grunfeld Defence, 1948")]
    [InlineData("1.e4 e5 2.Nf3 Nc6 3.Bb5")]
    [InlineData("12...Nf6 13 O-O 1-0")]
    [InlineData("Part I. Of course I see it.")]
    [InlineData("MAX and X-ray")]
    [InlineData("pages 100-120, 0-1")]
    [InlineData("Malcolm X and NMR 4 -0")]
    public void NormalizeOcr_LeavesProseAndCleanMovesAlone(string raw) =>
        Assert.Equal(raw, EbookDjvuText.NormalizeOcr(raw));

    [Fact]
    public void Detect_DjvuItems_TaggedAsDjvuSource()
    {
        var page = EbookDjvuText.Parse(SmyslovPage)[0]! with { Number = 60 };
        var diagram = new EbookDiagram
        {
            Id = 7, Page = 60, X = 0.3, Y = 0.7, W = 0.4, H = 0.25,
            Fen = "rnbq1rk1/ppp1ppbp/5np1/8/2QP4/2N2N2/PP2PPPP/R1B1KB1R w KQ - 0 7",
        };
        var det = EbookGameScanService.Detect([diagram], null, ds =>
        {
            var items = new List<GameTextItem>();
            EbookGameStreams.Place(items, 60, EbookDjvuText.Lines(page, out var split), ds, page.Width, page.Height, split);
            return items;
        }, CancellationToken.None, EbookGameScanService.DjvuSource);
        var link = Assert.Single(det.Links);
        Assert.Equal(7, link.DiagramId);
        Assert.Equal(12, link.Ply);
        Assert.Equal(EbookGameScanService.DjvuSource, det.Games[link.Game].Source);
    }
}
