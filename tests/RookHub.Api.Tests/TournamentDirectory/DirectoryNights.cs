using System.Globalization;
using System.Text.RegularExpressions;
using RookHub.Api.Data;

namespace RookHub.Api.Tests.TournamentDirectory;

/// <summary>Zeit vergehen lassen zwischen zwei Laeufen: die Tage der vergeblichen Detailabrufe
/// (<c>DirectoryListState</c>) ruecken entsprechend zurueck.</summary>
internal static class DirectoryNights
{
    public static async Task PassAsync(AppDbContext db, int days = 1)
    {
        foreach (var entry in db.TournamentDirectoryEntries.ToList())
            if (entry.ChangeHash is { } hash)
                entry.ChangeHash = Regex.Replace(hash, "(?<=^list:m\\d:)\\d{8}", m =>
                    DateOnly.ParseExact(m.Value, "yyyyMMdd", CultureInfo.InvariantCulture).AddDays(-days).ToString("yyyyMMdd", CultureInfo.InvariantCulture));
        await db.SaveChangesAsync();
    }
}
