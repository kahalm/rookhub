using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Was für das Schreibziel als Kurs gilt: mit einem Chessable-Kurs verknüpft, mit dessen Linien-Kennungen in einer
/// hochgeladenen Datei oder mit einer Kursdatei einer anderen Lernseite (<see cref="ExternalCourseImportService.FileNameFor"/>). Dort zählen nur die Linien der eigenen Datei als eigene — sonst verdrängte der Kurs alles andere
/// (<see cref="MergedTreeService"/>) und „Auch spielen“ bliebe ohne Wirkung (<see cref="RepertoireOwnLinesService"/>).
/// </summary>
internal static class RepertoireCourse
{
    /// <remarks>Die Dateinamen stehen einzeln da, damit EF sie in LIKE übersetzt. Jede Quelle aus
    /// <see cref="ExternalCourseImportService.Sources"/> braucht hier eine Zeile (<c>MergedTreeServiceTests</c>).</remarks>
    public static readonly Expression<Func<Repertoire, bool>> Rule = r =>
        (r.ChessableCourseId != null && r.ChessableCourseId != "")
        || r.Files.Any(f => !f.IsOwnLines && (f.HasChessableOid
            || f.FileName.StartsWith("chessly-")
            || f.FileName.StartsWith("chessiverse-")
            || f.FileName.StartsWith("chesscom-")));

    /// <summary>Wie <see cref="Rule"/>, dazu ältere Chessable-Dateien ohne Kennung, erkennbar am Namen: für alles, was die hochgeladene
    /// Datei verändert, denn ein erneutes Holen des Kurses ersetzt sie.</summary>
    public static async Task<bool> IsAsync(AppDbContext db, Repertoire rep, IEnumerable<string> fileNames, CancellationToken ct) =>
        ImportReprocessService.ResolveRepertoireBid(rep.ChessableCourseId, fileNames) != null
        || await db.Repertoires.Where(Rule).AnyAsync(r => r.Id == rep.Id, ct);
}
