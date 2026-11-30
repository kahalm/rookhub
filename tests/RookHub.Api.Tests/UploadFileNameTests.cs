using RookHub.Api.Services;

namespace RookHub.Api.Tests;

/// <summary>d12-rk-pgn-filename-drops-umlaut: Umlaute und ß bleiben im gespeicherten Namen, Pfadteile nicht (S-14).</summary>
public class UploadFileNameTests
{
    [Theory]
    [InlineData("Weiß Königsindisch.pgn", "Weiß Königsindisch.pgn")]
    [InlineData("Weiß – Königsindisch.pgn", "Weiß – Königsindisch.pgn")]
    [InlineData("Šahovski otvori (2024).pgn", "Šahovski otvori (2024).pgn")]
    [InlineData("game1.pgn", "game1.pgn")]
    [InlineData("../x.pgn", "x.pgn")]
    [InlineData("..\\..\\etc\\x.pgn", "x.pgn")]
    [InlineData("/etc/passwd", "passwd")]
    [InlineData("a<b>c|d?.pgn", "a_b_c_d_.pgn")]
    [InlineData("a\u0000b.pgn", "a_b.pgn")]
    [InlineData("  ..  ", "upload.pgn")]
    [InlineData("..", "upload.pgn")]
    [InlineData("", "upload.pgn")]
    [InlineData(null, "upload.pgn")]
    public void Sanitize_KeepsLettersOfAllScripts_DropsPathAndSpecials(string? input, string expected)
    {
        Assert.Equal(expected, UploadFileName.Sanitize(input));
    }

    [Fact]
    public void Sanitize_CollapsesRepeatedUnderscores_AndCapsLength()
    {
        Assert.Equal("a_b.pgn", UploadFileName.Sanitize("a***b.pgn"));
        Assert.Equal(UploadFileName.MaxLength, UploadFileName.Sanitize(new string('ä', 400) + ".pgn").Length);
    }
}
