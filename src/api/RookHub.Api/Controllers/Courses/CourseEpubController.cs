using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Controllers.Courses;

/// <summary>„Als E-Book herunterladen (EPUB)“ auf der Kursseite (<see cref="CourseEpubExportService"/>).</summary>
[ApiController]
[Route("api/courses")]
[Authorize]
public class CourseEpubController : BaseApiController
{
    private readonly CourseEpubExportService _epub;

    public CourseEpubController(CourseEpubExportService epub) => _epub = epub;

    /// <summary>Kurs als EPUB 3. <c>mode</c> = <c>alternate</c> (Brett, umblättern, Lösung), <c>lines</c> (Kapitel mit
    /// Linien und Diagrammen) oder leer = automatisch; <c>lang</c> = Sprache der Beschriftungen. Nur Besitzer/Admin (403),
    /// ohne Lesezugriff oder Kalkulationsbuch 404. Der gewählte Modus steht im Kopf <c>X-Epub-Mode</c>.</summary>
    [HttpGet("{bookId:int}/epub")]
    public async Task<IActionResult> Download(int bookId, [FromQuery] string? mode, [FromQuery] string? lang, CancellationToken ct)
    {
        var file = await _epub.ExportAsync(GetUserId(), bookId, IsAdmin, mode, lang, ct);
        Response.Headers["X-Epub-Mode"] = file.Stats.Mode == CourseEpubMode.Alternate ? "alternate" : "lines";
        return File(file.Content, "application/epub+zip", file.FileName);
    }
}
