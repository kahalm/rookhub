using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Services.Social.YearReviews;

namespace RookHub.Api.Controllers.Social;

/// <summary>Jahresrückblick des eigenen Kontos und der öffentliche Link darauf (<c>docs/api/jahresrueckblick.md</c>).</summary>
[ApiController]
[Route("api/year-review")]
[Authorize]
public class YearReviewController(YearReviewService service) : BaseApiController
{
    [HttpGet("{year:int}")]
    public async Task<ActionResult<OwnYearReviewDto>> Get(int year, CancellationToken ct)
        => Ok(await service.GetOwnAsync(GetUserId(), year, ct));

    /// <summary>Zeitzone des Browsers merken und fällige Werte von chess.com, Lichess und FIDE im Hintergrund holen lassen.</summary>
    [HttpPost("{year:int}/refresh")]
    public async Task<ActionResult<YearReviewPendingDto>> Refresh(int year, [FromBody] YearReviewRefreshDto dto, CancellationToken ct)
        => Ok(new YearReviewPendingDto(await service.RequestExternalAsync(GetUserId(), year, dto.TimeZone, ct)));

    /// <summary>Eigene Ergänzungen und Auswahl der Partie.</summary>
    [HttpPut("{year:int}/settings")]
    public async Task<ActionResult<OwnYearReviewDto>> Save(int year, [FromBody] YearReviewSettingsDto dto, CancellationToken ct)
        => Ok(await service.SaveSettingsAsync(GetUserId(), year, dto, ct));

    /// <summary>Eigene Siege des Jahres, zur Auswahl als „bester Sieg“.</summary>
    [HttpGet("{year:int}/wins")]
    public async Task<ActionResult<List<YearReviewWinOptionDto>>> Wins(int year, CancellationToken ct)
        => Ok(await service.WinOptionsAsync(GetUserId(), year, ct));

    /// <summary>Öffentlichen Link ein- oder ausschalten.</summary>
    [HttpPut("{year:int}/share")]
    [DenyWhileImpersonating]
    public async Task<ActionResult<YearReviewShareDto>> Share(int year, [FromBody] YearReviewShareInputDto dto, CancellationToken ct)
        => Ok(new YearReviewShareDto(await service.SetSharedAsync(GetUserId(), year, dto.Enabled, ct)));

    /// <summary>Öffentlicher Link <c>/year/{token}</c>: genau die Folien, keine Einstellungen. 404 = unbekannt oder ausgeschaltet.</summary>
    [HttpGet("shared/{token}")]
    [AllowAnonymous]
    public async Task<ActionResult<YearReviewDto>> Shared(string token, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        return await service.GetSharedAsync(token, ct) is { } dto ? Ok(dto) : NotFound();
    }
}
