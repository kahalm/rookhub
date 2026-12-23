using System.Linq.Expressions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Was für das Schreibziel als Kurs gilt: mit einem Chessable-Kurs verknüpft oder mit dessen Linien-Kennungen in einer
/// hochgeladenen Datei. Dort zählen nur die Linien der eigenen Datei als eigene — sonst verdrängte der Kurs alles andere
/// (<see cref="MergedTreeService"/>) und „Auch spielen“ bliebe ohne Wirkung (<see cref="RepertoireOwnLinesService"/>).
/// </summary>
internal static class RepertoireCourse
{
    public static readonly Expression<Func<Repertoire, bool>> Rule = r =>
        (r.ChessableCourseId != null && r.ChessableCourseId != "")
        || r.Files.Any(f => !f.IsOwnLines && f.HasChessableOid);
}
