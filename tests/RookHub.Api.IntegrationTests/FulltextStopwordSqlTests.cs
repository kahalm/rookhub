using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Library;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// <see cref="FulltextQuery"/> gegen ECHTES MariaDB: die Stoppwortliste im Code ist die, die der Index benutzt, und die
/// Bestandssuche findet mit Stoppwörtern in der Eingabe dasselbe wie ohne.
/// </summary>
public class FulltextStopwordSqlTests(FulltextStopwordSqlFixture fixture) : IAsyncLifetime, IClassFixture<FulltextStopwordSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static Task<List<string>> ReadAsync(AppDbContext db, string sql) => db.Database.SqlQueryRaw<string>(sql).ToListAsync();

    [MySqlFact]
    public async Task Rules_MatchTheIndexOfThisDatabase()
    {
        await using var db = fixture.Schema.NewContext();
        // Alle Tabellen mit Volltext-Index sind InnoDB — nur dann gilt dessen Liste (MyISAM/Aria haben eine eigene).
        var tables = await ReadAsync(db, """
            SELECT DISTINCT CONCAT(t.TABLE_NAME, ' ', t.ENGINE) AS `Value` FROM INFORMATION_SCHEMA.TABLES t
            JOIN INFORMATION_SCHEMA.STATISTICS s ON s.TABLE_SCHEMA = t.TABLE_SCHEMA AND s.TABLE_NAME = t.TABLE_NAME
            WHERE t.TABLE_SCHEMA = DATABASE() AND s.INDEX_TYPE = 'FULLTEXT'
            """);
        Assert.True(tables.Count >= 3, string.Join(", ", tables));
        Assert.All(tables, t => Assert.EndsWith(" InnoDB", t));

        var words = await ReadAsync(db, "SELECT `value` AS `Value` FROM INFORMATION_SCHEMA.INNODB_FT_DEFAULT_STOPWORD");
        Assert.Equal(words.Distinct().Order(StringComparer.Ordinal), FulltextQuery.Stopwords.Order(StringComparer.Ordinal));
        Assert.Equal("", Assert.Single(await ReadAsync(db, "SELECT COALESCE(@@GLOBAL.innodb_ft_server_stopword_table, '') AS `Value`")));
        Assert.Equal(FulltextQuery.MinWordLength.ToString(),
            Assert.Single(await ReadAsync(db, "SELECT CAST(@@innodb_ft_min_token_size AS CHAR) AS `Value`")));
    }

    [MySqlFact]
    public async Task LibrarySearch_StopwordsNeverEmptyTheResult()
    {
        await using var db = fixture.Schema.NewContext();
        LibraryGame Game(string white, string black, string evt) => new()
        {
            White = white, Black = black, Event = evt, Result = "1-0", Annotator = "Aagaard, Jacob", SourceFile = "t.pgn",
            MovesHash = Guid.NewGuid().ToString("N"), Pgn = "1. e4 *", SearchText = LibraryGameReader.SearchTextOf(white, black, evt, "Aagaard, Jacob"),
        };
        var wanted = Game("Fischer, Robert", "Spassky, Boris", "The Match of the Century");
        db.LibraryGames.AddRange(wanted, Game("Tal, Mihail", "Botvinnik, Mikhail", "World-ch"));
        await db.SaveChangesAsync();
        var service = new LibraryGameService(db, null!, null!);   // die Suche braucht nur die Datenbank

        async Task FindsAsync(string query, params string[] ignored)
        {
            var page = await service.SearchAsync(0, query, null, null, 1, 25);
            Assert.Equal(new[] { wanted.Id }, page.Items.Select(i => i.Id));
            Assert.Equal(ignored, page.Ignored);
        }
        await FindsAsync("Fischer Spassky");
        await FindsAsync("Fischer und Spassky", "und");
        await FindsAsync("Fischer und", "und");                    // mitten im Tippen: das letzte Wort ist ein Stoppwort
        await FindsAsync("the match of the century", "the", "of");

        var only = await service.SearchAsync(0, "the", null, null, 1, 25);
        Assert.Empty(only.Items);
        Assert.Equal(0, only.Total);
        Assert.Equal(new[] { "the" }, only.Ignored);
        Assert.True(only.OnlyCommonWords);
    }
}

public sealed class FulltextStopwordSqlFixture() : MariaDbClassFixture("ftstop", withApp: false);
