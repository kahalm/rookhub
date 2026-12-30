using RookHub.Api.Services.TournamentDirectory;

namespace RookHub.Api.Tests.TournamentDirectory;

/// <summary>Der Vermerk, zu welchem Listenstand die Detailseite gelesen wurde bzw. wie oft sie nicht zu holen war.</summary>
public class DirectoryListStateTests
{
    private static readonly DateOnly Start = new(2027, 3, 6);
    private static readonly DateTime Night = new(2026, 12, 24, 2, 0, 0, DateTimeKind.Utc);

    private static DirectoryListState Of(string? stored, string place = "Graz") => DirectoryListState.Of(stored, Start, place);

    [Fact]
    public void Of_TellsUnknownSameAndChangedApart()
    {
        var fresh = Of(null);
        Assert.True(fresh is { Unknown: true, Same: false, Changed: false, Misses: 0 });
        Assert.True(Of(fresh.Hash) is { Same: true, Changed: false, Unknown: false });
        Assert.True(Of(fresh.Hash, "Linz") is { Changed: true, Same: false, Unknown: false });
        Assert.True(Of("0123abcd") is { Unknown: true });   // Hash der Turniersuche
    }

    [Fact]
    public void Missed_WaitsLongerEachTime_UpToAMonth_AndNeverGivesUp()
    {
        string? stored = null;
        var now = Night;
        var waits = new List<int>();
        for (var i = 0; i < 9; i++)
        {
            stored = Of(stored).Missed(now);
            Assert.InRange(stored.Length, 1, 64);   // Breite der Spalte
            Assert.True(DirectoryListState.IsListHash(stored));
            var state = Of(stored);
            Assert.True(state is { Same: false, Changed: false, Unknown: false });
            Assert.False(state.Due(now));           // hoechstens einmal je Tag
            var days = 1;
            while (!state.Due(now.AddDays(days))) days++;
            waits.Add(days);
            now = now.AddDays(days);
        }
        Assert.Equal([1, 2, 4, 8, 16, 32, 32, 32, 32], waits);
    }

    [Fact]
    public void Missed_AnotherListState_StartsOver()
    {
        var stored = Of(null).Missed(Night);
        Assert.True(Of(stored, "Linz") is { Changed: true, Misses: 0 });
        Assert.True(Of(stored, "Linz").Due(Night));
    }
}
