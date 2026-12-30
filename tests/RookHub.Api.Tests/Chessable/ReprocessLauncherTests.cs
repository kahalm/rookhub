using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Chessable;

/// <summary>Laufanzeige des Aktualisieren-Banners: der Launcher hält je Sektion und Nutzer EINEN Lauf samt
/// Fortschritt und gibt ihn nach dem Ende wieder frei.</summary>
public class ReprocessLauncherTests
{
    [Fact]
    public async Task LaunchRepertoires_TracksRunUntilFinished_ThenReleasesIt()
    {
        var dbName = Guid.NewGuid().ToString();
        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddScoped(sp => ReprocessTestHelper.Build(sp.GetRequiredService<AppDbContext>()));
        await using var provider = services.BuildServiceProvider();
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.Repertoires.Add(new Repertoire { UserId = 5, Name = "Old", ImportVersion = 0,
                Files = { new RepertoireFile { FileName = "a.pgn", PgnContent = "x", FileSize = 1 } } });
            await db.SaveChangesAsync();
        }
        var launcher = new ReprocessLauncher(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<ReprocessLauncher>.Instance);

        launcher.LaunchRepertoires(5, isAdmin: false, localOnly: true);
        var run = launcher.CurrentRun(ReprocessLauncher.Repertoires, 5);
        Assert.NotNull(run);   // sofort nach dem Start sichtbar (Status gleich nach der 202-Antwort)
        Assert.Null(launcher.CurrentRun(ReprocessLauncher.Courses, 5));
        Assert.Null(launcher.CurrentRun(ReprocessLauncher.Repertoires, 6));

        for (var i = 0; i < 200 && launcher.CurrentRun(ReprocessLauncher.Repertoires, 5) != null; i++)
            await Task.Delay(25);

        Assert.Null(launcher.CurrentRun(ReprocessLauncher.Repertoires, 5));
        Assert.Equal(1, run!.Total);
        Assert.Equal(1, run.Done);
        using var check = provider.CreateScope();
        Assert.Equal(ImportPipeline.CurrentVersion,
            (await check.ServiceProvider.GetRequiredService<AppDbContext>().Repertoires.SingleAsync()).ImportVersion);
    }
}
