using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Authorization;
using RookHub.Api.Models;
using RookHub.Api.Services.League;

namespace RookHub.Api.Controllers.League;

/// <summary>
/// Saisonbericht einer eigenen Mannschaft (1.048.0, <see cref="LeagueSeasonReport"/>): lesen mit <see cref="Permissions.LeagueView"/>
/// im Verein von <c>?club=</c> — beide Fassungen (intern/öffentlich) bleiben vorerst hinter diesem Recht, es gibt keinen Teilen-Link.
/// Texte hochladen/löschen nur Admins (<see cref="LeagueSeasonReportTexts"/>).
/// </summary>
[ApiController]
[Route("api/league/club/report")]
[Authorize]
public class LeagueSeasonReportController(LeagueClubResolver clubs, LeagueSeasonReport report, LeagueSeasonReportTexts texts) : BaseApiController
{
    private async Task<IActionResult> WithClubAsync(CancellationToken ct, Func<LeagueClub, Task<IActionResult>> run)
    {
        var (c, error) = await LeagueClubAsync(clubs, ct);
        return c is null ? error! : await run(c);
    }

    /// <summary>Ligen mit eigener Mannschaft (jüngste Saison zuerst) und die Vorgabe → <c>{ leagues[{ tnr, name, season, level, teams,
    /// rounds, played }], defaultTnr, defaultTeam }</c>.</summary>
    [HttpGet("options")]
    [HasPermission(Permissions.LeagueView)]
    public Task<IActionResult> Options(CancellationToken ct) => WithClubAsync(ct, async c => Ok(await report.OptionsAsync(c, ct)));

    /// <summary>Der Bericht (<see cref="LeagueSeasonReport.Report"/>); <c>upTo</c> = höchstens bis zu dieser Runde. 404 Liga unbekannt
    /// oder ohne eigene Mannschaft (<c>team</c> muss eine eigene sein).</summary>
    [HttpGet("")]
    [HasPermission(Permissions.LeagueView)]
    public Task<IActionResult> Get([FromQuery] int tnr, [FromQuery] string? team, [FromQuery] int? upTo, CancellationToken ct) =>
        WithClubAsync(ct, async c => await report.BuildAsync(c, tnr, string.IsNullOrWhiteSpace(team) ? null : team.Trim(), upTo, ct) is { } r
            ? Ok(r) : NotFound(new { reason = "noTeam" }));

    /// <summary>Texte einer Fassung hochladen (ersetzt sie) — Rumpf = das Dokument (<see cref="LeagueSeasonReportTexts.Doc"/>). Nur Admins;
    /// 400 <c>{ message, code }</c> (<c>invalidJson</c>, <c>unknownMaxim</c>, <c>unknownGame</c> …), 404 ohne eigene Mannschaft.</summary>
    [HttpPut("texts")]
    [HasPermission(Permissions.LeagueView)]
    public async Task<IActionResult> PutTexts([FromQuery] int tnr, [FromQuery] string team, [FromQuery] string edition,
        [FromBody] JsonElement body, CancellationToken ct)
    {
        if (!IsAdmin) return Forbid();
        return await WithClubAsync(ct, async c =>
        {
            if (!await OwnTeamAsync(c, tnr, team, ct)) return NotFound(new { reason = "noTeam" });
            return Ok(await texts.SaveAsync(c, tnr, team.Trim(), edition, body.GetRawText(), GetUserId(), DateTime.UtcNow, ct));
        });
    }

    /// <summary>Eine Fassung löschen → 204 / 404. Nur Admins.</summary>
    [HttpDelete("texts")]
    [HasPermission(Permissions.LeagueView)]
    public async Task<IActionResult> DeleteTexts([FromQuery] int tnr, [FromQuery] string team, [FromQuery] string edition, CancellationToken ct)
    {
        if (!IsAdmin) return Forbid();
        return await WithClubAsync(ct, async c =>
            await texts.DeleteAsync(c.Id, tnr, (team ?? "").Trim(), edition, ct) ? NoContent() : NotFound());
    }

    private async Task<bool> OwnTeamAsync(LeagueClub c, int tnr, string? team, CancellationToken ct) =>
        !string.IsNullOrWhiteSpace(team) && c.OwnsTeam(team.Trim())
        && (await report.OptionsAsync(c, ct)).Leagues.Any(l => l.Tnr == tnr && l.Teams.Contains(team.Trim()));
}
