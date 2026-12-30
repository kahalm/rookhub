using System.Linq.Expressions;
using RookHub.Api.Models;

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
}
