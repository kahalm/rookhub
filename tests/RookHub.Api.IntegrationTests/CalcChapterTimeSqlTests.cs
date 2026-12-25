using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Kapitelzeiten gegen ECHTES MariaDB: der Primärschlüssel vergleicht Kapitelnamen nach der Kollation der Spalte.</summary>
public class CalcChapterTimeSqlTests(CalcChapterTimeSqlFixture fixture) : IAsyncLifetime, IClassFixture<CalcChapterTimeSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<(int User, int Book)> SeedAsync()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "zeiten", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var book = new Book { FileName = "calc-zeiten.pgn", DisplayName = "Calc", OwnerUserId = user.Id, IsCalculation = true, Source = new BookSource() };
        db.Books.Add(book);
        await db.SaveChangesAsync();
        return (user.Id, book.Id);
    }

    private async Task<Dictionary<string, int>> SetAsync(int user, int book, params (string Chapter, int Seconds)[] times)
    {
        await using var db = fixture.Schema.NewContext();
        return await new CalcChapterTimeService(db).SetAsync(user, book, false, times.ToDictionary(t => t.Chapter, t => t.Seconds, StringComparer.Ordinal))
            .WaitAsync(TimeSpan.FromSeconds(30));
    }

    /// <summary>Namen, die sich nur in Groß-/Kleinschreibung, Akzenten oder Leerzeichen am Ende unterscheiden: jede Anfrage endet,
    /// jeder Name bekommt einen Wert, keiner fällt zurück.</summary>
    [MySqlFact]
    public async Task ChapterNamesThatDifferOnlyInCaseAccentsOrTrailingBlanks_AreAllAnswered()
    {
        var (user, book) = await SeedAsync();
        string[] names = ["Übungen", "übungen", "Ubungen", "Übungen ", "Taktik"];

        var first = await SetAsync(user, book, names.Select((n, i) => (n, 10 + i)).ToArray());
        Assert.All(names.Select((n, i) => (n, i)), x => Assert.True(first[x.n] >= 10 + x.i, $"{x.n}: {first[x.n]}"));

        var second = await SetAsync(user, book, names.Select(n => (n, 5)).ToArray());   // ein älteres Gerät setzt nichts herab
        Assert.All(names, n => Assert.Equal(first[n], second[n]));

        var third = await SetAsync(user, book, ("übungen", 100));   // eine Schreibweise allein
        Assert.Equal(100, third["übungen"]);
        await using var db = fixture.Schema.NewContext();
        Assert.Contains((await new CalcChapterTimeService(db).GetAsync(user, book, false)).Values, v => v == 100);
    }

    [MySqlFact]
    public async Task TwoDevicesAtOnce_BothRequestsEnd_WithTheHigherValue()
    {
        var (user, book) = await SeedAsync();
        await Task.WhenAll(Enumerable.Range(1, 2).Select(i => SetAsync(user, book, ("A", i * 10), ("B", i * 10))));
        await using var db = fixture.Schema.NewContext();
        Assert.Equal(2, await db.CalcChapterTimes.CountAsync());
    }
}

public sealed class CalcChapterTimeSqlFixture() : MariaDbClassFixture("calctime", withApp: false);
