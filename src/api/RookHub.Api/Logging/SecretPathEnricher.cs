using Serilog.Core;
using Serilog.Events;

namespace RookHub.Api.Logging;

/// <summary>
/// Wendet <see cref="SecretPathMask"/> auf die Eigenschaften an, die eine Adresse tragen. <c>RequestPath</c> hängt über den
/// Protokoll-Bereich von ASP.NET Core an jeder Meldung innerhalb einer Anfrage, darum am Wurzel-Logger statt je Aufrufstelle.
/// Eine neue Eigenschaft mit einer Adresse heißt <c>Path</c> oder kommt hier dazu.
/// </summary>
public sealed class SecretPathEnricher : ILogEventEnricher
{
    private static readonly string[] Properties = ["RequestPath", "Path", "ClientLogUrl", "ClientLogDetail"];

    public void Enrich(LogEvent logEvent, ILogEventPropertyFactory propertyFactory)
    {
        foreach (var name in Properties)
        {
            if (!logEvent.Properties.TryGetValue(name, out var value) || value is not ScalarValue { Value: string text }) continue;
            var masked = SecretPathMask.Mask(text);
            if (!ReferenceEquals(masked, text)) logEvent.AddOrUpdateProperty(new LogEventProperty(name, new ScalarValue(masked)));
        }
    }
}
