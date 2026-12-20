using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Filters;

/// <summary>
/// Video-Archiv: ohne Speicherort (<c>UserVideos:Root</c> und <c>Ebooks:Root</c> leer) antwortet jeder Endpunkt 503
/// <c>{ message, code: "videos_not_configured" }</c>, statt mitten im Upload an einem fehlenden Ordner zu scheitern.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequireUserVideoStorageAttribute : Attribute, IActionFilter
{
    public const string Code = "videos_not_configured";

    public void OnActionExecuting(ActionExecutingContext context)
    {
        var paths = context.HttpContext.RequestServices.GetService<UserVideoPaths>();
        if (paths?.Root != null) return;
        context.Result = new ObjectResult(new { message = "Das Video-Archiv ist auf diesem Server nicht eingerichtet.", code = Code })
        {
            StatusCode = StatusCodes.Status503ServiceUnavailable,
        };
    }

    public void OnActionExecuted(ActionExecutedContext context) { }
}
