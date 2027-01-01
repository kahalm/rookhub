using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Controllers.Courses;

/// <summary>Kurse von Hand: Linien anlegen und ändern, Kurs kopieren, eigenen Fortschritt setzen (<c>docs/api/kurs-editor.md</c>).</summary>
[ApiController]
[Route("api/courses")]
[Authorize]
public class CourseEditorController(CourseLineEditService lines, CourseManualProgressService progress) : BaseApiController
{
    /// <summary>Eigene Kurse, in die sich Linien schreiben lassen (Ziel von „In Kurs übernehmen“).</summary>
    [HttpGet("editable")]
    public async Task<ActionResult<List<EditableCourseDto>>> Editable(CancellationToken ct) => Ok(await lines.GetEditableAsync(GetUserId(), ct));

    [HttpGet("{bookId:int}/lines/{lineId:int}/edit")]
    public async Task<ActionResult<CourseLineEditDto>> GetLine(int bookId, int lineId, CancellationToken ct)
        => Ok(await lines.GetAsync(GetUserId(), bookId, lineId, IsAdmin, ct));

    [HttpPost("{bookId:int}/lines/authored")]
    public async Task<ActionResult<CourseLineEditDto>> CreateLine(int bookId, [FromBody] SaveCourseLineDto dto, CancellationToken ct)
        => Ok(await lines.CreateAsync(GetUserId(), bookId, dto, IsAdmin, ct));

    /// <summary>409 (<c>course_line_changed</c>), wenn die Linie seit dem Lesen geändert wurde.</summary>
    [HttpPut("{bookId:int}/lines/{lineId:int}")]
    public async Task<ActionResult<CourseLineEditDto>> UpdateLine(int bookId, int lineId, [FromBody] SaveCourseLineDto dto, CancellationToken ct)
        => Ok(await lines.UpdateAsync(GetUserId(), bookId, lineId, dto, IsAdmin, ct));

    /// <summary>Linien einem vorhandenen oder neuen Kapitel zuordnen.</summary>
    [HttpPut("{bookId:int}/lines/chapter")]
    public async Task<IActionResult> MoveLines(int bookId, [FromBody] MoveCourseLinesDto dto, CancellationToken ct)
        => Ok(new { moved = await lines.MoveToChapterAsync(GetUserId(), bookId, dto, IsAdmin, ct) });

    [HttpPost("{bookId:int}/copy")]
    public async Task<ActionResult<CourseListItemDto>> Copy(int bookId, [FromBody] CopyCourseDto dto, CancellationToken ct)
        => Ok(await lines.CopyAsync(GetUserId(), bookId, dto, IsAdmin, ct));

    /// <summary>Linien oder ein Kapitel im EIGENEN Fortschritt als gelöst/ungelöst markieren; Lesezugriff genügt.</summary>
    [HttpPut("{bookId:int}/solved")]
    public async Task<ActionResult<CourseSolvedChangeDto>> SetSolved(int bookId, [FromBody] SetCourseSolvedDto dto, CancellationToken ct)
        => Ok(await progress.SetAsync(GetUserId(), bookId, dto, IsAdmin, ct));

    [HttpPost("{bookId:int}/solved/undo/{undoId}")]
    public async Task<IActionResult> UndoSolved(int bookId, string undoId, CancellationToken ct)
    {
        await progress.UndoAsync(GetUserId(), bookId, undoId, ct);
        return NoContent();
    }
}
