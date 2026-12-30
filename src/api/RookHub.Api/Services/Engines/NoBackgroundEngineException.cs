namespace RookHub.Api.Services.Engines;

/// <summary>
/// Für einen Auftrag ohne genannte Engine gibt es keine Hintergrund-Engine (<see cref="AnalysisJobService.CreateAsync"/>).
/// Eigener Typ, weil die Pumpe der Partie-Analysen diesen Fall (Partie gescheitert) vom vollen Deckel (später weiter)
/// unterscheiden muss — beides kam als <see cref="InvalidOperationException"/> und wurde am Meldungstext getrennt.
/// Abgeleitet davon, damit jeder Aufrufer, der die Oberklasse fängt, unverändert weiterläuft.
/// </summary>
public sealed class NoBackgroundEngineException() : InvalidOperationException("No background engine configured");
