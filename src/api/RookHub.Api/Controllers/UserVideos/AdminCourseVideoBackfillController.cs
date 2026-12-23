using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Controllers.UserVideos;

/// <summary>
/// Fülllauf der gemeinsamen Kursvideo-Ablage aus dem Kurs-Cache (1.196.0, <see cref="CourseVideoBackfill"/>). Nur Admins, nie aus einer
/// Impersonation; Antworten enthalten nur Zahlen und Kursnummern.
/// </summary>
[ApiController]
[Route("api/admin/course-video-backfill")]
[HasPermission(Permissions.AdminOnly)]
public class AdminCourseVideoBackfillController(CourseVideoBackfill backfill) : BaseApiController
{
    [HttpGet]
    [DenyWhileImpersonating]
    public async Task<ActionResult<CourseVideoBackfillDto>> Status(CancellationToken ct) => Ok(await backfill.StatusAsync(ct));

    /// <summary>Starten bzw. einen angehaltenen Lauf fortsetzen → 202 mit dem Stand; läuft schon einer → 409. <c>dryRun</c> ist Vorgabe.</summary>
    [HttpPost]
    [DenyWhileImpersonating]
    public async Task<ActionResult<CourseVideoBackfillDto>> Start([FromQuery] bool dryRun = true, [FromQuery] bool restart = false, CancellationToken ct = default)
        => Accepted(await backfill.StartAsync(dryRun, restart, ct)
            ?? throw new ConflictException("A backfill run is already in progress — see GET /api/admin/course-video-backfill."));

    /// <summary>Anhalten; der nächste Start derselben Art macht dort weiter.</summary>
    [HttpDelete]
    [DenyWhileImpersonating]
    public async Task<ActionResult<CourseVideoBackfillDto>> Stop(CancellationToken ct) => Ok(await backfill.StopAsync(ct));
}
