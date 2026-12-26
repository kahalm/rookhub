using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Die Kopie der Vorlage (<see cref="MariaDbTemplate"/>, Issue #49) muss dasselbe sein wie ein selbst migriertes
/// Schema, sonst prüfen gut 50 Testklassen etwas anderes als das, was der Deploy anlegt.
/// </summary>
public class MariaDbTemplateTests
{
    [MySqlFact]
    public async Task CopyInto_GivesTheSameTablesAndRowsAsMigrating()
    {
        await using var migrated = await MariaDbSchema.CreateAsync("tplm");
        await using (var db = migrated.NewContext()) await db.Database.MigrateAsync();
        await using var copied = await MariaDbSchema.CreateAsync("tplc");
        await MariaDbTemplate.CopyIntoAsync(copied);

        var expected = await DescribeAsync(migrated, withChecksum: false);
        var actual = await DescribeAsync(copied, withChecksum: false);

        Assert.NotEmpty(expected);
        Assert.Equal(expected.Keys.Order(), actual.Keys.Order());
        foreach (var (table, definition) in expected) Assert.Equal(definition, actual[table]);
        // Mindestens der Verlauf der Migrationen hat Zeilen; ohne ihn migrierte ein Test alles noch einmal.
        Assert.Contains("__EFMigrationsHistory", expected.Keys);
        Assert.DoesNotContain("rows=0", expected["__EFMigrationsHistory"]);

        // Der Inhalt der Zeilen gegen die Vorlage selbst: zwei Migrationsläufe schreiben nicht dieselben Zeitstempel.
        var template = await DescribeAsync(await MariaDbTemplate.SchemaAsync(), withChecksum: true);
        var copy = await DescribeAsync(copied, withChecksum: true);
        foreach (var (table, content) in template) Assert.Equal(content, copy[table]);
    }

    [MySqlFact]
    public async Task Template_HasNothingTheCopyLeavesOut()
    {
        // Kopiert werden Tabellen und Zeilen. Legt eine Migration eine View, einen Trigger oder eine Routine an,
        // muss MariaDbTemplate sie mitnehmen: dieser Test sagt es, bevor eine Testklasse still ohne sie läuft.
        var template = await MariaDbTemplate.SchemaAsync();
        await using var conn = new MySqlConnection(template.ConnectionString);
        await conn.OpenAsync();

        Assert.Equal(0, await CountAsync(conn, "SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE()"));
        Assert.Equal(0, await CountAsync(conn, "SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()"));
        Assert.Equal(0, await CountAsync(conn, "SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()"));
        Assert.Equal(0, await CountAsync(conn, "SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()"));
    }

    /// <summary>Je Tabelle: Definition (samt Indizes, Fremdschlüsseln, AUTO_INCREMENT) und Zeilenzahl, auf Wunsch die Prüfsumme der Zeilen.</summary>
    private static async Task<Dictionary<string, string>> DescribeAsync(MariaDbSchema schema, bool withChecksum)
    {
        await using var conn = new MySqlConnection(schema.ConnectionString);
        await conn.OpenAsync();
        var tables = new List<string>();
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'";
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync()) tables.Add(reader.GetString(0));
        }
        var result = new Dictionary<string, string>();
        foreach (var table in tables)
        {
            string definition;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = $"SHOW CREATE TABLE `{table}`";
                await using var reader = await cmd.ExecuteReaderAsync();
                await reader.ReadAsync();
                definition = reader.GetString(1);
            }
            var rows = await CountAsync(conn, $"SELECT COUNT(*) FROM `{table}`");
            string checksum;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = $"CHECKSUM TABLE `{table}`";
                await using var reader = await cmd.ExecuteReaderAsync();
                await reader.ReadAsync();
                checksum = reader.IsDBNull(1) ? "-" : reader.GetValue(1).ToString()!;
            }
            // Zeilen sortiert: beim Neuanlegen stellt MariaDB eindeutige Indizes vor die übrigen. Die Reihenfolge der
            // Indizes sagt nichts über das Schema; dass die Spalten gleich stehen, zeigt die Prüfsumme der Zeilen.
            var lines = definition.Split('\n').Select(l => l.Trim().TrimEnd(',')).Order(StringComparer.Ordinal);
            result[table] = $"{string.Join('\n', lines)}\nrows={rows}{(withChecksum ? $"\nchecksum={checksum}" : "")}";
        }
        return result;
    }

    private static async Task<long> CountAsync(MySqlConnection conn, string sql)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }
}
