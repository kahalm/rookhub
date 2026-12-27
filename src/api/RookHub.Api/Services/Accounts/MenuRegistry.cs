using RookHub.Api.Models;

namespace RookHub.Api.Services.Accounts;

/// <summary>Ein konfigurierbarer Menüeintrag mit Default-Sichtbarkeit.</summary>
public record MenuItemDef(string Key, MenuVisibilityLevel Default);

/// <summary>
/// Kanonische Liste der admin-konfigurierbaren Menüeinträge (in Anzeige-Reihenfolge).
/// Die Defaults bilden das bisherige Verhalten ab; Admins können sie überschreiben.
/// </summary>
public static class MenuRegistry
{
    public static readonly IReadOnlyList<MenuItemDef> Items = new[]
    {
        new MenuItemDef("dashboard", MenuVisibilityLevel.Registered),
        new MenuItemDef("repertoires", MenuVisibilityLevel.Registered),
        new MenuItemDef("tournaments", MenuVisibilityLevel.Registered),
        new MenuItemDef("tournament-calendar", MenuVisibilityLevel.Registered),
        new MenuItemDef("friends", MenuVisibilityLevel.Registered),
        new MenuItemDef("puzzles", MenuVisibilityLevel.All),
        new MenuItemDef("favorites", MenuVisibilityLevel.Registered),
        new MenuItemDef("worksheets", MenuVisibilityLevel.Registered),
        new MenuItemDef("training-goals", MenuVisibilityLevel.Registered),
        new MenuItemDef("analysis", MenuVisibilityLevel.All),
        // „All": die Punktepartie laeuft seit 0.459.0 auch ohne Anmeldung (kuratierter Bestand,
        // Fortschritt an einer anonymen Sitzung) — genau wie die Puzzles.
        new MenuItemDef("guess", MenuVisibilityLevel.All),
        // Endspieltrainer (/endgames): auch ohne Konto; Endspiele mit fünf Steinen fragen /api/tablebase, der Rest läuft im Browser.
        new MenuItemDef("endgames", MenuVisibilityLevel.All),
        new MenuItemDef("games", MenuVisibilityLevel.Registered),
        // Meisterpartien-Suche (1.038.0): Kopfdaten des Rohbestands sind ohnehin offen; die Züge erst nach Anmeldung.
        new MenuItemDef("master-games", MenuVisibilityLevel.All),
        new MenuItemDef("reconstruct", MenuVisibilityLevel.Registered),
        // Partieformular einlesen (0.529.0) — jede Einlesung kostet beim Modell; Tagesdeckel je Nutzer.
        new MenuItemDef("scoresheet", MenuVisibilityLevel.Registered),
        new MenuItemDef("remembered", MenuVisibilityLevel.Registered),
        // E-Book-Bibliothek (0.764.0): Sichtbarkeit JE BUCH regeln Gruppen-Freigaben; der Menüpunkt öffnet nur den Bereich.
        new MenuItemDef("ebooks", MenuVisibilityLevel.All),   // 0.778.0: auch ohne Anmeldung („Alle“-Bücher + eigene Uploads)
        // Merksätze (0.917.0): die kuratierte, literaturbelegte Liste — offen wie die Bibliothek; Buchlinks nur bei Zugriff.
        new MenuItemDef("maxims", MenuVisibilityLevel.All),
        new MenuItemDef("weekly", MenuVisibilityLevel.Registered),
        new MenuItemDef("courses", MenuVisibilityLevel.Registered),
        new MenuItemDef("woodpecker", MenuVisibilityLevel.Registered),
        // Trainerstunden (Trainingsvideos): privat je Konto — Vorgabe nur Admins; die API zeigt ohnehin nur eigene Stunden.
        new MenuItemDef("training-videos", MenuVisibilityLevel.Admin),
        new MenuItemDef("catalog", MenuVisibilityLevel.Registered),
        new MenuItemDef("leaderboards", MenuVisibilityLevel.Registered),
        // Besucher-Herkunft (Weltkarte nach Ländern): für Angemeldete, nur Länderzahlen; Filter sieht allein der Admin.
        new MenuItemDef("visitors", MenuVisibilityLevel.Registered),
        new MenuItemDef("stats", MenuVisibilityLevel.Registered),
        new MenuItemDef("chessable", MenuVisibilityLevel.Registered),
        new MenuItemDef("install", MenuVisibilityLevel.All),
        new MenuItemDef("help", MenuVisibilityLevel.All),
    };

    public static readonly HashSet<string> Keys = Items.Select(i => i.Key).ToHashSet();
}
