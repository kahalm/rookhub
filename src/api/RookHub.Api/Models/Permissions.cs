namespace RookHub.Api.Models;

/// <summary>
/// Feste, an Features gekoppelte Berechtigungs-Schlüssel (NICHT frei in der DB editierbar — Code ist
/// die Quelle der Wahrheit). Rollen (DB-Daten) werden aus diesen Konstanten bestückt; das Backend
/// prüft immer PERMISSIONS, nie Rollennamen → Endpoints bleiben stabil, wenn Rollen umdefiniert werden.
///
/// Granularität = ein Schlüssel je Admin-Bereich (deckt die bisher via <c>[Authorize(Roles="Admin")]</c>
/// bzw. <c>IsAdmin</c> geschützten Flächen ab). Die System-Rolle „admin" trägt ALLE Permissions
/// (Superuser); künftige Rollen (Trainer/Moderator) bekommen Teilmengen.
/// </summary>
public static class Permissions
{
    /// <summary>Nutzerverwaltung: Liste, Admin-Toggle, Impersonation, Konto-Löschung, Passwort-Reset.</summary>
    public const string UsersManage = "users.manage";

    /// <summary>Bücher/Kurse (Admin): Import, Löschen, Gruppen-Freigabe, Tipps generieren, Tag-Backfill.</summary>
    public const string BooksManage = "books.manage";

    /// <summary>Standard-Puzzles (Admin): Import, Tag-Backfill, En-passant-Tagging.</summary>
    public const string PuzzlesManage = "puzzles.manage";

    /// <summary>Tagespuzzle (Admin): Regenerieren, Einzel-Hint-Regeneration.</summary>
    public const string DailyManage = "daily.manage";

    /// <summary>Wochenposts (Admin): Anlegen/Ändern/Löschen, Aus-Kapitel, Spieler-Breakdown.</summary>
    public const string WeeklyPostsManage = "weeklyposts.manage";

    /// <summary>Gruppen (Admin): CRUD, Mitglieder, Trainingsziel-Vorlagen. Mitglieder erben die Rollen der Gruppe — ein
    /// Nicht-Admin darf deshalb nur in Gruppen aufnehmen, deren Rechte er selbst hat (N9-004, <c>PermissionGrantGuard</c>).</summary>
    public const string GroupsManage = "groups.manage";

    /// <summary>Direktnachrichten Admin-Seite: Threads sehen/beantworten/übernehmen.</summary>
    public const string MessagesAdmin = "messages.admin";

    /// <summary>Chessable-Admin: Importe aller User, Kurse „im Namen eines Users" holen.</summary>
    public const string ChessableAdmin = "chessable.admin";

    /// <summary>Admin-CI/Actions-Übersicht (GitHub-Actions-Läufe).</summary>
    public const string CiView = "ci.view";

    /// <summary>Menü-Sichtbarkeit konfigurieren.</summary>
    public const string MenuManage = "menu.manage";

    /// <summary>Katalog-Freigaben (CatalogGrants) verwalten.</summary>
    public const string CatalogManage = "catalog.manage";

    /// <summary>Turnierverzeichnis (Admin): Sweep ausloesen, Ortslexikon importieren,
    /// Koordinaten korrigieren.</summary>
    public const string TournamentsManage = "tournaments.manage";

    /// <summary>Rollen &amp; Berechtigungen verwalten (Rollen anlegen/bearbeiten/zuweisen). Sensibel, standardmäßig nur die
    /// admin-Rolle. Seit N9-004 vergibt ein Nicht-Admin damit nur Rechte, die er selbst hat (<c>PermissionGrantGuard</c>).</summary>
    public const string RolesManage = "roles.manage";
    /// <summary>LeagueHub: Aufstellungs-Prognosen der Tiroler Ligen ansehen (vorerst nur Admins, Wunsch 2026-09-27).</summary>
    public const string LeagueView = "league.view";
    /// <summary>LeagueHub: Daten aktualisieren, Teilen-Links anlegen/widerrufen, Bestand importieren.</summary>
    public const string LeagueManage = "league.manage";
    /// <summary>LeagueHub: Partien in die Vereins-Datenbank hochladen (PGN oder Partieformular) — für die Rolle der
    /// Vereinsmitglieder, zusammen mit <see cref="LeagueView"/> (Wunsch 2026-09-28).</summary>
    public const string LeagueContribute = "league.contribute";
    /// <summary>ClubHub: die ganze Kartei der Kinder und Jugendlichen — alle Kinder, Gruppen anlegen, Trainer zuteilen,
    /// Blätter löschen (Wunsch 2026-09-30).</summary>
    public const string ClubManage = "club.manage";
    /// <summary>ClubHub: Trainer — sieht und pflegt die Kinder der Gruppen, denen er zugeteilt ist (Kontakte, Anwesenheit,
    /// Lernstand), und legt dort neue Kinder an.</summary>
    public const string ClubTrainer = "club.trainer";
    /// <summary>Spielervorbereitung: einen beliebigen Spieler im Partiebestand (Megabase + Lumbra) suchen und seine Karte
    /// sehen (2026-10-01). Bewusst NICHT <see cref="LeagueView"/> — LeagueHub bleibt geschlossen.</summary>
    public const string PrepView = "prep.view";
    /// <summary>Spielervorbereitung: Partiebestand einspielen (und später die Konto-Suche).</summary>
    public const string PrepManage = "prep.manage";
    /// <summary>E-Book-Bibliothek: die Bibliothek vom Server einlesen und JEDES E-Book bearbeiten/freigeben/löschen
    /// (2026-10-13). Hochladen und das eigene Buch verwalten darf jeder Angemeldete — dafür braucht es kein Recht.</summary>
    public const string EbooksManage = "ebooks.manage";
    /// <summary>Anmeldung bei „Real Chess Training" (RCT) mit dem RookHub-Konto und dort die Kurskapitel. In keiner Rolle
    /// vorbelegt außer „admin"; Admin oder Tester wird in RCT dadurch niemand.</summary>
    public const string RctAccess = "rct.access";

    /// <summary>
    /// Nur das Admin-Flag erfüllt es (R1-004): bewusst NICHT in <see cref="All"/> — keine Rolle kann es vergeben
    /// (<c>RoleAdminService</c> nimmt nur bekannte Schlüssel). Ersetzt <c>[Authorize(Roles = "Admin")]</c>, das nur die Rolle im
    /// Token las: ein frisch ernanntes Konto bekam dort 403 bis zum nächsten Anmelden, während der Live-Stand
    /// (<c>PermissionResolver</c>, Admin-Flag aus der Datenbank) es schon kannte — und ein Entzug galt bis zum Token-Ablauf.
    /// </summary>
    public const string AdminOnly = "system.admin";

    /// <summary>Alle bekannten Permission-Schlüssel — Basis fürs Seeden der „admin"-Superuser-Rolle.</summary>
    public static readonly IReadOnlyList<string> All = new[]
    {
        UsersManage, BooksManage, PuzzlesManage, DailyManage, WeeklyPostsManage,
        GroupsManage, MessagesAdmin, ChessableAdmin, CiView, MenuManage, CatalogManage,
        TournamentsManage, RolesManage, LeagueView, LeagueManage, LeagueContribute,
        ClubManage, ClubTrainer, PrepView, PrepManage, EbooksManage, RctAccess,
    };
}
