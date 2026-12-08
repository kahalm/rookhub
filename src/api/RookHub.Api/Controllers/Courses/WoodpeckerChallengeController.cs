using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Controllers.Courses;

/// <summary>Woodpecker-Sammlungen und Herausforderungen unter Freunden (docs/api/woodpecker.md).</summary>
[ApiController]
[Route("api/woodpecker")]
[Authorize]
public class WoodpeckerChallengeController : BaseApiController
{
    private readonly WoodpeckerService _service;
    private readonly WoodpeckerChallengeService _challenges;

    public WoodpeckerChallengeController(WoodpeckerService service, WoodpeckerChallengeService challenges)
    {
        _service = service;
        _challenges = challenges;
    }

    [HttpGet("collections")]
    public async Task<IActionResult> Collections(CancellationToken ct) => Ok(await _service.GetCollectionsAsync(GetUserId(), IsAdmin, ct));

    [HttpPost("collections")]
    public async Task<IActionResult> CreateCollection([FromBody] CreateWoodpeckerCollectionDto dto, CancellationToken ct) =>
        Ok(await _service.CreateCollectionAsync(GetUserId(), IsAdmin, dto, ct));

    [HttpPut("collections/{id:int}")]
    public async Task<IActionResult> RenameCollection(int id, [FromBody] RenameWoodpeckerCollectionDto dto, CancellationToken ct)
    {
        await _service.RenameCollectionAsync(GetUserId(), id, dto.Name, ct);
        return NoContent();
    }

    [HttpDelete("collections/{id:int}")]
    public async Task<IActionResult> DeleteCollection(int id, CancellationToken ct)
    {
        await _service.DeleteCollectionAsync(GetUserId(), id, ct);
        return NoContent();
    }

    /// <summary>Freunde herausfordern. Je Konto gedrosselt, gemeinsam mit Puzzle-Challenges und Freundschaftsanfragen.</summary>
    [HttpPost("collections/{id:int}/invite")]
    [EnableRateLimiting(RateLimitPartitions.UserSocialPolicy)]
    public async Task<IActionResult> Invite(int id, [FromBody] InviteWoodpeckerDto dto, CancellationToken ct) =>
        Ok(await _challenges.InviteAsync(GetUserId(), IsAdmin, id, dto, ct));

    [HttpGet("challenges")]
    public async Task<IActionResult> Challenges(CancellationToken ct) => Ok(await _challenges.OverviewAsync(GetUserId(), ct));

    [HttpGet("challenges/{id:int}")]
    public async Task<IActionResult> Challenge(int id, CancellationToken ct) => Ok(await _challenges.GetAsync(GetUserId(), id, ct));

    [HttpPost("challenges/{id:int}/accept")]
    public async Task<IActionResult> Accept(int id, [FromQuery] bool archiveCurrent = false, [FromQuery] int utcOffsetMinutes = 0, CancellationToken ct = default) =>
        Ok(await _challenges.AcceptAsync(GetUserId(), id, archiveCurrent, ct, utcOffsetMinutes));

    [HttpPost("challenges/{id:int}/decline")]
    public async Task<IActionResult> Decline(int id, CancellationToken ct)
    {
        await _challenges.DeclineAsync(GetUserId(), id, keepCollection: false, ct);
        return NoContent();
    }

    /// <summary>Nur die Sammlung übernehmen: kein Training, kein Vergleich.</summary>
    [HttpPost("challenges/{id:int}/save")]
    public async Task<IActionResult> Save(int id, CancellationToken ct)
    {
        await _challenges.DeclineAsync(GetUserId(), id, keepCollection: true, ct);
        return NoContent();
    }

    [HttpPost("challenges/{id:int}/leave")]
    public async Task<IActionResult> Leave(int id, CancellationToken ct)
    {
        await _challenges.LeaveAsync(GetUserId(), id, ct);
        return NoContent();
    }
}
