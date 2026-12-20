using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Filters;

/// <summary>
/// RepCheck-Nutzungstrichter (1.180.0): nach jedem ERFOLGREICHEN Aufruf der Extension-Fläche mit einem API-Token (Claim
/// <c>scope</c>; die Web-App mit JWT zählt nicht) den Aktivitätstag und — je Aktion — den Meilenstein vermerken
/// (<see cref="ExtensionUsage.RecordAsync"/>). Keine Inhalte, keine IP. Ein Fehler hier lässt die Antwort nie scheitern.
/// </summary>
public sealed class ExtensionUsageFilter(AppDbContext db, ILogger<ExtensionUsageFilter> logger) : IAsyncActionFilter
{
    /// <summary>Aktion → Meilenstein (Literalliste, Test spiegelt sie).</summary>
    internal static readonly IReadOnlyDictionary<string, ExtensionMilestoneKind> Milestones = new Dictionary<string, ExtensionMilestoneKind>
    {
        ["ImportExternalCourse"] = ExtensionMilestoneKind.CourseImport,
        ["ChessableIngest"] = ExtensionMilestoneKind.CourseImport,
        ["ChessableIngestChunk"] = ExtensionMilestoneKind.CourseImport,
        ["ChessableIngestLive"] = ExtensionMilestoneKind.CourseImport,
        ["SaveGame"] = ExtensionMilestoneKind.SavedGame,
        ["RecordTrainingActivity"] = ExtensionMilestoneKind.Training,
    };

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var executed = await next();
        try
        {
            var user = context.HttpContext.User;
            if (user.FindFirst("scope") is null) return;
            if (!int.TryParse(user.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var userId)) return;
            if (executed.Exception is not null && !executed.ExceptionHandled) return;
            var status = executed.Result is IStatusCodeActionResult s ? s.StatusCode ?? 200 : 200;
            if (status is < 200 or >= 300) return;
            var action = (context.ActionDescriptor as ControllerActionDescriptor)?.ActionName ?? string.Empty;
            await ExtensionUsage.RecordAsync(db, userId, KindFor(action, context.ActionArguments, executed.Result), DateTime.UtcNow,
                context.HttpContext.RequestAborted);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "RepCheck-Trichter: Aufruf nicht vermerkt");
        }
    }

    internal static ExtensionMilestoneKind? KindFor(string action, IDictionary<string, object?> args, IActionResult? result)
    {
        if (action == "AnalyzeGame")
            return (result as ObjectResult)?.Value is AnalyzeGameResponseDto { Code: null } ? ExtensionMilestoneKind.Analyze
                : ExtensionMilestoneKind.AnalyzeAttempt;
        if (action == "SetUseForExtension")
            return args.Values.OfType<ExtensionUseForExtensionInputDto>().Any(d => d.UseForExtension == true)
                ? ExtensionMilestoneKind.Marked : null;
        return Milestones.TryGetValue(action, out var kind) ? kind : null;
    }
}
