using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Club;

// ClubHub — Kartei der Kinder und Jugendlichen (Regeln: Services/Club/ClubService.cs).

public class ClubContactDto
{
    /// <summary><c>phone</c> oder <c>email</c>.</summary>
    [Required, MaxLength(8)]
    public string Kind { get; set; } = "phone";
    [Required, MaxLength(200)]
    public string Value { get; set; } = string.Empty;
    /// <summary>Wessen Kontakt das ist („Mutter Daniela").</summary>
    [MaxLength(80)]
    public string? Label { get; set; }
}

public class ClubGroupRefDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
}

/// <summary>Ein Kind in der Liste — mit Kontakten, damit die Liste zugleich die Telefonliste ist.</summary>
public class ClubMemberListDto
{
    public int Id { get; set; }
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    public int? BirthYear { get; set; }
    public string? Level { get; set; }
    public bool Archived { get; set; }
    /// <summary>Trainer statt Kind — steht in jeder Anwesenheitsliste unter den Kindern.</summary>
    public bool IsTrainer { get; set; }
    public bool Linked { get; set; }
    /// <summary>Marke des hinterlegten Bilds (wechselt mit jedem Hochladen), <c>null</c> = kein Bild. Das Bild selbst holt
    /// <c>GET …/members/{id}/photo</c>.</summary>
    public long? PhotoVersion { get; set; }
    public List<ClubGroupRefDto> Groups { get; set; } = new();
    public List<ClubContactDto> Contacts { get; set; } = new();
}

/// <summary>
/// Der Kreis ums Gesicht im Bild eines Blatts: Mittelpunkt als Anteil von Breite (<see cref="X"/>) und Höhe
/// (<see cref="Y"/>), Radius als Anteil der KÜRZEREN Seite. Der Dienst holt den Kreis ins Bild (<c>ClubFace.Normalize</c>).
/// </summary>
public class ClubPhotoFaceDto
{
    [Range(0, 1)] public double X { get; set; }
    [Range(0, 1)] public double Y { get; set; }
    [Range(0, 1)] public double R { get; set; }
}

/// <summary>Antwort auf das Hochladen eines Bilds zum Blatt bzw. auf das Setzen des Kreises ums Gesicht.</summary>
public class ClubMemberPhotoDto
{
    public long? PhotoVersion { get; set; }
    /// <summary>Der Kreis, wie er gespeichert ist (ins Bild geholt); <c>null</c> = keiner gewählt.</summary>
    public ClubPhotoFaceDto? Face { get; set; }
}

public class ClubNoteDto
{
    public int Id { get; set; }
    public string Text { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    /// <summary>Benutzername des Trainers; <c>null</c>, wenn es das Konto nicht mehr gibt.</summary>
    public string? Author { get; set; }
    /// <summary>Darf der Aufrufer sie löschen (eigene Notiz oder Leitung)?</summary>
    public bool CanDelete { get; set; }
}

public class ClubAttendanceEntryDto
{
    public int SessionId { get; set; }
    public int GroupId { get; set; }
    public string Group { get; set; } = string.Empty;
    /// <summary>yyyy-MM-dd.</summary>
    public string Date { get; set; } = string.Empty;
    public string? Topic { get; set; }
    /// <summary><c>present</c> oder <c>absent</c>.</summary>
    public string Status { get; set; } = string.Empty;
}

public class ClubAttendanceSummaryDto
{
    public int Present { get; set; }
    public int Absent { get; set; }
    /// <summary>Die jüngsten Einheiten, neueste zuerst.</summary>
    public List<ClubAttendanceEntryDto> Recent { get; set; } = new();
}

public class ClubMemberDto : ClubMemberListDto
{
    /// <summary>yyyy-MM-dd, wenn das ganze Datum bekannt ist.</summary>
    public string? BirthDate { get; set; }
    public string? FideId { get; set; }
    /// <summary>Personennummer beim Landesverband (ÖSB).</summary>
    public string? NationalId { get; set; }
    /// <summary>Der Kreis ums Gesicht im Bild des Blatts — für den Kreis im Formular; <c>null</c> ohne Bild oder ohne Kreis.</summary>
    public ClubPhotoFaceDto? PhotoFace { get; set; }
    public string? LinkedUsername { get; set; }
    /// <summary>Offener Einmal-Code zum Verknüpfen (nicht abgelaufen), sonst <c>null</c>.</summary>
    public string? LinkCode { get; set; }
    public DateTime? LinkCodeExpires { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<ClubNoteDto> NoteEntries { get; set; } = new();
    public ClubAttendanceSummaryDto Attendance { get; set; } = new();
    /// <summary>Löschen darf nur die Leitung.</summary>
    public bool CanDelete { get; set; }
}

/// <summary>Anlegen und Ändern in einer Form: das ganze Blatt, Kontakte und Gruppen eingeschlossen.</summary>
public class ClubMemberInputDto
{
    [Required, MaxLength(80)]
    public string FirstName { get; set; } = string.Empty;
    /// <summary>Leer = nicht bekannt.</summary>
    [MaxLength(80)]
    public string? LastName { get; set; }
    /// <summary>yyyy-MM-dd; leer = unbekannt.</summary>
    [MaxLength(10)]
    public string? BirthDate { get; set; }
    [Range(1900, 2200)]
    public int? BirthYear { get; set; }
    [MaxLength(60)]
    public string? Level { get; set; }
    /// <summary>Nur Ziffern; leer = keine.</summary>
    [MaxLength(16)]
    public string? FideId { get; set; }
    [MaxLength(16)]
    public string? NationalId { get; set; }
    public bool Archived { get; set; }
    public bool IsTrainer { get; set; }
    [MaxLength(20)]
    public List<ClubContactDto> Contacts { get; set; } = new();
    [MaxLength(50)]
    public List<int> GroupIds { get; set; } = new();
}

public class ClubNoteInputDto
{
    [Required, MaxLength(2000)]
    public string Text { get; set; } = string.Empty;
}

public class ClubLinkCodeDto
{
    public string Code { get; set; } = string.Empty;
    public DateTime Expires { get; set; }
}

public class ClubLinkRedeemDto
{
    [Required, MaxLength(32)]
    public string Code { get; set; } = string.Empty;
}

/// <summary>Was das verknüpfte KONTO über seine Verknüpfung sieht — nur, dass es sie gibt.</summary>
public class ClubLinkStateDto
{
    public bool Linked { get; set; }
    public string? FirstName { get; set; }
}

/// <summary>Ein KONTO mit Zugriff auf eine Gruppe (Recht `club.trainer`) — nicht der Trainer als Person in der Kartei.</summary>
public class ClubTrainerDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
}

public class ClubGroupListDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Schedule { get; set; }
    /// <summary>Trainingstag, 1 = Montag … 7 = Sonntag; <c>null</c> = kein fester Tag.</summary>
    public int? Weekday { get; set; }
    public bool Archived { get; set; }
    public int MemberCount { get; set; }
    public int SessionCount { get; set; }
    /// <summary>yyyy-MM-dd der jüngsten Einheit.</summary>
    public string? LastSession { get; set; }
    public List<ClubTrainerDto> Trainers { get; set; } = new();
}

public class ClubSessionDto
{
    public int Id { get; set; }
    public string Date { get; set; } = string.Empty;
    public string? Topic { get; set; }
    public string? Notes { get; set; }
    public int Present { get; set; }
    public int Absent { get; set; }
    /// <summary>Fotos der Einheit (nur die Kennungen — die Bilder holt <c>GET …/photos/{id}</c>).</summary>
    public List<ClubPhotoDto> Photos { get; set; } = new();
}

public class ClubPhotoDto
{
    public int Id { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class ClubGroupMemberRowDto
{
    public int Id { get; set; }
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    public int? BirthYear { get; set; }
    public string? Level { get; set; }
    /// <summary>Marke des Bilds am Blatt (<c>null</c> = keins) — die Abhak-Liste zeigt damit das Gesicht vor dem Namen.</summary>
    public long? PhotoVersion { get; set; }
    /// <summary>Status je Einheit in der Reihenfolge von <see cref="ClubGroupDto.Sessions"/>; <c>null</c> = nicht erfasst.</summary>
    public List<string?> Statuses { get; set; } = new();
    public int Present { get; set; }
    /// <summary>Einheiten, in denen das Kind erfasst wurde.</summary>
    public int Recorded { get; set; }
}

public class ClubGroupDto : ClubGroupListDto
{
    /// <summary>Die jüngsten Einheiten, ÄLTESTE zuerst (so liest sich die Anwesenheitstabelle von links nach rechts).</summary>
    public List<ClubSessionDto> Sessions { get; set; } = new();
    /// <summary>Die Kinder der Gruppe.</summary>
    public List<ClubGroupMemberRowDto> Members { get; set; } = new();
    /// <summary>ALLE Trainer der Kartei (nicht archiviert) — sie stehen in jeder Gruppe unter den Kindern, mit derselben
    /// Anwesenheit. Nicht zu verwechseln mit <see cref="ClubGroupListDto.Trainers"/>: das sind die KONTEN mit Zugriff.</summary>
    public List<ClubGroupMemberRowDto> Coaches { get; set; } = new();
    /// <summary>Gruppe ändern, Trainer zuteilen, löschen: nur die Leitung.</summary>
    public bool CanManage { get; set; }
}

public class ClubGroupInputDto
{
    [Required, MaxLength(80)]
    public string Name { get; set; } = string.Empty;
    [MaxLength(200)]
    public string? Schedule { get; set; }
    /// <summary>Trainingstag, 1 = Montag … 7 = Sonntag; leer = kein fester Tag.</summary>
    [Range(1, 7)]
    public int? Weekday { get; set; }
    public bool Archived { get; set; }
}

public class ClubTrainerInputDto
{
    [Required, MaxLength(100)]
    public string Username { get; set; } = string.Empty;
}

public class ClubAttendanceInputDto
{
    public int MemberId { get; set; }
    /// <summary><c>present</c>, <c>absent</c> — oder leer = nicht erfasst.</summary>
    [MaxLength(8)]
    public string? Status { get; set; }
}

/// <summary>Eine Einheit samt Anwesenheit speichern — je Gruppe und Tag gibt es EINE, ein zweites Speichern ersetzt sie.</summary>
public class ClubSessionInputDto
{
    /// <summary>yyyy-MM-dd.</summary>
    [Required, MaxLength(10)]
    public string Date { get; set; } = string.Empty;
    [MaxLength(200)]
    public string? Topic { get; set; }
    [MaxLength(2000)]
    public string? Notes { get; set; }
    [MaxLength(500)]
    public List<ClubAttendanceInputDto> Attendance { get; set; } = new();
    /// <summary>Der Stand, von dem diese Eingabe ausging (die Einheit, wie sie geladen wurde). Damit übernimmt das Ändern nur,
    /// was hier wirklich geändert wurde, und lässt gleichzeitige Änderungen anderer stehen; fehlt er, gilt die Eingabe ganz.</summary>
    public ClubSessionBaseDto? Base { get; set; }
}

/// <summary>Geladener Stand einer Einheit (<see cref="ClubSessionInputDto.Base"/>).</summary>
public class ClubSessionBaseDto
{
    [MaxLength(10)]
    public string? Date { get; set; }
    [MaxLength(200)]
    public string? Topic { get; set; }
    [MaxLength(2000)]
    public string? Notes { get; set; }
    [MaxLength(500)]
    public List<ClubAttendanceInputDto> Attendance { get; set; } = new();
}

public class ClubSessionDetailDto : ClubSessionDto
{
    public int GroupId { get; set; }
    public List<ClubAttendanceInputDto> Attendance { get; set; } = new();
}

/// <summary>Was RookHub und KidHub über das verknüpfte Konto wissen — nur Summen, keine Einzelversuche.</summary>
public class ClubProgressDto
{
    public string Username { get; set; } = string.Empty;
    public int PuzzleAttempts { get; set; }
    public int PuzzlesSolved { get; set; }
    public double PuzzleAccuracy { get; set; }
    public int PuzzleElo { get; set; }
    public int BestStreak { get; set; }
    /// <summary>Trainingsminuten der letzten 28 Tage (alle Quellen).</summary>
    public int Minutes28 { get; set; }
    /// <summary>Tage mit Training in den letzten 28 Tagen.</summary>
    public int ActiveDays28 { get; set; }
    /// <summary>yyyy-MM-dd des letzten Trainingstags im Fenster.</summary>
    public string? LastActive { get; set; }
    /// <summary>KidHub: Stufen mit mindestens einem Stern.</summary>
    public int KidsLevelsDone { get; set; }
    public int KidsStars { get; set; }
    /// <summary>KidHub: gelöste Kurs-Aufgaben.</summary>
    public int KidsCourseLines { get; set; }
}
