using System.ComponentModel.DataAnnotations;
using RookHub.Api.Services;
using RookHub.Api.Services.Scoresheet;

namespace RookHub.Api.DTOs.Scoresheet;

/// <summary>Kopfdaten einer vom Server angelegten oder korrigierten Partie.</summary>
public sealed record GameHeaderInput(string? Event, string? Site, string? Date, string? Round, string? White,
    string? Black, string? Result);

/// <summary>Ein Halbzug beim Korrigieren: SAN (englisch) + optionaler Kommentar dahinter.</summary>
public class GameMoveInputDto
{
    [MaxLength(20)]
    public string? San { get; set; }

    [MaxLength(2000)]
    public string? Comment { get; set; }
}

/// <summary><c>PUT /api/games/{id}</c> — die korrigierte Partie.</summary>
public class GameUpdateDto
{
    public List<GameMoveInputDto> Moves { get; set; } = new();

    [MaxLength(120)] public string? White { get; set; }
    [MaxLength(120)] public string? Black { get; set; }
    [MaxLength(12)] public string? Result { get; set; }
    [MaxLength(200)] public string? Event { get; set; }
    [MaxLength(200)] public string? Site { get; set; }
    [MaxLength(40)] public string? Round { get; set; }
    /// <summary><c>yyyy-MM-dd</c> (oder leer).</summary>
    [MaxLength(20)] public string? Date { get; set; }

    /// <summary>Meine Seite: <c>white</c>/<c>black</c>; leer = Festlegung zurücknehmen; <c>null</c> = unverändert.</summary>
    [MaxLength(8)] public string? OwnerSide { get; set; }

    /// <summary>Klassifizierer 1/2 der Partienliste (0.661.0): <c>null</c> = unverändert, leer = zurücknehmen (bei Online-Partien
    /// gilt dann wieder der abgeleitete Wert), sonst der neue Wert.</summary>
    [MaxLength(80)] public string? Classifier1 { get; set; }
    [MaxLength(80)] public string? Classifier2 { get; set; }

    /// <summary>Eigene Tags (0.662.0): <c>null</c> = unverändert, sonst die vollständige neue Liste (leer = alle entfernt).</summary>
    public List<string>? Tags { get; set; }

    /// <summary>Nur bei eingelesenen Partien: der Stand der Korrekturseite je Halbzug (Formular-Eintrag,
    /// bestätigt, unsicher, Lesarten) — damit die Seite beim nächsten Öffnen dort weitermacht. Für den Server
    /// Anzeige-Zustand; die Züge selbst kommen aus <see cref="Moves"/>.</summary>
    public List<ScoresheetPly>? ScoresheetPlies { get; set; }

    /// <summary>„Partie hier beenden“ (2026-11-22): der erste Formular-Eintrag, der nicht mehr zur Partie gehört — er und alle
    /// folgenden gelten als verworfen, nicht mehr als offen. <c>null</c> = unverändert (nichts beendet).</summary>
    public int? SheetEnd { get; set; }
}

/// <summary>Wie weit ist eine Formular-Einlesung?</summary>
public class ScoresheetScanDto
{
    public int Id { get; set; }
    /// <summary>Über wie viele Fotos das Formular geht.</summary>
    public int PageCount { get; set; } = 1;
    /// <summary><c>pending</c>/<c>running</c>/<c>done</c>/<c>failed</c>.</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Grund bei <c>failed</c>: <c>unreadable</c>, <c>noMoves</c>, <c>refused</c>, <c>notConfigured</c>, <c>failed</c>.</summary>
    public string? Error { get; set; }
    public int? SavedGameId { get; set; }
    public string NotationLanguage { get; set; } = "auto";
    public string OwnerSide { get; set; } = "auto";
    public string? FileName { get; set; }
    public DateTime CreatedAt { get; set; }
    /// <summary>Seit wann gelesen wird (0.817.0): der Leser hat die Einlesung abgeholt — die Seite zeigt „Wartet auf den Leser ✓“
    /// und zählt „Wird gelesen“ ab hier. <c>null</c>, solange sie wartet.</summary>
    public DateTime? StartedAt { get; set; }
    /// <summary>Wie viele offene Einlesungen der Leser vor dieser abholt (Wunsch 2026-11-08: „x in line") — nur beim Abfragen
    /// einer einzelnen wartenden Einlesung gesetzt, sonst <c>null</c>; 0 = sie ist die nächste.</summary>
    public int? QueueAhead { get; set; }
    public DateTime? FinishedAt { get; set; }
    /// <summary>Lese-Durchgänge beim Modell (1 = auf Anhieb).</summary>
    public int Rounds { get; set; }
    public int MoveCount { get; set; }
    /// <summary>Halbzüge, die sich der Server nicht sicher ist (Korrekturseite markiert sie).</summary>
    public int UncertainCount { get; set; }
    /// <summary>Formular-Einträge am Ende, die sich keinem legalen Zug zuordnen ließen.</summary>
    public int UnresolvedCount { get; set; }
    /// <summary>Spielernamen, sobald gelesen (für die Liste der letzten Einlesungen).</summary>
    public string? White { get; set; }
    public string? Black { get; set; }
}

/// <summary><c>GET /api/scoresheets/status</c> — kann man gerade einlesen?</summary>
public class ScoresheetStatusDto
{
    public bool Available { get; set; }
    public int DailyLimit { get; set; }
    public int UsedToday { get; set; }
    /// <summary>Ab wann wieder eingelesen werden kann (UTC), wenn die Tageszahl oder die Grenze der Fehlversuche erreicht ist; sonst <c>null</c>.</summary>
    public DateTime? NextAllowedAt { get; set; }
    /// <summary>Wie viel vom Kostenbudget verbraucht ist (das knappere von Tag und 30 Tagen), 0–100.</summary>
    public int BudgetUsedPercent { get; set; }
    /// <summary>Warum gerade nichts geht (<c>failedLimit</c>, <c>userDailyBudget</c>, <c>userMonthlyBudget</c>,
    /// <c>globalBudget</c>, ohne Konto auch <c>anonDailyLimit</c>);
    /// <c>null</c> = es geht.</summary>
    public string? Blocked { get; set; }
    /// <summary>Admin: keine Nutzerbudgets (das Gesamtbudget gilt trotzdem).</summary>
    public bool Unlimited { get; set; }
    public List<ScoresheetLanguageDto> Languages { get; set; } = new();
}

public class ScoresheetLanguageDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    /// <summary>Figurenbuchstaben K D T L S in dieser Sprache (Anzeige in der Auswahl).</summary>
    public string Pieces { get; set; } = string.Empty;
}

/// <summary><c>GET /api/games/{id}/scoresheet</c> — alles, was die Korrekturseite zum Formular braucht.</summary>
public class ScoresheetEditStateDto
{
    public int ScanId { get; set; }
    public string NotationLanguage { get; set; } = "auto";
    /// <summary>Alle Formular-Einträge in Reihenfolge (was dasteht).</summary>
    public List<string> Written { get; set; } = new();
    /// <summary>Je Formular-Eintrag (gleicher Index wie <see cref="Written"/>) der Kasten auf dem Foto,
    /// [x0, y0, x1, y1] in 0..1000 des aufrechten Bildes; <c>null</c> = unbekannt (ältere Einlesung, kaputter Kasten).
    /// Die Korrekturseite zeigt daraus den Ausschnitt des Eintrags unter dem Foto.</summary>
    public List<int[]?> Boxes { get; set; } = new();
    /// <summary>Über wie viele Fotos das Formular geht (0.600.0); <c>GET …/photo?page=n</c> liefert Seite n.</summary>
    public int PageCount { get; set; } = 1;
    /// <summary>Je Formular-Eintrag (Index wie <see cref="Written"/>) seine Seite, ab 1 — die Kästen stehen in 0..1000
    /// DIESER Seite.</summary>
    public List<int> Pages { get; set; } = new();
    /// <summary>Je Seite (Index = Seite − 1), wie viele weitere Fotos derselben Seite aufbewahrt sind (0.756.0, nur beim
    /// Korrigieren einer Vereinspartie) — <c>GET …/sheet/photo?page=&amp;view=</c> holt sie.</summary>
    public List<int> ViewCounts { get; set; } = new();
    /// <summary>Kästen auf den weiteren Fotos (1.146.0): Foto-Nummer (ab 1) → je Formular-Eintrag, 0..1000 dieses Fotos;
    /// <c>null</c> = keine (<see cref="Services.Scoresheet.ScoresheetTranscription.NormalizedViewBoxes"/>).</summary>
    public Dictionary<int, List<int[]?>>? ViewBoxes { get; set; }
    /// <summary>Stand je Halbzug der gespeicherten Partie.</summary>
    public List<ScoresheetPly> Plies { get; set; } = new();
    /// <summary>Einträge am Ende ohne legalen Zug.</summary>
    public List<string> Unresolved { get; set; } = new();
    /// <summary>Ab welchem Formular-Eintrag die unaufgelösten beginnen (<c>null</c> = keine).</summary>
    public int? UnresolvedFrom { get; set; }
    /// <summary>„Partie hier beenden“: ab diesem Formular-Eintrag gehört nichts mehr zur Partie (<c>null</c> = das ganze
    /// Formular). Die Korrekturseite liest dort nicht weiter.</summary>
    public int? SheetEnd { get; set; }
}

/// <summary><c>POST /api/games/{id}/scoresheet/resolve</c> — den Rest ab einer festgelegten Stelle neu aufbereiten.</summary>
public class ScoresheetResolveRequestDto
{
    /// <summary>Die festgelegten Halbzüge (SAN) ab Partiebeginn — höchstens
    /// <see cref="Services.Scoresheet.ScoresheetScanService.MaxPrefixPlies"/>, sonst 400 wie bei einem illegalen Zug.</summary>
    public List<string> Prefix { get; set; } = new();

    /// <summary>Welcher Formular-Eintrag gehört zum nächsten Halbzug? Nach einem Ersetzen der nächste,
    /// nach einem Einfügen derselbe, nach einem Löschen der übernächste.</summary>
    public int WrittenFrom { get; set; }
}

public class ScoresheetResolveResultDto
{
    public List<ScoresheetPly> Plies { get; set; } = new();
    public List<string> Unresolved { get; set; } = new();
    public int? UnresolvedFrom { get; set; }
}

/// <summary><c>GET /api/league/club/scans/{id}</c> — Stand einer Liga-Einlesung (Vereins-Datenbank) für die Korrektur
/// in LeagueHub. Solange nicht <c>done</c>, sind nur <see cref="Scan"/> und der Status gefüllt.</summary>
public class LeagueScanStateDto
{
    public ScoresheetScanDto Scan { get; set; } = new();
    public string NotationLanguage { get; set; } = "auto";
    public List<string> Written { get; set; } = new();
    public List<int[]?> Boxes { get; set; } = new();
    /// <summary>Wie <see cref="ScoresheetEditStateDto.PageCount"/>/<see cref="ScoresheetEditStateDto.Pages"/>.</summary>
    public int PageCount { get; set; } = 1;
    public List<int> Pages { get; set; } = new();
    /// <summary>Je Seite (Index = Seite − 1), wie viele WEITERE Fotos derselben Seite es gibt (0.736.0) —
    /// <c>GET …/photo?page=&amp;view=</c> holt sie, <c>view</c> ab 1.</summary>
    public List<int> ViewCounts { get; set; } = new();
    /// <summary>Wie <see cref="ScoresheetEditStateDto.ViewBoxes"/>.</summary>
    public Dictionary<int, List<int[]?>>? ViewBoxes { get; set; }
    public List<ScoresheetPly> Plies { get; set; } = new();
    public List<string> Unresolved { get; set; } = new();
    public int? UnresolvedFrom { get; set; }
    /// <summary>Kopfdaten, wie sie auf dem Formular standen.</summary>
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Event { get; set; }
    public string? Date { get; set; }
    public string? Result { get; set; }
    /// <summary>Vermutlich gespielte Seite des Nutzers (Profilname im gelesenen Namen), sonst <c>null</c>.</summary>
    public string? OwnerSide { get; set; }
}
