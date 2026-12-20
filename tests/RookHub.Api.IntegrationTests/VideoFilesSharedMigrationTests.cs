using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// <c>VideoFilesShared</c> (1.181.0): vorhandene Videos werden je Zeile zu einer eigenen Datei (Id gleich, nicht teilbar),
/// die Verknüpfung zeigt darauf, Datei-Spalten wandern aus <c>UserVideos</c>. Auch Zurück und erneut Vorwärts geht.
/// </summary>
public class VideoFilesSharedMigrationTests
{
    [MySqlFact]
    public async Task VideoFilesShared_UebernimmtAltbestand_undLaeuftZurueckUndWieder()
    {
        await using var schema = await MariaDbSchema.CreateAsync("videofiles");
        await using var db = schema.NewContext();

        var alle = db.Database.GetMigrations().ToList();
        var index = alle.FindIndex(m => m.EndsWith("VideoFilesShared", StringComparison.Ordinal));
        Assert.True(index > 0, "Migration VideoFilesShared nicht gefunden");
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(alle[index - 1]);

        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO AppUsers (Username, PasswordHash, CreatedAt, IsAdmin) VALUES ('vid', 'x', NOW(), 0)
            """);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO UserVideos (UserId, Source, VimeoId, Title, DurationSec, Height, SizeBytes, FileName, SubtitleLangs, Transcript, CreatedAt)
            SELECT Id, 'chessly', '1037656602', 'Study 1', 536.6, 1080, 69810598, '23/abc.mp4', 'en-x-autogen', 'Hallo.', NOW()
            FROM AppUsers WHERE Username = 'vid'
            """);

        await db.Database.MigrateAsync();

        var v = await db.UserVideos.AsNoTracking().Include(x => x.File).SingleAsync();
        Assert.NotNull(v.File);
        Assert.Equal(v.Id, v.VideoFileId);
        Assert.Equal(("23/abc.mp4", 536.6, 1080, 69810598L, "en-x-autogen", "Hallo."),
            (v.File!.FileName, v.File.DurationSec, v.File.Height, v.File.SizeBytes, v.File.SubtitleLangs, v.File.Transcript));
        Assert.Null(v.File.HeadBytes);
        Assert.Null(v.File.ProofSha256);

        // Zurück: Spalten wieder in UserVideos; erneut vorwärts: dieselbe Lage.
        await migrator.MigrateAsync(alle[index - 1]);
        await db.Database.MigrateAsync();
        db.ChangeTracker.Clear();
        var again = await db.UserVideos.AsNoTracking().Include(x => x.File).SingleAsync();
        Assert.Equal("23/abc.mp4", again.File!.FileName);
        Assert.Equal(1, await db.VideoFiles.CountAsync());
    }
}
