using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Zwischendateien eines hart beendeten Laufs verschwinden beim nächsten Start; fertige Dateien und laufende Arbeit bleiben.</summary>
public class EbookTempFilesTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private string Put(string relative, bool old)
    {
        var path = Path.Combine(_kit.Root, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "x");
        if (old) File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddHours(-2));
        return path;
    }

    [Fact]
    public void CleanUp_RemovesOldLeftovers_KeepsEverythingElse()
    {
        string[] gone = [Put("converted/7.pdf.part", true), Put("converted/8.pdf.part.Ab12Cd", true), Put("converted/9.en.epub.part", true),
            Put("covers/7.cover.tmp", true), Put("covers/7.cover.head.pdf", true), Put("covers/7.cover.p3.jpg", true)];
        var pages = Path.GetDirectoryName(Put("converted/7.pdf.part.pages/p-01.jpg", true))!;
        Directory.SetLastWriteTimeUtc(pages, DateTime.UtcNow.AddHours(-2));
        string[] kept = [Put("converted/7.pdf", true), Put("converted/9.en.epub", true), Put("covers/7.cover", true), Put("files/a.part", true),
            Put("converted/10.pdf.part", false)];

        EbookTempFiles.CleanUp(_kit.Root, DateTime.UtcNow.AddHours(-1), NullLogger.Instance);

        Assert.DoesNotContain(gone, File.Exists);
        Assert.False(Directory.Exists(pages));
        Assert.All(kept, f => Assert.True(File.Exists(f), f));
    }

    [Fact]
    public void CleanUp_PageFolders_OnlyThoseOfEndedProcesses()
    {
        var before = DateTime.UtcNow.AddDays(-20);   // weit zurück: parallele Tests haben eigene, neuere Ordner
        string Folder(string name)
        {
            var dir = Path.Combine(Path.GetTempPath(), name);
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir, "p-1.pgm"), "x");
            Directory.SetLastWriteTimeUtc(dir, before.AddDays(-1));
            return dir;
        }
        var id = Guid.NewGuid().ToString("N");
        var ended = Folder($"rh-scan-999999999-{id}");
        var own = Folder($"rh-page-{Environment.ProcessId}-{id}");   // im Container hat der neue Prozess dieselbe Nummer wie der alte
        var older = Folder($"rh-scan-{id}");
        var running = Folder($"rh-scan-1-{id}");
        var recent = EbookTempFiles.CreateDirectory("scan");
        try
        {
            EbookTempFiles.CleanUp(null, before, NullLogger.Instance);
            Assert.DoesNotContain(new[] { ended, own, older }, Directory.Exists);
            Assert.True(Directory.Exists(recent));
            if (OperatingSystem.IsLinux() && Environment.ProcessId != 1) Assert.True(Directory.Exists(running));
        }
        finally { foreach (var d in new[] { running, recent }) if (Directory.Exists(d)) Directory.Delete(d, true); }
    }

    [Fact]
    public void DeleteBeside_RemovesOnlyTheToolsOwnPartFiles()
    {
        var output = Put("converted/7.pdf.part", false);
        var beside = Put("converted/7.pdf.part.X1y2Z3", false);
        var other = Put("converted/77.pdf.part.X1y2Z3", false);
        EbookTempFiles.DeleteBeside(output);
        Assert.True(File.Exists(output) && File.Exists(other));
        Assert.False(File.Exists(beside));
    }
}
