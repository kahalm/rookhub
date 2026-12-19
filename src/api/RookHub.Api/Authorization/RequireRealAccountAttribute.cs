using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Authorization;

/// <summary>
/// Lehnt Anfragen eines Gastprofils (RepCheck ohne RookHub-Konto, 1.171.0) mit 403 und Code
/// <see cref="ErrorCode"/> ab — für alles, was ein echtes Konto braucht (Teilen, gespeicherte Partien).
/// Erkannt am Claim <see cref="ApiTokenAuthenticationHandler.GuestClaim"/>; JWT-Nutzer sind nie Gäste
/// (ein Gast kann sich nicht anmelden).
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequireRealAccountAttribute : Attribute, IActionFilter
{
    /// <summary>Vertrag mit RepCheck: <c>code</c>/<c>error</c> der 403-Antwort.</summary>
    public const string ErrorCode = "guest_account";

    public static bool IsGuest(System.Security.Claims.ClaimsPrincipal? user) =>
        user?.HasClaim(ApiTokenAuthenticationHandler.GuestClaim, "1") == true;

    public static ObjectResult Forbidden() => new(new
    {
        code = ErrorCode,
        error = ErrorCode,
        message = "This needs a RookHub account. Connect RepCheck with your account first.",
    }) { StatusCode = StatusCodes.Status403Forbidden };

    public void OnActionExecuting(ActionExecutingContext context)
    {
        if (IsGuest(context.HttpContext.User)) context.Result = Forbidden();
    }

    public void OnActionExecuted(ActionExecutedContext context) { }
}
