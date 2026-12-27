using System.Text;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Die Migrationen laufen EINMAL je Testprozess in ein Vorlage-Schema; jede Testklasse bekommt davon eine Kopie
/// (Issue #49). Vorher spielte jede der gut 50 <see cref="MariaDbClassFixture"/> alle Migrationen selbst ein,
/// in der CI je rund 20 s.
///
/// <para><b>Was kopiert wird</b>: jede Tabelle mit ihrer Definition aus <c>SHOW CREATE TABLE</c> (also samt
/// Indizes, FULLTEXT, Fremdschlüsseln, berechneten Spalten und dem Stand von AUTO_INCREMENT) und alle Zeilen,
/// die die Migrationen angelegt haben, einschließlich <c>__EFMigrationsHistory</c>. Ein Test, der selbst
/// migriert, findet deshalb denselben Stand vor wie bisher. Views und Trigger legt keine Migration an;
/// <c>MariaDbTemplateTests</c> schlägt an, sobald sich das ändert.</para>
///
/// <para><b>Wer die Migrationen selbst prüft</b>, nimmt weiter <see cref="MariaDbSchema.CreateAsync"/> und
/// migriert selbst, nicht diese Abkürzung.</para>
/// </summary>
public static class MariaDbTemplate
{
    private sealed record Template(MariaDbSchema Schema, string CreateSql, string[] CopySql);

    private static readonly object Gate = new();
    private static Task<Template>? _template;

    /// <summary>Füllt das leere <paramref name="target"/> mit Tabellen und Zeilen der Vorlage.</summary>
    public static async Task CopyIntoAsync(MariaDbSchema target)
    {
        Task<Template> build;
        lock (Gate) build = _template ??= BuildAsync();
        var template = await build;

        await using var conn = new MySqlConnection(target.ConnectionString);
        await conn.OpenAsync();
        // Fremdschlüssel aus: die Tabellen entstehen in beliebiger Reihenfolge. Gilt nur für diese Verbindung.
        await ExecuteAsync(conn, "SET FOREIGN_KEY_CHECKS = 0;" + template.CreateSql);
        foreach (var copy in template.CopySql)
            await ExecuteAsync(conn, copy.Replace(TargetMark, $"`{target.SchemaName}`", StringComparison.Ordinal));
        await ExecuteAsync(conn, "SET FOREIGN_KEY_CHECKS = 1;");
    }

    /// <summary>Name des Vorlage-Schemas, sobald es steht (für <c>MariaDbTemplateTests</c>).</summary>
    internal static async Task<MariaDbSchema> SchemaAsync()
    {
        Task<Template> build;
        lock (Gate) build = _template ??= BuildAsync();
        return (await build).Schema;
    }

    private const string TargetMark = "/*ziel*/";

    private static async Task<Template> BuildAsync()
    {
        var schema = await MariaDbSchema.CreateAsync("tpl");
        // Das Schema lebt bis zum Ende des Prozesses. Bleibt es nach einem Abbruch liegen, räumt es der nächste
        // Lauf wie jedes verwaiste rh_it_*-Schema weg.
        AppDomain.CurrentDomain.ProcessExit += (_, _) => schema.DisposeAsync().AsTask().GetAwaiter().GetResult();
        await using (var db = schema.NewContext()) await db.Database.MigrateAsync();

        await using var conn = new MySqlConnection(schema.ConnectionString);
        await conn.OpenAsync();

        var tables = await ListAsync(conn,
            "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
        var create = new StringBuilder();
        var copy = new List<string>();
        foreach (var table in tables)
        {
            await using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = $"SHOW CREATE TABLE `{table}`";
                await using var reader = await cmd.ExecuteReaderAsync();
                await reader.ReadAsync();
                create.Append(reader.GetString(1)).Append(';');
            }
            if (!await HasRowsAsync(conn, table)) continue;
            // Berechnete Spalten lassen sich nicht einfügen, sie entstehen in der Kopie von selbst.
            var columns = await ListAsync(conn,
                "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @t "
                + "AND IS_GENERATED = 'NEVER' ORDER BY ORDINAL_POSITION", table);
            var list = string.Join(", ", columns.Select(c => $"`{c}`"));
            copy.Add($"INSERT INTO {TargetMark}.`{table}` ({list}) SELECT {list} FROM `{schema.SchemaName}`.`{table}`");
        }
        return new Template(schema, create.ToString(), [.. copy]);
    }

    private static async Task<bool> HasRowsAsync(MySqlConnection conn, string table)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"SELECT EXISTS(SELECT 1 FROM `{table}`)";
        return Convert.ToInt64(await cmd.ExecuteScalarAsync()) == 1;
    }

    private static async Task<List<string>> ListAsync(MySqlConnection conn, string sql, string? table = null)
    {
        var result = new List<string>();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        if (table is not null) cmd.Parameters.AddWithValue("@t", table);
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync()) result.Add(reader.GetString(0));
        return result;
    }

    private static async Task ExecuteAsync(MySqlConnection conn, string sql)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        cmd.CommandTimeout = 120;
        await cmd.ExecuteNonQueryAsync();
    }
}
