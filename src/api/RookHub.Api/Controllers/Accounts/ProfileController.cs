using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Authorization;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Tournaments;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Accounts;
using RookHub.Api.Models;
using RookHub.Api.DTOs.Tournaments;

namespace RookHub.Api.Controllers.Accounts;

[ApiController]
[Route("api/profile")]
[Authorize]
public class ProfileController : BaseApiController
{
    private readonly ProfileService _profileService;
    private readonly PlayerSearchService _playerSearchService;
    private readonly DiscordLinkService _discordLink;
    private readonly ApiTokenService _apiTokens;

    public ProfileController(ProfileService profileService, PlayerSearchService playerSearchService, DiscordLinkService discordLink, ApiTokenService apiTokens)
    {
        _profileService = profileService;
        _playerSearchService = playerSearchService;
        _discordLink = discordLink;
        _apiTokens = apiTokens;
    }

    // ── API-Tokens (Personal Access Tokens fuer Extensions / Skripte) ───────────────

    [HttpGet("tokens")]
    public async Task<ActionResult<List<ApiTokenDto>>> ListTokens()
        => Ok(await _apiTokens.ListAsync(GetUserId()));

    [HttpPost("tokens")]
    [DenyWhileImpersonating]
    public async Task<ActionResult<ApiTokenCreatedDto>> CreateToken([FromBody] CreateApiTokenDto dto,
        [FromServices] PermissionResolver? permissions = null)
    {
        // Diagramm-Worker-Token (0.870.0) holen ganze Bücher — nur wer die Bibliothek verwaltet, darf so einen anlegen.
        if (dto.Scope == ApiTokenService.DiagramScope && !await HasPermissionAsync(permissions, Permissions.EbooksManage))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Scope 'diagrams' requires the permission ebooks.manage." });
        try
        {
            return Ok(await _apiTokens.CreateAsync(GetUserId(), dto.Name, dto.Scope, dto.ExpiresInDays));
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(ApiErrorResponses.Body(ex));
        }
    }

    [HttpDelete("tokens/{id}")]
    public async Task<IActionResult> RevokeToken(int id)
    {
        try
        {
            await _apiTokens.RevokeAsync(GetUserId(), id);
            return NoContent();
        }
        catch (KeyNotFoundException)
        {
            return NotFound();
        }
    }

    [HttpGet]
    public async Task<ActionResult<ProfileDto>> GetMyProfile()
    {
        try
        {
            return Ok(await _profileService.GetProfileAsync(GetUserId()));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    [HttpPut]
    public async Task<ActionResult<ProfileDto>> UpdateProfile([FromBody] UpdateProfileDto dto)
    {
        // Identität im Impersonations-Kontext unantastbar: die E-Mail ist der Reset-Anker. Wer sie
        // hier ändern dürfte, könnte per „Passwort vergessen" das fremde Konto dauerhaft übernehmen
        // — genau deshalb ist change-password im Impersonations-Kontext gesperrt. Geprüft wird auf
        // ÄNDERUNG, nicht auf Anwesenheit des Feldes: die UI schickt die E-Mail bei jedem Speichern
        // mit, ein pauschales Ablehnen verbaute dem Support jede Profil-Korrektur.
        if (IsImpersonating())
        {
            // Gerätevorgaben (Anzeige, Spielweise, Kurssprache) gleicht die Oberfläche selbsttätig ab — sie gehören zum
            // Konto, das am Gerät angemeldet ist, nicht zum angesehenen. Die übrigen Felder bleiben änderbar.
            dto.UiPrefs = null;
            dto.SolveModes = null;
            dto.CourseLanguages = null;
        }
        try
        {
            return Ok(await _profileService.UpdateProfileAsync(GetUserId(), dto,
                allowEmailChange: !IsImpersonating()));
        }
        catch (LoginThrottledException ex) { return PasswordThrottled(ex); }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { message = ex.Message });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpGet("player-search")]
    public async Task<ActionResult<PlayerSearchResultDto>> SearchPlayers(
        [FromQuery] string lastName, [FromQuery] string? firstName)
    {
        if (string.IsNullOrWhiteSpace(lastName) || lastName.Trim().Length < 2)
            return BadRequest(new { message = "lastName must be at least 2 characters." });

        return Ok(await _playerSearchService.SearchAsync(lastName.Trim(), firstName?.Trim()));
    }

    /// <summary>
    /// Verknüpft das Discord-Konto anhand eines vom schach-bot signierten Tokens (`?dl=`-Param).
    /// 400 bei ungültigem/abgelaufenem Token oder deaktiviertem Feature, 409 bei Kollision.
    /// </summary>
    [HttpPost("discord/link")]
    [DenyWhileImpersonating]   // auch eine Identitätsbindung (siehe UpdateProfile)
    public async Task<ActionResult<ProfileDto>> LinkDiscord([FromBody] LinkDiscordDto dto)
    {
        var userId = GetUserId();
        var identity = _discordLink.Verify(dto.Token);
        // Ein Token aus der Zeit, als die Discord-ID noch einem ANDEREN Konto gehörte (weitergeleiteter
        // Rätsellink nach dessen Trennung), gilt wie ein ungültiges (A1-011).
        if (identity == null || await _discordLink.IsReservedForOtherAsync(identity, userId))
            return BadRequest(new { message = "Invalid or expired Discord link token." });

        try
        {
            return Ok(await _profileService.LinkDiscordAsync(userId, identity.Id, identity.Username));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpDelete("discord")]
    [DenyWhileImpersonating]
    public async Task<ActionResult<ProfileDto>> UnlinkDiscord()
    {
        try
        {
            return Ok(await _profileService.UnlinkDiscordAsync(GetUserId()));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>
    /// Löscht den eigenen Account (DSGVO): Identität/PII werden anonymisiert, die Solve-Statistik
    /// bleibt anonym erhalten. Verlangt das aktuelle Passwort zur Bestätigung (401 bei falschem). Das Haus-Konto → 409
    /// <c>house_account_delete</c>.
    /// </summary>
    [HttpDelete("account")]
    [DenyWhileImpersonating]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> DeleteAccount([FromBody] DeleteAccountDto dto)
    {
        try
        {
            await _profileService.DeleteAccountAsync(GetUserId(), dto?.Password ?? string.Empty);
            return NoContent();
        }
        catch (LoginThrottledException ex) { return PasswordThrottled(ex); }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (UnauthorizedAccessException)
        {
            return Unauthorized(new { message = "Password is incorrect." });
        }
    }
}
