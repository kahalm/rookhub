using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Services;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Controllers.Accounts;

/// <summary>
/// Anmeldung bei „Real Chess Training" mit dem RookHub-Konto (siehe <see cref="RctConnectService"/>). Zwei Seiten:
/// <c>GET</c>/<c>code</c> ruft die RookHub-Oberfläche mit der Sitzung des Nutzers, <c>exchange</c>/<c>access</c>/<c>training</c> nur die
/// RCT-API mit dem gemeinsamen Geheimnis. Ohne Konfiguration gibt es die Endpunkte nicht (404).
/// </summary>
[ApiController]
[Route("api/rct-connect")]
public class RctConnectController(RctConnectService service, RctTrainingService training) : BaseApiController
{
    public const string SecretHeader = "X-Rct-Secret";

    [HttpGet]
    [Authorize]
    public async Task<ActionResult<RctConnectStatusDto>> Status(CancellationToken ct)
        => Ok(await service.GetStatusAsync(GetUserId(), ct));

    /// <summary>Einmal-Code ausstellen. Nie während „Als Nutzer einsteigen": der Admin bekäme sonst eine eigenständige,
    /// wochenlang gültige RCT-Sitzung des fremden Kontos.</summary>
    [HttpPost("code")]
    [Authorize]
    [DenyWhileImpersonating]
    [EnableRateLimiting(RateLimitPartitions.RctConnectPolicy)]
    public async Task<ActionResult<RctConnectRedirectDto>> Code(RctConnectCodeRequest req, CancellationToken ct)
    {
        if (!service.Enabled) return NotFound();
        if (!RctConnectService.IsValidRequest(req.State, req.Challenge)) return BadRequest(new { reason = "invalidRequest" });
        var url = await service.IssueAsync(GetUserId(), req.State, req.Challenge, ct);
        Response.Headers.CacheControl = "no-store";
        return url is null
            ? StatusCode(StatusCodes.Status403Forbidden, new { reason = "notAllowed" })
            : Ok(new RctConnectRedirectDto { RedirectUrl = url });
    }

    [HttpPost("exchange")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.RctConnectPolicy)]
    public async Task<ActionResult<RctIdentityDto>> Exchange(
        RctConnectExchangeRequest req, [FromHeader(Name = SecretHeader)] string? secret, CancellationToken ct)
    {
        if (!service.Enabled) return NotFound();
        if (!service.IsValidSecret(secret)) return Unauthorized();
        var identity = await service.RedeemAsync(req.Code, req.Verifier, ct);
        return identity is null ? BadRequest(new { reason = "invalidCode" }) : Ok(identity);
    }

    [HttpPost("access")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPartitions.RctConnectPolicy)]
    public async Task<ActionResult<RctConnectAccessDto>> Access(
        RctConnectAccessRequest req, [FromHeader(Name = SecretHeader)] string? secret, CancellationToken ct)
    {
        if (!service.Enabled) return NotFound();
        if (!service.IsValidSecret(secret)) return Unauthorized();
        return Ok(new RctConnectAccessDto { Allowed = await service.IsAllowedAsync(req.UserId, ct) });
    }

    /// <summary>Rechenzeit aus RCT als Tagessummen. Ungültige Meldung: 400, nichts wird gespeichert.</summary>
    [HttpPost("training")]
    [AllowAnonymous]
    [RequestSizeLimit(64 * 1024)]
    [EnableRateLimiting(RateLimitPartitions.RctTrainingPolicy)]
    public async Task<ActionResult<RctTrainingResultDto>> Training(
        RctTrainingRequest req, [FromHeader(Name = SecretHeader)] string? secret, CancellationToken ct)
    {
        if (!service.Enabled) return NotFound();
        if (!service.IsValidSecret(secret)) return Unauthorized();
        if (!training.IsValid(req.Days)) return BadRequest(new { reason = "invalidDays" });
        return Ok(await training.StoreAsync(req.Days, ct));
    }
}
